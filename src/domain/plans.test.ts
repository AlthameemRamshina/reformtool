import { describe, expect, it } from 'vitest';
import { dateOfTs, timeOfTs, weekday } from '@/lib/dates';
import {
  buildSteps,
  coverage,
  daysToRenewal,
  isWorkingDay,
  linesIn,
  monthsDue,
  onOrAfter,
  onOrBefore,
  planFor,
  planLoad,
  plannedCount,
  proposeMonth,
  retainerState,
  rhythmLabel,
  runsOn,
  unitDueDates,
  workingDays,
  workingDaysBefore,
  workStages,
  type ProposeInput,
  type WorkCalendar,
} from './plans';
import { at, designStages, mkClient, mkLine, mkRetainer, mkStage, mkVersion, TZ } from './testkit';
import type { Stage, Task } from './types';

// Sundays off, and one holiday on Tuesday 10 November 2026.
const cal: WorkCalendar = { off: new Set([0]), holidays: new Set(['2026-11-10']) };
const NOV = ['02', '03', '04', '05', '06', '07', '09', '11', '12', '13', '14', '16', '17', '18', '19', '20', '21', '23', '24', '25', '26', '27', '28', '30'].map((d) => `2026-11-${d}`);

const design = designStages('b_design');
const social: Stage[] = [
  mkStage('x_todo', 'todo', 0, { boardId: 'b_social' }),
  mkStage('x_write', 'active', 1, { boardId: 'b_social', main: true }),
  mkStage('x_review', 'review', 2, { boardId: 'b_social', estimateMin: 10 }),
  mkStage('x_sched', 'scheduled', 3, { boardId: 'b_social' }),
  mkStage('x_done', 'done', 4, { boardId: 'b_social' }),
];
const plain: Stage[] = [mkStage('p_todo', 'todo', 0, { boardId: 'b_plain' }), mkStage('p_work', 'active', 1, { boardId: 'b_plain', main: true }), mkStage('p_done', 'done', 2, { boardId: 'b_plain' })];
const stagesOf = (boardId: string): Stage[] => (boardId === 'b_design' ? design : boardId === 'b_social' ? social : boardId === 'b_plain' ? plain : []);

describe('working days', () => {
  it('leaves out the weekly off and holidays', () => {
    expect(workingDays('2026-11-01', '2026-11-30', cal)).toEqual(NOV);
    expect(workingDays('2026-11-08', '2026-11-08', cal)).toEqual([]); // a Sunday
    expect(workingDays('2026-11-30', '2026-11-01', cal)).toEqual([]);
    expect(isWorkingDay('2026-11-10', cal)).toBe(false);
    expect(isWorkingDay('2026-11-07', cal)).toBe(true); // Saturday is worked here
    expect(isWorkingDay('2026-11-01', cal)).toBe(false);
  });

  it('moves a day off to the nearest working day', () => {
    expect(onOrBefore('2026-11-01', cal)).toBe('2026-10-31');
    expect(onOrBefore('2026-11-10', cal)).toBe('2026-11-09');
    expect(onOrBefore('2026-11-11', cal)).toBe('2026-11-11');
    expect(onOrAfter('2026-11-01', cal)).toBe('2026-11-02');
    expect(onOrAfter('2026-11-10', cal)).toBe('2026-11-11');
    expect(onOrAfter('2026-11-11', cal)).toBe('2026-11-11');
  });

  it('counts back in working days', () => {
    expect(workingDaysBefore('2026-11-11', 0, cal)).toBe('2026-11-11');
    expect(workingDaysBefore('2026-11-11', 1, cal)).toBe('2026-11-09'); // over the holiday
    expect(workingDaysBefore('2026-11-09', 1, cal)).toBe('2026-11-07'); // over the Sunday
    expect(workingDaysBefore('2026-11-11', 3, cal)).toBe('2026-11-06');
    expect(workingDaysBefore('2026-11-08', 0, cal)).toBe('2026-11-07'); // a day off is moved back first
  });
});

