/**
 * Daily work reports in the data layer, on the sample: writing one, what it does to the
 * time on tasks, what is refused, and who reads whose.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { canSeeReports } from '@/domain/access';
import { RepoError, type ID, type ISODate, type Tables, type Task } from '@/domain/types';
import { addDays, dateOfTs } from '@/lib/dates';
import * as A from './actions';
import { setNowForTests } from './clock';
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
function signIn(userId: ID): View {
  setAuth({ userId, tenantId: REFORM, actingAs: null });
  return view();
}
function view(): View {
  const st = resolveSession(t());
  if (st.kind !== 'ok') throw new Error('not signed in');
  return buildView(t(), st.session, dateOfTs(NOW, st.session.tenant.timezone), store.getState().version);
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

/** A past day on which this person has neither time nor a report, so a test starts from nothing. */
function freeDay(userId: ID): ISODate {
  for (let d = addDays(TODAY, -1); d > addDays(TODAY, -60); d = addDays(d, -1)) {
    if (!t().timeLogs.some((l) => l.userId === userId && l.date === d) && !t().workReports.some((r) => r.userId === userId && r.date === d)) return d;
  }
  throw new Error('no free day');
}
/** Open tasks this person owns a stage of. */
const tasksOf = (userId: ID): Task[] => t().tasks.filter((x) => x.tenantId === REFORM && !x.cancelledAt && !x.completedAt && x.steps.some((s) => s.userId === userId));
const logsOn = (userId: ID, date: ISODate) => t().timeLogs.filter((l) => l.userId === userId && l.date === date);
const reportOn = (userId: ID, date: ISODate) => t().workReports.find((r) => r.userId === userId && r.date === date);

describe('writing a day’s report', () => {
  it('saves the time on tasks as time logs and keeps the rest on the report, first as a draft and then handed in', async () => {
    signIn('u_anjali');
    const day = freeDay('u_anjali');
    const [a, b] = tasksOf('u_anjali');
    const events = t().taskEvents.length;

    const draft = await A.saveReport(day, { lines: [{ taskId: a!.id, minutes: 90, note: ' First cut ' }, { taskId: b!.id, minutes: 45 }], other: [{ what: ' Client call ', minutes: 30 }], remarks: ' Waiting on the fonts. ' });
    expect(draft).toMatchObject({ userId: 'u_anjali', date: day, remarks: 'Waiting on the fonts.', submittedAt: null, changedAt: null });
    expect(draft.other).toEqual([{ id: expect.any(String), what: 'Client call', minutes: 30, note: '' }]);
    const logs = logsOn('u_anjali', day);
    expect(logs.map((l) => [l.taskId, l.minutes, l.note])).toEqual([[a!.id, 90, 'First cut'], [b!.id, 45, '']]);
    // Each task's history says time was logged, as it does from the task itself.
    expect(t().taskEvents.slice(events).map((e) => [e.taskId, e.kind])).toEqual([[a!.id, 'time'], [b!.id, 'time']]);

    // A draft is hers alone; the founder reads everyone's reports and does not see it. The time is time like any other.
    expect(view().workReports.some((r) => r.id === draft.id)).toBe(true);
    expect(signIn(SEED.ownerUserId).workReports.some((r) => r.id === draft.id)).toBe(false);
    expect(view().timeLogs.filter((l) => l.userId === 'u_anjali' && l.date === day)).toHaveLength(2);

    // Handing it in changes nothing but the moment.
    signIn('u_anjali');
    const lines = logs.map((l) => ({ id: l.id, taskId: l.taskId, minutes: l.minutes, note: l.note }));
    const sent = await A.saveReport(day, { lines, other: draft.other, remarks: draft.remarks }, { submit: true });
    expect(sent.id).toBe(draft.id);
    expect(sent.submittedAt).not.toBeNull();
    expect(sent.changedAt).toBeNull();
    expect(logsOn('u_anjali', day).map((l) => l.id)).toEqual(logs.map((l) => l.id));
    expect(t().workReports.filter((r) => r.userId === 'u_anjali' && r.date === day)).toHaveLength(1);
    expect(signIn(SEED.ownerUserId).workReports.some((r) => r.id === draft.id)).toBe(true);
  });

  it('a change after it is handed in is allowed, and is marked; it stays handed in', async () => {
    signIn('u_anjali');
    const day = freeDay('u_anjali');
    const [a, b] = tasksOf('u_anjali');
    const sent = await A.saveReport(day, { lines: [{ taskId: a!.id, minutes: 60 }, { taskId: b!.id, minutes: 30 }], other: [] }, { submit: true });
    const [la, lb] = logsOn('u_anjali', day);

    // Saving it again with nothing different changes nothing.
    const same = await A.saveReport(day, { lines: [{ id: la!.id, taskId: a!.id, minutes: 60 }, { id: lb!.id, taskId: b!.id, minutes: 30 }], other: [] }, { submit: true });
    expect(same).toEqual(sent);

    // One line made longer, the other taken off.
    const changed = await A.saveReport(day, { lines: [{ id: la!.id, taskId: a!.id, minutes: 120, note: 'Two rounds' }], other: [], remarks: 'Second task moved to tomorrow.' });
    expect(changed.submittedAt).toBe(sent.submittedAt);
    expect(changed.changedAt).not.toBeNull();
    expect(logsOn('u_anjali', day).map((l) => [l.id, l.minutes, l.note])).toEqual([[la!.id, 120, 'Two rounds']]);
  });

  it('time logged from a task on a day already handed in marks that day’s report', async () => {
    signIn('u_anjali');
    const day = freeDay('u_anjali');
    const [a] = tasksOf('u_anjali');
    const sent = await A.saveReport(day, { lines: [{ taskId: a!.id, minutes: 60 }], other: [] }, { submit: true });
    expect(sent.changedAt).toBeNull();
    const extra = await A.logTime(a!.id, { date: day, minutes: 30 });
    expect(reportOn('u_anjali', day)!.changedAt).not.toBeNull();
    // Taking it off again is a change too; a draft has nothing to mark.
    await A.deleteTime(extra.id);
    expect(logsOn('u_anjali', day)).toHaveLength(1);
    const other = freeDay('u_anjali');
    await A.saveReport(other, { lines: [], other: [{ what: 'Planning', minutes: 20 }] });
    await A.logTime(a!.id, { date: other, minutes: 15 });
    expect(reportOn('u_anjali', other)).toMatchObject({ submittedAt: null, changedAt: null });
  });

  it('time already logged on the day is part of the report: a line left out is removed, one kept is kept', async () => {
    signIn('u_anjali');
    const day = freeDay('u_anjali');
    const [a, b] = tasksOf('u_anjali');
    const one = await A.logTime(a!.id, { date: day, minutes: 40 });
    const two = await A.logTime(b!.id, { date: day, minutes: 20 });
    await A.saveReport(day, { lines: [{ id: one.id, taskId: a!.id, minutes: 40 }], other: [] }, { submit: true });
    expect(logsOn('u_anjali', day).map((l) => l.id)).toEqual([one.id]);
    expect(t().timeLogs.some((l) => l.id === two.id)).toBe(false);
  });

  it('someone whose work is on no board reports it as other work', async () => {
    const v = signIn('u_divya');
    expect(v.can('tasks.view')).toBe(false);
    expect(v.scope('time.view')).toBe('none');
    const sent = await A.saveReport(TODAY, { lines: [], other: [{ what: 'Payroll', minutes: 180, note: 'November' }, { what: 'Interviews', minutes: 90 }], remarks: '' }, { submit: true });
    expect(sent.other.map((o) => [o.what, o.minutes, o.note])).toEqual([['Payroll', 180, 'November'], ['Interviews', 90, '']]);
    // She reads her own report whatever her role says about other people's time.
    expect(view().workReports.map((r) => r.id)).toEqual([sent.id]);
  });
});

