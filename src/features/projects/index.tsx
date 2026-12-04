/**
 * Projects: every board at once, one board as a kanban, and the calendar.
 *
 *   /projects                  All boards: one lane of columns per board, or one list of tasks
 *   /projects/board/:slug      One board: columns to drag between, or the same rows as a list
 *   /projects/calendar         Due dates and publish dates on a month grid
 */
import { useMemo, useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronRight, Compass, Download, KanbanSquare, Plus } from 'lucide-react';
import { Link, Route, Routes } from 'react-router-dom';
import { useView } from '@/data';
import { agencyMonth } from '@/data/select';
import { monthElapsed } from '@/domain/months';
import type { ID } from '@/domain/types';
import { fmtMonth, monthName, plural } from '@/lib/dates';
import { cn, downloadCSV, uniq } from '@/lib/util';
import { useOpenTask } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import { Button, buttonClass, Dot, EmptyState, IconButton, linkClass, NoAccess, PageHeader, Progress, Segmented } from '@/ui';
import BoardPage from './BoardPage';
import CalendarPage from './CalendarPage';
import { boardCards, boardMonths, monthRows, notCreated, orderRows, parseQuery, type BoardMonth, type MonthRows, type TaskQuery, type TaskRow } from './filter';
import { BookLine, KanbanFrame, offBoard, OffBoardNote, OffBoardOnly, StageColumns, UnassignedTray, type MoveCard } from './kanban';
import NewTaskDialog from './NewTaskDialog';
import { isNarrowed, MonthSummary, TaskFilters } from './parts';
import { csvOf, TaskSections } from './TaskList';

/** A board's month in words: how much of its promise is delivered, what stands in the way, and what was carried in. */
function boardWords({ book, lateNow, waiting, carry }: BoardMonth): { done: string; state: string; carried: string } {
  const owed = book.planned - book.dropped;
  return {
    done: `${book.delivered} of ${owed} done`,
    state: `${book.open - book.notCreated} open · ${lateNow} late · ${waiting} with the client${book.notCreated ? ` · ${book.notCreated} not created yet` : ''}`,
    carried: carry.total ? `${carry.total} carried in · ${carry.cleared} cleared, ${carry.dropped} dropped, ${carry.stillOpen} still open` : 'Nothing carried in',
  };
}

/** The filters a board's own page should open with, when it is reached from here. */
function useBoardSearch(): string {
  const q = useQuery();
  const keep = new URLSearchParams();
  for (const k of ['month', 'client', 'owner', 'view']) if (q.get(k)) keep.set(k, q.get(k));
  return keep.toString() ? `?${keep.toString()}` : '';
}

/** The boards with nothing to show, named once in a line: each name is the way to that board's own page. */
function QuietBoards({ items, lead, label }: { items: BoardMonth[]; lead: string; label: string }) {
  const search = useBoardSearch();
  return (
    <p aria-label={label} className="flex flex-none flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-ink3">
      {lead}
      {items.map((s, i) => (
        <span key={s.board.id} className="inline-flex items-center gap-1.5">
          <Dot color={s.board.color} />
          <Link to={`/projects/board/${s.board.slug}${search}`} className={linkClass({ tone: 'muted', className: 'font-medium' })}>
            {s.board.name}
          </Link>
          {s.book.notCreated ? <span>({s.book.notCreated} not created yet)</span> : null}
          {i < items.length - 1 ? <span aria-hidden="true">·</span> : null}
        </span>
      ))}
    </p>
  );
}

/**
 * The month above the list: one chip for each board with work in it, which also narrows the
 * list to that board, and one line naming the boards that have none.
 */
