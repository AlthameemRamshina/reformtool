/**
 * Tasks: creating, moving through stages (which hands the work on), assigning, scheduling,
 * dropping, time, and client approvals — including what a client does on a public link.
 */
import { canAssignTask, canEditTask, canRunApproval, canSeeClient, canSeeTask, mayLogTime, moveBlockedBy } from '@/domain/access';
import { buildSteps, type StepPeople } from '@/domain/plans';
import { assignStep, moveStage, nextStage, reworkStage, sortStages, stepAt } from '@/domain/tasks';
import { fmtSpan, spanMinutes, spanProblem } from '@/domain/spans';
import type { Approval, BrandTheme, Currency, FileLink, HHMM, ID, ISODate, MonthKey, Span, Stage, Task, TaskEventKind, TS } from '@/domain/types';
import { fmtDate, isISODate, isMonthKey, monthKey, timeOfTs, tsOf } from '@/lib/dates';
import { isWebLink, newId, newToken } from '@/lib/util';
import { now as clockNow } from '../clock';
import { act, asSystem, type Ctx, type UserCtx } from '../ctx';
import { store } from '../store';
import { closeTimerAfterMove, dayChanged } from './timer';

const link = (id: ID) => `/projects?task=${id}`;

function event(c: Ctx, taskId: ID, kind: TaskEventKind, text: string, extra: { fromStageId?: ID; toStageId?: ID; fromUserId?: ID | null; toUserId?: ID | null } = {}): void {
  c.add('taskEvents', { taskId, at: c.now, actorId: c.actor.id, kind, text, ...extra });
}

function label(c: Ctx, t: Task): string {
  const client = t.clientId ? c.find('clients', t.clientId)?.name : null;
  return client ? `${client} · ${t.title}` : t.title;
}

function live(c: Ctx, t: Task): void {
  if (t.cancelledAt) c.invalid('This task was dropped. Bring it back before changing it.');
}

// ---------------------------------------------------------------- create and edit

export interface TaskInput {
  title: string;
  description?: string;
  clientId: ID | null;
  boardId: ID;
  /** Defaults to the board's first stage. */
  stageId?: ID;
  type?: string;
  /** `extra` is work a client asked for outside the plan; `manual` is anything else. */
  origin?: 'extra' | 'manual';
  dueOn: ISODate;
  dueTime?: HHMM | null;
  estimateMin?: number;
  priority?: Task['priority'];
  people?: Partial<StepPeople>;
  platforms?: string[];
  publishAt?: TS | null;
  /** The month the work counts toward. Defaults to the month it is due in. */
  workMonth?: MonthKey;
  extra?: { amount: number; currency: Currency } | null;
  pr?: Task['pr'];
  dependsOnId?: ID | null;
  checklist?: string[];
}

