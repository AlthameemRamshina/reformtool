/**
 * When in a day time was spent, in the data layer, on the sample: time logged as "from – to",
 * the stretches the timer keeps, what a day's report does with them, and the day read by the clock.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { dayClock, reportDay } from '@/domain/reports';
import { addSpan, cleanSpans, fmtSpans, isHHMM, sameSpans, spanMinutes, spanProblem } from '@/domain/spans';
import { responsibleId } from '@/domain/tasks';
import { RepoError, type ID, type ISODate, type Tables, type Task } from '@/domain/types';
import { addDays, dateOfTs } from '@/lib/dates';
import * as A from './actions';
import { now, setNowForTests } from './clock';
import { buildSeed, SEED } from './seed';
import { setAuth } from './session';
import { initStore, store } from './store';

const NOW = '2026-12-02T06:00:00.000Z'; // 11:30 in Kozhikode
const TODAY = '2026-12-02';
const TZ = 'Asia/Kolkata';
const REFORM = SEED.reformTenantId;
let pristine: Tables;

beforeEach(async () => {
  setNowForTests(NOW);
  pristine ??= buildSeed(TODAY, NOW);
  await initStore({ seed: () => ({ tables: structuredClone(pristine), seededFor: TODAY }), persist: false, fresh: true });
});

const t = () => store.getState().tables;
/** Move the clock to so many minutes after the test began. */
const later = (minutes: number) => setNowForTests(new Date(Date.parse(NOW) + minutes * 60_000).toISOString());
const signIn = (userId: ID) => setAuth({ userId, tenantId: REFORM, actingAs: null });
async function refused(p: Promise<unknown>, code: RepoError['code']): Promise<RepoError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(RepoError);
    expect((e as RepoError).code).toBe(code);
    return e as RepoError;
  }
  throw new Error(`expected a ${code} refusal, but it went through`);
}

const logsOn = (userId: ID, date: ISODate) => t().timeLogs.filter((l) => l.userId === userId && l.date === date);
const entry = (id: ID) => t().timeLogs.find((l) => l.id === id);
const kindOf = (stageId: ID) => t().stages.find((s) => s.id === stageId)?.kind;
/** Open tasks that are this person's turn and have none of their time on them today. */
const tasksOf = (userId: ID): Task[] => t().tasks.filter((x) => x.tenantId === REFORM && !x.cancelledAt && !x.completedAt && responsibleId(x, kindOf(x.stageId)) === userId && !logsOn(userId, TODAY).some((l) => l.taskId === x.id));
/** A past day on which this person has neither time nor a report. */
function freeDay(userId: ID): ISODate {
  for (let d = addDays(TODAY, -1); d > addDays(TODAY, -60); d = addDays(d, -1)) {
    if (!logsOn(userId, d).length && !t().workReports.some((r) => r.userId === userId && r.date === d)) return d;
  }
  throw new Error('no free day');
}
const dayOf = (userId: ID, date: ISODate) => reportDay({ reports: t().workReports, logs: t().timeLogs, me: userId, tz: TZ, now: now() }, userId, date);

describe('stretches', () => {
  it('are real ones only, in order, and two that touch are one', () => {
    expect(isHHMM('09:30')).toBe(true);
    expect(['9:30', '24:00', '09:60', '', null].map(isHHMM)).toEqual([false, false, false, false, false]);
    expect(spanMinutes({ from: '10:00', to: '11:30' })).toBe(90);
    expect(spanMinutes({ from: '11:30', to: '10:00' })).toBe(0);
    expect(spanProblem('10:00', '11:30')).toBe('');
    expect(spanProblem('10:00', '')).toMatch(/both times/);
    expect(spanProblem('11:30', '10:00')).toMatch(/after the time you started/);
    expect(cleanSpans([{ from: '14:00', to: '14:40' }, { from: '10:00', to: '10:20' }, { from: '10:20', to: '11:00' }, { from: '12:00', to: '12:00' }])).toEqual([
      { from: '10:00', to: '11:00' },
      { from: '14:00', to: '14:40' },
    ]);
    expect(addSpan([{ from: '10:00', to: '11:00' }], { from: '10:30', to: '11:30' })).toEqual([{ from: '10:00', to: '11:30' }]);
    expect(sameSpans(undefined, [])).toBe(true);
    expect(sameSpans([{ from: '10:00', to: '11:00' }], [{ from: '10:00', to: '11:30' }])).toBe(false);
    expect(fmtSpans([{ from: '14:00', to: '14:40' }, { from: '09:40', to: '11:10' }])).toBe('9:40 AM – 11:10 AM, 2:00 PM – 2:40 PM');
  });
});

