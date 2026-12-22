import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { systemClock } from '@barakah/shared';
import { buildApp, JSON_BODY_LIMIT_BYTES } from '../app';
import { createTestDb, type TestDb } from '../test/db-harness';
import { activateAndLogin, seedFund, testEnv } from '../test/fund-fixture';

/**
 * Nobody without a login may make the API check a request body, and a body has a size limit
 * (ASSUMPTIONS 152). The first group needs no database: every request in it is turned away before a
 * query.
 */
let pool: pg.Pool;
let app: FastifyInstance;

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: testEnv.DATABASE_URL });
  app = await buildApp({ env: testEnv, db: pool, clock: systemClock });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

/** The routes anyone may call; each proves who is calling some other way, or is the sign-in itself. */
const PUBLIC = new Set([
  'get /api/v1/health',
  'get /api/v1/app-version',
  'get /api/v1/app/version',
  'post /api/v1/auth/activate',
  'post /api/v1/auth/login',
  'post /api/v1/auth/refresh',
  'post /api/v1/internal/alert',
  'post /api/v1/telegram/webhook',
]);

const send = (method: string, url: string, payload: string) =>
  app.inject({ method: method as 'POST', url, headers: { 'content-type': 'application/json' }, payload });

/** A body of about `bytes` whose list items are all of the wrong type. */
const longList = (bytes: number) => `{"for_periods":[${'1,'.repeat(Math.floor(bytes / 2))}1]}`;

describe('requests without a login', () => {
  it('are refused before the body or query is checked, on every route that needs one', async () => {
    const paths = (app.swagger() as { paths: Record<string, Record<string, unknown>> }).paths;
    const wrong: string[] = [];
    let checked = 0;
    for (const [path, operations] of Object.entries(paths)) {
      for (const method of Object.keys(operations)) {
        if (PUBLIC.has(`${method} ${path}`)) continue;
        const url = path.replace(/\{[^}]+\}/g, 'x');
        const res = await send(method.toUpperCase(), url, method === 'get' ? '' : '[]');
        checked += 1;
        if (res.statusCode !== 401) wrong.push(`${method} ${path} -> ${res.statusCode}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(checked).toBeGreaterThan(80);
  });

  it('cannot send a body over the limit, on a protected or a public route', async () => {
    for (const url of ['/api/v1/payments', '/api/v1/auth/login', '/api/v1/internal/alert']) {
      const res = await send('POST', url, longList(1_000_000));
      expect(res.statusCode, url).toBe(413);
      expect(res.json().code).toBe('request.too_large');
    }
  });

  it('are still refused as unsigned when the body is just under the limit', async () => {
    const res = await send('POST', '/api/v1/payments', longList(JSON_BODY_LIMIT_BYTES - 100));
    expect(res.statusCode).toBe(401);
  });
});

describe('a signed-in member', () => {
  let db: TestDb | null;
  let signedIn: FastifyInstance;
  let token: string;
  let releaseDir: string;

  beforeAll(async () => {
    db = await createTestDb();
    if (!db) return;
    releaseDir = await mkdtemp(join(tmpdir(), 'barakah-release-'));
    signedIn = await buildApp({
      env: { ...testEnv, ANDROID_APK_PATH: join(releaseDir, 'barakah.apk') },
      db: db.app,
      clock: systemClock,
    });
    // A list with no maximum, which no member route has: it exercises the cap on the reply itself.
    signedIn.post('/test/unbounded-list', { schema: { body: z.object({ items: z.array(z.string()) }) } }, () => ({}));
    const fund = await seedFund(db.admin);
    token = await activateAndLogin(signedIn, db, systemClock, fund, 'M02');
  }, 120_000);

  afterAll(async () => {
    await signedIn?.close();
    if (releaseDir) await rm(releaseDir, { recursive: true, force: true });
    await db?.close();
  });

  const post = (url: string, payload: string) =>
    signedIn.inject({
      method: 'POST',
      url,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      payload,
    });

  it('streams the Android release only with a valid session', async (ctx) => {
    if (!db) return ctx.skip();
    const url = '/api/v1/app/android/download';
    const headers = { authorization: `Bearer ${token}` };

    expect((await signedIn.inject({ url, headers })).statusCode).toBe(404);
    const contents = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
    await writeFile(join(releaseDir, 'barakah.apk'), contents);

    expect((await signedIn.inject({ url })).statusCode).toBe(401);
    expect((await signedIn.inject({ url: '/api/v1/app/android', headers })).json()).toEqual({ available: true });
    const result = await signedIn.inject({ url, headers });
    expect(result.statusCode).toBe(200);
    expect(result.headers['content-disposition']).toBe('attachment; filename="barakah.apk"');
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.rawPayload).toEqual(contents);
  });

  it('gets a short list of faults back, however many the body holds', async (ctx) => {
    if (!db) return ctx.skip();
    const res = await post('/test/unbounded-list', `{"items":[${'1,'.repeat(10_000)}1]}`);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('validation.error');
    expect(res.json().errors).toHaveLength(50);
  });

  it('has a list over its maximum refused without every item being checked', async (ctx) => {
    if (!db) return ctx.skip();
    const res = await post('/api/v1/payments', longList(20_000));
    expect(res.statusCode).toBe(400);
    expect(res.json().errors.map((e: { path: string }) => e.path)).toContain('for_periods');
    expect(res.json().errors.length).toBeLessThan(10);
  });
});
