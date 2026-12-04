/**
 * Capacity and load: who has the hours.
 *
 * A person's load on a day is the steps they own that fall on it, plus any shoot they are
 * crew on. A step that was planned for a day now gone, and is still to do, has not
 * vanished: it sits on today. Capacity is the person's working minutes for the weekday,
 * nothing on a holiday or a day of leave, and half on a half day of leave.
 */
import { dateOfTs, minutesOf, weekday, type ISODate } from '@/lib/dates';
import type { ID, Member, Shoot, StageKind, Task } from './types';

export interface CapacityCtx {
  /** Minutes per weekday, Sunday first, for anyone without their own. */
  defaults: number[];
  holidays: Set<ISODate>;
  /** userId → date → share of the day on approved leave (0.5 or 1). */
  leave: Map<ID, Map<ISODate, number>>;
}

export type CapReason = 'work' | 'off' | 'holiday' | 'leave' | 'half_leave' | 'not_here';

export interface DayCapacity {
  minutes: number;
  reason: CapReason;
}

export function capacityOn(m: Member, date: ISODate, ctx: CapacityCtx): DayCapacity {
  if (date < m.joinedOn || (m.leftOn && date > m.leftOn)) return { minutes: 0, reason: 'not_here' };
  const base = (m.capacity ?? ctx.defaults)[weekday(date)] ?? 0;
  if (base <= 0) return { minutes: 0, reason: 'off' };
  if (ctx.holidays.has(date)) return { minutes: 0, reason: 'holiday' };
  const away = ctx.leave.get(m.userId)?.get(date) ?? 0;
  if (away >= 1) return { minutes: 0, reason: 'leave' };
  if (away > 0) return { minutes: Math.round(base * (1 - away)), reason: 'half_leave' };
  return { minutes: base, reason: 'work' };
}

export interface LoadItem {
  key: string;
  taskId: ID | null;
  shootId: ID | null;
  stageId: ID | null;
  boardId: ID | null;
  clientId: ID | null;
  title: string;
  type: string;
  minutes: number;
  /** planned = still to do on its day · late = to do, rolled from an earlier day · done = finished that day */
  state: 'planned' | 'late' | 'done';
  dueOn: ISODate | null;
}

export interface DayLoad {
  /** Everything on the day: done and still to do. */
  minutes: number;
  /** The part still to do. */
  openMinutes: number;
  items: LoadItem[];
}

/**
 * One person's load, day by day, between two dates.
 *
 * - A finished step counts on the day it was finished.
 * - An unfinished step counts on its planned day, or on today if that day has passed.
 * - A step of a task that is dropped, or already finished overall, counts nowhere.
 * - Waiting on the client is nobody's load: the client step counts only its small fixed
 *   time (sending the link), on the day it is planned.
 */
export function loadFor(userId: ID, tasks: Iterable<Task>, shoots: Iterable<Shoot>, from: ISODate, to: ISODate, today: ISODate, tz: string): Map<ISODate, DayLoad> {
  const out = new Map<ISODate, DayLoad>();
  const add = (date: ISODate, item: LoadItem) => {
    if (date < from || date > to) return;
    let d = out.get(date);
    if (!d) out.set(date, (d = { minutes: 0, openMinutes: 0, items: [] }));
    d.items.push(item);
    d.minutes += item.minutes;
    if (item.state !== 'done') d.openMinutes += item.minutes;
  };
  for (const t of tasks) {
    if (t.cancelledAt) continue;
    for (const s of t.steps) {
      if (s.userId !== userId || s.estimateMin <= 0) continue;
      const base = { key: `${t.id}:${s.stageId}`, taskId: t.id, shootId: null, stageId: s.stageId, boardId: t.boardId, clientId: t.clientId, title: t.title, type: t.type, minutes: s.estimateMin, dueOn: t.dueOn };
      if (s.doneAt) {
        add(dateOfTs(s.doneAt, tz), { ...base, state: 'done' });
      } else if (!t.completedAt) {
        const planned = s.plannedOn ?? t.dueOn;
        if (planned < today) add(today, { ...base, state: 'late' });
        else add(planned, { ...base, state: 'planned' });
      }
    }
  }
  for (const sh of shoots) {
    if (sh.status === 'cancelled' || !sh.crewIds.includes(userId)) continue;
    const minutes = Math.max(0, minutesOf(sh.end) - minutesOf(sh.start));
    add(sh.date, { key: `shoot:${sh.id}`, taskId: null, shootId: sh.id, stageId: null, boardId: null, clientId: sh.clientId, title: sh.title, type: 'Shoot', minutes, state: sh.status === 'done' ? 'done' : 'planned', dueOn: sh.date });
  }
  return out;
}

export type LoadTone = 'free' | 'fine' | 'tight' | 'over';

/** fine under 90%, tight from 90% up to full, over once it passes capacity. */
export function loadTone(minutes: number, capacity: number): LoadTone {
  if (minutes <= 0) return 'free';
  if (capacity <= 0) return 'over';
  if (minutes > capacity) return 'over';
  return minutes / capacity >= 0.9 ? 'tight' : 'fine';
}

