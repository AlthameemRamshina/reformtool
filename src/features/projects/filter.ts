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
import type { Board, ID, ISODate, MonthKey, StageKind, Task } from '@/domain/types';
import { addDays, addMonths, fmtDayMonth, fmtMonth, isMonthKey, monthName } from '@/lib/dates';
import { matches, sortBy } from '@/lib/util';
import type { ViewCounter } from '@/shell/views';

export const STATES = ['open', 'late', 'soon', 'waiting', 'done', 'dropped', 'carried', 'pending', 'unassigned'] as const;
export type TaskState = (typeof STATES)[number];
export const STATE_LABEL: Record<TaskState, string> = {
  open: 'Still not done',
  late: 'Overdue',
  soon: 'Coming up',
  waiting: 'Waiting on client',
  done: 'Done',
  dropped: 'Dropped',
  carried: 'Carried in',
  pending: 'Pending from last month',
  unassigned: 'Unassigned',
};

/** How far ahead "coming up" looks: due today or within this many days after it. */
export const SOON_DAYS = 7;

/** The states one click away above every task list, in the order they are read. The rest are under "More". */
export const QUICK_STATES: ReadonlyArray<{ state: TaskState; hint: string; bad?: boolean }> = [
  { state: 'open', hint: 'Everything on show that is neither finished nor dropped' },
  { state: 'late', hint: 'Not done, and past its due date', bad: true },
  { state: 'soon', hint: `Not done, and due today or in the next ${SOON_DAYS} days` },
  { state: 'pending', hint: 'Work promised for an earlier month that is still not done' },
  { state: 'unassigned', hint: 'Someone’s turn, and nobody to do it', bad: true },
];
export const MORE_STATES: readonly TaskState[] = ['waiting', 'done', 'dropped', 'carried'];

/** The kinds of stage, in the order work passes through them, and what each is called. The words are the ones Settings uses. */
export const KIND_ORDER: readonly StageKind[] = ['todo', 'active', 'review', 'client', 'scheduled', 'done'];
export const KIND_NAME: Record<StageKind, string> = { todo: 'To do', active: 'Being made', review: 'Internal review', client: 'Client approval', scheduled: 'Scheduled', done: 'Done' };

export const ORIGINS = ['plan', 'extra', 'manual'] as const;
export type TaskOrigin = (typeof ORIGINS)[number];
export const ORIGIN_LABEL: Record<TaskOrigin, string> = { plan: 'From the plan', extra: 'Extra', manual: 'Added by hand' };

/** The filter keys a task list reads from the URL. */
export const FILTER_KEYS = ['month', 'client', 'owner', 'board', 'stage', 'state', 'type', 'origin', 'q'] as const;

export interface TaskQuery {
  month: MonthKey;
  /** A client's id, `none` for work with no client, or '' for any. */
  client: string;
  /** A userId, `none` for work that is nobody's turn to pick up, or '' for anyone. `me` is resolved to the viewer. */
  owner: string;
  /** A board's id; an id that matches no board shows nothing. Null for every board. */
  boardId: ID | null;
  /**
   * A kind of stage (to do, being made, in review …), or '' for any. Boards name their stages
   * differently, so the kind is what can be asked of every board at once: on one board it
   * takes in each of that board's stages of the kind.
   */
  stage: StageKind | '';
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
  const stage = get('stage');
  const board = boardKey ? v.boards.find((b) => b.id === boardKey || b.slug === boardKey) : undefined;
  return {
    month: isMonthKey(month) ? month : v.month,
    client: get('client'),
    owner: owner === 'me' ? v.me : owner,
    boardId: boardId ?? (boardKey ? (board?.id ?? boardKey) : null),
    stage: (KIND_ORDER as readonly string[]).includes(stage) ? (stage as StageKind) : '',
    state: (STATES as readonly string[]).includes(state) ? (state as TaskState) : '',
    type: get('type'),
    origin: (ORIGINS as readonly string[]).includes(origin) ? (origin as TaskOrigin) : '',
    q: get('q'),
  };
}

