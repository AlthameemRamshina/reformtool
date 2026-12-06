import { describe, expect, it } from 'vitest';
import { blankDay, lateWords, periodEnd, periodLabel, periodStart, reportDay, reportDays, reportPeriods } from './reports';
import type { TimeLog, WorkReport } from './types';

const TZ = 'Asia/Kolkata';
const log = (id: string, userId: string, date: string, taskId: string, minutes: number, at = `${date}T06:00:00.000Z`): TimeLog => ({ id, tenantId: 't', taskId, userId, date, minutes, note: '', at });
const report = (id: string, userId: string, date: string, over: Partial<WorkReport> = {}): WorkReport => ({ id, tenantId: 't', userId, date, other: [], remarks: '', submittedAt: `${date}T12:40:00.000Z`, changedAt: null, createdAt: `${date}T12:00:00.000Z`, ...over });

const LOGS = [
  log('l1', 'u_a', '2026-12-01', 'tk_1', 90),
  log('l2', 'u_a', '2026-12-01', 'tk_2', 45, '2026-12-01T05:00:00.000Z'),
  log('l3', 'u_a', '2026-12-01', 'tk_1', 30, '2026-12-01T09:00:00.000Z'),
  log('l4', 'u_a', '2026-12-02', 'tk_3', 60),
  log('l5', 'u_b', '2026-12-01', 'tk_1', 120),
  log('l6', 'u_a', '2026-11-27', 'tk_9', 15),
];
const REPORTS = [
  report('r1', 'u_a', '2026-12-01', { other: [{ id: 'o1', what: 'Client call', minutes: 30, note: '' }], remarks: 'Fonts are late.' }),
  // Handed in the next morning.
  report('r2', 'u_b', '2026-12-01', { submittedAt: '2026-12-02T04:10:00.000Z' }),
  // A draft: its writer's alone.
  report('r3', 'u_a', '2026-12-02', { submittedAt: null }),
];
const input = { reports: REPORTS, logs: LOGS, me: 'u_a', tz: TZ };

describe('a day of work', () => {
  it('adds the time on tasks to what was on no task, and counts each task once', () => {
    const d = reportDay(input, 'u_a', '2026-12-01');
    expect(d.lines.map((l) => l.id)).toEqual(['l2', 'l1', 'l3']); // in the order they were logged
    expect([d.taskMinutes, d.otherMinutes, d.minutes]).toEqual([165, 30, 195]);
    expect(d.tasks).toBe(2);
    expect(d.state).toBe('submitted');
    expect(d.lateDays).toBe(0);
  });

  it('says how many days after the day a report came in, by the workspace’s own clock', () => {
    expect(reportDay(input, 'u_b', '2026-12-01').lateDays).toBe(1);
    // 18:40 UTC on the 1st is already the 2nd in Kozhikode.
    const late = reportDay({ ...input, reports: [report('x', 'u_b', '2026-12-01', { submittedAt: '2026-12-01T18:40:00.000Z' })] }, 'u_b', '2026-12-01');
    expect(late.lateDays).toBe(1);
    expect([lateWords(0), lateWords(1), lateWords(3), lateWords(null)]).toEqual(['On the day', '1 day later', '3 days later', 'Not handed in']);
  });

  it('a draft is a draft to its writer and nothing to anyone else', () => {
    expect(reportDay(input, 'u_a', '2026-12-02').state).toBe('draft');
    expect(reportDay({ ...input, me: 'u_boss' }, 'u_a', '2026-12-02').state).toBe('none');
    expect(reportDay(input, 'u_a', '2026-11-30')).toMatchObject({ report: null, lines: [], minutes: 0, state: 'none', lateDays: null });
  });

  it('lists every person and day that has a report or time, newest first, inside the range', () => {
    const days = reportDays({ ...input, range: { from: '2026-12-01', to: '2026-12-02' } });
    expect(days.map((d) => `${d.date} ${d.userId} ${d.state}`)).toEqual(['2026-12-02 u_a draft', '2026-12-01 u_a submitted', '2026-12-01 u_b submitted']);
    const one = reportDays({ ...input, range: { from: '2026-11-01', to: '2026-12-31' }, userIds: new Set(['u_b']) });
    expect(one.map((d) => d.userId)).toEqual(['u_b']);
    // Time with no report at all is still a day: it is what was not handed in.
    expect(reportDays({ ...input, range: { from: '2026-11-27', to: '2026-11-27' } })[0]).toMatchObject({ userId: 'u_a', state: 'none', minutes: 15, report: null });
  });
});

describe('by week and by month', () => {
  it('a week starts on Monday and a month on its first day', () => {
    expect(periodStart('2026-12-02', 'day')).toBe('2026-12-02');
    expect([periodStart('2026-12-02', 'week'), periodEnd('2026-11-30', 'week')]).toEqual(['2026-11-30', '2026-12-06']);
    expect([periodStart('2026-12-02', 'month'), periodEnd('2026-12-01', 'month')]).toEqual(['2026-12-01', '2026-12-31']);
    expect(periodLabel('2026-11-30', 'week')).toBe('30 Nov to 6 Dec 2026');
    expect(periodLabel('2026-12-01', 'month')).toBe('December 2026');
  });

  it('gathers a person’s days, counting a task once across them', () => {
    const days = reportDays({ ...input, range: { from: '2026-11-01', to: '2026-12-31' } });
    const weeks = reportPeriods(days, 'week');
    expect(weeks.map((w) => `${w.start} ${w.userId}`)).toEqual(['2026-11-30 u_a', '2026-11-30 u_b', '2026-11-23 u_a']);
    const mine = weeks[0]!;
    expect(mine).toMatchObject({ end: '2026-12-06', handedIn: 1, open: 1, taskMinutes: 225, otherMinutes: 30, minutes: 255, tasks: 3 });
    expect(mine.days.map((d) => d.date)).toEqual(['2026-12-02', '2026-12-01']);
    expect(mine.lastSubmittedAt).toBe('2026-12-01T12:40:00.000Z');
    // The week of 23 November has time and nothing handed in.
    expect(weeks[2]).toMatchObject({ handedIn: 0, open: 1, minutes: 15 });

    const months = reportPeriods(days, 'month');
    expect(months.map((m) => `${m.start} ${m.userId} ${m.minutes}`)).toEqual(['2026-12-01 u_a 255', '2026-12-01 u_b 120', '2026-11-01 u_a 15']);
    // By day a period is the day itself.
    expect(reportPeriods(days, 'day')).toHaveLength(days.length);
  });

  it('a day that was owed a report and has nothing counts as not handed in', () => {
    const days = [...reportDays({ ...input, range: { from: '2026-12-01', to: '2026-12-02' }, userIds: new Set(['u_b']) }), blankDay('u_b', '2026-12-02')];
    expect(reportPeriods(days, 'week')[0]).toMatchObject({ handedIn: 1, open: 1, minutes: 120 });
  });
});
