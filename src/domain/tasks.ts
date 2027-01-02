/**
 * A task's life on a board: whose turn it is, moving it on, and how its due date reads.
 *
 * Every stage that is someone's turn has an owner (a step). Moving a task to a stage hands
 * it to that stage's owner — nobody is added to or taken off a card by hand.
 */
import { addDays, dateOfTs, diffDays, fmtDayMonth, fmtTime, fmtWeekdayDay, monthKey, timeOfTs, WEEKDAYS_SHORT, weekday, type ISODate, type TS } from '@/lib/dates';
import type { ID, Stage, StageKind, StepRole, Task, TaskStep } from './types';

export function stepAt(t: Task, stageId: ID): TaskStep | undefined {
  return t.steps.find((s) => s.stageId === stageId);
}

/**
 * Whose turn the task is right now.
 *   todo                     the owner of its first unfinished step: it sits in their queue
 *   active, review, client   the owner of the step for the stage it is in
 *   scheduled, done          nobody
 */
export function responsibleId(t: Task, kind: StageKind | undefined): ID | null {
  if (t.cancelledAt || t.completedAt) return null;
  if (kind === 'todo') return t.steps.find((s) => !s.doneAt)?.userId ?? null;
  if (kind === 'active' || kind === 'review' || kind === 'client') return stepAt(t, t.stageId)?.userId ?? null;
  return null;
}

/** A task that is someone's turn but has nobody to do it. */
export function isUnassigned(t: Task, kind: StageKind | undefined): boolean {
  if (t.cancelledAt || t.completedAt) return false;
  if (kind === 'scheduled' || kind === 'done') return false;
  return responsibleId(t, kind) == null;
}

/**
 * Who an open task is still with when it has reached a stage nobody is on: whoever did the last
 * finished step before it. Moving work on hands it over only when there is somebody to take it;
 * until someone is put on the stage, the person who moved it there is the one who can see to that.
 */
export function leftWith(t: Task, kind: StageKind | undefined): ID | null {
  if (!isUnassigned(t, kind)) return null;
  const at = t.steps.findIndex((s) => s.stageId === t.stageId);
  return t.steps.slice(0, Math.max(0, at)).findLast((s) => s.doneAt && s.userId)?.userId ?? null;
}

export function peopleOn(t: Task): ID[] {
  const ids = new Set<ID>();
  for (const s of t.steps) if (s.userId) ids.add(s.userId);
  for (const h of t.helperIds) ids.add(h);
  return [...ids];
}

export const ROLE_LABEL: Record<StepRole, string> = {
  owner: 'Owner · does the work',
  copy: 'Copy',
  reviewer: 'Reviewer',
  contact: 'Client contact',
};

export function sortStages(stages: Stage[]): Stage[] {
  return stages.filter((s) => !s.archivedAt).sort((a, b) => a.position - b.position);
}

export function nextStage(t: Task, boardStages: Stage[]): Stage | null {
  const list = sortStages(boardStages);
  const i = list.findIndex((s) => s.id === t.stageId);
  return i >= 0 && i < list.length - 1 ? list[i + 1] : null;
}

/** The stage work goes back to when a review or a client asks for changes: the main one, else the nearest active stage before. */
export function reworkStage(t: Task, boardStages: Stage[]): Stage | null {
  const list = sortStages(boardStages);
  const i = list.findIndex((s) => s.id === t.stageId);
  const before = list.slice(0, i < 0 ? 0 : i);
  return [...before].reverse().find((s) => s.main) ?? [...before].reverse().find((s) => s.kind === 'active') ?? null;
}

export interface MoveResult {
  task: Task;
  /** The person the task now waits on, when that changed hands. */
  handedTo: ID | null;
  direction: 'forward' | 'back' | 'same';
}

/**
 * Move a task to another stage of its board. Pure: returns the changed task.
 *
 * Forward  every step from the old stage up to (not including) the new one is finished now.
 * Back     the new stage's step and every one after it is to do again.
 * `changes` marks a move back that was asked for by a reviewer or the client.
 */
export function moveStage(t: Task, to: Stage, boardStages: Stage[], now: TS, opts: { changes?: boolean } = {}): MoveResult {
  const list = sortStages(boardStages);
  const posOf = new Map(list.map((s, i) => [s.id, i]));
  const fromIdx = posOf.get(t.stageId) ?? -1;
  const toIdx = posOf.get(to.id) ?? -1;
  if (to.id === t.stageId || toIdx < 0) return { task: t, handedTo: null, direction: 'same' };
  const direction = toIdx > fromIdx ? 'forward' : 'back';
  const before = responsibleId(t, list[fromIdx]?.kind);

  let steps = t.steps.map((s) => ({ ...s }));
  const needsStep = to.kind === 'active' || to.kind === 'review' || to.kind === 'client';
  if (needsStep && !steps.some((s) => s.stageId === to.id)) {
    steps.push({ stageId: to.id, userId: null, plannedOn: null, estimateMin: to.main ? t.estimateMin : to.estimateMin, doneAt: null });
    steps.sort((a, b) => (posOf.get(a.stageId) ?? 99) - (posOf.get(b.stageId) ?? 99));
  }
  steps = steps.map((s) => {
    const p = posOf.get(s.stageId);
    if (p == null) return s;
    if (direction === 'forward') return p < toIdx && !s.doneAt ? { ...s, doneAt: now } : s;
    return p >= toIdx ? { ...s, doneAt: null } : s;
  });

  const task: Task = {
    ...t,
    steps,
    stageId: to.id,
    stageSince: now,
    completedAt: to.kind === 'done' ? (t.completedAt ?? now) : null,
    changesRequested: direction === 'back' ? !!opts.changes : false,
  };
  const after = responsibleId(task, to.kind);
  return { task, handedTo: after && after !== before ? after : null, direction };
}

