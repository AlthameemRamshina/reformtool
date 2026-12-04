import { describe, expect, it } from 'vitest';
import { capacityOn, fitOf, isWaitingKind, loadFor, loadTone, proposeBalance, type BalanceInput, type CapacityCtx } from './capacity';
import { at, designStages, kindOfIn, mkMember, mkShoot, mkTask, TZ } from './testkit';
import type { Member, Shoot, Task } from './types';

const DEFAULTS = [0, 420, 420, 420, 420, 420, 240];
const ctx = (p: Partial<CapacityCtx> = {}): CapacityCtx => ({ defaults: DEFAULTS, holidays: new Set(), leave: new Map(), ...p });
const TODAY = '2026-11-18'; // Wednesday

/** A task with one working step for one person. */
function work(id: string, userId: string | null, minutes: number, plannedOn: string | null, dueOn: string, p: Partial<Task> = {}): Task {
  return mkTask({ id, title: id, dueOn, boardId: 'b_design', stageId: 's_work', steps: [{ stageId: 's_work', userId, plannedOn, estimateMin: minutes, doneAt: null }], ...p });
}

describe('capacity on a day', () => {
  const m = mkMember('u_a', { joinedOn: '2026-06-01' });

  it('is the workspace’s minutes for the weekday', () => {
    expect(capacityOn(m, '2026-11-18', ctx())).toEqual({ minutes: 420, reason: 'work' });
    expect(capacityOn(m, '2026-11-21', ctx())).toEqual({ minutes: 240, reason: 'work' }); // Saturday
  });

  it('is nothing on a weekly off or a holiday', () => {
    expect(capacityOn(m, '2026-11-22', ctx())).toEqual({ minutes: 0, reason: 'off' });
    expect(capacityOn(m, '2026-11-18', ctx({ holidays: new Set(['2026-11-18']) }))).toEqual({ minutes: 0, reason: 'holiday' });
    // A holiday that falls on the weekly off is just the weekly off.
    expect(capacityOn(m, '2026-11-22', ctx({ holidays: new Set(['2026-11-22']) })).reason).toBe('off');
  });

  it('is nothing on a day of leave and half on a half day', () => {
    const leave = new Map([['u_a', new Map([['2026-11-18', 1], ['2026-11-19', 0.5]])]]);
    expect(capacityOn(m, '2026-11-18', ctx({ leave }))).toEqual({ minutes: 0, reason: 'leave' });
    expect(capacityOn(m, '2026-11-19', ctx({ leave }))).toEqual({ minutes: 210, reason: 'half_leave' });
    expect(capacityOn(m, '2026-11-20', ctx({ leave }))).toEqual({ minutes: 420, reason: 'work' });
    // Someone else's leave is not mine.
    expect(capacityOn(mkMember('u_b'), '2026-11-18', ctx({ leave })).minutes).toBe(420);
  });

  it('is nothing before joining or after leaving', () => {
    expect(capacityOn(m, '2026-05-31', ctx())).toEqual({ minutes: 0, reason: 'not_here' });
    expect(capacityOn(m, '2026-06-01', ctx()).minutes).toBe(420);
    const left = mkMember('u_a', { leftOn: '2026-11-18' });
    expect(capacityOn(left, '2026-11-18', ctx()).minutes).toBe(420);
    expect(capacityOn(left, '2026-11-19', ctx())).toEqual({ minutes: 0, reason: 'not_here' });
  });

  it('uses the person’s own hours when they have them', () => {
    const partTime = mkMember('u_a', { capacity: [0, 240, 240, 0, 240, 240, 0] });
    expect(capacityOn(partTime, '2026-11-17', ctx()).minutes).toBe(240);
    expect(capacityOn(partTime, '2026-11-18', ctx())).toEqual({ minutes: 0, reason: 'off' });
    expect(capacityOn(partTime, '2026-11-21', ctx())).toEqual({ minutes: 0, reason: 'off' });
  });
});

