/**
 * Retainers, deliverable plans, and turning a plan into a month's tasks.
 *
 * "Promise it once per client. The work plans itself every month."
 *
 * - A plan is versioned by month. Editing it writes a new version from a month onward and
 *   never rewrites an earlier month.
 * - Creating a month's tasks is idempotent. Each task is (plan line, month, n); "how many
 *   exist" counts every task for a line and month, dropped ones included, so running it
 *   twice creates nothing twice and a dropped task is never quietly replaced.
 * - What a month owes follows the retainer: nothing before it starts, after it ends or
 *   while it is paused, and (when the workspace prorates) a share by working days for a
 *   month it covers only part of.
 */
import { addDays, dayInMonth, diffDays, eachDay, maxDate, minDate, monthEnd, monthKey, monthStart, tsOf, weekday, type ISODate, type MonthKey, type TS } from '@/lib/dates';
import type { Client, ID, PlanLine, PlanVersion, Retainer, Stage, Task, TaskStep } from './types';

// ---------- working days

export interface WorkCalendar {
  /** Weekdays nobody works, Sunday = 0. */
  off: Set<number>;
  holidays: Set<ISODate>;
}

export function isWorkingDay(d: ISODate, cal: WorkCalendar): boolean {
  return !cal.off.has(weekday(d)) && !cal.holidays.has(d);
}
export function workingDays(from: ISODate, to: ISODate, cal: WorkCalendar): ISODate[] {
  return from > to ? [] : eachDay(from, to).filter((d) => isWorkingDay(d, cal));
}
/** `d` itself when it is a working day, otherwise the nearest one before it. */
export function onOrBefore(d: ISODate, cal: WorkCalendar): ISODate {
  let x = d;
  for (let i = 0; i < 31 && !isWorkingDay(x, cal); i++) x = addDays(x, -1);
  return x;
}
export function onOrAfter(d: ISODate, cal: WorkCalendar): ISODate {
  let x = d;
  for (let i = 0; i < 31 && !isWorkingDay(x, cal); i++) x = addDays(x, 1);
  return x;
}
/** The working day `n` working days before `d` (n = 0 is `d` itself, moved back to a working day). */
export function workingDaysBefore(d: ISODate, n: number, cal: WorkCalendar): ISODate {
  let x = onOrBefore(d, cal);
  for (let i = 0; i < n; i++) x = onOrBefore(addDays(x, -1), cal);
  return x;
}

// ---------- retainers

export type RetainerState = 'upcoming' | 'active' | 'paused' | 'lapsed' | 'ended';

/** Does the retainer run on this day: inside its dates, not ended, not in a pause. */
export function runsOn(r: Retainer, d: ISODate): boolean {
  if (d < r.startOn || d > r.endOn) return false;
  if (r.status === 'ended' && r.endedOn && d > r.endedOn) return false;
  return !r.pauses.some((p) => d >= p.from && (p.to == null || d <= p.to));
}

export function retainerState(r: Retainer, today: ISODate): RetainerState {
  if (r.status === 'ended') return 'ended';
  if (today < r.startOn) return 'upcoming';
  // Past its last day and nobody has renewed or ended it: the work has no cover.
  if (today > r.endOn) return 'lapsed';
  return runsOn(r, today) ? 'active' : 'paused';
}

/** Days until the retainer's last day. Negative once it has lapsed. Null when it has ended. */
export function daysToRenewal(r: Retainer, today: ISODate): number | null {
  if (r.status === 'ended') return null;
  return diffDays(r.endOn, today);
}

export interface Coverage {
  /** Working days of the month the retainer runs on. */
  days: ISODate[];
  /** Working days in the whole month. */
  total: number;
  fraction: number;
}

export function coverage(r: Retainer, month: MonthKey, cal: WorkCalendar): Coverage {
  const all = workingDays(monthStart(month), monthEnd(month), cal);
  const days = all.filter((d) => runsOn(r, d));
  return { days, total: all.length, fraction: all.length ? days.length / all.length : 0 };
}

// ---------- plans

