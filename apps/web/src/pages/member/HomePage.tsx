import { useFeatures } from '../../lib/features';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { addMonths } from '@barakah/shared';
import { useTranslation } from 'react-i18next';
import { ListSkeleton, Skeleton } from '../../components/Skeleton';
import { LoadError } from '../../components/StateViews';
import { Chip, Icon } from '../../components/ui';
import { ProposalVoteCard } from '../../components/ProposalVoteCard';
import { StatusPill } from '../../components/StatusPill';
import { RoleBadges } from '../../components/RoleBadge';
import { Avatar } from '../../components/MemberPhoto';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtClock, fmtDate, fmtPeriod, fmtPeriodShortYear, todayDhaka } from '../../lib/dates';
import { arrearsOf, negClass, payableOf, profitPercent, taka } from '../../lib/money';
import { owingByMonth } from '../../lib/owing';
import { charityBalance, fundSplit, shareValue } from '../../lib/nav';
import { useTimeLeft } from '../../lib/countdown';
import { advanceOf } from '../../lib/advance';
import { dueDateKey, thisMonthOf } from '../../lib/thisMonth';
import { formatCount } from '../../lib/format';
import type { AccountBalance, ApprovalRow, DueRow, MatrixResponse, MeetingRow, MemberRow, NavResponse, ProposalSummary } from '../../lib/types';
import { AheadBadge } from '../../components/AheadBadge';
import { AnimatedTaka, useFirstVisit } from '../../components/AnimatedTaka';

const AVATAR = ['bg-accent-soft text-accent', 'bg-blue-bg text-blue', 'bg-vio-bg text-vio', 'bg-warn-bg text-warn'];

