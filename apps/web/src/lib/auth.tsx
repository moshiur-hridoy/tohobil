import { readSessionValue as read, writeSessionValue as write } from './sessionStorage';
import { isAndroidApp } from './android';
import { disableAndroidPush } from './androidPush';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { FeatureKey } from '@barakah/shared';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, api, setAccessToken, setRefresher } from './api';
import { clearSaved, setCacheOwner, showSaved, onReconnect, readSaved, SLOW_AFTER_MS } from './offline';
import { isTransientError, retryTransient } from './session';
import { deviceLabel } from './device';
import { uuid } from './uuid';
import { canPark, parkAccount, rememberAccount, savedAccounts, takeAccount } from './accounts';
import { isAppLockOn, verifyAppLock } from './appLock';

export interface Me {
  features?: Partial<Record<FeatureKey, boolean>>;
  id: string;
  member_id: string;
  member_code: string;
  full_name: string;
  roles: string[];
  member_status: string;
  read_only: boolean;
  totp_enabled: boolean;
  step_up_until: string | null;
  device_id: string;
}

interface Session {
  access_token: string;
  refresh_token: string;
  device_id: string;
}

/**
 * Persistent identity of this install. The Android shell stores these values using Android Keystore.
 * The browser keeps its session in localStorage.
 */
const KEYS = {
  device: 'barakah.device_id',
  install: 'barakah.install_id',
  refresh: 'barakah.refresh_token',
  ref: 'barakah.member_ref',
} as const;

let sessionVersion = 0;

function installId(): string {
  let id = read(KEYS.install);
  if (!id) {
    id = uuid();
    void write(KEYS.install, id);
  }
  return id;
}

/** 'ok': new tokens applied. 'rejected': no usable session. Transient failures throw instead. */
type RefreshOutcome = 'ok' | 'rejected';

let inflightRefresh: Promise<RefreshOutcome> | null = null;

/** 'unavailable': a stored session exists but the server could not be reached to resume it. */
type Status = 'loading' | 'anonymous' | 'authenticated' | 'unavailable';