export const createTask = (input: TaskInput) =>
  act((c: UserCtx) => {
    c.need('tasks.create');
    const title = input.title.trim();
    if (!title) c.invalid('Give the task a title.');
    const board = c.get('boards', input.boardId, 'board');
    if (board.archivedAt) c.invalid(`${board.name} is archived.`);
    const stages = c.stagesOf(board.id);
    if (!stages.length) c.invalid(`${board.name} has no stages yet. Add them in Settings.`);
    const stage = input.stageId ? stages.find((s) => s.id === input.stageId) : stages[0];
    if (!stage) c.invalid('That stage is not on this board.');
    if (stage.kind === 'done') c.invalid('A new task cannot start as done.');
    if (!isISODate(input.dueOn)) c.invalid('Choose a due date.');
    const client = input.clientId ? c.get('clients', input.clientId, 'client') : null;
    if (client) {
      c.check(canSeeClient(c.acc, client), 'You cannot add work for that client.');
      if (client.archivedAt) c.invalid(`${client.name} is archived.`);
    }
    const origin = input.origin ?? 'manual';
    if (origin === 'extra' && !client) c.invalid('An extra is for a client. Choose which one.');
    const estimateMin = Math.max(0, Math.round(input.estimateMin ?? 60));
    const people: StepPeople = { owner: input.people?.owner ?? null, copy: input.people?.copy ?? null, reviewer: input.people?.reviewer ?? null, contact: input.people?.contact ?? client?.accountManagerId ?? null };
    for (const [role, uid] of Object.entries(people)) {
      c.needPerson(uid, role);
      // Putting your own name on a task is always allowed; naming someone else is assigning.
      if (uid && uid !== c.me && role !== 'contact' && c.scope('tasks.assign') === 'none') c.forbid('You can add tasks for yourself. Assigning others needs a lead.');
    }
    const workMonth = input.workMonth ?? monthKey(input.dueOn);
    if (!isMonthKey(workMonth)) c.invalid('Choose the month this work counts toward.');
    if (input.dependsOnId) c.get('tasks', input.dependsOnId, 'task it waits on');
    if (input.extra && !(input.extra.amount >= 0)) c.invalid('Enter what the extra is worth.');
    let steps = buildSteps(stages, people, estimateMin, input.dueOn, c.cal, c.today);
    // Starting part-way along the board: everything before that stage is already done.
    const startAt = stages.findIndex((s) => s.id === stage.id);
    steps = steps.map((s) => (stages.findIndex((x) => x.id === s.stageId) < startAt ? { ...s, doneAt: c.now } : s));
    const row = c.add('tasks', {
      title,
      description: (input.description ?? '').trim(),
      clientId: client?.id ?? null,
      boardId: board.id,
      stageId: stage.id,
      type: (input.type ?? '').trim() || 'Task',
      origin,
      workMonth,
      planLineKey: null,
      seq: null,
      steps,
      helperIds: [],
      dueOn: input.dueOn,
      dueTime: input.dueTime ?? null,
      estimateMin,
      priority: input.priority ?? 'normal',
      platforms: input.platforms ?? [],
      publishAt: input.publishAt ?? null,
      dependsOnId: input.dependsOnId ?? null,
      checklist: (input.checklist ?? []).filter((x) => x.trim()).map((text) => ({ id: newId('ck'), text: text.trim(), done: false })),
      changesRequested: false,
      extra: origin === 'extra' ? { amount: c.can('clients.money') ? (input.extra?.amount ?? 0) : 0, currency: input.extra?.currency ?? client!.currency, state: 'quoted' } : null,
      pr: cleanPr(c, input.pr ?? null),
      dueMoves: 0,
      stageSince: c.now,
      createdAt: c.now,
      createdBy: c.me,
      completedAt: null,
      cancelledAt: null,
      cancelReason: '',
    });
    c.refreshAccess();
    event(c, row.id, 'created', origin === 'extra' ? 'Added as an extra' : 'Added');
    c.audit('task', row.id, 'created', `Added ${label(c, row)}`);
    for (const uid of new Set(steps.map((s) => s.userId))) c.notify(uid, 'assigned', `New task: ${row.title}`, client?.name ?? board.name, link(row.id));
    return row;
  });

export type TaskPatch = Partial<Pick<Task, 'title' | 'description' | 'type' | 'priority' | 'platforms' | 'publishAt' | 'estimateMin' | 'dependsOnId' | 'checklist' | 'pr' | 'dueTime'>> & { extra?: Task['extra'] };

export const updateTask = (id: ID, patch: TaskPatch) =>
  act((c: UserCtx) => {
    const before = c.get('tasks', id, 'task');
    c.check(canEditTask(c.acc, before));
    live(c, before);
    const next: Task = { ...before };
    if (patch.title !== undefined) {
      if (!patch.title.trim()) c.invalid('A task needs a title.');
      next.title = patch.title.trim();
    }
    if (patch.description !== undefined) next.description = patch.description;
    if (patch.type !== undefined) next.type = patch.type.trim() || before.type;
    if (patch.priority !== undefined) next.priority = patch.priority;
    if (patch.platforms !== undefined) next.platforms = patch.platforms;
    if (patch.publishAt !== undefined) next.publishAt = patch.publishAt;
    if (patch.dueTime !== undefined) next.dueTime = patch.dueTime;
    if (patch.checklist !== undefined) next.checklist = patch.checklist.filter((x) => x.text.trim()).map((x) => ({ id: x.id || newId('ck'), text: x.text.trim(), done: !!x.done }));
    if (patch.estimateMin !== undefined) {
      if (!(patch.estimateMin >= 0)) c.invalid('Enter how long it takes.');
      next.estimateMin = Math.round(patch.estimateMin);
      const mainIds = new Set(
        c
          .stagesOf(before.boardId)
          .filter((s) => s.main)
          .map((s) => s.id),
      );
      next.steps = next.steps.map((s) => (mainIds.has(s.stageId) ? { ...s, estimateMin: next.estimateMin } : s));
    }
    if (patch.dependsOnId !== undefined) {
      if (patch.dependsOnId === id) c.invalid('A task cannot wait on itself.');
      if (patch.dependsOnId) {
        // Refuse a loop: A waits on B waits on A.
        let cur = c.get('tasks', patch.dependsOnId, 'task it waits on');
        for (let i = 0; i < 20 && cur.dependsOnId; i++) {
          if (cur.dependsOnId === id) c.invalid('Those two tasks would wait on each other.');
          const nxt = c.find('tasks', cur.dependsOnId);
          if (!nxt) break;
          cur = nxt;
        }
      }
      next.dependsOnId = patch.dependsOnId;
    }
    if (patch.pr !== undefined) {
      c.need('pr.edit', 'Only the PR desk records pitches and coverage.');
      next.pr = cleanPr(c, patch.pr);
    }
    if (patch.extra !== undefined) {
      c.need('clients.money', 'You cannot see or change what an extra is worth.');
      if (before.origin !== 'extra') c.invalid('Only an extra carries an amount.');
      next.extra = patch.extra;
    }
    const row = c.put('tasks', next);
    const onlyChecklist = Object.keys(patch).length === 1 && patch.checklist !== undefined;
    if (!onlyChecklist) {
      event(c, id, 'edited', 'Details edited');
      c.audit('task', id, 'edited', `Edited ${label(c, row)}`, before, row);
    }
    return row;
  });

