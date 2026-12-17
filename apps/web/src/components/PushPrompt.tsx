import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { enablePush, pushState, type PushState } from '../lib/push';
import { Icon } from './ui';

const BELL = 'M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7 M10 20a2 2 0 0 0 4 0';
/** "Later" hides the banner on this phone for three days, also across app restarts (ASSUMPTIONS 124). */
const LATER_KEY = 'barakah.pushPrompt.laterUntil';
const LATER_MS = 3 * 24 * 60 * 60 * 1000;

/** States the member can still change; for the others (unsupported, not set up) there is nothing to ask. */
const ASK: ReadonlySet<PushState> = new Set(['off', 'blocked', 'needs-install']);

/**
 * Banner at the top of every page until this phone gets notifications: a button that asks the browser,
 * (with the steps to allow them when it reports a block), or (iPhone) to add the app to the Home Screen
 * first. "Remind me later" hides it for three days; there is no "never".
 */
export function PushPrompt() {
  const { t } = useTranslation();
  const [state, setState] = useState<PushState | null>(null);
  const [later, setLater] = useState(() => Number(localStorage.getItem(LATER_KEY)) > Date.now());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (later) return;
    void pushState().then(setState, () => setState(null));
  }, [later]);

  if (later || !state || !ASK.has(state)) return null;

  const turnOn = async (): Promise<void> => {
    setBusy(true);
    setFailed(false);
    try {
      const next = await enablePush();
      setState(next);
      setFailed(next === 'blocked');
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const remindLater = (): void => {
    localStorage.setItem(LATER_KEY, String(Date.now() + LATER_MS));
    setLater(true);
  };

  return (
    <section role="region" aria-label={t('pushPrompt.title')} className="mx-4 mt-3 rounded-lg border border-accent bg-accent-soft p-4 lg:mx-6 lg:mt-4">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 flex-none place-items-center rounded-lg bg-accent-fill text-on-accent">
          <Icon d={BELL} size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-bold text-foreground">{t('pushPrompt.title')}</p>
          <p className="mt-0.5 text-sm text-ink2">{t(`pushPrompt.body.${state}`)}</p>
        </div>
      </div>
      {failed && <p className="mt-2 text-sm text-bad">{t('push.failed')}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {/* Android may already allow the app while the page still reads "blocked": asking again re-reads it. */}
        {(state === 'off' || state === 'blocked') && (
          <button type="button" disabled={busy} onClick={() => void turnOn()} className="btn btn-primary flex-1">
            {t('pushPrompt.turnOn')}
          </button>
        )}
        <button type="button" onClick={remindLater} className="btn btn-secondary flex-1 text-foreground">
          {t('pushPrompt.later')}
        </button>
      </div>
    </section>
  );
}