describe('what is refused', () => {
  it('a day that has not happened, more than a day holds, a line with no time, and nothing at all', async () => {
    signIn('u_anjali');
    const [a] = tasksOf('u_anjali');
    const day = freeDay('u_anjali');
    expect((await refused(A.saveReport(addDays(TODAY, 1), { lines: [{ taskId: a!.id, minutes: 60 }], other: [] }), 'validation')).message).toBe('A report cannot be written for a day that has not happened.');
    expect((await refused(A.saveReport(day, { lines: [{ taskId: a!.id, minutes: 20 * 60 }], other: [{ what: 'Meeting', minutes: 5 * 60 }] }), 'validation')).message).toBe('A day has 24 hours, and this adds up to 25h.');
    await refused(A.saveReport(day, { lines: [{ taskId: a!.id, minutes: 0 }], other: [] }), 'validation');
    expect((await refused(A.saveReport(day, { lines: [], other: [{ what: '  ', minutes: 30 }] }), 'validation')).message).toBe('Say what the other work was.');
    expect((await refused(A.saveReport(day, { lines: [], other: [], remarks: ' ' }, { submit: true }), 'validation')).message).toBe('There is nothing to hand in yet. Add the work you did, or a remark.');
    // Nothing of any of that was kept.
    expect(logsOn('u_anjali', day)).toEqual([]);
    expect(reportOn('u_anjali', day)).toBeUndefined();
    // A remark alone is a report: a day spent waiting is still a day accounted for.
    expect((await A.saveReport(day, { lines: [], other: [], remarks: 'On site all day, no desk work.' }, { submit: true })).submittedAt).not.toBeNull();
  });

  it('time on a task the person is not on, and an entry that is no longer there', async () => {
    const v = signIn('u_anjali');
    const day = freeDay('u_anjali');
    const notHers = t().tasks.find((x) => x.tenantId === REFORM && !x.cancelledAt && !v.tasks.some((mine) => mine.id === x.id))!;
    await refused(A.saveReport(day, { lines: [{ taskId: notHers.id, minutes: 30 }], other: [] }), 'forbidden');
    // A task she can see on her board but does not work: seeing is not being on it.
    const seen = v.tasks.find((x) => !x.cancelledAt && !x.steps.some((s) => s.userId === 'u_anjali') && !x.helperIds.includes('u_anjali') && x.createdBy !== 'u_anjali' && !(x.clientId && v.access.managed.has(x.clientId)));
    if (seen) expect((await refused(A.saveReport(day, { lines: [{ taskId: seen.id, minutes: 30 }], other: [] }), 'forbidden')).message).toContain('You can report time on tasks you are on');
    const [a] = tasksOf('u_anjali');
    await refused(A.saveReport(day, { lines: [{ id: 'tl_gone', taskId: a!.id, minutes: 30 }], other: [] }), 'conflict');
    expect(logsOn('u_anjali', day)).toEqual([]);
  });

  it('a helper may report time on the task they help on', async () => {
    signIn(SEED.ownerUserId);
    const task = t().tasks.find((x) => x.tenantId === REFORM && x.boardId === 'b_web' && !x.cancelledAt && !x.completedAt && !x.steps.some((s) => s.userId === 'u_anjali') && x.createdBy !== 'u_anjali')!;
    signIn('u_anjali');
    const day = freeDay('u_anjali');
    await refused(A.saveReport(day, { lines: [{ taskId: task.id, minutes: 30 }], other: [] }), 'forbidden');
    signIn(SEED.ownerUserId);
    await A.setHelpers(task.id, ['u_anjali']);
    signIn('u_anjali');
    await A.saveReport(day, { lines: [{ taskId: task.id, minutes: 30 }], other: [] });
    expect(logsOn('u_anjali', day).map((l) => l.taskId)).toEqual([task.id]);
  });
});

