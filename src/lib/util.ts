import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export type ID = string;

/** A new id with a readable prefix: `ld_k3f9x2ab`. */
export function newId(prefix: string): ID {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += (b % 36).toString(36);
  return `${prefix}_${s}`;
}

/** An unguessable token for a public link. */
export function newToken(): string {
  const bytes = new Uint8Array(18);
  globalThis.crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += (b % 36).toString(36);
  return s;
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // the accents NFKD split off: "café" is "cafe", not "cafe-"
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function initials(name: string): string {
  return name
    .replace(/&/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

export function groupBy<T, K extends string | number>(items: Iterable<T>, key: (t: T) => K): Map<K, T[]> {
  const m = new Map<K, T[]>();
  for (const it of items) {
    const k = key(it);
    const list = m.get(k);
    if (list) list.push(it);
    else m.set(k, [it]);
  }
  return m;
}

export function countBy<T, K extends string | number>(items: Iterable<T>, key: (t: T) => K): Map<K, number> {
  const m = new Map<K, number>();
  for (const it of items) {
    const k = key(it);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

export function sumBy<T>(items: Iterable<T>, value: (t: T) => number): number {
  let t = 0;
  for (const it of items) t += value(it);
  return t;
}

export function uniq<T>(items: Iterable<T>): T[] {
  return [...new Set(items)];
}

export function indexBy<T, K extends string | number>(items: Iterable<T>, key: (t: T) => K): Map<K, T> {
  const m = new Map<K, T>();
  for (const it of items) m.set(key(it), it);
  return m;
}

/** Stable sort by several keys. Each key returns a string or number; `desc` flips it. */
export function sortBy<T>(items: readonly T[], ...keys: Array<((t: T) => string | number | null | undefined) | { by: (t: T) => string | number | null | undefined; desc?: boolean }>): T[] {
  const ks = keys.map((k) => (typeof k === 'function' ? { by: k, desc: false } : { by: k.by, desc: !!k.desc }));
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => {
      for (const k of ks) {
        const x = k.by(a.item);
        const y = k.by(b.item);
        if (x == null && y == null) continue;
        if (x == null) return 1; // blanks last, both ways
        if (y == null) return -1;
        if (x < y) return k.desc ? 1 : -1;
        if (x > y) return k.desc ? -1 : 1;
      }
      return a.i - b.i;
    })
    .map((x) => x.item);
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Digits of a phone number with its country code, for matching: "+91 98470 12345" and "9847012345" are one number. */
export function normalizePhone(raw: string, defaultCountryCode = '91'): string {
  let d = (raw ?? '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) return d.slice(1).replace(/\D/g, '');
  d = d.replace(/\D/g, '');
  if (d.startsWith('00')) return d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) return defaultCountryCode + d;
  return d;
}

export function fmtPhone(normalized: string): string {
  if (!normalized) return '';
  if (normalized.length === 12 && normalized.startsWith('91')) return `+91 ${normalized.slice(2, 7)} ${normalized.slice(7)}`;
  if (normalized.startsWith('971')) return `+971 ${normalized.slice(3, 5)} ${normalized.slice(5, 8)} ${normalized.slice(8)}`;
  if (normalized.startsWith('44')) return `+44 ${normalized.slice(2, 6)} ${normalized.slice(6)}`;
  return `+${normalized}`;
}

/** A phone number as a person typed it, or laid out if it was stored as bare digits. */
export function showPhone(raw: string | null | undefined): string {
  const s = (raw ?? '').trim();
  return /^\d{8,15}$/.test(s) ? fmtPhone(s) : s;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Case- and accent-blind "does this text contain the query". */
export function matches(text: string | null | undefined, q: string): boolean {
  if (!q) return true;
  if (!text) return false;
  const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  return fold(text).includes(fold(q));
}

// ---------- export

export function toCSV(rows: Array<Record<string, string | number | null | undefined>>, columns?: string[]): string {
  if (rows.length === 0 && !columns) return '';
  const cols = columns ?? Object.keys(rows[0]);
  const esc = (v: unknown) => {
    let s = v == null ? '' : String(v);
    // Text that starts like a formula is opened as one by Excel. A leading apostrophe keeps it as text; numbers are left alone.
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.map(esc).join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n');
}

/** Downloads a CSV that Excel opens with its accents and rupee signs intact. */
export function downloadCSV(filename: string, csv: string): void {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Whether a typed link may be kept and later put in an `href`: a full http or https address and nothing
 * else. A link is typed by one person and clicked by another (a client on an approval page, HR reading an
 * application), so `javascript:` and `data:` addresses are refused where they are saved, not where they are drawn.
 */
export function isWebLink(raw: string | null | undefined): boolean {
  const s = (raw ?? '').trim();
  if (!/^https?:\/\//i.test(s)) return false;
  try {
    const u = new URL(s);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname;
  } catch {
    return false;
  }
}
