/**
 * A month of tasks as rows: the month's own work, then what was carried into it, each under
 * its own heading with its own count. Rows can be picked and moved, reassigned or dropped
 * together, by whoever may do that to them.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ArrowRightLeft, Ban, UserRoundCog } from 'lucide-react';
import { useAct, useView, type View } from '@/data';
import { assignTask, cancelTasks, moveTasks } from '@/data/actions';
import { canAssignTask, canEditTask } from '@/domain/access';
import { isOpen, type Outcome } from '@/domain/months';
import type { ID, MonthKey, Task } from '@/domain/types';
import { fmtDate, fmtDayMonth, fmtMonth, monthName, plural } from '@/lib/dates';
import { toCSV } from '@/lib/util';
import { useOpenTask } from '@/shell/drawers';
import { AssigneePicker } from '@/widgets/AssigneePicker';
import { BoardChip, Button, Card, CardHeader, Checkbox, DueChip, EmptyState, LinkButton, Menu, Pagination, Pill, Popover, promptText, Spacer, Table, TBody, Td, Th, THead, Tr, usePaged, useSort, Who } from '@/ui';
import { KIND_ORDER, ORIGIN_LABEL, SOON_DAYS, STATE_LABEL, type MonthRows, type TaskRow, type TaskState } from './filter';
import { ClientBadge, fateWords, Marks, turnStep } from './parts';

/** What the month's own list says when a state leaves it empty while carried work still matches. */
const OWN_NONE: Record<TaskState, (month: string) => string> = {
  open: (m) => `None of ${m}’s own tasks are still open.`,
  late: (m) => `None of ${m}’s own tasks are overdue.`,
  soon: (m) => `None of ${m}’s own tasks fall due in the next ${SOON_DAYS} days.`,
  waiting: (m) => `None of ${m}’s own tasks are with the client.`,
  done: (m) => `None of ${m}’s own tasks are done yet.`,
  dropped: (m) => `None of ${m}’s own tasks were dropped.`,
  unassigned: (m) => `None of ${m}’s own tasks are unassigned.`,
  carried: () => '',
  pending: () => '',
};

export const OUTCOME_LABEL: Record<Outcome, string> = { done: 'Done', done_late: 'Done after its month', in_progress: 'In progress', not_started: 'Not started', dropped: 'Dropped' };

/** The rows on show as a spreadsheet: both lists, labelled by which they are. */
export function csvOf(v: View, data: MonthRows): string {
  const rows = [...data.own, ...data.carried].map((r) => ({
    Task: r.task.title,
    Client: r.info.client?.name ?? '',
    Board: r.info.board?.name ?? '',
    Type: r.task.type,
    Stage: r.info.stage?.name ?? '',
    'Whose turn': r.info.responsible?.name ?? '',
    Due: r.task.dueOn,
    'Work month': r.task.workMonth,
    List: r.section === 'own' ? `${fmtMonth(data.month)}'s own` : 'Carried in',
    Outcome: OUTCOME_LABEL[r.outcome],
    'During this month': r.carry ? fateWords(v, r, data.month) : '',
    Source: ORIGIN_LABEL[r.task.origin],
  }));
  return toCSV(rows, ['Task', 'Client', 'Board', 'Type', 'Stage', 'Whose turn', 'Due', 'Work month', 'List', 'Outcome', 'During this month', 'Source']);
}

/** "with Vipin, Hathim": the people helping on a task, other than whoever has it now. Nothing when nobody helps. */
function helpedBy(v: View, t: Task, holderId: ID | undefined): string | undefined {
  const names = t.helperIds.filter((id) => id !== holderId && v.person(id)).map((id) => v.name(id));
  return names.length ? `with ${names.join(', ')}` : undefined;
}

function StageCell({ row }: { row: TaskRow }) {
  if (row.outcome === 'dropped') return <Pill>Dropped</Pill>;
  if (row.outcome === 'done') return <Pill tone="ok">Done</Pill>;
  if (row.outcome === 'done_late') return <Pill tone="warn">Done after its month</Pill>;
  return <span className="truncate">{row.info.stage?.name ?? 'No stage'}</span>;
}