describe('who reads whose', () => {
  const handedIn = () => t().workReports.filter((r) => r.tenantId === REFORM && r.submittedAt);

  it('the owner reads every report that was handed in, and nobody’s draft', () => {
    const v = signIn(SEED.ownerUserId);
    const others = v.workReports.filter((r) => r.userId !== v.me);
    expect(others.length).toBeGreaterThan(50);
    expect(others.map((r) => r.id).sort()).toEqual(handedIn().filter((r) => r.userId !== v.me).map((r) => r.id).sort());
    expect(t().workReports.some((r) => !r.submittedAt)).toBe(true);
    expect(others.every((r) => r.submittedAt)).toBe(true);
  });

  it('a designer reads their own and nobody else’s', () => {
    const v = signIn('u_anjali');
    expect(v.workReports.length).toBeGreaterThan(0);
    expect(v.workReports.every((r) => r.userId === 'u_anjali')).toBe(true);
    // Her drafts are hers to see.
    expect(v.workReports.length).toBe(t().workReports.filter((r) => r.userId === 'u_anjali').length);
  });

  it('a lead reads the people on their boards and the people who report to them, each day whole', () => {
    const v = signIn('u_meera');
    expect(v.scope('time.view')).toBe('team');
    const theirs = (userId: ID) => {
      const m = t().members.find((x) => x.tenantId === REFORM && x.userId === userId)!;
      return m.managerId === 'u_meera' || m.boardIds.some((b) => v.session.member.boardIds.includes(b));
    };
    const others = v.workReports.filter((r) => r.userId !== 'u_meera');
    expect(others.length).toBeGreaterThan(5);
    expect(others.every((r) => theirs(r.userId))).toBe(true);
    expect(others.map((r) => r.id).sort()).toEqual(handedIn().filter((r) => r.userId !== 'u_meera' && theirs(r.userId)).map((r) => r.id).sort());
    expect(v.members.filter((m) => canSeeReports(v.access, m)).every((m) => m.userId === 'u_meera' || theirs(m.userId))).toBe(true);
    // Every one of those days comes with all of its time, also where a task is on a board she cannot open.
    let onHidden = 0;
    for (const r of others) {
      const all = t().timeLogs.filter((l) => l.userId === r.userId && l.date === r.date);
      const got = v.timeLogs.filter((l) => l.userId === r.userId && l.date === r.date);
      expect(got.map((l) => l.id).sort()).toEqual(all.map((l) => l.id).sort());
      onHidden += got.filter((l) => !v.tasks.some((x) => x.id === l.taskId)).length;
    }
    expect(onHidden).toBeGreaterThan(0);
    // The task itself still does not come: only the entry does.
    const hiddenIds = new Set(v.timeLogs.filter((l) => !v.tasks.some((x) => x.id === l.taskId)).map((l) => l.taskId));
    expect(v.tasks.some((x) => hiddenIds.has(x.id))).toBe(false);
  });
});
