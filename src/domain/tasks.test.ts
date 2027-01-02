import { describe, expect, it } from 'vitest';
import { assignStep, dueState, isLate, isUnassigned, leftWith, moveStage, nextStage, peopleOn, responsibleId, reworkStage, ROLE_LABEL, sortStages, stepAt, stepDay, tomorrowOf, waitingDays } from './tasks';
import { at, designStages, mkStage, mkTask, steps3, TZ } from './testkit';
import type { Stage, Task } from './types';

const stages = designStages();
const stage = (id: string): Stage => stages.find((s) => s.id === id)!;
const NOW = at('2026-11-18', '11:00');
const LATER = at('2026-11-19', '16:30');

const fresh = (p: Partial<Task> = {}): Task => mkTask({ id: 'task', dueOn: '2026-11-20', steps: steps3('u_des', 'u_lead', 'u_am'), ...p });
const done = (t: Task) => t.steps.map((s) => (s.doneAt ? 'done' : 'todo'));

describe('who a task is left with in a stage nobody is on', () => {
  const noReviewer = () => fresh({ steps: steps3('u_des', null, null) });

  it('stays with whoever did the last step until someone is put on the stage', () => {
    const inReview = moveStage(noReviewer(), stage('s_review'), stages, NOW).task;
    expect(responsibleId(inReview, 'review')).toBeNull();
    expect(leftWith(inReview, 'review')).toBe('u_des');
    const withClient = moveStage(inReview, stage('s_client'), stages, LATER).task;
    expect(leftWith(withClient, 'client')).toBe('u_des');
    expect(leftWith(assignStep(inReview, 's_review', 'u_lead', false, false), 'review')).toBeNull();
  });

  it('is nobody when the next person is there, when nobody did anything, and once the work is over', () => {
    expect(leftWith(moveStage(fresh(), stage('s_review'), stages, NOW).task, 'review')).toBeNull();
    expect(leftWith(fresh({ steps: steps3(null, null, null) }), 'todo')).toBeNull();
    expect(leftWith(moveStage(fresh({ steps: steps3(null, null, null) }), stage('s_review'), stages, NOW).task, 'review')).toBeNull();
    expect(leftWith(moveStage(noReviewer(), stage('s_done'), stages, NOW).task, 'done')).toBeNull();
  });
});

describe('whose turn it is', () => {
  it('is the owner of the first unfinished step while the task waits in to-do', () => {
    expect(responsibleId(fresh(), 'todo')).toBe('u_des');
    const t = fresh();
    t.steps[0].doneAt = NOW;
    expect(responsibleId(t, 'todo')).toBe('u_lead');
  });

  it('is the owner of the step for the stage it is in', () => {
    expect(responsibleId(fresh({ stageId: 's_work' }), 'active')).toBe('u_des');
    expect(responsibleId(fresh({ stageId: 's_review' }), 'review')).toBe('u_lead');
    expect(responsibleId(fresh({ stageId: 's_client' }), 'client')).toBe('u_am');
  });

  it('is nobody once it is scheduled, done, or dropped', () => {
    expect(responsibleId(fresh({ stageId: 's_sched' }), 'scheduled')).toBeNull();
    expect(responsibleId(fresh({ stageId: 's_done', completedAt: NOW }), 'done')).toBeNull();
    expect(responsibleId(fresh({ stageId: 's_work', cancelledAt: NOW }), 'active')).toBeNull();
    expect(responsibleId(fresh({ stageId: 's_work', completedAt: NOW }), 'active')).toBeNull();
  });

  it('flags a task that is someone’s turn with nobody to take it', () => {
    expect(isUnassigned(fresh({ stageId: 's_work', steps: steps3(null, 'u_lead', 'u_am') }), 'active')).toBe(true);
    expect(isUnassigned(fresh({ stageId: 's_review', steps: steps3('u_des', null, 'u_am') }), 'review')).toBe(true);
    expect(isUnassigned(fresh({ steps: steps3(null, null, null) }), 'todo')).toBe(true);
    expect(isUnassigned(fresh({ stageId: 's_work' }), 'active')).toBe(false);
    // Nobody's turn is not "unassigned".
    expect(isUnassigned(fresh({ stageId: 's_sched', steps: steps3(null, null, null) }), 'scheduled')).toBe(false);
    expect(isUnassigned(fresh({ stageId: 's_done', completedAt: NOW, steps: steps3(null, null, null) }), 'done')).toBe(false);
    expect(isUnassigned(fresh({ stageId: 's_work', steps: steps3(null, null, null), cancelledAt: NOW }), 'active')).toBe(false);
  });

  it('lists everyone on a task once', () => {
    expect(peopleOn(fresh({ helperIds: ['u_help', 'u_des'] })).sort()).toEqual(['u_am', 'u_des', 'u_help', 'u_lead']);
    expect(peopleOn(fresh({ steps: steps3(null, null, null) }))).toEqual([]);
    expect(stepAt(fresh(), 's_review')!.userId).toBe('u_lead');
    expect(stepAt(fresh(), 's_done')).toBeUndefined();
  });

  it('labels the four roles', () => {
    expect(Object.keys(ROLE_LABEL).sort()).toEqual(['contact', 'copy', 'owner', 'reviewer']);
  });
});

