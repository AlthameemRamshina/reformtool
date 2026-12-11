/**
 * The timer on a task: start, pause, stop.
 *
 * A timer is not a record of its own. It is a state of a time entry (`TimeLog.timer`), so the
 * time it counts is the same entry the task's Time tab and the day's work report show. While it
 * runs, the entry's `minutes` hold what was settled before and the stretch since `since` is
 * counted on top, here and nowhere else. Pausing or stopping settles that stretch into `minutes`.
 *
 * A timer belongs to the day its entry is for. One left running overnight counts to the end of
 * that day and no further: nobody's forgotten timer grows for a week.
 */
import { endOfDayTs, type ISODate, type TS } from '@/lib/dates';
import type { ID, TimeLog } from './types';

/**
 * How the timer on an entry stands.
 *   running   counting, today
 *   paused    set aside today, to be picked up again
 *   left      still marked as running on a day that has passed: it counted to that day's end
 *   null      no timer: typed in, stopped, or paused on a day that is over
 */
export type TimerState = 'running' | 'paused' | 'left' | null;

export function timerState(l: Pick<TimeLog, 'date' | 'timer'>, today: ISODate): TimerState {
  if (!l.timer) return null;
  if (l.date >= today) return l.timer.state;
  return l.timer.state === 'running' ? 'left' : null;
}

/** Milliseconds the running stretch has lasted, never past the end of the entry's own day. 0 when nothing is running. */
function runMs(l: Pick<TimeLog, 'date' | 'timer'>, now: TS, tz: string): number {
  if (l.timer?.state !== 'running') return 0;
  const end = Math.min(Date.parse(now), Date.parse(endOfDayTs(l.date, tz)));
  return Math.max(0, end - Date.parse(l.timer.since));
}

/** The entry's time as it stands at this moment, in minutes: what stopping the timer now would keep. */
export function liveMinutes(l: Pick<TimeLog, 'date' | 'minutes' | 'timer'>, now: TS, tz: string): number {
  return l.minutes + Math.round(runMs(l, now, tz) / 60_000);
}

/** The same in seconds, for a clock that ticks. */
export function liveSeconds(l: Pick<TimeLog, 'date' | 'minutes' | 'timer'>, now: TS, tz: string): number {
  return l.minutes * 60 + Math.floor(runMs(l, now, tz) / 1000);
}

/** "0:42:07", "12:05:00". */
export function fmtStopwatch(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

export interface Timers {
  /** The viewer's entry for each task today that the timer acts on: the one with a timer going, else the latest. */
  mine: Map<ID, TimeLog>;
  /** The viewer's entries whose timer is running today. One, unless two windows started one each. */
  running: TimeLog[];
  /** The viewer's entries still marked as running on a day that has passed, oldest first. */
  left: TimeLog[];
  /** Other people's timers running today, by task: only the ones the viewer is handed. */
  others: Map<ID, TimeLog[]>;
}

const RANK: Record<string, number> = { running: 0, paused: 1 };

/** Every timer the viewer needs to know of, from the time entries they are handed. */
export function timersOf(logs: TimeLog[], me: ID, today: ISODate): Timers {
  const mine = new Map<ID, TimeLog>();
  const running: TimeLog[] = [];
  const left: TimeLog[] = [];
  const others = new Map<ID, TimeLog[]>();
  const better = (a: TimeLog, b: TimeLog) => {
    const ra = RANK[timerState(a, today) ?? ''] ?? 2;
    const rb = RANK[timerState(b, today) ?? ''] ?? 2;
    return ra !== rb ? ra < rb : a.at !== b.at ? a.at > b.at : a.id > b.id;
  };
  for (const l of logs) {
    const state = timerState(l, today);
    if (l.userId !== me) {
      if (state !== 'running') continue;
      const list = others.get(l.taskId);
      if (list) list.push(l);
      else others.set(l.taskId, [l]);
      continue;
    }
    if (state === 'left') left.push(l);
    if (l.date !== today) continue;
    if (state === 'running') running.push(l);
    const cur = mine.get(l.taskId);
    if (!cur || better(l, cur)) mine.set(l.taskId, l);
  }
  left.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { mine, running, left, others };
}
