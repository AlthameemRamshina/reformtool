/**
 * Daily work reports: what a day adds up to, and how days read by week and by month.
 *
 * A report is one person's account of one day. Its time on tasks is that person's time logs
 * for the day, so a task's hours and a report are the same entries; what was on no task
 * (`other`) and the remarks are the report's own. Everything here is counted, never stored.
 */
import { addDays, dateOfTs, diffDays, endOfWeek, fmtDate, fmtDayMonth, fmtMonth, fmtWeekdayDate, monthEnd, monthKey, monthStart, startOfWeek, timeOfTs, type DateRange, type HHMM, type TS } from '@/lib/dates';
import { cleanSpans, DAY_END } from './spans';
import { liveMinutes, timerState } from './timer';
import type { ID, ISODate, OtherWork, TimeLog, WorkReport } from './types';

/** No day holds more than this. */
export const DAY_LIMIT_MIN = 24 * 60;

/** none: nothing handed in that the reader can see · draft: the writer's own, not handed in yet. */
export type ReportState = 'none' | 'draft' | 'submitted';

export interface ReportDay {
  userId: ID;
  date: ISODate;
  /** The report itself. Null when the day only has time logged, or its report is still someone else's draft. */
  report: WorkReport | null;
  /** The day's time on tasks, in the order it was logged. */
  lines: TimeLog[];
  other: OtherWork[];
  taskMinutes: number;
  otherMinutes: number;
  minutes: number;
  /** How many different tasks the time went on. */
  tasks: number;
  /** Lines whose timer is running at the moment the day was read. Their time so far is in the totals. */
  running: number;
  state: ReportState;
  /** Days between the day and the day it was handed in: 0 on the day itself. Null when it was not handed in. */
  lateDays: number | null;
}

export const dayKey = (userId: ID, date: ISODate): string => `${userId}|${date}`;

function dayOf(userId: ID, date: ISODate, report: WorkReport | null, lines: TimeLog[], me: ID, tz: string, now: TS | undefined): ReportDay {
  const other = report?.other ?? [];
  // A timer that is running, or was left running, has counted time its entry does not hold yet.
  const taskMinutes = lines.reduce((n, l) => n + (now ? liveMinutes(l, now, tz) : l.minutes), 0);
  const today = now ? dateOfTs(now, tz) : null;
  const otherMinutes = other.reduce((n, o) => n + o.minutes, 0);
  const state: ReportState = report?.submittedAt ? 'submitted' : report && userId === me ? 'draft' : 'none';
  return {
    userId,
    date,
    report,
    lines: [...lines].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1)),
    other,
    taskMinutes,
    otherMinutes,
    minutes: taskMinutes + otherMinutes,
    tasks: new Set(lines.map((l) => l.taskId)).size,
    running: today ? lines.filter((l) => timerState(l, today) === 'running').length : 0,
    state,
    lateDays: report?.submittedAt ? Math.max(0, diffDays(dateOfTs(report.submittedAt, tz), date)) : null,
  };
}

export interface DaysInput {
  reports: WorkReport[];
  logs: TimeLog[];
  /** The viewer: a draft is a draft only to its writer. */
  me: ID;
  tz: string;
  /** The moment the days are read at. With it, a running timer's time so far is counted; without it, only what is settled. */
  now?: TS;
  range: DateRange;
  /** Only these people. Everyone when absent. */
  userIds?: ReadonlySet<ID>;
}

/**
 * One row per person and day that has a report or any time logged, inside the range.
 * Newest day first; within a day the caller sorts by whatever it shows.
 */
export function reportDays(input: DaysInput): ReportDay[] {
  const { range, userIds, me, tz } = input;
  const inside = (userId: ID, date: ISODate) => date >= range.from && date <= range.to && (!userIds || userIds.has(userId));
  const reports = new Map<string, WorkReport>();
  const lines = new Map<string, TimeLog[]>();
  for (const r of input.reports) if (inside(r.userId, r.date)) reports.set(dayKey(r.userId, r.date), r);
  for (const l of input.logs) {
    if (!inside(l.userId, l.date)) continue;
    const k = dayKey(l.userId, l.date);
    const list = lines.get(k);
    if (list) list.push(l);
    else lines.set(k, [l]);
  }
  const out: ReportDay[] = [];
  for (const k of new Set([...reports.keys(), ...lines.keys()])) {
    const [userId, date] = k.split('|') as [ID, ISODate];
    out.push(dayOf(userId, date, reports.get(k) ?? null, lines.get(k) ?? [], me, tz, input.now));
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.userId < b.userId ? -1 : 1));
}

/** A day with nothing on it: no time, no report. For a day that was owed a report and has none. */
export function blankDay(userId: ID, date: ISODate): ReportDay {
  return { userId, date, report: null, lines: [], other: [], taskMinutes: 0, otherMinutes: 0, minutes: 0, tasks: 0, running: 0, state: 'none', lateDays: null };
}

/** One person's one day, whether or not anything is written for it yet. */
export function reportDay(input: Omit<DaysInput, 'range' | 'userIds'>, userId: ID, date: ISODate): ReportDay {
  const report = input.reports.find((r) => r.userId === userId && r.date === date) ?? null;
  return dayOf(userId, date, report, input.logs.filter((l) => l.userId === userId && l.date === date), input.me, input.tz, input.now);
}

