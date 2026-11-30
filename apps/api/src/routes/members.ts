import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  contactLogEntrySchema,
  memberContactUpdateSchema,
  memberPhotoSchema,
  memberListQuerySchema,
  memberUpdateSchema,
  shareHoldingsQuerySchema,
  uuidSchema,
  positivePaisaSchema,
  PAYMENT_METHODS,
  SETTLEMENT_KINDS,
} from '@barakah/shared';
import { requireAuth, type Guards } from '../auth/guards';
import { inTransaction } from '../lib/tx';
import type { LedgerActor } from '../ledger/service';
import type { PushSender } from '../notifications/providers/push';
import type { SmsProvider } from '../notifications/providers/sms';
import type { Logger } from 'pino';
import {
  getMember,
  listMembers,
  listShareHoldings,
  listShareRegister,
  setMemberPhoto,
  updateMemberContact,
  updateOwnProfile,
  type MemberDeps,
} from '../members/service';
import { reinstateMember } from '../members/status';
import { currentEntryQuote, requoteEntry } from '../members/entry';
import { addContactLogEntry, listContactLog } from '../members/contact';
import { estimateSettlement, listSettlements, recordSettlementPayout } from '../members/settlement';

const idParams = z.object({ id: uuidSchema });

export interface MemberRouteDeps extends MemberDeps {
  pushSender: PushSender;
  smsProvider: SmsProvider;
  log?: Logger;
}

function statusDeps(deps: MemberRouteDeps) {
  return {
    pool: deps.pool,
    clock: deps.clock,
    pushSender: deps.pushSender,
    smsProvider: deps.smsProvider,
    log: deps.log,
  };
}

/** Members, share register and share holdings (spec 7). Every route needs a logged-in user. */
export function memberRoutes(deps: MemberRouteDeps, guards: Guards) {
  return async function register(instance: FastifyInstance): Promise<void> {
    const app = instance.withTypeProvider<ZodTypeProvider>();
    const { authenticate, requireRole, requireStepUp } = guards;
    const cashierStepUp = [authenticate, requireRole('cashier'), requireStepUp];

    app.get(
      '/members',
      { preValidation: authenticate, schema: { querystring: memberListQuerySchema } },
      (req) => listMembers(deps, requireAuth(req), req.query),
    );

    app.get('/members/:id', { preValidation: authenticate, schema: { params: idParams } }, (req) =>
      getMember(deps, requireAuth(req), req.params.id),
    );

    app.patch(
      '/members/me',
      { preValidation: authenticate, schema: { body: memberUpdateSchema } },
      (req) => updateOwnProfile(deps, requireAuth(req), req.body, { ip: req.ip }),
    );

    app.put(
      '/members/:id/photo',
      {
        preValidation: [authenticate, requireRole('cashier')],
        schema: { params: idParams, body: memberPhotoSchema },
      },
      (req) => setMemberPhoto(deps, requireAuth(req), req.params.id, req.body, { ip: req.ip }),
    );

    app.patch(
      '/members/:id/contact',
      {
        preValidation: [authenticate, requireRole('cashier')],
        schema: { params: idParams, body: memberContactUpdateSchema },
      },
      (req) => updateMemberContact(deps, requireAuth(req), req.params.id, req.body, { ip: req.ip }),
    );

    app.get(
      '/members/:id/status-history',
      { preValidation: authenticate, schema: { params: idParams } },
      async (req) => {
        const rows = (
          await deps.pool.query(
            `SELECT id, from_status, to_status, reason, proposal_id, created_by, created_at
             FROM member_status_events
             WHERE member_id = $1
             ORDER BY created_at DESC, id DESC`,
            [req.params.id],
          )
        ).rows;
        return { items: rows };
      },
    );

    app.post(
      '/members/:id/contact-log',
      { preValidation: cashierStepUp, schema: { params: idParams, body: contactLogEntrySchema } },
      async (req) => {
        const user = requireAuth(req);
        return addContactLogEntry(
          deps.pool,
          req.params.id,
          req.body.kind,
          req.body.outcome ?? null,
          req.body.note ?? null,
          user.id,
        );
      },
    );

    app.get(
      '/members/:id/contact-log',
      {
        preValidation: [authenticate, requireRole('cashier')],
        schema: { params: idParams, querystring: z.object({ limit: z.coerce.number().min(1).max(200).default(50) }) },
      },
      async (req) => {
        return listContactLog(deps.pool, req.params.id, req.query.limit);
      },
    );

    app.post(
      '/members/:id/reinstate',
      { preValidation: cashierStepUp, schema: { params: idParams } },
      async (req) => {
        const user = requireAuth(req);
        await inTransaction(deps.pool, async (tx) =>
          reinstateMember(tx, statusDeps(deps), req.params.id, null, user.id),
        );
        return { id: req.params.id, status: 'active' };
      },
    );

    // A prospective member's entry quote (5.9), and a fresh one at today's price once it has lapsed.
    app.get(
      '/members/:id/entry-quote',
      { preValidation: authenticate, schema: { params: idParams } },
      async (req) => ({ quote: await currentEntryQuote(deps.pool, deps.clock, req.params.id) }),
    );

    app.post(
      '/members/:id/entry-quote',
      { preValidation: cashierStepUp, schema: { params: idParams } },
      async (req) => {
        const user = requireAuth(req);
        const entryDeps = { ...statusDeps(deps), log: deps.log as Logger };
        return { quote: await inTransaction(deps.pool, (tx) => requoteEntry(tx, entryDeps, user.id, req.params.id)) };
      },
    );

    const settlementPayoutSchema = z.object({
      payout_id: uuidSchema,
      amount_paisa: positivePaisaSchema,
      method: z.enum(PAYMENT_METHODS),
      trx_id: z.string().trim().max(100).optional(),
      note: z.string().trim().max(500).optional(),
    });

    // The net a settlement of this kind would pay today, to suggest on the cashier's form. Saves nothing.
    app.get(
      '/members/:id/settlement-estimate',
      {
        preValidation: [authenticate, requireRole('cashier')],
        schema: { params: idParams, querystring: z.object({ kind: z.enum(SETTLEMENT_KINDS) }) },
      },
      (req) => estimateSettlement(deps.pool, deps.clock, req.params.id, req.query.kind),
    );

    app.get(
      '/settlements',
      { preValidation: authenticate, schema: { querystring: z.object({ member_id: uuidSchema.optional() }) } },
      (req) => listSettlements(deps.pool, requireAuth(req), req.query.member_id),
    );

    app.post(
      '/settlements/:id/payouts',
      { preValidation: cashierStepUp, schema: { params: idParams, body: settlementPayoutSchema } },
      async (req) => {
        const user = requireAuth(req);
        const actor: LedgerActor = {
          userId: user.id,
          ip: req.ip,
          deviceId: user.device_id,
        };
        await inTransaction(deps.pool, async (tx) =>
          recordSettlementPayout(
            tx,
            statusDeps(deps),
            req.body.payout_id,
            {
              amount_paisa: BigInt(req.body.amount_paisa),
              method: req.body.method,
              trx_id: req.body.trx_id ?? null,
              note: req.body.note ?? null,
            },
            actor,
          ),
        );
        return { id: req.body.payout_id, recorded: true };
      },
    );

    app.get('/share-register', { preValidation: authenticate }, () => listShareRegister(deps.pool));

    app.get(
      '/share-holdings',
      { preValidation: authenticate, schema: { querystring: shareHoldingsQuerySchema } },
      (req) => listShareHoldings(deps, req.query),
    );
  };
}