function BoardChips({ items, query, onPick }: { items: BoardMonth[]; query: TaskQuery; onPick: (boardId: ID | null) => void }) {
  const v = useView();
  const search = useBoardSearch();
  const running = query.month === v.month;
  const empty = (s: BoardMonth) => s.book.planned === 0 && s.carry.total === 0;
  // The board the list is narrowed to keeps its chip even when it is empty: that chip is how to take the filter off.
  const chips = items.filter((s) => !empty(s) || query.boardId === s.board.id);
  const quiet = items.filter((s) => !chips.includes(s));
  const narrowed = !!(query.client || query.owner || query.type || query.origin || query.q);
  return (
    <div className="flex flex-none flex-wrap items-center gap-x-4 gap-y-2">
      {chips.length ? (
        <ul aria-label="Boards" className="flex flex-wrap gap-2">
          {chips.map((item) => {
            const { board, book, lateNow } = item;
            const owed = book.planned - book.dropped;
            const on = query.boardId === board.id;
            const words = boardWords(item);
            return (
              <li key={board.id} title={`${board.name}: ${words.done} · ${words.state} · ${words.carried}`} className={cn('flex h-9 items-center gap-2 rounded-ctl border bg-white pr-1 pl-2.5 transition-colors', on ? 'border-ink' : 'border-line')}>
                <button type="button" aria-pressed={on} title={on ? 'Show every board' : `Show only ${board.name}`} onClick={() => onPick(on ? null : board.id)} className="ui-press flex min-w-0 items-center gap-2 rounded-[6px] text-left text-base font-semibold">
                  <Dot color={board.color} />
                  <span className="truncate">{board.name}</span>
                </button>
                {empty(item) ? (
                  <span className="text-xs text-ink3">nothing in {monthName(query.month)}</span>
                ) : (
                  <>
                    <span aria-hidden="true" className="flex w-12 flex-none">
                      <Progress thin value={book.delivered} max={owed} color={board.color} track={board.tint} marker={running && owed > 0 ? monthElapsed(query.month, v.today) : null} />
                    </span>
                    <span className="num flex-none text-xs font-semibold text-ink2">
                      {book.delivered}/{owed}
                      <span className="sr-only"> done</span>
                    </span>
                    {lateNow > 0 ? <span className="num flex-none text-xs font-semibold text-action-ink">{lateNow} late</span> : null}
                  </>
                )}
                <Link to={`/projects/board/${board.slug}${search}`} aria-label={`Open the ${board.name} board`} title={`Open the ${board.name} board`} className="ui-press grid size-7 flex-none place-items-center rounded-[7px] text-ink3 hover:bg-bg hover:text-ink">
                  <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
      {quiet.length ? <QuietBoards items={quiet} label="Boards with no tasks" lead={narrowed ? 'No matching tasks on' : `Nothing for ${fmtMonth(query.month)} on`} /> : null}
    </div>
  );
}

/** The height of a lane that has the page to itself, by how many lines of words stand above or below it. */
const TALL = ['h-[calc(100vh-310px)]', 'h-[calc(100vh-342px)]', 'h-[calc(100vh-374px)]'] as const;

interface LaneProps {
  item: BoardMonth;
  rows: TaskRow[];
  query: TaskQuery;
  /** The only lane on the page gets the height of the window, less the lines of words around it (0 to 2); several lanes share it. */
  alone: 0 | 1 | 2 | null;
  folded: boolean;
  onFold: () => void;
  onOpen: (id: ID) => void;
  onMove: MoveCard;
}

/** One board on the All boards kanban: its month in a line, then its own stages as columns. */
function Lane({ item, rows, query, alone, folded, onFold, onOpen, onMove }: LaneProps) {
  const v = useView();
  const search = useBoardSearch();
  const [tray, setTray] = useState(false);
  const { board, book } = item;
  const owed = book.planned - book.dropped;
  const words = boardWords(item);
  const unassigned = useMemo(() => rows.filter((r) => r.info.unassigned), [rows]);
  const running = query.month === v.month;
  return (
    <section aria-label={`${board.name} lane`} data-board={board.id} className="flex flex-none flex-col gap-2.5 rounded-card border border-line bg-white px-3 py-2.5 shadow-card">
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
        <IconButton icon={folded ? ChevronRight : ChevronDown} label={folded ? `Show the ${board.name} columns` : `Hide the ${board.name} columns`} aria-expanded={!folded} size="xs" variant="ghost" onClick={onFold} />
        <h2 className="-ml-1.5 flex min-w-0 items-center gap-2 text-md font-semibold">
          <Dot color={board.color} />
          <span className="truncate">{board.name}</span>
          {board.archivedAt ? <span className="text-xs font-medium text-ink3">archived</span> : null}
          <span className="num text-xs font-semibold text-ink3">
            {rows.length}
            <span className="sr-only"> {rows.length === 1 ? 'card' : 'cards'}</span>
          </span>
        </h2>
        <span className="flex w-[120px] flex-none">
          <Progress thin value={book.delivered} max={owed} color={board.color} track={board.tint} marker={running && owed > 0 ? monthElapsed(query.month, v.today) : null} label={`${board.name}: delivered of what the month owes`} />
        </span>
        <span className="num flex-none text-xs font-semibold text-ink2">{words.done}</span>
        <span className="text-xs text-ink2">
          {book.open - book.notCreated} open · <span className={cn(item.lateNow > 0 && 'font-semibold text-action-ink')}>{item.lateNow} late</span> · {item.waiting} with the client
          {book.notCreated ? ` · ${book.notCreated} not created yet` : ''}
        </span>
        <span className="text-xs text-ink3">{words.carried}</span>
        <span className="ml-auto flex flex-none items-center gap-3">
          {unassigned.length ? (
            <Button size="xs" aria-expanded={tray} onClick={() => setTray((x) => !x)}>
              {tray ? 'Hide' : v.scope('tasks.assign') === 'none' ? 'Show' : 'Assign'} {unassigned.length} unassigned
            </Button>
          ) : null}
          {board.archivedAt ? null : (
            <Link to={`/projects/board/${board.slug}${search}`} aria-label={`Open the ${board.name} board`} className={linkClass({ tone: 'muted', className: 'flex-none text-xs' })}>
              Open board
            </Link>
          )}
        </span>
      </div>
      {tray ? <UnassignedTray rows={unassigned} onOpen={onOpen} label={`Unassigned on ${board.name}`} className="border-line shadow-none" /> : null}
      {folded ? null : <StageColumns board={board} rows={rows} month={query.month} onOpen={onOpen} onMove={onMove} className={alone == null ? 'max-h-[452px] min-h-[150px]' : cn('min-h-[420px]', TALL[alone])} />}
    </section>
  );
}

/**
 * Every board at once as a kanban. Boards do not share stages, so they do not share columns
 * either: each board with cards is a lane holding its own stages, and a card moves along its
 * own lane. Boards with no card for these filters are named in one line under the lanes.
 */
function AllKanban({ data, strip, narrowed, onOpen }: { data: MonthRows; strip: BoardMonth[]; narrowed: boolean; onOpen: (id: ID) => void }) {
  const v = useView();
  const [folded, setFolded] = useState<Set<ID>>(() => new Set());
  const cards = useMemo(() => orderRows(boardCards(data)), [data]);
  const byBoard = useMemo(() => {
    const m = new Map<ID, TaskRow[]>();
    for (const r of cards) m.set(r.task.boardId, [...(m.get(r.task.boardId) ?? []), r]);
    return m;
  }, [cards]);
  // A task on a board this person has no chip for (an archived board keeps its tasks) still needs a lane.
  const lanes = useMemo(() => {
    const listed = strip.filter((s) => byBoard.has(s.board.id));
    const others = uniq([...byBoard.keys()].filter((id) => !strip.some((s) => s.board.id === id)))
      .map((id) => v.board(id))
      .filter((b): b is NonNullable<typeof b> => !!b);
    return [...listed, ...boardMonths(v, data.query, [], others)];
  }, [strip, byBoard, v, data.query]);
  const quiet = data.query.boardId ? [] : strip.filter((s) => !byBoard.has(s.board.id));
  const lines = ((quiet.length ? 1 : 0) + (offBoard(data) > 0 ? 1 : 0)) as 0 | 1 | 2;
  const fold = (id: ID) =>
    setFolded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <KanbanFrame cards={cards} month={data.month}>
        {(onMove) => (
          <div role="group" aria-label="Boards" className="flex flex-none flex-col gap-3">
            {lanes.map((item) => (
              <Lane key={item.board.id} item={item} rows={byBoard.get(item.board.id) ?? []} query={data.query} alone={lanes.length === 1 ? lines : null} folded={folded.has(item.board.id)} onFold={() => fold(item.board.id)} onOpen={onOpen} onMove={onMove} />
            ))}
          </div>
        )}
      </KanbanFrame>
      {quiet.length ? <QuietBoards items={quiet} label="Boards with no cards" lead={narrowed ? 'No matching cards on' : `Nothing for ${fmtMonth(data.month)} on`} /> : null}
    </>
  );
}

function AllBoards() {
  const v = useView();
  const q = useQuery();
  const openTask = useOpenTask();
  const [adding, setAdding] = useState(false);
  const allowed = v.can('tasks.view');
  // The kanban unless the address asks for the list: the same key and value a board's own page reads.
  const view = q.get('view') === 'list' ? 'list' : 'kanban';
  const query = useMemo(() => parseQuery(v, q.params), [v, q.params]);
  const data = useMemo(() => monthRows(v, query), [v, query]);
  const agency = useMemo(() => agencyMonth(v, query.month), [v, query.month]);
  const pending = useMemo(() => notCreated(v, query, agency), [v, query, agency]);
  const strip = useMemo(() => boardMonths(v, query, notCreated(v, { ...query, boardId: null, state: '' }, agency)), [v, query, agency]);
  const cardCount = useMemo(() => boardCards(data).length, [data]);

  if (!allowed) {
    return (
      <>
        <PageHeader title="All boards" />
        <NoAccess what="tasks" />
      </>
    );
  }

  const shown = data.own.length + data.carried.length;
  const narrowed = isNarrowed(q.params);
  const mayAdd = v.can('tasks.create');
  const toList = () => q.set({ view: 'list' });
  const nothing = (
    <EmptyState
      icon={view === 'kanban' ? KanbanSquare : undefined}
      title={`Nothing counts toward ${fmtMonth(query.month)} yet`}
      body={data.phase === 'future' ? 'Its tasks are created from the client plans when the month begins, or earlier from a client’s plan.' : 'No task was promised for this month, and nothing was carried into it.'}
      action={
        mayAdd ? (
          <Button variant="dark" icon={Plus} onClick={() => setAdding(true)}>
            New task
          </Button>
        ) : null
      }
    />
  );
  return (
    <>
      <PageHeader
        title="All boards"
        sub={`${fmtMonth(query.month)} · ${plural(shown, 'task')}${narrowed ? ' match' : ''}`}
        actions={
          mayAdd ? (
            <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
              New task
            </Button>
          ) : null
        }
      />
      <TaskFilters
        query={query}
        showBoard
        end={
          <>
            <Segmented
              size="sm"
              aria-label="Show as"
              value={view}
              onChange={(x) => q.set({ view: x === 'list' ? 'list' : null })}
              options={[
                { value: 'kanban', label: 'Kanban' },
                { value: 'list', label: 'List' },
              ]}
            />
            <SaveViewButton suggestedName={`${fmtMonth(query.month)} tasks`} />
            {v.can('data.export') ? <IconButton icon={Download} label="Export these tasks as a spreadsheet" size="sm" disabled={shown === 0} onClick={() => downloadCSV(`tasks-${query.month}`, csvOf(v, data))} /> : null}
          </>
        }
      />
      {view === 'list' ? (
        <>
          {strip.length ? <BoardChips items={strip} query={query} onPick={(id) => q.set({ board: id })} /> : null}
          <MonthSummary data={data} pending={pending} plansLink={v.can('clients.view')} />
          <TaskSections data={data} showBoard empty={narrowed ? undefined : nothing} />
        </>
      ) : (
        <>
          <BookLine data={data} pending={pending} />
          {cardCount === 0 && offBoard(data) > 0 ? (
            <OffBoardOnly data={data} onList={toList} />
          ) : cardCount === 0 ? (
            narrowed ? (
              <EmptyState icon={KanbanSquare} title="No cards match these filters" body="Take a filter off, or look at another month." />
            ) : (
              nothing
            )
          ) : (
            <>
              <OffBoardNote data={data} onList={toList} />
              <AllKanban data={data} strip={strip} narrowed={narrowed} onOpen={openTask} />
            </>
          )}
        </>
      )}
      <NewTaskDialog open={adding} onOpenChange={setAdding} defaults={{ clientId: query.client && query.client !== 'none' ? query.client : undefined, boardId: query.boardId && v.activeBoards.some((b) => b.id === query.boardId) ? query.boardId : undefined, workMonth: query.month >= v.month ? query.month : undefined }} onCreated={(t) => openTask(t.id)} />
    </>
  );
}

function NotHere() {
  return (
    <>
      <PageHeader title="Page not found" />
      <EmptyState
        icon={Compass}
        title="There is nothing at this address"
        body="The link may be old, or the page may have moved."
        action={
          <Link to="/projects" className={buttonClass({ variant: 'dark' })}>
            Go to all boards
          </Link>
        }
      />
    </>
  );
}

export default function Projects() {
  return (
    <Routes>
      <Route index element={<AllBoards />} />
      <Route path="board/:slug" element={<BoardPage />} />
      <Route path="calendar" element={<CalendarPage />} />
      <Route path="*" element={<NotHere />} />
    </Routes>
  );
}
