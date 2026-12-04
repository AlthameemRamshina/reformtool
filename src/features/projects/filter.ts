/**
 * The task filter behind /projects and /projects/board/*. Pure: no React, no clock.
 *
 * A month is read the same way everywhere:
 *
 *   own       tasks promised for the month (`workMonth`), whatever became of them
 *   carried   tasks of earlier months that were still open when the month began, with what
 *             happened to each during it
 *
 * The two lists never overlap, so every figure on the page (`book`, `carry`) is counted
 * from the rows it sits above. `workMonth` is never changed by anything here.
 */
import type { View } from '@/data';
import { canSeeBoard, taskInfo, type AgencyMonth, type TaskInfo } from '@/data/select';
import { bookOf, carriedInto, isOpen, monthPhase, outcomeOf, summarizeCarry, type Carried, type CarrySummary, type MonthBook, type MonthPhase, type Outcome } from '@/domain/months';
import { isUnassigned, peopleOn } from '@/domain/tasks';
import type { Board, ID, MonthKey, Task } from '@/domain/types';
import { addMonths, isMonthKey } from '@/lib/dates';
import { matches, sortBy } from '@/lib/util';
import type { ViewCounter } from '@/shell/views';

export const STATES = ['open', 'late', 'waiting', 'done', 'dropped', 'carried', 'unassigned'] as const;
export type TaskState = (typeof STATES)[number];
export const STATE_LABEL: Record<TaskState, string> = {
  open: 'Open',
  late: 'Late',
  waiting: 'Waiting on client',
  done: 'Done',
  dropped: 'Dropped',
  carried: 'Carried in',
  unassigned: 'Unassigned',
};

export const ORIGINS = ['plan', 'extra', 'manual'] as const;
export type TaskOrigin = (typeof ORIGINS)[number];
export const ORIGIN_LABEL: Record<TaskOrigin, string> = { plan: 'From the plan', extra: 'Extra', manual: 'Added by hand' };

/** The filter keys a task list reads from the URL. */
export const FILTER_KEYS = ['month', 'client', 'owner', 'board', 'state', 'type', 'origin', 'q'] as const;

export interface TaskQuery {
  month: MonthKey;
  /** A client's id, `none` for work with no client, or '' for any. */
  client: string;
  /** A userId, `none` for work that is nobody's turn to pick up, or '' for anyone. `me` is resolved to the viewer. */
  owner: string;
  /** A board's id; an id that matches no board shows nothing. Null for every board. */
  boardId: ID | null;
  state: TaskState | '';
  type: string;
  origin: TaskOrigin | '';
  q: string;
}

export { canSeeBoard };

export function visibleBoards(v: View): Board[] {
  return v.activeBoards.filter((b) => canSeeBoard(v, b));
}

/** Read the filters. `boardId` pins the board (a board's own page) whatever the URL says. */
export function parseQuery(v: View, params: URLSearchParams, boardId?: ID): TaskQuery {
  const get = (k: string) => (params.get(k) ?? '').trim();
  const month = get('month');
  const state = get('state');
  const origin = get('origin');
  const owner = get('owner');
  const boardKey = get('board');
  const board = boardKey ? v.boards.find((b) => b.id === boardKey || b.slug === boardKey) : undefined;
  return {
    month: isMonthKey(month) ? month : v.month,
    client: get('client'),
    owner: owner === 'me' ? v.me : owner,
    boardId: boardId ?? (boardKey ? (board?.id ?? boardKey) : null),
    state: (STATES as readonly string[]).includes(state) ? (state as TaskState) : '',
    type: get('type'),
    origin: (ORIGINS as readonly string[]).includes(origin) ? (origin as TaskOrigin) : '',
    q: get('q'),
  };
}

/** Every filter except the month and the state. */
export function matchesBase(v: View, q: TaskQuery, t: Task): boolean {
  if (q.boardId && t.boardId !== q.boardId) return false;
  if (q.client && (q.client === 'none' ? t.clientId != null : t.clientId !== q.client)) return false;
  if (q.owner) {
    if (q.owner === 'none') {
      if (!isUnassigned(t, v.kindOf(t.stageId))) return false;
    } else if (!peopleOn(t).includes(q.owner)) return false;
  }
  if (q.type && t.type.toLowerCase() !== q.type.toLowerCase()) return false;
  if (q.origin && t.origin !== q.origin) return false;
  if (q.q && !matches(`${t.title} ${v.clientLabel(t.clientId)?.name ?? ''} ${t.type}`, q.q)) return false;
  return true;
}

