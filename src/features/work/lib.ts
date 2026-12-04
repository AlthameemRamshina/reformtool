/**
 * What My work says about a person's days.
 *
 * Nothing here stores a number or works one out a second way. Load comes from `loadMap`,
 * capacity from `capacityFor`, whose turn a task is from the domain, and what a person may
 * do next from the same predicates the actions check.
 */
import type { View } from '@/data';
import { capacityFor, loadMap, taskInfo, type TaskInfo } from '@/data/select';
import { canEditTask, canPassStage, canRunApproval } from '@/domain/access';
import { loadTone, proposeBalance, type BalanceMove, type DayCapacity, type DayLoad, type LoadItem, type LoadTone } from '@/domain/capacity';
import { nextStage, responsibleId, reworkStage, stepAt, stepDay } from '@/domain/tasks';
import type { ID, ISODate, Member, Stage, Task, TaskStep } from '@/domain/types';
import { addDays, dateOfTs, diffDays, eachDay, endOfWeek, fmtDuration, maxDate, minDate, monthEnd, monthStart, startOfWeek, type MonthKey } from '@/lib/dates';
import { sortBy } from '@/lib/util';

// ---------------------------------------------------------------- one person, one day

export interface DayCell {
  date: ISODate;
  cap: DayCapacity;
  load: DayLoad | undefined;
  /** Everything on the day, done and still to do. */
  minutes: number;
  tone: LoadTone;
  /** Why the day has no room, or less of it. Empty on an ordinary working day. */
  away: string;
  /** The state in words: "Over by 2h", "Tight", "1h 30m free", "On leave". */
  word: string;
}

/** Why a person has no capacity, or less, on a day. */
export function awayWord(v: View, m: Member, date: ISODate, cap: DayCapacity): string {
  switch (cap.reason) {
    case 'work':
      return '';
    case 'half_leave':
      return 'Half day leave';
    case 'leave':
      return 'On leave';
    case 'holiday': {
      const h = v.holidays.find((x) => x.date === date);
      return h ? `Holiday · ${h.name}` : 'Holiday';
    }
    case 'off':
      return 'Day off';
    case 'not_here':
      return date < m.joinedOn ? 'Not yet joined' : 'Has left';
  }
}

export function dayCell(v: View, m: Member, date: ISODate, load: Map<ISODate, DayLoad>): DayCell {
  const cap = capacityFor(v, m, date);
  const day = load.get(date);
  const minutes = day?.minutes ?? 0;
  const tone = loadTone(minutes, cap.minutes);
  const away = awayWord(v, m, date, cap);
  let word: string;
  if (cap.minutes <= 0) word = minutes > 0 ? `${away} · ${fmtDuration(minutes)} on the day` : away;
  else if (tone === 'over') word = `Over by ${fmtDuration(minutes - cap.minutes)}`;
  else if (tone === 'tight') word = minutes === cap.minutes ? 'Full' : 'Tight';
  else if (tone === 'free') word = 'Free';
  else word = `${fmtDuration(cap.minutes - minutes)} free`;
  if (cap.reason === 'half_leave') word = `${away} · ${word}`;
  return { date, cap, load: day, minutes, tone, away, word };
}

/** "5h 30m of 7h", or just the hours on a day with no capacity. */
export function loadWords(minutes: number, capacity: number): string {
  return capacity > 0 ? `${fmtDuration(minutes)} of ${fmtDuration(capacity)}` : fmtDuration(minutes);
}

// ---------------------------------------------------------------- whose turn, and what comes next

/** The step a task is waiting on right now: the stage it is in, or the first one still to do while it is queued. */
export function turnStep(v: View, t: Task): TaskStep | null {
  const kind = v.kindOf(t.stageId);
  if (kind === 'todo') return t.steps.find((s) => !s.doneAt) ?? null;
  return stepAt(t, t.stageId) ?? null;
}

/** Tasks with a round of client approval that has not been answered. */
export function openRounds(v: View): Set<ID> {
  const out = new Set<ID>();
  for (const a of v.approvals) if (!a.decidedAt) out.add(a.taskId);
  return out;
}

export interface NextAction {
  id: 'start' | 'forward' | 'done' | 'approve' | 'back' | 'client';
  label: string;
  /** move = to another stage · changes = back, with a note · approval = a round sent to the client */
  how: 'move' | 'changes' | 'approval';
  toStageId: ID | null;
  /** Said when it worked. */
  done: string;
}

function handover(v: View, t: Task, to: Stage, lead: string): string {
  if (to.kind === 'done') return `${lead} · finished`;
  if (to.kind === 'scheduled') return `${lead} · waiting for its publish time`;
  const owner = stepAt(t, to.id)?.userId ?? null;
  if (!owner) return `${lead} · nobody is assigned to ${to.name} yet`;
  return owner === v.me ? `${lead} · still with you` : `${lead} · ${v.name(owner)} is next`;
}

