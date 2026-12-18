import * as Dialog from '@radix-ui/react-dialog';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  CheckCircleIcon, ListChecksIcon, ReceiptIcon, SidebarSimpleIcon, ThumbsUpIcon, TrayIcon, WarningCircleIcon, XIcon,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react';
import { ProposalVoteCard } from '../../components/ProposalVoteCard';
import { RemindButton } from '../../components/RemindButton';
import { Skeleton } from '../../components/Skeleton';
import { LoadError } from '../../components/StateViews';
import { useAuth } from '../../lib/auth';
import { fmtInstant } from '../../lib/dates';
import { formatCount } from '../../lib/format';
import { arrearsOf, taka } from '../../lib/money';
import { useStoredFlag } from '../../lib/navPrefs';
import { useMediaQuery } from '../../lib/useMediaQuery';
import type { ApprovalRow, MemberRow, ObjectionRow, Page, PaymentRow, ProposalSummary } from '../../lib/types';

/**
 * The dashboard's right-hand column (owner request): everything that waits for someone arrives here as
 * a notice. An icon bar picks a kind; pressing the chosen icon again folds the panel away.
 *
 * On a phone there is no column: the icons become a bar along the bottom of the screen, and pressing one
 * lifts the notices of that kind up in a bottom sheet (owner request, like the Claude and Sodai apps).
 */

type Kind = 'vote' | 'verify' | 'execute' | 'arrears';
type View = 'all' | Kind;

const VIEWS: Array<[View, string, PhosphorIcon]> = [
  ['all', 'adminDash.panelAll', TrayIcon],
  ['vote', 'adminDash.panelVote', ThumbsUpIcon],
  ['verify', 'adminDash.panelVerify', ReceiptIcon],
  ['execute', 'adminDash.panelExecute', ListChecksIcon],
  ['arrears', 'adminDash.panelArrears', WarningCircleIcon],
];

/** How many single cards of one kind the panel shows before pointing to the page that lists them all. */
const CARDS = 5;