interface AuthContextValue {
  status: Status;
  me: Me | null;
  /** Why the session could not be resumed, while `status` is 'unavailable'. */
  bootError: unknown;
  /** Try resuming the stored session again (the retry button on the 'unavailable' screen). */
  retryBoot(): void;
  /** Member reference remembered on this device (e.g. "M03"), for the PIN screen. */
  memberRef: string | null;
  /** True when this install has a registered device and can sign in with a PIN. */
  hasDevice: boolean;
  activate(input: { member_ref: string; code: string; pin: string }): Promise<void>;
  /** Member ID + PIN from any device; `member_ref` overrides the remembered one. */
  login(pin: string, member_ref?: string): Promise<void>;
  logout(): Promise<void>;
  /** Forget this device locally (after "device reset needed") so the activation screen opens. */
  forgetDevice(): void;
  refreshMe(): Promise<void>;
  /**
   * Move to another ID saved on this phone. 'switched': its parked session resumed, no PIN. 'needs-pin':
   * the PIN screen is ready for it. 'cancelled': `verify` was asked for and the fingerprint did not pass.
   */
  switchTo(ref: string, options?: { verify?: boolean }): Promise<'switched' | 'needs-pin' | 'cancelled'>;
  /** Set the open account aside and show the sign-in screen for another ID. */
  addAccount(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [memberRef, setMemberRef] = useState<string | null>(() => read(KEYS.ref));
  const [deviceId, setDeviceId] = useState<string | null>(() => read(KEYS.device));

  const queryClient = useQueryClient();

  /** The profile of the open account is in: show it, and remember the ID for the sign-in chips. */
  const adopt = useCallback((profile: Me) => {
    rememberAccount({ ref: profile.member_code, name: profile.full_name, device_id: profile.device_id });
    setMe(profile);
    setStatus('authenticated');
  }, []);

  const loadMe = useCallback(async () => {
    const version = sessionVersion;
    const profile = await api<Me>('/me');
    if (sessionVersion !== version) return;
    adopt(profile);
  }, [adopt]);

  const applySession = useCallback(async (s: Session) => {
    setCacheOwner(s.device_id);
    setAccessToken(s.access_token);
    const refresh = write(KEYS.refresh, s.refresh_token);
    const device = write(KEYS.device, s.device_id);
    setDeviceId(s.device_id);
    await Promise.all([refresh, device]);
  }, []);

  const clearSession = useCallback(() => {
    sessionVersion++;
    setCacheOwner(null);
    setAccessToken(null);
    void write(KEYS.refresh, null);
    setMe(null);
    setStatus('anonymous');
    // Nothing of this member stays behind for whoever uses the device next.
    queryClient.clear();
    void clearSaved();
  }, [queryClient]);

  const refreshOutcome = useCallback((): Promise<RefreshOutcome> => {
    // Single flight: the refresh token rotates on every use and a replayed one revokes the device.
    // React StrictMode runs the boot effect twice in development, which would send the same token
    // twice and log the user out on every reload.
    inflightRefresh ??= doRefresh().finally(() => {
      inflightRefresh = null;
    });
    return inflightRefresh;

    async function doRefresh(): Promise<RefreshOutcome> {
      const refresh_token = read(KEYS.refresh);
      const device_id = read(KEYS.device);
      if (!refresh_token || !device_id) return 'rejected';
      try {
        const session = await api<Session>('/auth/refresh', {
          method: 'POST',
          auth: false,
          body: { refresh_token, device_id },
        });
        if (refresh_token !== read(KEYS.refresh)) return 'rejected';
        await applySession(session);
        return 'ok';
      } catch (err) {
        // A rate limit, a server error or no network says nothing about the token: keep it, or a
        // hiccup would send the member back to the PIN screen. Only a rejection drops it (a revoked
        // device must not keep a stale token around: the login screen explains what to do).
        if (refresh_token !== read(KEYS.refresh)) return 'rejected';
        if (isTransientError(err)) throw err;
        clearSession();
        return 'rejected';
      }
    }
  }, [applySession, clearSession]);

  // Propagate transient failures so a read can still use its saved answer.
  const refreshSession = useCallback(
    (): Promise<boolean> =>
      refreshOutcome().then((outcome) => outcome === 'ok'),
    [refreshOutcome],
  );

  const [bootError, setBootError] = useState<unknown>(null);
  const [bootAttempt, setBootAttempt] = useState(0);
  const retryBoot = useCallback(() => setBootAttempt((n) => n + 1), []);

  // Boot: resume the session from the stored refresh token, if any. Transient failures are retried
  // a few times; if the server still cannot be reached the member sees a retry screen, not a logout.
  useEffect(() => {
    setCacheOwner(read(KEYS.device));
    setRefresher(refreshSession);
    const version = sessionVersion;
    let cancelled = false;
    setStatus('loading');
    void (async () => {
      // The refresh goes out before anything else is awaited. A reload while it is on its way loses
      // the rotated token and signs the member out, so it must not start late.
      let first: Promise<RefreshOutcome> | null = refreshOutcome();
      first.catch(() => undefined);
      const refresh = () => {
        const attempt = first ?? refreshOutcome();
        first = null;
        return attempt;
      };
      // With a kept copy the app opens at once on it when the server is unreachable or very slow;
      // the refresh itself is never cut short, or the rotated token could be lost.
      const cached = read(KEYS.refresh) ? await readSaved<Me>('/me') : null;
      if (cancelled || version !== sessionVersion) return;
      const saved = cached && cached.body.device_id === read(KEYS.device) ? cached : null;
      const openSaved = () => {
        if (cancelled || version !== sessionVersion || !saved) return;
        showSaved('/me', saved.at);
        setMe(saved.body);
        setStatus('authenticated');
      };
      const slow = saved ? setTimeout(openSaved, SLOW_AFTER_MS) : undefined;
      try {
        if ((await (saved ? refresh() : retryTransient(refresh))) === 'ok') {
          // Only /me is retried here: refreshing again would spend another rotation for nothing.
          const profile = await retryTransient(() => api<Me>('/me'));
          if (cancelled || version !== sessionVersion) return;
          adopt(profile);
          return;
        }
        if (!cancelled && version === sessionVersion) clearSession();
      } catch (err) {
        if (cancelled || version !== sessionVersion) return;
        if (!isTransientError(err)) clearSession();
        else if (saved) openSaved();
        else {
          setBootError(err);
          setStatus('unavailable');
        }
      } finally {
        clearTimeout(slow);
      }
    })();
    return () => {
      cancelled = true;
      setRefresher(null);
    };
  }, [refreshSession, refreshOutcome, bootAttempt, clearSession, adopt]);

  // A different tab can sign out or change members. Discard this tab's in-memory
  // session without deleting the new member's storage or interrupting refresh.
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if ((event.key === KEYS.device && event.newValue !== deviceId) ||
          (event.key === KEYS.refresh && event.newValue === null) || event.key === null) {
        sessionVersion++;
        setAccessToken(null);
        setCacheOwner(null);
        queryClient.clear();
        setMe(null);
        setDeviceId(read(KEYS.device));
        setMemberRef(read(KEYS.ref));
        setStatus('anonymous');
      }
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [deviceId, queryClient]);

  // Back online: the profile on screen may be the kept one.
  useEffect(() => {
    if (status !== 'authenticated') return;
    return onReconnect(() => void loadMe().catch(() => undefined));
  }, [status, loadMe]);

