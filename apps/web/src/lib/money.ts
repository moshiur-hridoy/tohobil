import { tryParseBDT } from '@barakah/shared';
import { formatTaka, getDigits, localDigits } from './format';

/** A paisa string from the API as "৳৫,০০০". */
/** Red for any amount below zero, so a negative balance is never missed. */
export const negClass = (paisa: string | bigint | null): string => (paisa !== null && BigInt(paisa) < 0n ? 'text-bad' : '');

export const taka = (paisa: string | bigint): string => formatTaka(typeof paisa === 'bigint' ? paisa : BigInt(paisa));

/** The same with the paisa shown when there are any ("৳১৪,৭২৭.৫৪"), for a figure that must add up. */
export const takaExact = (paisa: string | bigint): string => formatTaka(BigInt(paisa), getDigits(), true);

/** Sum of paisa strings. */
export const sumPaisa = (values: Array<string | null | undefined>): bigint =>
  values.reduce<bigint>((a, v) => a + (v ? BigInt(v) : 0n), 0n);

/**
 * What the member typed ("5,000", "৫০০০", "5000.50") as a paisa string for the API, or null when it
 * is not a positive amount. Never goes through floating point.
 */
export function parseAmountInput(text: string): string | null {
  const paisa = tryParseBDT(text.trim());
  return paisa !== null && paisa > 0n ? paisa.toString() : null;
}

/** "17500.50": plain decimal taka for CSV and input fields, built from bigint paisa (no floats). */
export function paisaToDecimal(paisa: string | bigint): string {
  const p = typeof paisa === 'bigint' ? paisa : BigInt(paisa);
  const abs = p < 0n ? -p : p;
  return `${p < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** What a member is behind on now: dues past their due date plus unpaid fines (বকেয়া). Dues generated
 *  ahead of time that are not due yet are not arrears. */
export const arrearsOf = (m: { overdue_paisa: string; outstanding_fines_paisa: string }): bigint =>
  BigInt(m.overdue_paisa) + BigInt(m.outstanding_fines_paisa);

/**
 * What a member has to pay now, the figure on their own home card: arrears plus what is open but
 * still within its date. `open_paisa` is missing from answers saved before it existed.
 */
export const payableOf = (m: { overdue_paisa: string; outstanding_fines_paisa: string; open_paisa?: string }): bigint =>
  arrearsOf(m) + BigInt(m.open_paisa ?? '0');

/** Profit as a share of the money put in, one decimal, from bigint paisa ("১.৯%"). Unsigned: the caller shows + or -. */
export function profitPercent(profit: bigint, invested: bigint): string | null {
  if (invested <= 0n) return null;
  const abs = profit < 0n ? -profit : profit;
  const tenths = (abs * 1000n + invested / 2n) / invested;
  return localDigits(`${tenths / 10n}.${tenths % 10n}%`);
}
