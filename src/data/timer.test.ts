/**
 * The timer on a task in the data layer, on the sample: what start, pause and stop do to the
 * day's time entries, who may, what a forgotten timer becomes, and how it sits with the report.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { reportDay } from '@/domain/reports';
import { nextStage, responsibleId, stepAt } from '@/domain/tasks';
import { liveMinutes, timersOf, timerState } from '@/domain/timer';
import { RepoError, type ID, type ISODate, type Tables, type Task } from '@/domain/types';
import { dateOfTs } from '@/lib/dates';
import * as A from './actions';
import { now, setNowForTests } from './clock';
import { buildSeed, SEED } from './seed';
import { resolveSession, setAuth } from './session';
import { initStore, store } from './store';
import { buildView, type View } from './view';

const NOW = '2026-12-02T06:00:00.000Z'; // 11:30 in Kozhikode
const TODAY = '2026-12-02';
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
function signIn(userId: ID): View {
  setAuth({ userId, tenantId: REFORM, actingAs: null });
  return view();
}
function view(): View {
  const st = resolveSession(t());
  if (st.kind !== 'ok') throw new Error('not signed in');
  return buildView(t(), st.session, dateOfTs(now(), st.session.tenant.timezone), store.getState().version);
}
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
const nameOf = (userId: ID) => t().users.find((u) => u.id === userId)!.name;
const kindOf = (stageId: ID) => t().stages.find((s) => s.id === stageId)?.kind;
/** Open tasks that are this person's turn and have none of their time on them today, so a test starts from nothing. */
const tasksOf = (userId: ID): Task[] => t().tasks.filter((x) => x.tenantId === REFORM && !x.cancelledAt && !x.completedAt && responsibleId(x, kindOf(x.stageId)) === userId && !logsOn(userId, TODAY).some((l) => l.taskId === x.id));

describe('start, pause, stop', () => {
  it('one entry on the day carries the whole of it: started, paused, picked up again and stopped', async () => {
    signIn('u_anjali');
    const [a] = tasksOf('u_anjali');
    const events = t().taskEvents.length;

    const started = await A.startTimer(a!.id);
    expect(started).toMatchObject({ taskId: a!.id, userId: 'u_anjali', date: TODAY, minutes: 0, note: '', timer: { state: 'running' } });
    // Pressing start again is not a second timer.
    expect((await A.startTimer(a!.id)).id).toBe(started.id);
    expect(logsOn('u_anjali', TODAY).filter((l) => l.taskId === a!.id)).toHaveLength(1);

    // While it runs the entry holds nothing yet; the time is counted from when it began.
    later(42);
    expect(entry(started.id)!.minutes).toBe(0);
    expect(liveMinutes(entry(started.id)!, now(), 'Asia/Kolkata')).toBe(42);

    const paused = await A.pauseTimer(started.id);
    expect(paused).toMatchObject({ id: started.id, minutes: 42, timer: { state: 'paused' } });
    // A break counts nothing, and pausing what is paused changes nothing.
    later(62);
    expect((await A.pauseTimer(started.id))!.minutes).toBe(42);
    const again = await A.startTimer(a!.id);
    expect(again).toMatchObject({ id: started.id, minutes: 42, timer: { state: 'running' } });

    later(92);
    const done = await A.stopTimer(started.id);
    expect(done).toMatchObject({ id: started.id, minutes: 72, timer: null });
    expect(logsOn('u_anjali', TODAY).filter((l) => l.taskId === a!.id)).toHaveLength(1);
    // The task's history says so once, when it was stopped.
    expect(t().taskEvents.slice(events).map((e) => [e.taskId, e.kind, e.text])).toEqual([[a!.id, 'time', `${nameOf('u_anjali')} stopped the timer · 1h 12m today`]]);
    // Stopped, it is an entry like any other, and Start later the same day counts on from it.
    later(120);
    const more = await A.startTimer(a!.id);
    expect(more).toMatchObject({ id: started.id, minutes: 72, timer: { state: 'running' } });
  });

  it('one timer runs at a time: starting another pauses the first with what it had counted', async () => {
    signIn('u_anjali');
    const [a, b] = tasksOf('u_anjali');
    const first = await A.startTimer(a!.id);
    later(10);
    const second = await A.startTimer(b!.id);
    expect(entry(first.id)).toMatchObject({ minutes: 10, timer: { state: 'paused' } });
    expect(second).toMatchObject({ taskId: b!.id, minutes: 0, timer: { state: 'running' } });
    const mine = timersOf(view().timeLogs, 'u_anjali', TODAY);
    expect(mine.running.map((l) => l.id)).toEqual([second.id]);
    expect(mine.mine.get(a!.id)!.id).toBe(first.id);
  });

  it('under a minute with nothing written is not kept', async () => {
    signIn('u_anjali');
    const [a] = tasksOf('u_anjali');
    const events = t().taskEvents.length;
    const started = await A.startTimer(a!.id);
    expect(await A.stopTimer(started.id)).toBeNull();
    expect(entry(started.id)).toBeUndefined();
    expect(t().taskEvents).toHaveLength(events);
  });

  it('counts on from time already typed in for the task today', async () => {
    signIn('u_anjali');
    const [a] = tasksOf('u_anjali');
    const typed = await A.logTime(a!.id, { date: TODAY, minutes: 60, note: 'First round' });
    const started = await A.startTimer(a!.id);
    expect(started).toMatchObject({ id: typed.id, minutes: 60, note: 'First round', timer: { state: 'running' } });
    later(15);
    expect(await A.stopTimer(typed.id)).toMatchObject({ minutes: 75, timer: null });
  });
});

