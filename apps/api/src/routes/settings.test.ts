import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authenticator } from 'otplib';
import type { FastifyInstance } from 'fastify';
import { systemClock } from '@barakah/shared';
import { buildApp } from '../app';
import { createTestDb, type TestDb } from '../test/db-harness';
import { activateSession, seedFund, testEnv, type Fund, type TestSession } from '../test/fund-fixture';

const clock = systemClock;

let db: TestDb | null;
let app: FastifyInstance;
let fund: Fund;
const s = {} as Record<'M01' | 'M02' | 'M07', TestSession>;
const secrets = new Map<string, string>();

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, who?: string, payload?: Record<string, unknown>) =>
  app.inject({
    method,
    url: `/api/v1${url}`,
    headers: who ? { authorization: `Bearer ${who}` } : undefined,
    payload,
  });

const q = async (sql: string, params: unknown[] = []) => (await db!.admin.query(sql, params)).rows;

async function enrolStepUp(session: TestSession): Promise<void> {
  const enrol = await call('POST', '/auth/totp/enroll', session.access_token);
  secrets.set(session.device_id, (enrol.json() as { secret: string }).secret);
  const res = await call('POST', '/auth/totp/verify', session.access_token, {
    code: authenticator.generate(secrets.get(session.device_id) as string),
  });
  if (res.statusCode !== 200) throw new Error(`step-up failed: ${res.body}`);
}

beforeAll(async () => {
  db = await createTestDb();
  if (!db) return;
  app = await buildApp({ env: testEnv, db: db.app, clock });
  fund = await seedFund(db.admin);
  for (const code of ['M01', 'M02', 'M07'] as const) {
    s[code] = await activateSession(app, db, clock, fund, code);
  }
  await enrolStepUp(s.M01);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await db?.close();
});

function dbIt(name: string, fn: () => Promise<void>): void {
  it(name, async (ctx) => {
    if (!db) return ctx.skip();
    await fn();
  });
}

describe('settings routes', () => {
  dbIt('GET /settings returns whitelisted public values', async () => {
    const res = await call('GET', '/settings', s.M02.access_token);
    expect(res.statusCode).toBe(200);
    const json = res.json() as { fund_name: unknown; payment_instructions: unknown };
    expect(json.fund_name).toBe('বারাকাহ ফান্ড');
    expect(json.payment_instructions).toMatchObject({ bkash: expect.any(String) });
  });

  dbIt('rejects anonymous read', async () => {
    const res = await call('GET', '/settings');
    expect(res.statusCode).toBe(401);
  });

  dbIt('cashier can update payment instructions with step-up', async () => {
    const body = {
      key: 'payment_instructions',
      value: { bkash: '+8801711111111', nagad: '+8801722222222', bank: 'New Bank, A/C: 12345' },
    };
    const res = await call('PATCH', '/settings', s.M01.access_token, body);
    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json.key).toBe('payment_instructions');
    expect(json.value).toEqual(body.value);

    const row = await q(`SELECT value FROM settings WHERE key = 'payment_instructions'`);
    expect(row[0].value).toEqual(body.value);

    const auditRows = await q(`SELECT action, entity_type, entity_id, before, after FROM audit_log WHERE action='settings.update' ORDER BY id DESC LIMIT 1`);
    expect(auditRows[0]).toMatchObject({ action: 'settings.update', entity_type: 'settings', entity_id: 'payment_instructions', after: body.value });
  });

  dbIt('payment instructions carry split bank details and the methods members see', async () => {
    const before = await call('GET', '/settings/payment-instructions', s.M02.access_token);
    expect((before.json() as { methods: string[] }).methods).toEqual(['bkash', 'bank', 'cash']);

    const value = { bkash: '+8801711111111', nagad: '', bank: 'Islami Bank', bank_account: '2050123456789', bank_holder: 'Barakah Fund', bank_branch: 'Mirpur', methods: ['bkash', 'bank'] };
    const res = await call('PATCH', '/settings', s.M01.access_token, { key: 'payment_instructions', value });
    expect(res.statusCode).toBe(200);
    const after = await call('GET', '/settings/payment-instructions', s.M02.access_token);
    expect(after.json()).toEqual(value);

    const none = await call('PATCH', '/settings', s.M01.access_token, { key: 'payment_instructions', value: { ...value, methods: [] } });
    expect(none.statusCode).toBe(400);
  });

  dbIt('member without cashier role cannot update settings', async () => {
    const res = await call('PATCH', '/settings', s.M02.access_token, {
      key: 'fund_name',
      value: 'Hacked Fund',
    });
    expect(res.statusCode).toBe(403);
  });

  dbIt('auditor cannot update settings', async () => {
    const res = await call('PATCH', '/settings', s.M07.access_token, {
      key: 'fund_name',
      value: 'Auditor Fund',
    });
    expect(res.statusCode).toBe(403);
  });

  dbIt('rejects unknown setting key', async () => {
    const res = await call('PATCH', '/settings', s.M01.access_token, {
      key: 'hacker',
      value: 'bad',
    });
    expect(res.statusCode).toBe(400);
  });

  dbIt('validates payment instruction shape', async () => {
    const res = await call('PATCH', '/settings', s.M01.access_token, {
      key: 'payment_instructions',
      value: { bkash: '+88017' },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('fund switches', () => {
  dbIt('guards the fund, preserves core routes and audits changes', async () => {
    for (const [name, path] of Object.entries({
      meetings: '/meetings', rent: '/rent/streams', charity: '/charity/donations', telegram: '/telegram',
    })) {
      const key = 'feature_' + name;
      const change = (value: boolean) => call('PATCH', '/settings', s.M01.access_token, { key, value });
      expect((await call('PATCH', '/settings', s.M02.access_token, { key, value: false })).statusCode).toBe(403);
      expect((await change(false)).statusCode).toBe(200);
      expect((await call('GET', path, s.M01.access_token)).json().code).toBe('feature.disabled');
      expect((await call('GET', '/me', s.M02.access_token)).json().features[key]).toBe(false);
      const audit = await q("SELECT before, after FROM audit_log WHERE action='settings.update' AND entity_id=$1 ORDER BY id DESC LIMIT 1", [key]);
      expect(audit[0]).toMatchObject({ before: true, after: false });
      expect((await change(true)).statusCode).toBe(200);
      expect((await call('GET', path, s.M01.access_token)).statusCode).toBe(200);
    }
    expect((await call('PATCH', '/settings', s.M01.access_token, { key: 'feature_payments', value: false })).statusCode).toBe(400);
  });

  dbIt('preserves a draft meeting and refuses to disable meetings', async () => {
    await q("INSERT INTO meetings (status) VALUES ('draft')");
    const res = await call('PATCH', '/settings', s.M01.access_token, { key: 'feature_meetings', value: false });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('feature.pending');
    expect((await call('GET', '/meetings', s.M02.access_token)).statusCode).toBe(200);
  });
});

dbIt('blocks disabling rent even for a partially paid month', async () => {
  await q(`WITH stream AS (
    INSERT INTO rent_streams (name, monthly_amount_paisa, due_day, active_from)
    VALUES ('Test shop', 10000, 5, '2026-01-01') RETURNING id
  )
  INSERT INTO rent_expected (stream_id, period, amount_paisa, received_paisa, due_date)
  SELECT id, '2026-01', 10000, 5000, '2026-01-05' FROM stream`);
  const res = await call('PATCH', '/settings', s.M01.access_token, { key: 'feature_rent', value: false });
  expect(res.statusCode).toBe(409);
  expect(res.json().code).toBe('feature.pending');
});