describe('retainers', () => {
  const r = mkRetainer({ startOn: '2026-10-01', endOn: '2027-03-31' });

  it('names the state a retainer is in', () => {
    expect(retainerState(r, '2026-09-30')).toBe('upcoming');
    expect(retainerState(r, '2026-10-01')).toBe('active');
    expect(retainerState(r, '2027-03-31')).toBe('active');
    expect(retainerState(r, '2027-04-01')).toBe('lapsed');
    expect(retainerState({ ...r, status: 'ended', endedOn: '2026-11-15' }, '2026-11-01')).toBe('ended');
    expect(retainerState({ ...r, status: 'ended', endedOn: '2026-11-15' }, '2027-06-01')).toBe('ended');
  });

  it('is paused on every day of a pause, first and last included', () => {
    const p = { ...r, pauses: [{ from: '2026-11-10', to: '2026-11-20', reason: 'Client travelling' }] };
    expect(retainerState(p, '2026-11-09')).toBe('active');
    expect(retainerState(p, '2026-11-10')).toBe('paused');
    expect(retainerState(p, '2026-11-20')).toBe('paused');
    expect(retainerState(p, '2026-11-21')).toBe('active');
    expect(runsOn(p, '2026-11-09')).toBe(true);
    expect(runsOn(p, '2026-11-10')).toBe(false);
    expect(runsOn(p, '2026-11-20')).toBe(false);
    expect(runsOn(p, '2026-11-21')).toBe(true);
  });

  it('stays paused until someone ends an open pause', () => {
    const p = { ...r, pauses: [{ from: '2026-11-10', to: null, reason: '' }] };
    expect(runsOn(p, '2026-11-09')).toBe(true);
    expect(runsOn(p, '2026-12-25')).toBe(false);
    expect(retainerState(p, '2026-12-25')).toBe('paused');
    // A lapsed retainer reads as lapsed even with a pause still open.
    expect(retainerState(p, '2027-04-01')).toBe('lapsed');
  });

  it('runs only inside its dates, and not after it is ended', () => {
    expect(runsOn(r, '2026-09-30')).toBe(false);
    expect(runsOn(r, '2026-10-01')).toBe(true);
    expect(runsOn(r, '2027-03-31')).toBe(true);
    expect(runsOn(r, '2027-04-01')).toBe(false);
    const ended = { ...r, status: 'ended' as const, endedOn: '2026-11-15' };
    expect(runsOn(ended, '2026-11-15')).toBe(true);
    expect(runsOn(ended, '2026-11-16')).toBe(false);
  });

  it('counts the days to renewal, negative once lapsed', () => {
    expect(daysToRenewal(r, '2026-12-02')).toBe(119);
    expect(daysToRenewal(r, '2027-03-31')).toBe(0);
    expect(daysToRenewal(r, '2027-04-10')).toBe(-10);
    expect(daysToRenewal({ ...r, status: 'ended', endedOn: '2026-11-15' }, '2026-12-02')).toBeNull();
  });

  it('lists the months that should have tasks by today', () => {
    expect(monthsDue(r, '2026-09-30')).toEqual([]);
    expect(monthsDue(r, '2026-10-01')).toEqual(['2026-10']);
    expect(monthsDue(r, '2026-12-02')).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(monthsDue(r, '2027-01-05')).toEqual(['2026-10', '2026-11', '2026-12', '2027-01']);
    // Lapsed: nothing after its last month until it is renewed.
    expect(monthsDue(r, '2027-06-01')).toEqual(['2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03']);
    expect(monthsDue({ ...r, status: 'ended', endedOn: '2026-11-15' }, '2026-12-02')).toEqual(['2026-10', '2026-11']);
  });
});

describe('what a month owes', () => {
  const line = mkLine('L1', { count: 12 });

  it('covers a whole month the retainer runs through', () => {
    const cov = coverage(mkRetainer(), '2026-11', cal);
    expect(cov.days).toEqual(NOV);
    expect(cov.total).toBe(24);
    expect(cov.fraction).toBe(1);
    expect(plannedCount(line, cov, true)).toBe(12);
  });

  it('owes a share by working days when the retainer starts mid-month', () => {
    const cov = coverage(mkRetainer({ startOn: '2026-11-16' }), '2026-11', cal);
    expect(cov.days.length).toBe(13);
    expect(cov.days[0]).toBe('2026-11-16');
    expect(cov.fraction).toBeCloseTo(13 / 24, 10);
    expect(plannedCount(line, cov, true)).toBe(7); // 6.5 rounds up
    expect(plannedCount(line, cov, false)).toBe(12); // the workspace does not prorate
  });

  it('owes a share when it ends mid-month', () => {
    const cov = coverage(mkRetainer({ endOn: '2026-11-14' }), '2026-11', cal);
    expect(cov.days.length).toBe(11);
    expect(cov.days[cov.days.length - 1]).toBe('2026-11-14');
    expect(plannedCount(line, cov, true)).toBe(6);
    const ended = coverage(mkRetainer({ status: 'ended', endedOn: '2026-11-14' }), '2026-11', cal);
    expect(ended.days.length).toBe(11);
  });

  it('owes a share when a pause runs across the start of the month', () => {
    const cov = coverage(mkRetainer({ pauses: [{ from: '2026-10-25', to: '2026-11-07', reason: '' }] }), '2026-11', cal);
    expect(cov.days[0]).toBe('2026-11-09');
    expect(cov.days.length).toBe(18);
    expect(plannedCount(line, cov, true)).toBe(9);
  });

  it('owes nothing for a month it is paused all through, or does not reach', () => {
    const paused = coverage(mkRetainer({ pauses: [{ from: '2026-10-20', to: '2026-12-05', reason: '' }] }), '2026-11', cal);
    expect(paused.days).toEqual([]);
    expect(paused.fraction).toBe(0);
    expect(plannedCount(line, paused, true)).toBe(0);
    expect(plannedCount(line, paused, false)).toBe(0);
    expect(plannedCount(line, coverage(mkRetainer(), '2026-09', cal), true)).toBe(0);
    expect(plannedCount(line, coverage(mkRetainer(), '2027-04', cal), true)).toBe(0);
  });

  it('never owes more than the line, and at least one while any day runs', () => {
    for (let start = 1; start <= 30; start++) {
      const cov = coverage(mkRetainer({ startOn: `2026-11-${String(start).padStart(2, '0')}` }), '2026-11', cal);
      for (const count of [1, 2, 3, 4, 8, 12, 30]) {
        const n = plannedCount(mkLine('L', { count }), cov, true);
        expect(n, `start ${start} count ${count}`).toBeLessThanOrEqual(count);
        if (cov.days.length > 0) expect(n, `start ${start} count ${count}`).toBeGreaterThanOrEqual(1);
        else expect(n).toBe(0);
      }
    }
    // One working day of twenty-four still owes one of two.
    const last = coverage(mkRetainer({ startOn: '2026-11-30' }), '2026-11', cal);
    expect(last.days).toEqual(['2026-11-30']);
    expect(plannedCount(mkLine('L', { count: 2 }), last, true)).toBe(1);
    expect(plannedCount(mkLine('L', { count: 0 }), last, true)).toBe(0);
  });
});