describe('the order of a board', () => {
  it('sorts by position and leaves archived stages out', () => {
    const mixed = [...stages].reverse();
    expect(sortStages(mixed).map((s) => s.id)).toEqual(['s_todo', 's_work', 's_review', 's_client', 's_sched', 's_done']);
    expect(sortStages(stages.map((s) => (s.id === 's_client' ? { ...s, archivedAt: NOW } : s))).map((s) => s.id)).toEqual(['s_todo', 's_work', 's_review', 's_sched', 's_done']);
    expect(mixed[0].id).toBe('s_done'); // the input is not reordered
  });

  it('finds the next stage', () => {
    expect(nextStage(fresh(), stages)!.id).toBe('s_work');
    expect(nextStage(fresh({ stageId: 's_client' }), stages)!.id).toBe('s_sched');
    expect(nextStage(fresh({ stageId: 's_done' }), stages)).toBeNull();
    expect(nextStage(fresh({ stageId: 'nowhere' }), stages)).toBeNull();
  });

  it('sends rework back to the stage where the thing is made', () => {
    expect(reworkStage(fresh({ stageId: 's_review' }), stages)!.id).toBe('s_work');
    expect(reworkStage(fresh({ stageId: 's_client' }), stages)!.id).toBe('s_work');
    expect(reworkStage(fresh({ stageId: 's_work' }), stages)).toBeNull();
    expect(reworkStage(fresh({ stageId: 's_todo' }), stages)).toBeNull();
    // With no main stage, the nearest active one before.
    const noMain = [mkStage('a', 'todo', 0), mkStage('b', 'active', 1), mkStage('c', 'active', 2), mkStage('d', 'review', 3)];
    expect(reworkStage(fresh({ stageId: 'd' }), noMain)!.id).toBe('c');
  });
});

