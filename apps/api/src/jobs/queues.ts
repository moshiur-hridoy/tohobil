import type PgBoss from 'pg-boss';

/**
 * pg-boss's own queue: every cron schedule is first sent here and forwarded to the real queue. The
 * library tries to create it when it starts, but the app role may not attach its partition and the
 * library swallows that error, so without this queue no scheduled job ever runs (ASSUMPTIONS 136).
 */
export const CRON_QUEUE = '__pgboss__send-it';

/**
 * Create every queue the scheduler needs; run as the role that owns the pg-boss tables. Idempotent.
 * The cron queue exists only while the automatic jobs are on, and is removed when they are off: an
 * older version starts its scheduler whatever AUTO_JOBS says, so going back to one must find no cron
 * queue (ASSUMPTIONS 141).
 */
export async function createJobQueues(boss: PgBoss, jobsOn: boolean): Promise<void> {
  if (jobsOn) await boss.createQueue(CRON_QUEUE);
  else await removeCronQueue(boss);
  for (const name of JOB_QUEUES) await boss.createQueue(name, { name, policy: 'singleton' });
}

/**
 * pg-boss's `deleteQueue` fails while the queue still holds messages, finished ones included, which is
 * always the case once the jobs have run. They are the library's own timer messages, so they go first,
 * in the same transaction (one multi-statement query) and with the queue row locked against a still
 * running api adding another.
 */
async function removeCronQueue(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(CRON_QUEUE))) return;
  await boss.getDb().executeSql(
    `SELECT 1 FROM pgboss.queue WHERE name = '${CRON_QUEUE}' FOR UPDATE;
     DELETE FROM pgboss.job WHERE name = '${CRON_QUEUE}';
     SELECT pgboss.delete_queue('${CRON_QUEUE}')`,
    [],
  );
}

/** Every pg-boss queue the scheduler works. `pnpm migrate` creates them as the owning role. */
export const JOB_QUEUES = [
  'send-notifications',
  'finalize-proposals',
  'member-status',
  'generate-dues',
  'apply-fines',
  'remind-dues',
  'notify-fines',
  'pending-payment-alert',
  'cleanup',
  'sms-fallback',
  'generate-rent-expected',
  'verify-ledger',
  'backup-watch',
  'zakat-notice',
  'meeting-draft',
  'meeting-reminders',
] as const;