/** Set who does a stage. With `rest`, every later unfinished step that had the same person follows. */
export function assignStep(t: Task, stageId: ID, userId: ID | null, rest: boolean, keepHelper: boolean): Task {
  const current = stepAt(t, stageId);
  if (!current) return t;
  const previous = current.userId;
  const steps = t.steps.map((s) => {
    if (s.stageId === stageId) return { ...s, userId };
    if (rest && !s.doneAt && s.userId === previous && previous != null) return { ...s, userId };
    return s;
  });
  let helperIds = t.helperIds.filter((h) => h !== userId);
  if (keepHelper && previous && previous !== userId && !steps.some((s) => s.userId === previous)) helperIds = [...helperIds, previous];
  return { ...t, steps, helperIds };
}

// ---------- how a due date reads

export type DueTone = 'none' | 'ok' | 'warn' | 'bad';
export interface DueState {
  tone: DueTone;
  label: string;
  /** Sorting weight: late first, then today, then the rest by date. */
  rank: number;
  kind: 'dropped' | 'done' | 'waiting' | 'scheduled' | 'late' | 'today' | 'upcoming';
  /** Days late, or days waiting on the client. */
  days: number;
}

/**
 * A state is always a word with its colour, never colour alone:
 * fine (Done), look soon (Today, Waiting 2d), act now (1 day late, Waiting 4d).
 */
export function dueState(t: Task, kind: StageKind | undefined, today: ISODate, tz: string): DueState {
  if (t.cancelledAt) return { tone: 'none', label: 'Dropped', rank: 9, kind: 'dropped', days: 0 };
  if (t.completedAt) {
    const on = dateOfTs(t.completedAt, tz);
    const ago = diffDays(today, on);
    const label = ago === 0 ? 'Done today' : ago > 0 && ago < 7 ? `Done ${WEEKDAYS_SHORT[weekday(on)]}` : `Done ${fmtDayMonth(on)}`;
    return { tone: 'ok', label, rank: 8, kind: 'done', days: 0 };
  }
  if (kind === 'client') {
    const days = Math.max(0, diffDays(today, dateOfTs(t.stageSince, tz)));
    return { tone: days >= 3 ? 'bad' : 'warn', label: days === 0 ? 'Sent today' : `Waiting ${days}d`, rank: days >= 3 ? 1 : 3, kind: 'waiting', days };
  }
  if (kind === 'scheduled' && t.publishAt) {
    const on = dateOfTs(t.publishAt, tz);
    return { tone: 'none', label: `${fmtWeekdayDay(on)} · ${fmtTime(timeOfTs(t.publishAt, tz))}`, rank: 7, kind: 'scheduled', days: 0 };
  }
  const late = diffDays(today, t.dueOn);
  if (late > 0) return { tone: 'bad', label: `${late} day${late === 1 ? '' : 's'} late`, rank: 0, kind: 'late', days: late };
  if (late === 0) return { tone: 'warn', label: t.dueTime ? fmtTime(t.dueTime) : 'Today', rank: 2, kind: 'today', days: 0 };
  const label = monthKey(t.dueOn) === monthKey(today) || diffDays(t.dueOn, today) < 14 ? fmtWeekdayDay(t.dueOn) : fmtDayMonth(t.dueOn);
  return { tone: 'none', label, rank: 5, kind: 'upcoming', days: 0 };
}

/** Is the task late: past its due date and still open. Finished work never shows urgency. */
export function isLate(t: Task, today: ISODate): boolean {
  return !t.completedAt && !t.cancelledAt && t.dueOn < today;
}

/** Days an open task has waited on the client, or null when it is not with the client. */
export function waitingDays(t: Task, kind: StageKind | undefined, today: ISODate, tz: string): number | null {
  if (kind !== 'client' || t.completedAt || t.cancelledAt) return null;
  return Math.max(0, diffDays(today, dateOfTs(t.stageSince, tz)));
}

/** The day a step falls on for planning: its planned day, or today once that day has passed and it is still to do. */
export function stepDay(step: TaskStep, t: Task, today: ISODate): ISODate {
  const planned = step.plannedOn ?? t.dueOn;
  return planned < today ? today : planned;
}

export function tomorrowOf(d: ISODate): ISODate {
  return addDays(d, 1);
}