describe('load on a day', () => {
  const load = (tasks: Task[], shoots: Shoot[] = [], from = '2026-11-16', to = '2026-11-22') => loadFor('u_a', tasks, shoots, from, to, TODAY, TZ);

  it('puts an unfinished step on the day it is planned for', () => {
    const l = load([work('t1', 'u_a', 90, '2026-11-19', '2026-11-20')]);
    expect([...l.keys()]).toEqual(['2026-11-19']);
    expect(l.get('2026-11-19')).toMatchObject({ minutes: 90, openMinutes: 90 });
    expect(l.get('2026-11-19')!.items[0]).toMatchObject({ taskId: 't1', stageId: 's_work', state: 'planned', minutes: 90, dueOn: '2026-11-20', shootId: null });
  });

  it('uses the due date for a step with no day of its own', () => {
    expect([...load([work('t1', 'u_a', 90, null, '2026-11-20')]).keys()]).toEqual(['2026-11-20']);
  });

  it('rolls a step that is past its day and still to do onto today, marked late', () => {
    const l = load([work('t1', 'u_a', 90, '2026-11-16', '2026-11-17')]);
    expect([...l.keys()]).toEqual([TODAY]);
    expect(l.get(TODAY)!.items[0].state).toBe('late');
    expect(l.get(TODAY)!.openMinutes).toBe(90);
    // Planned for today is not late.
    expect(load([work('t2', 'u_a', 90, TODAY, TODAY)]).get(TODAY)!.items[0].state).toBe('planned');
  });

  it('counts a finished step on the day it was finished, by the tenant’s clock', () => {
    const t = work('t1', 'u_a', 90, '2026-11-19', '2026-11-20');
    t.steps[0].doneAt = at('2026-11-17', '15:00');
    const l = load([t]);
    expect([...l.keys()]).toEqual(['2026-11-17']);
    expect(l.get('2026-11-17')).toMatchObject({ minutes: 90, openMinutes: 0 });
    expect(l.get('2026-11-17')!.items[0].state).toBe('done');
    // Ten past midnight on the 18th in Kozhikode is still the 17th in UTC.
    const night = work('t2', 'u_a', 30, '2026-11-19', '2026-11-20');
    night.steps[0].doneAt = at('2026-11-18', '00:10');
    expect([...load([night]).keys()]).toEqual(['2026-11-18']);
  });

  it('counts a dropped task nowhere', () => {
    const open = work('t1', 'u_a', 90, '2026-11-19', '2026-11-20', { cancelledAt: at('2026-11-17') });
    const withDone = work('t2', 'u_a', 90, '2026-11-17', '2026-11-20', { cancelledAt: at('2026-11-18') });
    withDone.steps[0].doneAt = at('2026-11-17', '15:00');
    expect(load([open, withDone]).size).toBe(0);
  });

  it('counts nothing still to do on a task that is finished overall', () => {
    // Completed, but with a step nobody ticked: it is not load any more.
    const t = work('t1', 'u_a', 90, '2026-11-19', '2026-11-20', { stageId: 's_done', completedAt: at('2026-11-17') });
    expect(load([t]).size).toBe(0);
    // Its finished steps still show on the day the work was done.
    const d = work('t2', 'u_a', 90, '2026-11-19', '2026-11-20', { stageId: 's_done', completedAt: at('2026-11-17', '16:00') });
    d.steps[0].doneAt = at('2026-11-17', '16:00');
    expect([...load([d]).keys()]).toEqual(['2026-11-17']);
  });

  it('counts only this person’s steps, and ignores steps with no time', () => {
    const t = mkTask({
      id: 't1',
      dueOn: '2026-11-20',
      steps: [
        { stageId: 's_work', userId: 'u_a', plannedOn: '2026-11-18', estimateMin: 90, doneAt: null },
        { stageId: 's_review', userId: 'u_b', plannedOn: '2026-11-19', estimateMin: 15, doneAt: null },
        { stageId: 's_client', userId: 'u_a', plannedOn: '2026-11-20', estimateMin: 0, doneAt: null },
      ],
    });
    const l = load([t]);
    expect([...l.keys()]).toEqual(['2026-11-18']);
    expect(l.get('2026-11-18')!.minutes).toBe(90);
    expect(loadFor('u_b', [t], [], '2026-11-16', '2026-11-22', TODAY, TZ).get('2026-11-19')!.minutes).toBe(15);
    // A helper owns no step, so carries no load.
    expect(loadFor('u_h', [{ ...t, helperIds: ['u_h'] }], [], '2026-11-16', '2026-11-22', TODAY, TZ).size).toBe(0);
  });

  it('adds up a day: done and still to do', () => {
    const a = work('a', 'u_a', 90, TODAY, TODAY);
    const b = work('b', 'u_a', 60, TODAY, '2026-11-20');
    const c = work('c', 'u_a', 45, '2026-11-16', '2026-11-17'); // late, rolls in
    const d = work('d', 'u_a', 30, TODAY, TODAY);
    d.steps[0].doneAt = at(TODAY, '10:00');
    const day = load([a, b, c, d]).get(TODAY)!;
    expect(day.minutes).toBe(225);
    expect(day.openMinutes).toBe(195);
    expect(day.items.map((i) => i.state).sort()).toEqual(['done', 'late', 'planned', 'planned']);
    expect(new Set(day.items.map((i) => i.key)).size).toBe(4);
  });

  it('counts a shoot the person is crew on', () => {
    const shoots = [mkShoot('2026-11-19', '10:00', '13:00', ['u_a', 'u_b'], { id: 'sh1', title: 'Bakery shoot' }), mkShoot('2026-11-20', '10:00', '12:00', ['u_b']), mkShoot('2026-11-20', '14:00', '16:00', ['u_a'], { status: 'cancelled' }), mkShoot('2026-11-17', '09:00', '10:30', ['u_a'], { status: 'done' })];
    const l = load([], shoots);
    expect([...l.keys()].sort()).toEqual(['2026-11-17', '2026-11-19']);
    expect(l.get('2026-11-19')!.minutes).toBe(180);
    expect(l.get('2026-11-19')!.items[0]).toMatchObject({ shootId: 'sh1', taskId: null, type: 'Shoot', state: 'planned', title: 'Bakery shoot' });
    expect(l.get('2026-11-17')).toMatchObject({ minutes: 90, openMinutes: 0 });
  });

  it('returns only the days asked for', () => {
    const tasks = [work('a', 'u_a', 90, '2026-11-19', '2026-11-20'), work('b', 'u_a', 60, '2026-11-25', '2026-11-26')];
    expect([...loadFor('u_a', tasks, [], '2026-11-18', '2026-11-20', TODAY, TZ).keys()]).toEqual(['2026-11-19']);
    // A late step rolls onto today even when today is outside the window; then it is simply not in it.
    const late = work('c', 'u_a', 45, '2026-11-10', '2026-11-11');
    expect(loadFor('u_a', [late], [], '2026-11-19', '2026-11-25', TODAY, TZ).size).toBe(0);
    expect(loadFor('u_a', [late], [], '2026-11-09', '2026-11-12', TODAY, TZ).size).toBe(0);
  });
});