/** Every filter except the month and the state. */
export function matchesBase(v: View, q: TaskQuery, t: Task): boolean {
  if (q.boardId && t.boardId !== q.boardId) return false;
  if (q.stage && v.kindOf(t.stageId) !== q.stage) return false;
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

/** Not done, somebody still has something to do, and it falls due today or within the next week. */
function isSoon(r: TaskRow, today: ISODate): boolean {
  const t = r.task;
  return isOpen(t) && r.info.kind !== 'scheduled' && t.dueOn >= today && t.dueOn <= addDays(today, SOON_DAYS);
}

function ownMatches(state: TaskState | '', r: TaskRow, today: ISODate): boolean {
  const t = r.task;
  switch (state) {
    case '':
      return true;
    case 'open':
      return isOpen(t);
    case 'late':
      return r.info.late;
    case 'soon':
      return isSoon(r, today);
    case 'waiting':
      return isOpen(t) && r.info.kind === 'client';
    case 'done':
      return r.outcome === 'done' || r.outcome === 'done_late';
    case 'dropped':
      return r.outcome === 'dropped';
    case 'unassigned':
      return r.info.unassigned;
    case 'carried':
    case 'pending':
      return false;
  }
}

/** A carried row is filtered by what happened to it in the month on show, so the rows add up to the carry line. */
function carriedMatches(state: TaskState | '', r: TaskRow, today: ISODate): boolean {
  const fate = r.carry?.fate;
  switch (state) {
    case '':
    case 'carried':
      return true;
    case 'open':
    case 'pending':
      return fate === 'still_open';
    case 'late':
      return fate === 'still_open' && r.info.late;
    case 'soon':
      return fate === 'still_open' && isSoon(r, today);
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

/** Does a row of a month count under a state? `today` is the viewer's day. */
export function stateMatches(state: TaskState | '', r: TaskRow, today: ISODate): boolean {
  return r.section === 'own' ? ownMatches(state, r, today) : carriedMatches(state, r, today);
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
    own: orderRows(ownAll.filter((r) => ownMatches(q.state, r, v.today))),
    carried: orderRows(carriedAll.filter((r) => carriedMatches(q.state, r, v.today))),
  };
}

/** Why a state shows nothing, in words, for the place where the rows or cards would be. Null when no state is chosen. */
export function emptyWords(m: MonthRows, today: ISODate): { title: string; body: string } | null {
  const q = m.query;
  if (!q.state) return null;
  const month = fmtMonth(m.month);
  const others = !!(q.client || q.owner || q.stage || q.type || q.origin || q.q);
  const scope = others ? ' That is with the other filters on: take one off to look wider.' : '';
  const before = monthName(addMonths(m.month, -1));
  switch (q.state) {
    case 'open':
      return { title: `Nothing is left to do for ${month}`, body: `Every task on show is finished or dropped.${scope}` };
    case 'late':
      return { title: 'Nothing is overdue', body: `No open task of ${month} is past its due date.${scope}` };
    case 'soon':
      return { title: `Nothing is due in the next ${SOON_DAYS} days`, body: `No open task of ${month} falls due between today and ${fmtDayMonth(addDays(today, SOON_DAYS))}.${scope}` };
    case 'pending':
      return m.carry.total === 0
        ? { title: `Nothing was carried in from ${before}`, body: `No task of an earlier month was still open when ${monthName(m.month)} began.${scope}` }
        : { title: 'Nothing from earlier months is still pending', body: `${m.carry.total} carried in: ${m.carry.cleared} finished in ${monthName(m.month)}, ${m.carry.dropped} dropped.${scope}` };
    case 'carried':
      return { title: `Nothing was carried in from ${before}`, body: `No task of an earlier month was still open when ${monthName(m.month)} began.${scope}` };
    case 'unassigned':
      return { title: 'Every task has someone on it', body: `Nothing is waiting for an owner.${scope}` };
    case 'waiting':
      return { title: 'Nothing is with the client', body: `No task of ${month} is waiting on a client’s answer.${scope}` };
    case 'done':
      return { title: `Nothing is finished yet for ${month}`, body: `Finished work shows here as it is delivered.${scope}` };
    case 'dropped':
      return { title: 'Nothing was dropped', body: `No task of ${month} was dropped.${scope}` };
  }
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
  // Work that is not a task yet is in no stage.
  if (q.stage) return [];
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

// ---------------------------------------------------------------- the kinds of stage to pick from

export interface StageChoice {
  kind: StageKind;
  name: string;
  /** How many rows the page would show with this kind chosen and every other filter as it is. */
  count: number;
  /** On one board: that board's own stages of the kind, by name. Empty for every board at once. */
  stages: string[];
}

/**
 * The kinds of stage a task list can be narrowed to, in the order work passes through them.
 * A kind is offered when a board in view has a stage of it, or a row on show is in one.
 */
export function stageChoices(v: View, q: TaskQuery): StageChoice[] {
  const wide = monthRows(v, { ...q, stage: '' });
  const rows = [...wide.own, ...wide.carried];
  const boards = q.boardId ? v.boards.filter((b) => b.id === q.boardId) : visibleBoards(v);
  const live = new Set<StageKind>();
  for (const b of boards) for (const s of v.stagesOf(b.id)) live.add(s.kind);
  for (const r of rows) if (r.info.kind) live.add(r.info.kind);
  const own = q.boardId ? v.stagesOf(q.boardId) : [];
  return KIND_ORDER.filter((k) => live.has(k)).map((kind) => ({
    kind,
    name: KIND_NAME[kind],
    count: rows.filter((r) => r.info.kind === kind).length,
    stages: own.filter((s) => s.kind === kind).map((s) => s.name),
  }));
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

// ---------------------------------------------------------------- the boards across the top

export interface BoardTab {
  /** Null is the tab for every board at once. */
  board: Board | null;
  /** Still not done: the month's own open work and what was carried in and is still open. The same number the "Still not done" filter gives. */
  open: number;
  /** Of those, past due. The same number the "Overdue" filter gives. */
  late: number;
  /** The board's month in a sentence, for the tab's tooltip. */
  words: string;
}

/** One tab for every board together, then one per board this person sees, for the filters other than board and state. */
export function boardTabs(v: View, q: TaskQuery, pending: NotCreatedLine[]): BoardTab[] {
  const wide = monthRows(v, { ...q, boardId: null, state: '' });
  const rows = [...wide.own, ...wide.carried];
  const figures = (mine: TaskRow[]) => ({ open: mine.filter((r) => stateMatches('open', r, v.today)).length, late: mine.filter((r) => stateMatches('late', r, v.today)).length });
  const all = figures(rows);
  const months = boardMonths(v, q, pending);
  return [
    { board: null, ...all, words: `Every board: ${all.open} still not done · ${all.late} overdue` },
    ...months.map((bm) => {
      const { book, lateNow, waiting, carry, board } = bm;
      const f = figures(rows.filter((r) => r.task.boardId === board.id));
      const owed = book.planned - book.dropped;
      const nothing = book.planned === 0 && carry.total === 0;
      const words = nothing
        ? `${board.name}: nothing in ${monthName(q.month)}`
        : `${board.name}: ${book.delivered} of ${owed} done · ${book.open - book.notCreated} open · ${lateNow} late · ${waiting} with the client${book.notCreated ? ` · ${book.notCreated} not created yet` : ''} · ${carry.total ? `${carry.total} carried in, ${carry.stillOpen} still open` : 'nothing carried in'}`;
      return { board, ...f, words };
    }),
  ];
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