// ---------------------------------------------------------------- stages

function moveInner(c: Ctx, before: Task, to: Stage, opts: { changes?: boolean; note?: string } = {}): Task {
  live(c, before);
  if (to.boardId !== before.boardId) c.invalid('That stage is on another board.');
  if (to.archivedAt) c.invalid(`${to.name} is archived.`);
  const stages = c.stagesOf(before.boardId);
  const from = stages.find((s) => s.id === before.stageId);
  const res = moveStage(before, to, stages, c.now, { changes: opts.changes });
  if (res.direction === 'same') return before;
  const row = c.put('tasks', res.task);
  const note = opts.note?.trim();
  event(c, row.id, opts.changes ? 'review' : 'stage', `${from?.name ?? 'Stage'} → ${to.name}${opts.changes ? ' · changes asked for' : ''}${note ? ` · ${note}` : ''}`, { fromStageId: before.stageId, toStageId: to.id });
  if (note) c.add('taskComments', { taskId: row.id, authorId: c.actor.id, authorName: c.actor.id ? null : c.actor.name, body: note, at: c.now });
  if (res.handedTo) {
    const title = opts.changes ? `Changes asked for: ${row.title}` : `Your turn: ${row.title}`;
    c.notify(res.handedTo, opts.changes ? 'review' : 'handoff', title, `${label(c, row)} is in ${to.name}${note ? ` — ${note}` : ''}`, link(row.id));
  }
  // Finished, or someone else's turn now: the mover's own timer on it is closed.
  closeTimerAfterMove(c, row, to.kind);
  return row;
}

/** A feature's links are clicked by other people: only full web addresses are kept. */
function cleanPr(c: Ctx, pr: Task['pr']): Task['pr'] {
  if (!pr) return null;
  const url = pr.url.trim();
  const screenshotUrl = pr.screenshotUrl.trim();
  if (url && !isWebLink(url)) c.invalid('The link to the coverage starts with https://');
  if (screenshotUrl && !isWebLink(screenshotUrl)) c.invalid('The link to the screenshot starts with https://');
  return { ...pr, url, screenshotUrl };
}

/** Refuses a move that would pass a review or a client approval the person may not sign off. */
function mayMove(c: UserCtx, t: Task, to: Stage, opts: { changes?: boolean } = {}): void {
  const stop = moveBlockedBy(c.acc, t, to, sortStages(c.stagesOf(t.boardId)), opts);
  if (!stop) return;
  if (stop.kind === 'client') c.forbid(`${stop.name} is passed by whoever runs this client’s approvals, once the client has answered.`);
  c.forbid(opts.changes && stop.id === t.stageId && to.position < stop.position ? `Asking for changes in ${stop.name} is for its reviewer, or for someone who assigns this work.` : `${stop.name} is passed by its reviewer, or by someone who assigns this work.`);
}