/**
 * The one thing to do next with a task, for someone who may do it. A review has two answers,
 * so it has two. Nothing is offered that the action would refuse.
 */
export function nextActions(v: View, t: Task, rounds: Set<ID>): NextAction[] {
  if (t.completedAt || t.cancelledAt) return [];
  const kind = v.kindOf(t.stageId);
  const stages = v.stagesOf(t.boardId);
  const edit = canEditTask(v.access, t);
  const approval = !!t.clientId && canRunApproval(v.access, t);
  const next = nextStage(t, stages);

  if (kind === 'todo') {
    // Start where the first unfinished step is, so no stage is entered that nobody was planned for.
    const first = t.steps.find((s) => !s.doneAt);
    const target = stages.find((s) => s.id === first?.stageId) ?? next;
    if (!edit || !target) return [];
    return [{ id: 'start', label: 'Start', how: 'move', toStageId: target.id, done: `Started · now in ${target.name}` }];
  }
  if (kind === 'active') {
    if (!next) return [];
    if (next.kind === 'client' && approval) return [{ id: 'client', label: 'Send to client', how: 'approval', toStageId: next.id, done: 'Sent to the client · the approval link is ready' }];
    if (!edit) return [];
    if (next.kind === 'review') return [{ id: 'forward', label: 'Send to review', how: 'move', toStageId: next.id, done: handover(v, t, next, 'Sent to review') }];
    if (next.kind === 'done') return [{ id: 'done', label: 'Mark done', how: 'move', toStageId: next.id, done: 'Marked done' }];
    return [{ id: 'forward', label: `Move to ${next.name}`, how: 'move', toStageId: next.id, done: handover(v, t, next, `Moved to ${next.name}`) }];
  }
  if (kind === 'review') {
    // Approving and sending back are the reviewer's: someone else on the task is not offered them.
    if (!canPassStage(v.access, t, { id: t.stageId, kind })) return [];
    const out: NextAction[] = [];
    if (next) out.push({ id: 'approve', label: 'Approve', how: 'move', toStageId: next.id, done: handover(v, t, next, 'Approved') });
    const back = reworkStage(t, stages);
    if (back) out.push({ id: 'back', label: 'Send back', how: 'changes', toStageId: back.id, done: handover(v, t, back, 'Sent back') });
    return out;
  }
  if (kind === 'client') {
    // With a round open it is the client's move; their answer is recorded on the task itself.
    if (approval && !rounds.has(t.id)) return [{ id: 'client', label: 'Send to client', how: 'approval', toStageId: t.stageId, done: 'Sent to the client · the approval link is ready' }];
  }
  return [];
}

// ---------------------------------------------------------------- my work

export type Range = 'today' | 'week' | 'month';

export interface TaskRow {
  kind: 'task';
  key: string;
  info: TaskInfo;
  /** My step this row is about. Null on a row about work that is now with someone else. */
  step: TaskStep | null;
  stage: Stage | undefined;
  /** It is my turn: the row carries its next action. */
  turn: boolean;
  day: ISODate;
  minutes: number;
  state: LoadItem['state'];
  /** Reached me today, by someone else's hand. */
  handed: boolean;
  /** Days it has sat where it is now, for work that waits on someone else. */
  waited: number | null;
}

export interface ShootRow {
  kind: 'shoot';
  key: string;
  item: LoadItem;
  day: ISODate;
  minutes: number;
  state: LoadItem['state'];
}

export type WorkRow = TaskRow | ShootRow;

export interface DaySection {
  date: ISODate;
  cell: DayCell | null;
  rows: WorkRow[];
}

export interface MyWork {
  member: Member | undefined;
  late: TaskRow[];
  /** Still open from a month before this one, oldest month first. */
  carried: Array<{ month: MonthKey; rows: TaskRow[] }>;
  carriedCount: number;
  /** What falls on today and is mine to act on, and the shoots I am on. */
  today: WorkRow[];
  /** Steps of mine planned for today whose task has not reached them yet. */
  queued: TaskRow[];
  review: TaskRow[];
  waiting: TaskRow[];
  /** The days after today inside the range. */
  days: DaySection[];
  done: WorkRow[];
  /** Every task that reached me today and is my turn, whatever day its step falls on. */
  handed: TaskRow[];
  todayCell: DayCell | null;
  /** Monday to Sunday of this week. */
  week: DayCell[];
  logged: { today: number; week: number };
  doneThisWeek: number;
  /** When today is over: one piece of my own work with room to wait, and the day it would fit. */
  suggestion: BalanceMove | null;
  rounds: Set<ID>;
}