export interface TaskRow {
  task: Task;
  info: TaskInfo;
  /** `own`: promised for the month on show. `carried`: an earlier month's, still open when this one began. */
  section: 'own' | 'carried';
  /** What became of it against its own month. */
  outcome: Outcome;
  /** For a carried row: where it came from and what happened to it during the month on show. */
  carry: Carried | null;
}

function ownMatches(state: TaskState | '', r: TaskRow): boolean {
  const t = r.task;
  switch (state) {
    case '':
      return true;
    case 'open':
      return isOpen(t);
    case 'late':
      return r.info.late;
    case 'waiting':
      return isOpen(t) && r.info.kind === 'client';
    case 'done':
      return r.outcome === 'done' || r.outcome === 'done_late';
    case 'dropped':
      return r.outcome === 'dropped';
    case 'unassigned':
      return r.info.unassigned;
    case 'carried':
      return false;
  }
}

/** A carried row is filtered by what happened to it in the month on show, so the rows add up to the carry line. */
function carriedMatches(state: TaskState | '', r: TaskRow): boolean {
  const fate = r.carry?.fate;
  switch (state) {
    case '':
    case 'carried':
      return true;
    case 'open':
      return fate === 'still_open';
    case 'late':
      return fate === 'still_open' && r.info.late;
    case 'waiting':
      return fate === 'still_open' && isOpen(r.task) && r.info.kind === 'client';
    case 'done':
      return fate === 'cleared';
    case 'dropped':
      return fate === 'dropped';
    case 'unassigned':
      return r.info.unassigned;
  }
}

export interface MonthRows {
  query: TaskQuery;
  month: MonthKey;
  phase: MonthPhase;
  /** The month's own promise, counted from its rows before the state filter. */
  book: MonthBook;
  /** Of the month's own rows: open and past due today. */
  lateNow: number;
  /** Of the month's own rows: open and with the client. */
  waiting: number;
  /** Of the month's own rows: someone's turn, and nobody to do it. */
  unassigned: number;
  /** Of the month's own rows: still open when the next month began (0 until the month is over). */
  carriedOut: number;
  /** Work carried in, counted from its rows before the state filter. */
  carry: CarrySummary;
  /** Rows on show, after the state filter. Late first, then by due date. */
  own: TaskRow[];
  carried: TaskRow[];
}

/**
 * The order rows and cards are read in: what is late first, then by due date. Work due the
 * same day is kept together by client, then by board and by line, and in its own count
 * ("1 of 5" before "2 of 5", "10 of 10" last), so a month planned as one deadline does not
 * read as a shuffle of every client's titles.
 */
export const orderRows = (rows: TaskRow[]): TaskRow[] =>
  sortBy(
    rows,
    (r) => r.info.due.rank,
    (r) => r.task.dueOn,
    (r) => r.info.client?.name.toLowerCase() ?? null,
    (r) => r.info.board?.position ?? null,
    (r) => r.task.type.toLowerCase(),
    (r) => r.task.seq,
    (r) => r.task.title,
  );

/** One month of tasks for these filters: its own, and what was carried into it. */
export function monthRows(v: View, q: TaskQuery): MonthRows {
  const base = v.tasks.filter((t) => matchesBase(v, q, t));
  const ownTasks = base.filter((t) => t.workMonth === q.month);
  const carriedList = carriedInto(base, q.month, v.tz, v.today);
  const phase = monthPhase(q.month, v.today);

  const ownAll: TaskRow[] = ownTasks.map((t) => ({ task: t, info: taskInfo(v, t), section: 'own', outcome: outcomeOf(t, v.kindOf, v.tz), carry: null }));
  const carriedAll: TaskRow[] = carriedList.map((c) => ({ task: c.task, info: taskInfo(v, c.task), section: 'carried', outcome: outcomeOf(c.task, v.kindOf, v.tz), carry: c }));

  return {
    query: q,
    month: q.month,
    phase,
    book: bookOf(ownTasks, v.kindOf, v.tz),
    lateNow: ownAll.filter((r) => r.info.late).length,
    waiting: ownAll.filter((r) => isOpen(r.task) && r.info.kind === 'client').length,
    unassigned: ownAll.filter((r) => r.info.unassigned).length,
    carriedOut: phase === 'past' ? carriedInto(ownTasks, addMonths(q.month, 1), v.tz, v.today).length : 0,
    carry: summarizeCarry(carriedList),
    own: orderRows(ownAll.filter((r) => ownMatches(q.state, r))),
    carried: orderRows(carriedAll.filter((r) => carriedMatches(q.state, r))),
  };
}