export const moveTask = (id: ID, stageId: ID, opts: { changes?: boolean; note?: string } = {}) =>
  act((c: UserCtx) => {
    const before = c.get('tasks', id, 'task');
    c.check(canEditTask(c.acc, before));
    const to = c.get('stages', stageId, 'stage');
    if (opts.changes && !opts.note?.trim()) c.invalid('Say what needs to change.');
    mayMove(c, before, to, opts);
    return moveInner(c, before, to, opts);
  });

/** Move a set of tasks on one board to one of its stages. */
export const moveTasks = (ids: ID[], stageId: ID) =>
  act((c: UserCtx) => {
    const to = c.get('stages', stageId, 'stage');
    let moved = 0;
    for (const id of ids) {
      const before = c.get('tasks', id, 'task');
      c.check(canEditTask(c.acc, before));
      mayMove(c, before, to);
      if (moveInner(c, before, to) !== before) moved++;
    }
    return moved;
  });

// ---------------------------------------------------------------- people and days

export const assignTask = (id: ID, stageId: ID, userId: ID | null, opts: { rest?: boolean; keepHelper?: boolean } = {}) =>
  act((c: UserCtx) => {
    const before = c.get('tasks', id, 'task');
    live(c, before);
    const step = stepAt(before, stageId);
    if (!step) c.invalid('That stage is not one of this task’s steps.');
    if (step.userId === userId) return before;
    // Picking up work nobody has is open to anyone who can work the task. A review or a client approval
    // is given, not taken: otherwise the way past a review would be to make yourself its reviewer.
    const stepKind = c.kindOf(stageId);
    const pickUp = userId === c.me && step.userId == null && stepKind !== 'review' && stepKind !== 'client' && canEditTask(c.acc, before);
    c.check(pickUp || canAssignTask(c.acc, before), 'You cannot change who is on this task.');
    c.needPerson(userId);
    const row = c.put('tasks', assignStep(before, stageId, userId, !!opts.rest, !!opts.keepHelper));
    c.refreshAccess();
    const stage = c.find('stages', stageId);
    event(c, id, 'assign', `${stage?.name ?? 'Stage'}: ${c.name(step.userId)} → ${c.name(userId)}`, { fromUserId: step.userId, toUserId: userId });
    c.audit('task', id, 'assigned', `${label(c, row)}: ${stage?.name ?? ''} ${c.name(step.userId)} → ${c.name(userId)}`);
    c.notify(userId, 'assigned', `Assigned to you: ${row.title}`, `${label(c, row)} · ${stage?.name ?? ''}`, link(id));
    c.notify(step.userId, 'assigned', `Taken off your list: ${row.title}`, `${stage?.name ?? ''} now belongs to ${c.name(userId)}`, link(id));
    return row;
  });

export const setHelpers = (id: ID, helperIds: ID[]) =>
  act((c: UserCtx) => {
    const before = c.get('tasks', id, 'task');
    c.check(canAssignTask(c.acc, before) || canEditTask(c.acc, before));
    live(c, before);
    for (const h of helperIds) c.needPerson(h);
    const row = c.set('tasks', id, { helperIds: [...new Set(helperIds)] });
    for (const h of helperIds) if (!before.helperIds.includes(h)) c.notify(h, 'assigned', `You are helping on: ${row.title}`, label(c, row), link(id));
    return row;
  });

/** Lay the unfinished steps backward from a due date; finished steps keep their day. */
function relay(c: Ctx, t: Task, dueOn: ISODate): Task['steps'] {
  const stages = c.stagesOf(t.boardId);
  const fresh = buildSteps(stages, { owner: null, copy: null, reviewer: null, contact: null }, t.estimateMin, dueOn, c.cal, c.today);
  const dayOf = new Map(fresh.map((s) => [s.stageId, s.plannedOn]));
  return t.steps.map((s) => (s.doneAt ? s : { ...s, plannedOn: dayOf.get(s.stageId) ?? dueOn }));
}