describe('moving a task on', () => {
  it('starts work without changing hands: it was already in the owner’s queue', () => {
    const r = moveStage(fresh(), stage('s_work'), stages, NOW);
    expect(r.direction).toBe('forward');
    expect(r.task.stageId).toBe('s_work');
    expect(r.task.stageSince).toBe(NOW);
    expect(done(r.task)).toEqual(['todo', 'todo', 'todo']);
    expect(r.handedTo).toBeNull();
    expect(r.task.completedAt).toBeNull();
  });

  it('finishes the step it leaves and hands the task to the next stage’s owner', () => {
    const working = moveStage(fresh(), stage('s_work'), stages, NOW).task;
    const r = moveStage(working, stage('s_review'), stages, LATER);
    expect(done(r.task)).toEqual(['done', 'todo', 'todo']);
    expect(r.task.steps[0].doneAt).toBe(LATER);
    expect(r.handedTo).toBe('u_lead');
    expect(r.task.stageSince).toBe(LATER);
    const toClient = moveStage(r.task, stage('s_client'), stages, at('2026-11-20'));
    expect(done(toClient.task)).toEqual(['done', 'done', 'todo']);
    expect(toClient.handedTo).toBe('u_am');
    // The first step keeps the time it was really finished.
    expect(toClient.task.steps[0].doneAt).toBe(LATER);
  });

  it('finishes every step it skips over', () => {
    const r = moveStage(fresh(), stage('s_client'), stages, NOW);
    expect(done(r.task)).toEqual(['done', 'done', 'todo']);
    expect(r.handedTo).toBe('u_am');
  });

  it('hands to nobody when it is scheduled, and is not complete until it is done', () => {
    const atClient = fresh({ stageId: 's_client' });
    const r = moveStage(atClient, stage('s_sched'), stages, NOW);
    expect(done(r.task)).toEqual(['done', 'done', 'done']);
    expect(r.handedTo).toBeNull();
    expect(r.task.completedAt).toBeNull();
    const fin = moveStage(r.task, stage('s_done'), stages, LATER);
    expect(fin.task.completedAt).toBe(LATER);
    expect(fin.handedTo).toBeNull();
    expect(fin.direction).toBe('forward');
  });

  it('completes a task dragged straight to done, with every step finished', () => {
    const r = moveStage(fresh(), stage('s_done'), stages, NOW);
    expect(r.task.completedAt).toBe(NOW);
    expect(done(r.task)).toEqual(['done', 'done', 'done']);
    expect(r.task.steps.every((s) => s.doneAt === NOW)).toBe(true);
  });

  it('reopens the step it goes back to and every one after it', () => {
    let t = moveStage(fresh(), stage('s_client'), stages, NOW).task;
    const r = moveStage(t, stage('s_work'), stages, LATER, { changes: true });
    expect(r.direction).toBe('back');
    expect(done(r.task)).toEqual(['todo', 'todo', 'todo']);
    expect(r.task.changesRequested).toBe(true);
    expect(r.handedTo).toBe('u_des');
    expect(r.task.stageSince).toBe(LATER);
    // Back one stage only: the work stays done, the review is to do again.
    t = moveStage(fresh(), stage('s_client'), stages, NOW).task;
    const toReview = moveStage(t, stage('s_review'), stages, LATER);
    expect(done(toReview.task)).toEqual(['done', 'todo', 'todo']);
    expect(toReview.task.changesRequested).toBe(false); // moved back without anyone asking for changes
    expect(toReview.handedTo).toBe('u_lead');
  });

  it('clears "changes requested" as soon as the work moves forward again', () => {
    const back = moveStage(fresh({ stageId: 's_review' }), stage('s_work'), stages, NOW, { changes: true }).task;
    expect(back.changesRequested).toBe(true);
    const forward = moveStage(back, stage('s_review'), stages, LATER, { changes: true });
    expect(forward.task.changesRequested).toBe(false);
  });

  it('reopens a finished task: no longer complete, and back in someone’s hands', () => {
    const fin = moveStage(fresh(), stage('s_done'), stages, NOW).task;
    const r = moveStage(fin, stage('s_review'), stages, LATER, { changes: true });
    expect(r.task.completedAt).toBeNull();
    expect(done(r.task)).toEqual(['done', 'todo', 'todo']);
    expect(r.handedTo).toBe('u_lead');
    // Finished again later: the completion time is the new one.
    const again = moveStage(r.task, stage('s_done'), stages, at('2026-11-25'));
    expect(again.task.completedAt).toBe(at('2026-11-25'));
  });

  it('does nothing for a move to the stage it is in, or to a stage of another board', () => {
    const t = fresh({ stageId: 's_work' });
    const same = moveStage(t, stage('s_work'), stages, NOW);
    expect(same.direction).toBe('same');
    expect(same.task).toBe(t);
    expect(same.handedTo).toBeNull();
    const foreign = moveStage(t, mkStage('other_board_stage', 'review', 2, { boardId: 'b_video' }), stages, NOW);
    expect(foreign.direction).toBe('same');
    expect(foreign.task).toBe(t);
    // An archived stage is not on the board any more.
    const archived = stages.map((s) => (s.id === 's_review' ? { ...s, archivedAt: NOW } : s));
    expect(moveStage(t, archived.find((s) => s.id === 's_review')!, archived, NOW).direction).toBe('same');
  });

  it('never changes the task it was given', () => {
    const t = fresh();
    const snapshot = JSON.stringify(t);
    moveStage(t, stage('s_done'), stages, NOW);
    moveStage(fresh({ stageId: 's_client' }), stage('s_work'), stages, NOW, { changes: true });
    expect(JSON.stringify(t)).toBe(snapshot);
  });

  it('adds an unassigned step, in board order, for a stage the task had none for', () => {
    const t = fresh({ steps: [steps3('u_des', null, 'u_am')[0], steps3('u_des', null, 'u_am')[2]] });
    const r = moveStage(t, stage('s_review'), stages, NOW);
    expect(r.task.steps.map((s) => s.stageId)).toEqual(['s_work', 's_review', 's_client']);
    expect(r.task.steps[1]).toEqual({ stageId: 's_review', userId: null, plannedOn: null, estimateMin: 15, doneAt: null });
    expect(isUnassigned(r.task, 'review')).toBe(true);
    expect(r.handedTo).toBeNull();
  });

  it('says nothing changed hands when the same person owns both stages', () => {
    const solo = fresh({ stageId: 's_work', steps: steps3('u_des', 'u_des', 'u_am') });
    expect(moveStage(solo, stage('s_review'), stages, NOW).handedTo).toBeNull();
  });
});

