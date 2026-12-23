import { Fragment } from 'react';
import { Outlet, NavLink, Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { CheckSquareIcon, HouseIcon, ListIcon, PlusIcon, StackIcon, type Icon as PhosphorIcon } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { isAndroidApp } from '../lib/android';
import { useAuth } from '../lib/auth';
import { useSyncPush } from '../lib/push';
import type { ProposalSummary } from '../lib/types';
import { Avatar, useMyPhoto } from '../components/MemberPhoto';
import { OfflineBanner } from '../components/OfflineBanner';
import { PullToRefresh, useRefreshData } from '../components/PullToRefresh';

const TABS = [
  { to: '/home', labelKey: 'nav.home', icon: HouseIcon },
  { to: '/votes', labelKey: 'nav.votes', icon: CheckSquareIcon },
  { to: '/assets', labelKey: 'nav.assets', icon: StackIcon },
  { to: '/menu', labelKey: 'nav.menu', icon: ListIcon },
] as const;

export function MemberLayout() {
  const { t } = useTranslation();
  const refreshData = useRefreshData();
  const { me } = useAuth();
  useSyncPush(!!me);
  // Same query as the Votes page and Home, so it shares their cache; the tab shows how many votes are open.
  const proposals = useQuery({
    queryKey: ['proposals', 'member'],
    queryFn: () => api<{ items: ProposalSummary[]; next_cursor: string | null }>('/proposals?limit=200'),
    refetchInterval: 60_000,
  });
  const openVotes = proposals.data?.items.filter((p) => p.status === 'open').length ?? 0;
  // Same query as the Notices page, so opening a notice there lowers the bell's count here too.
  const notices = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<{ items: Array<{ opened_at: string | null }> }>('/notifications?channel=push&limit=50'),
    refetchInterval: 60_000,
  });
  const unread = notices.data?.items.filter((n) => !n.opened_at).length ?? 0;
  const onHome = useLocation().pathname === '/home';
  const initial = me?.full_name?.trim().charAt(0) || '👤';
  const myPhoto = useMyPhoto();

  return (
    <div className={`mx-auto flex min-h-screen max-w-lg flex-col ${isAndroidApp() ? 'pt-[env(safe-area-inset-top,0px)]' : ''}`}>
      {/* Header: greeting on the left, notices bell on the right (design: Member · Home) */}
      {onHome && (
      <header className="flex items-center gap-3 px-4 pb-3 pt-4">
        <Link
          to="/menu"
          aria-label={t('nav.menu')}
          className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Avatar fileId={myPhoto} fallback={initial} className="h-11 w-11 bg-accent-soft text-lg font-bold text-accent" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="text-meta text-muted">{t('app.greeting')}</div>
          <div className="truncate text-title font-bold leading-tight">{me?.full_name ?? t('app.name')}</div>
        </div>
        <Link
          to="/menu/notices"
          // the number on the badge is part of the name, as a voice user would say what they see
          aria-label={unread > 0 ? `${t('notices.title')} ${unread > 9 ? '9+' : unread}` : t('notices.title')}
          className="relative grid h-11 w-11 place-items-center rounded-lg border border-border bg-card text-foreground"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7 M10 20a2 2 0 0 0 4 0" />
          </svg>
          {unread > 0 && (
            <span
              role="status"
              aria-label={t('notices.unreadCount', { count: unread })}
              className="absolute -right-1.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-bad px-1 text-2xs font-bold leading-none text-on-bad"
            >
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </Link>
      </header>
      )}

      <main className="min-w-0 flex-1 pb-28">
        <OfflineBanner />
        <PullToRefresh onRefresh={refreshData}>
          <Outlet />
        </PullToRefresh>
      </main>

      {/* Bottom tab bar. The padding keeps it clear of the iPhone home indicator (viewport-fit=cover). */}
      <nav className="fixed bottom-0 left-0 right-0 mx-auto max-w-lg border-t border-border bg-card pb-[env(safe-area-inset-bottom)]">
        <div className="flex min-h-16 items-stretch justify-around">
          {TABS.map(({ to, labelKey, icon }, i) => (
            <Fragment key={to}>
              {/* Payment sits in the middle as the main action, a raised green "+" with its name under it. */}
              {i === 2 && <PayButton label={t('nav.pay')} />}
              <TabItem to={to} label={t(labelKey)} icon={icon} badge={to === '/votes' ? openVotes : 0} />
            </Fragment>
          ))}
        </div>
      </nav>
    </div>
  );
}

/**
 * The raised white "+" in the middle of the tab bar: report a payment, with its name under it like the
 * other tabs. It has the same 30px icon slot as a tab and the circle rises out of it, so the name sits
 * on exactly the same line as the others whatever the font or screen.
 */
function PayButton({ label }: { label: string }) {
  return (
    <NavLink
      to="/pay"
      className={({ isActive }) =>
        `group flex min-w-0 flex-1 flex-col items-center gap-1 px-1 py-1 text-xs ${isActive ? 'font-bold text-accent' : 'text-muted'}`
      }
    >
      {({ isActive }) => (
        <>
          <span className="relative h-[30px] w-[52px]">
            <span
              className={`absolute bottom-0 left-1/2 grid h-14 w-14 -translate-x-1/2 place-items-center rounded-full border border-input bg-fab text-on-fab shadow-lift ring-4 transition-transform group-active:scale-95 motion-reduce:transition-none motion-reduce:group-active:scale-100 ${
                isActive ? 'ring-accent-soft' : 'ring-card'
              }`}
            >
              <PlusIcon size={28} weight="bold" aria-hidden="true" />
            </span>
          </span>
          <span className="max-w-full break-words text-center leading-tight">{label}</span>
        </>
      )}
    </NavLink>
  );
}

function TabItem({ to, label, icon: TabIcon, badge = 0 }: { to: string; label: string; icon: PhosphorIcon; badge?: number }) {
  const { t } = useTranslation();
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `flex min-w-0 flex-1 flex-col items-center gap-1 px-1 py-1 text-xs ${
          isActive ? 'font-bold text-accent' : 'text-muted'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={`relative grid h-[30px] w-[52px] place-items-center rounded-md ${
              isActive ? 'bg-accent-soft text-accent' : 'text-muted'
            }`}
          >
            <TabIcon size={24} weight={isActive ? 'duotone' : 'regular'} aria-hidden="true" />
            {badge > 0 && (
              <span
                role="status"
                aria-label={t('votes.openCount', { count: badge })}
                className="absolute -right-0.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-bad px-1 text-2xs font-bold leading-none text-on-bad"
              >
                {badge}
              </span>
            )}
          </span>
          <span className="max-w-full break-words text-center leading-tight">{label}</span>
        </>
      )}
    </NavLink>
  );
}
