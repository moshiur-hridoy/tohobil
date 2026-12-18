import { useMemo, useSyncExternalStore } from 'react';
import { disableAppLock, isAppLockOn, useAppLockOn } from './appLock';

/**
 * The member IDs that have signed in on this phone, so a person with two IDs can switch between them.
 *
 * Every entry keeps the ID, the name and the device it last used (for the sign-in chips; no secret).
 * An entry may also keep a *parked session* (`refresh_token`): the account that was open when the
 * person switched away. Tapping it resumes that session with no PIN. A session is parked only while
 * the app lock is on (the phone's fingerprint stands in for the PIN) and never for the cashier or
 * the auditor, whose sessions always end when they switch away (ASSUMPTIONS.md 164). The active
 * account's own token stays where it always was (`barakah.refresh_token`); this store holds only
 * the ones set aside.
 */

export interface SavedAccount {
  ref: string;
  name: string;
  device_id: string | null;
  refresh_token: string | null;
}

const KEY = 'barakah.accounts';
const MAX_ACCOUNTS = 6;
const EVENT = 'barakah:accounts';

const rawRead = (): string => {
  try {
    return localStorage.getItem(KEY) ?? '[]';
  } catch {
    return '[]';
  }
};

function parse(raw: string): SavedAccount[] {
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.flatMap((x): SavedAccount[] => {
      const a = x as Partial<SavedAccount> | null;
      if (!a || typeof a.ref !== 'string' || typeof a.name !== 'string') return [];
      return [
        {
          ref: a.ref,
          name: a.name,
          device_id: typeof a.device_id === 'string' ? a.device_id : null,
          refresh_token: typeof a.refresh_token === 'string' ? a.refresh_token : null,
        },
      ];
    });
  } catch {
    return [];
  }
}

/** Parked sessions only count while the app lock is on: without it they are not offered and not used. */
const withLock = (list: SavedAccount[]): SavedAccount[] => (isAppLockOn() ? list : list.map((a) => ({ ...a, refresh_token: null })));

function save(list: SavedAccount[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX_ACCOUNTS)));
  } catch {
    // blocked storage: switching simply is not offered
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** The accounts of this phone, in the order they were first used. */
export const savedAccounts = (): SavedAccount[] => withLock(parse(rawRead()));

export function useSavedAccounts(): SavedAccount[] {
  const raw = useSyncExternalStore(subscribe, rawRead, () => '[]');
  const lockOn = useAppLockOn();
  return useMemo(() => (lockOn ? parse(raw) : parse(raw).map((a) => ({ ...a, refresh_token: null }))), [raw, lockOn]);
}

/** True when some account is parked with a session (so the lock must stay on). */
export const hasParkedSessions = (): boolean => savedAccounts().some((a) => a.refresh_token !== null);

/** The cashier and the auditor never have a session parked: their sessions end when they switch away. */
export const canPark = (roles: string[]): boolean => !roles.some((r) => r === 'cashier' || r === 'auditor');

function upsert(entry: SavedAccount): void {
  const list = parse(rawRead());
  const at = list.findIndex((a) => a.ref === entry.ref);
  if (at >= 0) list[at] = entry;
  else list.push(entry);
  save(list);
}

/** The account that is open now: its ID, name and device are kept for the chips; no parked session. */
export function rememberAccount(a: { ref: string; name: string; device_id: string | null }): void {
  const current = parse(rawRead()).find((x) => x.ref === a.ref);
  // Nothing changed: no write, so the screens do not redraw on every refresh of the profile.
  if (current && current.name === a.name && current.device_id === a.device_id && current.refresh_token === null) return;
  upsert({ ref: a.ref, name: a.name, device_id: a.device_id, refresh_token: null });
}

/** Park an account's session so it can be resumed later. */
export function parkAccount(a: { ref: string; name: string; device_id: string; refresh_token: string }): void {
  upsert(a);
}

/** Take a parked session out of the store (it is about to become the open one). */
export function takeAccount(ref: string): SavedAccount | null {
  const entry = savedAccounts().find((a) => a.ref === ref) ?? null;
  if (entry?.refresh_token) upsert({ ...entry, refresh_token: null });
  return entry;
}

/** Forget an account on this phone, with any parked session. */
export function dropAccount(ref: string): void {
  save(parse(rawRead()).filter((a) => a.ref !== ref));
}

/** Throw away every parked session (the app lock is going away). The IDs stay for the chips. */
export function dropParkedSessions(): void {
  const list = parse(rawRead());
  if (list.some((a) => a.refresh_token !== null)) save(list.map((a) => ({ ...a, refresh_token: null })));
}

/** Turn the app lock off, and with it every parked session: without the lock nothing may resume without a PIN. */
export function turnOffAppLock(): void {
  dropParkedSessions();
  disableAppLock();
}
