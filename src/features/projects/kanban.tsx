/**
 * The kanban both board pages are made of. One board's page shows its columns; All boards
 * stacks one row of columns per board. Either way a column is a real stage of a real board,
 * and a card moves only between the stages of its own board: there is one frame for the
 * drag, and it asks the same mover a card's menu and the drawer ask.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { DndContext, DragOverlay, PointerSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent } from '@dnd-kit/core';
import { ArrowRightLeft, KanbanSquare, UserRoundPlus } from 'lucide-react';
import { useAct, useView } from '@/data';
import { assignTask } from '@/data/actions';
import { canAssignTask, canEditTask } from '@/domain/access';
import { stepDay } from '@/domain/tasks';
import type { Board, ID, MonthKey, Stage } from '@/domain/types';
import { fmtMonth, monthName, plural } from '@/lib/dates';
import { cn } from '@/lib/util';
import { AssigneePicker } from '@/widgets/AssigneePicker';
import { Button, DueChip, EmptyState, IconButton, KCard, KColumn, LinkButton, Menu, toast } from '@/ui';
import { boardCards, type MonthRows, type NotCreatedLine, type TaskRow } from './filter';
import { CardBody, ClientBadge, turnStep, useTaskMover } from './parts';

const PAGE = 30;

// Under the pointer first; a card let go between two columns falls to the one it overlaps most.
const collide: CollisionDetection = (args) => {
  const inside = pointerWithin(args);
  return inside.length ? inside : rectIntersection(args);
};

export type MoveCard = (row: TaskRow, stage: Stage) => void;

function Card({ row, month, stages, canMove, onOpen, onMove }: { row: TaskRow; month: MonthKey; stages: Stage[]; canMove: boolean; onOpen: (id: ID) => void; onMove: MoveCard }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: row.task.id, data: { boardId: row.task.boardId } });
  return (
    <KCard ref={setNodeRef} {...attributes} {...listeners} dragging={isDragging} onClick={() => onOpen(row.task.id)} data-task={row.task.id} className="touch-none">
      <CardBody row={row} month={month} />
      {canMove ? (
        // The menu is part of the card but not of the drag or the click that opens it.
        <span className="-mt-1 flex justify-end" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <Menu
            trigger={<IconButton icon={ArrowRightLeft} label="Move to another stage" size="xs" variant="ghost" />}
            items={[{ heading: 'Move to' }, ...stages.map((s) => ({ label: s.name, checked: s.id === row.task.stageId, disabled: s.id === row.task.stageId, onSelect: () => onMove(row, s) }))]}
          />
        </span>
      ) : null}
    </KCard>
  );
}

function Column({ stage, color, rows, month, stages, onOpen, onMove }: { stage: Stage; color: string; rows: TaskRow[]; month: MonthKey; stages: Stage[]; onOpen: (id: ID) => void; onMove: MoveCard }) {
  const v = useView();
  const { setNodeRef, isOver, active } = useDroppable({ id: stage.id });
  const [limit, setLimit] = useState(PAGE);
  // A card from another board is not coming here, so the column does not light up for it.
  const fromHere = ((active?.data.current as { boardId?: ID } | undefined)?.boardId ?? stage.boardId) === stage.boardId;
  return (
    <KColumn ref={setNodeRef} role="group" aria-label={`${stage.name}: ${plural(rows.length, 'card')}`} data-stage={stage.id} title={stage.name} count={rows.length} color={color} over={isOver && fromHere} className="w-[276px] flex-none">
      {rows.slice(0, limit).map((r) => (
        <Card key={r.task.id} row={r} month={month} stages={stages} canMove={canEditTask(v.access, r.task)} onOpen={onOpen} onMove={onMove} />
      ))}
      {rows.length > limit ? (
        <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + PAGE)}>
          Show {Math.min(PAGE, rows.length - limit)} more of {rows.length - limit}
        </Button>
      ) : null}
      {rows.length === 0 ? <p className="px-1.5 py-3 text-xs text-ink3">Nothing here.</p> : null}
    </KColumn>
  );
}

/** One board's cards under its live stages, left to right. `rows` are that board's cards only. */
export function StageColumns({ board, rows, month, onOpen, onMove, className }: { board: Board; rows: TaskRow[]; month: MonthKey; onOpen: (id: ID) => void; onMove: MoveCard; className?: string }) {
  const v = useView();
  const stages = v.stagesOf(board.id);
  const byStage = useMemo(() => {
    const m = new Map<ID, TaskRow[]>();
    for (const r of rows) m.set(r.task.stageId, [...(m.get(r.task.stageId) ?? []), r]);
    return m;
  }, [rows]);
  // A card whose stage was archived still has to be somewhere it can be seen and moved from.
  const strayStages = [...byStage.keys()].filter((id) => !stages.some((s) => s.id === id));
  return (
    <div role="group" aria-label={`${board.name} board`} className={cn('flex flex-none gap-3 overflow-x-auto pb-1', className)}>
      {strayStages.map((id) => {
        const stray = byStage.get(id) ?? [];
        return (
          <KColumn key={id} title={`${v.stage(id)?.name ?? 'Removed stage'} · archived`} count={stray.length} className="w-[276px] flex-none">
            {stray.map((r) => (
              <Card key={r.task.id} row={r} month={month} stages={stages} canMove={canEditTask(v.access, r.task)} onOpen={onOpen} onMove={onMove} />
            ))}
          </KColumn>
        );
      })}
      {stages.map((s) => (
        <Column key={s.id} stage={s} color={board.color} rows={byStage.get(s.id) ?? []} month={month} stages={stages} onOpen={onOpen} onMove={onMove} />
      ))}
    </div>
  );
}

