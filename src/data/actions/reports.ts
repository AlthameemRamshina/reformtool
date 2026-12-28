/**
 * Daily work reports. A person writes their own, for today or a day that has passed: the tasks
 * they worked on and for how long, anything that was on no task, and a remark. The time on
 * tasks is saved as time logs, the same entries the task's Time tab shows, so the hours on a
 * task and the hours in a report are one record. Nobody writes or changes another person's.
 */
import { mayLogTime } from '@/domain/access';
import { DAY_LIMIT_MIN } from '@/domain/reports';
import { addSpan, cleanSpans, DAY_END, isHHMM, sameSpans, spanMinutes } from '@/domain/spans';
import { liveMinutes, timerState } from '@/domain/timer';
import type { ID, ISODate, OtherWork, Span, WorkReport } from '@/domain/types';
import { fmtDuration, hhmm, isISODate, minutesOf, timeOfTs } from '@/lib/dates';
import { newId } from '@/lib/util';
import { act, type UserCtx } from '../ctx';

export interface ReportLineInput {
  /** The time entry this line already is. Absent for a line being added. */
  id?: ID;
  taskId: ID;
  minutes: number;
  note?: string;
  /** When in the day, by the clock. Left out, the entry keeps the stretches it has; given, these are its stretches (none takes them away). */
  spans?: Span[];
}

export interface ReportInput {
  lines: ReportLineInput[];
  other: Array<{ id?: ID; what: string; minutes: number; note?: string; spans?: Span[] }>;
  remarks?: string;
}

const whole = (minutes: number) => Math.round(minutes);

/** Stretches typed into a report, as they are kept. Each has to be a real one: a start, and an end after it. */
function typedSpans(c: UserCtx, spans: Span[] | undefined, what: string): Span[] | undefined {
  if (spans === undefined) return undefined;
  for (const s of spans) {
    if (!isHHMM(s.from) || !isHHMM(s.to)) c.invalid(`Enter both times for “${what}”: when you started and when you stopped.`);
    if (!(spanMinutes(s) > 0)) c.invalid(`“${what}”: the time you stopped is after the time you started.`);
  }
  return cleanSpans(spans);
}

/**
 * Save a day's report, as a draft or handed in. The lines given are the whole of the day's
 * time on tasks: an entry of that day which is not among them is removed. All of it is saved
 * or none of it. A report that was handed in stays handed in; changing it afterwards is
 * allowed and is marked on it.
 *
 * A line whose timer is running keeps its own time: only its remark can change until the timer
 * is paused or stopped, and a day is not handed in while one is still counting. A timer left on
 * from a day that is over is closed by saving that day, at the time the line says.
 */
