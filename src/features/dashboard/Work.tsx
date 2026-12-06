/**
 * The Work dashboard (`/dashboard/work`): one page for where the work stands.
 *
 * How many tasks are in each stage, person by person or role by role; what is overdue and
 * whose it is; and how far each client's deliverables for the month have got. It reads only
 * tasks, clients and plans, so it is the dashboard the database-backed app opens on.
 */
import { useMemo } from 'react';
import { CalendarClock, CheckCheck, Clock, ListTodo, PackageCheck, UserX } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useView } from '@/data';
import { diffDays, monthName, plural } from '@/lib/dates';
import { seesWorkDashboard } from '@/shell/nav';
import { useOpenTask } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { Banner, Card, CardHeader, EmptyState, Pill, Progress, Segmented, Table, TBody, Td, Th, THead, Tr, useSort } from '@/ui';
import { ClientName, DashPage, More, PacePill, Person, Tile } from './parts';
import { OPEN_KINDS, SOON_DAYS, workDash, type OpenKind, type StageRow } from './workCalc';

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
/** The kinds of stage as column heads: short enough for eight columns of figures beside a name. */
const KIND_HEAD: Record<OpenKind, string> = { todo: 'To do', active: 'Being made', review: 'In review', client: 'With client', scheduled: 'Scheduled' };
const KIND_MEANS: Record<OpenKind, string> = { todo: 'Waiting to start', active: 'Being made', review: 'In internal review', client: 'With the client for approval', scheduled: 'Approved and waiting for its date' };

