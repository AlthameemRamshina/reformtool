/**
 * One board. Columns are the board's live stages; a card is dragged, or moved from its menu,
 * to hand the work on. The month on show decides the cards: the month's own work and what
 * was carried into it. The same rows can be read as a list.
 */
import { useMemo, useState } from 'react';
import { Compass, Download, KanbanSquare, Plus } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useView } from '@/data';
import { agencyMonth } from '@/data/select';
import type { Board, ID } from '@/domain/types';
import { fmtMonth, plural } from '@/lib/dates';
import { downloadCSV } from '@/lib/util';
import { useOpenTask } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import { Button, buttonClass, EmptyState, IconButton, NoAccess, PageHeader, Segmented } from '@/ui';
import { boardCards, canSeeBoard, emptyWords, monthRows, notCreated, orderRows, parseQuery, type MonthRows } from './filter';
import { BoardHead, KANBAN_HEIGHT, KanbanFrame, offBoard, OffBoardNote, OffBoardOnly, StageColumns } from './kanban';
import NewTaskDialog from './NewTaskDialog';
import { BoardTabs, FilterPanel, isNarrowed, MonthSummary } from './parts';
import { csvOf, TaskSections } from './TaskList';

function Kanban({ board, data, onOpen }: { board: Board; data: MonthRows; onOpen: (id: ID) => void }) {
  const cards = useMemo(() => orderRows(boardCards(data)), [data]);
  return (
    <KanbanFrame cards={cards} month={data.month}>
      {(onMove) => <StageColumns board={board} rows={cards} month={data.month} onOpen={onOpen} onMove={onMove} className={KANBAN_HEIGHT} />}
    </KanbanFrame>
  );
}

function BoardView({ board }: { board: Board }) {
  const v = useView();
  const q = useQuery();
  const openTask = useOpenTask();
  const [adding, setAdding] = useState(false);
  const view = q.get('view') === 'list' ? 'list' : 'board';
  const query = useMemo(() => parseQuery(v, q.params, board.id), [v, q.params, board.id]);
  const data = useMemo(() => monthRows(v, query), [v, query]);
  const agency = useMemo(() => agencyMonth(v, query.month), [v, query.month]);
  const pending = useMemo(() => notCreated(v, query, agency), [v, query, agency]);
  const cards = useMemo(() => boardCards(data), [data]);
  const unassigned = useMemo(() => orderRows(cards.filter((r) => r.info.unassigned)), [cards]);
  const shown = view === 'list' ? data.own.length + data.carried.length : cards.length;
  const narrowed = isNarrowed(q.params);
  const mayAdd = v.can('tasks.create');
  const toList = () => q.set({ view: 'list' });
  const why = emptyWords(data, v.today);

  return (
    <>
      <PageHeader
        title={board.name}
        sub={`${fmtMonth(query.month)} · ${view === 'list' ? plural(shown, 'task') : plural(shown, 'card')}${narrowed ? ' match' : ''}`}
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
        current={board.id}
        end={
          <Segmented
            size="sm"
            aria-label="Show as"
            value={view}
            onChange={(x) => q.set({ view: x === 'list' ? 'list' : null })}
            options={[
              { value: 'board', label: 'Kanban' },
              { value: 'list', label: 'List' },
            ]}
          />
        }
      />
      <FilterPanel
        query={query}
        end={
          <>
            <SaveViewButton suggestedName={`${board.name} · ${fmtMonth(query.month)}`} />
            {v.can('data.export') ? <IconButton icon={Download} label="Export these tasks as a spreadsheet" size="sm" disabled={data.own.length + data.carried.length === 0} onClick={() => downloadCSV(`${board.slug}-${query.month}`, csvOf(v, data))} /> : null}
          </>
        }
        foot={view === 'list' ? null : <BoardHead data={data} pending={pending} unassigned={unassigned} onOpen={openTask} />}
      />
      {view === 'list' ? (
        <>
          <MonthSummary data={data} pending={pending} plansLink={v.can('clients.view')} />
          <TaskSections data={data} empty={why ? <EmptyState title={why.title} body={why.body} /> : undefined} />
        </>
      ) : (
        <>
          {cards.length === 0 && offBoard(data) > 0 ? (
            <OffBoardOnly data={data} onList={toList} />
          ) : cards.length === 0 ? (
            <EmptyState
              icon={KanbanSquare}
              title={narrowed ? (why?.title ?? 'No cards match these filters') : `Nothing on ${board.name} for ${fmtMonth(query.month)}`}
              body={narrowed ? (why?.body ?? 'Take a filter off, or look at another month.') : data.phase === 'future' ? 'Its cards appear when the month’s tasks are created from the client plans.' : 'No task was promised on this board for the month, and nothing was carried into it.'}
              action={
                mayAdd && !narrowed ? (
                  <Button variant="dark" icon={Plus} onClick={() => setAdding(true)}>
                    New task
                  </Button>
                ) : null
              }
            />
          ) : (
            <>
              <OffBoardNote data={data} onList={toList} />
              <Kanban board={board} data={data} onOpen={openTask} />
            </>
          )}
        </>
      )}
      <NewTaskDialog open={adding} onOpenChange={setAdding} defaults={{ boardId: board.id, clientId: query.client && query.client !== 'none' ? query.client : undefined, workMonth: query.month >= v.month ? query.month : undefined }} onCreated={(t) => openTask(t.id)} />
    </>
  );
}

export default function BoardPage() {
  const v = useView();
  const { slug = '' } = useParams();
  const board = v.boards.find((b) => b.slug === slug);
  if (!board || board.archivedAt) {
    return (
      <>
        <PageHeader title="Board not found" />
        <EmptyState
          icon={Compass}
          title={board ? `${board.name} was archived` : 'There is no board at this address'}
          body={board ? 'Its tasks are still in All boards. An owner can bring the board back in Settings.' : 'The board may have been renamed or removed.'}
          action={
            <Link to="/projects" className={buttonClass({ variant: 'dark' })}>
              Go to all boards
            </Link>
          }
        />
      </>
    );
  }
  if (!canSeeBoard(v, board)) {
    return (
      <>
        <PageHeader title={board.name} />
        <NoAccess what="this board" body="You have no work on it and are not one of its people." />
      </>
    );
  }
  return <BoardView key={board.id} board={board} />;
}
