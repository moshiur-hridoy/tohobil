import type pg from 'pg';
import type { Logger } from 'pino';
import {
  formatBDT,
  methodAccount,
  toDhakaDate,
  type CashierEntry,
  type Clock,
  type EntryPreviewQuery,
  type ParseSms,
  type PaymentConfirm,
  type PaymentMethod,
  type PaymentPurpose,
  type PaymentReject,
  type PaymentSubmit,
  type PaymentsQuery,
  type ApprovalsQuery,
} from '@barakah/shared';
import type { AuthUser } from '../auth/service';
import { applyFinesForMember, cancelFines, onTimeFineCandidates, type OnTimeFine } from '../fines/service';
import { activateProspectiveMember, assertEntryQuoteValid } from '../members/entry';
import { LEDGER_REF, postEntries, reverseReference } from '../ledger/service';
import { paymentPostings } from '../ledger/postings';
import { audit } from '../lib/audit';
import { applyApprovedValuation, notifyValuationRejected } from '../assets/valuation-requests';
import { mandateFor, recordPurchase, undoPurchase } from '../assets/mandates';
import { decodeCursor, encodeCursor, tsKey } from '../lib/cursor';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { paisaOut, toBigInt } from '../lib/money';
import { ruleString } from '../lib/rules';
import { inTransaction, type Db } from '../lib/tx';
import { renderNotification } from '../notifications/catalog';
import type { PushSender } from '../notifications/providers/push';
import type { SmsProvider } from '../notifications/providers/sms';
import {
  planDefaultAllocation,
  planManualAllocation,
  type AllocationPlan,
  type Outstanding,
} from './allocation';
import { parsePaymentSms } from './sms-parser';

export interface PaymentDeps {
  pool: pg.Pool;
  clock: Clock;
  log: Logger;
  pushSender: PushSender;
  smsProvider: SmsProvider;
  /** Called after a member's payment is saved (the Telegram bot hears of it here). Must not throw. */
  onSubmitted?: (paymentId: string) => void;
}

export interface ClientCtx {
  ip?: string | undefined;
}

/** Purposes the allocation and posting rules cover; settlement shortfalls are not paid through here. */
const SUPPORTED_PURPOSES: readonly PaymentPurpose[] = ['dues', 'entry', 'levy', 'special'];
const PURPOSE_DUE_KINDS: Record<string, string[]> = {
  dues: ['monthly', 'start_boost'],
  entry: ['entry'],
  levy: ['levy'],
  special: ['special'],
};

const FUTURE_SLACK_MS = 5 * 60_000;
const SMS_MATCH_WINDOW_DAYS = 3;

const isPrivileged = (u: AuthUser): boolean =>
  u.roles.includes('cashier') || u.roles.includes('auditor');

function checkPurpose(purpose: PaymentPurpose): void {
  if (!SUPPORTED_PURPOSES.includes(purpose)) {
    throw badRequest(
      'payment.purpose_unsupported',
      `Payments for "${purpose}" are not available yet`,
    );
  }
}

function checkNotFuture(deps: PaymentDeps, paidAt: Date): void {
  if (paidAt.getTime() > deps.clock.now().getTime() + FUTURE_SLACK_MS) {
    throw badRequest('payment.paid_in_future', 'The payment date cannot be in the future');
  }
}

// ---- creation -------------------------------------------------------------------------------

interface NewPayment {
  memberId: string;
  amount: bigint;
  method: string;
  purpose: PaymentPurpose;
  trxId: string | null;
  paidAt: Date;
  source: 'member_submitted' | 'cashier_entry' | 'sms_match';
  forPeriods: string[] | null;
  proofFileId: string | null;
  rawSms: string | null;
  note: string | null;
  submittedBy: string;
  /** From the clock, not the database: whether a payment was recorded in time decides late fines. */
  submittedAt: Date;
  /** The shop the member sent the money to under its standing approval (ASSUMPTIONS 131). */
  partnerId: string | null;
}

async function insertPayment(tx: pg.PoolClient, p: NewPayment): Promise<string> {
  const res = await tx.query(
    `INSERT INTO payments (member_id, amount_paisa, method, purpose, trx_id, paid_at, source,
                           for_periods, proof_file_id, raw_sms, note, submitted_by, submitted_at, partner_id)
     VALUES ($1, $2::bigint, $3, $4, $5, $6, $7, $8::text[], $9, $10, $11, $12, $13, $14)
     RETURNING id`,
    [
      p.memberId,
      p.amount.toString(),
      p.method,
      p.purpose,
      p.trxId,
      p.paidAt,
      p.source,
      p.forPeriods,
      p.proofFileId,
      p.rawSms,
      p.note,
      p.submittedBy,
      p.submittedAt,
      p.partnerId,
    ],
  );
  return (res.rows[0] as { id: string }).id;
}

/**
 * Dues sent straight to a shop are only accepted while a standing approval covers that shop and day
 * (ASSUMPTIONS 131). Checked again, against the limit, when the cashier confirms.
 */
async function checkShopPayment(tx: Db, partnerId: string | undefined, purpose: PaymentPurpose, paidAt: Date): Promise<string | null> {
  if (!partnerId) return null;
  if (purpose !== 'dues') {
    throw badRequest('payment.shop_dues_only', 'Only monthly dues can be sent straight to a shop');
  }
  if (!(await mandateFor(tx, partnerId, toDhakaDate(paidAt)))) {
    throw badRequest('mandate.not_in_force', 'No standing approval covers this shop on that day');
  }
  return partnerId;
}

/** 409 with a pointer to the payment that already holds this TrxID. */
async function rethrowDuplicate(pool: pg.Pool, err: unknown, trxId: string | null): Promise<never> {
  if ((err as { constraint?: string }).constraint === 'payments_trx_active' && trxId) {
    const res = await pool.query(
      `SELECT id, status FROM payments
       WHERE upper(trim(trx_id)) = upper(trim($1)) AND status IN ('pending','confirmed')`,
      [trxId],
    );
    const existing = res.rows[0] as { id: string; status: string } | undefined;
    throw conflict('payment.duplicate_trx', 'This TrxID has already been submitted', {
      existing_payment_id: existing?.id ?? null,
      existing_status: existing?.status ?? null,
    });
  }
  throw err;
}

export interface CreatedPayment {
  id: string;
  status: 'pending';
}

