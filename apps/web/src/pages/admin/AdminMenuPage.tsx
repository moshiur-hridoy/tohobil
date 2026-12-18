import { usesPinStepUp } from '@barakah/shared';
import { CaretRightIcon, DeviceMobileIcon, LockKeyIcon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AccountSwitcher } from '../../components/AccountSwitcher';
import { LanguageToggle } from '../../components/LanguageToggle';
import { PrivacyToggle } from '../../components/PrivacyToggle';
import { ThemeToggle } from '../../components/ThemeToggle';
import { Initial } from '../../components/SavedAccounts';
import { ADMIN_NAV_META, LogoutButton, NAV_GROUPS, labelForRoute, useBadgeFor, useNavAttention } from '../../layouts/CashierLayout';
import { APP_VERSION } from '../../lib/changelog';
import { useAuth } from '../../lib/auth';
import { useFeatures } from '../../lib/features';
import { localDigits } from '../../lib/format';
import { useHiddenNav } from '../../lib/navPrefs';
import { useMediaQuery } from '../../lib/useMediaQuery';

const GROUP = 'divide-y divide-border overflow-clip rounded-lg border border-border bg-card shadow-card';
const ROW = 'flex min-h-14 items-center gap-3 px-4 py-3 text-foreground outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

/**
 * The phone's Menu tab: every admin page as a big, easy-to-hit row, grouped as in the desktop side
 * panel, with the person's own card on top and the language, amounts and colour switches and sign out
 * at the bottom. Wide screens have the side panel, so they go to the dashboard.
 */
export function AdminMenuPage() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const wide = useMediaQuery('(min-width: 1024px)');
  const { visible } = useFeatures();
  const [hidden] = useHiddenNav();
  const attention = useNavAttention();
  const badgeFor = useBadgeFor();
  if (wide) return <Navigate to="/admin" replace />;

  // The dashboard and inbox are tabs of their own; the authenticator belongs to the cashier only.
  const usesAuthenticator = !!me && !usesPinStepUp(me.roles);
  const role = me?.roles.includes('cashier') ? t('roles.cashier') : me?.roles.includes('auditor') ? t('roles.auditor') : t('roles.member');

  return (
    <div className="space-y-4">
      <section className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3.5 shadow-card">
        <Initial name={me?.full_name ?? '—'} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">{me?.full_name ?? t('common.loading')}</p>
          <p className="text-meta text-muted">{me ? `${me.member_code} · ${role}` : ''}</p>
        </div>
        <AccountSwitcher />
        <Link to="/home" className="btn btn-secondary w-full gap-2">
          <DeviceMobileIcon size={20} aria-hidden="true" />
          {t('admin.backToMember')}
        </Link>
      </section>

      <nav aria-label={t('nav.menu')} className="space-y-4">
        {NAV_GROUPS.map((group) => {
          const routes = group.routes.filter((to) => to !== '/admin' && visible(to) && !hidden.has(to));
          if (routes.length === 0) return null;
          return (
            <Section key={group.titleKey} title={t(group.titleKey)}>
              {routes.map((to) => {
                const IconFor = ADMIN_NAV_META[to];
                const badge = badgeFor(to);
                const dot = attention[to] ?? false;
                return (
                  <Link key={to} to={to} className={ROW}>
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-soft text-ink2">
                      <IconFor size={20} weight="duotone" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1 font-medium">{t(labelForRoute(to))}</span>
                    {badge > 0 && (
                      <span role="status" aria-label={t('votes.openCount', { count: badge })} className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-bad px-1 text-2xs font-bold leading-none text-on-bad">
                        {badge}
                      </span>
                    )}
                    {dot && badge === 0 && <span role="status" aria-label={t('admin.nav.needsAction')} className="h-2 w-2 shrink-0 rounded-full bg-ok" />}
                    <CaretRightIcon size={18} className="shrink-0 text-muted" aria-hidden="true" />
                  </Link>
                );
              })}
            </Section>
          );
        })}
        {usesAuthenticator && (
          <Section title={t('totp.title')}>
            <Link to="/totp" className={ROW}>
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-soft text-ink2">
                <LockKeyIcon size={20} weight="duotone" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1 font-medium">{t('totp.title')}</span>
              <CaretRightIcon size={18} className="shrink-0 text-muted" aria-hidden="true" />
            </Link>
          </Section>
        )}
      </nav>

      <div className={GROUP}>
        <div className="flex items-center gap-1 p-2">
          <LogoutButton />
          <LanguageToggle />
          <PrivacyToggle />
          <ThemeToggle />
        </div>
        <Link to="/menu/whats-new" className="block px-4 py-3 text-meta text-muted hover:text-foreground">
          {t('whatsNew.version', { version: localDigits(APP_VERSION) })} · {t('whatsNew.title')}
        </Link>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="px-1 pb-2 text-sm font-semibold text-muted">{title}</h2>
      <div className={GROUP}>{children}</div>
    </section>
  );
}
