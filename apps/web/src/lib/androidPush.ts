import type { PluginListenerHandle } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { api } from './api';
import { readSessionValue } from './sessionStorage';

let pending: Promise<void> | undefined;

/** The plugin delivers the token by event, after register() itself has returned. */
async function getToken(): Promise<string> {
  const listeners: PluginListenerHandle[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('FCM registration timed out')), 15_000);
      void (async () => {
        listeners.push(
          await PushNotifications.addListener('registration', ({ value }) => resolve(value)),
        );
        listeners.push(
          await PushNotifications.addListener('registrationError', ({ error }) =>
            reject(new Error(error)),
          ),
        );
        await PushNotifications.register();
      })().catch(reject);
    });
  } finally {
    clearTimeout(timer);
    await Promise.allSettled(listeners.map((listener) => listener.remove()));
  }
}

export function syncAndroidPush(isEnabled: () => boolean): Promise<void> {
  const deviceId = readSessionValue('barakah.device_id');
  if (!deviceId) return Promise.resolve();

  const sync = (pending ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      if (!isEnabled() || readSessionValue('barakah.device_id') !== deviceId) return;
      const token = await getToken();
      // The lookup can finish after an account switch or after the member turns off push.
      if (!isEnabled() || readSessionValue('barakah.device_id') !== deviceId) return;
      await api('/devices', { method: 'POST', body: { fcm_token: token, push_enabled: true } });
    });
  pending = sync;
  return sync.finally(() => {
    if (pending === sync) pending = undefined;
  });
}

export async function disableAndroidPush(): Promise<void> {
  await pending?.catch(() => undefined);
  await api('/devices', { method: 'POST', body: { push_enabled: false } });
  await PushNotifications.removeAllDeliveredNotifications();
}
