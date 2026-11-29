import { useTranslation } from 'react-i18next';

const TONE: Record<string, string> = {
  paid: 'bg-ok-bg text-ok',
  paid_late: 'bg-warn-bg text-warn',
  advance: 'bg-gold text-on-gold', // paid ahead is gold, as on the home balance card
  confirmed: 'bg-ok-bg text-ok',
  partial: 'bg-warn-bg text-warn',
  pending: 'bg-warn-bg text-warn',
  unpaid: 'bg-soft text-muted',
  overdue: 'bg-bad-bg text-bad',
  rejected: 'bg-bad-bg text-bad',
  reversed: 'bg-bad-bg text-bad',
  approved: 'bg-accent-soft text-accent',
  executed: 'bg-soft text-ink2',
};

/** Colour plus a word and a glyph: status must never rely on colour alone. */
export function StatusPill({ status, label, tone }: { status: string; label?: string; tone?: string }) {
  const { t } = useTranslation();
  const glyph = status === 'advance' ? '★' : status.startsWith('paid') || status === 'confirmed' || status === 'executed' ? '✓' : status === 'overdue' || status === 'rejected' || status === 'reversed' ? '!' : '•';
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-sm px-2.5 py-1 text-xs font-semibold ${tone ?? TONE[status] ?? 'bg-soft text-muted'}`}>
      <span aria-hidden="true">{glyph}</span>
      {label ?? t(`status.${status}`, { defaultValue: t(`payment.status.${status}`, { defaultValue: status }) })}
    </span>
  );
}