describe('how full a day is', () => {
  it('reads free, fine, tight at 90% and over past capacity', () => {
    expect(loadTone(0, 420)).toBe('free');
    expect(loadTone(1, 420)).toBe('fine');
    expect(loadTone(377, 420)).toBe('fine');
    expect(loadTone(378, 420)).toBe('tight'); // exactly 90%
    expect(loadTone(420, 420)).toBe('tight'); // exactly full is not over
    expect(loadTone(421, 420)).toBe('over');
    expect(loadTone(10, 0)).toBe('over'); // any work on a day with no hours
    expect(loadTone(0, 0)).toBe('free');
  });

  it('says whether more work fits', () => {
    expect(fitOf(300, 77, 420)).toBe('fits');
    expect(fitOf(300, 78, 420)).toBe('tight'); // lands on exactly 90%
    expect(fitOf(300, 120, 420)).toBe('tight'); // lands on exactly full
    expect(fitOf(300, 121, 420)).toBe('over');
    expect(fitOf(0, 10, 0)).toBe('over');
    expect(fitOf(0, 90, 420)).toBe('fits');
  });

  it('knows the one kind of stage that is waiting, not working', () => {
    expect(isWaitingKind('client')).toBe(true);
    expect(isWaitingKind('review')).toBe(false);
    expect(isWaitingKind(undefined)).toBe(false);
  });
});

