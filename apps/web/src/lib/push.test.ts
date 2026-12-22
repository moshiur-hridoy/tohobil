import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disablePush, enablePush, syncPush } from './push';

const api = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ api }));

  const native = vi.hoisted(() => ({
    android: false,
    registration: undefined as ((token: { value: string }) => void) | undefined,
    checkPermissions: vi.fn(async () => ({ receive: 'granted' })),
    requestPermissions: vi.fn(async () => ({ receive: 'granted' })),
    register: vi.fn(async () => native.registration?.({ value: 'firebase-test-token' })),
    removeAllDeliveredNotifications: vi.fn(),
    addListener: vi.fn(async (event: string, listener: (token: { value: string }) => void) => {
      if (event === 'registration') native.registration = listener;
      return { remove: async () => { native.registration = undefined; } };
    }),
  }));

  vi.mock('./android', () => ({ isAndroidApp: () => native.android }));
  vi.mock('./sessionStorage', () => ({ readSessionValue: () => 'test-device' }));
  vi.mock('@capacitor/push-notifications', () => ({ PushNotifications: native }));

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


describe('Android push', () => {
  beforeEach(() => {
    native.android = true;
    native.registration = undefined;
    vi.clearAllMocks();
    api.mockReset().mockResolvedValue({ android_configured: true });
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    });
  });
  afterEach(() => {
    native.android = false;
    vi.unstubAllGlobals();
  });

  it('sends the Firebase token when allowed and keeps push off after the switch is turned off', async () => {
    await expect(enablePush()).resolves.toBe('on');
    expect(native.requestPermissions).toHaveBeenCalledOnce();
    expect(api).toHaveBeenCalledWith('/devices', {
      method: 'POST',
      body: { fcm_token: 'firebase-test-token', push_enabled: true },
    });
    await expect(disablePush()).resolves.toBe('off');
    await syncPush();
    expect(native.register).toHaveBeenCalledOnce();
    expect(api).toHaveBeenLastCalledWith('/devices', { method: 'POST', body: { push_enabled: false } });
  });

  it('keeps the permission prompt hidden when Firebase is unavailable on the server', async () => {
    api.mockResolvedValue({ android_configured: false });
    await expect(enablePush()).resolves.toBe('not-configured');
    expect(native.requestPermissions).not.toHaveBeenCalled();
  });
});
