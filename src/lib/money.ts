/** Money: three currencies, never a float left unrounded. Amounts are major units with at most two decimals. */

export type Currency = 'INR' | 'GBP' | 'AED';

export const CURRENCIES: Record<Currency, { code: Currency; symbol: string; name: string; locale: string }> = {
  INR: { code: 'INR', symbol: '₹', name: 'Indian rupee', locale: 'en-IN' },
  GBP: { code: 'GBP', symbol: '£', name: 'Pound sterling', locale: 'en-GB' },
  AED: { code: 'AED', symbol: 'AED ', name: 'UAE dirham', locale: 'en-AE' },
};

export function round2(n: number): number {
  // Half a paisa rounds away from zero. 10.075 times 100 is 1007.4999999999999 in a double,
  // which would round down (9% of ₹104.50 came out as 9.40, not 9.41). Fifteen significant
  // digits is the precision a double really has, so reading the scaled value back at that
  // precision sheds the binary noise before the rounding decides.
  const scaled = Number((Math.abs(n) * 100).toPrecision(15));
  const r = Math.round(scaled) / 100;
  return n < 0 && r !== 0 ? -r : r;
}

export function sum(values: Iterable<number>): number {
  let t = 0;
  for (const v of values) t += v;
  return round2(t);
}

function group(n: number, currency: Currency, decimals: number): string {
  return new Intl.NumberFormat(CURRENCIES[currency].locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n);
}

/** "₹1,23,456" · "£1,200" · "AED 4,500". Paise and pence show only when they are not zero. */
export function fmtMoney(amount: number, currency: Currency = 'INR'): string {
  const a = round2(amount);
  const decimals = Number.isInteger(a) ? 0 : 2;
  const sign = a < 0 ? '−' : '';
  return `${sign}${CURRENCIES[currency].symbol}${group(Math.abs(a), currency, decimals)}`;
}

/** For tiles only: "₹18.4L", "₹25K", "₹1.2Cr"; "£12.5K". Never in a list or an export. */
export function fmtCompact(amount: number, currency: Currency = 'INR'): string {
  const a = Math.abs(amount);
  const sign = amount < 0 ? '−' : '';
  const sym = CURRENCIES[currency].symbol;
  const trim = (n: number) => (n >= 100 ? n.toFixed(0) : n.toFixed(1).replace(/\.0$/, ''));
  // Largest unit first. A figure that rounds up to the next unit is said in that unit:
  // 99,960 is "₹1L", never "₹100K".
  const units: Array<[number, string]> = currency === 'INR' ? [[1e7, 'Cr'], [1e5, 'L'], [1e3, 'K']] : [[1e6, 'M'], [1e3, 'K']];
  for (let i = 0; i < units.length; i++) {
    const [size, suffix] = units[i];
    if (a < size) continue;
    const text = trim(a / size);
    const up = i > 0 ? units[i - 1] : null;
    if (up && Number(text) * size >= up[0]) return `${sign}${sym}${trim(a / up[0])}${up[1]}`;
    return `${sign}${sym}${text}${suffix}`;
  }
  return `${sign}${sym}${Math.round(a)}`;
}

/** Plain digits for exports: "123456.00". */
export function fmtPlain(amount: number): string {
  return round2(amount).toFixed(2);
}

export function fmtNum(n: number): string {
  return new Intl.NumberFormat('en-IN').format(n);
}

export function fmtPct(ratio: number | null | undefined, digits = 0): string {
  if (ratio == null || !Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(digits)}%`;
}

/** Converts to the base currency with the workspace's own rates. `rates[c]` is what one unit of `c` is worth in base. */
export function toBase(amount: number, currency: Currency, base: Currency, rates: Partial<Record<Currency, number>>): number {
  if (currency === base) return round2(amount);
  const rate = rates[currency];
  if (!rate || rate <= 0) return 0;
  return round2(amount * rate);
}

export interface MoneyByCurrency {
  currency: Currency;
  amount: number;
}

/** Totals kept apart by currency, in a fixed order, zeros dropped. */
export function byCurrency(rows: Iterable<{ amount: number; currency: Currency }>): MoneyByCurrency[] {
  const m = new Map<Currency, number>();
  for (const r of rows) m.set(r.currency, round2((m.get(r.currency) ?? 0) + r.amount));
  return (['INR', 'GBP', 'AED'] as Currency[]).filter((c) => (m.get(c) ?? 0) !== 0).map((c) => ({ currency: c, amount: m.get(c)! }));
}
