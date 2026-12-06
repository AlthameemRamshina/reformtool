/**
 * Daily work reports. A person writes their own, for today or a day that has passed: the tasks
 * they worked on and for how long, anything that was on no task, and a remark. The time on
 * tasks is saved as time logs, the same entries the task's Time tab shows, so the hours on a
 * task and the hours in a report are one record. Nobody writes or changes another person's.
 */
import { mayLogTime } from '@/domain/access';
import { DAY_LIMIT_MIN } from '@/domain/reports';
import type { ID, ISODate, OtherWork, WorkReport } from '@/domain/types';
import { fmtDuration, isISODate } from '@/lib/dates';
import { newId } from '@/lib/util';
import { act, type UserCtx } from '../ctx';

export interface ReportLineInput {
  /** The time entry this line already is. Absent for a line being added. */
  id?: ID;
  taskId: ID;
  minutes: number;
  note?: string;
}

export interface ReportInput {
  lines: ReportLineInput[];
  other: Array<{ id?: ID; what: string; minutes: number; note?: string }>;
  remarks?: string;
}

const whole = (minutes: number) => Math.round(minutes);

/**
 * Save a day's report, as a draft or handed in. The lines given are the whole of the day's
 * time on tasks: an entry of that day which is not among them is removed. All of it is saved
 * or none of it. A report that was handed in stays handed in; changing it afterwards is
 * allowed and is marked on it.
 */
export const saveReport = (date: ISODate, input: ReportInput, opts: { submit?: boolean } = {}) =>
  act((c: UserCtx): WorkReport => {
    if (!isISODate(date)) c.invalid('Choose the day.');
    if (date > c.today) c.invalid('A report cannot be written for a day that has not happened.');

    const existing = c.all('timeLogs').filter((l) => l.userId === c.me && l.date === date);
    const byId = new Map(existing.map((l) => [l.id, l]));
    const kept = new Set<ID>();
    let total = 0;
    for (const line of input.lines) {
      if (!(line.minutes > 0) || line.minutes > DAY_LIMIT_MIN) c.invalid('Enter the time spent on each task, up to 24 hours.');
      total += whole(line.minutes);
      if (line.id) {
        if (!byId.has(line.id) || kept.has(line.id)) c.conflict('This day’s time has changed since you opened it. It has been brought up to date: check it and save again.');
        kept.add(line.id);
      }
    }
    const other: OtherWork[] = input.other.map((o) => {
      const what = o.what.trim();
      if (!what) c.invalid('Say what the other work was.');
      if (!(o.minutes > 0) || o.minutes > DAY_LIMIT_MIN) c.invalid(`Enter the time spent on “${what}”, up to 24 hours.`);
      total += whole(o.minutes);
      return { id: o.id ?? newId('ow'), what, minutes: whole(o.minutes), note: (o.note ?? '').trim() };
    });
    if (total > DAY_LIMIT_MIN) c.invalid(`A day has 24 hours, and this adds up to ${fmtDuration(total)}.`);
    const remarks = (input.remarks ?? '').trim();
    if (opts.submit && input.lines.length + other.length === 0 && !remarks) c.invalid('There is nothing to hand in yet. Add the work you did, or a remark.');

    // ---- the day's time on tasks
    let changed = false;
    for (const l of existing) {
      if (kept.has(l.id)) continue;
      c.del('timeLogs', l.id);
      changed = true;
    }
    for (const line of input.lines) {
      const minutes = whole(line.minutes);
      const note = (line.note ?? '').trim();
      const was = line.id ? byId.get(line.id) : undefined;
      if (was && was.taskId === line.taskId && was.minutes === minutes && was.note === note) continue;
      // A line that is new or different has to be one the person may log today: they may have left the task since.
      const task = c.get('tasks', line.taskId, 'task');
      c.check(mayLogTime(c.acc, task), `You can report time on tasks you are on, and “${task.title}” is not one of them now. Add it under other work, or ask to be made a helper on it.`);
      if (was) c.set('timeLogs', was.id, { taskId: line.taskId, minutes, note });
      else {
        c.add('timeLogs', { taskId: line.taskId, userId: c.me, date, minutes, note, at: c.now });
        c.add('taskEvents', { taskId: line.taskId, at: c.now, actorId: c.me, kind: 'time', text: `${c.name(c.me)} logged ${minutes} min` });
      }
      changed = true;
    }

    // ---- the report itself
    const report = c.all('workReports').find((r) => r.userId === c.me && r.date === date);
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
