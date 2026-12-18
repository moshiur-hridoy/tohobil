import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appLockSupported, disableAppLock, enableAppLock, isAppLockOn, verifyAppLock } from './appLock';

class FakeCredential {
  rawId = new Uint8Array([1, 2, 250, 251, 252]).buffer;
}

function stubBrowser(options: { create?: unknown; get?: unknown; available?: boolean; secure?: boolean } = {}) {
  const create = vi.fn();
  const get = vi.fn();
  const Credential = Object.assign(class extends FakeCredential {}, {
    isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(options.available ?? true),
  });
  const makeReal = () => new Credential();
  create.mockImplementation(() => (options.create === undefined ? Promise.resolve(makeReal()) : (options.create as Promise<unknown>)));
  get.mockImplementation(() => (options.get === undefined ? Promise.resolve(makeReal()) : (options.get as Promise<unknown>)));
  vi.stubGlobal('PublicKeyCredential', Credential);
  vi.stubGlobal('window', { isSecureContext: options.secure ?? true, PublicKeyCredential: Credential });
  vi.stubGlobal('navigator', { credentials: { create, get } });
  return { create, get };
}

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

beforeEach(() => store.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  });
});

describe('appLockSupported', () => {
  it('is true when the phone can verify its owner', async () => {
    stubBrowser();
    await expect(appLockSupported()).resolves.toBe(true);
  });

  it('is false without a fingerprint or screen lock, or outside https', async () => {
    stubBrowser({ available: false });
    await expect(appLockSupported()).resolves.toBe(false);
    stubBrowser({ secure: false });
    await expect(appLockSupported()).resolves.toBe(false);
  });
});

describe('enableAppLock', () => {
  it('asks the phone, asks for verification, and remembers the key', async () => {
    const { create } = stubBrowser();
    await expect(enableAppLock('M01')).resolves.toBe(true);
    expect(isAppLockOn()).toBe(true);
    const asked = create.mock.calls[0] as unknown as [{ publicKey: { authenticatorSelection: { userVerification: string; authenticatorAttachment: string } } }];
    expect(asked[0].publicKey.authenticatorSelection).toMatchObject({ userVerification: 'required', authenticatorAttachment: 'platform' });
  });

  it('stays off when the person cancels', async () => {
    stubBrowser({ create: Promise.reject(new DOMException('cancelled', 'NotAllowedError')) });
    await expect(enableAppLock('M01')).rejects.toThrow();
    expect(isAppLockOn()).toBe(false);
  });
});

describe('verifyAppLock', () => {
  it('is true only when the phone verified the owner', async () => {
    stubBrowser();
    await enableAppLock('M01');
    await expect(verifyAppLock()).resolves.toBe(true);
  });

  it('is false when the owner check fails or is cancelled', async () => {
    stubBrowser();
    await enableAppLock('M01');
    stubBrowser({ get: Promise.reject(new DOMException('cancelled', 'NotAllowedError')) });
    await expect(verifyAppLock()).resolves.toBe(false);
  });

  it('is false when the lock was never turned on', async () => {
    stubBrowser();
    await expect(verifyAppLock()).resolves.toBe(false);
  });

  it('asks for the saved key only', async () => {
    const { get } = stubBrowser();
    await enableAppLock('M01');
    await verifyAppLock();
    const asked = get.mock.calls[0] as unknown as [{ publicKey: { allowCredentials: { id: Uint8Array }[]; userVerification: string } }];
    expect(asked[0].publicKey.userVerification).toBe('required');
    expect(Array.from(asked[0].publicKey.allowCredentials[0]!.id)).toEqual([1, 2, 250, 251, 252]);
  });
});

describe('disableAppLock', () => {
  it('forgets the key', async () => {
    stubBrowser();
    await enableAppLock('M01');
    disableAppLock();
    expect(isAppLockOn()).toBe(false);
    expect(localStorage.getItem('barakah.appLockCred')).toBeNull();
  });
});