/** What a board shows as cards: the month's own work and what was carried in, without anything dropped. */
export function boardCards(m: MonthRows): TaskRow[] {
  return [...m.own.filter((r) => r.outcome !== 'dropped'), ...m.carried.filter((r) => r.carry?.fate !== 'dropped' && !r.task.cancelledAt)];
}

// ---------------------------------------------------------------- what the plans promise but nobody has created

export interface NotCreatedLine {
  clientId: ID;
  client: string;
  line: string;
  boardId: ID;
  count: number;
}

/**
 * Deliverables a client's plan promises for the month that are not tasks yet. They are not
 * rows, so they are listed beside the rows, never among them. Only counted for clients whose
 * tasks this person sees in full: with a partial view the shortfall would be overstated.
 */
export function notCreated(v: View, q: TaskQuery, agency: AgencyMonth): NotCreatedLine[] {
  if (q.state && q.state !== 'open') return [];
  if (q.origin && q.origin !== 'plan') return [];
  if (q.client === 'none') return [];
  const everything = v.scope('tasks.view') === 'all';
  const out: NotCreatedLine[] = [];
  for (const cm of agency.clients) {
    if (q.client && cm.client.id !== q.client) continue;
    if (!everything && !v.access.managed.has(cm.client.id)) continue;
    for (const l of cm.lines) {
      if (!l.line || l.book.notCreated <= 0) continue;
      if (q.boardId && l.line.boardId !== q.boardId) continue;
      if (q.type && l.line.type.toLowerCase() !== q.type.toLowerCase()) continue;
      if (q.owner && (q.owner === 'none' ? l.line.ownerId != null : ![l.line.ownerId, l.line.reviewerId, l.line.copyId].includes(q.owner))) continue;
      if (q.q && !matches(`${l.name} ${cm.client.name} ${l.line.type}`, q.q)) continue;
      out.push({ clientId: cm.client.id, client: cm.client.name, line: l.name, boardId: l.line.boardId, count: l.book.notCreated });
    }
  }
  return out;
}

// ---------------------------------------------------------------- one line per board

export interface BoardMonth {
  board: Board;
  /** The board's own promise for the month, with what is not created yet counted in. */
  book: MonthBook;
  lateNow: number;
  waiting: number;
  carry: CarrySummary;
}

/** The month, board by board, for the filters other than board and state. `boards` defaults to the ones this person sees in the sidebar. */
export function boardMonths(v: View, q: TaskQuery, pending: NotCreatedLine[], boards: Board[] = visibleBoards(v)): BoardMonth[] {
  const wide: TaskQuery = { ...q, boardId: null, state: '' };
  const base = v.tasks.filter((t) => matchesBase(v, wide, t));
  return boards.map((board) => {
    const mine = base.filter((t) => t.boardId === board.id);
    const own = mine.filter((t) => t.workMonth === q.month);
    const waiting = pending.filter((p) => p.boardId === board.id).reduce((n, p) => n + p.count, 0);
    return {
      board,
      book: bookOf(own, v.kindOf, v.tz, own.length + waiting),
      lateNow: own.filter((t) => taskInfo(v, t).late).length,
      waiting: own.filter((t) => isOpen(t) && v.kindOf(t.stageId) === 'client').length,
      carry: summarizeCarry(carriedInto(mine, q.month, v.tz, v.today)),
    };
  });
}

// ---------------------------------------------------------------- favourite views

const count = (m: MonthRows): number => m.own.length + m.carried.length;

/** How many rows a saved view of these pages shows: the number beside it in the sidebar. */
export const counters: Record<string, ViewCounter> = {
  '/projects': (v, params) => count(monthRows(v, parseQuery(v, params))),
  '/projects/board/*': (v, params, _now, path) => {
    const slug = decodeURIComponent(path.split('/')[3] ?? '');
    const board = v.activeBoards.find((b) => b.slug === slug);
    if (!board || !canSeeBoard(v, board)) return 0;
    const m = monthRows(v, parseQuery(v, params, board.id));
    return params.get('view') === 'list' ? count(m) : boardCards(m).length;
  },
};