  // Pick up switches changed by another cashier session.
  useEffect(() => {
    if (status !== 'authenticated') return;
    const update = () => void loadMe().catch(() => undefined);
    const timer = window.setInterval(update, 60_000);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, [status, loadMe]);

  /**
   * The open account steps aside. Its session is parked when that is allowed (app lock on, not the
   * cashier or auditor), so it can be resumed with no PIN; otherwise it is signed out for real.
   * A refresh in flight finishes first: the token rotates on every use, and parking the old one
   * would get this device revoked.
   */
  const setAside = useCallback(async () => {
    if (status !== 'authenticated' || !me) return;
    await inflightRefresh?.catch(() => undefined);
    if (isAndroidApp()) await disableAndroidPush().catch(() => undefined);
    const refresh_token = read(KEYS.refresh);
    const device_id = read(KEYS.device);
    if (refresh_token && device_id && canPark(me.roles) && isAppLockOn()) {
      parkAccount({ ref: me.member_code, name: me.full_name, device_id, refresh_token });
      return;
    }
    void api('/auth/logout', { method: 'POST' }).catch(() => undefined);
  }, [status, me]);

  const switchTo = useCallback(
    async (rawRef: string, options?: { verify?: boolean }): Promise<'switched' | 'needs-pin' | 'cancelled'> => {
      const ref = rawRef.trim().toUpperCase();
      if (status === 'authenticated' && me?.member_code === ref) return 'switched';
      const target = savedAccounts().find((a) => a.ref === ref) ?? null;
      if (target?.refresh_token && options?.verify && !(await verifyAppLock())) return 'cancelled';
      await setAside();
      sessionVersion++;
      queryClient.clear();
      await clearSaved();
      if (!target?.refresh_token) {
        // No session to resume: the PIN screen opens on this ID.
        void write(KEYS.ref, ref);
        void write(KEYS.device, target?.device_id ?? null);
        setMemberRef(ref);
        setDeviceId(target?.device_id ?? null);
        clearSession();
        return 'needs-pin';
      }
      const entry = takeAccount(ref);
      if (!entry?.refresh_token || !entry.device_id) return 'needs-pin';
      void write(KEYS.ref, ref);
      void write(KEYS.device, entry.device_id);
      void write(KEYS.refresh, entry.refresh_token);
      setCacheOwner(entry.device_id);
      setAccessToken(null);
      setMemberRef(ref);
      setDeviceId(entry.device_id);
      setMe(null);
      setStatus('loading');
      try {
        if ((await refreshOutcome()) !== 'ok') return 'needs-pin';
        adopt(await retryTransient(() => api<Me>('/me')));
        return 'switched';
      } catch (err) {
        // The server could not be reached: keep the session parked so nothing is lost.
        const token = read(KEYS.refresh);
        if (token) parkAccount({ ref, name: entry.name, device_id: entry.device_id, refresh_token: token });
        void write(KEYS.refresh, null);
        clearSession();
        throw err;
      }
    },
    [status, me, setAside, queryClient, clearSession, refreshOutcome, adopt],
  );

  const addAccount = useCallback(async () => {
    await setAside();
    void write(KEYS.ref, null);
    void write(KEYS.device, null);
    setMemberRef(null);
    setDeviceId(null);
    clearSession();
  }, [setAside, clearSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      me,
      bootError,
      retryBoot,
      memberRef,
      hasDevice: deviceId !== null,
      async activate({ member_ref, code, pin }) {
        const session = await api<Session>('/auth/activate', {
          method: 'POST',
          auth: false,
          body: {
            member_ref,
            code,
            pin,
            device: {
              label: isAndroidApp() ? undefined : deviceLabel(navigator.userAgent),
              platform: isAndroidApp() ? 'android' : 'web',
              install_id: installId(),
            },
          },
        });
        await applySession(session);
        sessionVersion++;
        queryClient.clear();
        await clearSaved();
        void write(KEYS.ref, member_ref.trim().toUpperCase());
        setMemberRef(member_ref.trim().toUpperCase());
        await loadMe();
      },
      async login(pin, refOverride) {
        const member_ref = (refOverride ?? read(KEYS.ref))?.trim().toUpperCase();
        if (!member_ref) throw new ApiError(401, 'auth.invalid_credentials', 'No member ID');
        // A stored device id resumes that device; otherwise the server registers this one.
        // (an ID saved on this phone brings its own device with it)
        const known = savedAccounts().find((a) => a.ref === member_ref);
        const device_id = member_ref === read(KEYS.ref) ? read(KEYS.device) : (known?.device_id ?? null);
        await applySession(
          await api<Session>('/auth/login', {
            method: 'POST',
            auth: false,
            body: {
              member_ref,
              pin,
              ...(device_id ? { device_id } : {}),
              device: {
                label: isAndroidApp() ? undefined : deviceLabel(navigator.userAgent),
                platform: isAndroidApp() ? 'android' : 'web',
                install_id: installId(),
              },
            },
          }),
        );
        sessionVersion++;
        queryClient.clear();
        await clearSaved();
        void write(KEYS.ref, member_ref);
        setMemberRef(member_ref);
        await loadMe();
      },
      async logout() {
        void api('/auth/logout', { method: 'POST' }).catch(() => undefined);
        clearSession();
      },
      forgetDevice() {
        void write(KEYS.device, null);
        void write(KEYS.ref, null);
        setDeviceId(null);
        setMemberRef(null);
        clearSession();
      },
      refreshMe: loadMe,
      switchTo,
      addAccount,
    }),
    [status, me, bootError, retryBoot, memberRef, deviceId, applySession, clearSession, loadMe, queryClient, switchTo, addAccount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
