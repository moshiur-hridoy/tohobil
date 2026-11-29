import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pino from 'pino';
import { createFakeClock } from '@barakah/shared';
import { createTestDb, type TestDb } from '../test/db-harness';
import { seedFund, type Fund } from '../test/fund-fixture';
import { isInQuietHours, NIGHT_TEMPLATES, nextAllowedSendTime } from './catalog';
import { sendQueuedNotifications } from './service';

const dhaka = (local: string): Date => new Date(`${local}+06:00`);

/** Nothing ordinary reaches a phone between 21:00 and 08:00, however it was queued (ASSUMPTIONS 148). */
describe('quiet hours', () => {
  it('runs from 21:00 to 08:00 in Dhaka', () => {
    expect(isInQuietHours(dhaka('2026-03-10T20:59:00'))).toBe(false);
    expect(isInQuietHours(dhaka('2026-03-10T21:00:00'))).toBe(true);
    expect(isInQuietHours(dhaka('2026-03-11T00:30:00'))).toBe(true);
    expect(isInQuietHours(dhaka('2026-03-11T07:59:00'))).toBe(true);
    expect(isInQuietHours(dhaka('2026-03-11T08:00:00'))).toBe(false);
  });

  it('moves a night time to 08:00 whatever time zone the machine is set to', () => {
    const before = process.env.TZ;
    try {
      for (const zone of ['UTC', 'Asia/Dhaka', 'America/New_York']) {
        process.env.TZ = zone;
        expect(nextAllowedSendTime(dhaka('2026-03-10T23:00:00'))).toEqual(dhaka('2026-03-11T08:00:00'));
        expect(nextAllowedSendTime(dhaka('2026-03-31T22:00:00'))).toEqual(dhaka('2026-04-01T08:00:00'));
        expect(nextAllowedSendTime(dhaka('2026-03-10T07:00:00'))).toEqual(dhaka('2026-03-10T08:00:00'));
        expect(nextAllowedSendTime(dhaka('2026-03-10T12:00:00'))).toEqual(dhaka('2026-03-10T12:00:00'));
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  it('lets only the failure alerts and meeting reminders through at night', () => {
    expect([...NIGHT_TEMPLATES].sort()).toEqual(['backup_failed', 'ledger_verify_failed', 'meeting_reminder']);
  });

  describe('sending', () => {
    let db: TestDb | null = null;
    let fund: Fund;
    const clock = createFakeClock(dhaka('2026-05-10T22:00:00'));
    const sentTitles: string[] = [];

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

    const send = (batchSize?: number) =>
      sendQueuedNotifications(
        {
          pool: db!.app,
          clock,
          log: pino({ level: 'silent' }),
          pushSender: {
            send: async (tokens, title) => {
              sentTitles.push(title ?? '');
              return tokens.map(() => ({ ok: true }));
            },
          },
          smsProvider: { send: async () => ({ ok: true }) },
        },
        batchSize,
      );

    it('holds an ordinary row queued for "now" until the morning, without holding up an urgent one', async (ctx) => {
      if (!db) return ctx.skip();
      // The payment row is the oldest, as written by the payments code: scheduled for the moment itself.
      for (const [template, at] of [
        ['payment_confirmed', '2026-05-10T21:10:00'],
        ['backup_failed', '2026-05-10T21:20:00'],
        ['meeting_reminder', '2026-05-10T21:30:00'],
      ] as const) {
        await db.admin.query(
          `INSERT INTO notifications (member_id, template, channel, payload, dedupe_key, scheduled_for)
           VALUES ($1, $2, 'push', $3::jsonb, $2, $4)`,
          [fund.members.M03, template, JSON.stringify({ _title: template, _body: template }), dhaka(at)],
        );
      }
      // One row per run: a held row at the head of the queue must not take the place of an urgent one.
      expect(await send(1)).toBe(1);
      expect(await send(1)).toBe(1);
      expect(await send(1)).toBe(0);
      expect(sentTitles).toEqual(['backup_failed', 'meeting_reminder']);

      clock.set(dhaka('2026-05-11T07:59:00'));
      expect(await send()).toBe(0);
      clock.set(dhaka('2026-05-11T08:00:00'));
      expect(await send()).toBe(1);
      expect(sentTitles).toEqual(['backup_failed', 'meeting_reminder', 'payment_confirmed']);
    });
  });
});
