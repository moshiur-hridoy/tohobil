import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disablePush, syncPush } from './push';

const api = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ api }));

describe('push is on by default', () => {
  let subscription: { toJSON: () => object; unsubscribe: () => Promise<boolean> } | null;
  const subscribe = vi.fn(async () => (subscription = { toJSON: () => ({}), unsubscribe: async () => ((subscription = null), true) }));
  const sent = () => api.mock.calls.filter(([path]) => path === '/devices').map(([, o]) => (o as { body: { push_enabled: boolean } }).body.push_enabled);

  beforeEach(() => {
    subscription = null;
    api.mockReset().mockResolvedValue({ key: 'AAAA' });
    subscribe.mockClear();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    vi.stubGlobal('window', { PushManager: {}, Notification: {}, matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('navigator', { userAgent: 'Android', serviceWorker: { ready: Promise.resolve({ pushManager: { getSubscription: async () => subscription, subscribe } }) } });
    vi.stubGlobal('Notification', { permission: 'granted' });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('subscribes by itself when the browser already allows notifications', async () => {
    await syncPush();
    expect(subscribe).toHaveBeenCalledOnce();
    expect(sent()).toEqual([true]);
  });

  it('asks nothing and does nothing without permission', async () => {
    vi.stubGlobal('Notification', { permission: 'default' });
    await syncPush();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('stays off after the member switches it off', async () => {
    await syncPush();
    await disablePush();
    await syncPush();
    expect(subscribe).toHaveBeenCalledOnce();
    expect(sent()).toEqual([true, false]);
  });
});