describe('plan versions', () => {
  const v1 = mkVersion([mkLine('L1')], { id: 'v1', effectiveMonth: '2026-10', createdAt: at('2026-10-01') });
  const v2 = mkVersion([mkLine('L1', { count: 6 })], { id: 'v2', effectiveMonth: '2026-12', createdAt: at('2026-11-25') });

  it('uses the latest version that starts on or before the month', () => {
    expect(planFor([v1, v2], '2026-09')).toBeNull();
    expect(planFor([v1, v2], '2026-10')!.id).toBe('v1');
    expect(planFor([v2, v1], '2026-11')!.id).toBe('v1');
    expect(planFor([v1, v2], '2026-12')!.id).toBe('v2');
    expect(planFor([v2, v1], '2027-05')!.id).toBe('v2');
    expect(planFor([], '2026-11')).toBeNull();
  });

  it('never lets a later version rewrite an earlier month', () => {
    // Written in November for December: November still reads the old plan.
    expect(planFor([v1, v2], '2026-11')!.lines[0].count).toBe(4);
    expect(planFor([v1, v2], '2026-12')!.lines[0].count).toBe(6);
  });

  it('takes the later of two versions written for the same month', () => {
    const again = mkVersion([mkLine('L1', { count: 8 })], { id: 'v2b', effectiveMonth: '2026-12', createdAt: at('2026-11-28') });
    expect(planFor([v1, v2, again], '2026-12')!.id).toBe('v2b');
    expect(planFor([again, v2, v1], '2026-12')!.id).toBe('v2b');
  });

  it('gives a plan that does not repeat one batch, in its own month', () => {
    const once = mkVersion([mkLine('L1')], { id: 'once', effectiveMonth: '2026-11', repeats: false });
    expect(planFor([once], '2026-11')!.id).toBe('once');
    expect(planFor([once], '2026-12')).toBeNull();
    expect(planFor([once], '2026-10')).toBeNull();
  });

  it('lets a one-off month stand in for the usual plan without ending it', () => {
    // v1 repeats from October. November alone is a one-off; December reads v1 again.
    const once = mkVersion([mkLine('L9', { count: 2 })], { id: 'once', effectiveMonth: '2026-11', repeats: false, createdAt: at('2026-10-30') });
    expect(planFor([v1, once], '2026-10')!.id).toBe('v1');
    expect(planFor([v1, once], '2026-11')!.id).toBe('once');
    expect(planFor([once, v1], '2026-11')!.id).toBe('once');
    expect(planFor([v1, once], '2026-12')!.id).toBe('v1');
    // v2 takes over in December as it would have anyway.
    expect(planFor([v1, once, v2], '2026-12')!.id).toBe('v2');
  });
});

describe('a deliverable owed one time', () => {
  const posters = mkLine('L1', { count: 10 });
  const film = mkLine('L2', { name: 'Brand film', type: 'Film', count: 1, once: true });
  const nov = mkVersion([posters, film], { id: 'nov', effectiveMonth: '2026-11', createdAt: at('2026-10-28') });

  it('is owed in the month its plan starts and in no month after', () => {
    expect(linesIn(nov, '2026-11').map((l) => l.key)).toEqual(['L1', 'L2']);
    expect(linesIn(nov, '2026-12').map((l) => l.key)).toEqual(['L1']);
    expect(planFor([nov], '2026-11')!.lines.map((l) => l.key)).toEqual(['L1', 'L2']);
    expect(planFor([nov], '2026-12')!.lines.map((l) => l.key)).toEqual(['L1']);
    expect(planFor([nov], '2027-06')!.lines.map((l) => l.key)).toEqual(['L1']);
    // The month after still reads the same version: only its lines are fewer.
    expect(planFor([nov], '2026-12')!.id).toBe('nov');
    expect(planFor([nov], '2026-12')!.effectiveMonth).toBe('2026-11');
  });

  it('leaves the saved version as it was written', () => {
    planFor([nov], '2026-12');
    expect(nov.lines.map((l) => l.key)).toEqual(['L1', 'L2']);
    // A version with nothing one-time in it is handed back as it is, not copied.
    const plainVersion = mkVersion([posters], { id: 'plain', effectiveMonth: '2026-11' });
    expect(planFor([plainVersion], '2026-12')).toBe(plainVersion);
    expect(planFor([nov], '2026-11')).toBe(nov);
  });

  it('does not come back when a later month is given its own plan', () => {
    const jan = mkVersion([mkLine('L1', { count: 12 })], { id: 'jan', effectiveMonth: '2027-01', createdAt: at('2026-12-20') });
    expect(planFor([nov, jan], '2026-12')!.lines.map((l) => l.key)).toEqual(['L1']);
    expect(planFor([nov, jan], '2027-01')!.lines.map((l) => [l.key, l.count])).toEqual([['L1', 12]]);
  });

  it('leaves a month of nothing but one-time work followed by months that owe nothing', () => {
    const only = mkVersion([film], { id: 'only', effectiveMonth: '2026-11' });
    expect(planFor([only], '2026-11')!.lines).toHaveLength(1);
    expect(planFor([only], '2026-12')!.lines).toHaveLength(0);
  });

  it('is owed whole in a month the retainer covers only part of', () => {
    const half = coverage(mkRetainer({ startOn: '2026-11-16', endOn: '2027-03-31' }), '2026-11', cal);
    expect(half.fraction).toBeLessThan(1);
    const three = mkLine('L3', { count: 3, once: true });
    expect(plannedCount(three, half, true)).toBe(3);
    expect(plannedCount({ ...three, once: false }, half, true)).toBeLessThan(3);
    // Nothing is owed for a month the retainer does not reach, one time or not.
    expect(plannedCount(three, coverage(mkRetainer({ startOn: '2026-12-01', endOn: '2027-03-31' }), '2026-11', cal), true)).toBe(0);
  });

  it('is created with its month and not with the next', () => {
    const client = mkClient('c_a', { accountManagerId: 'u_am' });
    const base = { client, retainer: mkRetainer({ startOn: '2026-10-01', endOn: '2027-03-31' }), existing: [], stagesOf, cal, prorate: true, today: '2026-10-28', now: at('2026-10-28', '09:00'), tz: TZ, actorId: 'u_am' };
    let n = 0;
    const newId = () => `one_${++n}`;
    const first = proposeMonth({ ...base, version: planFor([nov], '2026-11')!, month: '2026-11', newId });
    expect(first.tasks.filter((t) => t.planLineKey === 'L2')).toHaveLength(1);
    expect(first.tasks.filter((t) => t.planLineKey === 'L1')).toHaveLength(10);
    const second = proposeMonth({ ...base, version: planFor([nov], '2026-12')!, month: '2026-12', newId });
    expect(second.tasks.filter((t) => t.planLineKey === 'L2')).toHaveLength(0);
    expect(second.tasks.filter((t) => t.planLineKey === 'L1')).toHaveLength(10);
  });

  it('reads as work inside the month, not as a pace per week', () => {
    expect(rhythmLabel({ rhythm: { kind: 'weekly' }, count: 8, once: true })).toBe('Through the month');
    expect(rhythmLabel({ rhythm: { kind: 'weekly' }, count: 1, once: true })).toBe('In the month');
    expect(rhythmLabel({ rhythm: { kind: 'by_day', day: 20 }, count: 1, once: true })).toBe('By the 20th');
  });
});

