/**
 * Pieces the projects pages share: how a task reads on a card, the filter row, the month's
 * book in words, and the one way a task is moved between stages (dragged, picked from a
 * menu or pressed in the drawer, it asks the same questions).
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { CheckSquare, History, LayoutGrid, MessageSquareWarning, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAct, useView, type View } from '@/data';
import { moveTask, sendForApproval } from '@/data/actions';
import { agencyMonth, type TaskInfo } from '@/data/select';
import { canRunApproval } from '@/domain/access';
import { stepAt } from '@/domain/tasks';
import type { ID, MonthKey, Stage, StageKind, Task, TaskStep } from '@/domain/types';
import { addMonths, fmtMonth, fmtMonthShort, monthName } from '@/lib/dates';
import { cn, sortBy, uniq } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { CardTimer, WorkingNow } from '@/widgets/TaskTimer';
import { Avatar, BoardChip, Button, Combobox, Dialog, Dot, DueChip, Field, LinkButton, MonthPicker, Pill, SearchInput, Select, Spacer, Switch, Tag, Textarea, Toolbar, Tooltip, linkClass, type ComboOption } from '@/ui';
import { boardTabs, FILTER_KEYS, MORE_STATES, monthRows, notCreated, ORIGIN_LABEL, ORIGINS, QUICK_STATES, stageChoices, STATE_LABEL, stateMatches, visibleBoards, type MonthRows, type NotCreatedLine, type TaskQuery, type TaskRow, type TaskState } from './filter';

// ---------------------------------------------------------------- small readings of a task

/** The step whose owner the task is waiting on right now, if it is anyone's turn. */
export function turnStep(t: Task, kind: StageKind | undefined): TaskStep | undefined {
  if (t.cancelledAt || t.completedAt) return undefined;
  if (kind === 'todo') return t.steps.find((s) => !s.doneAt);
  if (kind === 'active' || kind === 'review' || kind === 'client') return stepAt(t, t.stageId);
  return undefined;
}

/** "November", or "Nov 2025" when the year is not the one being looked at. */
export function fromLabel(workMonth: MonthKey, seenFrom: MonthKey): string {
  return workMonth.slice(0, 4) === seenFrom.slice(0, 4) ? monthName(workMonth) : fmtMonthShort(workMonth);
}

export function ClientBadge({ client, className }: { client: TaskInfo['client']; className?: string }) {
  if (!client) return <span className={cn('text-ink3', className)}>No client</span>;
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)}>
      <Avatar shape="square" size="xs" name={client.name} tone={client.tone} title="" />
      <span className="truncate">{client.name}</span>
    </span>
  );
}

/** The marks a task carries wherever it is listed: carried over, changes asked for, an extra. */
export function Marks({ row, month }: { row: TaskRow; month: MonthKey }) {
  const t = row.task;
  const carried = row.section === 'carried' || row.info.carried;
  if (!carried && !t.changesRequested && t.origin !== 'extra') return null;
  return (
    <>
      {carried ? (
        <Pill tone="warn" icon={History}>
          From {fromLabel(t.workMonth, month)}
        </Pill>
      ) : null}
      {t.changesRequested ? (
        <Pill tone="bad" icon={MessageSquareWarning}>
          Changes asked for
        </Pill>
      ) : null}
      {t.origin === 'extra' ? (
        <Pill tone="pur" icon={Sparkles}>
          Extra
        </Pill>
      ) : null}
    </>
  );
}

/**
 * What a card says about a task. The frame around it (drag, click) belongs to the board.
 * `place` adds the board and the stage it is in, for a board whose columns are not its stages.
 * `end` sits at the far end of the last line: the card's own menu. Under it, for the people the
 * task is given to, is its timer; anyone handed their time sees that it is being timed now.
 */
