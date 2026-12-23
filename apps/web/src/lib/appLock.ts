import { useSyncExternalStore } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { isAndroidApp } from './android';
import { readSessionValue, writeSessionValue } from './sessionStorage';

/**
 * App lock: after the app has been out of sight for a while (or is opened fresh), this device asks for
 * the phone's own fingerprint, face or screen lock before showing anything.
 *
 * The check uses Android's biometric prompt in the APK and WebAuthn in the browser. The server
 * is not involved and nothing about the check is sent anywhere.
 * It keeps a person who picks up an unlocked phone out of the app. It does not replace the PIN:
 * signing in still takes the member ID and PIN (ASSUMPTIONS.md 163).
 */

const KEY_ON = 'barakah.appLock';
const KEY_CRED = 'barakah.appLockCred';
const KEY_ANDROID = 'barakah.nativeAppLock';
const ANDROID_PLUGIN = 'BarakahAppLock';
const androidLock = registerPlugin<{
  isAvailable(): Promise<{ available: boolean }>;
  authenticate(options: { title: string; cancel: string }): Promise<{ verified: boolean }>;
}>(ANDROID_PLUGIN);

export function isAndroidAppLockInstalled(): boolean {
  return Capacitor.isPluginAvailable(ANDROID_PLUGIN);
}

async function verifyAndroidAppLock(): Promise<boolean> {
  if (!isAndroidAppLockInstalled()) return false;
  const { i18n } = await import('./i18n');
  const result = await androidLock.authenticate({
    title: i18n.t('appLock.title'),
    cancel: i18n.t('common.cancel'),
  });
  return result.verified;
}

/** How long the app may stay out of sight before it locks again. */
export const LOCK_AFTER_MS = 60_000;

const listeners = new Set<() => void>();

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // blocked storage: the choice lasts until the page is closed
  }
}

/** Each platform records the opt-in after a successful prompt. */
export const isAppLockOn = (): boolean =>
  isAndroidApp()
    ? readSessionValue(KEY_ANDROID) === '1'
    : read(KEY_ON) === '1' && read(KEY_CRED) !== null;

const notify = () => listeners.forEach((l) => l());

export function useAppLockOn(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    isAppLockOn,
  );
}

const toBase64Url = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> => {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

const random = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n));

/** Does this device have a fingerprint, face or screen lock the browser can ask for? */
export async function appLockSupported(): Promise<boolean> {
  try {
    if (isAndroidApp()) {
      return isAndroidAppLockInstalled() && (await androidLock.isAvailable()).available;
    }
    if (typeof window === 'undefined' || !window.isSecureContext) return false;
    if (!('PublicKeyCredential' in window) || !navigator.credentials) return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** Turn the lock on: the phone asks for the fingerprint once, and the new key is remembered here. */
export async function enableAppLock(memberCode: string): Promise<boolean> {
  if (isAndroidApp()) {
    if (!(await verifyAndroidAppLock())) return false;
    await writeSessionValue(KEY_ANDROID, '1');
    notify();
    return true;
  }
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { name: 'Barakah Fund' },
      user: { id: random(16), name: memberCode, displayName: memberCode },
      challenge: random(32),
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      attestation: 'none',
      timeout: 60_000,
    },
  });
  if (!(cred instanceof PublicKeyCredential)) return false;
  write(KEY_CRED, toBase64Url(new Uint8Array(cred.rawId)));
  write(KEY_ON, '1');
  notify();
  return true;
}

/** Turn the lock off for this device. */
export function disableAppLock(): void {
  if (isAndroidApp()) {
    if (readSessionValue(KEY_ANDROID) !== null) void writeSessionValue(KEY_ANDROID, null);
    notify();
    return;
  }
  write(KEY_ON, null);
  write(KEY_CRED, null);
  notify();
}

/** Ask the phone for the fingerprint. True only when the owner was verified. */
export async function verifyAppLock(): Promise<boolean> {
  try {
    if (isAndroidApp()) return isAppLockOn() && (await verifyAndroidAppLock());
    const id = read(KEY_CRED);
    if (id === null) return false;
    const got = await navigator.credentials.get({
      publicKey: {
        challenge: random(32),
        allowCredentials: [{ type: 'public-key', id: fromBase64Url(id), transports: ['internal'] }],
        userVerification: 'required',
        timeout: 60_000,
      },
    });
    return got instanceof PublicKeyCredential;
  } catch {
    return false;
  }
}
