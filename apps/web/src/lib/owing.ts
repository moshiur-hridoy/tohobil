import type { OwingItem } from './types';

/** One month's open money: what it is made of, and whether any of it is past its date. */
export interface OwingMonth {
  /** Null for a fine that belongs to no month (a meeting fine). */
  period: string | null;
  total: bigint;
  late: boolean;
  parts: Array<{ kind: OwingItem['kind']; paisa: bigint }>;
}

const ORDER: ReadonlyArray<OwingItem['kind']> = ['monthly', 'levy', 'special', 'entry', 'fine'];

/** `GET /members` sends one line per month and kind; this puts each month's lines together, oldest first. */
export function owingByMonth(items: readonly OwingItem[]): OwingMonth[] {
  const months = new Map<string | null, OwingMonth>();
  for (const i of items) {
    const m = months.get(i.period) ?? { period: i.period, total: 0n, late: false, parts: [] };
    const paisa = BigInt(i.paisa);
    m.total += paisa;
    m.late ||= i.late;
    m.parts.push({ kind: i.kind, paisa });
    months.set(i.period, m);
  }
  for (const m of months.values()) m.parts.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  return [...months.values()].sort((a, b) => (a.period ?? '9999').localeCompare(b.period ?? '9999'));
}