export default function Work() {
  const v = useView();
  const q = useQuery();
  const openTask = useOpenTask();
  const allowed = seesWorkDashboard(v);
  const d = useMemo(() => workDash(v), [v]);
  const by = q.get('by') === 'role' ? 'role' : 'person';
  const rows = by === 'role' ? d.roles : d.people;
  const cols = useMemo(
    () => ({
      name: (r: StageRow) => r.order,
      ...Object.fromEntries(OPEN_KINDS.map((k) => [k, (r: StageRow) => r.counts[k]])),
      open: (r: StageRow) => r.open,
      late: (r: StageRow) => r.late,
      done: (r: StageRow) => r.done,
    }),
    [],
  );
  const { sorted, sort, onSort } = useSort(rows, cols, null);
  const month = monthName(d.month);
  const whole = v.scope('tasks.view') === 'all';
  const book = d.am.book;
  const listOf = (r: StageRow, state: string) => (r.userId ? `/projects?view=list&owner=${r.userId}&state=${state}` : r.key === '' ? '/projects?view=list&state=unassigned' : null);

  return (
    <DashPage title="Work" question="Where every task stands, who has it, and how each client’s month is going." allowed={allowed}>
      <div className="mt-4 flex flex-col gap-4">
        {whole ? null : <Banner tone="info">This counts the work you can open: your boards, and the tasks you are on. The clients’ deliverables are counted whole.</Banner>}

        <section aria-label="Work right now" className="grid grid-cols-3 gap-4 min-[1500px]:grid-cols-6">
          <Tile icon={ListTodo} label="Open tasks" value={d.open} to="/projects?view=list&state=open" sub={d.open ? `${d.byKind.active} being made now` : 'Nothing is open'} />
          <Tile tone="blush" icon={Clock} label="Overdue" value={d.late} to="/projects?view=list&state=late" sub={d.late ? `oldest ${plural(diffDays(v.today, d.overdue[0]!.task.dueOn), 'day')} late` : 'Nothing is past its date'} />
          <Tile tone="butter" icon={CalendarClock} label={`Due in ${SOON_DAYS} days`} value={d.soon} to="/projects?view=list&state=soon" sub="today included" />
          <Tile icon={UserX} label="Nobody on it" value={d.unassigned} to="/projects?state=unassigned" sub={d.unassigned ? 'needs an owner' : 'every task has its person'} />
          <Tile tone="mint" icon={CheckCheck} label={`Finished in ${month}`} value={d.done} sub="tasks done this month" />
          <Tile tone="lav" icon={PackageCheck} label={`${month}’s deliverables`} value={`${pct(book.delivered, book.planned)}%`} to="/clients" sub={`${book.delivered} of ${book.planned}`}>
            <PacePill pace={d.am.pace} />
          </Tile>
        </section>

        <Card pad={false} aria-label="Tasks in each stage">
          <CardHeader
            className="px-[18px] pt-[18px] pb-2"
            title="Tasks in each stage"
            sub={by === 'role' ? 'Open work by the role of whoever has it now. Click a column to sort.' : 'Open work by whose turn it is now. Click a column to sort, or a person to see their tasks.'}
            action={
              <Segmented
                aria-label="Count by"
                size="sm"
                value={by}
                onChange={(x) => q.set({ by: x === 'role' ? 'role' : null })}
                options={[
                  { value: 'person', label: 'By person' },
                  { value: 'role', label: 'By role' },
                ]}
              />
            }
          />
          {d.open + d.done === 0 ? (
            <EmptyState compact title="No tasks yet" body="Tasks appear here as soon as a client’s month is created or a task is added." />
          ) : (
            <Table aria-label={by === 'role' ? 'Tasks in each stage by role' : 'Tasks in each stage by person'}>
              <THead>
                <tr>
                  <Th sortKey="name" sort={sort} onSort={onSort}>
                    {by === 'role' ? 'Role' : 'Person'}
                  </Th>
                  {OPEN_KINDS.map((k) => (
                    <Th key={k} width={104} align="right" sortKey={k} sort={sort} onSort={onSort} title={KIND_MEANS[k]}>
                      {KIND_HEAD[k]}
                    </Th>
                  ))}
                  <Th width={76} align="right" sortKey="open" sort={sort} onSort={onSort}>
                    Open
                  </Th>
                  <Th width={92} align="right" sortKey="late" sort={sort} onSort={onSort}>
                    Overdue
                  </Th>
                  <Th width={112} align="right" sortKey="done" sort={sort} onSort={onSort}>
                    Done in {month.slice(0, 3)}
                  </Th>
                </tr>
              </THead>
              <TBody>
                {sorted.map((r) => {
                  const open = listOf(r, 'open');
                  const late = listOf(r, 'late');
                  return (
                    <Tr key={r.key || 'nobody'} data-row={r.name}>
                      <Td>
                        {by === 'role' ? (
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{r.name}</span>
                            {r.sub ? <span className="block truncate text-xs text-ink3">{r.sub}</span> : null}
                          </span>
                        ) : open ? (
                          <Link to={open} className="block hover:underline">
                            <Person v={v} userId={r.userId} sub={r.sub} />
                          </Link>
                        ) : (
                          <Person v={v} userId={r.userId} sub={r.sub} />
                        )}
                      </Td>
                      {OPEN_KINDS.map((k) => (
                        <Td key={k} num align="right" className={r.counts[k] ? '' : 'text-ink3'}>
                          {r.counts[k] || '—'}
                        </Td>
                      ))}
                      <Td num align="right" className="font-semibold">
                        {r.open}
                      </Td>
                      <Td num align="right">
                        {r.late ? (
                          late && by === 'person' ? (
                            <Link to={late} className="font-semibold text-action-ink hover:underline">
                              {r.late}
                            </Link>
                          ) : (
                            <span className="font-semibold text-action-ink">{r.late}</span>
                          )
                        ) : (
                          <span className="text-ink3">—</span>
                        )}
                      </Td>
                      <Td num align="right" className={r.done ? '' : 'text-ink3'}>
                        {r.done || '—'}
                      </Td>
                    </Tr>
                  );
                })}
                <tr className="border-t border-line bg-bg font-semibold" data-row="All">
                  <Td>All</Td>
                  {OPEN_KINDS.map((k) => (
                    <Td key={k} num align="right">
                      {d.total.counts[k]}
                    </Td>
                  ))}
                  <Td num align="right">
                    {d.total.open}
                  </Td>
                  <Td num align="right" className={d.total.late ? 'text-action-ink' : ''}>
                    {d.total.late}
                  </Td>
                  <Td num align="right">
                    {d.total.done}
                  </Td>
                </tr>
              </TBody>
            </Table>
          )}
        </Card>

        <div className="grid grid-cols-2 gap-4">
          <Card pad={false} aria-label="Overdue now">
            <CardHeader className="px-[18px] pt-[18px] pb-2" title="Overdue now" sub={d.late ? `${plural(d.late, 'task')} open past the due date, the oldest first` : 'Open work past its due date'} action={d.late ? <More to="/projects?view=list&state=late">All of them</More> : null} />
            {d.late === 0 ? (
              <EmptyState compact title="Nothing is overdue" body="Every open task is still inside its date." />
            ) : (
              <ul className="flex flex-col">
                {d.overdue.slice(0, 8).map((i) => (
                  <li key={i.task.id}>
                    <button type="button" onClick={() => openTask(i.task.id)} className="ui-press flex w-full items-center gap-3 border-t border-line2 px-[18px] py-2.5 text-left hover:bg-bg">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{i.task.title}</span>
                        <span className="block truncate text-xs text-ink3">
                          {i.client?.name ?? 'Internal'} · {i.board?.name} · {i.responsible?.name ?? 'Nobody on it'}
                        </span>
                      </span>
                      <Pill tone="bad">{plural(diffDays(v.today, i.task.dueOn), 'day')} late</Pill>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card pad={false} aria-label="Client deliverables">
            <CardHeader className="px-[18px] pt-[18px] pb-2" title={`Client deliverables · ${month}`} sub="Delivered of what each client’s plan promises this month, the furthest behind first" action={<More to="/clients">Clients</More>} />
            {d.clients.length === 0 ? (
              <EmptyState compact title={`No deliverables are planned for ${month}`} body="A client’s plan is set on the client’s Plan tab." />
            ) : (
              <ul className="flex flex-col">
                {d.clients.map((m) => (
                  <li key={m.client.id} data-client={m.client.name}>
                    <Link to={`/clients/${m.client.id}?tab=deliverables`} className="flex items-center gap-3 border-t border-line2 px-[18px] py-2.5 hover:bg-bg">
                      <span className="w-[34%] min-w-0">
                        <ClientName v={v} clientId={m.client.id} sub={`${m.book.inProgress} in progress · ${m.book.notStarted} not started`} />
                      </span>
                      <Progress value={m.book.delivered} max={m.book.planned} marker={m.pace.elapsed} label={`${m.client.name}: deliverables done`} />
                      <span className="num w-[84px] flex-none text-right text-sm">
                        <span className="font-semibold">{m.book.delivered}</span> of {m.book.planned}
                      </span>
                      <span className="flex w-[104px] flex-none justify-end">
                        <PacePill pace={m.pace} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </DashPage>
  );
}
