/**
 * Projects: every board at once, one board as a kanban, and the calendar.
 *
 *   /projects                  All boards: every board's cards under the kinds of stage, or one list of tasks
 *   /projects/board/:slug      One board: its own stages as columns to drag between, or the same rows as a list
 *   /projects/calendar         Due dates and publish dates on a month grid
 *
 * The boards run across the top of both board pages as tabs, so a board is one click from any
 * other and from all of them together.
 */
import { useMemo, useState } from 'react';
import { Compass, Download, KanbanSquare, Plus } from 'lucide-react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { useView } from '@/data';
import { agencyMonth } from '@/data/select';
import type { ID } from '@/domain/types';
import { fmtMonth, plural } from '@/lib/dates';
import { downloadCSV } from '@/lib/util';
import { useOpenTask } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import { Button, buttonClass, EmptyState, IconButton, NoAccess, PageHeader, Segmented } from '@/ui';
import BoardPage from './BoardPage';
import CalendarPage from './CalendarPage';
import { boardCards, emptyWords, monthRows, notCreated, orderRows, parseQuery, visibleBoards, type MonthRows } from './filter';
import { BoardHead, KANBAN_HEIGHT, KanbanFrame, KindColumns, offBoard, OffBoardNote, OffBoardOnly } from './kanban';
import NewTaskDialog from './NewTaskDialog';
import { BoardTabs, FilterPanel, isNarrowed, MonthSummary } from './parts';
import { csvOf, TaskSections } from './TaskList';

/**
 * Every board at once as a kanban. Boards do not share stages, so the columns are the kinds
 * of stage they all have, and each card says which board it is on and which stage it is in.
 * A card dropped on a column goes to its own board's first stage of that kind.
 */
function AllKanban({ data, onOpen }: { data: MonthRows; onOpen: (id: ID) => void }) {
  const cards = useMemo(() => orderRows(boardCards(data)), [data]);
  return (
    <KanbanFrame cards={cards} month={data.month} place>
      {(onMove) => <KindColumns rows={cards} month={data.month} onOpen={onOpen} onMove={onMove} className={KANBAN_HEIGHT} />}
    </KanbanFrame>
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
  const cards = useMemo(() => boardCards(data), [data]);
  const unassigned = useMemo(() => orderRows(cards.filter((r) => r.info.unassigned)), [cards]);

  if (!allowed) {
    return (
      <>
        <PageHeader title="All boards" />
        <NoAccess what="tasks" />
      </>
    );
  }

  // One board is that board's own page, with its own stages: an address that narrows this page to a board leads there.
  const asked = q.get('board');
  const own = asked ? visibleBoards(v).find((b) => b.id === asked || b.slug === asked) : undefined;
  if (own) {
    const rest = new URLSearchParams(q.params);
    rest.delete('board');
    return <Navigate replace to={`/projects/board/${own.slug}${rest.toString() ? `?${rest.toString()}` : ''}`} />;
  }

  const shown = data.own.length + data.carried.length;
  const cardCount = cards.length;
  const narrowed = isNarrowed(q.params);
  const mayAdd = v.can('tasks.create');
  const toList = () => q.set({ view: 'list' });
  const why = emptyWords(data, v.today);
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
      <BoardTabs
        query={query}
        current={null}
        end={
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
        }
      />
      <FilterPanel
        query={query}
        end={
          <>
            <SaveViewButton suggestedName={`${fmtMonth(query.month)} tasks`} />
            {v.can('data.export') ? <IconButton icon={Download} label="Export these tasks as a spreadsheet" size="sm" disabled={shown === 0} onClick={() => downloadCSV(`tasks-${query.month}`, csvOf(v, data))} /> : null}
          </>
        }
        foot={view === 'list' ? null : <BoardHead data={data} pending={pending} unassigned={unassigned} onOpen={openTask} />}
      />
      {view === 'list' ? (
        <>
          <MonthSummary data={data} pending={pending} plansLink={v.can('clients.view')} />
          <TaskSections data={data} showBoard empty={narrowed ? (why ? <EmptyState title={why.title} body={why.body} /> : undefined) : nothing} />
        </>
      ) : (
        <>
          {cardCount === 0 && offBoard(data) > 0 ? (
            <OffBoardOnly data={data} onList={toList} />
          ) : cardCount === 0 ? (
            narrowed ? (
              <EmptyState icon={KanbanSquare} title={why?.title ?? 'No cards match these filters'} body={why?.body ?? 'Take a filter off, or look at another month.'} />
            ) : (
              nothing
            )
          ) : (
            <>
              <OffBoardNote data={data} onList={toList} />
              <AllKanban data={data} onOpen={openTask} />
            </>
          )}
        </>
      )}
      <NewTaskDialog open={adding} onOpenChange={setAdding} defaults={{ clientId: query.client && query.client !== 'none' ? query.client : undefined, workMonth: query.month >= v.month ? query.month : undefined }} onCreated={(t) => openTask(t.id)} />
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
