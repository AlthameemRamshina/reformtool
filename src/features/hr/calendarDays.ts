/**
 * What the HR calendar shows on each day, worked out once for the grid, the "coming up"
 * list and the tests. No React in this file.
 *
 * Four kinds of day, each already open to everyone in the workspace:
 *   holiday   the holiday list
 *   company   dates the company keeps (its birthday, an annual day): `v.companyDays`
 *   birthday  a person's birthday, as a day and a month only: `v.birthdays`
 *   leave     who is away on approved leave: `v.away`
 *
 * What is not open stays closed here too. Why someone is away (the leave type) is given
 * only where the viewer may see that person's leave, and a request still waiting is listed
 * only for someone who may see or decide it. Nobody's year of birth is in any of this.
 */
import type { View } from '@/data';
import { canSeeLeave } from '@/domain/access';
import { birthdaysBetween, companyDaysBetween, ordinal } from '@/domain/calendar';
import type { CompanyDay, Holiday, ID, ISODate } from '@/domain/types';
import { addDays, eachDay, MONTHS } from '@/lib/dates';

export type CalKind = 'holiday' | 'company' | 'birthday' | 'leave';

/** In the order a day lists them. */
export const CAL_KINDS: CalKind[] = ['holiday', 'company', 'birthday', 'leave'];
export const KIND_LABEL: Record<CalKind, string> = { holiday: 'Holidays', company: 'Company days', birthday: 'Birthdays', leave: 'Leave' };

export type CalEntry =
  | { kind: 'holiday'; date: ISODate; key: string; holiday: Holiday }
  | { kind: 'company'; date: ISODate; key: string; day: CompanyDay; years: number | null }
  | { kind: 'birthday'; date: ISODate; key: string; userId: ID }
  | {
      kind: 'leave';
      date: ISODate;
      key: string;
      userId: ID;
      /** 1 for the whole day, 0.5 for half of it. */
      share: number;
      /** Asked for and not decided yet. */
      pending: boolean;
      /** The leave type, only where the viewer may see this person's leave. */
      type: string | null;
    };

const ORDER: Record<CalKind, number> = { holiday: 0, company: 1, birthday: 2, leave: 3 };

/** Everything on the calendar from `from` to `to`, both included, in date order and then in the order a day lists it. */
export function calendarEntries(v: View, from: ISODate, to: ISODate): CalEntry[] {
  const out: CalEntry[] = [];
  if (to < from) return out;

  for (const h of v.holidays) if (h.date >= from && h.date <= to) out.push({ kind: 'holiday', date: h.date, key: `h:${h.id}`, holiday: h });
  for (const o of companyDaysBetween(v.companyDays, from, to)) out.push({ kind: 'company', date: o.date, key: `c:${o.day.id}:${o.date}`, day: o.day, years: o.years });
  for (const b of birthdaysBetween(v.birthdays, from, to)) out.push({ kind: 'birthday', date: b.date, key: `b:${b.userId}:${b.date}`, userId: b.userId });

  for (const m of v.activeMembers) {
    const see = canSeeLeave(v.access, m.userId);
    const mine = v.leaveRequests.filter((r) => r.userId === m.userId);
    const typeOn = (d: ISODate, status: 'approved' | 'pending'): string | null => {
      if (!see) return null;
      const r = mine.find((x) => x.status === status && x.from <= d && x.to >= d);
      return r ? (v.leaveType(r.typeId)?.name ?? null) : null;
    };
    const approved = v.away.get(m.userId);
    if (approved) for (const [d, share] of approved) if (d >= from && d <= to) out.push({ kind: 'leave', date: d, key: `l:${m.userId}:${d}`, userId: m.userId, share, pending: false, type: typeOn(d, 'approved') });
    // A request still waiting: `v.leaveRequests` already holds only those this person may see or decide.
    const working = v.isWorkingFor(m.userId);
    for (const r of mine) {
      if (r.status !== 'pending' || r.to < from || r.from > to) continue;
      for (const d of eachDay(r.from < from ? from : r.from, r.to > to ? to : r.to)) {
        if (!working(d) || approved?.has(d)) continue;
        out.push({ kind: 'leave', date: d, key: `p:${r.id}:${d}`, userId: m.userId, share: r.half ? 0.5 : 1, pending: true, type: see ? (v.leaveType(r.typeId)?.name ?? null) : null });
      }
    }
  }

  const nameOf = (e: CalEntry): string => (e.kind === 'holiday' ? e.holiday.name : e.kind === 'company' ? e.day.name : v.name(e.userId));
  return out.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : ORDER[a.kind] - ORDER[b.kind] || nameOf(a).localeCompare(nameOf(b))));
}