/**
 * The lines of a version that `month` owes: all of them in the month the version starts,
 * and from then on only the ones that repeat. A one-time line ("a brand film in January")
 * is January's alone.
 */
export function linesIn(version: Pick<PlanVersion, 'effectiveMonth' | 'lines'>, month: MonthKey): PlanLine[] {
  return version.effectiveMonth === month ? version.lines : version.lines.filter((l) => !l.once);
}

/**
 * The plan in force for a month: the latest version that starts on or before it, holding
 * the lines that month owes (`linesIn`). `versions` are one client's.
 *
 * A version that does not repeat makes one batch, in the month it starts, and is invisible
 * to every other month. So a one-off month ("festival campaign instead of the usual plan")
 * does not end the retainer's plan: the month after reads the last repeating version again.
 */
export function planFor(versions: PlanVersion[], month: MonthKey): PlanVersion | null {
  let best: PlanVersion | null = null;
  for (const v of versions) {
    if (v.effectiveMonth > month) continue;
    if (!v.repeats && v.effectiveMonth !== month) continue;
    if (!best || v.effectiveMonth > best.effectiveMonth || (v.effectiveMonth === best.effectiveMonth && v.createdAt > best.createdAt)) best = v;
  }
  if (!best || best.effectiveMonth === month || !best.lines.some((l) => l.once)) return best;
  return { ...best, lines: linesIn(best, month) };
}

/** How many units of a line a month owes. A one-time line is owed whole: a share of "one website" is not a thing. */
export function plannedCount(line: PlanLine, cov: Coverage, prorate: boolean): number {
  if (line.count <= 0 || cov.days.length === 0) return 0;
  if (!prorate || cov.fraction >= 1 || line.once) return line.count;
  return Math.max(1, Math.round(line.count * cov.fraction));
}

export function rhythmLabel(line: Pick<PlanLine, 'rhythm' | 'count' | 'once'>): string {
  const r = line.rhythm;
  const ord = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
  switch (r.kind) {
    case 'weekly': {
      const perWeek = Math.round(line.count / 4);
      if (line.once) return line.count === 1 ? 'In the month' : 'Through the month';
      if (line.count < 4) return line.count === 1 ? 'Once a month' : `${line.count} a month`;
      return `${perWeek} a week`;
    }
    case 'anytime':
      return 'Any time';
    case 'with_creative':
      return 'With the creative';
    case 'by_day':
      return `By the ${ord(r.day)}`;
    case 'on_day':
      return `On the ${ord(r.day)}`;
  }
}

/**
 * Due dates for a line's units in a month, in order. `days` are the working days the
 * retainer covers; units are spread evenly across them so the last falls on the last day.
 */
export function unitDueDates(line: PlanLine, count: number, month: MonthKey, days: ISODate[], cal: WorkCalendar): ISODate[] {
  if (count <= 0 || days.length === 0) return [];
  const first = days[0];
  const last = days[days.length - 1];
  const spread = (pool: ISODate[]) => Array.from({ length: count }, (_, i) => pool[Math.max(0, Math.min(pool.length - 1, Math.ceil(((i + 1) * pool.length) / count) - 1))]);
  switch (line.rhythm.kind) {
    case 'weekly':
    case 'with_creative':
      return spread(days);
    case 'anytime':
      return new Array<ISODate>(count).fill(last);
    case 'by_day': {
      const by = maxDate(first, minDate(last, onOrBefore(dayInMonth(month, line.rhythm.day), cal)));
      return new Array<ISODate>(count).fill(by);
    }
    case 'on_day': {
      const on = maxDate(first, minDate(last, onOrBefore(dayInMonth(month, line.rhythm.day), cal)));
      return new Array<ISODate>(count).fill(on);
    }
  }
}

// ---------- steps

export interface StepPeople {
  owner: ID | null;
  copy: ID | null;
  reviewer: ID | null;
  contact: ID | null;
}

/** The stages of a board a task passes through that are someone's turn, in order. */
export function workStages(boardStages: Stage[]): Stage[] {
  return boardStages
    .filter((s) => !s.archivedAt && (s.kind === 'active' || s.kind === 'review' || s.kind === 'client'))
    .sort((a, b) => a.position - b.position);
}