export const saveReport = (date: ISODate, input: ReportInput, opts: { submit?: boolean } = {}) =>
  act((c: UserCtx): WorkReport => {
    if (!isISODate(date)) c.invalid('Choose the day.');
    if (date > c.today) c.invalid('A report cannot be written for a day that has not happened.');

    const existing = c.all('timeLogs').filter((l) => l.userId === c.me && l.date === date);
    const byId = new Map(existing.map((l) => [l.id, l]));
    const kept = new Set<ID>();
    let total = 0;
    const running = (id: ID | undefined) => {
      const l = id ? byId.get(id) : undefined;
      return l && timerState(l, c.today) === 'running' ? l : undefined;
    };
    for (const line of input.lines) {
      if (line.id) {
        if (!byId.has(line.id) || kept.has(line.id)) c.conflict('This day’s time has changed since you opened it. It has been brought up to date: check it and save again.');
        kept.add(line.id);
      }
      const going = running(line.id);
      if (!going && (!(line.minutes > 0) || line.minutes > DAY_LIMIT_MIN)) c.invalid('Enter the time spent on each task, up to 24 hours.');
      total += going ? liveMinutes(going, c.now, c.tz) : whole(line.minutes);
    }
    const other: OtherWork[] = input.other.map((o) => {
      const what = o.what.trim();
      if (!what) c.invalid('Say what the other work was.');
      if (!(o.minutes > 0) || o.minutes > DAY_LIMIT_MIN) c.invalid(`Enter the time spent on “${what}”, up to 24 hours.`);
      total += whole(o.minutes);
      const spans = typedSpans(c, o.spans, what) ?? [];
      return { id: o.id ?? newId('ow'), what, minutes: whole(o.minutes), note: (o.note ?? '').trim(), ...(spans.length ? { spans } : {}) };
    });
    if (total > DAY_LIMIT_MIN) c.invalid(`A day has 24 hours, and this adds up to ${fmtDuration(total)}.`);
    const remarks = (input.remarks ?? '').trim();
    if (opts.submit && input.lines.length + other.length === 0 && !remarks) c.invalid('There is nothing to hand in yet. Add the work you did, or a remark.');
    const report = c.all('workReports').find((r) => r.userId === c.me && r.date === date);
    if (opts.submit && !report?.submittedAt) {
      const going = input.lines.map((l) => running(l.id)).find((l) => l != null);
      if (going) c.invalid(`The timer is still running on “${c.find('tasks', going.taskId)?.title ?? 'a task'}”. Pause or stop it, then hand the report in.`);
    }

    // ---- the day's time on tasks
    let changed = false;
    for (const l of existing) {
      if (kept.has(l.id)) continue;
      c.del('timeLogs', l.id);
      changed = true;
    }
    for (const line of input.lines) {
      const note = (line.note ?? '').trim();
      const was = line.id ? byId.get(line.id) : undefined;
      if (was && running(was.id)) {
        if (was.note !== note) {
          c.set('timeLogs', was.id, { note });
          changed = true;
        }
        continue;
      }
      const minutes = whole(line.minutes);
      const typed = typedSpans(c, line.spans, c.find('tasks', line.taskId)?.title ?? 'a task');
      // A timer still marked on an entry whose day is over is closed here: the line's time is what the person says it was.
      const closes = was?.timer != null && timerState(was, c.today) !== 'paused';
      // When it was: what was typed here, or what the entry has. A timer closed here ran from when it was started for as long as the line's time leaves it.
      let spans = typed ?? cleanSpans(was?.spans);
      if (!typed && closes && was?.timer?.state === 'running' && minutes > was.minutes) {
        const from = timeOfTs(was.timer.since, c.tz);
        const until = minutesOf(from) + (minutes - was.minutes);
        spans = addSpan(spans, { from, to: until >= 24 * 60 ? DAY_END : hhmm(until) });
      }
      if (was && was.taskId === line.taskId && was.minutes === minutes && was.note === note && sameSpans(was.spans, spans) && !closes) continue;
      // Putting time on a task, new or moved from another, takes being on it today. An entry of one's own stays one's own to correct.
      if (!was || was.taskId !== line.taskId) {
        const task = c.get('tasks', line.taskId, 'task');
        c.check(mayLogTime(c.acc, task), `You can report time on tasks you are on, and “${task.title}” is not one of them now. Add it under other work, or ask to be made a helper on it.`);
      }
      if (was) c.set('timeLogs', was.id, { taskId: line.taskId, minutes, note, ...(spans.length || was.spans ? { spans } : {}), ...(closes ? { timer: null } : {}) });
      else {
        c.add('timeLogs', { taskId: line.taskId, userId: c.me, date, minutes, note, at: c.now, ...(spans.length ? { spans } : {}) });
        c.add('taskEvents', { taskId: line.taskId, at: c.now, actorId: c.me, kind: 'time', text: `${c.name(c.me)} logged ${minutes} min` });
      }
      changed = true;
    }

    // ---- the report itself
    if (!report) {
      return c.add('workReports', { userId: c.me, date, other, remarks, submittedAt: opts.submit ? c.now : null, changedAt: null, createdAt: c.now });
    }
    if (report.remarks !== remarks || JSON.stringify(report.other) !== JSON.stringify(other)) changed = true;
    const handingIn = !report.submittedAt && !!opts.submit;
    if (!changed && !handingIn) return report;
    return c.set('workReports', report.id, {
      other,
      remarks,
      submittedAt: report.submittedAt ?? (opts.submit ? c.now : null),
      changedAt: report.submittedAt && changed ? c.now : report.changedAt,
    });
  });