export const setTaskDue = (id: ID, dueOn: ISODate, opts: { reason?: string } = {}) =>
  act((c: UserCtx) => {
    const before = c.get('tasks', id, 'task');
    c.check(canEditTask(c.acc, before));
    live(c, before);
    if (!isISODate(dueOn)) c.invalid('Choose a due date.');
    if (dueOn === before.dueOn) return before;
    // Someone doing the work may ask for time; moving a client's deadline is the lead's call.
    if (before.origin === 'plan' && c.scope('tasks.assign') === 'none' && !c.acc.managed.has(before.clientId ?? '')) c.forbid('Ask your lead or the account manager to move a planned deliverable’s date.');
    const publishAt = before.publishAt ? tsOf(dueOn, timeOfTs(before.publishAt, c.tz), c.tz) : null;
    const row = c.put('tasks', { ...before, dueOn, publishAt, steps: relay(c, before, dueOn), dueMoves: before.dueMoves + 1 });
    event(c, id, 'due', `Due date ${fmtDate(before.dueOn)} → ${fmtDate(dueOn)}${opts.reason?.trim() ? ` · ${opts.reason.trim()}` : ''}`);
    c.audit('task', id, 'due_moved', `${label(c, row)}: due ${fmtDate(before.dueOn)} → ${fmtDate(dueOn)}`);
    return row;
  });

/** Put one step on another day, or give it to someone else. */
export const scheduleStep = (id: ID, stageId: ID, patch: { plannedOn?: ISODate; userId?: ID | null }) =>
  act((c: UserCtx) => {
    const before = c.get('tasks', id, 'task');
    live(c, before);
    const step = stepAt(before, stageId);
    if (!step) c.invalid('That stage is not one of this task’s steps.');
    if (step.doneAt) c.invalid('That step is already done.');
    const changesPerson = patch.userId !== undefined && patch.userId !== step.userId;
    const mineToPlan = step.userId === c.me && !changesPerson && canEditTask(c.acc, before);
    c.check(mineToPlan || (c.can('workload.balance') && canSeeTask(c.acc, before)) || canAssignTask(c.acc, before), 'You can plan your own days. Moving other people’s work needs a lead.');
    if (patch.plannedOn !== undefined && !isISODate(patch.plannedOn)) c.invalid('Choose a day.');
    if (patch.plannedOn && patch.plannedOn < c.today) c.invalid('Work cannot be planned for a day that has passed.');
    let next = before;
    if (changesPerson) {
      c.needPerson(patch.userId);
      next = assignStep(next, stageId, patch.userId ?? null, false, false);
    }
    if (patch.plannedOn) next = { ...next, steps: next.steps.map((s) => (s.stageId === stageId ? { ...s, plannedOn: patch.plannedOn! } : s)) };
    if (next === before) return before;
    const row = c.put('tasks', next);
    c.refreshAccess();
    const stage = c.find('stages', stageId);
    const bits = [changesPerson ? `${c.name(step.userId)} → ${c.name(patch.userId)}` : '', patch.plannedOn && patch.plannedOn !== step.plannedOn ? `planned for ${fmtDate(patch.plannedOn)}` : ''].filter(Boolean).join(', ');
    event(c, id, changesPerson ? 'assign' : 'schedule', `${stage?.name ?? 'Stage'}: ${bits}`, changesPerson ? { fromUserId: step.userId, toUserId: patch.userId ?? null } : {});
    if (changesPerson) {
      c.notify(patch.userId, 'assigned', `Assigned to you: ${row.title}`, `${label(c, row)} · ${stage?.name ?? ''}`, link(id));
      c.notify(step.userId, 'assigned', `Taken off your list: ${row.title}`, `${stage?.name ?? ''} now belongs to ${c.name(patch.userId)}`, link(id));
    }
    return row;
  });

// ---------------------------------------------------------------- dropping

export const cancelTasks = (ids: ID | ID[], reason: string) =>
  act((c: UserCtx) => {
    c.need('tasks.cancel');
    if (!reason.trim()) c.invalid('Say why the work is being dropped.');
    let n = 0;
    for (const id of Array.isArray(ids) ? ids : [ids]) {
      const before = c.get('tasks', id, 'task');
      c.check(canSeeTask(c.acc, before));
      if (before.cancelledAt) continue;
      if (before.completedAt) c.invalid(`${before.title} is already done and cannot be dropped.`);
      c.set('tasks', id, { cancelledAt: c.now, cancelReason: reason.trim() });
      event(c, id, 'cancelled', `Dropped: ${reason.trim()}`);
      c.audit('task', id, 'dropped', `Dropped ${label(c, before)}: ${reason.trim()}`);
      n++;
    }
    return n;
  });

export const restoreTask = (id: ID) =>
  act((c: UserCtx) => {
    c.need('tasks.cancel');
    const before = c.get('tasks', id, 'task');
    c.check(canSeeTask(c.acc, before));
    if (!before.cancelledAt) return before;
    const row = c.set('tasks', id, { cancelledAt: null, cancelReason: '' });
    event(c, id, 'restored', 'Brought back');
    c.audit('task', id, 'restored', `Brought back ${label(c, row)}`);
    return row;
  });