// ---------------------------------------------------------------- a day by the clock

/** One stretch of a day: when, and the entry it belongs to (a time entry on a task, or other work). */
export interface Stamp {
  from: HHMM;
  /** Null while a timer is still counting the stretch. */
  to: HHMM | null;
  line?: TimeLog;
  other?: OtherWork;
}

export interface DayClock {
  /** Every stretch of the day that has a time of day, earliest first. */
  stamps: Stamp[];
  /** What the day holds with only a length and no time of day. */
  loose: Array<{ line?: TimeLog; other?: OtherWork }>;
}

/**
 * A day read by the clock: what was done when. An entry with several stretches (a timer paused
 * and picked up again) is there once for each. A timer that is running today is a stretch with
 * no end yet; one left running on a day that is over counted to the end of that day.
 * `today` is the reader's day: null reads only what is settled.
 */
export function dayClock(day: Pick<ReportDay, 'lines' | 'other'>, today: ISODate | null, tz: string): DayClock {
  const stamps: Stamp[] = [];
  const loose: DayClock['loose'] = [];
  for (const line of day.lines) {
    const spans = cleanSpans(line.spans);
    for (const s of spans) stamps.push({ from: s.from, to: s.to, line });
    const state = today ? timerState(line, today) : null;
    const going = (state === 'running' || state === 'left') && line.timer ? timeOfTs(line.timer.since, tz) : null;
    if (going) stamps.push({ from: going, to: state === 'left' ? DAY_END : null, line });
    if (!spans.length && !going) loose.push({ line });
  }
  for (const other of day.other) {
    const spans = cleanSpans(other.spans);
    for (const s of spans) stamps.push({ from: s.from, to: s.to, other });
    if (!spans.length) loose.push({ other });
  }
  stamps.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : (a.to ?? '99') < (b.to ?? '99') ? -1 : 1));
  return { stamps, loose };
}

// ---------------------------------------------------------------- by week and by month

export type Grain = 'day' | 'week' | 'month';
export const GRAINS: Grain[] = ['day', 'week', 'month'];
export const GRAIN_LABEL: Record<Grain, string> = { day: 'Daily', week: 'Weekly', month: 'Monthly' };

/** The period a day falls in: the day itself, its Monday, or its month's first day. */
export function periodStart(date: ISODate, grain: Grain): ISODate {
  return grain === 'day' ? date : grain === 'week' ? startOfWeek(date) : monthStart(monthKey(date));
}
export function periodEnd(start: ISODate, grain: Grain): ISODate {
  return grain === 'day' ? start : grain === 'week' ? endOfWeek(start) : monthEnd(monthKey(start));
}
export function periodLabel(start: ISODate, grain: Grain): string {
  if (grain === 'day') return fmtWeekdayDate(start);
  if (grain === 'month') return fmtMonth(monthKey(start));
  const end = addDays(start, 6);
  return `${fmtDayMonth(start)} to ${fmtDate(end)}`;
}

export interface ReportPeriod {
  userId: ID;
  grain: Grain;
  start: ISODate;
  end: ISODate;
  /** The days inside it that have anything, newest first. */
  days: ReportDay[];
  /** Days with a report handed in. */
  handedIn: number;
  /** Days with time logged or a draft, and nothing handed in. */
  open: number;
  minutes: number;
  taskMinutes: number;
  otherMinutes: number;
  /** Different tasks across the period. */
  tasks: number;
  /** The latest moment a report in it was handed in. */
  lastSubmittedAt: string | null;
}

/** A person's days gathered by day, week or month. Newest period first. */
export function reportPeriods(days: ReportDay[], grain: Grain): ReportPeriod[] {
  const groups = new Map<string, ReportDay[]>();
  for (const d of days) {
    const k = dayKey(d.userId, periodStart(d.date, grain));
    const list = groups.get(k);
    if (list) list.push(d);
    else groups.set(k, [d]);
  }
  const out: ReportPeriod[] = [];
  for (const [k, list] of groups) {
    const [userId, start] = k.split('|') as [ID, ISODate];
    const tasks = new Set<ID>();
    let last: string | null = null;
    for (const d of list) {
      for (const l of d.lines) tasks.add(l.taskId);
      const at = d.report?.submittedAt ?? null;
      if (at && (!last || at > last)) last = at;
    }
    out.push({
      userId,
      grain,
      start,
      end: periodEnd(start, grain),
      days: [...list].sort((a, b) => (a.date < b.date ? 1 : -1)),
      handedIn: list.filter((d) => d.state === 'submitted').length,
      open: list.filter((d) => d.state !== 'submitted').length,
      minutes: list.reduce((n, d) => n + d.minutes, 0),
      taskMinutes: list.reduce((n, d) => n + d.taskMinutes, 0),
      otherMinutes: list.reduce((n, d) => n + d.otherMinutes, 0),
      tasks: tasks.size,
      lastSubmittedAt: last,
    });
  }
  return out.sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : a.userId < b.userId ? -1 : 1));
}

/** How a report was handed in, in words: "On the day", "1 day later". */
export function lateWords(lateDays: number | null): string {
  if (lateDays == null) return 'Not handed in';
  if (lateDays === 0) return 'On the day';
  return lateDays === 1 ? '1 day later' : `${lateDays} days later`;
}