describe('who may', () => {
  it('whoever has the task now and the people helping on it: not someone who only sees it, whose stage is over, or who leads the board', async () => {
    const v = signIn('u_anjali');
    const seen = v.tasks.find((x) => !x.cancelledAt && !x.completedAt && !x.steps.some((s) => s.userId === 'u_anjali') && !x.helperIds.includes('u_anjali'))!;
    expect(seen).toBeTruthy();
    expect((await refused(A.startTimer(seen.id), 'forbidden')).message).toBe('The timer is for whoever has the task now, and the people helping on it. Log the time by hand, or ask to be put on it.');
    // Work she made that is with its reviewer or the client now: she is on it, and it is not her turn.
    const passed = v.tasks.find((x) => !x.cancelledAt && !x.completedAt && x.steps.some((s) => s.userId === 'u_anjali') && !x.helperIds.includes('u_anjali') && responsibleId(x, kindOf(x.stageId)) !== 'u_anjali')!;
    expect(passed).toBeTruthy();
    await refused(A.startTimer(passed.id), 'forbidden');
    // Typing the time in is still open to her there.
    expect((await A.logTime(passed.id, { date: TODAY, minutes: 10 })).minutes).toBe(10);

    // A helper is on it.
    signIn(SEED.ownerUserId);
    await A.setHelpers(seen.id, [...seen.helperIds, 'u_anjali']);
    signIn('u_anjali');
    expect((await A.startTimer(seen.id)).timer).toMatchObject({ state: 'running' });

    // The founder may log time on anything by hand; the timer is for whoever does the work.
    signIn(SEED.ownerUserId);
    const [mine] = tasksOf('u_anjali');
    await refused(A.startTimer(mine!.id), 'forbidden');
    expect((await A.logTime(mine!.id, { date: TODAY, minutes: 5 })).minutes).toBe(5);
  });

  it('not on work that is finished or dropped', async () => {
    signIn('u_anjali');
    const done = t().tasks.find((x) => x.tenantId === REFORM && x.completedAt && !x.cancelledAt && x.steps.some((s) => s.userId === 'u_anjali'))!;
    expect((await refused(A.startTimer(done.id), 'validation')).message).toContain('This task is finished');
    const [a] = tasksOf('u_anjali');
    signIn(SEED.ownerUserId);
    await A.cancelTasks(a!.id, 'Client changed their mind');
    signIn('u_anjali');
    expect((await refused(A.startTimer(a!.id), 'validation')).message).toContain('dropped');
  });

  it('nobody pauses or stops another person’s timer', async () => {
    signIn('u_anjali');
    const [a] = tasksOf('u_anjali');
    const started = await A.startTimer(a!.id);
    signIn(SEED.ownerUserId);
    await refused(A.pauseTimer(started.id), 'forbidden');
    await refused(A.stopTimer(started.id), 'forbidden');
    expect(entry(started.id)!.timer).toMatchObject({ state: 'running' });
  });

  it('a person taken off a task can still stop the timer they had running on it', async () => {
    signIn('u_anjali');
    const a = tasksOf('u_anjali').find((x) => x.steps.filter((s) => s.userId === 'u_anjali').length === 1 && !x.helperIds.includes('u_anjali'))!;
    const started = await A.startTimer(a.id);
    signIn(SEED.ownerUserId);
    await A.assignTask(a.id, a.steps.find((s) => s.userId === 'u_anjali')!.stageId, 'u_liya');
    signIn('u_anjali');
    later(25);
    // She cannot start it again, and what she had counted is still hers to close.
    expect(await A.stopTimer(started.id)).toMatchObject({ minutes: 25, timer: null });
    await refused(A.startTimer(a.id), 'forbidden');
  });
});

