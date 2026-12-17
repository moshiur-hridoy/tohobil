import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { dhakaTime, fmtClock, fmtInstant } from '../lib/dates';
import { useAuth } from '../lib/auth';
import { markOffline, beginRetry, onReconnect, useConnection } from '../lib/offline';

const REFETCH_GAP_MS = 60_000;
const RETRY_EVERY_MS = 30_000;
let refetchedAt = 0;

/** Stays at the top while the server cannot be reached, so old figures are not taken for current ones. */
export function OfflineBanner() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { refreshMe } = useAuth();
  const { offline, savedAt } = useConnection();

  const retry = useCallback(() => {
    beginRetry();
    void refreshMe().then(() => qc.invalidateQueries()).catch(() => undefined);
  }, [qc, refreshMe]);

  useEffect(() => {
    const disconnected = () => {
      markOffline();
      void qc.invalidateQueries();
    };
    if (!navigator.onLine) disconnected();
    window.addEventListener('offline', disconnected);
    window.addEventListener('online', retry);
    // The server answered again: replace what was shown from the kept copy (not more than once a minute).
    const stop = onReconnect(() => {
      if (Date.now() - refetchedAt < REFETCH_GAP_MS) return;
      refetchedAt = Date.now();
      void qc.invalidateQueries();
    });
    return () => {
      window.removeEventListener('offline', disconnected);
      window.removeEventListener('online', retry);
      stop();
    };
  }, [qc, retry]);

  // A server that comes back sends no event like 'online', and pages that are closed are never read
  // again by themselves, so keep trying while the banner is up.
  useEffect(() => {
    if (!offline) return;
    const timer = window.setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') retry();
    }, RETRY_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [offline, retry]);

  if (!offline) return null;
  const iso = savedAt === null ? null : new Date(savedAt).toISOString();

  return (
    <div role="status" className="sticky top-0 z-20 flex items-center gap-3 border-b border-warn bg-warn-bg px-4 py-2 text-warn">
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">{t('offline.title')}</p>
        {iso && <p>{t('offline.savedAt', { when: `${fmtInstant(iso)}, ${fmtClock(t, dhakaTime(iso))}` })}</p>}
        <p>{t('offline.noSend')}</p>
      </div>
      <button type="button" onClick={retry} className="btn btn-secondary btn-sm shrink-0">
        {t('common.retry')}
      </button>
    </div>
  );
}
