import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircleIcon, ListChecksIcon, ReceiptIcon, ThumbsUpIcon, TrayIcon, WarningCircleIcon, type Icon as PhosphorIcon } from '@phosphor-icons/react';
import { ProposalVoteCard } from '../../components/ProposalVoteCard';
import { RemindButton } from '../../components/RemindButton';
import { Skeleton } from '../../components/Skeleton';
import { LoadError } from '../../components/StateViews';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtInstant } from '../../lib/dates';
import { formatCount } from '../../lib/format';
import { arrearsOf, taka } from '../../lib/money';
import type { ApprovalRow, MemberRow, ObjectionRow, Page, PaymentRow, ProposalSummary } from '../../lib/types';

/**
 * Everything that waits for someone, as notices (owner request). The desktop dashboard shows it in the
 * task panel on the right (ActionPanel.tsx); a phone shows it on the Inbox page (InboxPage.tsx) and
 * puts the count on the Inbox tab of the bottom bar. All of them read the same lists from here.
 */

export type Kind = 'vote' | 'verify' | 'execute' | 'arrears';
export type View = 'all' | Kind;

export const VIEWS: Array<[View, string, PhosphorIcon]> = [
  ['all', 'adminDash.panelAll', TrayIcon],
  ['vote', 'adminDash.panelVote', ThumbsUpIcon],
  ['verify', 'adminDash.panelVerify', ReceiptIcon],
  ['execute', 'adminDash.panelExecute', ListChecksIcon],
  ['arrears', 'adminDash.panelArrears', WarningCircleIcon],
];

/** How many single cards of one kind are shown before pointing to the page that lists them all. */
const CARDS = 5;
const ALL = 200;

export interface Item {
  key: string;
  kind: Kind;
  /** The signed-in person has to act; otherwise it is only something to watch. */
  mine: boolean;
  /** How many things this card stands for (a summary card stands for several). */
  count: number;
  node: ReactNode;
}

function Notice({ title, sub, to, action, tone = '' }: { title: ReactNode; sub: ReactNode; to: string; action: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3.5 shadow-card">
      <p className="text-sm font-bold leading-snug [overflow-wrap:anywhere]">{title}</p>
      <p className={`mt-0.5 text-xs ${tone || 'text-muted'}`}>{sub}</p>
      <Link to={to} className="btn btn-secondary btn-sm mt-2.5">{action}</Link>
    </div>
  );
}

export interface Inbox {
  items: Item[];
  /** All six lists are in; until then the counts are zero and a skeleton shows. */
  loaded: boolean;
  /** A list that could not be loaded: say so instead of "all caught up". */
  error: unknown;
  retry: () => void;
  countOf: (view: View) => number;
}

/**
 * The lists behind the notices. The same queries (and keys) as the dashboard's own, so opening the
 * dashboard and the inbox together costs one request each. `enabled` lets a wide screen skip them
 * where nothing would show them.
 */
