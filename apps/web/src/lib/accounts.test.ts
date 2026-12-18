import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canPark, dropAccount, dropParkedSessions, hasParkedSessions, parkAccount, rememberAccount, savedAccounts, takeAccount, turnOffAppLock } from './accounts';
import { isAppLockOn } from './appLock';

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal('window', { dispatchEvent: () => true });
});
afterEach(() => vi.unstubAllGlobals());

const lockOn = () => {
  store.set('barakah.appLock', '1');
  store.set('barakah.appLockCred', 'abc');
};
const park = (ref: string, token = `t-${ref}`) => parkAccount({ ref, name: `Name ${ref}`, device_id: `d-${ref}`, refresh_token: token });

describe('saved accounts', () => {
  it('remembers an ID and its device, without a session', () => {
    rememberAccount({ ref: 'M03', name: 'Rahim', device_id: 'd1' });
    expect(savedAccounts()).toEqual([{ ref: 'M03', name: 'Rahim', device_id: 'd1', refresh_token: null }]);
  });

  it('keeps the order in which IDs were first used', () => {
    rememberAccount({ ref: 'M03', name: 'A', device_id: null });
    rememberAccount({ ref: 'M05', name: 'B', device_id: null });
    rememberAccount({ ref: 'M03', name: 'A2', device_id: null });
    expect(savedAccounts().map((a) => a.ref)).toEqual(['M03', 'M05']);
    expect(savedAccounts()[0]?.name).toBe('A2');
  });

  it('holds at most six IDs', () => {
    for (let i = 1; i <= 8; i++) rememberAccount({ ref: `M0${i}`, name: `N${i}`, device_id: null });
    expect(savedAccounts().map((a) => a.ref)).toEqual(['M03', 'M04', 'M05', 'M06', 'M07', 'M08']);
  });

  it('survives a broken value', () => {
    store.set('barakah.accounts', '{not json');
    expect(savedAccounts()).toEqual([]);
    store.set('barakah.accounts', JSON.stringify([{ ref: 5 }, { ref: 'M01', name: 'x' }]));
    expect(savedAccounts().map((a) => a.ref)).toEqual(['M01']);
  });
});

describe('parked sessions', () => {
  it('are offered only while the app lock is on', () => {
    park('M03');
    expect(savedAccounts()[0]?.refresh_token).toBeNull();
    expect(hasParkedSessions()).toBe(false);
    lockOn();
    expect(savedAccounts()[0]?.refresh_token).toBe('t-M03');
    expect(hasParkedSessions()).toBe(true);
  });

  it('are taken out once, then the ID stays for the chips', () => {
    lockOn();
    park('M03');
    expect(takeAccount('M03')?.refresh_token).toBe('t-M03');
    expect(takeAccount('M03')?.refresh_token).toBeNull();
    expect(savedAccounts().map((a) => a.ref)).toEqual(['M03']);
  });

  it('are replaced by nothing when that ID becomes the open one again', () => {
    lockOn();
    park('M03');
    rememberAccount({ ref: 'M03', name: 'Name M03', device_id: 'd-M03' });
    expect(hasParkedSessions()).toBe(false);
  });

  it('are all thrown away when the lock goes off', () => {
    lockOn();
    park('M03');
    park('M05');
    turnOffAppLock();
    expect(isAppLockOn()).toBe(false);
    lockOn();
    expect(savedAccounts().every((a) => a.refresh_token === null)).toBe(true);
    expect(savedAccounts()).toHaveLength(2);
  });

  it('can be dropped one by one with their ID', () => {
    lockOn();
    park('M03');
    park('M05');
    dropAccount('M03');
    expect(savedAccounts().map((a) => a.ref)).toEqual(['M05']);
    dropParkedSessions();
    expect(hasParkedSessions()).toBe(false);
  });
});

describe('canPark', () => {
  it('refuses the cashier and the auditor', () => {
    expect(canPark(['member'])).toBe(true);
    expect(canPark(['member', 'cashier'])).toBe(false);
    expect(canPark(['auditor'])).toBe(false);
  });
});