export function CardBody({ row, month, place, end }: { row: TaskRow; month: MonthKey; place?: boolean; end?: ReactNode }) {
  const { task: t, info } = row;
  const ticked = t.checklist.filter((c) => c.done).length;
  return (
    <>
      <div className="flex items-center gap-2 text-xs text-ink2">
        <ClientBadge client={info.client} />
        <span className="flex-1" />
        <DueChip tone={info.due.tone}>{info.due.label}</DueChip>
      </div>
      <div className="text-base leading-snug font-medium break-words">{t.title}</div>
      <div className="flex flex-wrap items-center gap-1 empty:hidden">
        <Marks row={row} month={month} />
        <WorkingNow task={t} />
      </div>
      {place ? (
        <div className="flex min-w-0 items-center gap-2" data-place="">
          {info.board ? (
            <BoardChip color={info.board.color} className="min-w-0">
              <span className="truncate">{info.board.name}</span>
            </BoardChip>
          ) : null}
          <Tag className="min-w-0 flex-initial" title={`Stage: ${info.stage?.name ?? 'none'}`}>
            <span className="truncate">{info.stage?.name ?? 'No stage'}</span>
          </Tag>
        </div>
      ) : null}
      <div className="flex min-h-6 items-center gap-2 text-xs text-ink3">
        <span className="truncate">{t.type}</span>
        {t.checklist.length ? (
          <span className="num inline-flex flex-none items-center gap-1" title="Checklist">
            <CheckSquare size={12} aria-hidden="true" />
            {ticked}/{t.checklist.length}
            <span className="sr-only"> checklist items done</span>
          </span>
        ) : null}
        <span className="flex-1" />
        {info.unassigned ? <span className="flex-none font-medium text-action-ink">Unassigned</span> : null}
        <CardPeople row={row} />
        {end}
      </div>
      <CardTimer task={t} />
    </>
  );
}

/**
 * Who is on a card, as initials: whoever has it now, then the people helping. Pointing at them
 * names everyone, and who else holds a stage of the task. A helper who also has it now is drawn once.
 */