// ---------------------------------------------------------------- comments and time

export const addTaskComment = (id: ID, body: string) =>
  act((c: UserCtx) => {
    const task = c.get('tasks', id, 'task');
    c.check(canSeeTask(c.acc, task));
    if (!body.trim()) c.invalid('Write the comment first.');
    const row = c.add('taskComments', { taskId: id, authorId: c.me, authorName: null, body: body.trim(), at: c.now });
    // Everyone on the task hears about it.
    const people = new Set<ID>([...task.steps.map((s) => s.userId).filter((x): x is ID => !!x), ...task.helperIds]);
    for (const uid of people) c.notify(uid, 'mention', `${c.name(c.me)} commented on ${task.title}`, body.trim().slice(0, 140), link(id));
    return row;
  });

export const deleteTaskComment = (commentId: ID) =>
  act((c: UserCtx) => {
    const row = c.get('taskComments', commentId, 'comment');
    c.check(row.authorId === c.me, 'Only its author can delete a comment.');
    c.del('taskComments', commentId);
  });

export interface LogTimeInput {
  date: ISODate;
  /** How long. Left out when the time is given as "from – to": it is then the length of that stretch. */
  minutes?: number;
  /** When, by the clock, in the workspace's timezone: both or neither. Kept on the entry, so the day's report says when. */
  from?: HHMM;
  to?: HHMM;
  note?: string;
}

export const logTime = (id: ID, input: LogTimeInput) =>
  act((c: UserCtx) => {
    const task = c.get('tasks', id, 'task');
    c.check(mayLogTime(c.acc, task), 'You can log time on tasks you are on.');
    if (!isISODate(input.date)) c.invalid('Choose the day.');
    if (input.date > c.today) c.invalid('Time cannot be logged for a day that has not happened.');
    let span: Span | null = null;
    if (input.from || input.to) {
      const problem = spanProblem(input.from ?? '', input.to ?? '');
      if (problem) c.invalid(problem);
      span = { from: input.from!, to: input.to! };
      if (input.date === c.today && span.to > timeOfTs(c.now, c.tz)) c.invalid('That time has not come yet. Log it once the work is done, or use the timer.');
    }
    const minutes = Math.round(input.minutes ?? (span ? spanMinutes(span) : 0));
    if (!(minutes > 0) || minutes > 24 * 60) c.invalid('Enter the time spent, up to 24 hours.');
    const row = c.add('timeLogs', { taskId: id, userId: c.me, date: input.date, minutes, note: (input.note ?? '').trim(), at: c.now, ...(span ? { spans: [span] } : {}) });
    event(c, id, 'time', `${c.name(c.me)} logged ${minutes} min${span ? ` · ${fmtSpan(span)}` : ''}`);
    dayChanged(c, input.date);
    return row;
  });

export const deleteTime = (logId: ID) =>
  act((c: UserCtx) => {
    const row = c.get('timeLogs', logId, 'time entry');
    c.check(row.userId === c.me || c.scope('time.view') === 'all', 'Only the person who logged it can remove a time entry.');
    c.del('timeLogs', logId);
    // Somebody else's report is theirs to change: only the writer's own is marked.
    if (row.userId === c.me) dayChanged(c, row.date);
  });

// ---------------------------------------------------------------- client approval

function clientStage(c: Ctx, t: Task): Stage | undefined {
  return c.stagesOf(t.boardId).find((s) => s.kind === 'client');
}

function decide(c: Ctx, approval: Approval, decision: 'approved' | 'changes', byName: string, comment: string, recordedBy: ID | null): Approval {
  const task = c.get('tasks', approval.taskId, 'task');
  const row = c.set('approvals', approval.id, { decidedAt: c.now, decision, decidedByName: byName.trim(), comment: comment.trim(), recordedBy });
  const text = decision === 'approved' ? `${byName.trim()} approved it` : `${byName.trim()} asked for changes`;
  event(c, task.id, 'approval_decided', `Round ${approval.round}: ${text}${recordedBy ? ' (recorded by the account manager)' : ''}`);
  if (comment.trim()) c.add('taskComments', { taskId: task.id, authorId: null, authorName: `${byName.trim()} (client)`, body: comment.trim(), at: c.now });
  // The work moves only if it is still waiting on the client.
  if (!task.cancelledAt && c.kindOf(task.stageId) === 'client') {
    const stages = c.stagesOf(task.boardId);
    if (decision === 'approved') {
      const next = nextStage(task, stages);
      if (next) moveInner(c, task, next);
    } else {
      const back = reworkStage(task, stages);
      if (back) moveInner(c, task, back, { changes: true, note: comment.trim() ? undefined : 'The client asked for changes' });
    }
  }
  const contact = task.steps.find((s) => s.stageId === clientStage(c, task)?.id)?.userId ?? (task.clientId ? c.find('clients', task.clientId)?.accountManagerId : null);
  c.notify(contact, 'approval', decision === 'approved' ? `Client approved: ${task.title}` : `Client asked for changes: ${task.title}`, comment.trim() || label(c, task), link(task.id));
  return row;
}