describe('how a rhythm reads', () => {
  it('says it the way the plan editor draws it', () => {
    expect(rhythmLabel({ rhythm: { kind: 'weekly' }, count: 12 })).toBe('3 a week');
    expect(rhythmLabel({ rhythm: { kind: 'weekly' }, count: 8 })).toBe('2 a week');
    expect(rhythmLabel({ rhythm: { kind: 'weekly' }, count: 4 })).toBe('1 a week');
    expect(rhythmLabel({ rhythm: { kind: 'weekly' }, count: 2 })).toBe('2 a month');
    expect(rhythmLabel({ rhythm: { kind: 'weekly' }, count: 1 })).toBe('Once a month');
    expect(rhythmLabel({ rhythm: { kind: 'anytime' }, count: 3 })).toBe('Any time');
    expect(rhythmLabel({ rhythm: { kind: 'with_creative' }, count: 3 })).toBe('With the creative');
    expect(rhythmLabel({ rhythm: { kind: 'by_day', day: 20 }, count: 1 })).toBe('By the 20th');
    expect(rhythmLabel({ rhythm: { kind: 'on_day', day: 30 }, count: 1 })).toBe('On the 30th');
  });
  it('gets its ordinals right', () => {
    const on = (day: number) => rhythmLabel({ rhythm: { kind: 'on_day', day }, count: 1 });
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(on)).toEqual(['On the 1st', 'On the 2nd', 'On the 3rd', 'On the 4th', 'On the 11th', 'On the 12th', 'On the 13th', 'On the 21st', 'On the 22nd', 'On the 23rd', 'On the 31st']);
  });
});

describe('due dates for a line', () => {
  it('spreads a weekly line evenly, the last on the month’s last working day', () => {
    expect(unitDueDates(mkLine('L', { rhythm: { kind: 'weekly' } }), 4, '2026-11', NOV, cal)).toEqual(['2026-11-07', '2026-11-16', '2026-11-23', '2026-11-30']);
    expect(unitDueDates(mkLine('L'), 1, '2026-11', NOV, cal)).toEqual(['2026-11-30']);
    expect(unitDueDates(mkLine('L'), 6, '2026-11', NOV, cal)).toEqual(['2026-11-05', '2026-11-11', '2026-11-16', '2026-11-20', '2026-11-25', '2026-11-30']);
  });

  it('never lands on a day off, never runs backward, and copes with more units than days', () => {
    for (const count of [1, 2, 3, 5, 7, 12, 24, 30, 60]) {
      const dues = unitDueDates(mkLine('L'), count, '2026-11', NOV, cal);
      expect(dues.length).toBe(count);
      expect(dues[dues.length - 1]).toBe('2026-11-30');
      for (let i = 0; i < dues.length; i++) {
        expect(NOV).toContain(dues[i]);
        if (i > 0) expect(dues[i] >= dues[i - 1]).toBe(true);
      }
    }
  });

  it('puts "any time" on the last working day', () => {
    expect(unitDueDates(mkLine('L', { rhythm: { kind: 'anytime' } }), 3, '2026-11', NOV, cal)).toEqual(['2026-11-30', '2026-11-30', '2026-11-30']);
  });

  it('puts "by the 20th" on the 20th', () => {
    expect(unitDueDates(mkLine('L', { rhythm: { kind: 'by_day', day: 20 } }), 2, '2026-11', NOV, cal)).toEqual(['2026-11-20', '2026-11-20']);
  });

  it('moves "on the 10th" off a holiday to the working day before', () => {
    const [d] = unitDueDates(mkLine('L', { rhythm: { kind: 'on_day', day: 10 } }), 1, '2026-11', NOV, cal);
    expect(d).toBe('2026-11-09');
    expect(isWorkingDay(d, cal)).toBe(true);
  });

  it('keeps a fixed day inside the month and inside the days the retainer covers', () => {
    // The 31st of a 30-day month is the 30th.
    expect(unitDueDates(mkLine('L', { rhythm: { kind: 'on_day', day: 31 } }), 1, '2026-11', NOV, cal)).toEqual(['2026-11-30']);
    // The 1st is a Sunday: it cannot move back into October, so it is the first working day.
    expect(unitDueDates(mkLine('L', { rhythm: { kind: 'on_day', day: 1 } }), 1, '2026-11', NOV, cal)).toEqual(['2026-11-02']);
    // A retainer that starts on the 16th cannot owe something "by the 5th".
    const late = NOV.filter((d) => d >= '2026-11-16');
    expect(unitDueDates(mkLine('L', { rhythm: { kind: 'by_day', day: 5 } }), 1, '2026-11', late, cal)).toEqual(['2026-11-16']);
  });

  it('gives nothing for nothing', () => {
    expect(unitDueDates(mkLine('L'), 0, '2026-11', NOV, cal)).toEqual([]);
    expect(unitDueDates(mkLine('L'), 4, '2026-11', [], cal)).toEqual([]);
  });
});

