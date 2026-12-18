import { FingerprintIcon } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { hasParkedSessions, turnOffAppLock } from '../lib/accounts';
import { isAppLockOn, LOCK_AFTER_MS, useAppLockOn, verifyAppLock } from '../lib/appLock';
import { useAuth } from '../lib/auth';
import { AppIcon } from './Logo';

/**
 * The lock screen of the app lock (lib/appLock.ts). It covers everything while this device is locked:
 * on a fresh start, and after the app has been out of sight for LOCK_AFTER_MS. Signing out turns the
 * lock off (unless another account is parked on the phone), so the next person to sign in starts clean.
 */
export function AppLockGate() {
  const { t } = useTranslation();
  const { status, logout } = useAuth();
  const navigate = useNavigate();
  const on = useAppLockOn();
  // A fresh start of the app begins locked.
  const [locked, setLocked] = useState(isAppLockOn);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const hiddenAt = useRef<number | null>(null);
  const prompted = useRef(false);

  const show = on && locked && status !== 'anonymous';

  // Signed out: signing in is itself the proof. The lock goes away too, unless another account is
  // parked on this phone (lib/accounts.ts): that one still opens with the fingerprint.
  useEffect(() => {
    if (status !== 'anonymous') return;
    if (!hasParkedSessions()) turnOffAppLock();
    setLocked(false);
  }, [status]);

  useEffect(() => {
    if (!on) setLocked(false);
  }, [on]);

  // Out of sight for long enough: lock again.
  useEffect(() => {
    if (!on) return;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt.current = Date.now();
        return;
      }
      const since = hiddenAt.current;
      hiddenAt.current = null;
      if (since !== null && Date.now() - since >= LOCK_AFTER_MS) {
        prompted.current = false;
        setFailed(false);
        setLocked(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [on]);

  const unlock = useCallback(async () => {
    setBusy(true);
    setFailed(false);
    const ok = await verifyAppLock();
    setBusy(false);
    if (ok) setLocked(false);
    else setFailed(true);
  }, []);

  // Ask for the fingerprint as soon as the lock screen shows, once per lock.
  useEffect(() => {
    if (!show || prompted.current) return;
    prompted.current = true;
    void unlock();
  }, [show, unlock]);

  // Nothing behind the lock screen can be reached with the keyboard or read out by a screen reader.
  useEffect(() => {
    if (!show) return;
    const root = document.getElementById('root');
    root?.setAttribute('inert', '');
    return () => root?.removeAttribute('inert');
  }, [show]);

  if (!show) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('appLock.lockedTitle')}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-6 bg-background p-6 text-center"
    >
      <AppIcon size={64} />
      <div>
        <h1 className="text-lead font-bold">{t('appLock.lockedTitle')}</h1>
        <p className="mt-1 max-w-xs text-sm text-muted">{t('appLock.lockedHint')}</p>
      </div>
      <button type="button" disabled={busy} onClick={() => void unlock()} className="btn btn-primary w-full max-w-xs">
        <FingerprintIcon size={22} weight="duotone" />
        {t('appLock.unlock')}
      </button>
      {failed && (
        <p role="alert" className="text-sm text-bad">
          {t('appLock.failed')}
        </p>
      )}
      <button
        type="button"
        onClick={() => {
          void logout().then(() => {
            turnOffAppLock();
            void navigate('/login', { replace: true });
          });
        }}
        className="text-sm font-semibold text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t('appLock.usePin')}
      </button>
    </div>,
    document.body,
  );
}
