import type { JobDeps } from '../index';
import { inTransaction } from '../../lib/tx';
import { ruleBool, ruleInt } from '../../lib/rules';
import {
  cancelSuspensionDrafts,
  computeConsecutiveUnpaidMonths,
  currentFinalNotice,
  draftSuspensionVote,
  issueFinalNotice,
  suspendMember,
  transitionMemberStatus,
  type StatusDeps,
} from '../../members/status';
import { audit } from '../../lib/audit';

export async function statusJob(deps: JobDeps): Promise<void> {
  const today = deps.clock.todayDhaka();
  const ruleAsOf = `${today.slice(0, 7)}-01`;
  const now = deps.clock.now();

  const warningAfter = await ruleInt(deps.pool, 'warning_after_months', ruleAsOf);
  const suspensionAfter = await ruleInt(deps.pool, 'suspension_after_consecutive_unpaid_months', ruleAsOf);
  const finalNoticeDays = await ruleInt(deps.pool, 'final_notice_days', ruleAsOf);
  const autoSuspend = await ruleBool(deps.pool, 'auto_suspend', ruleAsOf);

  const statusDeps: StatusDeps = {
    pool: deps.pool,
    clock: deps.clock,
    pushSender: deps.pushSender,
    smsProvider: deps.smsProvider,
    log: deps.log,
  };

  const author = await findSystemAuthor(deps.pool);

  await inTransaction(deps.pool, async (db) => {
    // Only active/warning members can enter this flow; suspended/exited are excluded.
    const members = (await db.query(
      `SELECT m.id, m.code, m.full_name, m.status, m.phone
       FROM members m
       WHERE m.status IN ('active', 'warning')
       ORDER BY m.code
       FOR UPDATE OF m`
    )).rows as Array<{
      id: string;
      code: string;
      full_name: string;
      status: string;
      phone: string;
    }>;

    for (const member of members) {
      const consecutive = await computeConsecutiveUnpaidMonths(db, member.id, today);

      // Every status change here is dated by the job's clock and leaves an event and an audit entry.
      const record = async (from: string, to: string, action: string, reason: string) => {
        await transitionMemberStatus(db, member.id, from, to, reason, null, null, now);
        await audit(db, {
          actor: null,
          action,
          entityType: 'member',
          entityId: member.id,
          before: { status: from },
          after: { status: to, consecutive_unpaid_months: consecutive },
          ip: undefined,
          deviceId: null,
        });
      };

      // Active member crosses the courtesy warning threshold. A final notice waits for a later run.
      if (member.status === 'active') {
        if (consecutive >= warningAfter) {
          await record('active', 'warning', 'member.status.warning', `${consecutive} consecutive month(s) with outstanding dues or fines`);
        }
        continue;
      }

      // Paid down below the suspension level: a draft the system made is no longer wanted.
      if (consecutive < suspensionAfter) await cancelSuspensionDrafts(db, member.id);

      // Paid down below the warning level (one month owed is only fined): the warning is lifted.
      if (consecutive < warningAfter) {
        await record('warning', 'active', 'member.status.warning_cleared', `Warning lifted: ${consecutive} consecutive month(s) outstanding`);
        continue;
      }

      const noticedAt = await currentFinalNotice(db, member.id);

      // Below the suspension level again: the old notice lapses, so the next time starts with a new one.
      if (consecutive < suspensionAfter) {
        if (noticedAt) {
          await record('warning', 'warning', 'member.status.final_notice_lapsed', `Final notice lapsed: ${consecutive} consecutive month(s) outstanding`);
        }
        continue;
      }

      // Warning member at the suspension threshold: final notice first, anything further only after its days.
      if (!noticedAt) {
        await issueFinalNotice(db, statusDeps, member.id);
        continue;
      }
      if (now.getTime() - noticedAt.getTime() < finalNoticeDays * 24 * 3600_000) continue;

      if (!autoSuspend) {
        // The members decide: only a draft is made (ASSUMPTIONS 140).
        if (author) {
          await draftSuspensionVote(db, { memberId: member.id, name: member.full_name, noticedAt, days: finalNoticeDays, months: consecutive, createdBy: author, at: now });
        }
      } else {
        // Only if the members switch the rule back on: an executed proposal with no vote (18.5).
        const proposalRes = await db.query(
          `INSERT INTO proposals
             (type, title, description, subject_member_id, payload, status,
              created_by, opens_at, closes_at, basis, threshold_kind,
              eligible_count, eligible_weight, threshold, threshold_weight,
              yes_count, yes_weight, finalized_at, executed_at, executed_by,
              clause_ref)
           VALUES (
             'suspension', $2, $3, $1, $4, 'executed',
             $5, now(), now(), 'member', 'majority', 0, 0, 0, 0, 0, 0,
             now(), now(), $5, '2.4')
           RETURNING id`,
          [
            member.id,
            `Automated suspension of ${member.code}`,
            `Final notice issued ${finalNoticeDays} days ago; arrears remain unpaid. System created and executed under clause 2.4. Any member may open a review vote.`,
            JSON.stringify({
              member_id: member.id,
              reason: 'Unpaid arrears after final notice (clause 2.4)',
            }),
            author,
          ],
        );
        const proposalId = (proposalRes.rows[0] as { id: string }).id;
        await suspendMember(db, statusDeps, member.id, proposalId, author);
      }
    }

    await audit(db, {
      actor: null,
      action: 'job.member_status',
      entityType: 'system',
      entityId: 'member-status',
      after: {
        today,
        warning_after_months: warningAfter,
        suspension_after_consecutive_unpaid_months: suspensionAfter,
        final_notice_days: finalNoticeDays,
        auto_suspend: autoSuspend,
      },
      ip: undefined,
      deviceId: null,
    });
  });
}

/** Who a system-made proposal is recorded under: the auditor, or the cashier when there is none. */
async function findSystemAuthor(pool: JobDeps['pool']): Promise<string | undefined> {
  const res = await pool.query(
    `SELECT u.id FROM users u
     WHERE ('auditor' = ANY(u.roles) OR 'cashier' = ANY(u.roles)) AND u.status <> 'disabled'
     ORDER BY ('auditor' = ANY(u.roles)) DESC, u.id LIMIT 1`,
  );
  return (res.rows[0] as { id: string } | undefined)?.id;
}
