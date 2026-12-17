import { useFeatures } from '../lib/features';
import { usesPinStepUp } from '@barakah/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Icon } from '../components/ui';
import { Link, Outlet, NavLink, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { todayDhaka } from '../lib/dates';
import { APP_VERSION } from '../lib/changelog';
import { localDigits } from '../lib/format';
import { useAuth } from '../lib/auth';
import { useSyncPush } from '../lib/push';
import { PushPrompt } from '../components/PushPrompt';
import { OfflineBanner } from '../components/OfflineBanner';
import { PullToRefresh, useRefreshData } from '../components/PullToRefresh';
import { OwnerConflictBanner } from '../components/OwnerConflictBanner';
import { Wordmark } from '../components/Logo';
import { PrivacyToggle } from '../components/PrivacyToggle';
import { ThemeToggle } from '../components/ThemeToggle';
import { LanguageToggle } from '../components/LanguageToggle';
import { useHiddenNav } from '../lib/navPrefs';

/** [route, i18n key]: every admin page, for the nav (route labels) and the settings page. */
export const ADMIN_NAV = [
  ['/admin', 'admin.nav.dashboard'],
  ['/admin/matrix', 'admin.nav.matrix'],
  ['/admin/payments', 'admin.nav.payments'],
  ['/admin/ledger', 'admin.nav.ledger'],
  ['/admin/members', 'admin.nav.members'],
  ['/admin/proposals', 'admin.nav.proposals'],
  ['/admin/meetings', 'admin.nav.meetings'],
  ['/admin/assets', 'admin.nav.assets'],
  ['/admin/rent', 'admin.nav.rent'],
  ['/admin/obligations', 'admin.nav.obligations'],
  ['/admin/settlements', 'admin.nav.settlements'],
  ['/admin/notifications', 'admin.nav.notifications'],
  ['/admin/reconcile', 'admin.nav.reconcile'],
  ['/admin/reports', 'admin.nav.reports'],
  ['/admin/rules', 'admin.nav.rules'],
  ['/admin/charity', 'admin.nav.charity'],
  ['/admin/settings', 'admin.nav.settings'],
  ['/admin/system', 'admin.nav.system'],
] as const;

type AdminRoute = (typeof ADMIN_NAV)[number][0];

const ADMIN_NAV_META: Record<AdminRoute, { icon: string }> = {
  '/admin': { icon: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z' },
  '/admin/matrix': { icon: 'M4 5h16v14H4zM4 10h16M10 5v14' },
  '/admin/payments': { icon: 'M3 7h18v12H3zM3 11h18M16 15h2' },
  '/admin/ledger': { icon: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11' },
  '/admin/members': { icon: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5c2 .7 3.5 2.4 3.5 5.5' },
  '/admin/proposals': { icon: 'M4 4h16v16H4zM9 12l2 2 4-4' },
  '/admin/meetings': { icon: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h3' },
  '/admin/assets': { icon: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5' },
  '/admin/rent': { icon: 'M3 21h18M5 21V10l7-4 7 4v11M9 21v-6h6v6' },
  '/admin/obligations': { icon: 'M4 7h16v12H4zM4 11h16M8 15h3' },
  '/admin/settlements': { icon: 'M12 3v18M7 8l5-5 5 5M5 21h14' },
  '/admin/notifications': { icon: 'M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4' },
  '/admin/reconcile': { icon: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4' },
  '/admin/reports': { icon: 'M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6' },
  '/admin/rules': { icon: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4' },
  '/admin/charity': { icon: 'M12 21s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.6-7 10-7 10z' },
  '/admin/settings': { icon: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M8 15v4' },
  '/admin/system': { icon: 'M3 4h18v7H3zM3 13h18v7H3zM7 7.5h.01M7 16.5h.01' },
};

const NAV_GROUPS: { titleKey: string; routes: AdminRoute[] }[] = [
  {
    titleKey: 'admin.nav.group.overview',
    routes: ['/admin', '/admin/matrix'],
  },
  {
    titleKey: 'admin.nav.group.accounts',
    routes: ['/admin/payments', '/admin/ledger', '/admin/assets', '/admin/rent', '/admin/obligations', '/admin/settlements', '/admin/reconcile'],
  },
  {
    titleKey: 'admin.nav.group.membersAndDecisions',
    routes: ['/admin/members', '/admin/proposals', '/admin/meetings', '/admin/notifications', '/admin/rules', '/admin/reports', '/admin/charity'],
  },
  {
    titleKey: 'admin.nav.group.administration',
    routes: ['/admin/settings', '/admin/system'],
  },
];

const TOTP_ICON = 'M6 11V8a6 6 0 0 1 12 0v3M5 11h14v10H5z';
const BACK_ICON = 'M19 12H5M11 18l-6-6 6-6';
const PHONE_ICON = 'M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 18h2';
const MENU_ICON = 'M4 7h16M4 12h16M4 17h16';
const CLOSE_ICON = 'M6 6l12 12M18 6L6 18';
const LOGOUT_ICON = 'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11';

/** Links that live outside /admin (the authenticator setup page is shared with the member side). */
function ExtraLink({ to, label, icon, compact = false }: { to: string; label: string; icon: string; compact?: boolean }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${compact ? 'whitespace-nowrap' : ''} ${
          isActive ? 'bg-accent-soft font-bold text-accent' : 'text-foreground hover:bg-hover'
        }`
      }
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={icon} />
      </svg>
      <span>{label}</span>
    </NavLink>
  );
}

/** Polled in the background; a failing call (e.g. a role without access) just shows no dot. */
const POLL = { refetchInterval: 60_000, retry: false } as const;
const has = (page: { items: unknown[] } | undefined) => (page?.items.length ?? 0) > 0;

/**
 * Pages with something waiting for the cashier: a green dot beside the name in the nav (owner request),
 * so nobody has to open each page to find out. Each check is the same thing the page itself flags.
 */
function useNavAttention(): Partial<Record<AdminRoute, boolean>> {
  const today = todayDhaka();
  const period = today.slice(0, 7);
  const payments = useQuery({ queryKey: ['nav', 'payments-pending'], queryFn: () => api<{ items: unknown[] }>('/payments?status=pending&limit=1'), ...POLL });
  const approvals = useQuery({ queryKey: ['nav', 'approvals-pending'], queryFn: () => api<{ items: unknown[] }>('/approvals?status=pending&limit=1'), ...POLL });
  const objections = useQuery({ queryKey: ['nav', 'objections-open'], queryFn: () => api<{ items: unknown[] }>('/objections?status=open&limit=1'), ...POLL });
  const toExecute = useQuery({ queryKey: ['nav', 'proposals-approved'], queryFn: () => api<{ items: unknown[] }>('/proposals?status=approved&limit=1'), ...POLL });
  const settlements = useQuery({ queryKey: ['nav', 'settlements'], queryFn: () => api<{ items: Array<{ status: string }> }>('/settlements'), ...POLL });
  const { enabled } = useFeatures();
  const meetings = useQuery({ enabled: enabled('feature_meetings'), queryKey: ['nav', 'meetings'], queryFn: () => api<{ items: Array<{ status: string }> }>('/meetings'), ...POLL });
  const rent = useQuery({
    enabled: enabled('feature_rent'),
    queryKey: ['nav', 'rent', period],
    queryFn: () => api<{ items: Array<{ amount_paisa: string; received_paisa: string; due_date: string }> }>(`/rent/expected?period=${period}`),
    ...POLL,
  });
  const system = useQuery({
    queryKey: ['nav', 'system'],
    queryFn: () => api<{ backup: { ok: boolean } | null; restore_test: { ok: boolean } | null }>('/system/status'),
    ...POLL,
  });
  // Same key and freshness as the dashboard, so the chain is not verified twice.
  const verify = useQuery({ queryKey: ['ledger-verify'], queryFn: () => api<{ ok: boolean; count: number }>('/ledger/verify'), staleTime: 60_000, retry: false });

  return {
    '/admin/payments': has(payments.data) || has(approvals.data),
    '/admin/ledger': has(objections.data),
    '/admin/proposals': has(toExecute.data),
    '/admin/settlements': settlements.data?.items.some((s) => s.status !== 'completed') ?? false,
    '/admin/meetings': meetings.data?.items.some((m) => m.status === 'draft') ?? false,
    '/admin/rent': rent.data?.items.some((r) => r.due_date < today && BigInt(r.received_paisa) < BigInt(r.amount_paisa)) ?? false,
    '/admin/system': system.data?.backup?.ok === false || system.data?.restore_test?.ok === false || verify.data?.ok === false,
  };
}

function labelForRoute(to: AdminRoute): string {
  const found = ADMIN_NAV.find(([route]) => route === to);
  return found ? found[1] : '';
}

export function CashierLayout() {
  const { t } = useTranslation();
  const refreshData = useRefreshData();
  const [hidden] = useHiddenNav();
  const { visible } = useFeatures();
  // Votes still running, shown as a count beside "Proposals" so nobody has to open the page to find out.
  const open = useQuery({
    queryKey: ['proposals', 'open-count'],
    queryFn: () => api<{ items: unknown[] }>('/proposals?status=open&limit=200'),
    refetchInterval: 60_000,
  });
  const openVotes = open.data?.items.length ?? 0;
  const badgeFor = (to: AdminRoute) => (to === '/admin/proposals' ? openVotes : 0);
  const attention = useNavAttention();
  // The auditor confirms with their PIN instead of an authenticator (ASSUMPTIONS.md 117).
  const { me } = useAuth();
  const usesAuthenticator = !!me && !usesPinStepUp(me.roles);

  const [menuOpen, setMenuOpen] = useState(false);
  // On a phone the pages are inside the menu, so its button carries their "needs action" dot.
  const menuAttention = ADMIN_NAV.some(([to]) => attention[to] && visible(to) && !hidden.has(to));

  const navGroups = (onPick?: () => void) => (
    <div onClick={(e) => { if ((e.target as HTMLElement).closest('a')) onPick?.(); }}>
      {NAV_GROUPS.filter((group) => group.routes.some((to) => visible(to) && !hidden.has(to))).map((group) => (
        <div key={group.titleKey}>
          <div className="px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wider text-muted">
            {t(group.titleKey)}
          </div>
          {group.routes.filter((to) => visible(to) && !hidden.has(to)).map((to) => (
            <SidebarLink
              key={to}
              to={to}
              label={t(labelForRoute(to))}
              icon={ADMIN_NAV_META[to].icon}
              badge={badgeFor(to)}
              dot={attention[to] ?? false}
            />
          ))}
        </div>
      ))}
      {usesAuthenticator && (
        <div>
          <div className="px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wider text-muted">{t('totp.title')}</div>
          <ExtraLink to="/totp" label={t('totp.title')} icon={TOTP_ICON} />
        </div>
      )}
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      {/* Sidebar (desktop, 1024px and above) */}
      <aside className="sticky top-0 hidden h-screen w-64 flex-col border-r border-border bg-card lg:flex">
        <div className="flex flex-col gap-4 p-4">
          <h1 className="px-1 pt-1">
            <Wordmark className="h-auto w-32" title={t('app.shortName')} />
          </h1>
          <ProfileCard />
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-2 pb-4">
          {navGroups()}
        </nav>
        <Link to="/menu/whats-new" className="border-t border-border px-4 pt-2 text-xs text-muted hover:text-foreground">
          {t('whatsNew.version', { version: localDigits(APP_VERSION) })} · {t('whatsNew.title')}
        </Link>
        <div className="flex items-center gap-1 p-2">
          <LogoutButton />
          <LanguageToggle />
          <PrivacyToggle />
          <ThemeToggle />
        </div>
      </aside>

      {/* Phone top bar: stays put while the page scrolls, so the way back and the full menu are always in reach. */}
      <header className="sticky top-0 z-30 border-b border-border bg-card lg:hidden">
        <div className="flex items-center justify-between gap-2 p-2">
          <ExtraLink to="/home" label={t('admin.backToMember')} icon={BACK_ICON} compact />
          <button
            type="button"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-2 whitespace-nowrap rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-hover"
          >
            <Icon d={menuOpen ? CLOSE_ICON : MENU_ICON} size={20} />
            <span>{t('nav.menu')}</span>
            {menuAttention && (
              <span role="status" aria-label={t('admin.nav.needsAction')} className="h-2 w-2 shrink-0 rounded-full bg-ok" />
            )}
          </button>
        </div>
        {menuOpen && (
          <nav aria-label={t('nav.menu')} className="absolute inset-x-0 top-full max-h-[calc(100dvh-4rem)] overflow-y-auto border-b border-border bg-card px-2 pb-3 shadow-lift">
            {navGroups(() => setMenuOpen(false))}
            <div className="mt-3 flex items-center gap-1 border-t border-border pt-2">
              <LogoutButton />
              <LanguageToggle />
              <PrivacyToggle />
              <ThemeToggle />
            </div>
          </nav>
        )}
      </header>

      <main className="min-w-0 flex-1">
        <OfflineBanner />
        <OwnerConflictBanner />
        <PushPrompt />
        <PullToRefresh onRefresh={refreshData}>
          <div className="p-4 lg:p-6">
            <Outlet />
          </div>
        </PullToRefresh>
      </main>
    </div>
  );
}

/** Ends the session on this device (same as the member menu), then back to the sign-in screen. */
function LogoutButton() {
  const { t } = useTranslation();
  const { logout } = useAuth();
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => void logout().then(() => navigate('/login', { replace: true }))}
      className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm text-bad transition-colors hover:bg-bad-bg min-w-0 flex-1`}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={LOGOUT_ICON} />
      </svg>
      <span>{t('menu.logout')}</span>
    </button>
  );
}

function ProfileCard() {
  const { t } = useTranslation();
  const { me } = useAuth();
  useSyncPush(!!me);

  const initials =
    me?.full_name
      ?.split(' ')
      .map((part) => part[0])
      .filter(Boolean)
      .slice(0, 2)
      .join('')
      .toUpperCase() ?? '—';

  const role = me?.roles.includes('cashier')
    ? t('roles.cashier')
    : me?.roles.includes('auditor')
      ? t('roles.auditor')
      : t('roles.member');

  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-background p-2.5">
      <div className="grid h-9 w-9 place-items-center rounded-full bg-accent-soft text-sm font-bold text-accent">
        {initials}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{me?.full_name ?? t('common.loading')}</div>
        <div className="text-xs text-muted">{role}</div>
      </div>
      <Link
        to="/home"
        aria-label={t('admin.backToMember')}
        title={t('admin.backToMember')}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-accent outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon d={PHONE_ICON} size={20} />
      </Link>
    </div>
  );
}

function SidebarLink({
  to,
  label,
  icon,
  badge = 0,
  dot = false,
}: {
  to: AdminRoute;
  label: string;
  icon: string;
  badge?: number;
  /** Something on the page is waiting for action: a green dot (the count badge wins when both apply). */
  dot?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <NavLink
      to={to}
      end={to === '/admin'}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
          isActive
            ? 'bg-accent-soft font-bold text-accent'
            : 'text-foreground hover:bg-hover'
        }`
      }
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={icon} />
      </svg>
      <span className="flex-1">{label}</span>
      {badge > 0 && (
        <span
          role="status"
          aria-label={t('votes.openCount', { count: badge })}
          className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-bad px-1 text-2xs font-bold leading-none text-on-bad"
        >
          {badge}
        </span>
      )}
      {dot && badge === 0 && (
        <span role="status" aria-label={t('admin.nav.needsAction')} className="h-2 w-2 shrink-0 rounded-full bg-ok" />
      )}
    </NavLink>
  );
}