describe('assigning a stage', () => {
  it('sets who does one stage and leaves the rest alone', () => {
    const t = assignStep(fresh(), 's_work', 'u_new', false, false);
    expect(t.steps.map((s) => s.userId)).toEqual(['u_new', 'u_lead', 'u_am']);
    expect(t.helperIds).toEqual([]);
  });

  it('with "rest", moves every later unfinished step the same person had', () => {
    const base = fresh({ steps: steps3('u_des', 'u_des', 'u_des') });
    expect(assignStep(base, 's_work', 'u_new', true, false).steps.map((s) => s.userId)).toEqual(['u_new', 'u_new', 'u_new']);
    expect(assignStep(base, 's_work', 'u_new', false, false).steps.map((s) => s.userId)).toEqual(['u_new', 'u_des', 'u_des']);
    // A step already finished keeps the name of who did it.
    const part = fresh({ stageId: 's_review', steps: steps3('u_des', 'u_des', 'u_des') });
    part.steps[0].doneAt = NOW;
    expect(assignStep(part, 's_review', 'u_new', true, false).steps.map((s) => s.userId)).toEqual(['u_des', 'u_new', 'u_new']);
  });

  it('does not sweep up other people’s steps', () => {
    expect(assignStep(fresh(), 's_work', 'u_new', true, false).steps.map((s) => s.userId)).toEqual(['u_new', 'u_lead', 'u_am']);
    // Nor every unassigned step when the stage had nobody.
    const empty = fresh({ steps: steps3(null, null, 'u_am') });
    expect(assignStep(empty, 's_work', 'u_new', true, false).steps.map((s) => s.userId)).toEqual(['u_new', null, 'u_am']);
  });

  it('keeps the previous person as a helper when asked, unless they still own a stage', () => {
    expect(assignStep(fresh(), 's_work', 'u_new', false, true).helperIds).toEqual(['u_des']);
    expect(assignStep(fresh(), 's_work', 'u_new', false, false).helperIds).toEqual([]);
    const both = fresh({ steps: steps3('u_des', 'u_des', 'u_am') });
    expect(assignStep(both, 's_work', 'u_new', false, true).helperIds).toEqual([]); // still the reviewer
    expect(assignStep(both, 's_work', 'u_new', true, true).helperIds).toEqual(['u_des']);
  });

  it('takes the new owner off the helper list: they are on the task properly now', () => {
    const t = assignStep(fresh({ helperIds: ['u_new', 'u_other'] }), 's_work', 'u_new', false, false);
    expect(t.helperIds).toEqual(['u_other']);
  });

  it('can clear a stage, and ignores a stage the task has no step for', () => {
    expect(assignStep(fresh(), 's_review', null, false, false).steps.map((s) => s.userId)).toEqual(['u_des', null, 'u_am']);
    const t = fresh();
    expect(assignStep(t, 's_done', 'u_new', false, false)).toBe(t);
    // Re-assigning to the same person changes nobody and adds no helper.
    expect(assignStep(fresh(), 's_work', 'u_des', false, true).helperIds).toEqual([]);
  });

  it('never changes the task it was given', () => {
    const t = fresh({ helperIds: ['u_x'] });
    const snapshot = JSON.stringify(t);
    assignStep(t, 's_work', 'u_new', true, true);
    expect(JSON.stringify(t)).toBe(snapshot);
  });
});