export function CardPeople({ row }: { row: TaskRow }) {
  const v = useView();
  const { task: t, info } = row;
  const now = info.responsible;
  const helpers = uniq(t.helperIds)
    .filter((id) => id !== now?.id)
    .map((id) => v.person(id))
    .filter((p) => p != null);
  if (!now && !info.unassigned && helpers.length === 0) return null;
  const others = uniq(t.steps.map((s) => s.userId).filter((id): id is ID => id != null && id !== now?.id && !t.helperIds.includes(id)))
    .map((id) => v.person(id))
    .filter((p) => p != null);
  const names = (list: Array<{ name: string }>) => list.map((p) => p.name).join(', ');
  const said = [now ? `${now.name} has it now` : info.unassigned ? 'Nobody to do it yet' : '', helpers.length ? `Helping: ${names(helpers)}` : '', others.length ? `Also on it: ${names(others)}` : ''].filter(Boolean);
  const shown = helpers.slice(0, 3);
  const more = helpers.length - shown.length;
  return (
    <Tooltip
      label={
        <span className="flex flex-col gap-0.5">
          {said.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </span>
      }
    >
      <span tabIndex={0} role="group" aria-label={said.join('. ')} data-people="" className="inline-flex flex-none items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-focus">
        {now || info.unassigned ? <Avatar size={22} name={now?.name ?? null} tone={now?.tone} title="" /> : null}
        {shown.map((p, i) => (
          <Avatar key={p.id} size={22} name={p.name} tone={p.tone} title="" className={cn('shadow-[0_0_0_1.5px_#fff]', (i > 0 || now || info.unassigned) && '-ml-1')} />
        ))}
        {more > 0 ? <span className="num -ml-1 inline-grid h-[22px] min-w-[22px] flex-none place-items-center rounded-full bg-line2 px-1 text-[9px] font-semibold text-ink2 shadow-[0_0_0_1.5px_#fff]">+{more}</span> : null}
      </span>
    </Tooltip>
  );
}

// ---------------------------------------------------------------- moving a task

type Ask = { seq: number; kind: 'back' | 'client'; task: Task; to: Stage; resolve: (moved: boolean) => void };

export interface TaskMover {
  /** Move a task to a stage of its board. Asks first where the move means something more. Resolves true once it has moved. */
  move: (task: Task, to: Stage) => Promise<boolean>;
  /** Open the "send back" question for an earlier stage. */
  sendBack: (task: Task, to: Stage) => Promise<boolean>;
  /** Render once, anywhere in the page. */
  element: ReactNode;
}

/**
 * One way to move a task, whoever asks (a drop on a column, a card's menu, the drawer):
 *   back from a review or the client   asks whether changes are wanted, with a note that is required if so
 *   on to a client stage               offers to send it for approval
 * A refusal comes back from the action as a toast, and nothing on screen moves.
 */
export function useTaskMover(): TaskMover {
  const v = useView();
  const run = useAct();
  const [ask, setAsk] = useState<Ask | null>(null);
  const seq = useRef(0);
  const view = useRef(v);
  view.current = v;

  const question = useCallback((kind: Ask['kind'], task: Task, to: Stage) => new Promise<boolean>((resolve) => setAsk({ seq: ++seq.current, kind, task, to, resolve })), []);

  const move = useCallback(
    async (task: Task, to: Stage): Promise<boolean> => {
      if (to.id === task.stageId) return false;
      const x = view.current;
      const stages = x.stagesOf(task.boardId);
      const fromAt = stages.findIndex((s) => s.id === task.stageId);
      const toAt = stages.findIndex((s) => s.id === to.id);
      const from = stages[fromAt];
      if (from && toAt >= 0 && toAt < fromAt && (from.kind === 'review' || from.kind === 'client')) return question('back', task, to);
      if (to.kind === 'client' && task.clientId && !task.cancelledAt && canRunApproval(x.access, task)) return question('client', task, to);
      return (await run(() => moveTask(task.id, to.id), `Moved to ${to.name}`)) !== undefined;
    },
    [question, run],
  );
  const sendBack = useCallback((task: Task, to: Stage) => question('back', task, to), [question]);

  const settle = (moved: boolean) => {
    ask?.resolve(moved);
    setAsk(null);
  };
  const last = useRef<Ask | null>(null);
  if (ask) last.current = ask;
  const shown = last.current;

  const element = shown ? (
    shown.kind === 'back' ? (
      <BackDialog key={shown.seq} open={ask != null} task={shown.task} to={shown.to} onDone={settle} />
    ) : (
      <ClientDialog key={shown.seq} open={ask != null} task={shown.task} to={shown.to} onDone={settle} />
    )
  ) : null;
  return { move, sendBack, element };
}

function BackDialog({ open, task, to, onDone }: { open: boolean; task: Task; to: Stage; onDone: (moved: boolean) => void }) {
  const v = useView();
  const run = useAct();
  const stages = v.stagesOf(task.boardId);
  const at = stages.findIndex((s) => s.id === task.stageId);
  const earlier = at < 0 ? [to] : stages.slice(0, at);
  const [toId, setToId] = useState(to.id);
  const [changes, setChanges] = useState(true);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const target = earlier.find((s) => s.id === toId) ?? to;
  const from = stages[at];
  const missing = changes && !note.trim();

  const submit = async () => {
    setTried(true);
    if (missing) return;
    const done = await run(() => moveTask(task.id, target.id, changes ? { changes: true, note } : { note }), changes ? `Sent back to ${target.name} with changes` : `Moved back to ${target.name}`);
    if (done !== undefined) onDone(true);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onDone(false)}
      size="sm"
      title="Send this back?"
      description={`${task.title} is in ${from?.name ?? 'its stage'}. Sending it back hands it to whoever does ${target.name}.`}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onDone(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" loading={run.pending}>
            Send back
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {earlier.length > 1 ? (
          <Field label="Back to">
            <Select value={target.id} onChange={setToId} options={earlier.map((s) => ({ value: s.id, label: s.name }))} />
          </Field>
        ) : null}
        <Switch checked={changes} onChange={setChanges} label="Changes are needed" />
        <Field label={changes ? 'What needs to change' : 'Note'} required={changes} hint={changes ? 'Its owner is told, and the card is marked “changes asked for”.' : 'Optional. It is kept in the task’s history.'} error={tried && missing ? 'Say what needs to change.' : undefined}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} autoFocus />
        </Field>
      </div>
    </Dialog>
  );
}

function ClientDialog({ open, task, to, onDone }: { open: boolean; task: Task; to: Stage; onDone: (moved: boolean) => void }) {
  const v = useView();
  const run = useAct();
  const client = v.clientLabel(task.clientId)?.name ?? 'The client';
  const send = async () => {
    const done = await run(() => sendForApproval(task.id), `Sent to ${client} for approval`);
    if (done !== undefined) onDone(true);
  };
  const justMove = async () => {
    const done = await run(() => moveTask(task.id, to.id), `Moved to ${to.name}`);
    if (done !== undefined) onDone(true);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onDone(false)}
      size="sm"
      title="Send it to the client for approval?"
      description={`${client} gets a link to approve “${task.title}” or ask for changes. Moving it without sending leaves it in ${to.name} with nothing sent.`}
      onSubmit={send}
      footer={
        <>
          <Button variant="ghost" onClick={() => onDone(false)}>
            Cancel
          </Button>
          <Button variant="outline" onClick={justMove} disabled={run.pending}>
            Move without sending
          </Button>
          <Button variant="primary" type="submit" loading={run.pending}>
            Send for approval
          </Button>
        </>
      }
    >
      {null}
    </Dialog>
  );
}