describe('time logged as from – to', () => {
  it('is as long as the stretch, and keeps the stretch on the entry and in the task’s history', async () => {
    signIn('u_anjali');
    const [a] = tasksOf('u_anjali');
    const row = await A.logTime(a!.id, { date: TODAY, from: '09:40', to: '11:10', note: 'First layout' });
    expect(row).toMatchObject({ taskId: a!.id, userId: 'u_anjali', date: TODAY, minutes: 90, note: 'First layout', spans: [{ from: '09:40', to: '11:10' }] });
    expect(row.timer ?? null).toBeNull();
    expect(t().taskEvents.filter((e) => e.taskId === a!.id).at(-1)?.text).toBe('Anjali Nair logged 90 min · 9:40 AM – 11:10 AM');
    // Time given as a length is as it always was: no stretch.
    const plain = await A.logTime(a!.id, { date: TODAY, minutes: 20 });
    expect(plain.minutes).toBe(20);
    expect(plain.spans).toBeUndefined();
  });

  it('needs both times, the end after the start, and nothing later than now', async () => {
    signIn('u_anjali');
    const [a] = tasksOf('u_anjali');
    const before = t().timeLogs.length;
    expect((await refused(A.logTime(a!.id, { date: TODAY, from: '09:40' }), 'validation')).message).toMatch(/both times/);
    expect((await refused(A.logTime(a!.id, { date: TODAY, from: '11:00', to: '10:00' }), 'validation')).message).toMatch(/after the time you started/);
    // It is 11:30: a stretch that ends at noon has not happened yet.
    expect((await refused(A.logTime(a!.id, { date: TODAY, from: '11:00', to: '12:00' }), 'validation')).message).toMatch(/has not come yet/);
    expect((await refused(A.logTime(a!.id, { date: TODAY }), 'validation')).message).toMatch(/Enter the time spent/);
    expect(t().timeLogs.length).toBe(before);
    // Yesterday afternoon is over, so it can be logged.
    const row = await A.logTime(a!.id, { date: addDays(TODAY, -1), from: '15:00', to: '18:15' });
    expect(row).toMatchObject({ minutes: 195, spans: [{ from: '15:00', to: '18:15' }] });
  });
});