/**
 * The drag around any number of boards' columns. A drop on a stage of the card's own board
 * goes to the mover, which asks what a move back or a move to the client has to ask and
 * shows the action's refusal. A drop on another board's stage is refused here, in words:
 * a task belongs to one board, and no action moves it to another.
 */
export function KanbanFrame({ cards, month, children }: { cards: TaskRow[]; month: MonthKey; children: (onMove: MoveCard) => ReactNode }) {
  const v = useView();
  const mover = useTaskMover();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [dragId, setDragId] = useState<ID | null>(null);
  const dragged = dragId ? cards.find((r) => r.task.id === dragId) : undefined;
  const onMove: MoveCard = (row, stage) => void mover.move(row.task, stage);

  const onDragEnd = (e: DragEndEvent) => {
    setDragId(null);
    if (!e.over) return;
    const row = cards.find((r) => r.task.id === e.active.id);
    const stage = v.stage(String(e.over.id));
    if (!row || !stage || stage.archivedAt) return;
    if (stage.boardId !== row.task.boardId) {
      const own = v.board(row.task.boardId)?.name ?? 'its own';
      toast.error(`${stage.name} is a stage of ${v.board(stage.boardId)?.name ?? 'another board'}`, { description: `“${row.task.title}” is on the ${own} board, and moves only between that board’s stages.` });
      return;
    }
    if (stage.id !== row.task.stageId) onMove(row, stage);
  };

  return (
    <>
      <DndContext sensors={sensors} collisionDetection={collide} onDragStart={(e) => setDragId(String(e.active.id))} onDragCancel={() => setDragId(null)} onDragEnd={onDragEnd}>
        {children(onMove)}
        <DragOverlay dropAnimation={null}>
          {dragged ? (
            <KCard className="rotate-1 cursor-grabbing shadow-fly">
              <CardBody row={dragged} month={month} />
            </KCard>
          ) : null}
        </DragOverlay>
      </DndContext>
      {mover.element}
    </>
  );
}