// ---------------------------------------------------------------- the filter row

type FilterKey = 'q' | 'stage' | 'client' | 'owner' | 'type' | 'origin';

/**
 * The filters every task list shares. They live in the URL, so a filtered list can be linked
 * and saved. The month comes first: it is what every other filter is read within. `only`
 * names the ones a page wants (the stage is offered only where it is asked for by name, or
 * where nothing is left out).
 */
export function TaskFilters({ query, showBoard, end, only, className }: { query: TaskQuery; showBoard?: boolean; end?: ReactNode; only?: ReadonlyArray<FilterKey>; className?: string }) {
  const v = useView();
  const q = useQuery();
  const has = (k: FilterKey) => !only || only.includes(k);
  const scope = useMemo(() => (showBoard || !query.boardId ? v.tasks : v.tasks.filter((t) => t.boardId === query.boardId)), [v, showBoard, query.boardId]);

  const clients = useMemo<ComboOption[]>(() => {
    const ids = uniq(scope.map((t) => t.clientId).filter((id): id is string => !!id));
    const named = sortBy(
      ids.map((id) => v.clientLabel(id)).filter((c): c is NonNullable<typeof c> => !!c),
      (c) => c.name,
    ).map((c): ComboOption => ({ value: c.id, label: c.name }));
    return scope.some((t) => !t.clientId) ? [...named, { value: 'none', label: 'No client' }] : named;
  }, [scope, v]);

  const people = useMemo<ComboOption[]>(() => {
    const ids = new Set<string>();
    for (const t of scope) {
      for (const s of t.steps) if (s.userId) ids.add(s.userId);
      for (const h of t.helperIds) ids.add(h);
    }
    ids.delete(v.me);
    const others = sortBy(
      [...ids].map((id) => v.person(id)).filter((p): p is NonNullable<typeof p> => !!p),
      (p) => p.name,
    ).map((p): ComboOption => ({ value: p.id, label: p.name, sub: p.title, tone: p.tone, avatar: true }));
    return [{ value: 'me', label: 'Me' }, { value: 'none', label: 'Nobody yet', sub: 'Someone’s turn, and nobody to do it' }, ...others];
  }, [scope, v]);

  // The kinds of stage, each with how many rows it would leave and, on one board, which of its stages it takes in.
  const stages = useMemo<ComboOption[]>(
    () =>
      has('stage')
        ? stageChoices(v, query).map((c) => ({
            value: c.kind,
            label: c.name,
            sub: c.stages.length && !(c.stages.length === 1 && c.stages[0] === c.name) ? c.stages.join(', ') : undefined,
            right: <span className="num text-xs font-semibold text-ink3">{c.count}</span>,
          }))
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [v, query, only],
  );
  const boards = useMemo<ComboOption[]>(() => visibleBoards(v).map((b) => ({ value: b.id, label: b.name, dot: b.color })), [v]);
  const types = useMemo<ComboOption[]>(() => sortBy(uniq(scope.map((t) => t.type)), (x) => x.toLowerCase()).map((x) => ({ value: x, label: x })), [scope]);
  const owner = q.get('owner');
  const chosenType = types.find((o) => o.value.toLowerCase() === query.type.toLowerCase())?.value ?? null;
  const active = q.activeCount(['view']);

  return (
    <Toolbar className={className}>
      <MonthPicker value={query.month} onChange={(m) => q.set({ month: m === v.month ? null : m })} />
      {has('q') ? <SearchInput value={q.get('q')} onChange={(text) => q.set({ q: text })} placeholder="Search tasks" className="w-[196px]" /> : null}
      {has('q') ? <span aria-hidden="true" className="mx-0.5 h-5 w-px flex-none bg-line" /> : null}
      {has('stage') ? <Combobox variant="chip" label="Stage" options={stages} value={query.stage || null} onChange={(x) => q.set({ stage: x })} clearable searchable={false} width={260} /> : null}
      {has('client') ? <Combobox variant="chip" label="Client" options={clients} value={query.client || null} onChange={(x) => q.set({ client: x })} clearable searchable /> : null}
      {has('owner') ? <Combobox variant="chip" label="Person" options={people} value={owner === v.me ? 'me' : owner || null} onChange={(x) => q.set({ owner: x })} clearable searchable /> : null}
      {showBoard ? <Combobox variant="chip" label="Board" options={boards} value={query.boardId} onChange={(x) => q.set({ board: x })} clearable /> : null}
      {has('type') ? <Combobox variant="chip" label="Type" options={types} value={chosenType} onChange={(x) => q.set({ type: x })} clearable /> : null}
      {has('origin') ? <Combobox variant="chip" label="Source" options={ORIGINS.map((o) => ({ value: o, label: ORIGIN_LABEL[o] }))} value={query.origin || null} onChange={(x) => q.set({ origin: x })} clearable /> : null}
      {active > 0 ? (
        <LinkButton tone="muted" onClick={() => q.clear(['view'])}>
          Clear filters
        </LinkButton>
      ) : null}
      <Spacer />
      {/* One group, so the saved view and the export wrap to the next line together and stay at the far end. */}
      {end ? <div className="ml-auto flex flex-none items-center gap-2">{end}</div> : null}
    </Toolbar>
  );
}