/** Does adding `minutes` fit: "Fits", "Tight" (ends within 10% of full) or "Over". */
export function fitOf(current: number, add: number, capacity: number): 'fits' | 'tight' | 'over' {
  const total = current + add;
  if (capacity <= 0 || total > capacity) return 'over';
  return total / capacity >= 0.9 ? 'tight' : 'fits';
}

// ---------- auto-balance

export interface BalanceMove {
  taskId: ID;
  stageId: ID;
  minutes: number;
  title: string;
  fromUserId: ID;
  toUserId: ID;
  fromDay: ISODate;
  toDay: ISODate;
  why: string;
}

export interface BalanceInput {
  members: Member[];
  tasks: Task[];
  shoots: Shoot[];
  days: ISODate[];
  today: ISODate;
  tz: string;
  ctx: CapacityCtx;
  kindOf: (stageId: ID) => StageKind | undefined;
  nameOf: (userId: ID) => string;
}

/**
 * Proposes moves for everyone who is over capacity on a day in range. It only proposes:
 * a person approves each move.
 *
 * For each overloaded day, smallest work with the most slack goes first. A step is moved
 *   1. to a later day of the same person, if one has room on or before the task's due date;
 *   2. otherwise to someone on the same board with the most free time that day, who is not
 *      already on the task (a reviewer does not review their own work).
 * Work due that day with nobody free to take it is left where it is.
 */
export function proposeBalance(input: BalanceInput): BalanceMove[] {
  const { members, tasks, shoots, days, today, tz, ctx } = input;
  if (days.length === 0) return [];
  const from = days[0];
  const to = days[days.length - 1];
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const active = members.filter((m) => m.status === 'active');
  // Running totals of load, updated as moves are proposed so two moves never fill the same gap.
  const load = new Map<ID, Map<ISODate, number>>();
  const itemsOf = new Map<ID, Map<ISODate, LoadItem[]>>();
  for (const m of active) {
    const byDay = loadFor(m.userId, tasks, shoots, from, to, today, tz);
    load.set(m.userId, new Map([...byDay].map(([d, l]) => [d, l.minutes])));
    itemsOf.set(m.userId, new Map([...byDay].map(([d, l]) => [d, l.items])));
  }
  const used = (u: ID, d: ISODate) => load.get(u)?.get(d) ?? 0;
  const bump = (u: ID, d: ISODate, n: number) => {
    const m = load.get(u) ?? new Map<ISODate, number>();
    m.set(d, (m.get(d) ?? 0) + n);
    load.set(u, m);
  };
  const capOf = (m: Member, d: ISODate) => capacityOn(m, d, ctx).minutes;

  const moves: BalanceMove[] = [];
  for (const day of days) {
    if (day < today) continue;
    for (const m of active) {
      const cap = capOf(m, day);
      if (used(m.userId, day) <= cap) continue;
      const candidates = (itemsOf.get(m.userId)?.get(day) ?? [])
        .filter((it) => it.taskId && it.state !== 'done')
        .map((it) => ({ it, task: taskById.get(it.taskId!)! }))
        .filter((x) => x.task)
        // most slack first, then the smallest piece of work
        .sort((a, b) => (a.task.dueOn > b.task.dueOn ? -1 : a.task.dueOn < b.task.dueOn ? 1 : a.it.minutes - b.it.minutes));
      for (const { it, task } of candidates) {
        if (used(m.userId, day) <= cap) break;
        // 1. a later day of their own, before the deadline
        const later = days.find((d) => d > day && d <= task.dueOn && used(m.userId, d) + it.minutes <= capOf(m, d));
        if (later) {
          moves.push({ taskId: task.id, stageId: it.stageId!, minutes: it.minutes, title: task.title, fromUserId: m.userId, toUserId: m.userId, fromDay: day, toDay: later, why: `${input.nameOf(m.userId)} has room that day and it is not due until then` });
          bump(m.userId, day, -it.minutes);
          bump(m.userId, later, it.minutes);
          continue;
        }
        // 2. someone on the same board with the most room today
        const onTask = new Set(task.steps.map((s) => s.userId).filter(Boolean) as ID[]);
        const other = active
          .filter((o) => o.userId !== m.userId && !onTask.has(o.userId) && o.boardIds.includes(task.boardId))
          .map((o) => ({ o, free: capOf(o, day) - used(o.userId, day) }))
          .filter((x) => x.free >= it.minutes)
          .sort((a, b) => b.free - a.free)[0];
        if (other) {
          moves.push({ taskId: task.id, stageId: it.stageId!, minutes: it.minutes, title: task.title, fromUserId: m.userId, toUserId: other.o.userId, fromDay: day, toDay: day, why: `${input.nameOf(other.o.userId)} is on the same board and has the most free time` });
          bump(m.userId, day, -it.minutes);
          bump(other.o.userId, day, it.minutes);
        }
      }
    }
  }
  return moves;
}

export function isWaitingKind(kind: StageKind | undefined): boolean {
  return kind === 'client';
}