const rowOrder = (rows: WorkRow[]): WorkRow[] =>
  sortBy(
    rows,
    (r) => (r.kind === 'task' && r.turn ? 0 : r.kind === 'shoot' ? 1 : 2),
    (r) => (r.kind === 'task' ? r.info.due.rank : 0),
    (r) => (r.kind === 'task' ? r.info.task.dueOn : r.day),
    (r) => (r.kind === 'task' ? (r.info.task.dueTime ?? '99:99') : ''),
    (r) => (r.kind === 'task' ? r.info.task.title : r.item.title),
  );

/** The signed-in person's work, sorted into the sections My work shows. Every task lands in exactly one of them. */
export function myWork(v: View, range: Range): MyWork {
  const me = v.me;
  const today = v.today;
  const member = v.member(me);
  const weekFrom = startOfWeek(today);
  const weekTo = endOfWeek(today);
  const rangeTo = range === 'today' ? addDays(today, 7) : range === 'week' ? weekTo : monthEnd(v.month);
  const doneFrom = range === 'today' ? today : range === 'week' ? weekFrom : monthStart(v.month);
  const load = loadMap(v, me, minDate(doneFrom, weekFrom), maxDate(rangeTo, weekTo));
  const rounds = openRounds(v);

  const byId = new Map<ID, Task>();
  for (const t of v.tasks) byId.set(t.id, t);
  const infos = new Map<ID, TaskInfo>();
  const infoOf = (t: Task): TaskInfo => {
    let i = infos.get(t.id);
    if (!i) infos.set(t.id, (i = taskInfo(v, t)));
    return i;
  };

  // What reached me today through someone else: a stage move into my hands, a step given to me, a task made for me.
  const handedIds = new Set<ID>();
  for (const e of v.taskEvents) {
    if (e.actorId === me || dateOfTs(e.at, v.tz) !== today) continue;
    const t = byId.get(e.taskId);
    if (!t) continue;
    if (e.kind === 'assign' && e.toUserId === me) handedIds.add(t.id);
    else if ((e.kind === 'stage' || e.kind === 'review') && e.toStageId === t.stageId) handedIds.add(t.id);
  }
  for (const t of v.tasks) if (t.origin !== 'plan' && t.createdBy !== me && dateOfTs(t.createdAt, v.tz) === today) handedIds.add(t.id);

  const row = (t: Task, step: TaskStep | null, turn: boolean, day: ISODate, state: LoadItem['state']): TaskRow => {
    const info = infoOf(t);
    const waits = !turn && step == null;
    return {
      kind: 'task',
      key: `${t.id}:${step?.stageId ?? 'now'}`,
      info,
      step,
      stage: step ? v.stage(step.stageId) : info.stage,
      turn,
      day,
      minutes: step?.estimateMin ?? 0,
      state,
      handed: turn && handedIds.has(t.id),
      waited: waits || (turn && info.kind === 'client') ? Math.max(0, diffDays(today, dateOfTs(t.stageSince, v.tz))) : null,
    };
  };

  const late: TaskRow[] = [];
  const carriedRows: TaskRow[] = [];
  const review: TaskRow[] = [];
  const waiting: TaskRow[] = [];
  const dated: TaskRow[] = [];
  /** `taskId:stageId` of every step that is my turn, and of those already given a section above the days. */
  const turnKeys = new Set<string>();
  const placed = new Set<string>();

  for (const t of v.tasks) {
    if (t.completedAt || t.cancelledAt) continue;
    const kind = v.kindOf(t.stageId);
    if (responsibleId(t, kind) === me) {
      const step = turnStep(v, t);
      const day = step ? stepDay(step, t, today) : maxDate(t.dueOn, today);
      const r = row(t, step, true, day, step && (step.plannedOn ?? t.dueOn) < today ? 'late' : 'planned');
      turnKeys.add(r.key);
      if (kind === 'client' && rounds.has(t.id)) waiting.push(r);
      else if (r.info.carried) carriedRows.push(r);
      else if (t.dueOn < today) late.push(r);
      else if (kind === 'review') review.push(r);
      else {
        dated.push(r);
        continue;
      }
      placed.add(r.key);
    } else if ((kind === 'review' || kind === 'client') && t.steps.some((s) => s.userId === me && s.doneAt && v.kindOf(s.stageId) === 'active')) {
      // Work I made that is now with a reviewer or the client.
      waiting.push(row(t, null, false, today, 'planned'));
    }
  }

  // The days come from the same load the meters show, so a list and its total cannot disagree.
  const byDay = new Map<ISODate, WorkRow[]>();
  const done: WorkRow[] = [];
  const seen = new Set<string>();
  const put = (date: ISODate, r: WorkRow) => {
    const list = byDay.get(date);
    if (list) list.push(r);
    else byDay.set(date, [r]);
  };
  let doneThisWeek = 0;
  for (const [date, dl] of load) {
    for (const item of dl.items) {
      if (item.state === 'done') {
        if (item.taskId && date >= weekFrom && date <= today) doneThisWeek++;
        if (date < doneFrom || date > today) continue;
        const t = item.taskId ? byId.get(item.taskId) : undefined;
        if (t && item.stageId) done.push(row(t, stepAt(t, item.stageId) ?? null, false, date, 'done'));
        else if (item.shootId) done.push({ kind: 'shoot', key: item.key, item, day: date, minutes: item.minutes, state: 'done' });
        continue;
      }
      if (date < today || date > rangeTo) continue;
      if (item.shootId) {
        put(date, { kind: 'shoot', key: item.key, item, day: date, minutes: item.minutes, state: item.state });
        continue;
      }
      const t = item.taskId ? byId.get(item.taskId) : undefined;
      if (!t || !item.stageId || placed.has(item.key)) continue;
      seen.add(item.key);
      put(date, row(t, stepAt(t, item.stageId) ?? null, turnKeys.has(item.key), date, item.state));
    }
  }
  // A step with no time on it carries no load, but it is still mine to do.
  for (const r of dated) if (!seen.has(r.key) && r.day <= rangeTo) put(r.day, r);

  const cellOf = (date: ISODate): DayCell | null => (member ? dayCell(v, member, date, load) : null);
  let after = eachDay(addDays(today, 1), rangeTo).map((date): DaySection => ({ date, cell: cellOf(date), rows: rowOrder(byDay.get(date) ?? []) }));
  if (range === 'today') after = after.filter((d) => d.rows.length > 0).slice(0, 1);
  else after = after.filter((d) => d.rows.length > 0 || (d.cell?.cap.minutes ?? 0) > 0);

  const months = new Map<MonthKey, TaskRow[]>();
  for (const r of sortBy(carriedRows, (x) => x.info.task.dueOn, (x) => x.info.task.title)) {
    const list = months.get(r.info.task.workMonth);
    if (list) list.push(r);
    else months.set(r.info.task.workMonth, [r]);
  }

  const todayCell = cellOf(today);
  let suggestion: BalanceMove | null = null;
  if (member && member.status === 'active' && todayCell && todayCell.tone === 'over') {
    const moves = proposeBalance({ members: [member], tasks: v.tasks, shoots: v.shoots, days: eachDay(today, addDays(today, 13)), today, tz: v.tz, ctx: v.capacity, kindOf: v.kindOf, nameOf: v.name });
    suggestion = moves.find((m) => m.fromDay === today && m.fromUserId === me && m.toUserId === me) ?? null;
  }

  let loggedToday = 0;
  let loggedWeek = 0;
  for (const l of v.timeLogs) {
    if (l.userId !== me) continue;
    if (l.date === today) loggedToday += l.minutes;
    if (l.date >= weekFrom && l.date <= today) loggedWeek += l.minutes;
  }

  const todayRows = rowOrder(byDay.get(today) ?? []);
  const queued = todayRows.filter((r): r is TaskRow => r.kind === 'task' && !r.turn);
  const handed = [...late, ...carriedRows, ...review, ...waiting, ...dated].filter((r) => r.turn && r.handed);
  return {
    member,
    late: sortBy(late, (r) => r.info.task.dueOn, (r) => r.info.task.title),
    carried: sortBy([...months.keys()], (m) => m).map((month) => ({ month, rows: months.get(month)! })),
    carriedCount: carriedRows.length,
    today: todayRows.filter((r) => r.kind === 'shoot' || r.turn),
    queued,
    review: sortBy(review, (r) => r.info.task.dueOn, (r) => r.info.task.title),
    waiting: sortBy(waiting, { by: (r) => r.waited ?? 0, desc: true }, (r) => r.info.task.title),
    days: after,
    done: sortBy(done, { by: (r) => r.day, desc: true }, (r) => (r.kind === 'task' ? r.info.task.title : r.item.title)),
    handed: sortBy(handed, (r) => r.info.due.rank, (r) => r.info.task.dueOn, (r) => r.info.task.title),
    todayCell,
    week: member ? eachDay(weekFrom, weekTo).map((d) => dayCell(v, member, d, load)) : [],
    logged: { today: loggedToday, week: loggedWeek },
    doneThisWeek,
    suggestion,
    rounds,
  };
}
