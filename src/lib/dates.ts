/**
 * Calendar dates and months.
 *
 * A business date is a calendar date in the tenant's timezone, written `YYYY-MM-DD`.
 * A month is `YYYY-MM`. A timestamp is ISO UTC. Dates are built from their parts and
 * compared as strings; nothing here parses a date string in the device's own timezone,
 * so a laptop set to Dubai sees the same days as one set to Kozhikode.
 */

export type ISODate = string; // YYYY-MM-DD
export type MonthKey = string; // YYYY-MM
export type TS = string; // ISO UTC timestamp
export type HHMM = string; // 24h "09:30"

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const WEEKDAYS_SHORT = WEEKDAYS.map((d) => d.slice(0, 3));

// ---------- calendar dates

export function isISODate(s: unknown): s is ISODate {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return fromUTC(toUTC(s)) === s;
}

export function parts(d: ISODate): { y: number; m: number; d: number } {
  return { y: Number(d.slice(0, 4)), m: Number(d.slice(5, 7)), d: Number(d.slice(8, 10)) };
}

export function makeDate(y: number, m: number, d: number): ISODate {
  return fromUTC(Date.UTC(y, m - 1, d));
}

/** Milliseconds of the date's midnight on a UTC clock. Used only for arithmetic. */
export function toUTC(d: ISODate): number {
  const p = parts(d);
  return Date.UTC(p.y, p.m - 1, p.d);
}

export function fromUTC(ms: number): ISODate {
  const x = new Date(ms);
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
}

export function addDays(d: ISODate, n: number): ISODate {
  return fromUTC(toUTC(d) + n * DAY);
}

/** Whole days from `b` to `a` (positive when `a` is later). */
export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((toUTC(a) - toUTC(b)) / DAY);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(d: ISODate): number {
  return new Date(toUTC(d)).getUTCDay();
}

export function minDate(a: ISODate, b: ISODate): ISODate {
  return a <= b ? a : b;
}
export function maxDate(a: ISODate, b: ISODate): ISODate {
  return a >= b ? a : b;
}

export function inRange(d: ISODate, from: ISODate, to: ISODate): boolean {
  return d >= from && d <= to;
}