/**
 * The states a task list is most often read by, one click each: on, and off again. They are
 * the `state` in the address, so a list read this way can be linked and saved as a view. The
 * number on each is what it would show with the other filters as they are.
 */
export function QuickFilters({ query }: { query: TaskQuery }) {
  const v = useView();
  const q = useQuery();
  const counts = useMemo(() => {
    const wide = monthRows(v, { ...query, state: '' });
    const rows = [...wide.own, ...wide.carried];
    return new Map(QUICK_STATES.map((x) => [x.state, rows.filter((r) => stateMatches(x.state, r, v.today)).length] as const));
  }, [v, query]);
  const more = (MORE_STATES as readonly string[]).includes(query.state) ? query.state : null;
  return (
    <div role="group" aria-label="Quick filters" className="flex min-w-0 flex-wrap items-center gap-1">
      {QUICK_STATES.map(({ state, hint, bad }) => {
        const on = query.state === state;
        const n = counts.get(state) ?? 0;
        return (
          <button
            key={state}
            type="button"
            aria-pressed={on}
            title={hint}
            onClick={() => q.set({ state: on ? null : state })}
            className={cn('ui-press inline-flex h-[30px] flex-none items-center gap-1.5 rounded-ctl pr-1.5 pl-2.5 text-sm whitespace-nowrap transition-colors', on ? 'bg-ink font-semibold text-white' : 'font-medium text-ink2 hover:bg-bg hover:text-ink')}
          >
            {STATE_LABEL[state]}
            <span className={cn('num min-w-[22px] rounded-full px-1.5 py-0.5 text-center text-2xs leading-none font-semibold', on ? 'bg-white/20 text-white' : bad && n > 0 ? 'bg-action-tint text-action-ink' : 'bg-line2 text-ink2')}>{n}</span>
          </button>
        );
      })}
      <span aria-hidden="true" className="mx-1 h-5 w-px flex-none bg-line" />
      <Combobox variant="chip" label="More" options={MORE_STATES.map((s) => ({ value: s, label: STATE_LABEL[s] }))} value={more} onChange={(x) => q.set({ state: x })} clearable className={more ? undefined : 'h-[30px] border-transparent'} />
    </div>
  );
}

/**
 * Everything a board page is narrowed by, as one panel. Its first line is the month and the
 * filters. Its second is the ways of reading the list: the states one click away and, at the
 * far end, whatever the page adds (`end`: saving this reading as a view, exporting it). Under
 * them is what the page has to say about the month (`foot`: the board's line of figures, and
 * the way to unowned work).
 */
export function FilterPanel({ query, end, foot }: { query: TaskQuery; end?: ReactNode; foot?: ReactNode }) {
  return (
    <section aria-label="Filters" className="flex flex-none flex-col rounded-card border border-line bg-white shadow-card">
      <TaskFilters query={query} className="px-3 py-2.5" />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line2 px-2.5 py-2">
        <QuickFilters query={query} />
        {end ? <div className="ml-auto flex flex-none items-center gap-2">{end}</div> : null}
      </div>
      {foot ? <div className="flex flex-col gap-2.5 rounded-b-card border-t border-line2 bg-bg/60 px-3.5 py-2">{foot}</div> : null}
    </section>
  );
}

