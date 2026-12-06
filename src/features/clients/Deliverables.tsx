/**
 * A client's month: what was promised, what has been delivered, what came in from earlier
 * months and what became of it.
 *
 * Every number on this tab is read from `clientMonth`, and every number can be opened into
 * the tasks behind it: the six figures of the book add up to what was planned, each line
 * opens to its own tasks, and the carried-in list is exactly `carriedIn`.
 */
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Plus, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAct, useView, type View } from '@/data';
import { createMonth } from '@/data/actions';
import { clientMonth, previewMonth, taskInfo, type ClientMonth, type LineMonth } from '@/data/select';
import { canEditPlan } from '@/domain/access';
import { outcomeOf, type Carried } from '@/domain/months';
import { rhythmLabel } from '@/domain/plans';
import type { Client, MonthKey, Task } from '@/domain/types';
import { addDays, addMonths, dateOfTs, diffDays, fmtDate, fmtDayMonth, fmtMonth, monthEnd, monthKey, monthName, monthStart, plural } from '@/lib/dates';
import { fmtMoney, fmtPct } from '@/lib/money';
import { cn, sortBy, uniq } from '@/lib/util';
import NewTaskDialog from '@/features/projects/NewTaskDialog';
import { useOpenTask } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { Banner, BoardChip, Button, Card, CardHeader, DueChip, EmptyState, GroupHeader, Icon, LinkButton, ListRow, MonthPicker, Pagination, Pill, Progress, Segmented, StatStrip, Table, TBody, Td, Th, THead, Toolbar, Spacer, usePaged, Who, buttonClass, linkClass } from '@/ui';
import { coverOf, type Cover } from './month';
import { BookBar, BookLegend, lineIcon, PacePill } from './parts';

// ---------------------------------------------------------------- words

/** The month in one sentence: where it stands, or how it ended. */
export function monthSentence(m: ClientMonth): string {
  const { pace, book } = m;
  if (pace.status === 'none') return 'The plan promised nothing for this month.';
  if (m.phase === 'future') return `${plural(pace.planned, 'deliverable')} planned. Nothing is due yet.`;
  if (m.phase === 'past') {
    if (pace.status === 'complete') return `All ${pace.planned} were delivered inside the month.`;
    const stillOpen = book.open - book.notCreated;
    const parts: string[] = [];
    if (book.doneLate) parts.push(`${book.doneLate} came in after it ended`);
    if (stillOpen) parts.push(`${stillOpen} ${stillOpen === 1 ? 'is' : 'are'} still open today`);
    if (book.notCreated) parts.push(`${book.notCreated} ${book.notCreated === 1 ? 'was' : 'were'} never created`);
    return `${pace.short} of ${pace.planned} ${pace.short === 1 ? 'was' : 'were'} not delivered inside the month: ${parts.join(', ')}.`;
  }
  return `${fmtPct(pace.elapsed)} of the month has gone and ${fmtPct(pace.ratio)} is delivered. An even pace would have ${Math.round(pace.expected)} done by today.`;
}

function OutcomePill({ task }: { task: Task }) {
  const v = useView();
  const o = outcomeOf(task, v.kindOf, v.tz);
  if (o === 'dropped') return <Pill tone="neutral">Dropped {task.cancelledAt ? fmtDayMonth(dateOfTs(task.cancelledAt, v.tz)) : ''}</Pill>;
  if (o === 'done') return <Pill tone="ok">Delivered {task.completedAt ? fmtDayMonth(dateOfTs(task.completedAt, v.tz)) : ''}</Pill>;
  if (o === 'done_late') return <Pill tone="warn">Delivered late · {task.completedAt ? fmtDayMonth(dateOfTs(task.completedAt, v.tz)) : ''}</Pill>;
  if (o === 'in_progress') return <Pill tone="info">{v.stage(task.stageId)?.name ?? 'In progress'}</Pill>;
  return <Pill tone="neutral">Not started</Pill>;
}

// ---------------------------------------------------------------- the month at a glance