interface SectionProps {
  title: string;
  sub: string;
  rows: TaskRow[];
  month: MonthKey;
  showBoard: boolean;
  carried: boolean;
  selectable: (r: TaskRow) => boolean;
  selected: Set<ID>;
  onToggle: (ids: ID[], on: boolean) => void;
  empty: string;
}

function Section({ title, sub, rows, month, showBoard, carried, selectable, selected, onToggle, empty }: SectionProps) {
  const v = useView();
  const openTask = useOpenTask();
  const { sorted, sort, onSort } = useSort(
    rows,
    {
      task: (r) => r.task.title,
      client: (r) => r.info.client?.name,
      board: (r) => r.info.board?.name,
      // By the kind of stage first (to do, being made, in review …), so boards that name their stages differently sort together.
      stage: (r) => (r.outcome === 'dropped' ? 9999 : r.outcome === 'done' || r.outcome === 'done_late' ? 9998 : r.info.kind ? KIND_ORDER.indexOf(r.info.kind) * 100 + (r.info.stage?.position ?? 99) : 9997),
      who: (r) => r.info.responsible?.name,
      due: (r) => r.task.dueOn,
      from: (r) => r.task.workMonth,
    },
    null,
  );
  const pg = usePaged(sorted, 25);
  const pickable = pg.rows.filter(selectable);
  const anyPickable = rows.some(selectable);
  const picked = pickable.filter((r) => selected.has(r.task.id)).length;

  return (
    <Card pad={false} role="region" aria-label={title}>
      <CardHeader title={title} sub={sub} className="px-[18px] pt-[18px] pb-3" />
      {rows.length === 0 ? (
        <EmptyState compact title={empty} className="pb-6" />
      ) : (
        <>
          <Table>
            <THead>
              <tr>
                {anyPickable ? (
                  <Th width={44}>
                    <Checkbox aria-label={`Select every task on this page of ${title}`} checked={pickable.length > 0 && picked === pickable.length} indeterminate={picked > 0 && picked < pickable.length} disabled={pickable.length === 0} onChange={(on) => onToggle(pickable.map((r) => r.task.id), on)} />
                  </Th>
                ) : null}
                <Th sortKey="task" sort={sort} onSort={onSort}>
                  Task
                </Th>
                <Th sortKey="client" sort={sort} onSort={onSort} width={170}>
                  Client
                </Th>
                {showBoard ? (
                  <Th sortKey="board" sort={sort} onSort={onSort} width={130}>
                    Board
                  </Th>
                ) : null}
                <Th sortKey="stage" sort={sort} onSort={onSort} width={160}>
                  Stage
                </Th>
                <Th sortKey="who" sort={sort} onSort={onSort} width={170}>
                  Whose turn
                </Th>
                <Th sortKey="due" sort={sort} onSort={onSort} width={160}>
                  Due
                </Th>
                {carried ? (
                  <Th sortKey="from" sort={sort} onSort={onSort} width={240}>
                    During {monthName(month)}
                  </Th>
                ) : null}
              </tr>
            </THead>
            <TBody>
              {pg.rows.map((r) => {
                const t = r.task;
                const can = selectable(r);
                return (
                  <Tr key={t.id} data-task={t.id} onClick={() => openTask(t.id)} selected={selected.has(t.id)}>
                    {anyPickable ? <Td>{can ? <Checkbox aria-label={`Select ${t.title}`} checked={selected.has(t.id)} onChange={(on) => onToggle([t.id], on)} /> : null}</Td> : null}
                    <Td>
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-medium" title={t.title}>
                          {t.title}
                        </span>
                        <Marks row={r} month={month} />
                      </span>
                    </Td>
                    <Td>
                      <ClientBadge client={r.info.client} />
                    </Td>
                    {showBoard ? <Td>{r.info.board ? <BoardChip color={r.info.board.color}>{r.info.board.name}</BoardChip> : null}</Td> : null}
                    <Td>
                      <StageCell row={r} />
                    </Td>
                    <Td>{isOpen(t) && (r.info.responsible || r.info.unassigned) ? <Who size="sm" name={r.info.responsible?.name} tone={r.info.responsible?.tone} sub={helpedBy(v, t, r.info.responsible?.id)} /> : <span className="text-ink3">Nobody’s turn</span>}</Td>
                    <Td>
                      <span className="flex items-center gap-1.5">
                        <span className="num text-ink2">{t.dueOn.slice(0, 4) === v.today.slice(0, 4) ? fmtDayMonth(t.dueOn) : fmtDate(t.dueOn)}</span>
                        {r.info.due.kind === 'upcoming' ? null : <DueChip tone={r.info.due.tone}>{r.info.due.label}</DueChip>}
                      </span>
                    </Td>
                    {carried ? (
                      <Td>
                        <span className="truncate" title={fateWords(v, r, month)}>
                          {fateWords(v, r, month)}
                        </span>
                      </Td>
                    ) : null}
                  </Tr>
                );
              })}
            </TBody>
          </Table>
          <Pagination {...pg.props} noun="tasks" />
        </>
      )}
    </Card>
  );
}

