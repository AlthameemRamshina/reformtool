/**
 * The app's clock. Everything that needs "now" or "today" asks here, never `Date.now()`.
 *
 * That makes time travel possible: the Dev panel can move the clock to another date to
 * show what a month end, a lapsed retainer or a missed check-out looks like. With a real
 * backend the server's clock takes this module's place.
 */
import { dateOfTs, timeOfTs, tsOf, type HHMM, type ISODate, type TS } from '@/lib/dates';
import { isRemote } from './remote/config';

const KEY = 'ws.clock.offset';
let offset = 0;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

// A moved clock is a demo tool. With a database behind the app the time is the real time,
// whatever an earlier demo on this address left saved.
const saved = isRemote() ? null : storage()?.getItem(KEY);
if (saved) offset = Number(saved) || 0;

export function nowMs(): number {
  return Date.now() + offset;
}
export function now(): TS {
  return new Date(nowMs()).toISOString();
}
export function todayIn(tz: string): ISODate {
  return dateOfTs(nowMs(), tz);
}
export function clockOffset(): number {
  return offset;
}
export function isTravelling(): boolean {
  return offset !== 0;
}

function setOffset(ms: number): void {
  offset = ms;
  const s = storage();
  if (s) {
    if (ms) s.setItem(KEY, String(ms));
    else s.removeItem(KEY);
  }
  for (const fn of listeners) fn();
}

/** Make "now" fall on another date, at a given time or the current time of day. Null returns to the real clock. */
export function travelTo(date: ISODate | null, tz: string, time?: HHMM): void {
  if (isRemote()) return;
  if (date == null) return setOffset(0);
  const t = time ?? timeOfTs(Date.now(), tz);
  setOffset(Date.parse(tsOf(date, t, tz)) - Date.now());
}

/** For tests: pin the clock to an exact moment. */
export function setNowForTests(ts: TS | null): void {
  setOffset(ts == null ? 0 : Date.parse(ts) - Date.now());
}

export function subscribeClock(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