/** Send work to the client: a new round with its own link, or the open round again with a fresh expiry. */
export const sendForApproval = (taskId: ID) =>
  act((c: UserCtx) => {
    let task = c.get('tasks', taskId, 'task');
    c.check(canRunApproval(c.acc, task));
    live(c, task);
    if (!task.clientId) c.invalid('Only a client’s work can be sent for approval.');
    if (task.completedAt) c.invalid('This task is already done.');
    const stage = clientStage(c, task);
    if (!stage) c.invalid('This board has no client approval stage. Add one in Settings to send work to clients.');
    // Sending to the client does not jump an internal review the sender could not have passed.
    if (task.stageId !== stage.id) mayMove(c, task, stage);
    const rounds = c.all('approvals').filter((a) => a.taskId === taskId);
    const expiresAt = new Date(Date.parse(c.now) + c.tenant.settings.approvalLinkDays * 86_400_000).toISOString();
    const open = rounds.find((a) => !a.decidedAt);
    let approval: Approval;
    if (open) {
      approval = c.set('approvals', open.id, { expiresAt, sentAt: c.now, sentBy: c.me });
      event(c, taskId, 'approval_sent', `Round ${open.round} sent again to the client`);
    } else {
      approval = c.add('approvals', { taskId, clientId: task.clientId, round: rounds.reduce((n, a) => Math.max(n, a.round), 0) + 1, token: newToken(), sentAt: c.now, sentBy: c.me, expiresAt, openedAt: null, opens: 0, decidedAt: null, decision: null, decidedByName: '', comment: '', recordedBy: null });
      event(c, taskId, 'approval_sent', `Round ${approval.round} sent to the client`);
    }
    if (task.stageId !== stage.id) task = moveInner(c, task, stage);
    c.audit('approval', taskId, 'sent', `Sent ${label(c, task)} to the client (round ${approval.round})`);
    return approval;
  });

/** Record what the client said on a call or a message, without the link. */
export const recordApproval = (taskId: ID, decision: 'approved' | 'changes', input: { byName: string; comment?: string }) =>
  act((c: UserCtx) => {
    const task = c.get('tasks', taskId, 'task');
    c.check(canRunApproval(c.acc, task));
    live(c, task);
    if (!task.clientId) c.invalid('Only a client’s work has client approval.');
    if (!input.byName.trim()) c.invalid('Say who at the client decided.');
    if (decision === 'changes' && !input.comment?.trim()) c.invalid('Write down what the client wants changed.');
    const rounds = c.all('approvals').filter((a) => a.taskId === taskId);
    const open =
      rounds.find((a) => !a.decidedAt) ??
      c.add('approvals', { taskId, clientId: task.clientId, round: rounds.reduce((n, a) => Math.max(n, a.round), 0) + 1, token: newToken(), sentAt: c.now, sentBy: c.me, expiresAt: c.now, openedAt: null, opens: 0, decidedAt: null, decision: null, decidedByName: '', comment: '', recordedBy: null });
    const row = decide(c, open, decision, input.byName, input.comment ?? '', c.me);
    c.audit('approval', taskId, 'recorded', `Recorded the client’s answer on ${label(c, task)}: ${decision === 'approved' ? 'approved' : 'changes'}`);
    return row;
  });

// ---- the public link: no sign-in, one token, one task

