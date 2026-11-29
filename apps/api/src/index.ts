import { buildApp } from './app';
import { createPool } from './lib/db';
import { autoJobsOn, loadEnv, sendOnlyOn, EnvError } from './lib/env';
import { createLogger } from './lib/logger';
import { systemClock } from '@barakah/shared';
import { createScheduler } from './jobs';
import { startNotificationSender } from './notifications/sender';
import { createSmsProvider } from './notifications/providers/sms';
import { createPushSender, vapidFromEnv } from './notifications/providers/push';

async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const clock = systemClock;

  const pool = createPool(env.DATABASE_URL, {
    onError: (err) => logger.error({ err }, 'Idle database client error'),
  });

  const pushSender = createPushSender({
    fcmFile: env.FCM_SERVICE_ACCOUNT_JSON_PATH,
    vapid: vapidFromEnv(env),
    log: logger,
  });

  const smsProvider = createSmsProvider(
    {
      provider: env.SMS_PROVIDER,
      httpUrl: env.SMS_HTTP_URL,
      apiKey: env.SMS_HTTP_API_KEY,
      senderId: env.SMS_SENDER_ID,
      bodyTemplate: env.SMS_HTTP_BODY_TEMPLATE,
    },
    logger,
  );

  const app = await buildApp({ env, db: pool, logger, clock, pushSender, smsProvider });

  const scheduler = createScheduler(env.DATABASE_URL, {
    env,
    pool,
    clock,
    log: logger,
    pushSender,
    smsProvider,
  });

  await app.listen({ port: env.PORT, host: env.HOST });
  const jobsOn = autoJobsOn(env);
  if (jobsOn) await scheduler.start();
  else logger.warn('Automatic jobs are OFF: no dues, fines, reminders or vote closing. See docs/RUNBOOK.md.');
  const sender = sendOnlyOn(env)
    ? startNotificationSender({ pool, clock, log: logger, pushSender, smsProvider })
    : null;
  if (sender) logger.info('Sending notifications is ON: waiting notifications go out every minute.');
  else if (!jobsOn) logger.warn('Notifications are NOT sent to phones (SEND_NOTIFICATIONS is not on).');
  logger.info(
    { port: env.PORT, host: env.HOST, version: env.APP_VERSION },
    'Barakah API started',
  );

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');
    try {
      if (jobsOn) await scheduler.stop();
      await sender?.stop();
      await app.close();
      await pool.end();
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'Unhandled promise rejection');
  });
}

main().catch((err: unknown) => {
  if (err instanceof EnvError) {
    console.error(err.message);
  } else {
    console.error('Failed to start server:', err);
  }
  process.exit(1);
});