describe('the timer keeps its stretches', () => {
  it('one for each run: paused, picked up again later, and stopped', async () => {
    signIn('u_anjali');
    const [a] = tasksOf('u_anjali');
    const started = await A.startTimer(a!.id); // 11:30
    expect(started.spans).toBeUndefined();
    later(25);
    await A.pauseTimer(started.id); // 11:55
    expect(entry(started.id)).toMatchObject({ minutes: 25, spans: [{ from: '11:30', to: '11:55' }], timer: { state: 'paused' } });
    later(35);
    await A.startTimer(a!.id); // 12:05
    later(65);
    await A.stopTimer(started.id); // 12:35
    expect(entry(started.id)).toMatchObject({ minutes: 55, timer: null, spans: [{ from: '11:30', to: '11:55' }, { from: '12:05', to: '12:35' }] });
  });

  it('picked up again in the same minute is one stretch; under a minute is none', async () => {
    signIn('u_anjali');
    const [a, b] = tasksOf('u_anjali');
    const first = await A.startTimer(a!.id);
    later(10);
    await A.pauseTimer(first.id);
    await A.startTimer(a!.id);
    later(30);
    await A.stopTimer(first.id);
    expect(entry(first.id)).toMatchObject({ minutes: 30, spans: [{ from: '11:30', to: '12:00' }] });
    // Started and stopped at once with nothing written: nothing is kept at all.
    const second = await A.startTimer(b!.id);
    expect(await A.stopTimer(second.id)).toBeNull();
    expect(entry(second.id)).toBeUndefined();
  });

  it('starting another task’s timer closes the stretch of the one that was running', async () => {
    signIn('u_anjali');
    const [a, b] = tasksOf('u_anjali');
    const first = await A.startTimer(a!.id);
    later(40);
    await A.startTimer(b!.id);
    expect(entry(first.id)).toMatchObject({ minutes: 40, spans: [{ from: '11:30', to: '12:10' }], timer: { state: 'paused' } });
  });

  it('left running overnight: closed by the day’s report it ran for as long as the person says, closed by the next timer it ran to the day’s end', async () => {
    signIn('u_anjali');
    const [a, b] = tasksOf('u_anjali');
    const left = await A.startTimer(a!.id); // 11:30 on the 2nd
    later(22 * 60); // 9:30 the next morning
    const today = dateOfTs(now(), TZ);
    expect(today).toBe(addDays(TODAY, 1));
    // Read on the next day, the stretch counted to the end of its own day.
    expect(dayClock(dayOf('u_anjali', TODAY), today, TZ).stamps.map((s) => [s.from, s.to])).toEqual([['11:30', '23:59']]);
    // She says it took an hour and a half: the stretch is that long from when it began.
    await A.saveReport(TODAY, { lines: [{ id: left.id, taskId: a!.id, minutes: 90 }], other: [] });
    expect(entry(left.id)).toMatchObject({ minutes: 90, timer: null, spans: [{ from: '11:30', to: '13:00' }] });

    // Another one left on, and closed by starting the next day's first timer.
    setNowForTests(NOW);
    const again = await A.startTimer(b!.id);
    later(22 * 60);
    await A.startTimer(a!.id);
    expect(entry(again.id)).toMatchObject({ minutes: 750, timer: null, spans: [{ from: '11:30', to: '23:59' }] });
  });
});

