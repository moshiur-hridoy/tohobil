import { useFeatures } from '../lib/features';
import { usesPinStepUp } from '@barakah/shared';
import { useQuery } from '@tanstack/react-query';
import {
  BellIcon, BookOpenIcon, CalendarCheckIcon, CalendarDotsIcon, ChartBarIcon,
  CheckSquareOffsetIcon, DeviceMobileIcon, GavelIcon, GearSixIcon, HandCoinsIcon, HardDrivesIcon, HeartIcon, ListIcon,
  LockKeyIcon, ScalesIcon, SidebarSimpleIcon, SignOutIcon, SquaresFourIcon, StackIcon, StorefrontIcon, TableIcon, TrayIcon,
  UsersThreeIcon, WalletIcon, type Icon as PhosphorIcon,
} from '@phosphor-icons/react';
import { Link, Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom';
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
import { AppIcon, Wordmark } from '../components/Logo';
import { PrivacyToggle } from '../components/PrivacyToggle';
import { ThemeToggle } from '../components/ThemeToggle';
import { LanguageToggle } from '../components/LanguageToggle';
import { useHiddenNav, useStoredFlag } from '../lib/navPrefs';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useInbox } from '../pages/admin/inbox';
import { formatCount } from '../lib/format';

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

export type AdminRoute = (typeof ADMIN_NAV)[number][0];

export const ADMIN_NAV_META: Record<AdminRoute, PhosphorIcon> = {
  '/admin': SquaresFourIcon,
  '/admin/matrix': TableIcon,
  '/admin/payments': WalletIcon,
  '/admin/ledger': BookOpenIcon,
  '/admin/members': UsersThreeIcon,
  '/admin/proposals': CheckSquareOffsetIcon,
  '/admin/meetings': CalendarDotsIcon,
  '/admin/assets': StackIcon,
  '/admin/rent': StorefrontIcon,
  '/admin/obligations': CalendarCheckIcon,
  '/admin/settlements': HandCoinsIcon,
  '/admin/notifications': BellIcon,
  '/admin/reconcile': ScalesIcon,
  '/admin/reports': ChartBarIcon,
  '/admin/rules': GavelIcon,
  '/admin/charity': HeartIcon,
  '/admin/settings': GearSixIcon,
  '/admin/system': HardDrivesIcon,
};