describe('steps', () => {
  const people = { owner: 'u_des', copy: null, reviewer: 'u_lead', contact: 'u_am' };

  it('has one step per stage that is someone’s turn, in board order', () => {
    expect(workStages(design).map((s) => s.id)).toEqual(['s_work', 's_review', 's_client']);
    expect(workStages([...design].reverse()).map((s) => s.id)).toEqual(['s_work', 's_review', 's_client']);
    expect(workStages(design.map((s) => (s.id === 's_review' ? { ...s, archivedAt: at('2026-10-01') } : s))).map((s) => s.id)).toEqual(['s_work', 's_client']);
  });

  it('lays them backward from the due date, a working day apart', () => {
    const steps = buildSteps(design, people, 90, '2026-11-20', cal, '2026-11-02');
    expect(steps).toEqual([
      { stageId: 's_work', userId: 'u_des', plannedOn: '2026-11-18', estimateMin: 90, doneAt: null },
      { stageId: 's_review', userId: 'u_lead', plannedOn: '2026-11-19', estimateMin: 15, doneAt: null },
      { stageId: 's_client', userId: 'u_am', plannedOn: '2026-11-20', estimateMin: 10, doneAt: null },
    ]);
  });

  it('steps over the Sunday and the holiday', () => {
    // Due Wednesday 11th: the 10th is a holiday and the 8th a Sunday.
    expect(buildSteps(design, people, 90, '2026-11-11', cal, '2026-11-02').map((s) => s.plannedOn)).toEqual(['2026-11-07', '2026-11-09', '2026-11-11']);
    // A due date that is itself a day off: the last step is the working day before.
    expect(buildSteps(design, people, 90, '2026-11-10', cal, '2026-11-02').map((s) => s.plannedOn)).toEqual(['2026-11-06', '2026-11-07', '2026-11-09']);
  });

  it('plans nothing before the day it may start', () => {
    // Due Monday 9th, may not start before Saturday 7th: the work and the review share the 7th.
    expect(buildSteps(design, people, 90, '2026-11-09', cal, '2026-11-07').map((s) => s.plannedOn)).toEqual(['2026-11-07', '2026-11-07', '2026-11-09']);
    // "Not before" a Sunday means not before the Monday.
    expect(buildSteps(design, people, 90, '2026-11-09', cal, '2026-11-08').map((s) => s.plannedOn)).toEqual(['2026-11-09', '2026-11-09', '2026-11-09']);
    for (const s of buildSteps(design, people, 90, '2026-11-20', cal, '2026-11-19')) expect(s.plannedOn! >= '2026-11-19').toBe(true);
  });

  it('gives the main stage the task’s estimate and every other its own', () => {
    expect(buildSteps(design, people, 240, '2026-11-20', cal, '2026-11-02').map((s) => s.estimateMin)).toEqual([240, 15, 10]);
  });

  it('gives a copy stage to the copywriter, or to the owner when there is none', () => {
    const withCopy = [mkStage('c_todo', 'todo', 0), mkStage('c_copy', 'active', 1, { role: 'copy', estimateMin: 20 }), mkStage('c_work', 'active', 2, { main: true }), mkStage('c_done', 'done', 3)];
    expect(buildSteps(withCopy, { ...people, copy: 'u_copy' }, 90, '2026-11-20', cal, '2026-11-02').map((s) => s.userId)).toEqual(['u_copy', 'u_des']);
    expect(buildSteps(withCopy, people, 90, '2026-11-20', cal, '2026-11-02').map((s) => s.userId)).toEqual(['u_des', 'u_des']);
  });

  it('leaves a step unassigned when the line names nobody for it', () => {
    expect(buildSteps(design, { owner: null, copy: null, reviewer: null, contact: null }, 90, '2026-11-20', cal, '2026-11-02').map((s) => s.userId)).toEqual([null, null, null]);
  });
});