export function HomePage() {
  const { t } = useTranslation();
  const { me } = useAuth();
  // The amounts count up on the first visit after the app opens or reloads, not on every return.
  const intro = useFirstVisit();

  const members = useQuery({ queryKey: ['members'], queryFn: () => api<{ items: MemberRow[] }>('/members') });
  const accounts = useQuery({ queryKey: ['balances'], queryFn: () => api<{ items: AccountBalance[] }>('/accounts/balances') });
  const nav = useQuery({ queryKey: ['nav'], queryFn: () => api<NavResponse>('/nav') });
  const myDues = useQuery({
    queryKey: ['dues', 'me', me?.member_id],
    enabled: !!me,
    queryFn: () => api<{ items: DueRow[] }>(`/dues?member_id=${me?.member_id}&limit=60`),
  });

  // Own detail: carries the advance credit not yet spent on a due.
  const myDetail = useQuery({
    queryKey: ['member', me?.member_id],
    enabled: !!me?.member_id,
    queryFn: () => api<{ credit_paisa?: string; dues: Array<{ period: string; kind: string; amount_paisa: string; outstanding_paisa: string; due_date: string }> }>(`/members/${me?.member_id}`),
  });

  const proposals = useQuery({
    queryKey: ['proposals', 'member'],
    queryFn: () => api<{ items: ProposalSummary[]; next_cursor: string | null }>('/proposals?limit=200'),
  });
  const openVotes = proposals.data?.items.filter((p) => p.status === 'open') ?? [];
  const { enabled } = useFeatures();
  const showCharity = enabled('feature_charity');
  const meeting = useQuery({ enabled: enabled('feature_meetings'), queryKey: ['meetings', 'next'], queryFn: () => api<{ meeting: MeetingRow | null }>('/meetings/next') });
  const nextMeeting = enabled('feature_meetings') ? meeting.data?.meeting : null;
  // The auditor decides value updates and reversals; without a computer this card is the way in.
  const isAuditor = !!me?.roles.includes('auditor');
  const isCashier = !!me?.roles.includes('cashier');
  const cashSplit = nav.data ? fundSplit(nav.data) : null;
  const levyBalance = accounts.data
    ? BigInt(accounts.data.items.find((account) => account.code === 'LEVY_CLEARING')?.natural_balance_paisa ?? '0')
    : null;
  const approvals = useQuery({
    queryKey: ['approvals', 'pending'],
    enabled: isAuditor,
    queryFn: () => api<{ items: ApprovalRow[] }>('/approvals?status=pending&limit=200'),
  });
  const waitingApprovals = approvals.data?.items.filter((a) => a.requested_by_code !== me?.member_code).length ?? 0;

  const mine = members.data?.items.find((m) => m.id === me?.member_id);
  // Dues past their due date and unpaid fines are arrears (the red card). This month's dues are open
  // from the 1st and shown with their due date; dues made for a later month only as the next due date.
  const principal = BigInt(mine?.overdue_paisa ?? '0');
  const fines = BigInt(mine?.outstanding_fines_paisa ?? '0');
  const owed = principal + fines;
  const today = todayDhaka();
  const now = thisMonthOf(myDues.data?.items ?? [], today);
  const toPay = owed + now.amount;
  const nextDue = myDues.data?.items
    .filter((d) => BigInt(d.outstanding_paisa) > 0n)
    .map((d) => d.due_date)
    .sort()[0];
  const advance = myDetail.data ? advanceOf(myDetail.data.dues, myDetail.data.credit_paisa ?? '0', today) : null;
  // Paid ahead and not yet spent on a due: inside capital_paisa, but not share capital until its month
  // comes, and not in the share value either (docs/ASSUMPTIONS.md 120).
  const myCredit = myDetail.data ? BigInt(myDetail.data.credit_paisa ?? '0') : null;
  const gold = toPay === 0n && !!advance && advance.months > 0;
  const dueChip =
    now.dueDate === null || now.daysLeft === null
      ? null
      : now.daysLeft > 0
        ? t('home.dueOnLeft', { date: fmtDate(now.dueDate), days: formatCount(now.daysLeft) })
        : now.daysLeft === 0
          ? t('home.dueOnToday', { date: fmtDate(now.dueDate) })
          : t('home.dueOnPassed', { date: fmtDate(now.dueDate) });
  // The shorter form beside arrears, where the chips already fill the line.
  const daysChip =
    now.daysLeft === null ? null : now.daysLeft > 0 ? t('home.daysLeft', { days: formatCount(now.daysLeft) }) : t(now.daysLeft === 0 ? 'home.lastDayToday' : 'home.datePassed');

  if (members.error) return <div className="p-4"><LoadError error={members.error} onRetry={() => void members.refetch()} /></div>;

  return (
    <div className="flex flex-col gap-3 px-4 pb-4 pt-1">
      {/* Outstanding hero card */}
      <section className={`relative overflow-hidden rounded-xl bg-hero p-5 text-on-hero ${owed > 0n ? 'hero-alert' : gold ? 'hero-gold' : ''}`} aria-labelledby="home-outstanding">
        <svg aria-hidden="true" width="200" height="200" viewBox="0 0 200 200" className={`absolute -right-[50px] -top-[60px] ${gold ? 'text-hero-action opacity-[0.28]' : 'opacity-[0.14]'}`}>
          <circle cx="100" cy="100" r="96" fill="none" stroke="currentColor" strokeWidth="2" />
          <circle cx="100" cy="100" r="66" fill="none" stroke="currentColor" strokeWidth="2" />
          <circle cx="100" cy="100" r="36" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
        <div className="relative">
          <h2 id="home-outstanding" className="flex items-center gap-2.5 text-sm font-normal">
            <span className="grid h-8 w-8 place-items-center rounded-md bg-hero-icon">
              <Icon d="M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 10h18 M16 14.5h2" size={18} />
            </span>
            {t(owed > 0n ? (now.amount > 0n ? 'home.toPayTotal' : 'home.myOutstanding') : now.amount > 0n ? 'home.toPayThisMonth' : 'home.myOutstanding')}
            {gold && (
              <span className="ml-auto rounded-sm border border-hero-action px-2.5 py-0.5 text-xs font-semibold text-hero-action">
                ★ {t('home.advanceBadge')}
              </span>
            )}
          </h2>
          {!mine ? (
            <Skeleton className="mt-3 h-10 w-40" />
          ) : (
            <>
              <p className="mt-2.5 text-display font-bold leading-[1.15]"><AnimatedTaka paisa={toPay} intro={intro} /></p>
              {owed === 0n && now.amount > 0n ? (
                <div className="mt-2.5 flex flex-wrap gap-2 text-meta">
                  <span className={`rounded-sm px-2.5 py-1 ${now.daysLeft !== null && now.daysLeft <= 3 ? 'bg-on-hero font-semibold text-hero' : 'bg-hero-chip'}`}>{dueChip}</span>
                </div>
              ) : owed === 0n ? (
                <>
                  <p className="mt-2.5 text-sm">{t('home.outstandingNone')}</p>
                  {nextDue && (
                    <div className="mt-2.5 flex flex-wrap gap-2 text-meta">
                      <span className="rounded-sm bg-hero-chip px-2.5 py-1">{t(dueDateKey(nextDue, today), { date: fmtDate(nextDue) })}</span>
                    </div>
                  )}
                </>
              ) : (
                <div className="mt-2.5 flex flex-wrap gap-2 text-meta">
                  {/* Only as a part of a bigger total: alone it would repeat the title and the figure above (owner). */}
                  {principal > 0n && principal !== toPay && <span className="rounded-sm bg-hero-chip px-2.5 py-1">{t('home.overdue')} {taka(principal)}</span>}
                  {fines > 0n && <span className="rounded-sm bg-hero-chip px-2.5 py-1">{t('home.fines')} {taka(fines)}</span>}
                  {now.amount > 0n ? (
                    <span className="rounded-sm bg-hero-chip px-2.5 py-1">{t('home.thisMonthPart', { amount: taka(now.amount) })} · {daysChip}</span>
                  ) : (
                    nextDue && <span className="rounded-sm bg-hero-chip px-2.5 py-1">{t(dueDateKey(nextDue, today), { date: fmtDate(nextDue) })}</span>
                  )}
                </div>
              )}
              {mine.under_verification && (
                <p role="status" className="mt-3 rounded-md bg-warn-bg p-2.5 text-sm text-warn">
                  <strong>{t('home.underVerification')}.</strong> {t('home.underVerificationHint')}
                </p>
              )}
              <Link to="/pay" className="btn btn-lg mt-[18px] w-full bg-hero-action text-on-hero-action">
                {toPay === 0n ? t('home.payAdvance') : t('home.payNow')}
                <Icon d="M5 12h14 M13 6l6 6-6 6" size={20} sw={2} />
              </Link>
            </>
          )}
        </div>
      </section>

      {/* Running votes sit right under the big card, to vote from here (owner). */}
      {openVotes.map((p) => (
        <RunningVote key={p.id} proposal={p} />
      ))}

      <FundCard nav={nav.data} intro={intro} />

      <section className="grid grid-cols-2 gap-3">
        {mine?.status !== 'inactive' && <MyShareTile nav={nav.data} mine={mine} credit={myCredit} toPay={toPay} intro={intro} />}
        <div className={`min-w-0 rounded-lg border border-border bg-card shadow-card p-3.5 ${mine?.status === 'inactive' ? 'col-span-2' : ''}`}>
          <Chip tone="bg-blue-bg text-blue" d="M12 3l9 5-9 5-9-5z M3 13l9 5 9-5" />
          <h2 className="mt-2.5 text-meta font-normal text-muted">{t('home.myCapital')}</h2>
          <p className="mt-0.5 text-heading font-bold [overflow-wrap:anywhere]">{mine && myCredit !== null ? <AnimatedTaka paisa={BigInt(mine.capital_paisa) - myCredit} intro={intro} /> : '…'}</p>
          {mine && <p className="mt-0.5 text-xs text-muted">{t('home.sharesCount', { count: mine.shares })}</p>}
          {myCredit !== null && myCredit > 0n && <p className="text-xs font-semibold text-accent">{t('home.capitalAdvance', { amount: taka(myCredit) })}</p>}
        </div>
        <div className="col-span-2 rounded-lg border border-border bg-card shadow-card px-3.5 py-3">
          {showCharity && (
            <>
              <div className="flex items-center gap-3">
                <Chip tone="bg-vio-bg text-vio" d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
                <h2 className="flex-1 text-meta font-normal text-muted">{t('home.charityToDonate')}</h2>
                <p className="text-title font-bold">{accounts.data ? <AnimatedTaka paisa={charityBalance(accounts.data.items)} intro={intro} /> : '…'}</p>
              </div>
              {/* The cashier reconciles cash held with and without the sadaqah balance. */}
              {isCashier && cashSplit && (
                <p className="mt-1.5 text-right text-xs text-muted">
                  {t('home.charityCashNote', { cash: taka(cashSplit.cash - cashSplit.charity), charity: taka(cashSplit.charity), total: taka(cashSplit.cash) })}
                </p>
              )}
            </>
          )}
          <div className={`flex items-center gap-3 ${showCharity ? 'mt-3 border-t border-border pt-3' : ''}`}>
            <Chip tone="bg-blue-bg text-blue" d="M4 7h16v13H4z M4 7l13-3v3 M14 12h6v4h-6a2 2 0 0 1 0-4z" />
            <h2 className="flex-1 text-meta font-normal text-muted">{t('accountName.LEVY_CLEARING')}</h2>
            <p className={`text-right text-title font-bold [overflow-wrap:anywhere] ${negClass(levyBalance)}`}>
              {levyBalance === null ? '…' : <AnimatedTaka paisa={levyBalance} intro={intro} />}
            </p>
          </div>
        </div>
      </section>

      {isAuditor && waitingApprovals > 0 && (
        <Link to="/approvals" className="flex items-center gap-3 rounded-lg border border-border bg-card shadow-card p-3.5 text-foreground">
          <Chip tone="bg-blue-bg text-blue" size={40} iconSize={22} d="M5 12l4 4 10-10" />
          <div className="min-w-0 flex-1">
            <div className="text-base font-bold">{t('home.approvalsWaiting', { count: waitingApprovals })}</div>
            <div className="truncate text-meta text-ink2">{t('home.approvalsWaitingSub')}</div>
          </div>
          <span className="text-muted"><Icon d="M9 5l7 7-7 7" sw={2} /></span>
        </Link>
      )}

      {nextMeeting?.date && nextMeeting.time && (
        <section className="flex items-center gap-3 rounded-lg border border-border bg-card shadow-card p-3.5" aria-labelledby="home-meeting">
          <Chip tone="bg-blue-bg text-blue" size={40} iconSize={22} d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h3" />
          <div className="min-w-0 flex-1">
            <h2 id="home-meeting" className="text-meta font-normal text-muted">{t('meetings.nextMeeting')}</h2>
            <p className="text-base font-bold">{fmtDate(nextMeeting.date)} · {fmtClock(t, nextMeeting.time)}</p>
            {nextMeeting.notes && <p className="truncate text-meta text-ink2">{nextMeeting.notes}</p>}
          </div>
          {nextMeeting.link && (
            <a href={nextMeeting.link} target="_blank" rel="noreferrer" className="btn btn-primary btn-sm shrink-0">
              {t('meetings.join')}
            </a>
          )}
        </section>
      )}

      <EveryoneStanding members={members.data?.items} intro={intro} />
    </div>
  );
}

