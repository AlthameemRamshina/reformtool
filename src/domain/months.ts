/**
 * What a month owes, and what became of it.
 *
 * A task belongs to one month for life: the month it was promised for (`workMonth`).
 * That is the key everything here is read by, and it never moves — a November poster
 * finished on 3 December is still November's poster, delivered late. Because of that:
 *
 *   - a month's own promise is the tasks with that `workMonth`, and each one ends up
 *     delivered in the month, delivered late, still open, or dropped. Those four always
 *     add back up to what was promised.
 *   - work carried into a month is the tasks of earlier months that were still open when
 *     the month began. They are listed beside the month's own promise, never inside it,
 *     so nothing is counted twice and nothing disappears when the calendar turns.
 *
 * Nothing here is stored. Every figure is derived from the task's own dates.
 */
import { addDays, dateOfTs, daysInMonth, diffDays, monthEnd, monthKey, monthStart, parts, type ISODate, type MonthKey } from '@/lib/dates';
import type { StageKind, Task } from './types';

export type MonthPhase = 'past' | 'current' | 'future';

export function monthPhase(month: MonthKey, today: ISODate): MonthPhase {
  const now = monthKey(today);
  return month < now ? 'past' : month > now ? 'future' : 'current';
}

/** Share of the month gone, counting today: 18 November is 60%. A past month is 1, a future one 0. */
export function monthElapsed(month: MonthKey, today: ISODate): number {
  const phase = monthPhase(month, today);
  if (phase === 'past') return 1;
  if (phase === 'future') return 0;
  return parts(today).d / daysInMonth(month);
}

export function isOpen(t: Task): boolean {
  return t.completedAt == null && t.cancelledAt == null;
}

/** Was the task open at the end of `date`: made by then, and neither finished nor dropped by then. */
export function wasOpenOn(t: Task, date: ISODate, tz: string): boolean {
  if (dateOfTs(t.createdAt, tz) > date) return false;
  if (t.completedAt && dateOfTs(t.completedAt, tz) <= date) return false;
  if (t.cancelledAt && dateOfTs(t.cancelledAt, tz) <= date) return false;
  return true;
}

/**
 * What became of a task, against its own month.
 *   done         finished on or before the last day of its month
 *   done_late    finished after its month ended
 *   in_progress  still open, and someone has started
 *   not_started  still open, and nobody has
 *   dropped      cancelled, with a reason on the task
 */
export type Outcome = 'done' | 'done_late' | 'in_progress' | 'not_started' | 'dropped';

export function outcomeOf(t: Task, kindOf: (stageId: string) => StageKind | undefined, tz: string): Outcome {
  if (t.cancelledAt) return 'dropped';
  if (t.completedAt) return dateOfTs(t.completedAt, tz) <= monthEnd(t.workMonth) ? 'done' : 'done_late';
  return kindOf(t.stageId) === 'todo' ? 'not_started' : 'in_progress';
}

export interface MonthBook {
  /** Everything promised for the month. Dropped tasks stay in it, so the parts add up. */
  planned: number;
  /** Delivered inside the month. */
  done: number;
  /** Delivered after the month ended. */
  doneLate: number;
  inProgress: number;
  notStarted: number;
  /** Promised by the plan but not created yet as tasks. Counted in `planned` and in `notStarted`. */
  notCreated: number;
  dropped: number;
  /** Still to do: inProgress + notStarted. For a past month this is what it carried forward. */
  open: number;
  /** done + doneLate. */
  delivered: number;
}

export function emptyBook(): MonthBook {
  return { planned: 0, done: 0, doneLate: 0, inProgress: 0, notStarted: 0, notCreated: 0, dropped: 0, open: 0, delivered: 0 };
}

/**
 * The book for a set of tasks that share a work month (a plan line, a client, a board).
 * `expected` is what the plan says the month owes; where fewer tasks exist than that, the
 * shortfall is counted as not started, so a month whose tasks are not created yet still
 * shows what it owes.
 */
export function bookOf(tasks: Iterable<Task>, kindOf: (stageId: string) => StageKind | undefined, tz: string, expected = 0): MonthBook {
  const b = emptyBook();
  let n = 0;
  for (const t of tasks) {
    n++;
    const o = outcomeOf(t, kindOf, tz);
    if (o === 'done') b.done++;
    else if (o === 'done_late') b.doneLate++;
    else if (o === 'in_progress') b.inProgress++;
    else if (o === 'not_started') b.notStarted++;
    else b.dropped++;
  }
  b.notCreated = Math.max(0, expected - n);
  b.notStarted += b.notCreated;
  b.planned = n + b.notCreated;
  b.open = b.inProgress + b.notStarted;
  b.delivered = b.done + b.doneLate;
  return b;
}

export function addBooks(a: MonthBook, b: MonthBook): MonthBook {
  return {
    planned: a.planned + b.planned,
    done: a.done + b.done,
    doneLate: a.doneLate + b.doneLate,
    inProgress: a.inProgress + b.inProgress,
    notStarted: a.notStarted + b.notStarted,
    notCreated: a.notCreated + b.notCreated,
    dropped: a.dropped + b.dropped,
    open: a.open + b.open,
    delivered: a.delivered + b.delivered,
  };
}

/**
 * What became, during `month`, of a task carried into it.
 *   cleared      finished during the month
 *   dropped      cancelled during the month
 *   still_open   open at the end of the month (or now, if the month is still running)
 */
export type CarryFate = 'cleared' | 'dropped' | 'still_open';

export interface Carried {
  task: Task;
  fromMonth: MonthKey;
  fate: CarryFate;
  /** Days past its due date when it was finished, or as of `today` while it is open. */
  daysLate: number;
}