/**
 * One step per stage that is someone's turn, laid backward from the due date: the last
 * step on the due date, each one before it a working day earlier, none before `notBefore`.
 */
export function buildSteps(boardStages: Stage[], people: StepPeople, estimateMin: number, dueOn: ISODate, cal: WorkCalendar, notBefore: ISODate): TaskStep[] {
  const stages = workStages(boardStages);
  const floor = onOrAfter(notBefore, cal);
  return stages.map((s, i) => {
    const back = stages.length - 1 - i;
    const planned = maxDate(workingDaysBefore(dueOn, back, cal), minDate(floor, onOrBefore(dueOn, cal)));
    return {
      stageId: s.id,
      userId: people[s.role] ?? (s.role === 'copy' ? people.owner : null),
      plannedOn: planned,
      estimateMin: s.main ? estimateMin : s.estimateMin,
      doneAt: null,
    };
  });
}

// ---------- creating a month

export interface ProposeInput {
  client: Client;
  retainer: Retainer;
  version: PlanVersion;
  month: MonthKey;
  /** Every task this client already has for this month that came from the plan, dropped ones included. */
  existing: Task[];
  /** Stages by board, unarchived. */
  stagesOf: (boardId: ID) => Stage[];
  cal: WorkCalendar;
  prorate: boolean;
  today: ISODate;
  now: TS;
  tz: string;
  actorId: ID | null;
  newId: () => ID;
}

export interface LineProposal {
  line: PlanLine;
  /** What the month owes for this line. */
  planned: number;
  /** Already there, in any state. */
  existing: number;
  /** New tasks this run would add. */
  tasks: Task[];
}

export interface MonthProposal {
  month: MonthKey;
  coverage: Coverage;
  lines: LineProposal[];
  /** Every new task, across lines. */
  tasks: Task[];
}

/**
 * What creating `month` for a client would add. Pure: it returns the tasks, it does not
 * save them. Calling it again after saving returns no tasks.
 */