/**
 * `POST /payments`: a member says "I have sent money". The payer is always the caller. The payment
 * waits as `pending`; nothing touches the ledger, balances or NAV until the cashier confirms (5.4).
 */
export async function submitPayment(
  deps: PaymentDeps,
  user: AuthUser,
  input: PaymentSubmit,
  ctx: ClientCtx,
): Promise<CreatedPayment> {
  checkPurpose(input.purpose);
  const paidAt = input.paid_at ? new Date(input.paid_at) : deps.clock.now();
  checkNotFuture(deps, paidAt);
  const trxId = input.trx_id?.trim() || null;

  try {
    const created = await inTransaction(deps.pool, async (tx) => {
      if (input.proof_file_id) {
        const file = await tx.query(`SELECT mime, created_by FROM files WHERE id = $1`, [
          input.proof_file_id,
        ]);
        const row = file.rows[0] as { mime: string; created_by: string | null } | undefined;
        // Somebody else's upload is the same as a missing one: a proof must be your own file.
        if (!row || row.created_by !== user.id) throw notFound('file.not_found', 'File not found');
      }
      const partnerId = await checkShopPayment(tx, input.partner_id, input.purpose, paidAt);
      const id = await insertPayment(tx, {
        memberId: user.member_id,
        amount: input.amount_paisa,
        method: input.method,
        purpose: input.purpose,
        trxId,
        paidAt,
        source: 'member_submitted',
        forPeriods: input.for_periods ?? null,
        proofFileId: input.proof_file_id ?? null,
        rawSms: null,
        note: input.note ?? null,
        submittedBy: user.id,
        submittedAt: deps.clock.now(),
        partnerId,
      });
      await audit(tx, {
        actor: user.id,
        action: 'payment.submit',
        entityType: 'payment',
        entityId: id,
        after: {
          amount_paisa: input.amount_paisa.toString(),
          method: input.method,
          purpose: input.purpose,
          trx_id: trxId,
          paid_at: paidAt.toISOString(),
          has_proof: !!input.proof_file_id,
          ...(partnerId ? { partner_id: partnerId } : {}),
        },
        ip: ctx.ip,
        deviceId: user.device_id,
      });
      return { id, status: 'pending' as const };
    });
    deps.onSubmitted?.(created.id);
    return created;
  } catch (err) {
    return rethrowDuplicate(deps.pool, err, trxId);
  }
}

// ---- allocation and confirmation ------------------------------------------------------------

async function openItems(
  db: Db,
  memberId: string,
  purpose: PaymentPurpose,
  today: string,
): Promise<{ dues: Outstanding[]; fines: Outstanding[] }> {
  const dues = await db.query(
    `SELECT due_id AS id, outstanding_paisa, due_date > $3::date AS ahead FROM v_due_status
     WHERE member_id = $1 AND outstanding_paisa > 0 AND kind = ANY($2::text[])
     ORDER BY due_date, due_id`,
    [memberId, PURPOSE_DUE_KINDS[purpose] ?? [], today],
  );
  // Fines are paid together with ordinary dues only.
  const fines =
    purpose === 'dues'
      ? await db.query(
          `SELECT s.fine_id AS id, s.outstanding_paisa FROM v_fine_status s
           JOIN fines f ON f.id = s.fine_id
           WHERE s.member_id = $1 AND s.outstanding_paisa > 0
           ORDER BY f.created_at, f.id`,
          [memberId],
        )
      : { rows: [] };
  const map = (r: unknown): Outstanding => {
    const row = r as { id: string; outstanding_paisa: unknown; ahead?: boolean };
    return { id: row.id, outstanding: toBigInt(row.outstanding_paisa), ...(row.ahead ? { ahead: true } : {}) };
  };
  return { dues: dues.rows.map(map), fines: fines.rows.map(map) };
}

function planFor(
  amount: bigint,
  manual: PaymentConfirm['allocations'],
  items: { dues: Outstanding[]; fines: Outstanding[] },
): AllocationPlan {
  return manual
    ? planManualAllocation(amount, manual, items.dues, items.fines)
    : planDefaultAllocation(amount, items.dues, items.fines);
}

/** Manual lines without the given fines (they are cancelled, so no longer open). */
const withoutFines = (manual: PaymentConfirm['allocations'], fines: ReadonlySet<string>) =>
  manual?.filter((l) => l.fine_id === undefined || !fines.has(l.fine_id));

/**
 * Late fines this payment proves wrong (ASSUMPTIONS 130): the money counts as arrived on `onTime`, on
 * or before the due date, and this payment pays the rest of that due in full. Dues are paid before
 * fines in either plan, so leaving the cancelled fines out does not change what the dues receive.
 */
async function finesPaidOnTime(
  tx: pg.PoolClient,
  memberId: string,
  onTime: string,
  amount: bigint,
  manual: PaymentConfirm['allocations'],
  items: { dues: Outstanding[]; fines: Outstanding[] },
): Promise<OnTimeFine[]> {
  const candidates = await onTimeFineCandidates(tx, memberId, onTime);
  if (candidates.length === 0) return [];
  const skip = new Set(candidates.map((c) => c.fine_id));
  const trial = planFor(amount, withoutFines(manual, skip), {
    dues: items.dues,
    fines: items.fines.filter((f) => !skip.has(f.id)),
  });
  return candidates.filter((c) => {
    const owed = items.dues.find((d) => d.id === c.due_id)?.outstanding ?? 0n;
    const paid = trial.lines.reduce((sum, l) => (l.due_id === c.due_id ? sum + l.amount : sum), 0n);
    return paid > 0n && paid === owed;
  });
}

const planOut = (plan: AllocationPlan) => ({
  principal_paisa: plan.principal.toString(),
  fine_paisa: plan.fine.toString(),
  credit_paisa: plan.credit.toString(),
  lines: plan.lines.map((l) => ({
    ...(l.due_id !== undefined ? { due_id: l.due_id } : { fine_id: l.fine_id as string }),
    amount_paisa: l.amount.toString(),
  })),
});

type PlanOut = ReturnType<typeof planOut>;

export interface ConfirmedPayment {
  id: string;
  status: 'confirmed';
  allocation: PlanOut;
  /** Late fines this payment cancelled because it paid on time (ASSUMPTIONS 130). */
  cancelled_fine_ids?: string[];
}