export function byDay(entries: CalEntry[]): Map<ISODate, CalEntry[]> {
  const map = new Map<ISODate, CalEntry[]>();
  for (const e of entries) {
    const list = map.get(e.date);
    if (list) list.push(e);
    else map.set(e.date, [e]);
  }
  return map;
}

/** A birthday in words, with no year: '03-14' is "14 March". */
export const sayMonthDay = (md: string): string => `${Number(md.slice(3))} ${MONTHS[Number(md.slice(0, 2)) - 1]}`;

/** "Shaan Mohammed" as "Shaan M.": what fits a day's cell. One-word names are left alone. */
export function shortName(name: string): string {
  const words = name.trim().split(/\s+/);
  return words.length < 2 ? name : `${words[0]} ${words[words.length - 1][0]}.`;
}

/** What a day's entry is called. `short` is for a cell on the grid, where a person's surname gives way to its initial. */
export function entryTitle(v: View, e: CalEntry, short = false): string {
  if (e.kind === 'holiday') return e.holiday.name;
  if (e.kind === 'company') return e.day.name;
  return short ? shortName(v.name(e.userId)) : v.name(e.userId);
}

/** The second half of the sentence: what about them. */
export function entryDetail(e: CalEntry): string {
  if (e.kind === 'holiday') return 'Holiday';
  if (e.kind === 'birthday') return 'Birthday';
  if (e.kind === 'company') {
    if (e.day.kind !== 'birthday') return e.day.yearly ? 'Every year' : 'Company day';
    return e.years ? `${ordinal(e.years)} birthday` : 'The day it began';
  }
  const how = e.share < 1 ? 'half a day' : null;
  if (e.pending) return ['Leave asked for', how, e.type].filter(Boolean).join(' · ');
  return [e.type ?? 'On leave', how].filter(Boolean).join(' · ');
}

/** The whole thing in words, for a tooltip and a screen reader. */
export function entryWords(v: View, e: CalEntry): string {
  if (e.kind === 'birthday') return `${v.name(e.userId)}’s birthday`;
  if (e.kind === 'holiday') return `Holiday: ${e.holiday.name}`;
  if (e.kind === 'company') return `${e.day.name}${e.day.kind === 'birthday' ? (e.years ? `: ${ordinal(e.years)} birthday` : ': the day it began') : e.day.yearly ? ', every year' : ''}${e.day.note ? `. ${e.day.note}` : ''}`;
  return `${v.name(e.userId)}: ${entryDetail(e).replace(/^[A-Z]/, (c) => c.toLowerCase())}`;
}

/** How many of each kind fall in a list. Leave counts people, not days. */
export function countKinds(entries: CalEntry[]): Record<CalKind, number> {
  const away = new Set<ID>();
  const n: Record<CalKind, number> = { holiday: 0, company: 0, birthday: 0, leave: 0 };
  for (const e of entries) {
    if (e.kind === 'leave') {
      if (!e.pending) away.add(e.userId);
    } else n[e.kind]++;
  }
  n.leave = away.size;
  return n;
}

/** Days ahead the "coming up" list looks. */
export const AHEAD_DAYS = 60;

/** Birthdays, company days and holidays from today on. Leave is not in it: that is on the grid, day by day. */
export function comingUp(v: View, days = AHEAD_DAYS): CalEntry[] {
  return calendarEntries(v, v.today, addDays(v.today, days)).filter((e) => e.kind !== 'leave');
}