/**
 * The boards across the top of every board page: all of them together first, then each one.
 * A tab is a link that keeps the filters, so the same month and the same client can be read
 * board by board. Its number is what is still not done there; a second one says how much of
 * that is overdue.
 */
export function BoardTabs({ query, current, end }: { query: TaskQuery; current: ID | null; end?: ReactNode }) {
  const v = useView();
  const q = useQuery();
  const tabs = useMemo(() => {
    const wide = { ...query, boardId: null, state: '' as const };
    return boardTabs(v, query, notCreated(v, wide, agencyMonth(v, query.month)));
  }, [v, query]);
  // The filters travel with the tab; the board itself is the tab.
  const search = useMemo(() => {
    const keep = new URLSearchParams();
    for (const k of [...FILTER_KEYS, 'view']) if (k !== 'board' && q.get(k)) keep.set(k, q.get(k));
    return keep.toString() ? `?${keep.toString()}` : '';
  }, [q]);
  return (
    // One line under the whole row; the board being looked at is the one that breaks it with its own.
    <div className="flex flex-none items-end gap-3 border-b border-line">
      <nav aria-label="Boards" className="-mb-px flex min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto">
        {tabs.map(({ board, open, late, words }) => {
          const on = (board?.id ?? null) === current;
          return (
            <Link
              key={board?.id ?? 'all'}
              to={board ? `/projects/board/${board.slug}${search}` : `/projects${search}`}
              aria-current={on ? 'page' : undefined}
              title={words}
              data-board={board?.id ?? 'all'}
              className={cn('group inline-flex h-10 flex-none items-center gap-2 border-b-2 px-3 text-base whitespace-nowrap transition-colors', on ? 'border-ink font-semibold text-ink' : 'border-transparent font-medium text-ink2 hover:border-line hover:text-ink')}
            >
              {board ? <Dot color={board.color} /> : <LayoutGrid size={14} aria-hidden="true" />}
              <span>{board ? board.name : 'All boards'}</span>
              {open > 0 ? (
                <span className={cn('num min-w-[22px] rounded-full px-1.5 py-0.5 text-center text-2xs leading-none font-semibold transition-colors', on ? 'bg-ink text-white' : 'bg-line2 text-ink2 group-hover:bg-line')}>
                  {open}
                  <span className="sr-only"> still not done</span>
                </span>
              ) : null}
              {late > 0 ? <span className="num text-xs font-semibold text-action-ink">{late} late</span> : null}
            </Link>
          );
        })}
      </nav>
      {end ? <div className="flex flex-none items-center gap-2 pb-1.5">{end}</div> : null}
    </div>
  );
}

/** True when anything but the month narrows the list. */
export function isNarrowed(params: URLSearchParams): boolean {
  return FILTER_KEYS.some((k) => k !== 'month' && (params.get(k) ?? '') !== '');
}

// ---------------------------------------------------------------- the month's book

function Figure({ label, value, state, current, onPick, bad, hint }: { label: string; value: number; state: TaskState | ''; current: TaskState | ''; onPick: (s: TaskState | '') => void; bad?: boolean; hint?: string }) {
  const on = current === state && state !== '';
  return (
    <button
      type="button"
      title={hint}
      aria-pressed={on}
      onClick={() => onPick(on ? '' : state)}
      className={cn('ui-press flex min-w-[92px] flex-col items-start rounded-ctl border px-3 py-1.5 text-left transition-colors', on ? 'border-ink bg-bg' : 'border-line bg-white hover:bg-bg')}
    >
      <span className="text-xs whitespace-nowrap text-ink3">{label}</span>
      <span className={cn('num text-lg leading-tight font-semibold', bad && value > 0 && 'text-action-ink')}>{value}</span>
    </button>
  );
}

/**
 * What the month owes and what became of it, counted from the rows below it:
 *   planned = delivered + open + dropped + not created yet
 * and, beside it and never inside it, what was carried in from earlier months. The sentence
 * under the figures is there only when it says more than they do.
 */