function Reassign({ rows, onDone }: { rows: TaskRow[]; onDone: () => void }) {
  const v = useView();
  const run = useAct();
  const [userId, setUserId] = useState<ID | null>(null);
  const boards = new Set(rows.map((r) => r.task.boardId));
  const apply = async () => {
    if (!userId) return;
    const done = await run(
      async () => {
        let n = 0;
        for (const r of rows) {
          const step = turnStep(r.task, r.info.kind);
          if (!step) continue;
          await assignTask(r.task.id, step.stageId, userId);
          n++;
        }
        return n;
      },
      (n) => `${plural(n, 'task')} now with ${v.name(userId)}`,
    );
    if (done !== undefined) onDone();
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-ink2">Whoever’s turn each task is now, it becomes this person’s. Later stages keep their owners.</p>
      <AssigneePicker value={userId} onChange={setUserId} label="New owner" placeholder="Choose a person" boardId={boards.size === 1 ? [...boards][0] : undefined} date={v.today} />
      <Button variant="dark" disabled={!userId} loading={run.pending} onClick={apply}>
        Reassign {plural(rows.length, 'task')}
      </Button>
    </div>
  );
}

/** Both lists of a month, with selection across them. */
export function TaskSections({ data, showBoard = false, empty }: { data: MonthRows; showBoard?: boolean; empty?: ReactNode }) {
  const v = useView();
  const run = useAct();
  const [picked, setPicked] = useState<Set<ID>>(() => new Set());
  const canDrop = v.can('tasks.cancel');
  const showMove = v.scope('tasks.edit') !== 'none';
  const showReassign = v.scope('tasks.assign') !== 'none';

  const selectable = useMemo(() => (r: TaskRow) => isOpen(r.task) && (canDrop || canEditTask(v.access, r.task) || canAssignTask(v.access, r.task)), [v, canDrop]);
  const all = useMemo(() => [...data.own, ...data.carried], [data]);
  const chosen = useMemo(() => all.filter((r) => picked.has(r.task.id) && selectable(r)), [all, picked, selectable]);
  const selected = useMemo(() => new Set(chosen.map((r) => r.task.id)), [chosen]);
  const toggle = (ids: ID[], on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const clear = () => setPicked(new Set());

  const boards = new Set(chosen.map((r) => r.task.boardId));
  const oneBoard = boards.size === 1 ? [...boards][0] : null;
  const allMine = chosen.every((r) => canEditTask(v.access, r.task));
  const allAssignable = chosen.every((r) => canAssignTask(v.access, r.task) && turnStep(r.task, r.info.kind));
  const whyNot = !oneBoard && showMove ? 'Tasks on different boards cannot be moved together.' : showMove && !allMine ? 'Some of these are not yours to move.' : showReassign && !allAssignable ? 'Some of these are not yours to reassign.' : '';

  const drop = async () => {
    const n = chosen.length;
    const reason = await promptText({ title: `Drop ${plural(n, 'task')}?`, label: 'Why', body: 'Dropped work stays in its month’s book, marked dropped with this reason. It can be brought back.', required: true, multiline: true, confirmLabel: n === 1 ? 'Drop task' : 'Drop tasks', danger: true });
    if (reason == null) return;
    const done = await run(
      () => cancelTasks(chosen.map((r) => r.task.id), reason),
      (k) => `Dropped ${plural(k, 'task')}`,
    );
    if (done !== undefined) clear();
  };
  const moveTo = async (stageId: ID, name: string) => {
    const done = await run(
      () => moveTasks(chosen.map((r) => r.task.id), stageId),
      (k) => `Moved ${plural(k, 'task')} to ${name}`,
    );
    if (done !== undefined) clear();
  };

  const state = data.query.state;
  const filtered = state ? ` · ${STATE_LABEL[state].toLowerCase()} only` : '';
  const name = fmtMonth(data.month);
  const nothing = data.own.length === 0 && data.carried.length === 0;

  return (
    <div className="flex flex-col gap-4">
      {chosen.length ? (
        <div role="region" aria-label="Selected tasks" className="sticky top-1 z-10 flex min-h-[50px] flex-wrap items-center gap-2 rounded-card border border-ink bg-white px-3.5 py-2 shadow-raise">
          <b className="num text-base font-semibold">{chosen.length} selected</b>
          {showMove ? (
            oneBoard && allMine ? (
              <Menu
                align="start"
                trigger={
                  <Button size="sm" icon={ArrowRightLeft}>
                    Move to stage
                  </Button>
                }
                items={v.stagesOf(oneBoard).map((s) => ({ label: s.name, onSelect: () => void moveTo(s.id, s.name) }))}
              />
            ) : (
              <Button size="sm" icon={ArrowRightLeft} disabled>
                Move to stage
              </Button>
            )
          ) : null}
          {showReassign ? (
            allAssignable ? (
              <Popover
                width={340}
                trigger={
                  <Button size="sm" icon={UserRoundCog}>
                    Reassign
                  </Button>
                }
              >
                {({ close }) => (
                  <Reassign
                    rows={chosen}
                    onDone={() => {
                      close();
                      clear();
                    }}
                  />
                )}
              </Popover>
            ) : (
              <Button size="sm" icon={UserRoundCog} disabled>
                Reassign
              </Button>
            )
          ) : null}
          {canDrop ? (
            <Button size="sm" icon={Ban} onClick={drop}>
              Drop
            </Button>
          ) : null}
          {whyNot ? <span className="text-xs text-ink3">{whyNot}</span> : null}
          <Spacer />
          <LinkButton tone="muted" onClick={clear}>
            Clear selection
          </LinkButton>
        </div>
      ) : null}

      {nothing ? (
        (empty ?? <EmptyState title="No tasks match these filters" body="Take a filter off, or look at another month." />)
      ) : (
        <>
          {state === 'carried' || state === 'pending' ? null : (
            <Section
              title={`${name}: its own work`}
              sub={`${plural(data.own.length, 'task')}${filtered}`}
              rows={data.own}
              month={data.month}
              showBoard={showBoard}
              carried={false}
              selectable={selectable}
              selected={selected}
              onToggle={toggle}
              empty={state ? OWN_NONE[state](name) : `No task counts toward ${name} for these filters.`}
            />
          )}
          {data.carry.total > 0 || data.carried.length > 0 ? (
            <Section
              title={data.phase === 'future' ? 'Still open from earlier months' : 'Carried in from earlier months'}
              sub={`${plural(data.carried.length, 'task')}${state && state !== 'carried' && state !== 'pending' ? filtered : state === 'pending' ? ' · still not done' : ''} · ${data.phase === 'future' ? `these carry into ${name} unless finished first` : `open when ${name} began, with what happened to each during it`}`}
              rows={data.carried}
              month={data.month}
              showBoard={showBoard}
              carried
              selectable={selectable}
              selected={selected}
              onToggle={toggle}
              empty={`None of the work carried into ${name} matches.`}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