describe('how a due date reads', () => {
  const today = '2026-11-18'; // Wednesday

  it('says Dropped for a cancelled task, whatever else is true', () => {
    expect(dueState(fresh({ cancelledAt: NOW, dueOn: '2026-11-01' }), 'active', today, TZ)).toMatchObject({ label: 'Dropped', kind: 'dropped', tone: 'none' });
  });

  it('says when it was done, and never shows urgency on finished work', () => {
    expect(dueState(fresh({ completedAt: at('2026-11-18', '09:00'), dueOn: '2026-11-10' }), 'done', today, TZ)).toMatchObject({ label: 'Done today', tone: 'ok', kind: 'done' });
    expect(dueState(fresh({ completedAt: at('2026-11-16') }), 'done', today, TZ).label).toBe('Done Mon');
    expect(dueState(fresh({ completedAt: at('2026-11-12') }), 'done', today, TZ).label).toBe('Done Thu');
    expect(dueState(fresh({ completedAt: at('2026-11-11') }), 'done', today, TZ).label).toBe('Done 11 Nov');
    expect(dueState(fresh({ completedAt: at('2026-10-30') }), 'done', today, TZ).label).toBe('Done 30 Oct');
  });

  it('counts the days a task has waited on the client, and turns red at three', () => {
    const sent = (date: string) => fresh({ stageId: 's_client', stageSince: at(date), dueOn: '2026-11-10' });
    expect(dueState(sent('2026-11-18'), 'client', today, TZ)).toMatchObject({ label: 'Sent today', tone: 'warn', kind: 'waiting', days: 0 });
    expect(dueState(sent('2026-11-17'), 'client', today, TZ)).toMatchObject({ label: 'Waiting 1d', tone: 'warn' });
    expect(dueState(sent('2026-11-16'), 'client', today, TZ)).toMatchObject({ label: 'Waiting 2d', tone: 'warn', days: 2 });
    expect(dueState(sent('2026-11-15'), 'client', today, TZ)).toMatchObject({ label: 'Waiting 3d', tone: 'bad', days: 3 });
    expect(dueState(sent('2026-11-14'), 'client', today, TZ)).toMatchObject({ label: 'Waiting 4d', tone: 'bad' });
    // Waiting on the client is not "late": the due date is not what is shown.
    expect(dueState(sent('2026-11-17'), 'client', today, TZ).kind).toBe('waiting');
    expect(waitingDays(sent('2026-11-14'), 'client', today, TZ)).toBe(4);
    expect(waitingDays(sent('2026-11-14'), 'active', today, TZ)).toBeNull();
    expect(waitingDays({ ...sent('2026-11-14'), completedAt: NOW }, 'client', today, TZ)).toBeNull();
  });

  it('shows the publish time for scheduled work', () => {
    const t = fresh({ stageId: 's_sched', publishAt: at('2026-11-19', '18:00'), dueOn: '2026-11-10' });
    expect(dueState(t, 'scheduled', today, TZ)).toMatchObject({ label: 'Thu 19 · 6:00 PM', kind: 'scheduled', tone: 'none' });
  });

  it('says how late open work is', () => {
    expect(dueState(fresh({ dueOn: '2026-11-17' }), 'active', today, TZ)).toMatchObject({ label: '1 day late', tone: 'bad', kind: 'late', days: 1 });
    expect(dueState(fresh({ dueOn: '2026-11-15' }), 'review', today, TZ)).toMatchObject({ label: '3 days late', tone: 'bad', days: 3 });
    expect(dueState(fresh({ dueOn: '2026-10-28' }), 'todo', today, TZ).label).toBe('21 days late');
  });

  it('says Today, or the time when the task has one', () => {
    expect(dueState(fresh({ dueOn: today }), 'active', today, TZ)).toMatchObject({ label: 'Today', tone: 'warn', kind: 'today' });
    expect(dueState(fresh({ dueOn: today, dueTime: '17:00' }), 'active', today, TZ).label).toBe('5:00 PM');
  });

  it('shows the weekday for work due soon and the date for work far off', () => {
    expect(dueState(fresh({ dueOn: '2026-11-20' }), 'active', today, TZ)).toMatchObject({ label: 'Fri 20', tone: 'none', kind: 'upcoming' });
    expect(dueState(fresh({ dueOn: '2026-11-30' }), 'active', today, TZ).label).toBe('Mon 30');
    expect(dueState(fresh({ dueOn: '2026-12-01' }), 'active', today, TZ).label).toBe('Tue 1'); // 13 days out
    expect(dueState(fresh({ dueOn: '2026-12-02' }), 'active', today, TZ).label).toBe('2 Dec'); // 14 days out, another month
    expect(dueState(fresh({ dueOn: '2027-01-15' }), 'active', today, TZ).label).toBe('15 Jan');
  });

  it('ranks late first, then waiting too long, today, waiting, upcoming, scheduled, done, dropped', () => {
    const rank = (t: Task, kind: Parameters<typeof dueState>[1]) => dueState(t, kind, today, TZ).rank;
    const order = [
      rank(fresh({ dueOn: '2026-11-17' }), 'active'),
      rank(fresh({ stageId: 's_client', stageSince: at('2026-11-14') }), 'client'),
      rank(fresh({ dueOn: today }), 'active'),
      rank(fresh({ stageId: 's_client', stageSince: at('2026-11-17') }), 'client'),
      rank(fresh({ dueOn: '2026-11-20' }), 'active'),
      rank(fresh({ stageId: 's_sched', publishAt: at('2026-11-19', '18:00') }), 'scheduled'),
      rank(fresh({ completedAt: NOW }), 'done'),
      rank(fresh({ cancelledAt: NOW }), 'active'),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
  });

  it('calls a task late only while it is open and past due', () => {
    expect(isLate(fresh({ dueOn: '2026-11-17' }), today)).toBe(true);
    expect(isLate(fresh({ dueOn: today }), today)).toBe(false);
    expect(isLate(fresh({ dueOn: '2026-11-17', completedAt: NOW }), today)).toBe(false);
    expect(isLate(fresh({ dueOn: '2026-11-17', cancelledAt: NOW }), today)).toBe(false);
  });

  it('rolls an unfinished step that is past its day onto today', () => {
    const t = fresh({ dueOn: '2026-11-20' });
    expect(stepDay({ ...t.steps[0], plannedOn: '2026-11-16' }, t, today)).toBe(today);
    expect(stepDay({ ...t.steps[0], plannedOn: '2026-11-19' }, t, today)).toBe('2026-11-19');
    expect(stepDay({ ...t.steps[0], plannedOn: null }, t, today)).toBe('2026-11-20'); // no day of its own: the due date
    expect(tomorrowOf('2026-11-30')).toBe('2026-12-01');
  });
});