describe('a timer nobody stopped', () => {
  it('counts to the end of its own day, is said to have been left running, and is closed when the next one starts', async () => {
    signIn('u_anjali');
    const [a, b] = tasksOf('u_anjali');
    const started = await A.startTimer(a!.id);

    // The next morning at 9:00. From 11:30 to midnight is twelve and a half hours.
    setNowForTests('2026-12-03T03:30:00.000Z');
    const v = view();
    expect(v.today).toBe('2026-12-03');
    expect(timerState(entry(started.id)!, v.today)).toBe('left');
    expect(liveMinutes(entry(started.id)!, now(), v.tz)).toBe(750);
    const mine = timersOf(v.timeLogs, 'u_anjali', v.today);
    expect(mine.left.map((l) => l.id)).toEqual([started.id]);
    expect(mine.running).toEqual([]);

    const today = await A.startTimer(b!.id);
    expect(today).toMatchObject({ taskId: b!.id, date: '2026-12-03', timer: { state: 'running' } });
    expect(entry(started.id)).toMatchObject({ date: TODAY, minutes: 750, timer: null });
  });

  it('is put right in that day’s report: saving the day closes the timer at the time the line says', async () => {
    signIn('u_anjali');
    const before = logsOn('u_anjali', TODAY);
    const [a] = tasksOf('u_anjali');
    const started = await A.startTimer(a!.id);
    setNowForTests('2026-12-03T03:30:00.000Z');
    const lines = [...before.map((l) => ({ id: l.id, taskId: l.taskId, minutes: l.minutes, note: l.note })), { id: started.id, taskId: a!.id, minutes: 95, note: 'Forgot to stop it' }];
    await A.saveReport(TODAY, { lines, other: [] });
    expect(entry(started.id)).toMatchObject({ minutes: 95, note: 'Forgot to stop it', timer: null });
    expect(timersOf(view().timeLogs, 'u_anjali', view().today).left).toEqual([]);
  });
});

describe('handing the work on', () => {
  it('a move that makes it someone else’s turn closes the mover’s own timer; a move within their own turn does not', async () => {
    const v = signIn('u_anjali');
    const onward = tasksOf('u_anjali').find((x) => {
      const next = nextStage(x, v.stagesOf(x.boardId));
      const after = next ? stepAt(x, next.id)?.userId : null;
      return v.kindOf(x.stageId) === 'active' && stepAt(x, x.stageId)?.userId === 'u_anjali' && next?.kind === 'review' && !!after && after !== 'u_anjali';
    })!;
    expect(onward).toBeTruthy();
    const started = await A.startTimer(onward.id);
    later(50);
    await A.moveTask(onward.id, nextStage(onward, v.stagesOf(onward.boardId))!.id);
    expect(entry(started.id)).toMatchObject({ minutes: 50, timer: null });
    expect(t().taskEvents.filter((e) => e.taskId === onward.id && e.kind === 'time').at(-1)!.text).toBe(`${nameOf('u_anjali')} stopped the timer · 50m today`);
    // It is the reviewer's to time now, not hers.
    await refused(A.startTimer(onward.id), 'forbidden');

    // From "to do" into the stage she does herself: still her turn, still counting.
    const own = tasksOf('u_anjali').find((x) => {
      const first = x.steps.find((s) => !s.doneAt);
      return x.id !== onward.id && v.kindOf(x.stageId) === 'todo' && first?.userId === 'u_anjali' && v.kindOf(first.stageId) === 'active';
    })!;
    expect(own).toBeTruthy();
    const mine = await A.startTimer(own.id);
    later(60);
    await A.moveTask(own.id, own.steps.find((s) => !s.doneAt)!.stageId);
    expect(entry(mine.id)!.timer).toMatchObject({ state: 'running' });
  });

  it('a paused timer is closed by the move too, and a helper who moves the task on keeps theirs', async () => {
    const v = signIn('u_anjali');
    const next = (x: Task) => nextStage(x, v.stagesOf(x.boardId));
    const making = tasksOf('u_anjali').filter((x) => v.kindOf(x.stageId) === 'active' && !!next(x));
    const one = making.find((x) => next(x)!.kind === 'review' && !!stepAt(x, next(x)!.id)?.userId && stepAt(x, next(x)!.id)!.userId !== 'u_anjali')!;
    const two = making.find((x) => x.id !== one.id && !x.helperIds.includes('u_liya') && !x.steps.some((s) => s.userId === 'u_liya'))!;
    expect(one && two).toBeTruthy();
    const started = await A.startTimer(one.id);
    later(20);
    await A.pauseTimer(started.id);
    await A.moveTask(one.id, next(one)!.id);
    expect(entry(started.id)).toMatchObject({ minutes: 20, timer: null });

    // Liya helps on the second one and is timing it; she moves it on herself, and is still helping.
    signIn(SEED.ownerUserId);
    await A.setHelpers(two.id, [...two.helperIds, 'u_liya']);
    signIn('u_liya');
    const helping = await A.startTimer(two.id);
    later(35);
    await A.moveTask(two.id, next(two)!.id);
    expect(t().tasks.find((x) => x.id === two.id)!.stageId).toBe(next(two)!.id);
    expect(entry(helping.id)).toMatchObject({ minutes: 0, timer: { state: 'running' } });
  });
});