/** The lavender card: the count, the pace, and the bar with the tick of where today should be. */
export function MonthGlance({ m, cover, action }: { m: ClientMonth; cover: Cover; action?: ReactNode }) {
  const { pace, book } = m;
  const name = monthName(m.month);
  const title = m.phase === 'past' ? `How ${name} ended` : m.phase === 'future' ? `${name} as planned` : `${name} at a glance`;
  return (
    <Card className="border-0 bg-lav1">
      <CardHeader title={title} action={action} className="mb-2" />
      {pace.status === 'none' ? (
        <p className="text-base text-ink2">{cover.kind === 'none' ? `${cover.title}.` : monthSentence(m)}</p>
      ) : (
        <>
          <div className="flex items-baseline gap-1.5">
            <span className="num text-3xl font-semibold tracking-[-0.02em]" data-testid="glance-done">
              {pace.done}
            </span>
            <span className="text-ink2">
              of <span data-testid="glance-owed">{pace.planned}</span> delivered
            </span>
            <span className="flex-1" />
            <PacePill pace={pace} />
          </div>
          <div className="mt-3.5 mb-3 flex">
            <Progress value={pace.done} max={pace.planned} track="#fff" marker={m.phase === 'current' ? pace.elapsed : null} label={`${name}: delivered against the plan`} />
          </div>
          <p className="text-sm leading-[1.45] text-ink2">{monthSentence(m)}</p>
          {book.dropped ? (
            <p className="mt-1.5 text-sm leading-[1.45] text-ink3">
              {plural(book.dropped, 'task')} dropped and no longer owed, so the month is measured against {pace.planned}, not {book.planned}.
            </p>
          ) : null}
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- task rows

/**
 * A task as a row. In a list of mixed work a finished task is drawn faded and names nobody,
 * since it is nobody's turn. `finished` is for a list of finished work alone: full ink, and
 * the person who did it.
 */
function TaskLine({ task, sub, right, finished }: { task: Task; sub?: ReactNode; right?: ReactNode; finished?: boolean }) {
  const v = useView();
  const openTask = useOpenTask();
  const info = taskInfo(v, task);
  const who = finished ? madeBy(v, task) : info.responsible;
  return (
    <ListRow onClick={() => openTask(task.id)} done={!finished && !!task.completedAt} className="gap-3">
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-base font-semibold', task.cancelledAt && 'text-ink3 line-through')}>{task.title}</span>
        <span className="block truncate text-xs text-ink3">{sub ?? [info.board?.name, task.type].filter(Boolean).join(' · ')}</span>
      </span>
      {right}
      {who ? <Who name={who.name} tone={who.tone} size="sm" className="w-[132px] flex-none" /> : !task.completedAt && !task.cancelledAt && info.unassigned ? <span className="w-[132px] flex-none text-sm text-ink3">Nobody has it</span> : <span className="w-[132px] flex-none" />}
    </ListRow>
  );
}

/** Who did the work of a task: whoever had its main stage, or failing that the first person on it. */
function madeBy(v: View, task: Task) {
  const main = new Set(v.stagesOf(task.boardId).filter((s) => s.main).map((s) => s.id));
  const step = task.steps.find((s) => s.userId && main.has(s.stageId)) ?? task.steps.find((s) => s.userId);
  return v.person(step?.userId ?? null);
}

function CarriedRow({ c, m }: { c: Carried; m: ClientMonth }) {
  const v = useView();
  const t = c.task;
  const late = c.daysLate > 0 ? `${plural(c.daysLate, 'day')} late` : '';
  let pill: ReactNode;
  let words: string;
  if (c.fate === 'cleared') {
    pill = <Pill tone="ok">Cleared {t.completedAt ? fmtDayMonth(dateOfTs(t.completedAt, v.tz)) : ''}</Pill>;
    words = late ? `finished ${late}` : 'finished';
  } else if (c.fate === 'dropped') {
    pill = <Pill tone="neutral">Dropped {t.cancelledAt ? fmtDayMonth(dateOfTs(t.cancelledAt, v.tz)) : ''}</Pill>;
    words = t.cancelReason ? `“${t.cancelReason}”` : 'no reason given';
  } else {
    pill = <Pill tone="bad">{m.phase === 'past' ? 'Still open at month end' : 'Still open'}</Pill>;
    const stage = v.stage(t.stageId)?.name;
    words = [late || 'not late yet', m.phase === 'past' ? null : stage ? `in ${stage}` : null].filter(Boolean).join(' · ');
  }
  return <TaskLine task={t} sub={`From ${fmtMonth(c.fromMonth)} · ${words}`} right={pill} />;
}

/** Late work and the coming seven days, for one client. */
export function NextUp({ client }: { client: Client }) {
  const v = useView();
  const openTask = useOpenTask();
  const until = addDays(v.today, 7);
  const due = sortBy(
    v.tasks.filter((t) => t.clientId === client.id && !t.completedAt && !t.cancelledAt && t.dueOn <= until),
    (t) => t.dueOn,
    (t) => t.title,
  );
  const rows = due.slice(0, 6);
  return (
    <Card pad={false} aria-label="Next up">
      <CardHeader
        className="px-[18px] pt-[18px]"
        title={`Next up for ${client.name}`}
        sub={due.length ? `Late, and the coming seven days · ${plural(due.length, 'task')}` : 'Late, and the coming seven days'}
        action={
          <Link to={`/clients/${client.id}?tab=tasks`} className={linkClass({})}>
            Tasks
          </Link>
        }
      />
      {rows.length === 0 ? (
        <div className="px-[18px] pb-4 text-sm text-ink3">Nothing is due in the next seven days.</div>
      ) : (
        <div role="list">
          {rows.map((t) => {
            const info = taskInfo(v, t);
            return (
              <div role="listitem" key={t.id}>
                <ListRow onClick={() => openTask(t.id)} className="gap-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-semibold">{t.title}</span>
                    <span className="block truncate text-xs text-ink3">{info.responsible?.name ?? (info.unassigned ? 'Nobody has it' : (info.stage?.name ?? ''))}</span>
                  </span>
                  <DueChip tone={info.due.tone}>{info.due.label}</DueChip>
                </ListRow>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

const FATE_RANK: Record<Carried['fate'], number> = { still_open: 0, cleared: 1, dropped: 2 };

// ---------------------------------------------------------------- everything done

type DoneFrom = 'all' | 'plan' | 'extra';

/**
 * Every piece of the month's work that is finished, in one list: what the plan promised and
 * what was asked for on top of it. The counts are the month's own (`book`, `extrasBook`);
 * the rows are the finished tasks this person may open.
 */
function DoneWork({ m }: { m: ClientMonth }) {
  const v = useView();
  const [from, setFrom] = useState<DoneFrom>('all');
  const done = useMemo(
    () =>
      sortBy(
        m.tasks.filter((t) => t.completedAt && !t.cancelledAt),
        { by: (t) => t.completedAt ?? '', desc: true },
      ),
    [m],
  );
  const rows = from === 'all' ? done : done.filter((t) => (t.origin === 'plan') === (from === 'plan'));
  const pg = usePaged(rows, 10);
  const plan = m.book.delivered;
  const extra = m.extrasBook.delivered;
  const name = monthName(m.month);
  return (
    <Card pad={false} aria-label={`Done for ${fmtMonth(m.month)}`}>
      <CardHeader
        className="px-[18px] pt-[18px]"
        title={`Everything done for ${name}`}
        sub={
          <span data-testid="done-sum">
            {plan + extra} done: {plan} from the plan · {plural(extra, 'extra')}
          </span>
        }
        action={
          <Segmented<DoneFrom>
            aria-label="Which finished work"
            size="sm"
            value={from}
            onChange={(x) => {
              setFrom(x);
              pg.setPage(1);
            }}
            options={[
              { value: 'all', label: 'All done', count: plan + extra },
              { value: 'plan', label: 'From the plan', count: plan },
              { value: 'extra', label: 'Extras', count: extra },
            ]}
          />
        }
      />
      {rows.length === 0 ? (
        <div className="px-[18px] pb-4 text-sm text-ink3">{from === 'extra' ? `No extra has been finished for ${name}.` : from === 'plan' ? `Nothing from the plan has been finished for ${name} yet.` : m.phase === 'future' ? `${name} has not begun.` : `Nothing has been finished for ${name} yet.`}</div>
      ) : (
        <>
          <div role="list" aria-label={`Finished work of ${fmtMonth(m.month)}`}>
            {pg.rows.map((t) => {
              const info = taskInfo(v, t);
              return (
                <div role="listitem" key={t.id} data-origin={t.origin === 'plan' ? 'plan' : 'extra'}>
                  <TaskLine
                    finished
                    task={t}
                    sub={[info.board?.name, t.type].filter(Boolean).join(' · ')}
                    right={
                      <>
                        {t.origin === 'plan' ? null : <Pill tone="pur">{t.origin === 'extra' ? 'Extra' : 'One-off'}</Pill>}
                        <OutcomePill task={t} />
                      </>
                    }
                  />
                </div>
              );
            })}
          </div>
          <Pagination {...pg.props} noun="tasks" />
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- the tab

export function Deliverables({ client, month }: { client: Client; month: MonthKey }) {
  const v = useView();
  const run = useAct();
  const q = useQuery();
  const [openLines, setOpenLines] = useState<Set<string>>(() => new Set());
  const [adding, setAdding] = useState(false);
  const money = v.can('clients.money');

  const m = useMemo(() => clientMonth(v, client.id, month), [v, client.id, month]);
  const cover = useMemo(() => (m ? coverOf(v, client.id, month, m) : null), [v, client.id, month, m]);
  const proposal = useMemo(() => (m && m.book.notCreated > 0 ? previewMonth(v, client.id, month) : null), [v, client.id, month, m]);
  const bounds = useMemo(() => {
    const starts = [monthKey(client.since), ...v.retainers.filter((r) => r.clientId === client.id).map((r) => monthKey(r.startOn)), ...v.ledger.filter((t) => t.clientId === client.id).map((t) => t.workMonth)];
    return { min: starts.reduce((a, b) => (b < a ? b : a), v.month), max: addMonths(v.month, 12) };
  }, [v, client.id, client.since]);

  if (!m || !cover) return null;
  const { book, pace, carry } = m;
  const name = monthName(month);
  const full = fmtMonth(month);
  const mayCreate = canEditPlan(v.access, client) || v.can('tasks.create');
  const mayPlan = canEditPlan(v.access, client);
  // A month to come can be put on the boards ahead of its first day, up to two months out.
  const ahead = m.phase === 'future' && book.notCreated > 0 && mayCreate && month <= addMonths(v.month, 2) && !client.archivedAt;
  const setMonth = (next: MonthKey) => q.set({ month: next === v.month ? null : next });
  const toggle = (key: string) =>
    setOpenLines((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const create = () => run(() => createMonth(client.id, month), (n) => (n ? `${plural(n, 'task')} created for ${full}` : `${full} already has every task its plan asks for`));

  const people = uniq(m.lines.flatMap((l) => (l.line?.ownerId ? [l.line.ownerId] : [])));
  const boards = uniq(m.lines.flatMap((l) => (l.line ? [l.line.boardId] : l.tasks.map((t) => t.boardId))));
  const carried = sortBy(
    m.carriedIn,
    (c) => FATE_RANK[c.fate],
    { by: (c) => c.daysLate, desc: true },
    (c) => c.task.title,
  );
  // A past month: the plan work that was not delivered inside it, and where each piece went.
  const unfinished = m.phase === 'past' ? sortBy(m.tasks.filter((t) => t.origin === 'plan' && outcomeOf(t, v.kindOf, v.tz) !== 'done'), (t) => (t.cancelledAt ? 2 : t.completedAt ? 1 : 0), (t) => t.dueOn) : [];
  const stillOpenOwn = book.open - book.notCreated;
  const extras = sortBy(m.extras, (t) => t.dueOn);
  const extrasOwed = m.extrasBook.planned - m.extrasBook.dropped;
  const created = proposal?.lines.filter((l) => l.tasks.length > 0) ?? [];

  return (
    <>
      <Toolbar>
        <MonthPicker value={month} onChange={setMonth} min={bounds.min} max={bounds.max} />
        <span className="text-sm text-ink3">{m.phase === 'past' ? 'A month that is over: read as it ended.' : m.phase === 'future' ? 'A month to come: read as the plan promises.' : `Day ${Number(v.today.slice(8, 10))} of ${Number(monthEnd(month).slice(8, 10))}.`}</span>
        <Spacer />
        {m.phase === 'current' && book.notCreated > 0 && mayCreate ? (
          <Button variant="dark" size="sm" icon={Sparkles} onClick={create} loading={run.pending}>
            Create this month’s tasks
          </Button>
        ) : null}
        {ahead ? (
          <Button variant="outline" size="sm" icon={Sparkles} onClick={create} loading={run.pending}>
            Create {name}’s tasks now
          </Button>
        ) : null}
      </Toolbar>

      {cover.kind !== 'full' ? (
        <Banner
          tone={cover.tone}
          title={cover.title}
          action={
            cover.reason === 'lapsed' || cover.reason === 'paused' || cover.reason === 'no_retainer' ? (
              <Link to={`/clients/${client.id}?tab=retainer`} className={buttonClass({ variant: 'outline', size: 'sm' })}>
                Open the retainer
              </Link>
            ) : undefined
          }
        >
          {cover.body}
          {cover.kind === 'none' && carry.stillOpen > 0 && m.phase !== 'future' ? ` ${plural(carry.stillOpen, 'task')} from earlier months ${carry.stillOpen === 1 ? 'is' : 'are'} still open with no retainer behind ${carry.stillOpen === 1 ? 'it' : 'them'}.` : ''}
        </Banner>
      ) : null}

      {cover.kind !== 'none' && !m.version ? (
        <Banner
          tone="warn"
          title={`No plan is set for ${full}`}
          action={
            mayPlan ? (
              <Link to={`/clients/${client.id}?tab=plan`} className={buttonClass({ variant: 'outline', size: 'sm' })}>
                Set the plan
              </Link>
            ) : undefined
          }
        >
          The retainer covers this month but no deliverables are listed for it, so no tasks are created.
        </Banner>
      ) : null}

      {book.notCreated > 0 ? (
        m.phase === 'past' ? (
          <Banner tone="neutral" title={`${plural(book.notCreated, 'deliverable')} planned for ${full} ${book.notCreated === 1 ? 'was' : 'were'} never created as tasks`}>
            They are counted as not started, and as not delivered.
          </Banner>
        ) : (
          <Banner tone={m.phase === 'current' ? 'warn' : 'info'} title={m.phase === 'current' ? `Not created: ${plural(book.notCreated, 'task')} of ${full} ${book.notCreated === 1 ? 'does' : 'do'} not exist yet` : `Not created: ${full}’s tasks do not exist yet`}>
            {m.phase === 'current'
              ? mayCreate
                ? 'The plan promises them but nobody can pick them up until they are on the boards. Creating them adds only what is missing, so it is safe to run twice.'
                : 'The plan promises them but they are not on the boards yet. The account manager can create them.'
              : v.tenant.settings.autoCreateMonth
                ? `They are created on ${fmtDate(monthStart(month))}, from the plan in force that day.${ahead ? ' To plan ahead on the boards and the calendar, create them now.' : ''}`
                : `Automatic creation is switched off, so someone creates them from here${ahead ? ', now or' : ''} once ${name} begins.`}
            {created.length ? (
              <ul className="mt-2 flex flex-col gap-1" aria-label="What would be created">
                {created.map((l) => {
                  const due = l.tasks.map((t) => t.dueOn).sort();
                  return (
                    <li key={l.line.key} className="flex items-center gap-2 text-sm">
                      <b className="num w-7 flex-none text-right font-semibold">{l.tasks.length}</b>
                      <span className="truncate">
                        {l.line.name} · {v.board(l.line.boardId)?.name ?? 'Board'} · due {due[0] === due[due.length - 1] ? fmtDayMonth(due[0]) : `${fmtDayMonth(due[0])} to ${fmtDayMonth(due[due.length - 1])}`} · {v.person(l.line.ownerId)?.name ?? 'no owner yet'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </Banner>
        )
      ) : null}

      <section aria-label="The month’s book" className="flex flex-col gap-2">
        <StatStrip
          items={[
            { label: 'Planned', value: <span data-testid="book-planned">{book.planned}</span>, sub: m.partial && v.tenant.settings.prorateMonth ? `for ${m.coverage?.days.length} of ${m.coverage?.total} working days` : plural(m.lines.filter((l) => l.line).length, 'plan line') },
            { label: 'Delivered', value: <span data-testid="book-done">{book.done}</span>, sub: 'inside the month', tone: book.done > 0 ? 'ok' : undefined },
            { label: 'Delivered late', value: <span data-testid="book-doneLate">{book.doneLate}</span>, sub: 'after the month ended', tone: book.doneLate > 0 ? 'warn' : undefined },
            { label: 'In progress', value: <span data-testid="book-inProgress">{book.inProgress}</span>, sub: m.phase === 'past' ? 'still, today' : 'started, not finished' },
            { label: 'Not started', value: <span data-testid="book-notStarted">{book.notStarted}</span>, sub: book.notCreated ? `${book.notCreated} not created` : m.phase === 'past' ? 'still, today' : 'waiting in the queue' },
            { label: 'Dropped', value: <span data-testid="book-dropped">{book.dropped}</span>, sub: 'no longer owed' },
            { label: 'Extras done', value: <span data-testid="book-extras">{m.extrasBook.delivered}</span>, sub: extrasOwed ? `of ${extrasOwed} outside the plan` : 'none asked for', tone: m.extrasBook.delivered > 0 ? 'ok' : undefined },
          ]}
        />
        <p className="num px-1 text-xs text-ink3" data-testid="book-sum">
          {book.planned} planned = {book.done} delivered + {book.doneLate} delivered late + {book.inProgress} in progress + {book.notStarted} not started + {book.dropped} dropped
        </p>
        {m.hidden > 0 ? (
          <p className="px-1 text-xs text-ink3" data-testid="book-hidden">
            These are {client.name}’s numbers for the whole month. {plural(m.hidden, 'task')} in them {m.hidden === 1 ? 'is' : 'are'} on boards you are not on, so {m.hidden === 1 ? 'it is' : 'they are'} counted here and not listed below.
          </p>
        ) : null}
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-4">
        <Card pad={false}>
          {m.lines.length === 0 ? (
            <EmptyState
              compact
              title={cover.kind === 'none' ? `Nothing is owed for ${full}` : `No deliverables are planned for ${full}`}
              body={cover.kind === 'none' ? 'The plan’s lines are listed here for a month the retainer covers.' : 'Set the plan to say what this client gets each month.'}
              action={
                mayPlan && cover.kind !== 'none' ? (
                  <Link to={`/clients/${client.id}?tab=plan`} className={buttonClass({ variant: 'dark', size: 'sm' })}>
                    Set the plan
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <Table aria-label={`Deliverables for ${full}`}>
              <THead>
                <tr>
                  <Th>Deliverable</Th>
                  <Th width="15%">Board</Th>
                  <Th width={84} align="right">
                    Planned
                  </Th>
                  <Th width="24%">{m.phase === 'past' ? `How ${name} ended` : m.phase === 'future' ? `${name}` : `${name} so far`}</Th>
                  <Th width="16%">Owner</Th>
                  <Th width="14%">Due</Th>
                </tr>
              </THead>
              <TBody>
                {m.lines.map((l: LineMonth) => {
                  const key = l.line?.key ?? 'orphans';
                  const open = openLines.has(key);
                  const board = l.line ? v.board(l.line.boardId) : undefined;
                  const owner = l.line ? v.person(l.line.ownerId) : null;
                  const owed = l.book.planned - l.book.dropped;
                  const notes: string[] = [];
                  if (l.line && l.planned !== l.line.count) notes.push(`of ${l.line.count}${l.line.once ? '' : ' a month'}`);
                  if (l.line && l.book.planned > l.planned) notes.push(`plan asks for ${l.planned}`);
                  return (
                    <Fragment key={key}>
                      <tr className="border-b border-line2">
                        <Td>
                          <button type="button" onClick={() => toggle(key)} aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} the tasks of ${l.name}`} className="ui-press flex w-full min-w-0 items-center gap-2.5 text-left">
                            <Icon icon={open ? ChevronDown : ChevronRight} size={14} className="flex-none text-ink3" />
                            <span className="grid size-[30px] flex-none place-items-center rounded-[9px]" style={{ background: board?.tint ?? 'var(--color-line2)' }}>
                              <Icon icon={lineIcon(l.line?.icon)} size={15} />
                            </span>
                            <span className="min-w-0">
                              <span className="flex items-center gap-2">
                                <span className="truncate text-base font-semibold">{l.name}</span>
                                {l.line && (l.line.once || m.version?.repeats === false) ? <Pill tone="pur">One time</Pill> : null}
                              </span>
                              <span className="block truncate text-xs text-ink3">{l.line ? l.line.description || l.line.type : 'Tasks whose line was taken out of the plan'}</span>
                            </span>
                          </button>
                        </Td>
                        <Td>{board ? <BoardChip color={board.color}>{board.name}</BoardChip> : <span className="text-ink3">Several</span>}</Td>
                        <Td num align="right">
                          <b className="text-md font-semibold">{l.book.planned}</b>
                          {notes.length ? <span className="block text-xs text-ink3">{notes.join(' · ')}</span> : null}
                        </Td>
                        <Td>
                          <span className="flex items-center gap-2.5">
                            <BookBar book={l.book} label={l.name} />
                            <span className="num w-[52px] flex-none text-right">
                              <b className="font-semibold">{l.book.delivered}</b> <span className="text-ink3">/ {owed}</span>
                            </span>
                          </span>
                          {l.book.dropped || l.book.doneLate ? <span className="block text-xs text-ink3">{[l.book.doneLate ? `${l.book.doneLate} late` : '', l.book.dropped ? `${l.book.dropped} dropped` : ''].filter(Boolean).join(' · ')}</span> : null}
                        </Td>
                        <Td>{l.line ? owner ? <Who name={owner.name} tone={owner.tone} size="sm" /> : <Pill tone="warn">No owner</Pill> : null}</Td>
                        <Td className="text-ink2">{l.line ? rhythmLabel(l.line) : ''}</Td>
                      </tr>
                      {open ? (
                        <tr className="border-b border-line2 bg-[#fbfafb]">
                          <td colSpan={6} className="p-0">
                            <div role="list" aria-label={`Tasks of ${l.name}`}>
                              {sortBy(l.tasks, (t) => t.seq ?? 999, (t) => t.dueOn).map((t) => (
                                <div role="listitem" key={t.id}>
                                  <TaskLine task={t} sub={`Due ${fmtDayMonth(t.dueOn)}${t.cancelledAt && t.cancelReason ? ` · “${t.cancelReason}”` : ''}`} right={<OutcomePill task={t} />} />
                                </div>
                              ))}
                              {l.book.notCreated > 0 ? (
                                <div role="listitem" className="flex h-11 items-center px-[18px] text-sm text-ink3">
                                  {plural(l.book.notCreated, 'more task')} not created yet
                                </div>
                              ) : null}
                              {l.hidden > 0 ? (
                                <div role="listitem" className="flex h-11 items-center px-[18px] text-sm text-ink3">
                                  {plural(l.hidden, 'more task')} on a board you are not on: counted above, not listed here
                                </div>
                              ) : null}
                              {l.tasks.length === 0 && l.hidden === 0 && l.book.notCreated === 0 ? <div className="flex h-11 items-center px-[18px] text-sm text-ink3">No tasks.</div> : null}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
                <tr className="bg-[#fbfafb]">
                  <Td>
                    <b className="pl-6 font-semibold">Total</b>
                  </Td>
                  <Td className="text-ink3">{plural(boards.length, 'board')}</Td>
                  <Td num align="right">
                    <b className="text-md font-semibold">{book.planned}</b>
                  </Td>
                  <Td>
                    <span className="flex items-center gap-2.5">
                      <BookBar book={book} label={`All of ${full}`} />
                      <span className="num w-[52px] flex-none text-right">
                        <b className="font-semibold">{book.delivered}</b> <span className="text-ink3">/ {book.planned - book.dropped}</span>
                      </span>
                    </span>
                  </Td>
                  <Td className="text-ink3">{plural(people.length, 'owner')}</Td>
                  <Td>
                    <PacePill pace={pace} />
                  </Td>
                </tr>
              </TBody>
            </Table>
          )}
          {m.lines.length ? (
            <div className="flex h-11 items-center border-t border-line2 px-[18px]">
              <BookLegend />
            </div>
          ) : null}
        </Card>

        <div className="flex flex-col gap-4">
          <MonthGlance m={m} cover={cover} />
          {m.phase === 'current' ? <NextUp client={client} /> : null}
        </div>
      </div>

      {m.phase === 'future' && m.tasks.length === 0 ? null : <DoneWork m={m} />}

      {unfinished.length || (m.phase === 'past' && book.notCreated > 0) ? (
        <Card pad={false} aria-label={`What ${name} left unfinished`}>
          <CardHeader
            className="px-[18px] pt-[18px]"
            title={`What ${name} left unfinished, and where it went`}
            sub={
              <span data-testid="unfinished-sum">
                {book.doneLate} delivered late · {stillOpenOwn} still open today · {book.dropped} dropped{book.notCreated ? ` · ${book.notCreated} never created` : ''}
              </span>
            }
            action={
              stillOpenOwn > 0 ? (
                <LinkButton onClick={() => setMonth(v.month)} iconRight={ChevronRight}>
                  See them in {monthName(v.month)}
                </LinkButton>
              ) : undefined
            }
          />
          <div role="list" aria-label={`Unfinished work of ${full}`}>
            {unfinished.map((t) => {
              const o = outcomeOf(t, v.kindOf, v.tz);
              const doneOn = t.completedAt ? dateOfTs(t.completedAt, v.tz) : null;
              const sub =
                o === 'done_late' && doneOn
                  ? `Finished ${plural(diffDays(doneOn, monthEnd(month)), 'day')} after ${name} ended`
                  : o === 'dropped'
                    ? t.cancelReason
                      ? `Dropped: “${t.cancelReason}”`
                      : 'Dropped, no reason given'
                    : `Carried into ${fmtMonth(v.month)} · due ${fmtDate(t.dueOn)}`;
              return (
                <div role="listitem" key={t.id}>
                  <TaskLine task={t} sub={sub} right={o === 'done_late' || o === 'dropped' ? <OutcomePill task={t} /> : <Pill tone="bad">Still open · {v.stage(t.stageId)?.name ?? 'open'}</Pill>} />
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}

      {m.phase === 'future' ? (
        carry.total > 0 ? (
          <Banner tone="neutral" title={`${plural(carry.stillOpen, 'task')} of earlier months ${carry.stillOpen === 1 ? 'is' : 'are'} open today`}>
            Whatever is still open on {fmtDate(monthStart(month))} carries into {name} and is listed here from that day.
          </Banner>
        ) : null
      ) : (
        <Card pad={false} aria-label="Carried in from earlier months">
          <CardHeader
            className="px-[18px] pt-[18px]"
            title="Carried in from earlier months"
            sub={
              carry.total === 0 ? (
                `Nothing from an earlier month was open when ${name} began.`
              ) : (
                <span data-testid="carry-sum">
                  {carry.total} still open when {name} began: {carry.cleared} cleared {m.phase === 'past' ? 'during the month' : 'this month'} · {carry.dropped} dropped · {carry.stillOpen} still open{m.phase === 'past' ? ' when it ended' : ' today'}
                </span>
              )
            }
          />
          {carried.length ? (
            <div role="list" aria-label="Carried-in work">
              {carried.map((c) => (
                <div role="listitem" key={c.task.id} data-fate={c.fate}>
                  <CarriedRow c={c} m={m} />
                </div>
              ))}
            </div>
          ) : null}
        </Card>
      )}

      <Card pad={false} aria-label="Outside the plan">
        <GroupHeader
          count={extras.length}
          action={
            v.can('tasks.create') && m.phase !== 'past' && !client.archivedAt ? (
              <LinkButton icon={Plus} onClick={() => setAdding(true)}>
                Add extra
              </LinkButton>
            ) : undefined
          }
        >
          Asked for outside the plan
        </GroupHeader>
        {extras.length === 0 ? (
          <div className="px-[18px] py-4 text-sm text-ink3">Nothing outside the plan counts toward {full}.</div>
        ) : (
          <>
            <div role="list" aria-label="Work outside the plan">
              {extras.map((t) => {
                const info = taskInfo(v, t);
                return (
                  <div role="listitem" key={t.id}>
                    <TaskLine
                      task={t}
                      sub={[info.board?.name, t.type, t.origin === 'extra' ? 'Extra' : 'One-off'].filter(Boolean).join(' · ')}
                      right={
                        <>
                          <DueChip tone={info.due.tone}>{info.due.label}</DueChip>
                          {money && t.extra ? (
                            <Pill tone={t.extra.state === 'billed' ? 'ok' : t.extra.state === 'approved' ? 'info' : 'warn'}>
                              {t.extra.state === 'billed' ? 'Billed' : t.extra.state === 'approved' ? 'Approved' : 'Quoted'} {fmtMoney(t.extra.amount, t.extra.currency)}
                            </Pill>
                          ) : null}
                        </>
                      }
                    />
                  </div>
                );
              })}
            </div>
            <div className="border-t border-line2 px-[18px] py-2.5 text-xs text-ink3" data-testid="extras-sum">
              {m.extrasBook.planned} outside the plan: {m.extrasBook.delivered} delivered · {m.extrasBook.open} open · {m.extrasBook.dropped} dropped. They are not part of the pace above.
            </div>
          </>
        )}
      </Card>

      <NewTaskDialog open={adding} onOpenChange={setAdding} defaults={{ clientId: client.id, origin: 'extra', workMonth: month }} lockClient />
    </>
  );
}

/** For other tabs of this module: the same month and cover the Deliverables tab reads. */
export function useClientMonth(v: View, clientId: string, month: MonthKey): { m: ClientMonth; cover: Cover } | null {
  return useMemo(() => {
    const m = clientMonth(v, clientId, month);
    return m ? { m, cover: coverOf(v, clientId, month, m) } : null;
  }, [v, clientId, month]);
}