export function proposeMonth(input: ProposeInput): MonthProposal {
  const { client, retainer, version, month, cal, prorate, today, now, tz } = input;
  // Only this month's tasks count as already there. A caller that hands over the client's
  // tasks for every month must not find that last month's four posters "are" this month's.
  const existing = input.existing.filter((t) => t.workMonth === month);
  const cov = coverage(retainer, month, cal);
  const lines: LineProposal[] = [];
  const all: Task[] = [];
  // Work cannot be planned for a day that has already gone.
  const notBefore = cov.days.length ? maxDate(cov.days[0], monthKey(today) === month ? today : cov.days[0]) : monthStart(month);

  for (const line of version.lines) {
    const planned = plannedCount(line, cov, prorate);
    const mine = existing.filter((t) => t.planLineKey === line.key);
    const have = mine.length;
    const used = new Set(mine.map((t) => t.seq));
    const dues = unitDueDates(line, planned, month, cov.days, cal);
    const stages = input.stagesOf(line.boardId);
    const first = stages.filter((s) => !s.archivedAt).sort((a, b) => a.position - b.position)[0];
    const made: Task[] = [];
    if (first) {
      // How many to add is planned less what exists (dropped ones included). Which numbers they
      // take is the lowest ones not in use, so (line, month, n) stays unique even when the
      // existing tasks are not a clean 1…n run.
      let need = planned - have;
      for (let seq = 1; seq <= planned && need > 0; seq++) {
        if (used.has(seq)) continue;
        need--;
        const dueOn = dues[seq - 1] ?? dues[dues.length - 1];
        const hasScheduled = stages.some((s) => s.kind === 'scheduled' && !s.archivedAt);
        made.push({
          id: input.newId(),
          tenantId: client.tenantId,
          title: `${line.type} ${seq} of ${planned}`,
          description: line.description,
          clientId: client.id,
          boardId: line.boardId,
          stageId: first.id,
          type: line.type,
          origin: 'plan',
          workMonth: month,
          planLineKey: line.key,
          seq,
          steps: buildSteps(stages, { owner: line.ownerId, copy: line.copyId, reviewer: line.reviewerId, contact: client.accountManagerId }, line.estimateMin, dueOn, cal, notBefore),
          helperIds: [],
          dueOn,
          dueTime: null,
          estimateMin: line.estimateMin,
          priority: 'normal',
          platforms: [...line.platforms],
          publishAt: hasScheduled ? tsOf(dueOn, '18:00', tz) : null,
          dependsOnId: null,
          checklist: [],
          changesRequested: false,
          extra: null,
          pr: null,
          dueMoves: 0,
          stageSince: now,
          createdAt: now,
          createdBy: input.actorId,
          completedAt: null,
          cancelledAt: null,
          cancelReason: '',
        });
      }
    }
    lines.push({ line, planned, existing: have, tasks: made });
    all.push(...made);
  }

  // A line that goes out "with the creative" waits on the creative it publishes: each of its
  // units is tied to one of the client's creative tasks for the month, in due order.
  const followers = new Set(version.lines.filter((l) => l.rhythm.kind === 'with_creative').map((l) => l.key));
  if (followers.size) {
    const creatives = [...existing, ...all]
      .filter((t) => t.planLineKey && !followers.has(t.planLineKey) && !t.cancelledAt)
      .filter((t) => version.lines.some((l) => l.key === t.planLineKey && l.count > 1))
      .sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : (a.seq ?? 0) - (b.seq ?? 0)));
    if (creatives.length) {
      const taken = new Set(existing.map((t) => t.dependsOnId).filter(Boolean));
      const free = creatives.filter((c) => !taken.has(c.id));
      const pool = free.length ? free : creatives;
      for (const lp of lines) {
        if (!followers.has(lp.line.key)) continue;
        lp.tasks.forEach((t, i) => {
          const dep = pool[Math.min(pool.length - 1, Math.floor((i * pool.length) / Math.max(1, lp.tasks.length)))];
          t.dependsOnId = dep.id;
          if (dep.dueOn > t.dueOn) {
            // It cannot go out before the creative it carries is due. Move the whole card with
            // the date: its steps and its publish time, not the due date alone.
            t.dueOn = dep.dueOn;
            t.steps = buildSteps(input.stagesOf(lp.line.boardId), { owner: lp.line.ownerId, copy: lp.line.copyId, reviewer: lp.line.reviewerId, contact: client.accountManagerId }, lp.line.estimateMin, t.dueOn, cal, notBefore);
            if (t.publishAt) t.publishAt = tsOf(t.dueOn, '18:00', tz);
          }
        });
      }
    }
  }

  return { month, coverage: cov, lines, tasks: all };
}

/** Minutes a plan adds to each person in a month: the owner's work, plus each fixed step. */
export function planLoad(lines: PlanLine[], stagesOf: (boardId: ID) => Stage[], contactId: ID | null): Map<ID | 'unassigned', number> {
  const out = new Map<ID | 'unassigned', number>();
  const add = (who: ID | null, min: number) => {
    if (min <= 0) return;
    const k = who ?? 'unassigned';
    out.set(k, (out.get(k) ?? 0) + min);
  };
  for (const line of lines) {
    for (const s of workStages(stagesOf(line.boardId))) {
      const who = s.role === 'owner' ? line.ownerId : s.role === 'reviewer' ? line.reviewerId : s.role === 'copy' ? (line.copyId ?? line.ownerId) : contactId;
      add(who, (s.main ? line.estimateMin : s.estimateMin) * line.count);
    }
  }
  return out;
}

/** The months a client's tasks should exist for by `today`: from the retainer's first month to this one. */
export function monthsDue(r: Retainer, today: ISODate): MonthKey[] {
  const out: MonthKey[] = [];
  const last = minDate(today, r.status === 'ended' && r.endedOn ? r.endedOn : r.endOn);
  if (last < r.startOn) return out;
  let m = monthKey(r.startOn);
  const end = monthKey(last);
  while (m <= end) {
    out.push(m);
    const y = Number(m.slice(0, 4));
    const mo = Number(m.slice(5, 7));
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  }
  return out;
}
