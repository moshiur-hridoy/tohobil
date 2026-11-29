import { sendQueuedNotifications, type NotificationDeps } from './service';

/**
 * Delivers waiting notifications every minute without the job scheduler, for a server whose automatic
 * jobs are off (`SEND_NOTIFICATIONS=on`, ASSUMPTIONS 147). It only sends what is already queued: it
 * creates no dues, fines or reminders and closes no vote. A plain timer on purpose: a pg-boss schedule
 * needs the cron queue, and an older version that finds that queue after a rollback runs every job
 * (ASSUMPTIONS 141).
 */
export function startNotificationSender(
  deps: NotificationDeps,
  intervalMs = 60_000,
): { stop(): Promise<void> } {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();

  // The next run is timed only after this one ends, so two runs never send the same row.
  const run = async (): Promise<void> => {
    try {
      await sendQueuedNotifications(deps);
    } catch (err) {
      deps.log.error({ err }, 'Sending notifications failed; trying again on the next run');
    }
    if (!stopped) timer = setTimeout(tick, intervalMs);
  };
  const tick = (): void => {
    running = run();
  };
  tick();

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