export function useInbox(enabled = true): Inbox {
  const { t } = useTranslation();
  const { me } = useAuth();
  const members = useQuery({ enabled, queryKey: ['members'], queryFn: () => api<{ items: MemberRow[] }>('/members') });
  const pending = useQuery({ enabled, queryKey: ['payments', 'pending'], queryFn: () => api<Page<PaymentRow>>(`/payments?status=pending&limit=${ALL}`) });
  const approvals = useQuery({ enabled, queryKey: ['approvals', 'pending'], queryFn: () => api<Page<ApprovalRow>>(`/approvals?status=pending&limit=${ALL}`) });
  const objections = useQuery({ enabled, queryKey: ['objections', 'open'], queryFn: () => api<Page<ObjectionRow>>(`/objections?status=open&limit=${ALL}`) });
  const votes = useQuery({ enabled, queryKey: ['proposals', 'dashboard', 'open'], queryFn: () => api<Page<ProposalSummary>>(`/proposals?status=open&limit=${ALL}`) });
  const approved = useQuery({ enabled, queryKey: ['proposals', 'dashboard', 'approved'], queryFn: () => api<Page<ProposalSummary>>(`/proposals?status=approved&limit=${ALL}`) });
  const queries = [pending, approvals, objections, votes, approved, members];
  const failed = queries.find((q) => q.error);

  const cashier = me?.roles.includes('cashier') ?? false;
  const auditor = me?.roles.includes('auditor') ?? false;
  const items: Item[] = [];
  const more = (key: string, kind: Kind, mine: boolean, hidden: number, to: string) => {
    if (hidden <= 0) return;
    items.push({
      key, kind, mine, count: hidden,
      node: <Link to={to} className="flex min-h-9 items-center text-meta font-semibold text-accent hover:underline">{t('adminDash.moreItems', { n: formatCount(hidden) })}</Link>,
    });
  };

  // Waiting for a second person: the auditor's move, something the cashier can only watch.
  if (approvals.data?.items.length) {
    items.push({
      key: 'approvals', kind: 'verify', mine: auditor, count: approvals.data.items.length,
      node: <Notice title={t('adminDash.taskApprovals', { n: formatCount(approvals.data.items.length) })} sub={t('adminDash.taskApprovalsSub')} to="/admin/payments?tab=approvals" action={t('adminDash.openAction')} />,
    });
  }
  const payments = [...(pending.data?.items ?? [])].sort((a, b) => a.submitted_at.localeCompare(b.submitted_at));
  for (const p of payments.slice(0, CARDS)) {
    items.push({
      key: p.id, kind: 'verify', mine: cashier, count: 1,
      node: <Notice title={`${p.member_name} · ${taka(p.amount_paisa)}`} sub={`${p.member_code} · ${fmtInstant(p.submitted_at)}`} to="/admin/payments" action={t('adminDash.verifyAction')} />,
    });
  }
  more('more-payments', 'verify', cashier, payments.length - CARDS, '/admin/payments');
  if (objections.data?.items.length) {
    items.push({
      key: 'objections', kind: 'verify', mine: cashier, count: objections.data.items.length,
      node: <Notice title={t('adminDash.taskObjections', { n: formatCount(objections.data.items.length) })} sub={t('adminDash.taskObjectionsSub')} to="/admin/ledger" action={t('adminDash.openAction')} />,
    });
  }

  for (const p of approved.data?.items ?? []) {
    items.push({
      key: p.id, kind: 'execute', mine: cashier, count: 1,
      node: <Notice title={p.title} sub={t('adminDash.executeSub')} to={`/admin/proposals?id=${p.id}`} action={t('adminDash.executeAction')} />,
    });
  }

  for (const v of [...(votes.data?.items ?? [])].sort((a, b) => (a.closes_at ?? '').localeCompare(b.closes_at ?? ''))) {
    const waiting = v.voted_count === undefined ? 0 : v.eligible_count - v.voted_count;
    items.push({
      key: v.id, kind: 'vote', mine: !!v.can_vote && !v.my_choice, count: 1,
      node: (
        <div className="space-y-2">
          <ProposalVoteCard proposal={v} />
          {cashier && waiting > 0 && <RemindButton id={v.id} count={waiting} />}
        </div>
      ),
    });
  }

  const owing = (members.data?.items ?? []).filter((m) => arrearsOf(m) > 0n).sort((a, b) => (arrearsOf(b) > arrearsOf(a) ? 1 : -1));
  for (const m of owing.slice(0, CARDS)) {
    items.push({
      key: m.id, kind: 'arrears', mine: false, count: 1,
      node: <Notice title={`${m.code} · ${m.full_name}`} sub={t('adminDash.owesTotal', { amount: taka(arrearsOf(m)) })} tone="text-bad" to="/admin/matrix" action={t('adminDash.matrixAction')} />,
    });
  }
  more('more-arrears', 'arrears', false, owing.length - CARDS, '/admin/matrix');

  return {
    items,
    loaded: queries.every((q) => q.data !== undefined),
    error: failed?.error ?? null,
    retry: () => queries.forEach((q) => { if (q.error) void q.refetch(); }),
    countOf: (view) => items.filter((i) => view === 'all' || i.kind === view).reduce((n, i) => n + i.count, 0),
  };
}

/** The notices of one view: grouped "in hand" and "to watch" under All, a plain list under one kind. */
export function InboxBody({ inbox, view }: { inbox: Inbox; view: View }) {
  const { t } = useTranslation();
  const shown = inbox.items.filter((i) => view === 'all' || i.kind === view);
  const groups: Array<[string | null, Item[]]> =
    view === 'all'
      ? [['adminDash.inHand', shown.filter((i) => i.mine)], ['adminDash.watch', shown.filter((i) => !i.mine)]]
      : [[null, shown]];

  if (inbox.error) return <LoadError error={inbox.error as Error} onRetry={inbox.retry} />;
  if (!inbox.loaded) return <div className="space-y-2">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-24 w-full" />)}</div>;
  if (shown.length === 0) {
    return (
      <div className="flex flex-col items-center gap-1.5 rounded-lg border border-border bg-card px-4 py-8 text-center shadow-card">
        <CheckCircleIcon size={36} weight="duotone" className="text-ok" aria-hidden="true" />
        <p className="text-sm font-bold">{view === 'all' ? t('adminDash.tasksDone') : t('adminDash.panelNothing')}</p>
        {view === 'all' && <p className="text-xs text-muted">{t('adminDash.tasksDoneSub')}</p>}
      </div>
    );
  }
  return (
    <>
      {groups.filter(([, list]) => list.length > 0).map(([heading, list]) => (
        <section key={heading ?? view} className="space-y-2.5">
          {heading && (
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
              {t(heading)} · {formatCount(list.reduce((n, i) => n + i.count, 0))}
            </h3>
          )}
          {list.map((i) => <div key={i.key}>{i.node}</div>)}
        </section>
      ))}
    </>
  );
}

/** The state of the chosen view, kept by the caller. */
export const useView = (): [View, (v: View) => void] => useState<View>('all');