export function eachDay(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Monday of the week that holds `d`. Weeks start on Monday. */
export function startOfWeek(d: ISODate): ISODate {
  const wd = weekday(d);
  return addDays(d, wd === 0 ? -6 : 1 - wd);
}
export function endOfWeek(d: ISODate): ISODate {
  return addDays(startOfWeek(d), 6);
}

// ---------- months

export function monthKey(d: ISODate): MonthKey {
  return d.slice(0, 7);
}
export function isMonthKey(s: unknown): s is MonthKey {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}
export function monthStart(m: MonthKey): ISODate {
  return `${m}-01`;
}
export function daysInMonth(m: MonthKey): number {
  const y = Number(m.slice(0, 4));
  const mo = Number(m.slice(5, 7));
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}
export function monthEnd(m: MonthKey): ISODate {
  return `${m}-${pad(daysInMonth(m))}`;
}
export function addMonths(m: MonthKey, n: number): MonthKey {
  const y = Number(m.slice(0, 4));
  const mo = Number(m.slice(5, 7)) - 1 + n;
  const yy = y + Math.floor(mo / 12);
  const mm = ((mo % 12) + 12) % 12;
  return `${yy}-${pad(mm + 1)}`;
}
/** Whole months from `b` to `a`. */
export function diffMonths(a: MonthKey, b: MonthKey): number {
  return (Number(a.slice(0, 4)) - Number(b.slice(0, 4))) * 12 + (Number(a.slice(5, 7)) - Number(b.slice(5, 7)));
}
export function eachMonth(from: MonthKey, to: MonthKey): MonthKey[] {
  const out: MonthKey[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}
/** A day of the month, clamped to the month's length (the 31st of February is the 28th). */
export function dayInMonth(m: MonthKey, day: number): ISODate {
  return `${m}-${pad(Math.max(1, Math.min(daysInMonth(m), day)))}`;
}
/** The same day of the month `n` months on, clamped. Used for renewals and "same days last month". */
export function addMonthsToDate(d: ISODate, n: number): ISODate {
  return dayInMonth(addMonths(monthKey(d), n), parts(d).d);
}

/** The year a leave year or financial year starts in, for a date. `startMonth` is 1–12. */
export function yearStartFor(d: ISODate, startMonth: number): ISODate {
  const p = parts(d);
  const y = p.m >= startMonth ? p.y : p.y - 1;
  return `${y}-${pad(startMonth)}-01`;
}
export function yearEndFor(d: ISODate, startMonth: number): ISODate {
  const start = yearStartFor(d, startMonth);
  return addDays(addMonthsToDate(start, 12), -1);
}
/** "FY 2026-27" for a year that starts in April; "2026" for one that starts in January. */
export function yearLabel(d: ISODate, startMonth: number): string {
  const y = parts(yearStartFor(d, startMonth)).y;
  return startMonth === 1 ? String(y) : `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
}

// ---------- timestamps in a timezone

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function partsFmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

function wall(ms: number, tz: string): { y: number; m: number; d: number; h: number; mi: number; s: number } {
  const out: Record<string, number> = {};
  for (const p of partsFmt(tz).formatToParts(new Date(ms))) if (p.type !== 'literal') out[p.type] = Number(p.value);
  return { y: out.year, m: out.month, d: out.day, h: out.hour % 24, mi: out.minute, s: out.second };
}

/** The calendar date a timestamp falls on, in a timezone. */
export function dateOfTs(ts: TS | number, tz: string): ISODate {
  const w = wall(typeof ts === 'number' ? ts : Date.parse(ts), tz);
  return `${w.y}-${pad(w.m)}-${pad(w.d)}`;
}
/** "HH:MM" of a timestamp in a timezone. */
export function timeOfTs(ts: TS | number, tz: string): HHMM {
  const w = wall(typeof ts === 'number' ? ts : Date.parse(ts), tz);
  return `${pad(w.h)}:${pad(w.mi)}`;
}
export function monthOfTs(ts: TS | number, tz: string): MonthKey {
  return dateOfTs(ts, tz).slice(0, 7);
}

/** The timestamp of a wall-clock date and time in a timezone. */
export function tsOf(date: ISODate, time: HHMM, tz: string): TS {
  const p = parts(date);
  const [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(p.y, p.m - 1, p.d, h, mi);
  // What the guess reads as in the zone tells us the zone's offset at that moment.
  const w = wall(guess, tz);
  const offset = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi) - guess;
  let ms = guess - offset;
  // One more pass covers a daylight-saving boundary between the two instants.
  const w2 = wall(ms, tz);
  const offset2 = Date.UTC(w2.y, w2.m - 1, w2.d, w2.h, w2.mi) - ms;
  if (offset2 !== offset) ms = guess - offset2;
  return new Date(ms).toISOString();
}
/** First instant of a date in a timezone. */
export function startOfDayTs(date: ISODate, tz: string): TS {
  return tsOf(date, '00:00', tz);
}
/** First instant of the following date: an exclusive upper bound for "on or before `date`". */
export function endOfDayTs(date: ISODate, tz: string): TS {
  return tsOf(addDays(date, 1), '00:00', tz);
}

export function minutesOf(t: HHMM): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
export function hhmm(mins: number): HHMM {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

// ---------- ranges and presets

export interface DateRange {
  from: ISODate;
  to: ISODate;
}

export type RangePreset = 'today' | 'yesterday' | 'tomorrow' | 'this_week' | 'last_week' | 'this_month' | 'last_month' | 'next_month' | 'last_30' | 'last_3_months' | 'last_6_months' | 'this_year';

export function presetRange(preset: RangePreset, today: ISODate): DateRange {
  const m = monthKey(today);
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'tomorrow':
      return { from: addDays(today, 1), to: addDays(today, 1) };
    case 'this_week':
      return { from: startOfWeek(today), to: endOfWeek(today) };
    case 'last_week':
      return { from: addDays(startOfWeek(today), -7), to: addDays(startOfWeek(today), -1) };
    case 'this_month':
      return { from: monthStart(m), to: monthEnd(m) };
    case 'last_month':
      return { from: monthStart(addMonths(m, -1)), to: monthEnd(addMonths(m, -1)) };
    case 'next_month':
      return { from: monthStart(addMonths(m, 1)), to: monthEnd(addMonths(m, 1)) };
    case 'last_30':
      return { from: addDays(today, -29), to: today };
    // The three (or six) months that end today: 7 December reaches back to 8 September.
    case 'last_3_months':
      return { from: addDays(addMonthsToDate(today, -3), 1), to: today };
    case 'last_6_months':
      return { from: addDays(addMonthsToDate(today, -6), 1), to: today };
    case 'this_year':
      return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
  }
}

/**
 * The range to compare a range against: the same days one month earlier.
 * A range still in progress (it ends after today) is cut at today first, so
 * 1–18 November is compared with 1–18 October and never with all of October.
 */
export function compareRange(range: DateRange, today: ISODate): { current: DateRange; previous: DateRange } {
  const current = { from: range.from, to: range.to > today && range.from <= today ? today : range.to };
  const wholeMonth = current.from === monthStart(monthKey(current.from)) && current.to === monthEnd(monthKey(current.from));
  if (wholeMonth) {
    const pm = addMonths(monthKey(current.from), -1);
    return { current, previous: { from: monthStart(pm), to: monthEnd(pm) } };
  }
  const sameMonth = monthKey(current.from) === monthKey(current.to);
  if (sameMonth) {
    return { current, previous: { from: addMonthsToDate(current.from, -1), to: addMonthsToDate(current.to, -1) } };
  }
  const len = diffDays(current.to, current.from) + 1;
  return { current, previous: { from: addDays(current.from, -len), to: addDays(current.from, -1) } };
}

// ---------- display

export function fmtDate(d: ISODate): string {
  const p = parts(d);
  return `${p.d} ${MONTHS_SHORT[p.m - 1]} ${p.y}`;
}
/** "19 Nov" */
export function fmtDayMonth(d: ISODate): string {
  const p = parts(d);
  return `${p.d} ${MONTHS_SHORT[p.m - 1]}`;
}
/** "Thu 19" */
export function fmtWeekdayDay(d: ISODate): string {
  return `${WEEKDAYS_SHORT[weekday(d)]} ${parts(d).d}`;
}
/** "Thu 19 Nov" */
export function fmtWeekdayDate(d: ISODate): string {
  return `${WEEKDAYS_SHORT[weekday(d)]} ${fmtDayMonth(d)}`;
}
/** "Wednesday 18 November" */
export function fmtLong(d: ISODate): string {
  const p = parts(d);
  return `${WEEKDAYS[weekday(d)]} ${p.d} ${MONTHS[p.m - 1]}`;
}
export function fmtMonth(m: MonthKey): string {
  return `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
}
export function fmtMonthShort(m: MonthKey): string {
  return `${MONTHS_SHORT[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
}
export function monthName(m: MonthKey): string {
  return MONTHS[Number(m.slice(5, 7)) - 1];
}
/** "9:30 AM" */
export function fmtTime(t: HHMM): string {
  const [h, m] = t.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}:${pad(m)} ${ap}`;
}
export function fmtRange(r: DateRange): string {
  if (r.from === r.to) return fmtDate(r.from);
  const a = parts(r.from);
  const b = parts(r.to);
  if (a.y === b.y && a.m === b.m) return `${a.d} – ${b.d} ${MONTHS_SHORT[a.m - 1]}${''}`;
  if (a.y === b.y) return `${fmtDayMonth(r.from)} – ${fmtDayMonth(r.to)}`;
  return `${fmtDate(r.from)} – ${fmtDate(r.to)}`;
}

/**
 * A date said the way a person would say it next to today:
 * "Today", "Tomorrow", "Yesterday", a weekday within the coming week, else the date.
 */
export function fmtRelative(d: ISODate, today: ISODate): string {
  const n = diffDays(d, today);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (d.slice(0, 4) === today.slice(0, 4)) return fmtWeekdayDate(d);
  return fmtDate(d);
}

/** "2h 30m", "45m", "7h". Minutes are whole. */
export function fmtDuration(mins: number): string {
  const m = Math.max(0, Math.round(mins));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}m`;
  if (r === 0) return `${h}h`;
  return `${h}h ${r}m`;
}

/** "1 day", "3 days". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
