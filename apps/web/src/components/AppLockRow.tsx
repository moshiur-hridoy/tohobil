import { FingerprintIcon } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { turnOffAppLock } from '../lib/accounts';
import { isAndroidApp } from '../lib/android';
import { appLockSupported, enableAppLock, isAndroidAppLockInstalled, useAppLockOn } from '../lib/appLock';
import { useAuth } from '../lib/auth';
import { Switch } from './ui';

/** The on/off row for the app lock (lib/appLock.ts): an icon, what it does, and a switch. */
export function AppLockRow({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const { me } = useAuth();
  const on = useAppLockOn();
  // null while the phone is still being asked whether it can.
  const [supported, setSupported] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const unavailableHint = !isAndroidApp()
    ? 'appLock.unsupported'
    : isAndroidAppLockInstalled()
      ? 'appLock.androidUnsupported'
      : 'appLock.androidUpdate';

  useEffect(() => {
    let live = true;
    void appLockSupported().then((ok) => {
      if (live) setSupported(ok);
    });
    return () => {
      live = false;
    };
  }, []);

  const change = async (next: boolean) => {
    setError(false);
    if (!next) {
      turnOffAppLock();
      return;
    }
    setBusy(true);
    try {
      if (!(await enableAppLock(me?.member_code ?? 'barakah'))) setError(true);
    } catch {
      // the person closed the phone's fingerprint question, or the phone refused
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={className}>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-soft text-ink2">
        <FingerprintIcon size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t('appLock.title')}</p>
        <p className="text-sm text-muted">{t(supported === false ? unavailableHint : 'appLock.hint')}</p>
        {error && (
          <p role="alert" className="text-sm text-bad">
            {t('appLock.enableFailed')}
          </p>
        )}
      </div>
      <Switch checked={on} onChange={(next) => void change(next)} label={t('appLock.title')} disabled={busy || (supported !== true && !on)} />
    </div>
  );
}