async function isPeriodLocked(tx: pg.PoolClient, date: string): Promise<boolean> {
  const res = await tx.query(
    `SELECT 1 FROM periods WHERE period = $1 AND locked_at IS NOT NULL`,
    [date.slice(0, 7)],
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Steps (a) to (e) of 5.4 in the caller's transaction: lock, allocate, post, mark confirmed, audit
 * and queue the member's notification. Everything commits or nothing does.
 */
async function confirmInTx(
  tx: pg.PoolClient,
  deps: PaymentDeps,
  actor: AuthUser,
  paymentId: string,
  manual: PaymentConfirm['allocations'],
  ctx: ClientCtx,
  action: 'payment.confirm' | 'payment.cashier_entry',
): Promise<ConfirmedPayment> {
  const res = await tx.query(
    `SELECT id, member_id, amount_paisa, method, purpose, status, paid_at, submitted_at, source, note, partner_id
     FROM payments WHERE id = $1 FOR UPDATE`,
    [paymentId],
  );
  const p = res.rows[0] as
    | {
        id: string;
        member_id: string;
        amount_paisa: unknown;
        method: string;
        purpose: PaymentPurpose;
        status: string;
        paid_at: Date;
        submitted_at: Date;
        source: string;
        note: string | null;
        partner_id: string | null;
      }
    | undefined;
  if (!p) throw notFound('payment.not_found', 'Payment not found');
  if (p.status !== 'pending') {
    throw conflict('payment.not_pending', `This payment is already ${p.status}`);
  }

  // Two payments of one member must not be allocated against the same open dues at once.
  await tx.query(`SELECT id FROM members WHERE id = $1 FOR UPDATE`, [p.member_id]);
  // Entry money must arrive within the quote's 7 days (5.9); after that the price is quoted again.
  if (p.purpose === 'entry') await assertEntryQuoteValid(tx, p.member_id, toDhakaDate(new Date(p.paid_at)));

  const order = await ruleString(tx, 'allocation_order', deps.clock.todayDhaka());
  if (order !== 'oldest_principal_then_fines') {
    // The only strategy built; guessing another order would misapply someone's money.
    throw new AppError(500, 'rule.invalid', `Unsupported allocation_order "${order}"`);
  }

  const amount = toBigInt(p.amount_paisa);
  const items = await openItems(tx, p.member_id, p.purpose, deps.clock.todayDhaka());

  // A late fine is cancelled when this money had arrived by the due date (ASSUMPTIONS 130). A member's
  // own submission counts from the later of the day they say they paid and the day they told the app;
  // the cashier's entry counts from the date the cashier gives, with a reason when it is earlier than
  // the day of entry.
  const paidOn = toDhakaDate(new Date(p.paid_at));
  const recordedOn = toDhakaDate(new Date(p.submitted_at));
  const onTime = p.source === 'member_submitted' && recordedOn > paidOn ? recordedOn : paidOn;
  const cancelled =
    p.purpose === 'dues' ? await finesPaidOnTime(tx, p.member_id, onTime, amount, manual, items) : [];
  const backdated = p.source !== 'member_submitted' && paidOn < recordedOn;
  if (cancelled.length > 0 && backdated && !p.note?.trim()) {
    throw badRequest(
      'payment.backdate_reason_required',
      'This entry is dated earlier than today and cancels a late fine; write the reason in the note',
    );
  }
  const dropped = new Set(cancelled.map((f) => f.fine_id));
  // Money sent to a shop becomes gold, and fines are charity money that must never be invested
  // (18.2), so it pays dues only; any rest is the member's credit.
  if (p.partner_id && manual?.some((l) => l.fine_id)) {
    throw badRequest('payment.shop_no_fines', 'Money sent to a shop cannot pay a fine');
  }
  const plan = planFor(amount, withoutFines(manual, dropped), {
    dues: items.dues,
    fines: p.partner_id ? [] : items.fines.filter((f) => !dropped.has(f.id)),
  });
  const now = deps.clock.now();

  // The database only lets confirmed payments carry allocations, so mark it confirmed first.
  await tx.query(
    `UPDATE payments SET status = 'confirmed', confirmed_at = $2, confirmed_by = $3,
                         unallocated_paisa = $4::bigint
     WHERE id = $1`,
    [p.id, now, actor.id, plan.credit.toString()],
  );

  for (const line of plan.lines) {
    await tx.query(
      `INSERT INTO payment_allocations (payment_id, due_id, fine_id, amount_paisa)
       VALUES ($1, $2, $3, $4::bigint)`,
      [p.id, line.due_id ?? null, line.fine_id ?? null, line.amount.toString()],
    );
  }

  await cancelFines(tx, {
    fines: cancelled,
    paymentId: p.id,
    memberId: p.member_id,
    paidOn: onTime,
    reason: backdated ? (p.note?.trim() ?? null) : null,
    actor,
    ip: ctx.ip,
  });
  // The fine job waited for this payment if it was sent in time; what it leaves unpaid is fined now.
  const sentOn = recordedOn > paidOn ? recordedOn : paidOn;
  if (p.purpose === 'dues') await applyFinesForMember(tx, deps.clock, p.member_id, { sentOn });

  // The money arrived on paid_at; if that month is already locked it is booked today instead.
  let entryDate = toDhakaDate(new Date(p.paid_at));
  if (await isPeriodLocked(tx, entryDate)) entryDate = deps.clock.todayDhaka();
  await postEntries(
    tx,
    paymentPostings({
      entryDate,
      method: p.method as Parameters<typeof paymentPostings>[0]['method'],
      memberId: p.member_id,
      paymentId: p.id,
      principalPaisa: plan.principal,
      principalAccount: p.purpose === 'levy' ? 'LEVY_CLEARING' : 'MEMBER_CAPITAL',
      creditPaisa: plan.credit,
      finePaisa: plan.fine,
    }),
    { userId: actor.id, ip: ctx.ip, deviceId: actor.device_id },
  );

  // Sent straight to the shop: the same money is that month's purchase under the standing approval,
  // so it leaves the account it was booked into on the same day (ASSUMPTIONS 131).
  let shopPurchase: { asset_id: string; ledger_seq: string } | null = null;
  if (p.partner_id) {
    const mandate = await mandateFor(tx, p.partner_id, entryDate);
    if (!mandate) throw badRequest('mandate.not_in_force', 'No standing approval covers this shop on that day');
    shopPurchase = await recordPurchase(tx, { userId: actor.id, ip: ctx.ip, deviceId: actor.device_id }, {
      mandate,
      entryDate,
      amountPaisa: amount,
      account: methodAccount(p.method as PaymentMethod),
      memberId: p.member_id,
      paymentId: p.id,
    });
  }

  // Spec 5.9: when the entry due is fully paid, activate the prospective member.
  if (p.purpose === 'entry') {
    const entryDueId = plan.lines.find((l) => l.due_id !== undefined)?.due_id;
    if (entryDueId) {
      const dueStatus = await tx.query(
        `SELECT outstanding_paisa FROM v_due_status WHERE due_id = $1`,
        [entryDueId],
      );
      const outstanding = toBigInt(
        (dueStatus.rows[0] as { outstanding_paisa: unknown } | undefined)?.outstanding_paisa ?? 0,
      );
      if (outstanding === 0n) {
        await activateProspectiveMember(tx, deps, p.member_id);
      }
    }
  }

  await audit(tx, {
    actor: actor.id,
    action,
    entityType: 'payment',
    entityId: p.id,
    after: {
      amount_paisa: amount.toString(),
      member_id: p.member_id,
      entry_date: entryDate,
      allocation: planOut(plan),
      ...(cancelled.length > 0 ? { cancelled_fine_ids: cancelled.map((f) => f.fine_id) } : {}),
      ...(shopPurchase ? { shop_purchase: shopPurchase } : {}),
      // A cashier confirming their own payment is allowed (nobody else can) but visible to the auditor.
      self_confirmed: p.member_id === actor.member_id,
    },
    ip: ctx.ip,
    deviceId: actor.device_id,
  });

  await queueNotification(tx, p.member_id, 'payment_confirmed', `payment_confirmed:${p.id}`, {
    payment_id: p.id,
    amount_paisa: amount.toString(),
    // The member can object to the ledger rows of a payment someone else entered (5.4).
    objection_link: `/menu/ledger?ref_type=payment&ref_id=${p.id}`,
  }, { amount: formatBDT(amount, { digits: 'bn' }) });

  return {
    id: p.id,
    status: 'confirmed',
    allocation: planOut(plan),
    ...(cancelled.length > 0 ? { cancelled_fine_ids: cancelled.map((f) => f.fine_id) } : {}),
  };
}

/**
 * The member's inbox entry; the Phase 2 engine delivers it as a push. The Bengali text is rendered
 * now into `_body` (as `notifyMember` does), since both the push and the notices page show only that;
 * without it the member saw an empty "payment received" card (owner report, 2026-11-05).
 */
async function queueNotification(
  tx: pg.PoolClient,
  memberId: string,
  template: 'payment_confirmed' | 'payment_rejected',
  dedupeKey: string,
  payload: Record<string, string>,
  vars: Record<string, string>,
): Promise<void> {
  const { body } = renderNotification(template, vars);
  await tx.query(
    `INSERT INTO notifications (member_id, template, channel, payload, dedupe_key)
     VALUES ($1, $2, 'push', $3::jsonb, $4)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [memberId, template, JSON.stringify({ ...payload, _body: body }), dedupeKey],
  );
}

/** `POST /payments/:id/confirm` (cashier, step-up). */
export async function confirmPayment(
  deps: PaymentDeps,
  actor: AuthUser,
  paymentId: string,
  body: PaymentConfirm,
  ctx: ClientCtx,
): Promise<ConfirmedPayment> {
  return inTransaction(deps.pool, (tx) =>
    confirmInTx(tx, deps, actor, paymentId, body.allocations, ctx, 'payment.confirm'),
  );
}

/**
 * `POST /payments/cashier-entry` (cashier, step-up): create and confirm in one step. Comes in as
 * `sms_match` when the cashier pasted an SMS, else `cashier_entry`. The member is always notified,
 * which is the second pair of eyes on the cashier's own entries.
 */
export async function cashierEntry(
  deps: PaymentDeps,
  actor: AuthUser,
  input: CashierEntry,
  ctx: ClientCtx,
): Promise<ConfirmedPayment> {
  checkPurpose(input.purpose);
  const paidAt = new Date(input.paid_at);
  checkNotFuture(deps, paidAt);
  const trxId = input.trx_id?.trim() || null;

  try {
    return await inTransaction(deps.pool, async (tx) => {
      const member = await tx.query(`SELECT 1 FROM members WHERE id = $1`, [input.member_id]);
      if ((member.rowCount ?? 0) === 0) throw notFound('member.not_found', 'Member not found');
      const partnerId = await checkShopPayment(tx, input.partner_id, input.purpose, paidAt);
      const id = await insertPayment(tx, {
        memberId: input.member_id,
        amount: input.amount_paisa,
        method: input.method,
        purpose: input.purpose,
        trxId,
        paidAt,
        source: input.raw_sms ? 'sms_match' : 'cashier_entry',
        forPeriods: input.for_periods ?? null,
        proofFileId: null,
        rawSms: input.raw_sms ?? null,
        note: input.note ?? null,
        submittedBy: actor.id,
        submittedAt: deps.clock.now(),
        partnerId,
      });
      return confirmInTx(tx, deps, actor, id, input.allocations, ctx, 'payment.cashier_entry');
    });
  } catch (err) {
    return rethrowDuplicate(deps.pool, err, trxId);
  }
}

/** `POST /payments/:id/reject` (cashier, step-up). A rejected TrxID can be submitted again. */
export async function rejectPayment(
  deps: PaymentDeps,
  actor: AuthUser,
  paymentId: string,
  body: PaymentReject,
  ctx: ClientCtx,
): Promise<{ id: string; status: 'rejected' }> {
  return inTransaction(deps.pool, async (tx) => {
    const res = await tx.query(
      `SELECT member_id, status, purpose, amount_paisa::text AS amount_paisa,
              (GREATEST(paid_at, submitted_at) AT TIME ZONE 'Asia/Dhaka')::date::text AS sent_on
       FROM payments WHERE id = $1 FOR UPDATE`,
      [paymentId],
    );
    const p = res.rows[0] as { member_id: string; status: string; purpose: string; amount_paisa: string; sent_on: string } | undefined;
    if (!p) throw notFound('payment.not_found', 'Payment not found');
    if (p.status !== 'pending') {
      throw conflict('payment.not_pending', `This payment is already ${p.status}`);
    }
    await tx.query(`UPDATE payments SET status = 'rejected', reject_reason = $2 WHERE id = $1`, [
      paymentId,
      body.reason,
    ]);
    // The fine job may have waited for this payment (ASSUMPTIONS 130); without it the due is late.
    if (p.purpose === 'dues') await applyFinesForMember(tx, deps.clock, p.member_id, { sentOn: p.sent_on });
    await audit(tx, {
      actor: actor.id,
      action: 'payment.reject',
      entityType: 'payment',
      entityId: paymentId,
      after: { reason: body.reason },
      ip: ctx.ip,
      deviceId: actor.device_id,
    });
    await queueNotification(tx, p.member_id, 'payment_rejected', `payment_rejected:${paymentId}`, {
      payment_id: paymentId,
      amount_paisa: p.amount_paisa,
      reason: body.reason,
    }, { amount: formatBDT(BigInt(p.amount_paisa), { digits: 'bn' }), reason: body.reason });
    return { id: paymentId, status: 'rejected' as const };
  });
}

// ---- reversal and approvals -----------------------------------------------------------------

/** `POST /payments/:id/reverse-request` (cashier): opens an approval item for the auditor. */
export async function requestReversal(
  deps: PaymentDeps,
  actor: AuthUser,
  paymentId: string,
  reason: string,
  ctx: ClientCtx,
): Promise<{ approval_id: string; status: 'pending' }> {
  return inTransaction(deps.pool, async (tx) => {
    const res = await tx.query(`SELECT status FROM payments WHERE id = $1 FOR UPDATE`, [paymentId]);
    const p = res.rows[0] as { status: string } | undefined;
    if (!p) throw notFound('payment.not_found', 'Payment not found');
    if (p.status !== 'confirmed') {
      throw conflict('payment.not_confirmed', 'Only a confirmed payment can be reversed');
    }
    const open = await tx.query(
      `SELECT id FROM approvals WHERE kind = 'payment_reversal' AND ref_id = $1 AND status = 'pending'`,
      [paymentId],
    );
    if ((open.rowCount ?? 0) > 0) {
      throw conflict('approval.already_pending', 'A reversal is already waiting for approval', {
        approval_id: (open.rows[0] as { id: string }).id,
      });
    }
    const ins = await tx.query(
      `INSERT INTO approvals (kind, ref_id, requested_by, reason)
       VALUES ('payment_reversal', $1, $2, $3) RETURNING id`,
      [paymentId, actor.id, reason],
    );
    const id = (ins.rows[0] as { id: string }).id;
    await audit(tx, {
      actor: actor.id,
      action: 'payment.reverse_request',
      entityType: 'approval',
      entityId: id,
      after: { payment_id: paymentId, reason },
      ip: ctx.ip,
      deviceId: actor.device_id,
    });
    return { approval_id: id, status: 'pending' as const };
  });
}

interface ApprovalRow {
  id: string;
  kind: string;
  ref_id: string;
  requested_by: string;
  reason: string | null;
  status: string;
}

async function lockApproval(tx: pg.PoolClient, id: string, actor: AuthUser): Promise<ApprovalRow> {
  const res = await tx.query(
    `SELECT id, kind, ref_id, requested_by, reason, status FROM approvals WHERE id = $1 FOR UPDATE`,
    [id],
  );
  const a = res.rows[0] as ApprovalRow | undefined;
  if (!a) throw notFound('approval.not_found', 'Approval not found');
  if (a.status !== 'pending') {
    throw conflict('approval.already_decided', `This request is already ${a.status}`);
  }
  // Separation of duties (the table also has a CHECK): nobody decides their own request.
  if (a.requested_by === actor.id) {
    throw forbidden('approval.self_decision', 'You cannot decide your own request');
  }
  if (a.kind !== 'payment_reversal' && a.kind !== 'valuation_update' && a.kind !== 'mandate_purchase_reversal') {
    throw badRequest('approval.kind_unsupported', `Approvals of kind ${a.kind} are not available yet`);
  }
  return a;
}

/** `POST /approvals/:id/approve` (auditor, step-up): performs the reversal in one transaction. */
export async function approveApproval(
  deps: PaymentDeps,
  actor: AuthUser,
  approvalId: string,
  note: string | undefined,
  ctx: ClientCtx,
): Promise<{ id: string; status: 'approved'; payment_id?: string; reversal_seqs?: string[]; valuation_ids?: string[] }> {
  return inTransaction(deps.pool, async (tx) => {
    const a = await lockApproval(tx, approvalId, actor);
    // A shop's value update (ASSUMPTIONS 115): the new value goes on its purchases.
    if (a.kind === 'valuation_update') {
      const out = await applyApprovedValuation(tx, deps.clock, actor, a, note, ctx);
      return { id: approvalId, status: 'approved' as const, ...out };
    }
    const ledger = { userId: actor.id, ip: ctx.ip, deviceId: actor.device_id };
    // A shop purchase the cashier recorded by mistake (ASSUMPTIONS 131).
    if (a.kind === 'mandate_purchase_reversal') {
      const seqs = await undoPurchase(tx, deps.clock, ledger, a.ref_id, a.reason ?? 'Purchase reversed', approvalId);
      await tx.query(`UPDATE approvals SET status = 'approved', decided_by = $2, decided_at = $3, decision_note = $4 WHERE id = $1`, [
        approvalId,
        actor.id,
        deps.clock.now(),
        note ?? null,
      ]);
      await audit(tx, {
        actor: actor.id,
        action: 'mandate.reverse',
        entityType: 'asset',
        entityId: a.ref_id,
        after: { approval_id: approvalId, reason: a.reason, note: note ?? null, reversal_seqs: seqs },
        ip: ctx.ip,
        deviceId: actor.device_id,
      });
      return { id: approvalId, status: 'approved' as const, reversal_seqs: seqs };
    }
    const paymentId = a.ref_id;

    const res = await tx.query(`SELECT status, member_id FROM payments WHERE id = $1 FOR UPDATE`, [paymentId]);
    const p = res.rows[0] as { status: string; member_id: string } | undefined;
    if (!p) throw notFound('payment.not_found', 'Payment not found');
    if (p.status !== 'confirmed') {
      throw conflict('payment.not_confirmed', 'Only a confirmed payment can be reversed');
    }

    const reversals = await reverseReference(tx, LEDGER_REF.payment, paymentId, {
      reason: a.reason ?? 'Payment reversed',
      actor: ledger,
      clock: deps.clock,
    });
    const reversalSeqs = reversals.map((r) => r.seq.toString());
    // Money the member had sent to a shop: its purchase goes with the payment.
    const shop = await tx.query(`SELECT id FROM assets WHERE payment_id = $1`, [paymentId]);
    for (const row of shop.rows as Array<{ id: string }>) {
      reversalSeqs.push(...(await undoPurchase(tx, deps.clock, ledger, row.id, a.reason ?? 'Payment reversed', approvalId)));
    }

    // Negative allocation rows reopen the dues and fines this payment had paid (including credit it
    // had since been spent on). The payment's unspent credit goes with it.
    await tx.query(
      `INSERT INTO payment_allocations (payment_id, due_id, fine_id, amount_paisa)
       SELECT payment_id, due_id, fine_id, -SUM(amount_paisa)
       FROM payment_allocations WHERE payment_id = $1
       GROUP BY payment_id, due_id, fine_id
       HAVING SUM(amount_paisa) > 0`,
      [paymentId],
    );
    await tx.query(`UPDATE payments SET status = 'reversed', unallocated_paisa = 0 WHERE id = $1`, [
      paymentId,
    ]);
    // A fine this payment had cancelled is owed again by itself (the cancellation needs a confirmed
    // payment); a due it had paid in time and never fined is fined as the last fine run would have.
    const paidDues = await tx.query(
      `SELECT DISTINCT due_id FROM payment_allocations WHERE payment_id = $1 AND due_id IS NOT NULL`,
      [paymentId],
    );
    const dueIds = (paidDues.rows as Array<{ due_id: string }>).map((r) => r.due_id);
    if (dueIds.length > 0) await applyFinesForMember(tx, deps.clock, p.member_id, { dueIds });
    await tx.query(
      `UPDATE approvals SET status = 'approved', decided_by = $2, decided_at = $3 WHERE id = $1`,
      [approvalId, actor.id, deps.clock.now()],
    );
    await audit(tx, {
      actor: actor.id,
      action: 'payment.reverse',
      entityType: 'payment',
      entityId: paymentId,
      after: {
        approval_id: approvalId,
        reason: a.reason,
        note: note ?? null,
        reversal_seqs: reversalSeqs,
      },
      ip: ctx.ip,
      deviceId: actor.device_id,
    });
    return {
      id: approvalId,
      status: 'approved' as const,
      payment_id: paymentId,
      reversal_seqs: reversalSeqs,
    };
  });
}

/** `POST /approvals/:id/reject` (auditor, step-up). */
export async function rejectApproval(
  deps: PaymentDeps,
  actor: AuthUser,
  approvalId: string,
  note: string | undefined,
  ctx: ClientCtx,
): Promise<{ id: string; status: 'rejected' }> {
  return inTransaction(deps.pool, async (tx) => {
    const a = await lockApproval(tx, approvalId, actor);
    // The member who sent a value update reads why it was declined.
    if (a.kind === 'valuation_update' && !note) {
      throw badRequest('valuation.reason_required', 'Say why the value update is declined');
    }
    await tx.query(
      `UPDATE approvals SET status = 'rejected', decided_by = $2, decided_at = $3, decision_note = $4 WHERE id = $1`,
      [approvalId, actor.id, deps.clock.now(), note ?? null],
    );
    if (a.kind === 'valuation_update' && note) await notifyValuationRejected(tx, deps.clock, a.ref_id, note);
    await audit(tx, {
      actor: actor.id,
      action: 'approval.reject',
      entityType: 'approval',
      entityId: approvalId,
      after: { kind: a.kind, ref_id: a.ref_id, note: note ?? null },
      ip: ctx.ip,
      deviceId: actor.device_id,
    });
    return { id: approvalId, status: 'rejected' as const };
  });
}

/** `GET /approvals` (cashier, auditor): the requests with who asked, and the payment they concern. */
export async function listApprovals(
  deps: PaymentDeps,
  q: ApprovalsQuery,
): Promise<{ items: unknown[]; next_cursor: string | null }> {
  const cursor = decodeCursor(q.cursor, 2); // [created_at, id]
  const res = await deps.pool.query(
    `SELECT a.id, a.kind, a.ref_id, a.reason, a.status, a.created_at, a.decided_at, a.decision_note,
            COALESCE(vr.partner_id, ma.partner_id) AS partner_id, COALESCE(vp.name, mp.name) AS partner_name,
            vr.base_value_paisa, vr.new_value_paisa,
            ma.acquired_on::text AS purchase_date,
            (SELECT le.amount_paisa::text FROM ledger_entries le WHERE le.ref_type = 'mandate_purchase'
               AND le.ref_id::text = a.ref_id AND le.reverses_seq IS NULL LIMIT 1) AS purchase_amount_paisa,
            vr.as_of::text AS valuation_as_of, vr.proof_file_id AS valuation_proof_file_id,
            ${tsKey('a.created_at')} AS created_key,
            rm.code AS requested_by_code, dm.code AS decided_by_code,
            p.member_id AS payment_member_id, pm.code AS payment_member_code,
            p.amount_paisa AS payment_amount_paisa, p.method AS payment_method,
            p.trx_id AS payment_trx_id
     FROM approvals a
     LEFT JOIN users ru ON ru.id = a.requested_by LEFT JOIN members rm ON rm.id = ru.member_id
     LEFT JOIN users du ON du.id = a.decided_by LEFT JOIN members dm ON dm.id = du.member_id
     LEFT JOIN payments p ON a.kind = 'payment_reversal' AND p.id::text = a.ref_id
     LEFT JOIN members pm ON pm.id = p.member_id
     LEFT JOIN valuation_requests vr ON a.kind = 'valuation_update' AND vr.id::text = a.ref_id
     LEFT JOIN investment_partners vp ON vp.id = vr.partner_id
     LEFT JOIN assets ma ON a.kind = 'mandate_purchase_reversal' AND ma.id::text = a.ref_id
     LEFT JOIN investment_partners mp ON mp.id = ma.partner_id
     WHERE ($1::text IS NULL OR a.status = $1) AND ($2::text IS NULL OR a.kind = $2)
       AND ($3::timestamptz IS NULL OR (a.created_at, a.id) < ($3::timestamptz, $4::uuid))
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT $5`,
    [q.status ?? null, q.kind ?? null, cursor?.[0] ?? null, cursor?.[1] ?? null, q.limit + 1],
  );
  const rows = res.rows as Array<Record<string, unknown> & { id: string; created_key: string }>;
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    items: page.map(({ created_key: _k, payment_amount_paisa, base_value_paisa, new_value_paisa, ...r }) => ({
      ...r,
      payment_amount_paisa: payment_amount_paisa === null ? null : paisaOut(payment_amount_paisa),
      base_value_paisa: base_value_paisa === null || base_value_paisa === undefined ? null : paisaOut(base_value_paisa),
      new_value_paisa: new_value_paisa === null || new_value_paisa === undefined ? null : paisaOut(new_value_paisa),
    })),
    next_cursor: rows.length > q.limit && last ? encodeCursor([last.created_key, last.id]) : null,
  };
}

// ---- reads ----------------------------------------------------------------------------------

const PAYMENT_SELECT = `
  p.id, p.member_id, m.code AS member_code, m.full_name AS member_name, p.amount_paisa, p.method,
  p.purpose, p.trx_id, p.paid_at, p.status, p.source, p.for_periods, p.proof_file_id,
  (p.raw_sms IS NOT NULL) AS has_raw_sms, p.note, p.reject_reason, p.unallocated_paisa,
  p.submitted_at, p.confirmed_at, cm.code AS confirmed_by_code,
  p.partner_id, pp.name AS partner_name,
  ${tsKey('p.paid_at')} AS sort_key
  FROM payments p
  JOIN members m ON m.id = p.member_id
  LEFT JOIN investment_partners pp ON pp.id = p.partner_id
  LEFT JOIN users cu ON cu.id = p.confirmed_by
  LEFT JOIN members cm ON cm.id = cu.member_id`;

type PaymentRow = Record<string, unknown> & { id: string; member_id: string; sort_key: string };

/**
 * Everyone sees who paid how much, by which method and the status (transparency); the TrxID, note,
 * rejection reason and proof belong to the payer, the cashier and the auditor (spec 7).
 */
function shapePayment(row: PaymentRow, viewer: AuthUser): Record<string, unknown> {
  const { sort_key: _key, ...rest } = row;
  const detail = isPrivileged(viewer) || viewer.member_id === row.member_id;
  return {
    ...rest,
    amount_paisa: paisaOut(row['amount_paisa']),
    unallocated_paisa: paisaOut(row['unallocated_paisa']),
    trx_id: detail ? row['trx_id'] : null,
    note: detail ? row['note'] : null,
    reject_reason: detail ? row['reject_reason'] : null,
    proof_file_id: detail ? row['proof_file_id'] : null,
    has_raw_sms: detail ? row['has_raw_sms'] : false,
  };
}

/**
 * `GET /payments?status&member_id&cursor&limit`, most recently paid first. By payment date, not
 * submission: imported history is all submitted at once, and a late submission belongs where it was paid.
 */
export async function listPayments(
  deps: PaymentDeps,
  viewer: AuthUser,
  q: PaymentsQuery,
): Promise<{ items: unknown[]; next_cursor: string | null }> {
  const cursor = decodeCursor(q.cursor, 2); // [paid_at, id]
  const res = await deps.pool.query(
    `SELECT ${PAYMENT_SELECT}
     WHERE ($1::text IS NULL OR p.status = $1) AND ($2::uuid IS NULL OR p.member_id = $2)
       AND ($3::timestamptz IS NULL OR (p.paid_at, p.id) < ($3::timestamptz, $4::uuid))
     ORDER BY p.paid_at DESC, p.id DESC
     LIMIT $5`,
    [q.status ?? null, q.member_id ?? null, cursor?.[0] ?? null, cursor?.[1] ?? null, q.limit + 1],
  );
  const rows = res.rows as PaymentRow[];
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => shapePayment(r, viewer)),
    next_cursor: rows.length > q.limit && last ? encodeCursor([last.sort_key, last.id]) : null,
  };
}

/**
 * `GET /payments/:id`: the list row plus what was allocated, the raw SMS (payer, cashier, auditor,
 * audited as a sensitive read, 19.4) and, for the cashier on a pending payment, a preview of what
 * confirming would do (for the confirmation sheet).
 */
export async function getPayment(
  deps: PaymentDeps,
  viewer: AuthUser,
  id: string,
  ctx: ClientCtx,
): Promise<Record<string, unknown>> {
  const res = await deps.pool.query(`SELECT ${PAYMENT_SELECT} WHERE p.id = $1`, [id]);
  const row = res.rows[0] as PaymentRow | undefined;
  if (!row) throw notFound('payment.not_found', 'Payment not found');
  const out = shapePayment(row, viewer);
  const detail = isPrivileged(viewer) || viewer.member_id === row.member_id;

  const allocations = await deps.pool.query(
    `SELECT a.due_id, a.fine_id, d.period, d.kind AS due_kind, SUM(a.amount_paisa) AS amount_paisa
     FROM payment_allocations a
     LEFT JOIN dues d ON d.id = a.due_id
     WHERE a.payment_id = $1
     GROUP BY a.due_id, a.fine_id, d.period, d.kind
     HAVING SUM(a.amount_paisa) <> 0
     ORDER BY d.period NULLS LAST`,
    [id],
  );
  out['allocations'] = (allocations.rows as Array<Record<string, unknown>>).map((a) => ({
    ...a,
    amount_paisa: paisaOut(a['amount_paisa']),
  }));

  out['raw_sms'] = null;
  if (detail && row['has_raw_sms']) {
    const sms = await deps.pool.query(`SELECT raw_sms FROM payments WHERE id = $1`, [id]);
    out['raw_sms'] = (sms.rows[0] as { raw_sms: string }).raw_sms;
    await audit(deps.pool, {
      actor: viewer.id,
      action: 'payment.view_raw_sms',
      entityType: 'payment',
      entityId: id,
      ip: ctx.ip,
      deviceId: viewer.device_id,
    });
  }

  out['preview'] = null;
  if (viewer.roles.includes('cashier') && row['status'] === 'pending') {
    const items = await openItems(deps.pool, row.member_id, (row['purpose'] ?? 'dues') as PaymentPurpose, deps.clock.todayDhaka());
    out['preview'] = planOut(planDefaultAllocation(toBigInt(row['amount_paisa']), items.dues, items.fines));
  }
  return out;
}

/**
 * `GET /payments/entry-preview` (cashier): every open due and fine of the member, one per row, in the
 * order the default allocation pays them (`confirmInTx`), plus the credit already held and the latest
 * monthly due. The entry sheet fills these rows top down with the typed amount, so it shows where the
 * money will go before anything is posted. Read-only.
 */
export async function entryPreview(deps: PaymentDeps, input: EntryPreviewQuery): Promise<Record<string, unknown>> {
  const member = await deps.pool.query(`SELECT 1 FROM members WHERE id = $1`, [input.member_id]);
  if (member.rowCount === 0) throw notFound('member.not_found', 'Member not found');

  const { dues, fines } = await openItems(deps.pool, input.member_id, input.purpose, deps.clock.todayDhaka());
  // The order `planDefaultAllocation` pays in, so the sheet can fill the list top down and match it.
  const order: Array<{ id: string; fine: boolean; ahead: boolean }> = [
    ...dues.filter((d) => !d.ahead).map((d) => ({ id: d.id, fine: false, ahead: false })),
    ...fines.map((f) => ({ id: f.id, fine: true, ahead: false })),
    ...dues.filter((d) => d.ahead).map((d) => ({ id: d.id, fine: false, ahead: true })),
  ];
  const outstanding = new Map([...dues, ...fines].map((x) => [x.id, x.outstanding]));
  const details = await deps.pool.query(
    `SELECT d.id, d.period, d.kind, v.due_date::text AS due_date, d.amount_paisa FROM dues d JOIN v_due_status v ON v.due_id = d.id WHERE d.id = ANY($1::uuid[])
     UNION ALL
     SELECT f.id, d.period, 'fine', NULL, f.amount_paisa FROM fines f LEFT JOIN dues d ON d.id = f.due_id WHERE f.id = ANY($2::uuid[])`,
    [dues.map((d) => d.id), fines.map((f) => f.id)],
  );
  type Detail = { id: string; period: string | null; kind: string; due_date: string | null; amount_paisa: unknown };
  const byId = new Map((details.rows as Detail[]).map((r) => [r.id, r]));

  const credit = await deps.pool.query(
    `SELECT COALESCE(SUM(unallocated_paisa), 0) AS c FROM payments WHERE member_id = $1 AND status = 'confirmed'`,
    [input.member_id],
  );
  // The latest monthly due prices the months ahead that have no due yet (ASSUMPTIONS 99).
  const monthly = await deps.pool.query(
    `SELECT period, amount_paisa FROM dues WHERE member_id = $1 AND kind = 'monthly' ORDER BY period DESC LIMIT 1`,
    [input.member_id],
  );
  const last = monthly.rows[0] as { period: string; amount_paisa: unknown } | undefined;

  return {
    items: order.map((o) => {
      const d = byId.get(o.id) as Detail;
      return {
        ...(o.fine ? { fine_id: o.id } : { due_id: o.id }),
        period: d.period,
        kind: d.kind,
        due_date: d.due_date,
        ahead: o.ahead,
        amount_paisa: paisaOut(d.amount_paisa),
        outstanding_paisa: (outstanding.get(o.id) as bigint).toString(),
      };
    }),
    credit_paisa: toBigInt((credit.rows[0] as { c: unknown }).c).toString(),
    monthly: input.purpose === 'dues' && last ? { period: last.period, amount_paisa: paisaOut(last.amount_paisa) } : null,
  };
}

// ---- SMS parsing ----------------------------------------------------------------------------

/**
 * `POST /payments/parse-sms` (cashier): parse and look for the pending payment it belongs to: the
 * same TrxID, or the same amount paid within 3 days of the SMS time. Members give the last 4 digits
 * of the sending number instead of a TrxID (kept in the note, ASSUMPTIONS 126), so an amount match
 * whose note holds the SMS sender's last 4 digits counts as exact too. It only suggests (5.4).
 */
export async function parseSms(deps: PaymentDeps, input: ParseSms): Promise<Record<string, unknown>> {
  const parsed = parsePaymentSms(input.text);
  const matches: unknown[] = [];

  if (parsed.parsed && parsed.amount_paisa !== null) {
    const when = parsed.paid_at ? new Date(parsed.paid_at) : deps.clock.now();
    const senderDigits = parsed.counterparty_phone?.replace(/\D/g, '');
    const last4 = senderDigits && senderDigits.length >= 4 ? senderDigits.slice(-4) : null;
    const res = await deps.pool.query(
      `SELECT p.id, p.member_id, m.code AS member_code, p.amount_paisa,
              COALESCE($1::text IS NOT NULL AND upper(trim(p.trx_id)) = upper($1::text), false)
                AS trx_match,
              COALESCE($5::text IS NOT NULL AND p.note ~ ('(^|[^0-9])' || $5::text || '([^0-9]|$)'), false)
                AS phone_match
       FROM payments p JOIN members m ON m.id = p.member_id
       WHERE p.status = 'pending'
         AND (($1::text IS NOT NULL AND upper(trim(p.trx_id)) = upper($1::text))
              OR (p.amount_paisa = $2::bigint
                  AND abs(extract(epoch FROM (p.paid_at - $3::timestamptz))) <= $4::int * 86400))
       ORDER BY trx_match DESC, phone_match DESC, p.submitted_at`,
      [parsed.trx_id, parsed.amount_paisa.toString(), when, SMS_MATCH_WINDOW_DAYS, last4],
    );
    for (const r of res.rows as Array<Record<string, unknown>>) {
      const sameAmount = toBigInt(r['amount_paisa']) === parsed.amount_paisa;
      const byTrx = r['trx_match'] === true;
      const byPhone = r['phone_match'] === true;
      matches.push({
        payment_id: r['id'],
        match_type: byTrx ? 'trx_id' : 'amount_phone',
        member_id: r['member_id'],
        member_code: r['member_code'],
        amount_paisa: paisaOut(r['amount_paisa']),
        exact: (byTrx || byPhone) && sameAmount,
      });
    }
  }

  return {
    parsed: parsed.parsed,
    method: parsed.method,
    amount_paisa: parsed.amount_paisa === null ? null : parsed.amount_paisa.toString(),
    trx_id: parsed.trx_id,
    paid_at: parsed.paid_at,
    counterparty_phone: parsed.counterparty_phone,
    balance_paisa: parsed.balance_paisa === null ? null : parsed.balance_paisa.toString(),
    matches,
  };
}