/** Tasks that are someone's turn with nobody to do them: assign each without opening it. */
export function UnassignedTray({ rows, onOpen, label = 'Unassigned', className }: { rows: TaskRow[]; onOpen: (id: ID) => void; label?: string; className?: string }) {
  const v = useView();
  const run = useAct();
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, 6);
  return (
    <section aria-label={label} className={cn('flex flex-none flex-col gap-2 rounded-card border border-dashed border-[#d9d2d7] bg-white px-3.5 py-3', className)}>
      <div className="flex items-center gap-2 text-base">
        <b className="font-semibold">Unassigned</b>
        <span className="num text-xs font-semibold text-ink3">{rows.length}</span>
        <span className="text-sm text-ink2">Someone’s turn, and nobody to do it.</span>
        <span className="flex-1" />
        {rows.length > 6 ? <LinkButton onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</LinkButton> : null}
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-2">
        {shown.map((r) => {
          const t = r.task;
          const step = turnStep(t, r.info.kind);
          const stage = step ? v.stage(step.stageId) : undefined;
          return (
            <li key={t.id} className="flex flex-col gap-1.5 rounded-kcard border border-line px-3 py-2.5">
              <div className="flex items-center gap-2 text-xs text-ink2">
                <ClientBadge client={r.info.client} />
                <span className="flex-1" />
                <DueChip tone={r.info.due.tone}>{r.info.due.label}</DueChip>
              </div>
              <button type="button" onClick={() => onOpen(t.id)} className="truncate text-left text-base font-medium hover:underline">
                {t.title}
              </button>
              <div className="flex items-center gap-2 text-xs text-ink3">
                <span className="truncate">{stage ? `${stage.name} has no owner` : 'No owner'}</span>
                <span className="flex-1" />
                {step && canAssignTask(v.access, t) ? (
                  <AssigneePicker
                    variant="chip"
                    label="Assign"
                    align="end"
                    value={null}
                    onChange={(userId) => {
                      if (userId) void run(() => assignTask(t.id, step.stageId, userId), `${stage?.name ?? 'It'} is now ${v.name(userId)}’s`);
                    }}
                    date={stepDay(step, t, v.today)}
                    minutes={step.estimateMin}
                    boardId={t.boardId}
                    clientId={t.clientId}
                  />
                ) : step && canEditTask(v.access, t) ? (
                  <Button size="xs" icon={UserRoundPlus} onClick={() => void run(() => assignTask(t.id, step.stageId, v.me), 'It is yours now')}>
                    Take it
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The month's book in one line, for the view where the cards are what matters. */
export function BookLine({ data, pending }: { data: MonthRows; pending: NotCreatedLine[] }) {
  const { book, carry } = data;
  const waiting = pending.reduce((n, p) => n + p.count, 0);
  return (
    <p aria-label="Month summary" className="flex-none text-sm text-ink2">
      <b className="font-semibold text-ink">{fmtMonth(data.month)}:</b> {book.planned + waiting} planned · {book.delivered} delivered · {book.open} open · <span className={data.lateNow > 0 ? 'font-semibold text-action-ink' : undefined}>{data.lateNow} late</span> · {book.dropped} dropped
      {waiting ? ` · ${waiting} not created yet` : ''}
      {carry.total ? ` · ${carry.total} carried in (${carry.cleared} cleared in ${monthName(data.month)}, ${carry.dropped} dropped, ${carry.stillOpen} still open)` : ' · nothing carried in'}
    </p>
  );
}

/** How many of the rows these filters match have no place on a board: dropped work has no stage to stand in. */
export function offBoard(data: MonthRows): number {
  return data.own.length + data.carried.length - boardCards(data).length;
}

/** In place of the columns when every task the filters match is dropped: the board has nothing to show, and the list has it all. */
export function OffBoardOnly({ data, onList }: { data: MonthRows; onList: () => void }) {
  const n = offBoard(data);
  return (
    <EmptyState
      icon={KanbanSquare}
      title="Dropped work is not on a board"
      body={`${plural(n, 'dropped task')} ${n === 1 ? 'matches' : 'match'} these filters. A board has no stage for dropped work, so ${n === 1 ? 'it is' : 'they are'} in the list.`}
      action={
        <Button variant="dark" onClick={onList}>
          Show as a list
        </Button>
      }
    />
  );
}

/** Said under the book when some matching tasks are not among the cards, so the cards are never mistaken for all of them. */
export function OffBoardNote({ data, onList }: { data: MonthRows; onList: () => void }) {
  const n = offBoard(data);
  if (n === 0) return null;
  return (
    <p role="note" className="flex-none text-sm text-ink2">
      {plural(n, 'dropped task')} {n === 1 ? 'matches' : 'match'} these filters and {n === 1 ? 'is' : 'are'} not on the board: dropped work has no stage. <LinkButton onClick={onList}>Show everything as a list</LinkButton>
    </p>
  );
}