export const NAV_GROUPS: { titleKey: string; routes: AdminRoute[] }[] = [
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

const itemClass = (isActive: boolean, rail: boolean) =>
  `relative flex items-center gap-3 rounded-lg text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${
    rail ? 'mx-auto h-11 w-11 justify-center' : 'px-3 py-2'
  } ${isActive ? 'bg-accent-soft font-bold text-accent' : 'text-foreground hover:bg-hover'}`;

/** Links that live outside /admin (the authenticator setup page is shared with the member side). */
function ExtraLink({ to, label, icon: IconFor, compact = false, rail = false }: { to: string; label: string; icon: PhosphorIcon; compact?: boolean; rail?: boolean }) {
  return (
    <NavLink to={to} title={rail ? label : undefined} aria-label={rail ? label : undefined} className={({ isActive }) => `${itemClass(isActive, rail)} ${compact ? 'whitespace-nowrap' : ''}`}>
      {({ isActive }) => (
        <>
          <IconFor size={20} weight={isActive ? 'duotone' : 'regular'} aria-hidden="true" />
          {!rail && <span>{label}</span>}
        </>
      )}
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
export function useNavAttention(): Partial<Record<AdminRoute, boolean>> {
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

export function labelForRoute(to: AdminRoute): string {
  const found = ADMIN_NAV.find(([route]) => route === to);
  return found ? found[1] : '';
}

/** Votes still running, shown as a count beside "Proposals" so nobody has to open the page to find out. */
export function useBadgeFor(): (to: AdminRoute) => number {
  const open = useQuery({
    queryKey: ['proposals', 'open-count'],
    queryFn: () => api<{ items: unknown[] }>('/proposals?status=open&limit=200'),
    refetchInterval: 60_000,
  });
  const openVotes = open.data?.items.length ?? 0;
  return (to) => (to === '/admin/proposals' ? openVotes : 0);
}

export function CashierLayout() {
  const { t } = useTranslation();
  const refreshData = useRefreshData();
  const [hidden] = useHiddenNav();
  const { visible } = useFeatures();
  const badgeFor = useBadgeFor();
  const attention = useNavAttention();
  const phone = !useMediaQuery('(min-width: 1024px)');
  const inbox = useInbox(phone);
  // The auditor confirms with their PIN instead of an authenticator (ASSUMPTIONS.md 117).
  const { me } = useAuth();
  const usesAuthenticator = !!me && !usesPinStepUp(me.roles);

  // The desktop sidebar folded down to its icons (kept on this device).
  const [rail, setRail] = useStoredFlag('barakah.navRail', () => false);
  const railLabel = t(rail ? 'admin.nav.expand' : 'admin.nav.collapse');
  // On a phone the pages are inside the Menu tab, so it carries their "needs action" dot.
  const menuAttention = ADMIN_NAV.some(([to]) => attention[to] && visible(to) && !hidden.has(to));

  const navGroups = (folded = false) => (
    <div>
      {NAV_GROUPS.filter((group) => group.routes.some((to) => visible(to) && !hidden.has(to))).map((group) => (
        <div key={group.titleKey} role="group" aria-label={t(group.titleKey)}>
          {folded ? (
            <div aria-hidden="true" className="mx-3 my-2 h-px bg-border" />
          ) : (
            <div className="px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wider text-muted">
              {t(group.titleKey)}
            </div>
          )}
          {group.routes.filter((to) => visible(to) && !hidden.has(to)).map((to) => (
            <SidebarLink
              key={to}
              to={to}
              label={t(labelForRoute(to))}
              icon={ADMIN_NAV_META[to]}
              badge={badgeFor(to)}
              dot={attention[to] ?? false}
              rail={folded}
            />
          ))}
        </div>
      ))}
      {usesAuthenticator && (
        <div>
          {folded ? (
            <div aria-hidden="true" className="mx-3 my-2 h-px bg-border" />
          ) : (
            <div className="px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wider text-muted">{t('totp.title')}</div>
          )}
          <ExtraLink to="/totp" label={t('totp.title')} icon={LockKeyIcon} rail={folded} />
        </div>
      )}
    </div>
  );

  const railToggle = (
    <button
      type="button"
      onClick={() => setRail(!rail)}
      aria-label={railLabel}
      aria-expanded={!rail}
      title={railLabel}
      className="grid h-10 w-10 shrink-0 place-items-center rounded-md text-muted outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
    >
      <SidebarSimpleIcon size={20} aria-hidden="true" />
    </button>
  );

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      {/* Sidebar (desktop, 1024px and above) */}
      <aside className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border bg-card lg:flex ${rail ? 'w-[68px]' : 'w-64'}`}>
        {rail ? (
          <div className="flex flex-col items-center gap-2 py-3">
            <h1><AppIcon size={32} /><span className="sr-only">{t('app.shortName')}</span></h1>
            {railToggle}
            <ProfileCard rail />
          </div>
        ) : (
          <div className="flex flex-col gap-4 p-4">
            <div className="flex items-start justify-between gap-2">
              <h1 className="px-1 pt-1">
                <Wordmark className="h-auto w-32" title={t('app.shortName')} />
              </h1>
              {railToggle}
            </div>
            <ProfileCard />
          </div>
        )}

        <nav aria-label={t('nav.menu')} className="flex-1 space-y-1 overflow-y-auto overflow-x-hidden px-2 pb-4">
          {navGroups(rail)}
        </nav>
        {!rail && (
          <Link to="/menu/whats-new" className="border-t border-border px-4 pt-2 text-xs text-muted hover:text-foreground">
            {t('whatsNew.version', { version: localDigits(APP_VERSION) })} · {t('whatsNew.title')}
          </Link>
        )}
        <div className={`flex items-center gap-1 p-2 ${rail ? 'flex-col border-t border-border' : ''}`}>
          <LogoutButton rail={rail} />
          <LanguageToggle />
          <PrivacyToggle />
          <ThemeToggle />
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        <OfflineBanner />
        <OwnerConflictBanner />
        <PushPrompt />
        <PullToRefresh onRefresh={refreshData}>
          <div className="p-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:p-6">
            <Outlet />
          </div>
        </PullToRefresh>
      </main>

      {/* Phone: three tabs along the bottom. Everything else is in the Menu tab. */}
      <PhoneBar inboxCount={inbox.loaded ? inbox.countOf('all') : 0} menuAttention={menuAttention} />
    </div>
  );
}

/**
 * The phone's navigation (owner request): Dashboard, Inbox (everything waiting for someone, as on the
 * desktop task panel) and Menu (every other page). Icons with a short name under them; the Inbox
 * carries its count and the Menu the green "something needs action" dot.
 */
function PhoneBar({ inboxCount, menuAttention }: { inboxCount: number; menuAttention: boolean }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const onDashboard = pathname === '/admin' || pathname === '/admin/';
  const onInbox = pathname.startsWith('/admin/inbox');
  const tabs: Array<{ to: string; label: string; icon: PhosphorIcon; active: boolean; count?: number; dot?: boolean }> = [
    { to: '/admin', label: t('admin.nav.dashboard'), icon: SquaresFourIcon, active: onDashboard },
    { to: '/admin/inbox', label: t('adminInbox.tab'), icon: TrayIcon, active: onInbox, count: inboxCount },
    { to: '/admin/menu', label: t('nav.menu'), icon: ListIcon, active: !onDashboard && !onInbox, dot: menuAttention },
  ];
  return (
    <nav aria-label={t('adminInbox.barLabel')} className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] shadow-lift lg:hidden">
      <div className="mx-auto flex max-w-lg items-center gap-1 px-2 py-1.5">
        {tabs.map(({ to, label, icon: IconFor, active, count = 0, dot = false }) => (
          <Link
            key={to}
            to={to}
            aria-current={active ? 'page' : undefined}
            aria-label={count > 0 ? t('adminDash.panelItem', { label, n: formatCount(count) }) : label}
            className={`flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${active ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-hover hover:text-foreground'}`}
          >
            <span className="relative grid place-items-center">
              <IconFor size={24} weight={active ? 'duotone' : 'regular'} aria-hidden="true" />
              {count > 0 && (
                <span aria-hidden="true" className="absolute -right-3 -top-2 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent-fill px-1 text-2xs font-bold leading-none text-on-accent">
                  {formatCount(count)}
                </span>
              )}
              {dot && count === 0 && <span aria-hidden="true" className="absolute -right-1.5 -top-0.5 h-2 w-2 rounded-full bg-ok" />}
            </span>
            <span className="max-w-full truncate text-2xs font-semibold leading-none">{label}</span>
          </Link>
        ))}
      </div>
    </nav>
  );
}

/** Ends the session on this device (same as the member menu), then back to the sign-in screen. */
export function LogoutButton({ rail = false }: { rail?: boolean }) {
  const { t } = useTranslation();
  const { logout } = useAuth();
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => void logout().then(() => navigate('/login', { replace: true }))}
      aria-label={rail ? t('menu.logout') : undefined}
      title={rail ? t('menu.logout') : undefined}
      className={`flex items-center gap-3 rounded-md text-sm text-bad transition-colors hover:bg-bad-bg ${rail ? 'h-10 w-10 justify-center' : 'min-w-0 flex-1 px-3 py-2'}`}
    >
      <SignOutIcon size={20} aria-hidden="true" />
      {!rail && <span>{t('menu.logout')}</span>}
    </button>
  );
}