interface Item {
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

export interface ActionPanelProps {
  pending?: Page<PaymentRow>;
  approvals?: Page<ApprovalRow>;
  objections?: Page<ObjectionRow>;
  votes?: Page<ProposalSummary>;
  approved?: Page<ProposalSummary>;
  members?: MemberRow[];
  /** A list that could not be loaded: say so instead of "all caught up". */
  error?: unknown;
  onRetry: () => void;
}

export function ActionPanel({ pending, approvals, objections, votes, approved, members, error, onRetry }: ActionPanelProps) {
  const { t } = useTranslation();
  const { me } = useAuth();
  const [view, setView] = useState<View>('all');
  const wide = useMediaQuery('(min-width: 1024px)');
  const [sheet, setSheet] = useState(false);
  // Open where there is room beside the page. On a phone or a narrow laptop it starts folded: the icon
  // bar and its counts say what is waiting without pushing the figures down.
  const [open, setOpen] = useStoredFlag('barakah.taskPanel', () => window.innerWidth >= 1280);

  const loaded = !!(pending && approvals && objections && votes && approved && members);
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
  if (approvals?.items.length) {
    items.push({
      key: 'approvals', kind: 'verify', mine: auditor, count: approvals.items.length,
      node: <Notice title={t('adminDash.taskApprovals', { n: formatCount(approvals.items.length) })} sub={t('adminDash.taskApprovalsSub')} to="/admin/payments?tab=approvals" action={t('adminDash.openAction')} />,
    });
  }
  const payments = [...(pending?.items ?? [])].sort((a, b) => a.submitted_at.localeCompare(b.submitted_at));
  for (const p of payments.slice(0, CARDS)) {
    items.push({
      key: p.id, kind: 'verify', mine: cashier, count: 1,
      node: <Notice title={`${p.member_name} · ${taka(p.amount_paisa)}`} sub={`${p.member_code} · ${fmtInstant(p.submitted_at)}`} to="/admin/payments" action={t('adminDash.verifyAction')} />,
    });
  }
  more('more-payments', 'verify', cashier, payments.length - CARDS, '/admin/payments');
  if (objections?.items.length) {
    items.push({
      key: 'objections', kind: 'verify', mine: cashier, count: objections.items.length,
      node: <Notice title={t('adminDash.taskObjections', { n: formatCount(objections.items.length) })} sub={t('adminDash.taskObjectionsSub')} to="/admin/ledger" action={t('adminDash.openAction')} />,
    });
  }

  for (const p of approved?.items ?? []) {
    items.push({
      key: p.id, kind: 'execute', mine: cashier, count: 1,
      node: <Notice title={p.title} sub={t('adminDash.executeSub')} to={`/admin/proposals?id=${p.id}`} action={t('adminDash.executeAction')} />,
    });
  }

  for (const v of [...(votes?.items ?? [])].sort((a, b) => (a.closes_at ?? '').localeCompare(b.closes_at ?? ''))) {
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

  const owing = (members ?? []).filter((m) => arrearsOf(m) > 0n).sort((a, b) => (arrearsOf(b) > arrearsOf(a) ? 1 : -1));
  for (const m of owing.slice(0, CARDS)) {
    items.push({
      key: m.id, kind: 'arrears', mine: false, count: 1,
      node: <Notice title={`${m.code} · ${m.full_name}`} sub={t('adminDash.owesTotal', { amount: taka(arrearsOf(m)) })} tone="text-bad" to="/admin/matrix" action={t('adminDash.matrixAction')} />,
    });
  }
  more('more-arrears', 'arrears', false, owing.length - CARDS, '/admin/matrix');

  const countOf = (v: View) => items.filter((i) => v === 'all' || i.kind === v).reduce((n, i) => n + i.count, 0);
  const shown = items.filter((i) => view === 'all' || i.kind === view);
  const groups: Array<[string | null, Item[]]> =
    view === 'all'
      ? [['adminDash.inHand', shown.filter((i) => i.mine)], ['adminDash.watch', shown.filter((i) => !i.mine)]]
      : [[null, shown]];
  const title = t(VIEWS.find(([v]) => v === view)![1]);
  const toggleLabel = t(open ? 'adminDash.panelClose' : 'adminDash.panelOpen');

  const body = error ? (
    <LoadError error={error as Error} onRetry={onRetry} />
  ) : !loaded ? (
    <div className="space-y-2">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-24 w-full" />)}</div>
  ) : shown.length === 0 ? (
    <div className="flex flex-col items-center gap-1.5 rounded-lg border border-border bg-card px-4 py-8 text-center shadow-card">
      <CheckCircleIcon size={36} weight="duotone" className="text-ok" aria-hidden="true" />
      <p className="text-sm font-bold">{view === 'all' ? t('adminDash.tasksDone') : t('adminDash.panelNothing')}</p>
      {view === 'all' && <p className="text-xs text-muted">{t('adminDash.tasksDoneSub')}</p>}
    </div>
  ) : (
    groups.filter(([, list]) => list.length > 0).map(([heading, list]) => (
      <section key={heading ?? view} className="space-y-2.5">
        {heading && (
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
            {t(heading)} · {formatCount(list.reduce((n, i) => n + i.count, 0))}
          </h3>
        )}
        {list.map((i) => <div key={i.key}>{i.node}</div>)}
      </section>
    ))
  );

  /** One button per kind, with its count; the caller says which is chosen and what pressing does. */
  const viewButtons = (isActive: (v: View) => boolean, press: (v: View) => void, size: string) =>
    VIEWS.map(([v, key, IconFor]) => {
      const n = loaded ? countOf(v) : 0;
      const active = isActive(v);
      const label = t('adminDash.panelItem', { label: t(key), n: formatCount(n) });
      return (
        <button
          key={v}
          type="button"
          aria-label={label}
          aria-pressed={active}
          title={label}
          onClick={() => press(v)}
          className={`grid ${size} shrink-0 place-items-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${active ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-hover hover:text-foreground'}`}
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
    });

  // A phone: the icons along the bottom, their notices in a sheet that rises from it.
  if (!wide) {
    return (
      <>
        <nav aria-label={t('adminDash.panelLabel')} className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] shadow-lift">
          <div className="mx-auto flex max-w-lg items-center gap-1 px-2 py-1.5">
            {viewButtons((v) => sheet && view === v, (v) => { setView(v); setSheet(true); }, 'h-12 min-w-0 flex-1')}
          </div>
        </nav>
        <Dialog.Root open={sheet} onOpenChange={setSheet}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
            <Dialog.Content
              aria-describedby={undefined}
              data-testid="action-panel"
              className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-xl border border-border bg-background shadow-lift"
            >
              <div className="mx-auto mt-2 h-1 w-10 rounded-sm bg-border" aria-hidden="true" />
              <div className="flex items-center justify-between gap-2 px-4 pb-1 pt-2">
                <Dialog.Title className="text-lead font-bold">{title}</Dialog.Title>
                <Dialog.Close aria-label={t('adminDash.panelClose')} title={t('adminDash.panelClose')} className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring">
                  <XIcon size={18} aria-hidden="true" />
                </Dialog.Close>
              </div>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-2">{body}</div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
  }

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
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4">{body}</div>
        </div>
      )}

      {/* The icon bar: down the right edge. */}
      <div className={`flex w-14 flex-col items-center gap-1.5 bg-card py-4 ${open ? 'border-l border-border' : ''}`}>
        {viewButtons(
          (v) => open && view === v,
          (v) => {
            if (open && view === v) setOpen(false);
            else {
              setView(v);
              setOpen(true);
            }
          },
          'h-11 w-11',
        )}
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