/**
 * Tasks of earlier months that were still open when `month` began, and what happened to
 * each during it. A task finished or dropped before the 1st is not carried. One that was
 * reopened counts as open again from the day it was reopened.
 *
 * Work for an earlier month that was only created during `month` (a plan raised late, a
 * past month's tasks created after the fact) counts as carried into the month it turned
 * up in: it is late work sitting in that month, and would otherwise show in neither list.
 */
export function carriedInto(tasks: Iterable<Task>, month: MonthKey, tz: string, today: ISODate): Carried[] {
  const first = monthStart(month);
  const last = monthEnd(month);
  const dayBefore = addDays(first, -1);
  const out: Carried[] = [];
  for (const t of tasks) {
    if (t.workMonth >= month) continue;
    const doneOn = t.completedAt ? dateOfTs(t.completedAt, tz) : null;
    const droppedOn = t.cancelledAt ? dateOfTs(t.cancelledAt, tz) : null;
    // Closed before the month began, or not made until after it ended: not this month's to carry.
    if ((doneOn && doneOn <= dayBefore) || (droppedOn && droppedOn <= dayBefore)) continue;
    if (dateOfTs(t.createdAt, tz) > last) continue;
    let fate: CarryFate = 'still_open';
    if (droppedOn && droppedOn <= last) fate = 'dropped';
    else if (doneOn && doneOn <= last) fate = 'cleared';
    const ref = fate === 'cleared' ? doneOn! : fate === 'dropped' ? droppedOn! : today < last ? today : last;
    out.push({ task: t, fromMonth: t.workMonth, fate, daysLate: Math.max(0, diffDays(ref, t.dueOn)) });
  }
  return out;
}

export interface CarrySummary {
  total: number;
  cleared: number;
  dropped: number;
  stillOpen: number;
}
export function summarizeCarry(list: Carried[]): CarrySummary {
  const s = { total: list.length, cleared: 0, dropped: 0, stillOpen: 0 };
  for (const c of list) {
    if (c.fate === 'cleared') s.cleared++;
    else if (c.fate === 'dropped') s.dropped++;
    else s.stillOpen++;
  }
  return s;
}

// ---------- pace

export type PaceStatus =
  | 'none' // nothing was promised
  | 'upcoming' // the month has not started
  | 'ahead'
  | 'on_pace'
  | 'behind'
  | 'complete' // everything delivered inside the month
  | 'short'; // the month is over and some of it was not delivered in time

export interface Pace {
  status: PaceStatus;
  planned: number;
  done: number;
  /** Share of the month gone, 0–1. */
  elapsed: number;
  /** Where an even pace would be today. */
  expected: number;
  /** done ÷ planned, 0–1. */
  ratio: number;
  /** For a month that is over: how many were not delivered inside it. */
  short: number;
  label: string;
}

const AHEAD = 0.06;
const BEHIND = 0.1;

/**
 * Pace against an even run through the month. `done` is what was delivered inside the
 * month and `planned` what was promised, less anything dropped (a dropped task is no
 * longer owed). Ahead and behind are measured in share of the plan, so a client with
 * six deliverables and one with sixty are held to the same standard.
 */
export function paceOf(book: MonthBook, month: MonthKey, today: ISODate): Pace {
  const planned = book.planned - book.dropped;
  const done = book.done;
  const elapsed = monthElapsed(month, today);
  const expected = planned * elapsed;
  const ratio = planned > 0 ? done / planned : 0;
  const base = { planned, done, elapsed, expected, ratio, short: 0 };
  if (planned <= 0) return { ...base, status: 'none', label: 'No plan' };
  const phase = monthPhase(month, today);
  if (phase === 'future') return { ...base, status: 'upcoming', label: 'Not started' };
  if (done >= planned) return { ...base, status: 'complete', label: 'All done' };
  if (phase === 'past') {
    const short = planned - done;
    return { ...base, status: 'short', short, label: `${short} short` };
  }
  // The thresholds are inclusive, and 0.5 − 0.6 is −0.09999999999999998 in a float: compare with a hair of tolerance.
  const delta = ratio - elapsed;
  const EPS = 1e-9;
  if (delta >= AHEAD - EPS) return { ...base, status: 'ahead', label: 'Ahead' };
  if (delta <= -BEHIND + EPS) return { ...base, status: 'behind', label: 'Behind' };
  return { ...base, status: 'on_pace', label: 'On pace' };
}

/**
 * Deliveries so far, day by day: `out[d-1]` is how many of the month's own tasks were
 * finished by the end of day `d`. Stops at today for a month still running; a month that
 * has not started returns nothing.
 */
export function completionSeries(tasks: Iterable<Task>, month: MonthKey, tz: string, today: ISODate): number[] {
  const phase = monthPhase(month, today);
  if (phase === 'future') return [];
  const days = phase === 'past' ? daysInMonth(month) : parts(today).d;
  const perDay = new Array<number>(days).fill(0);
  const first = monthStart(month);
  for (const t of tasks) {
    if (t.workMonth !== month || !t.completedAt || t.cancelledAt) continue;
    const on = dateOfTs(t.completedAt, tz);
    if (on > monthEnd(month)) continue; // delivered late: not part of the month's own curve
    const idx = on < first ? 0 : parts(on).d - 1; // finished before the month began counts from day 1
    if (idx < days) perDay[idx]++;
  }
  let run = 0;
  return perDay.map((n) => (run += n));
}

/** An even pace to `planned`, one point per day of the month. */
export function evenSeries(planned: number, month: MonthKey): number[] {
  const n = daysInMonth(month);
  return Array.from({ length: n }, (_, i) => (planned * (i + 1)) / n);
}

/** The last month a task may still be worked in before it counts as carried: its own. */
export function isCarried(t: Task, today: ISODate): boolean {
  return isOpen(t) && t.workMonth < monthKey(today);
}
