/**
 * Phone push uses the Android plugin or a browser service-worker subscription.
 * Push is on by default wherever the browser already allows notifications; only the switch in
 * settings turns it off. A sign-in creates a new device row on the server, so `useSyncPush`
 * subscribes (or re-sends the subscription) whenever the app opens signed in.
 */
import { useEffect } from 'react';
import { PushNotifications } from '@capacitor/push-notifications';
import { isAndroidApp } from './android';
import { disableAndroidPush, syncAndroidPush } from './androidPush';
import { api } from './api';

export type PushState = 'unsupported' | 'needs-install' | 'blocked' | 'off' | 'on' | 'not-configured';

/** Set when the member switches notifications off here: the browser still allows them, so this is the only record of it. */
const OFF_KEY = 'barakah.push.off';

const isIos = (): boolean => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = (): boolean =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as unknown as { standalone?: boolean }).standalone === true;

export const pushSupported = (): boolean =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const raw = atob((base64Url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function publicKey(): Promise<string | null> {
  return (await api<{ key: string | null }>('/push/public-key')).key;
}

async function androidConfigured(): Promise<boolean> {
  return (await api<{ android_configured: boolean }>('/push/public-key')).android_configured;
}

async function send(sub: PushSubscription): Promise<void> {
  await api('/devices', { method: 'POST', body: { web_push: sub.toJSON(), push_enabled: true } });
}

export async function pushState(): Promise<PushState> {
  if (isAndroidApp()) {
    if (!(await androidConfigured())) return 'not-configured';
    const { receive } = await PushNotifications.checkPermissions();
    if (receive === 'denied') return 'blocked';
    return receive === 'granted' && !localStorage.getItem(OFF_KEY) ? 'on' : 'off';
  }
  // iPhones only allow push for an app that was added to the Home Screen.
  if (isIos() && !isStandalone()) return 'needs-install';
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if ((await publicKey()) === null) return 'not-configured';
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

async function subscribe(key: string): Promise<void> {
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  await send(sub);
}

/** Must run from a tap: asks permission, subscribes and registers this device. */
export async function enablePush(): Promise<PushState> {
  if (isAndroidApp()) {
    if (!(await androidConfigured())) return 'not-configured';
    const { receive } = await PushNotifications.requestPermissions();
    if (receive !== 'granted') return pushState();
    localStorage.removeItem(OFF_KEY);
    try {
      await syncAndroidPush(() => !localStorage.getItem(OFF_KEY));
    } catch (err) {
      localStorage.setItem(OFF_KEY, '1');
      throw err;
    }
    return 'on';
  }
  const key = await publicKey();
  if (!key) return 'not-configured';
  if ((await Notification.requestPermission()) !== 'granted') return pushState();
  localStorage.removeItem(OFF_KEY);
  await subscribe(key);
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  localStorage.setItem(OFF_KEY, '1');
  if (isAndroidApp()) {
    await disableAndroidPush();
    return pushState();
  }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  await sub?.unsubscribe();
  await api('/devices', { method: 'POST', body: { push_enabled: false } });
  return pushState();
}

/** Turns push on, without asking anything, when the browser allows it and the member has not switched it off. */
export async function syncPush(): Promise<void> {
  if (isAndroidApp()) {
    try {
      if (!(await androidConfigured())) return;
      const { receive } = await PushNotifications.checkPermissions();
      if (receive === 'granted' && !localStorage.getItem(OFF_KEY)) {
        await syncAndroidPush(() => !localStorage.getItem(OFF_KEY));
      } else {
        await api('/devices', { method: 'POST', body: { push_enabled: false } });
      }
    } catch {
      // The next app start, resume, or explicit toggle tries again.
    }
    return;
  }
  if (!pushSupported() || Notification.permission !== 'granted' || localStorage.getItem(OFF_KEY)) return;
  try {
    const key = await publicKey();
    if (key) await subscribe(key);
  } catch {
    // Offline or not configured: the next app start tries again.
  }
}

/** Keeps this device subscribed and the server's copy current. Call once while signed in. */
export function useSyncPush(signedIn: boolean): void {
  useEffect(() => {
    if (!signedIn) return;
    void syncPush();
    if (!isAndroidApp()) return;
    const onResume = () => {
      if (document.visibilityState === 'visible') void syncPush();
    };
    document.addEventListener('visibilitychange', onResume);
    return () => document.removeEventListener('visibilitychange', onResume);
  }, [signedIn]);
}