export function MonthSummary({ data, pending, plansLink }: { data: MonthRows; pending: NotCreatedLine[]; plansLink?: boolean }) {
  const q = useQuery();
  const { book, carry, month, phase } = data;
  const waitingToCreate = pending.reduce((n, p) => n + p.count, 0);
  const planned = book.planned + waitingToCreate;
  const pick = (s: TaskState | '') => q.set({ state: s || null });
  const name = fmtMonth(month);
  const next = fmtMonth(addMonths(month, 1));

  // The figures say the month; the words are for what a figure cannot: how a past month ended,
  // what was delivered after it, what is promised but not a task yet, and what became of carried work.
  const ownAdds = phase === 'past' || book.doneLate > 0 || waitingToCreate > 0;
  const own = ownAdds
    ? `${name} ${phase === 'past' ? 'ended with' : 'has'} ${planned} planned${phase === 'current' ? ' so far' : ''}: ` +
      [
        `${book.delivered} delivered${book.doneLate ? ` (${book.doneLate} of them after the month ended)` : ''}`,
        `${book.open} ${phase === 'past' ? 'still open today' : 'open'}`,
        `${book.dropped} dropped`,
        waitingToCreate ? `${waitingToCreate} not created as tasks yet` : '',
      ]
        .filter(Boolean)
        .join(', ') +
      '.'
    : '';
  const carriedWords =
    carry.total === 0
      ? ''
      : phase === 'future'
        ? `${carry.total} open ${carry.total === 1 ? 'task' : 'tasks'} from earlier months will carry in unless finished first.`
        : `Carried in from earlier months: ${carry.total}. ${carry.cleared} cleared in ${monthName(month)}, ${carry.dropped} dropped, ${carry.stillOpen} still open${phase === 'past' ? ' when it ended' : ''}.`;
  const carriedOut = phase === 'past' ? `${data.carriedOut} of ${monthName(month)}’s own ${data.carriedOut === 1 ? 'was' : 'were'} still open when ${next} began.` : '';
  const words = [own, carriedWords, carriedOut].filter(Boolean).join(' ');

  return (
    <section aria-label="Month summary" className="flex flex-col gap-2.5 rounded-card border border-line bg-white px-[18px] py-3.5 shadow-card">
      <div className="flex flex-wrap items-stretch gap-2">
        <Figure label="Planned" value={planned} state="" current={data.query.state} onPick={pick} hint="Everything promised for the month" />
        <Figure label="Delivered" value={book.delivered} state="done" current={data.query.state} onPick={pick} />
        <Figure label="Open" value={book.open} state="open" current={data.query.state} onPick={pick} />
        <Figure label="Late" value={data.lateNow} state="late" current={data.query.state} onPick={pick} bad hint="Open and past its due date" />
        <Figure label="With the client" value={data.waiting} state="waiting" current={data.query.state} onPick={pick} />
        <Figure label="Unassigned" value={data.unassigned} state="unassigned" current={data.query.state} onPick={pick} bad />
        <Figure label="Dropped" value={book.dropped} state="dropped" current={data.query.state} onPick={pick} />
        <span aria-hidden="true" className="mx-1 w-px self-stretch bg-line" />
        <Figure label="Carried in" value={carry.total} state="carried" current={data.query.state} onPick={pick} hint="Earlier months’ work that was still open when this month began" />
      </div>
      {words ? <p className="text-sm text-ink2">{words}</p> : null}
      {pending.length ? (
        <p className="text-sm text-ink2">
          <b className="font-semibold text-ink">Not created yet:</b>{' '}
          {pending
            .slice(0, 6)
            .map((p) => `${p.client} · ${p.line} × ${p.count}`)
            .join('; ')}
          {pending.length > 6 ? `; and ${pending.length - 6} more lines` : ''}.{' '}
          {plansLink ? (
            <Link to={`/clients/plans?month=${month}`} className={linkClass({ tone: 'ink' })}>
              Open the plans
            </Link>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}

/** Words for what a carried task did during the month on show, and where it is now. */
export function fateWords(v: View, row: TaskRow, month: MonthKey): string {
  const c = row.carry;
  if (!c) return '';
  const now = row.task.cancelledAt ? 'dropped since' : row.task.completedAt ? 'finished since' : `now in ${v.stage(row.task.stageId)?.name ?? 'its stage'}`;
  if (c.fate === 'cleared') return `Cleared in ${monthName(month)}`;
  if (c.fate === 'dropped') return `Dropped in ${monthName(month)}`;
  if (row.task.completedAt || row.task.cancelledAt) return `Still open when ${monthName(month)} ended · ${now}`;
  return c.daysLate > 0 ? `Still open · ${c.daysLate} ${c.daysLate === 1 ? 'day' : 'days'} late` : 'Still open';
}