describe('the timer and the day’s report', () => {
  it('a running timer is a line of today’s report as it counts; the day is handed in once it is paused or stopped', async () => {
    signIn('u_anjali');
    const before = logsOn('u_anjali', TODAY);
    const settled = before.reduce((n, l) => n + l.minutes, 0);
    const [a] = tasksOf('u_anjali');
    const started = await A.startTimer(a!.id);
    later(30);
    const day = () => reportDay({ reports: view().workReports, logs: view().timeLogs, me: 'u_anjali', tz: view().tz, now: now() }, 'u_anjali', TODAY);
    expect(day().lines.map((l) => l.id)).toContain(started.id);
    expect(day()).toMatchObject({ taskMinutes: settled + 30, running: 1 });

    // Saving the day does not touch what the timer is counting: only the remark on its line is taken.
    const lines = [...before.map((l) => ({ id: l.id, taskId: l.taskId, minutes: l.minutes, note: l.note })), { id: started.id, taskId: a!.id, minutes: 0, note: 'Layout' }];
    await A.saveReport(TODAY, { lines, other: [], remarks: 'Halfway.' });
    expect(entry(started.id)).toMatchObject({ minutes: 0, note: 'Layout', timer: { state: 'running' } });
    expect((await refused(A.saveReport(TODAY, { lines, other: [], remarks: 'Halfway.' }, { submit: true }), 'validation')).message).toBe(`The timer is still running on “${a!.title}”. Pause or stop it, then hand the report in.`);

    await A.pauseTimer(started.id);
    const paused = lines.map((l) => (l.id === started.id ? { ...l, minutes: 30 } : l));
    const sent = await A.saveReport(TODAY, { lines: paused, other: [], remarks: 'Halfway.' }, { submit: true });
    expect(sent.submittedAt).not.toBeNull();
    expect(sent.changedAt).toBeNull();
    // Paused, the line's time is hers to correct, and the timer still picks it up afterwards: that marks the report.
    await A.saveReport(TODAY, { lines: paused.map((l) => (l.id === started.id ? { ...l, minutes: 20 } : l)), other: [], remarks: 'Halfway.' }, { submit: true });
    expect(entry(started.id)).toMatchObject({ minutes: 20, timer: { state: 'paused' } });
    later(40);
    await A.startTimer(a!.id);
    later(55);
    await A.stopTimer(started.id);
    expect(entry(started.id)).toMatchObject({ minutes: 35, timer: null });
    expect(t().workReports.find((r) => r.id === sent.id)!.changedAt).not.toBeNull();
  });

  it('an entry on a task the person has left is still theirs to correct, and no new time goes on that task', async () => {
    signIn('u_anjali');
    const a = tasksOf('u_anjali').find((x) => x.steps.filter((s) => s.userId === 'u_anjali').length === 1 && !x.helperIds.includes('u_anjali'))!;
    const typed = await A.logTime(a.id, { date: TODAY, minutes: 60 });
    const others = logsOn('u_anjali', TODAY).filter((l) => l.id !== typed.id).map((l) => ({ id: l.id, taskId: l.taskId, minutes: l.minutes, note: l.note }));
    signIn(SEED.ownerUserId);
    await A.assignTask(a.id, a.steps.find((s) => s.userId === 'u_anjali')!.stageId, 'u_liya');
    signIn('u_anjali');
    await A.saveReport(TODAY, { lines: [...others, { id: typed.id, taskId: a.id, minutes: 45, note: 'Less than I thought' }], other: [] });
    expect(entry(typed.id)).toMatchObject({ minutes: 45, note: 'Less than I thought' });
    await refused(A.saveReport(TODAY, { lines: [...others, { id: typed.id, taskId: a.id, minutes: 45 }, { taskId: a.id, minutes: 15 }], other: [] }), 'forbidden');
  });
});
