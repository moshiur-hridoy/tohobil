import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SidebarSimpleIcon, XIcon } from '@phosphor-icons/react';
import { formatCount } from '../../lib/format';
import { useStoredFlag } from '../../lib/navPrefs';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { InboxBody, useInbox, VIEWS, type View } from './inbox';

/**
 * The dashboard's right-hand column (owner request): everything that waits for someone arrives here as
 * a notice. An icon bar picks a kind; pressing the chosen icon again folds the panel away.
 *
 * It is for wide screens only. On a phone the same notices are the Inbox tab of the bottom bar
 * (layouts/CashierLayout.tsx, InboxPage.tsx).
 */
export function ActionPanel() {
  const { t } = useTranslation();
  const wide = useMediaQuery('(min-width: 1024px)');
  const inbox = useInbox(wide);
  const [view, setView] = useState<View>('all');
  // Open where there is room beside the page. On a narrow laptop it starts folded: the icon bar and its
  // counts say what is waiting without pushing the figures down.
  const [open, setOpen] = useStoredFlag('barakah.taskPanel', () => window.innerWidth >= 1280);

  if (!wide) return null;

  const title = t(VIEWS.find(([v]) => v === view)![1]);
  const toggleLabel = t(open ? 'adminDash.panelClose' : 'adminDash.panelOpen');

  return (
    <aside aria-label={t('adminDash.panelLabel')} className="sticky top-0 flex h-screen min-w-0 shrink-0 flex-row border-l border-border">
      {open && (
        <div className="flex w-80 min-w-0 flex-col bg-background" data-testid="action-panel">
          <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-5">
            <h2 className="text-lead font-bold">{title}</h2>
            <button type="button" onClick={() => setOpen(false)} aria-label={t('adminDash.panelClose')} title={t('adminDash.panelClose')} className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring">
              <XIcon size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4">
            <InboxBody inbox={inbox} view={view} />
          </div>
        </div>
      )}

      {/* The icon bar: down the right edge. */}
      <div className={`flex w-14 flex-col items-center gap-1.5 bg-card py-4 ${open ? 'border-l border-border' : ''}`}>
        {VIEWS.map(([v, key, IconFor]) => {
          const n = inbox.loaded ? inbox.countOf(v) : 0;
          const active = open && view === v;
          const label = t('adminDash.panelItem', { label: t(key), n: formatCount(n) });
          return (
            <button
              key={v}
              type="button"
              aria-label={label}
              aria-pressed={active}
              title={label}
              onClick={() => {
                if (active) setOpen(false);
                else {
                  setView(v);
                  setOpen(true);
                }
              }}
              className={`grid h-11 w-11 shrink-0 place-items-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${active ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-hover hover:text-foreground'}`}
            >
              <span className="relative grid place-items-center">
                <IconFor size={24} weight={active ? 'duotone' : 'regular'} aria-hidden="true" />
                {n > 0 && (
                  <span aria-hidden="true" className={`absolute -right-2.5 -top-2 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-2xs font-bold leading-none ${v === 'arrears' ? 'bg-bad text-on-bad' : 'bg-accent-fill text-on-accent'}`}>
                    {formatCount(n)}
                  </span>
                )}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-label={toggleLabel}
          aria-expanded={open}
          title={toggleLabel}
          className="mt-auto grid h-11 w-11 shrink-0 place-items-center rounded-md text-muted outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
        >
          <SidebarSimpleIcon size={20} mirrored aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}