/** Leaves Home the moment its time is up, without waiting for the server to close it. */
function RunningVote({ proposal }: { proposal: ProposalSummary }) {
  const left = useTimeLeft(proposal.closes_at ?? null);
  return left === 0 ? null : <ProposalVoteCard proposal={proposal} />;
}

/** Display only: a share of a bar as a CSS width. */
function pct(part: bigint, whole: bigint): string {
  return whole > 0n ? `${Number((part * 10000n) / whole) / 100}%` : '0%';
}

/**
 * The fund's total from `GET /nav` (latest shop values): the fund's own cash plus what is invested.
 * The cash shows as the usable balance: the sadaqah fund, levy money held and anything owed to others
 * are already off it. Small print names the last two when there are any; the sadaqah has its own card
 * (docs/ASSUMPTIONS.md 151). The members' advance stays in (121). Taps through to Assets.
 */
function FundCard({ nav, intro }: { nav: NavResponse | undefined; intro: boolean }) {
  const { t } = useTranslation();
  const split = nav ? fundSplit(nav) : null;
  const cashBar = split && split.ownCash > 0n ? split.ownCash : 0n;
  const investedBar = split && split.invested > 0n ? split.invested : 0n;
  const investGain = split && split.cost !== null && split.cost > 0n ? split.invested - split.cost : null;
  const investPercent = investGain !== null && split?.cost ? profitPercent(investGain, split.cost) : null;
  const less = split
    ? ([
        ['home.split.lessLevy', split.levy],
        ['home.split.lessOwed', split.otherOwed],
      ] as const).filter(([, paisa]) => paisa !== 0n)
    : [];
  return (
    <Link to="/assets" className="block rounded-lg border border-border bg-card shadow-card p-3.5 text-foreground">
      <div className="flex items-center gap-2.5">
        <Chip tone="bg-accent-soft text-accent" d="M3 17l6-6 4 4 8-8 M15 7h6v6" />
        <h2 className="flex-1 text-meta font-normal text-muted">{t('home.fundNetAssets')}</h2>
        <span className="text-muted"><Icon d="M9 5l7 7-7 7" sw={2} /></span>
      </div>
      {split ? (
        <>
          <p className={`mt-2 text-figure font-bold leading-tight [overflow-wrap:anywhere] ${negClass(split.total)}`}><AnimatedTaka paisa={split.total} intro={intro} /></p>
          {cashBar + investedBar > 0n && (
            <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-background" aria-hidden="true">
              {cashBar > 0n && <span className="h-full bg-muted" style={{ width: pct(cashBar, cashBar + investedBar) }} />}
              {investedBar > 0n && <span className="h-full bg-accent" style={{ width: pct(investedBar, cashBar + investedBar) }} />}
            </div>
          )}
          <dl className="mt-3 grid gap-1.5 text-sm">
            {/* one wrapper only: a screen reader loses a dt or dd that sits two boxes deep in a dl */}
            <div className="flex flex-wrap items-center gap-x-2">
              <span className="h-2.5 w-2.5 rounded-full bg-muted" aria-hidden="true" />
              <dt className="flex-1 text-muted">{t('home.split.cash')}</dt>
              <dd className={`font-semibold ${negClass(split.ownCash)}`}>{taka(split.ownCash)}</dd>
              {less.length > 0 && (
                <dd className="mt-0.5 w-full text-right text-xs text-muted">
                  {less.map(([key, paisa]) => t(key, { amount: taka(paisa < 0n ? -paisa : paisa), sign: paisa < 0n ? '+' : '−' })).join(' · ')}
                </dd>
              )}
            </div>
            {split.cost !== null && split.cost > 0n && (
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full border-2 border-accent" aria-hidden="true" />
                <dt className="flex-1 text-muted">{t('home.split.costInvested')}</dt>
                <dd className="font-semibold">{taka(split.cost)}</dd>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-2">
              <span className="h-2.5 w-2.5 rounded-full bg-accent" aria-hidden="true" />
              <dt className="flex-1 text-muted">{t('home.split.invested')}</dt>
              <dd className="font-semibold">{taka(split.invested)}</dd>
              {/* Gain or loss against what was put in, written like the one on "my share" below. */}
              {investGain !== null && investGain !== 0n && (
                <dd className={`mt-0.5 w-full text-right text-xs font-semibold ${investGain > 0n ? 'text-ok' : 'text-bad'}`}>
                  {investGain > 0n ? '+' : '−'}
                  {taka(investGain > 0n ? investGain : -investGain)}
                  {investPercent && ` (${investGain > 0n ? '+' : '−'}${investPercent})`}
                </dd>
              )}
            </div>
          </dl>
        </>
      ) : (
        <>
          <Skeleton className="mt-2 h-8 w-40" />
          <Skeleton className="mt-3 h-2.5 w-full" />
        </>
      )}
    </Link>
  );
}

/**
 * What the member's shares are worth today (settlement "gross", Doc.md 5.10). A member who owes money
 * also sees the value after it is paid, so the figure never looks larger than what they would get;
 * a member who is up to date sees the rise or fall against what they paid in.
 */
function MyShareTile({ nav, mine, credit, toPay, intro }: { nav: NavResponse | undefined; mine: MemberRow | undefined; credit: bigint | null; toPay: bigint; intro: boolean }) {
  const { t } = useTranslation();
  const value = nav && mine && credit !== null ? shareValue(nav, mine.shares) : null;
  // Compared with what bought the shares: money paid ahead is not in the share value yet, so it is left out here too.
  const capital = mine ? BigInt(mine.capital_paisa) - (credit ?? 0n) : 0n;
  const gain = value === null ? 0n : value - capital;
  const percent = profitPercent(gain, capital);
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card shadow-card p-3.5">
      <Chip tone="bg-ok-bg text-ok" d="M12 2v20 M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
      <h2 className="mt-2.5 text-meta font-normal text-muted">{t('home.myShareValue')}</h2>
      {value === null ? (
        <Skeleton className="mt-1 h-7 w-28" />
      ) : (
        <>
          <p className={`mt-0.5 text-heading font-bold [overflow-wrap:anywhere] ${negClass(value)}`}><AnimatedTaka paisa={value} intro={intro} /></p>
          {toPay > 0n ? (
            // What is left to pay, not the value net of it: that figure is below the headline and read as if
            // paying took money away (owner feedback).
            <>
              <p className="mt-0.5 text-xs font-semibold text-warn">{t('home.shareToPay', { amount: taka(toPay) })}</p>
              <p className="text-xs text-muted">{t('home.shareFullAfter')}</p>
            </>
          ) : (
            capital > 0n &&
            gain !== 0n && (
              <p className={`mt-0.5 text-xs font-semibold ${gain > 0n ? 'text-ok' : 'text-bad'}`}>
                {gain > 0n ? '+' : '−'}
                {taka(gain > 0n ? gain : -gain)}
                {percent && ` (${gain > 0n ? '+' : '−'}${percent})`}
              </p>
            )
          )}
        </>
      )}
    </div>
  );
}

/** The whole fund term is three years (the matrix's limit too), so one request covers every month and switching is instant. */
const HISTORY_MONTHS = 36;
/** Years after this one that can be browsed: months paid ahead show there before their dues exist. */
const YEARS_AHEAD = 2;

/**
 * Everyone's standing for any month (the matrix is readable by every member): what each member paid
 * for that month, and below it what they still have to pay right now, month by month (owner request),
 * the same money their own home card asks for, a levy still within its date included.
 */
function EveryoneStanding({ members, intro }: { members?: MemberRow[]; intro: boolean }) {
  const { t } = useTranslation();
  const { me } = useAuth();
  const current = todayDhaka().slice(0, 7);
  // History up to this December, then the next years in a second request (one request is at most 36
  // months): months already paid ahead show there, from the advance, before their dues exist.
  const yearEnd = `${current.slice(0, 4)}-12`;
  const from = addMonths(yearEnd, -(HISTORY_MONTHS - 1));
  const last = addMonths(yearEnd, 12 * YEARS_AHEAD);
  const [period, setPeriod] = useState(current);

  const past = useQuery({ queryKey: ['matrix', from, yearEnd], queryFn: () => api<MatrixResponse>(`/matrix?from=${from}&to=${yearEnd}`) });
  const coming = useQuery({
    queryKey: ['matrix', addMonths(yearEnd, 1), last],
    queryFn: () => api<MatrixResponse>(`/matrix?from=${addMonths(yearEnd, 1)}&to=${last}`),
  });
  const matrix = {
    error: past.error ?? coming.error,
    refetch: () => Promise.all([past.refetch(), coming.refetch()]),
    data:
      past.data && coming.data
        ? {
            periods: [...past.data.periods, ...coming.data.periods],
            members: past.data.members.map((m) => ({
              ...m,
              cells: { ...m.cells, ...coming.data.members.find((c) => c.member_id === m.member_id)?.cells },
            })),
          }
        : undefined,
  };

  // Months before the fund's first due are not offered.
  const first = matrix.data?.periods.find((p) => matrix.data?.members.some((m) => m.cells[p])) ?? current;
  const byId = new Map(members?.map((m) => [m.id, m]));
  const rows = (matrix.data?.members ?? []).filter((m) => m.cells[period]);
  const paidCount = rows.filter((m) => {
    const s = m.cells[period]?.status;
    return s === 'paid' || s === 'paid_late';
  }).length;
  const groupOwed = (members ?? []).reduce((a, m) => a + payableOf(m), 0n);
  const groupLate = (members ?? []).reduce((a, m) => a + arrearsOf(m), 0n);

  const arrow = (d: string, label: string, to: string, disabled: boolean) => (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={() => setPeriod(to)}
      className="grid h-9 w-9 place-items-center rounded-md border border-border text-foreground disabled:opacity-30"
    >
      <Icon d={d} size={18} sw={2} />
    </button>
  );

  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card shadow-card" aria-labelledby="home-everyone">
      <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
        <Chip tone="bg-accent-soft text-accent" d="M16 20v-1a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v1 M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7 M20 20v-1a4 4 0 0 0-3-3.8 M16 4.2a3.5 3.5 0 0 1 0 6.6" />
        <h2 id="home-everyone" className="min-w-0 flex-1 text-base font-bold">{t('home.everyoneInMonth')}</h2>
        {matrix.data && rows.length > 0 && (
          <StatusPill
            status={paidCount === rows.length ? 'paid' : 'pending'}
            label={paidCount === rows.length ? t('home.allPaid') : t('home.paidOf', { paid: formatCount(paidCount), total: formatCount(rows.length) })}
          />
        )}
      </div>

      {/* Month switcher: from the fund's first month up to December two years ahead */}
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        {arrow('M15 5l-7 7 7 7', t('home.prevMonth'), addMonths(period, -1), !matrix.data || period <= first)}
        <p className="flex-1 text-center text-body font-bold" aria-live="polite">{fmtPeriod(period)}</p>
        {arrow('M9 5l7 7-7 7', t('home.nextMonth'), addMonths(period, 1), period >= last)}
      </div>

      {matrix.error ? (
        <div className="p-4"><LoadError error={matrix.error} onRetry={() => void matrix.refetch()} /></div>
      ) : !matrix.data ? (
        <div className="p-4"><ListSkeleton rows={4} /></div>
      ) : rows.length === 0 ? (
        <p className="px-4 py-5 text-center text-sm text-muted">{t(period > current ? 'home.duesNotYetCreated' : 'home.noDuesInMonth')}</p>
      ) : (
        <>
          <ul>
            {rows.map((m, i) => {
              const cell = m.cells[period];
              const isMe = m.member_id === me?.member_id;
              const member = byId.get(m.member_id);
              const settled = cell?.status === 'paid' || cell?.status === 'paid_late';
              const paid = BigInt(cell?.paid_paisa ?? '0') + BigInt(cell?.fine_paid_paisa ?? '0');
              const months = owingByMonth(member?.owing ?? []);
              const payable = member ? payableOf(member) : 0n;
              return (
                <li key={m.member_id} className={`border-border px-4 py-2.5 ${i ? 'border-t' : ''} ${isMe ? 'bg-accent-soft' : ''}`}>
                  <div className="flex items-center gap-3">
                    <Avatar fileId={m.member_photo_file_id} fallback={m.member_name.trim().charAt(0)} className={`h-[34px] w-[34px] text-sm font-bold ${isMe ? 'bg-accent-fill text-on-accent' : AVATAR[i % AVATAR.length]}`} />
                    <div className="min-w-0 flex-1">
                      <div className={`flex min-w-0 items-center gap-1.5 text-body ${isMe ? 'font-bold' : 'font-medium'}`}><span className="shrink-0 text-xs font-normal text-muted tabular-nums">{m.member_code}</span><span className="truncate">{m.member_name}</span><RoleBadges roles={member?.roles} /></div>
                      {/* An overdue month can be partly paid. Fully paid months already have a status pill. */}
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                        {!settled && <span className="text-xs text-muted tabular-nums">{paid > 0n ? t('home.partPaid', { amount: taka(paid) }) : t('home.paidNothing')}</span>}
                        <AheadBadge months={m.ahead_months} />
                      </div>
                    </div>
                    {/* The month's own state only: paid ahead is said once, by the chip under the name (ASSUMPTIONS 158). */}
                    <StatusPill status={cell?.pending && !settled ? 'pending' : (cell?.status ?? 'unpaid')} />
                  </div>
                  {payable > 0n && (
                    <div className="ml-[46px] mt-1.5 rounded-md bg-[color-mix(in_srgb,var(--soft)_55%,var(--card))] px-3 py-2">
                      <ul className="space-y-1">
                        {months.map((o) => {
                          const hasBreakdown = o.parts.length > 1;
                          const parts = o.parts.map((p) => {
                            const kind = t(`home.owingKind.${p.kind}`);
                            return hasBreakdown ? `${kind} ${taka(p.paisa)}` : kind;
                          }).join(' + ');
                          return (
                            <li key={o.period ?? 'none'} className="text-xs text-muted">
                              <span className="whitespace-nowrap text-ink2">
                                {o.period ? fmtPeriodShortYear(o.period) : t('home.otherFine')}:
                              </span>{' '}
                              {parts}{' '}
                              <span className="whitespace-nowrap">
                                {hasBreakdown && '= '}
                                <span className="font-semibold tabular-nums text-bad">{t('home.memberDueOwes', { amount: taka(o.total) })}</span>
                              </span>
                              {!o.late && <> · <span className="whitespace-nowrap">{t('home.owingInTime')}</span></>}
                            </li>
                          );
                        })}
                      </ul>
                      {/* A single month already shows the total. Several need a combined total. */}
                      {months.length !== 1 && (
                        <p className={`flex items-baseline justify-between gap-3 text-sm font-bold ${months.length ? 'mt-1.5 border-t border-border pt-1.5' : ''}`}>
                          <span>{t('home.stillToPay')}</span>
                          <span className={`tabular-nums ${member && arrearsOf(member) > 0n ? 'text-bad' : ''}`}>{taka(payable)}</span>
                        </p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {members && (
            <div className="flex items-center justify-between border-t border-border px-4 py-3 text-sm">
              <span className="text-muted">{t('home.groupOwed')}</span>
              <span className="text-right">
                <span className={`block font-bold ${groupLate > 0n ? 'text-bad' : ''}`}><AnimatedTaka paisa={groupOwed} intro={intro} /></span>
                {groupOwed > groupLate && <span className="block text-xs text-muted">{t('adminUi.members.openPart', { amount: taka(groupOwed - groupLate) })}</span>}
              </span>
            </div>
          )}
        </>
      )}
    </section>
  );
}
