/**
 * The timer on a task: start, pause, stop.
 *
 * It keeps no record of its own. Starting it puts a time entry on the person's day (or picks up
 * the one they already have for that task today) and marks it as running; pausing and stopping
 * settle the time counted into that entry. So the task's Time tab, the day's work report and
 * the timer are one record, and what a person corrects in their report is the timer's own time.
 *
 * One timer runs at a time: starting another pauses the first. The timer is for whoever has
 * the task now and the people helping on it (`mayRunTimer`); pausing and stopping are always
 * open to whoever's timer it is.
 */
import { canSeeTask, mayRunTimer } from '@/domain/access';
import { responsibleId } from '@/domain/tasks';
import { addSpan, DAY_END } from '@/domain/spans';
import { liveMinutes, timerState } from '@/domain/timer';
import type { ID, ISODate, Span, StageKind, Task, TimeLog } from '@/domain/types';
import { endOfDayTs, fmtDuration, timeOfTs } from '@/lib/dates';
import { act, type Ctx, type UserCtx } from '../ctx';

/** A person's report for a day, if it was handed in, says that the day's time has changed since. */
function markDay(c: Ctx, userId: ID, date: ISODate): void {
  const report = c.all('workReports').find((r) => r.userId === userId && r.date === date);
  if (report?.submittedAt) c.set('workReports', report.id, { changedAt: c.now });
}

/** The signed-in person's own day has changed. */
export function dayChanged(c: UserCtx, date: ISODate): void {
  markDay(c, c.me, date);
}

/**
 * The stretch a running timer has counted, by the clock: from when it was started to now, and
 * never past the end of its entry's day. Null when nothing is running or under a minute went by.
 */
export function runningStretch(l: Pick<TimeLog, 'date' | 'timer'>, now: string, tz: string): Span | null {
  if (l.timer?.state !== 'running') return null;
  const dayEnd = Date.parse(endOfDayTs(l.date, tz));
  const start = Date.parse(l.timer.since);
  const end = Math.min(Date.parse(now), dayEnd);
  if (!(end > start)) return null;
  const span = { from: timeOfTs(start, tz), to: end >= dayEnd ? DAY_END : timeOfTs(end, tz) };
  return span.from < span.to ? span : null;
}

/**
 * Put the stretch a timer has counted into its entry. Paused, it waits to be picked up again,
 * which only today's can be: a timer whose day is over is closed. Stopped, the timer is gone
 * and the entry is like any other; one that counted nothing and says nothing is not kept.
 */
function settle(c: Ctx, l: TimeLog, to: 'paused' | 'stopped'): TimeLog | null {
  const minutes = liveMinutes(l, c.now, c.tz);
  // The stretch that was counting is kept by the clock too: the day's report says when the work was done.
  const ran = runningStretch(l, c.now, c.tz);
  const when = ran ? { spans: addSpan(l.spans, ran) } : {};
  if (to === 'paused' && l.date === c.today) return c.set('timeLogs', l.id, { minutes, timer: { state: 'paused', since: c.now }, ...when });
  if (minutes === 0 && !l.note) {
    c.del('timeLogs', l.id);
    return null;
  }
  return c.set('timeLogs', l.id, { minutes, timer: null, ...when });
}

function stopped(c: Ctx, userId: ID, l: TimeLog, row: TimeLog | null): void {
  markDay(c, userId, l.date);
  if (row) c.add('taskEvents', { taskId: l.taskId, at: c.now, actorId: userId, kind: 'time', text: `${c.name(userId)} stopped the timer · ${fmtDuration(row.minutes)} ${l.date === c.today ? 'today' : `on ${l.date}`}` });
}

/**
 * Start timing a task, or pick its timer up again. Today's entry for the task is the one that
 * counts on; there is a new one only when the person has none yet today.
 */
export const startTimer = (taskId: ID) =>
  act((c: UserCtx): TimeLog => {
    const task = c.get('tasks', taskId, 'task');
    if (task.cancelledAt) c.invalid('This task was dropped, so there is nothing to time.');
    if (task.completedAt) c.invalid('This task is finished. Time spent on it since is logged by hand, from its Time tab.');
    c.check(mayRunTimer(c.acc, task, c.kindOf(task.stageId)), 'The timer is for whoever has the task now, and the people helping on it. Log the time by hand, or ask to be put on it.');

    const mine = c.all('timeLogs').filter((l) => l.userId === c.me);
    const here = mine.filter((l) => l.taskId === taskId && l.date === c.today).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1));
    const going = here.find((l) => l.timer?.state === 'running');
    if (going) return going;

    // One thing at a time: what else is running is paused, and a timer left on from a day that is over is closed at that day's end.
    for (const l of mine) {
      const state = timerState(l, c.today);
      if (state !== 'running' && state !== 'left') continue;
      settle(c, l, state === 'running' ? 'paused' : 'stopped');
      markDay(c, c.me, l.date);
    }

    const entry = here.find((l) => l.timer?.state === 'paused') ?? here[0];
    const row = entry ? c.set('timeLogs', entry.id, { timer: { state: 'running', since: c.now } }) : c.add('timeLogs', { taskId, userId: c.me, date: c.today, minutes: 0, note: '', at: c.now, timer: { state: 'running', since: c.now } });
    dayChanged(c, c.today);
    return row;
  });

function own(c: UserCtx, logId: ID): TimeLog {
  const l = c.get('timeLogs', logId, 'time entry');
  c.check(l.userId === c.me, 'A timer is paused or stopped by the person whose time it is.');
  return l;
}

/** Set a running timer aside. The time so far is kept on the entry, and Start picks it up again. */
export const pauseTimer = (logId: ID) =>
  act((c: UserCtx): TimeLog | null => {
    const l = own(c, logId);
    const state = timerState(l, c.today);
    if (state !== 'running' && state !== 'left') return l;
    const row = settle(c, l, state === 'running' ? 'paused' : 'stopped');
    dayChanged(c, l.date);
    return row;
  });

/**
 * Stop a timer, running or paused: the time it counted stays as an ordinary entry. Returns null
 * when there was under a minute and nothing written, so nothing was kept.
 */
export const stopTimer = (logId: ID) =>
  act((c: UserCtx): TimeLog | null => {
    const l = own(c, logId);
    if (!l.timer) return l;
    const row = settle(c, l, 'stopped');
    // The task's history is written by people who can still open it; the time is the person's own either way.
    const task = c.find('tasks', l.taskId);
    if (task && canSeeTask(c.acc, task)) stopped(c, c.me, l, row);
    else dayChanged(c, l.date);
    return row;
  });

/**
 * After a move: if the task is no longer the mover's to time (it is finished, or it is someone
 * else's turn now and they are not helping on it), their own timer on it is closed, running or
 * paused. The work has left their hands. Nobody else's timer is touched; their time is theirs
 * to settle.
 */
export function closeTimerAfterMove(c: Ctx, task: Task, kind: StageKind): void {
  const me = c.actor.id;
  if (!me) return;
  const stillTheirs = !task.cancelledAt && !task.completedAt && (responsibleId(task, kind) === me || task.helperIds.includes(me));
  if (stillTheirs) return;
  for (const l of c.all('timeLogs')) {
    if (l.userId !== me || l.taskId !== task.id) continue;
    const state = timerState(l, c.today);
    if (state === 'running' || state === 'paused') stopped(c, me, l, settle(c, l, 'stopped'));
  }
}
