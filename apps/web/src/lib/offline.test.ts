import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from './api';
import { SAVED_MAX_AGE_MS, setCacheOwner, clearSaved, getConnection, isOfflineReadable, markOnline, onReconnect, readSaved, readThrough, trackConnection } from './offline';

/** The few parts of the browser's Cache API the module uses (Node has none). */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  return {
    async open(name: string) {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        delete: async (key: string) => store.delete(key),
        match: async (key: string) => store.get(key)?.clone(),
        put: async (key: string, res: Response) => void store.set(key, res),
      };
    },
    delete: async (name: string) => stores.delete(name),
  };
}

const ok = <T>(body: T) => () => Promise.resolve(body);
const fail = (status: number, code = 'x') => () => Promise.reject(new ApiError(status, code, 'failed'));
const noNetwork = fail(0, 'network');

beforeEach(() => {
  vi.stubGlobal('caches', fakeCaches());
  setCacheOwner(null);
  markOnline();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('offline reading', () => {
  it('allows the read-only screens and nothing sensitive', () => {
    for (const path of ['/me', '/members', '/members/abc', '/ledger?from=2026-01-01', '/nav', '/meetings/next', '/partners', '/settings/payment-instructions', '/proposals/1']) {
      expect(isOfflineReadable(path), path).toBe(true);
    }
    for (const path of ['/auth/refresh', '/files/1', '/me/devices', '/payments?member_id=1', '/reports/statement', '/health', '/system/status', '/ledger/verify', '/notifications?channel=push&limit=50', '/membersX', '/settings']) {
      expect(isOfflineReadable(path), path).toBe(false);
    }
  });

  it('shows the kept copy when the network or the server fails, and says so', async () => {
    for (const broken of [noNetwork, fail(502, 'server.unreachable'), fail(500, 'server.error')]) {
      markOnline();
      await readThrough('/nav', ok({ total: '5' }));
      expect(await readThrough('/nav', broken)).toEqual({ total: '5' });
      expect(getConnection()).toMatchObject({ offline: true, savedAt: expect.any(Number) });
    }
  });

  it('passes a refusal on instead of hiding it behind old data', async () => {
    await readThrough('/nav', ok({ total: '5' }));
    await expect(readThrough('/nav', fail(403, 'auth.forbidden'))).rejects.toMatchObject({ status: 403 });
    expect(getConnection().offline).toBe(false);
  });

  it('fails as before when nothing was kept', async () => {
    await expect(readThrough('/nav', noNetwork)).rejects.toMatchObject({ code: 'network' });
    expect(getConnection()).toEqual({ offline: true, savedAt: null });
  });

  it('does not wait for a slow server when a copy exists', async () => {
    await readThrough('/nav', ok('old'));
    expect(await readThrough('/nav', () => new Promise<string>((r) => setTimeout(() => r('new'), 50)), 5)).toBe('old');
    expect(getConnection().offline).toBe(true);
    // The late answer is kept for the next read, without claiming the screen is up to date.
    await new Promise((r) => setTimeout(r, 80));
    expect((await readSaved('/nav'))?.body).toBe('new');
    expect(getConnection().offline).toBe(true);
  });

  it('drops copies older than a week', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
    await readThrough('/nav', ok('old'));
    vi.setSystemTime(Date.now() + SAVED_MAX_AGE_MS + 1);
    expect(await readSaved('/nav')).toBeNull();
  });

  it('forgets everything when the session ends, including an answer still on its way', async () => {
    await readThrough('/nav', ok('mine'));
    let answer: (v: string) => void = () => undefined;
    const pending = readThrough('/members', () => new Promise<string>((r) => (answer = r)));
    await new Promise((r) => setTimeout(r, 0));
    await clearSaved();
    answer('late');
    await pending;
    expect(await readSaved('/nav')).toBeNull();
    expect(await readSaved('/members')).toBeNull();
  });

  it('notices from any request that the server is back', async () => {
    const back = vi.fn();
    const stop = onReconnect(back);
    await expect(trackConnection(noNetwork)).rejects.toThrow();
    expect(getConnection().offline).toBe(true);
    await trackConnection(ok(1));
    expect(getConnection().offline).toBe(false);
    expect(back).toHaveBeenCalledTimes(1);
    stop();
  });
});

it('keeps the banner until the failed read succeeds, even with a healthy parallel request', async () => {
  await readThrough('/nav', ok('old'));
  await readThrough('/nav', fail(500));
  await readThrough('/members', ok([]));
  expect(getConnection().offline).toBe(true);
  await readThrough('/nav', ok('new'));
  expect(getConnection().offline).toBe(false);
});

it('does not share answers across devices', async () => {
  setCacheOwner('one');
  await readThrough('/me', ok('one'));
  setCacheOwner('two');
  expect(await readSaved('/me')).toBeNull();
});

it('never aborts refresh or caches a write or notification', async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn(async (_path: string, init: RequestInit) => {
    expect(init.signal).toBeUndefined();
    return new Response('{"ok":true}');
  });
  vi.stubGlobal('fetch', fetchMock);
  await api('/auth/refresh', { method: 'POST', auth: false });
  await api('/members', { method: 'POST' });
  await api('/notifications');
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(await readSaved('/members')).toBeNull();
  expect(await (await caches.open('barakah-offline-v1')).match('/api/v1/notifications')).toBeUndefined();
});

it('does not send payments or votes while offline', async () => {
  await expect(trackConnection(noNetwork)).rejects.toThrow();
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  for (const path of ['/payments', '/payments/cashier-entry', '/proposals/abc/vote']) {
    await expect(api(path, { method: 'POST' })).rejects.toMatchObject({ code: 'network' });
  }
  expect(fetchMock).not.toHaveBeenCalled();
});