describe('creating a month from the plan', () => {
  const client = mkClient('c_a', { accountManagerId: 'u_am' });
  const posters = mkLine('L1', { boardId: 'b_design', type: 'Poster', count: 4, ownerId: 'u_des', reviewerId: 'u_lead', description: 'Festival posters', platforms: ['Instagram', 'Facebook'] });

  function input(p: Partial<ProposeInput> = {}): ProposeInput {
    let n = 0;
    return {
      client,
      retainer: mkRetainer({ startOn: '2026-10-01', endOn: '2027-03-31' }),
      version: mkVersion([posters]),
      month: '2026-11',
      existing: [],
      stagesOf,
      cal,
      prorate: true,
      today: '2026-10-28',
      now: at('2026-10-28', '09:00'),
      tz: TZ,
      actorId: 'u_am',
      newId: () => `new_${++n}`,
      ...p,
    };
  }

  it('makes one task per unit, numbered, dated and staffed', () => {
    const p = proposeMonth(input());
    expect(p.month).toBe('2026-11');
    expect(p.lines).toHaveLength(1);
    expect(p.lines[0]).toMatchObject({ planned: 4, existing: 0 });
    expect(p.tasks.map((t) => t.title)).toEqual(['Poster 1 of 4', 'Poster 2 of 4', 'Poster 3 of 4', 'Poster 4 of 4']);
    expect(p.tasks.map((t) => t.seq)).toEqual([1, 2, 3, 4]);
    expect(p.tasks.map((t) => t.dueOn)).toEqual(['2026-11-07', '2026-11-16', '2026-11-23', '2026-11-30']);
    expect(new Set(p.tasks.map((t) => t.id)).size).toBe(4);
    for (const t of p.tasks) {
      expect(t).toMatchObject({
        tenantId: client.tenantId,
        clientId: 'c_a',
        boardId: 'b_design',
        stageId: 's_todo',
        type: 'Poster',
        origin: 'plan',
        workMonth: '2026-11',
        planLineKey: 'L1',
        estimateMin: 90,
        description: 'Festival posters',
        platforms: ['Instagram', 'Facebook'],
        createdBy: 'u_am',
        completedAt: null,
        cancelledAt: null,
        dependsOnId: null,
      });
      expect(t.steps.map((s) => s.userId)).toEqual(['u_des', 'u_lead', 'u_am']);
      expect(t.steps[t.steps.length - 1].plannedOn).toBe(t.dueOn);
      expect(t.createdAt).toBe(at('2026-10-28', '09:00'));
      expect(t.stageSince).toBe(t.createdAt);
    }
  });

  it('does not share the platforms array with the plan line', () => {
    const p = proposeMonth(input());
    expect(p.tasks[0].platforms).not.toBe(posters.platforms);
    expect(p.tasks[0].platforms).not.toBe(p.tasks[1].platforms);
  });

  it('sets a publish time on boards that schedule, and none on boards that do not', () => {
    const p = proposeMonth(input());
    for (const t of p.tasks) {
      expect(dateOfTs(t.publishAt!, TZ)).toBe(t.dueOn);
      expect(timeOfTs(t.publishAt!, TZ)).toBe('18:00');
    }
    const q = proposeMonth(input({ version: mkVersion([mkLine('L9', { boardId: 'b_plain', type: 'Report', count: 1, rhythm: { kind: 'anytime' } })]) }));
    expect(q.tasks).toHaveLength(1);
    expect(q.tasks[0].publishAt).toBeNull();
    expect(q.tasks[0].stageId).toBe('p_todo');
    expect(q.tasks[0].steps.map((s) => s.stageId)).toEqual(['p_work']);
  });

  it('is idempotent: run again over what it made, it makes nothing', () => {
    const first = proposeMonth(input());
    const second = proposeMonth(input({ existing: first.tasks }));
    expect(second.tasks).toEqual([]);
    expect(second.lines[0]).toMatchObject({ planned: 4, existing: 4, tasks: [] });
    // And a third time, later in the month, with some of them moved on.
    const moved: Task[] = first.tasks.map((t, i) => (i === 0 ? { ...t, stageId: 's_done', completedAt: at('2026-11-06') } : t));
    expect(proposeMonth(input({ existing: moved, today: '2026-11-18', now: at('2026-11-18') })).tasks).toEqual([]);
  });

  it('fills only what is missing', () => {
    const first = proposeMonth(input());
    const p = proposeMonth(input({ existing: [first.tasks[0]] }));
    expect(p.tasks.map((t) => t.seq)).toEqual([2, 3, 4]);
    expect(p.tasks.map((t) => t.dueOn)).toEqual(['2026-11-16', '2026-11-23', '2026-11-30']);
    expect(p.lines[0].existing).toBe(1);
  });

  it('never gives two tasks the same number, even when the existing ones are not a clean run', () => {
    const first = proposeMonth(input());
    // Numbers 1, 3 and 4 exist; 2 is the one missing.
    const p = proposeMonth(input({ existing: [first.tasks[0], first.tasks[2], first.tasks[3]] }));
    expect(p.tasks.map((t) => t.seq)).toEqual([2]);
    expect(p.tasks[0].dueOn).toBe('2026-11-16');
    const all = [first.tasks[0], first.tasks[2], first.tasks[3], ...p.tasks].map((t) => t.seq);
    expect(new Set(all).size).toBe(all.length);
  });

  it('does not quietly replace a task that was dropped', () => {
    const first = proposeMonth(input());
    const withDropped = first.tasks.map((t, i) => (i === 1 ? { ...t, cancelledAt: at('2026-11-05'), cancelReason: 'Client skipped the festival' } : t));
    const p = proposeMonth(input({ existing: withDropped, today: '2026-11-18', now: at('2026-11-18') }));
    expect(p.tasks).toEqual([]);
    expect(p.lines[0]).toMatchObject({ planned: 4, existing: 4 });
  });

  it('creates only the difference when the plan is raised mid-month', () => {
    const first = proposeMonth(input());
    const raised = mkVersion([{ ...posters, count: 6 }]);
    const p = proposeMonth(input({ version: raised, existing: first.tasks, today: '2026-11-18', now: at('2026-11-18') }));
    expect(p.lines[0]).toMatchObject({ planned: 6, existing: 4 });
    expect(p.tasks.map((t) => t.seq)).toEqual([5, 6]);
    expect(p.tasks.map((t) => t.title)).toEqual(['Poster 5 of 6', 'Poster 6 of 6']);
    expect(p.tasks.map((t) => t.dueOn)).toEqual(['2026-11-25', '2026-11-30']);
    // And running it again adds nothing more.
    expect(proposeMonth(input({ version: raised, existing: [...first.tasks, ...p.tasks], today: '2026-11-18' })).tasks).toEqual([]);
  });

  it('creates nothing when the plan is lowered below what exists', () => {
    const first = proposeMonth(input({ version: mkVersion([{ ...posters, count: 6 }]) }));
    expect(first.tasks).toHaveLength(6);
    const p = proposeMonth(input({ existing: first.tasks }));
    expect(p.tasks).toEqual([]);
    expect(p.lines[0]).toMatchObject({ planned: 4, existing: 6 });
  });

  it('counts only this line’s tasks as existing', () => {
    const reels = mkLine('L2', { type: 'Reel', count: 2 });
    const first = proposeMonth(input());
    const p = proposeMonth(input({ version: mkVersion([posters, reels]), existing: first.tasks }));
    expect(p.lines.map((l) => [l.line.key, l.planned, l.existing, l.tasks.length])).toEqual([
      ['L1', 4, 4, 0],
      ['L2', 2, 0, 2],
    ]);
    expect(p.tasks.map((t) => t.title)).toEqual(['Reel 1 of 2', 'Reel 2 of 2']);
  });

  it('counts only this month’s tasks as existing, whatever it is handed', () => {
    const november = proposeMonth(input());
    // December, handed November's tasks as well: November's four posters are not December's.
    const december = proposeMonth(input({ month: '2026-12', existing: november.tasks, today: '2026-12-01', now: at('2026-12-01') }));
    expect(december.lines[0]).toMatchObject({ planned: 4, existing: 0 });
    expect(december.tasks.map((t) => t.seq)).toEqual([1, 2, 3, 4]);
    expect(december.tasks.every((t) => t.workMonth === '2026-12' && t.dueOn.startsWith('2026-12'))).toBe(true);
    // And December again, with both months' tasks: nothing new.
    expect(proposeMonth(input({ month: '2026-12', existing: [...november.tasks, ...december.tasks], today: '2026-12-01' })).tasks).toEqual([]);
  });

  it('plans no step for a day already gone when the month is created part-way through', () => {
    const p = proposeMonth(input({ today: '2026-11-21', now: at('2026-11-21') }));
    expect(p.tasks).toHaveLength(4);
    for (const t of p.tasks.filter((x) => x.dueOn >= '2026-11-21')) {
      for (const s of t.steps) expect(s.plannedOn! >= '2026-11-21', `${t.title} ${s.stageId}`).toBe(true);
    }
    // Due Monday 23rd, created Saturday 21st: the work and the review share the 21st.
    expect(p.tasks[2].steps.map((s) => s.plannedOn)).toEqual(['2026-11-21', '2026-11-21', '2026-11-23']);
  });

  it('prorates a month the retainer starts in, and dates the work inside the days it covers', () => {
    const p = proposeMonth(input({ retainer: mkRetainer({ startOn: '2026-11-16' }), today: '2026-11-16', now: at('2026-11-16') }));
    expect(p.coverage.days.length).toBe(13);
    expect(p.lines[0].planned).toBe(2);
    expect(p.tasks.map((t) => t.title)).toEqual(['Poster 1 of 2', 'Poster 2 of 2']);
    expect(p.tasks.map((t) => t.dueOn)).toEqual(['2026-11-23', '2026-11-30']);
    const whole = proposeMonth(input({ retainer: mkRetainer({ startOn: '2026-11-16' }), prorate: false, today: '2026-11-16' }));
    expect(whole.tasks.map((t) => t.dueOn)).toEqual(['2026-11-19', '2026-11-23', '2026-11-26', '2026-11-30']);
    for (const t of whole.tasks) for (const s of t.steps) expect(s.plannedOn! >= '2026-11-16').toBe(true);
  });

  it('makes nothing for a month the retainer is paused all through', () => {
    const p = proposeMonth(input({ retainer: mkRetainer({ pauses: [{ from: '2026-10-20', to: '2026-12-05', reason: 'Renovation' }] }) }));
    expect(p.tasks).toEqual([]);
    expect(p.lines[0].planned).toBe(0);
    expect(p.coverage.fraction).toBe(0);
  });

  it('makes nothing for a board with no stages, but still says what is owed', () => {
    const p = proposeMonth(input({ version: mkVersion([mkLine('L7', { boardId: 'b_gone' })]) }));
    expect(p.tasks).toEqual([]);
    expect(p.lines[0].planned).toBe(4);
  });

  it('starts a task in the board’s first stage that is not archived', () => {
    const archivedFirst = design.map((s) => (s.id === 's_todo' ? { ...s, archivedAt: at('2026-10-01') } : s));
    const p = proposeMonth(input({ stagesOf: () => archivedFirst }));
    expect(p.tasks[0].stageId).toBe('s_work');
  });

  it('never dates work on a day off', () => {
    const p = proposeMonth(input({ version: mkVersion([{ ...posters, count: 12 }, mkLine('L3', { rhythm: { kind: 'on_day', day: 10 }, count: 1, type: 'Report' }), mkLine('L4', { rhythm: { kind: 'on_day', day: 1 }, count: 1, type: 'Calendar' })]) }));
    expect(p.tasks).toHaveLength(14);
    for (const t of p.tasks) {
      expect(isWorkingDay(t.dueOn, cal), `${t.title} due ${t.dueOn}`).toBe(true);
      expect(weekday(t.dueOn)).not.toBe(0);
      for (const s of t.steps) expect(isWorkingDay(s.plannedOn!, cal), `${t.title} step ${s.plannedOn}`).toBe(true);
    }
  });

  describe('a line that goes out with the creative', () => {
    const posts = mkLine('L2', { boardId: 'b_social', type: 'Post', count: 8, rhythm: { kind: 'with_creative' }, ownerId: 'u_soc', reviewerId: null, estimateMin: 30 });
    const both = mkVersion([posters, posts]);

    it('ties each unit to one of the month’s creatives, spread across them', () => {
      const p = proposeMonth(input({ version: both }));
      const made = p.tasks.filter((t) => t.planLineKey === 'L2');
      const creatives = p.tasks.filter((t) => t.planLineKey === 'L1');
      expect(made).toHaveLength(8);
      expect(made.map((t) => t.dependsOnId)).toEqual([0, 0, 1, 1, 2, 2, 3, 3].map((i) => creatives[i].id));
      // The creatives themselves wait on nothing.
      expect(creatives.every((t) => t.dependsOnId === null)).toBe(true);
    });

    it('never dates a unit before the creative it carries, and moves the whole card when it has to', () => {
      const p = proposeMonth(input({ version: both }));
      const byId = new Map(p.tasks.map((t) => [t.id, t]));
      const made = p.tasks.filter((t) => t.planLineKey === 'L2');
      expect(made.map((t) => t.dueOn)).toEqual(['2026-11-07', '2026-11-07', '2026-11-16', '2026-11-16', '2026-11-23', '2026-11-23', '2026-11-30', '2026-11-30']);
      for (const t of made) {
        const dep = byId.get(t.dependsOnId!)!;
        expect(t.dueOn >= dep.dueOn, t.title).toBe(true);
        // Steps and publish time follow the due date: nothing is planned to publish before it is due.
        expect(t.steps[t.steps.length - 1].plannedOn, t.title).toBe(t.dueOn);
        expect(dateOfTs(t.publishAt!, TZ), t.title).toBe(t.dueOn);
        for (const s of t.steps) expect(s.plannedOn! <= t.dueOn, t.title).toBe(true);
      }
    });

    it('is idempotent too', () => {
      const first = proposeMonth(input({ version: both }));
      expect(proposeMonth(input({ version: both, existing: first.tasks })).tasks).toEqual([]);
    });

    it('ties later units to creatives that already exist', () => {
      const first = proposeMonth(input({ version: mkVersion([posters]) }));
      const p = proposeMonth(input({ version: both, existing: first.tasks }));
      expect(p.tasks).toHaveLength(8);
      const ids = new Set(first.tasks.map((t) => t.id));
      for (const t of p.tasks) expect(ids.has(t.dependsOnId!)).toBe(true);
    });

    it('does not wait on a creative that was dropped', () => {
      const first = proposeMonth(input({ version: mkVersion([posters]) }));
      const existing = first.tasks.map((t, i) => (i === 0 ? { ...t, cancelledAt: at('2026-11-03') } : t));
      const p = proposeMonth(input({ version: both, existing }));
      expect(p.tasks.some((t) => t.dependsOnId === first.tasks[0].id)).toBe(false);
      expect(p.tasks.every((t) => t.dependsOnId != null)).toBe(true);
    });

    it('never waits on another month’s creative', () => {
      // November's posters, open and handed in alongside (with ids of their own).
      const november = proposeMonth(input({ version: mkVersion([posters]) })).tasks.map((t) => ({ ...t, id: `nov_${t.seq}` }));
      const december = proposeMonth(input({ version: both, month: '2026-12', existing: november, today: '2026-12-01', now: at('2026-12-01') }));
      const decemberPosters = new Map(december.tasks.filter((t) => t.planLineKey === 'L1').map((t) => [t.id, t]));
      const posts = december.tasks.filter((t) => t.planLineKey === 'L2');
      expect(decemberPosters.size).toBe(4);
      expect(posts).toHaveLength(8);
      for (const t of posts) {
        expect(t.dependsOnId!.startsWith('nov_'), t.title).toBe(false);
        const dep = decemberPosters.get(t.dependsOnId!);
        expect(dep, t.title).toBeDefined();
        expect(dep!.workMonth).toBe('2026-12');
        expect(t.dueOn >= dep!.dueOn).toBe(true);
      }
    });

    it('waits on nothing when the plan has no creative line to follow', () => {
      const report = mkLine('L5', { boardId: 'b_plain', type: 'Report', count: 1, rhythm: { kind: 'anytime' } });
      const p = proposeMonth(input({ version: mkVersion([report, { ...posts, count: 2 }]) }));
      expect(p.tasks.filter((t) => t.planLineKey === 'L2').map((t) => t.dependsOnId)).toEqual([null, null]);
    });
  });
});

describe('what a plan adds to each person', () => {
  it('counts the owner’s work and each fixed step, per unit', () => {
    const load = planLoad([mkLine('L1', { count: 4, estimateMin: 90, ownerId: 'u_des', reviewerId: 'u_lead' })], stagesOf, 'u_am');
    expect(Object.fromEntries(load)).toEqual({ u_des: 360, u_lead: 60, u_am: 40 });
  });
  it('adds lines together and keeps unassigned work in its own bucket', () => {
    const load = planLoad(
      [mkLine('L1', { count: 4, estimateMin: 90, ownerId: 'u_des', reviewerId: 'u_lead' }), mkLine('L2', { count: 2, estimateMin: 60, ownerId: null, reviewerId: 'u_lead' }), mkLine('L3', { boardId: 'b_plain', count: 1, estimateMin: 120, ownerId: 'u_des', reviewerId: null })],
      stagesOf,
      null,
    );
    // u_des: 360 + 120. u_lead: 60 + 30. Unassigned: L2's work (120) and the client step of L1 and L2 (40 + 20).
    expect(Object.fromEntries(load)).toEqual({ u_des: 480, u_lead: 90, unassigned: 180 });
  });
});