describe('a day’s report and its stretches', () => {
  it('keeps what is typed on a line and on other work, leaves an entry’s own alone, and takes them away when asked', async () => {
    signIn('u_anjali');
    const day = freeDay('u_anjali');
    const [a] = t().tasks.filter((x) => x.tenantId === REFORM && !x.cancelledAt && !x.completedAt && x.steps.some((s) => s.userId === 'u_anjali'));
    await A.saveReport(day, {
      lines: [{ taskId: a!.id, minutes: 60, note: 'Layout', spans: [{ from: '10:00', to: '11:30' }] }],
      other: [{ what: 'Client call', minutes: 30, spans: [{ from: '12:00', to: '12:30' }] }, { what: 'Filing', minutes: 15 }],
    });
    const [line] = logsOn('u_anjali', day);
    // The time spent is the person's own figure: an hour of work between ten and half past eleven.
    expect(line).toMatchObject({ minutes: 60, note: 'Layout', spans: [{ from: '10:00', to: '11:30' }] });
    const report = t().workReports.find((r) => r.userId === 'u_anjali' && r.date === day)!;
    expect(report.other.map((o) => [o.what, o.minutes, o.spans])).toEqual([
      ['Client call', 30, [{ from: '12:00', to: '12:30' }]],
      ['Filing', 15, undefined],
    ]);

    // The day by the clock: what has a time of day in order, the rest apart.
    const clock = dayClock(dayOf('u_anjali', day), TODAY, TZ);
    expect(clock.stamps.map((s) => [s.from, s.to, s.line?.id ?? s.other?.what])).toEqual([
      ['10:00', '11:30', line!.id],
      ['12:00', '12:30', 'Client call'],
    ]);
    expect(clock.loose.map((x) => x.other?.what)).toEqual(['Filing']);

    // Saved again with only the time changed, the line keeps its stretch.
    const other = report.other.map((o) => ({ id: o.id, what: o.what, minutes: o.minutes, spans: o.spans }));
    await A.saveReport(day, { lines: [{ id: line!.id, taskId: a!.id, minutes: 75, note: 'Layout' }], other });
    expect(entry(line!.id)).toMatchObject({ minutes: 75, spans: [{ from: '10:00', to: '11:30' }] });
    // Typed over, it is the new stretch; given none, it has none.
    await A.saveReport(day, { lines: [{ id: line!.id, taskId: a!.id, minutes: 75, note: 'Layout', spans: [{ from: '14:00', to: '15:15' }] }], other });
    expect(entry(line!.id)!.spans).toEqual([{ from: '14:00', to: '15:15' }]);
    await A.saveReport(day, { lines: [{ id: line!.id, taskId: a!.id, minutes: 75, note: 'Layout', spans: [] }], other });
    expect(entry(line!.id)!.spans).toEqual([]);
    expect(dayClock(dayOf('u_anjali', day), TODAY, TZ).loose.some((x) => x.line?.id === line!.id)).toBe(true);
  });

  it('two sittings on one task are two entries, and the day reads them in the order they happened', async () => {
    signIn('u_anjali');
    const day = freeDay('u_anjali');
    const [a] = t().tasks.filter((x) => x.tenantId === REFORM && !x.cancelledAt && !x.completedAt && x.steps.some((s) => s.userId === 'u_anjali'));
    await A.saveReport(day, {
      lines: [
        { taskId: a!.id, minutes: 60, note: 'Changes', spans: [{ from: '14:00', to: '15:00' }] },
        { taskId: a!.id, minutes: 90, note: 'First round', spans: [{ from: '09:40', to: '11:10' }] },
      ],
      other: [],
    });
    expect(logsOn('u_anjali', day)).toHaveLength(2);
    const d = dayOf('u_anjali', day);
    expect(d.minutes).toBe(150);
    expect(d.tasks).toBe(1);
    expect(dayClock(d, TODAY, TZ).stamps.map((s) => [s.from, s.to, s.line?.note])).toEqual([
      ['09:40', '11:10', 'First round'],
      ['14:00', '15:00', 'Changes'],
    ]);
  });

  it('refuses a stretch that is not one', async () => {
    signIn('u_anjali');
    const day = freeDay('u_anjali');
    const [a] = t().tasks.filter((x) => x.tenantId === REFORM && !x.cancelledAt && !x.completedAt && x.steps.some((s) => s.userId === 'u_anjali'));
    expect((await refused(A.saveReport(day, { lines: [{ taskId: a!.id, minutes: 60, spans: [{ from: '11:00', to: '10:00' }] }], other: [] }), 'validation')).message).toMatch(/after the time you started/);
    expect((await refused(A.saveReport(day, { lines: [], other: [{ what: 'Call', minutes: 30, spans: [{ from: '10:00', to: '' }] }] }), 'validation')).message).toMatch(/both times for “Call”/);
    expect(logsOn('u_anjali', day)).toHaveLength(0);
  });

  it('a timer that is running is a stretch with no end yet', async () => {
    signIn('u_anjali');
    const [a] = tasksOf('u_anjali');
    const going = await A.startTimer(a!.id);
    later(20);
    const clock = dayClock(dayOf('u_anjali', TODAY), TODAY, TZ);
    expect(clock.stamps.filter((s) => s.line?.id === going.id).map((s) => [s.from, s.to])).toEqual([['11:30', null]]);
  });
});
