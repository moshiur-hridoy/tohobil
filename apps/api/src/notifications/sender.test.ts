import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { createFakeClock } from '@barakah/shared';
import { sendOnlyOn } from '../lib/env';
import { createTestDb, type TestDb } from '../test/db-harness';
import { seedFund, type Fund } from '../test/fund-fixture';
import type { PushSender } from './providers/push';
import { startNotificationSender } from './sender';
import type { NotificationDeps } from './service';

/** Phone notifications can be sent while every other automatic job stays off (ASSUMPTIONS 147). */
describe('send-only switch', () => {
  it('runs only when asked for and the scheduled jobs are off', () => {
    const production = { NODE_ENV: 'production' };
    expect(sendOnlyOn(production)).toBe(false);
    expect(sendOnlyOn({ ...production, SEND_NOTIFICATIONS: '' })).toBe(false);
    expect(sendOnlyOn({ ...production, SEND_NOTIFICATIONS: 'off' })).toBe(false);
    expect(sendOnlyOn({ ...production, SEND_NOTIFICATIONS: 'on' })).toBe(true);
    // The scheduler already sends: a second sender would deliver everything twice.
    expect(sendOnlyOn({ ...production, SEND_NOTIFICATIONS: 'on', AUTO_JOBS: 'on' })).toBe(false);
    expect(sendOnlyOn({ NODE_ENV: 'development', SEND_NOTIFICATIONS: 'on' })).toBe(false);
    expect(sendOnlyOn({ NODE_ENV: 'development', SEND_NOTIFICATIONS: 'on', AUTO_JOBS: 'off' })).toBe(true);
  });

  describe('the sender', () => {
    let db: TestDb | null = null;
    let fund: Fund;
    const now = new Date('2026-05-10T06:00:00Z');

    beforeAll(async () => {
      db = await createTestDb();
      if (!db) return;
      fund = await seedFund(db.admin);
      await db.admin.query(
        `INSERT INTO devices (user_id, platform, install_id, fcm_token) VALUES ($1, 'android', 'phone-1', 'token-1')`,
        [fund.users.M03],
      );
    }, 120_000);
    afterAll(async () => {
      await db?.close();
    });

    const queue = (key: string, scheduledFor: string) =>
      db!.admin.query(
        `INSERT INTO notifications (member_id, template, channel, payload, dedupe_key, scheduled_for)
         VALUES ($1, 'custom_notice', 'push', $2::jsonb, $3, $4)`,
        [fund.members.M03, JSON.stringify({ _title: key, _body: key }), key, scheduledFor],
      );
    const status = async (key: string): Promise<string> =>
      (await db!.admin.query(`SELECT status FROM notifications WHERE dedupe_key = $1`, [key])).rows[0].status;
    const count = async (table: 'dues' | 'fines' | 'notifications'): Promise<number> =>
      Number((await db!.admin.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

    const deps = (pushSender: PushSender, pool = db!.app): NotificationDeps => ({
      pool,
      clock: createFakeClock(now),
      log: pino({ level: 'silent' }),
      pushSender,
      smsProvider: { send: async () => ({ ok: true }) },
    });
    const recordingSender = (titles: string[]): PushSender => ({
      send: async (tokens, title) => {
        titles.push(title ?? '');
        return tokens.map(() => ({ ok: true }));
      },
    });

    it('sends what is waiting, now and later, and creates nothing', async (ctx) => {
      if (!db) return ctx.skip();
      await queue('too-old', '2026-05-07T06:00:00Z');
      await queue('waiting', '2026-05-10T05:00:00Z');
      await queue('tomorrow', '2026-05-11T05:00:00Z');
      const titles: string[] = [];
      const sender = startNotificationSender(deps(recordingSender(titles)), 20);
      try {
        await vi.waitFor(async () => expect(await status('waiting')).toBe('sent'));
        await queue('added-while-running', '2026-05-10T05:30:00Z');
        await vi.waitFor(async () => expect(await status('added-while-running')).toBe('sent'));
      } finally {
        await sender.stop();
      }
      expect(titles).toEqual(['waiting', 'added-while-running']);
      expect(await status('too-old')).toBe('skipped');
      expect(await status('tomorrow')).toBe('queued');
      expect(await count('dues')).toBe(0);
      expect(await count('fines')).toBe(0);
      expect(await count('notifications')).toBe(4);
    });

    it('sends nothing after it is stopped', async (ctx) => {
      if (!db) return ctx.skip();
      const sender = startNotificationSender(deps(recordingSender([])), 20);
      await sender.stop();
      await queue('after-stop', '2026-05-10T05:00:00Z');
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(await status('after-stop')).toBe('queued');
    });

    it('keeps going after a failed run', async (ctx) => {
      if (!db) return ctx.skip();
      await queue('after-failure', '2026-05-10T05:00:00Z');
      let failures = 1;
      const flaky = new Proxy(db.app, {
        get(target, prop, receiver) {
          if (prop === 'query' && failures-- > 0) return async () => Promise.reject(new Error('database restarting'));
          const value = Reflect.get(target, prop, receiver) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const sender = startNotificationSender(deps(recordingSender([]), flaky), 20);
      try {
        await vi.waitFor(async () => expect(await status('after-failure')).toBe('sent'));
      } finally {
        await sender.stop();
      }
    });
  });
});
