import { Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AdminHeader } from '../../components/admin';
import { formatCount } from '../../lib/format';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { InboxBody, useInbox, useView, VIEWS } from './inbox';

/**
 * The phone's Inbox tab: what the desktop shows in the task panel on the right, everything waiting for
 * someone, in one place. A row of kinds above narrows it down. Wide screens have the panel, so they
 * go to the dashboard.
 */
export function InboxPage() {
  const { t } = useTranslation();
  const wide = useMediaQuery('(min-width: 1024px)');
  const inbox = useInbox(!wide);
  const [view, setView] = useView();
  if (wide) return <Navigate to="/admin" replace />;

  return (
    <div className="space-y-4">
      <AdminHeader title={t('adminInbox.title')} subtitle={t('adminInbox.hint')} />
      <div role="radiogroup" aria-label={t('adminInbox.kinds')} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {VIEWS.map(([v, key, IconFor]) => {
          const n = inbox.loaded ? inbox.countOf(v) : 0;
          const active = v === view;
          return (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setView(v)}
              className={`flex h-10 shrink-0 items-center gap-1.5 rounded-md border px-3 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${active ? 'border-transparent bg-accent-soft text-accent' : 'border-border bg-card text-muted hover:bg-hover hover:text-foreground'}`}
            >
              <IconFor size={18} weight={active ? 'duotone' : 'regular'} aria-hidden="true" />
              {t(key)}
              {n > 0 && <span className={`grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-2xs font-bold leading-none ${v === 'arrears' ? 'bg-bad text-on-bad' : 'bg-accent-fill text-on-accent'}`}>{formatCount(n)}</span>}
            </button>
          );
        })}
      </div>
      <div className="space-y-4">
        <InboxBody inbox={inbox} view={view} />
      </div>
    </div>
  );
}