export interface PublicApproval {
  state: 'open' | 'decided' | 'expired';
  workspace: { name: string; wordmark: [string, string]; logoUrl: string | null; brand: BrandTheme };
  clientName: string;
  task: { title: string; type: string; description: string; dueOn: ISODate; platforms: string[]; publishAt: TS | null };
  files: Array<Pick<FileLink, 'id' | 'name' | 'url' | 'kind'>>;
  round: number;
  sentAt: TS;
  expiresAt: TS;
  decision: Approval['decision'];
  decidedByName: string;
  decidedAt: TS | null;
  comment: string;
  /** Earlier rounds, oldest first: what was asked for before. */
  earlier: Array<{ round: number; decision: Approval['decision']; decidedByName: string; decidedAt: TS | null; comment: string }>;
  /** A later round has been sent since, so this link is no longer the one to answer. */
  superseded: boolean;
}

function byToken(token: string): Approval | undefined {
  return token ? store.getState().tables.approvals.find((a) => a.token === token) : undefined;
}

/** What a client sees on the link. Shows this task and nothing else of the workspace. */
export function approvalByToken(token: string): PublicApproval | null {
  const a = byToken(token);
  if (!a) return null;
  const t = store.getState().tables;
  const tenant = t.tenants.find((x) => x.id === a.tenantId);
  const task = t.tasks.find((x) => x.id === a.taskId && x.tenantId === a.tenantId);
  const client = t.clients.find((x) => x.id === a.clientId && x.tenantId === a.tenantId);
  if (!tenant || tenant.status !== 'active' || !task || !client) return null;
  const state: PublicApproval['state'] = a.decidedAt ? 'decided' : a.expiresAt <= clockNow() ? 'expired' : 'open';
  return {
    state,
    workspace: { name: tenant.name, wordmark: tenant.wordmark, logoUrl: tenant.logoUrl, brand: tenant.brand },
    clientName: client.name,
    task: { title: task.title, type: task.type, description: task.description, dueOn: task.dueOn, platforms: task.platforms, publishAt: task.publishAt },
    files: t.fileLinks.filter((f) => f.tenantId === a.tenantId && f.taskId === task.id && (f.kind === 'final' || f.kind === 'reference')).map((f) => ({ id: f.id, name: f.name, url: f.url, kind: f.kind })),
    round: a.round,
    sentAt: a.sentAt,
    expiresAt: a.expiresAt,
    decision: a.decision,
    decidedByName: a.decidedByName,
    decidedAt: a.decidedAt,
    comment: a.comment,
    earlier: t.approvals
      .filter((x) => x.tenantId === a.tenantId && x.taskId === a.taskId && x.round < a.round)
      .sort((x, y) => x.round - y.round)
      .map((x) => ({ round: x.round, decision: x.decision, decidedByName: x.decidedByName, decidedAt: x.decidedAt, comment: x.comment })),
    superseded: t.approvals.some((x) => x.tenantId === a.tenantId && x.taskId === a.taskId && x.round > a.round),
  };
}

/** The client opened the link. Counted, and the first time is kept. */
export function openApprovalLink(token: string): void {
  const a = byToken(token);
  if (!a || a.decidedAt) return;
  asSystem(
    a.tenantId,
    (c: Ctx) => {
      c.set('approvals', a.id, { opens: a.opens + 1, openedAt: a.openedAt ?? c.now });
      if (!a.openedAt) event(c, a.taskId, 'approval_opened', `The client opened round ${a.round}`);
    },
    'Client',
  );
}

export function decideApprovalByToken(token: string, decision: 'approved' | 'changes', input: { name: string; comment?: string }): Promise<Approval> {
  return new Promise((resolve, reject) => {
    try {
      const a = byToken(token);
      if (!a) throw new Error('This link is not valid.');
      resolve(
        asSystem(
          a.tenantId,
          (c: Ctx) => {
            const fresh = c.get('approvals', a.id, 'approval');
            if (fresh.decidedAt) c.invalid('This has already been answered. Thank you.');
            if (fresh.expiresAt <= c.now) c.invalid('This link has expired. Ask the agency to send it again.');
            if (!input.name.trim()) c.invalid('Please enter your name.');
            if (decision === 'changes' && !input.comment?.trim()) c.invalid('Please say what you would like changed.');
            const row = decide(c, fresh, decision, input.name, input.comment ?? '', null);
            c.audit('approval', fresh.taskId, 'decided', `${input.name.trim()} (client) ${decision === 'approved' ? 'approved' : 'asked for changes on'} round ${fresh.round}`);
            return row;
          },
          `${input.name.trim() || 'Client'} (client)`,
        ),
      );
    } catch (e) {
      reject(e);
    }
  });
}