export function ProfileCard({ rail = false }: { rail?: boolean }) {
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

  // Folded, the initials are the way back to the member app.
  if (rail) {
    return (
      <Link
        to="/home"
        aria-label={`${me?.full_name ?? ''} · ${t('admin.backToMember')}`}
        title={`${me?.full_name ?? ''} · ${t('admin.backToMember')}`}
        className="grid h-9 w-9 place-items-center rounded-full bg-accent-soft text-sm font-bold text-accent outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {initials}
      </Link>
    );
  }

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
        <DeviceMobileIcon size={20} aria-hidden="true" />
      </Link>
    </div>
  );
}

function SidebarLink({
  to,
  label,
  icon: IconFor,
  badge = 0,
  dot = false,
  rail = false,
}: {
  to: AdminRoute;
  label: string;
  icon: PhosphorIcon;
  badge?: number;
  /** Something on the page is waiting for action: a green dot (the count badge wins when both apply). */
  dot?: boolean;
  /** Icon only; the name is in the tooltip and the badge sits on the icon's corner. */
  rail?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <NavLink to={to} end={to === '/admin'} title={rail ? label : undefined} className={({ isActive }) => itemClass(isActive, rail)}>
      {({ isActive }) => (
        <>
          <IconFor size={20} weight={isActive ? 'duotone' : 'regular'} aria-hidden="true" />
          <span className={rail ? 'sr-only' : 'flex-1'}>{label}</span>
          {badge > 0 && (
            <span
              role="status"
              aria-label={t('votes.openCount', { count: badge })}
              className={`grid h-[18px] min-w-[18px] place-items-center rounded-full bg-bad px-1 text-2xs font-bold leading-none text-on-bad ${rail ? 'absolute right-0 top-0' : ''}`}
            >
              {badge}
            </span>
          )}
          {dot && badge === 0 && (
            <span role="status" aria-label={t('admin.nav.needsAction')} className={`h-2 w-2 shrink-0 rounded-full bg-ok ${rail ? 'absolute right-1.5 top-1.5' : ''}`} />
          )}
        </>
      )}
    </NavLink>
  );
}