describe('auto-balance', () => {
  const A = mkMember('u_a', { boardIds: ['b_design'] });
  const B = mkMember('u_b', { boardIds: ['b_design'] });
  const C = mkMember('u_c', { boardIds: ['b_video'] });
  const DAYS = ['2026-11-18', '2026-11-19', '2026-11-20'];

  function input(tasks: Task[], p: Partial<BalanceInput> = {}): BalanceInput {
    return { members: [A, B, C], tasks, shoots: [], days: DAYS, today: TODAY, tz: TZ, ctx: ctx(), kindOf: kindOfIn(designStages()), nameOf: (id) => id.toUpperCase(), ...p };
  }

  it('proposes nothing when nobody is over', () => {
    expect(proposeBalance(input([work('x', 'u_a', 420, TODAY, TODAY)]))).toEqual([]);
    expect(proposeBalance(input([]))).toEqual([]);
    expect(proposeBalance(input([work('x', 'u_a', 900, TODAY, TODAY)], { days: [] }))).toEqual([]);
  });

  it('first moves work to a later day of the same person, before its deadline', () => {
    const tasks = [work('x', 'u_a', 300, TODAY, TODAY), work('y', 'u_a', 120, TODAY, '2026-11-20'), work('z', 'u_a', 90, TODAY, '2026-11-19')];
    const moves = proposeBalance(input(tasks));
    // The one with the most slack goes; that alone brings the day back under.
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ taskId: 'y', stageId: 's_work', minutes: 120, fromUserId: 'u_a', toUserId: 'u_a', fromDay: '2026-11-18', toDay: '2026-11-19' });
    expect(moves[0].why).toContain('U_A');
  });

  it('never moves work past its due date', () => {
    const tasks = [work('x', 'u_a', 300, TODAY, TODAY), work('y', 'u_a', 200, TODAY, TODAY)];
    for (const m of proposeBalance(input(tasks))) {
      expect(m.toDay <= tasks.find((t) => t.id === m.taskId)!.dueOn).toBe(true);
    }
  });

  it('otherwise gives it to the person on the same board with the most free time', () => {
    const tasks = [work('x', 'u_a', 300, TODAY, TODAY), work('w', 'u_a', 200, TODAY, TODAY), work('b1', 'u_b', 100, TODAY, TODAY)];
    const D = mkMember('u_d', { boardIds: ['b_design'] });
    const moves = proposeBalance(input([...tasks, work('d1', 'u_d', 300, TODAY, TODAY)], { members: [A, B, C, D] }));
    // Same due date: the smaller piece goes first. B (320 free) beats D (120 free); C is on another board.
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ taskId: 'w', fromUserId: 'u_a', toUserId: 'u_b', fromDay: TODAY, toDay: TODAY });
    expect(moves[0].why).toContain('U_B');
  });

  it('never gives a task to someone already on it', () => {
    // B reviews w, so B cannot be handed the work on it; x can go to B instead.
    const w = work('w', 'u_a', 200, TODAY, TODAY);
    w.steps.push({ stageId: 's_review', userId: 'u_b', plannedOn: '2026-11-19', estimateMin: 15, doneAt: null });
    const moves = proposeBalance(input([work('x', 'u_a', 300, TODAY, TODAY), w]));
    expect(moves.map((m) => [m.taskId, m.toUserId])).toEqual([['x', 'u_b']]);
  });

  it('leaves work where it is when nobody has room', () => {
    const tasks = [work('x', 'u_a', 300, TODAY, TODAY), work('w', 'u_a', 200, TODAY, TODAY), work('b1', 'u_b', 400, TODAY, TODAY)];
    expect(proposeBalance(input(tasks))).toEqual([]);
    // Nor to someone on leave, or deactivated, or off that board.
    const onLeave = ctx({ leave: new Map([['u_b', new Map([[TODAY, 1]])]]) });
    expect(proposeBalance(input(tasks.slice(0, 2), { ctx: onLeave }))).toEqual([]);
    expect(proposeBalance(input(tasks.slice(0, 2), { members: [A, { ...B, status: 'deactivated' }, C] }))).toEqual([]);
    expect(proposeBalance(input(tasks.slice(0, 2), { members: [A, C] }))).toEqual([]);
  });

  it('never proposes a move from or to a day before today', () => {
    const done = work('old', 'u_a', 600, '2026-11-17', '2026-11-17');
    done.steps[0].doneAt = at('2026-11-17', '17:00');
    const tasks = [done, work('x', 'u_a', 300, TODAY, TODAY), work('y', 'u_a', 200, TODAY, '2026-11-20')];
    const moves = proposeBalance(input(tasks, { days: ['2026-11-17', ...DAYS] }));
    expect(moves.length).toBeGreaterThan(0);
    for (const m of moves) {
      expect(m.fromDay >= TODAY).toBe(true);
      expect(m.toDay >= TODAY).toBe(true);
      expect(m.taskId).not.toBe('old');
    }
  });

  it('moves late work that rolled onto today to someone else, since it has no later day', () => {
    const tasks = [work('late1', 'u_a', 300, '2026-11-16', '2026-11-17'), work('late2', 'u_a', 200, '2026-11-13', '2026-11-16')];
    const moves = proposeBalance(input(tasks));
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ taskId: 'late1', fromUserId: 'u_a', toUserId: 'u_b', fromDay: TODAY, toDay: TODAY });
  });

  it('never fills the same gap twice on a person’s own later day', () => {
    // A is 280 over today. Tomorrow has room for one 200-minute piece, not two; B has no room.
    const tasks = [
      work('base', 'u_a', 300, TODAY, TODAY),
      work('p1', 'u_a', 200, TODAY, '2026-11-19'),
      work('p2', 'u_a', 200, TODAY, '2026-11-19'),
      work('tomorrow', 'u_a', 100, '2026-11-19', '2026-11-19'),
      work('b1', 'u_b', 250, TODAY, TODAY),
      work('b2', 'u_b', 420, '2026-11-19', '2026-11-19'),
    ];
    const moves = proposeBalance(input(tasks, { days: ['2026-11-18', '2026-11-19'] }));
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ toUserId: 'u_a', toDay: '2026-11-19', minutes: 200 });
    // After the moves nobody the engine touched is over on a day it filled.
    const after = 100 + moves.filter((m) => m.toUserId === 'u_a' && m.toDay === '2026-11-19').reduce((n, m) => n + m.minutes, 0);
    expect(after).toBeLessThanOrEqual(420);
  });

  it('never fills the same gap twice on someone else’s day', () => {
    // A and D are each over by one 150-minute piece; B has room for only one of them.
    const D = mkMember('u_d', { boardIds: ['b_design'] });
    const tasks = [work('a1', 'u_a', 300, TODAY, TODAY), work('a2', 'u_a', 150, TODAY, TODAY), work('d1', 'u_d', 300, TODAY, TODAY), work('d2', 'u_d', 150, TODAY, TODAY), work('b1', 'u_b', 220, TODAY, TODAY)];
    const moves = proposeBalance(input(tasks, { members: [A, B, D], days: [TODAY] }));
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ taskId: 'a2', toUserId: 'u_b' });
    const givenToB = moves.filter((m) => m.toUserId === 'u_b').reduce((n, m) => n + m.minutes, 0);
    expect(220 + givenToB).toBeLessThanOrEqual(420);
  });

  it('does not treat a shoot as work it can move', () => {
    const shoots = [mkShoot(TODAY, '09:00', '15:00', ['u_a'])];
    const moves = proposeBalance(input([work('x', 'u_a', 200, TODAY, TODAY)], { shoots }));
    // 360 of shoot + 200 of work is over; the work can move, the shoot cannot.
    expect(moves.map((m) => m.taskId)).toEqual(['x']);
  });
});
