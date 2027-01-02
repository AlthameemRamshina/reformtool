/**
 * My dashboard (`/dashboard/me`): where a person who does the work lands.
 *
 * First what is in their own hands, then what the rest of their team has, then two readings
 * that are switched together between "mine" and "my team": what is overdue, and how far each
 * client's deliverables for the month have got. Everything is counted from the tasks the
 * person may open, so someone who sees only their own work has no team half at all.
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useView } from '@/data';
import type { TaskInfo } from '@/data/select';
import { diffDays, fmtLong, monthName, plural } from '@/lib/dates';
import { useOpenTask } from '@/shell/drawers';
import { seesMyDashboard } from '@/shell/nav';
import { useQuery } from '@/shell/params';
import { RowTimer } from '@/widgets/TaskTimer';
import { Avatar, BoardChip, Card, CardHeader, Combobox, DueChip, EmptyState, Pill, Progress, Segmented, type ComboOption } from '@/ui';
import { ClientName, DashPage, More } from './parts';
import { myDash, withWhom, type ClientLine, type Of } from './mineCalc';

const SHOWN = 8;
const OF_WORDS: Record<Of, string> = { mine: 'Mine', team: 'My team' };

/** One task as a row: what it is, where it stands, whose it is, and when it is due. */
function TaskRow({ info, who, timer }: { info: TaskInfo; who?: boolean; timer?: boolean }) {
  const v = useView();
  const openTask = useOpenTask();
  const t = info.task;
  const holder = withWhom(info);
  // Left with the one who moved it on: the row says so, because the stage still needs somebody.
  const waits = info.unassigned && holder ? ' · nobody on this stage yet' : '';
  return (
    <li data-task={t.id} className="flex items-center gap-3 border-t border-line2 px-[18px] py-2.5 hover:bg-bg">
      <button type="button" onClick={() => openTask(t.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <Avatar name={info.client?.name ?? info.board?.name ?? t.title} tone={info.client?.tone} shape="square" size="md" title="" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold">{t.title}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-ink3">
            {info.board ? <BoardChip color={info.board.color} className="flex-none text-xs">{info.board.name}</BoardChip> : null}
            <span className="truncate">
              · {info.stage?.name ?? 'No stage'} · {info.client?.name ?? 'Internal'}
              {who ? ` · ${holder ? v.name(holder) : info.unassigned ? 'nobody on it yet' : 'nobody’s turn'}` : ''}
              {waits}
            </span>
          </span>
        </span>
      </button>
      {timer ? <RowTimer task={t} /> : null}
      <DueChip tone={info.due.tone}>{info.due.label}</DueChip>
    </li>
  );
}

function Deliverables({ lines, elapsed, of, month }: { lines: ClientLine[]; elapsed: number; of: Of; month: string }) {
  const v = useView();
  if (lines.length === 0) {
    return <EmptyState compact title={of === 'mine' ? `None of ${month}’s deliverables are yours` : `No deliverables are planned for ${month}`} body={of === 'mine' ? 'A deliverable shows here once you are put on one of its stages.' : 'A client’s plan is set on the client’s Plan tab.'} />;
  }
  return (
    <ul className="flex flex-col">
      {lines.map((c) => (
        <li key={c.clientId} data-client={c.name} className="flex items-center gap-3 border-t border-line2 px-[18px] py-2.5">
          <span className="w-[36%] min-w-0">
            <ClientName v={v} clientId={c.clientId} sub={c.open ? `${c.open} still to deliver` : 'all delivered'} />
          </span>
          <Progress value={c.delivered} max={c.planned} marker={elapsed} label={`${c.name}: deliverables done`} />
          <span className="num w-[84px] flex-none text-right text-sm">
            <span className="font-semibold">{c.delivered}</span> of {c.planned}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function Mine() {
  const v = useView();
  const q = useQuery();
  const d = useMemo(() => myDash(v), [v]);
  const month = monthName(d.month);
  const of: Of = d.hasTeam && q.get('of') === 'team' ? 'team' : 'mine';
  const who = q.get('who');

  const people = useMemo<ComboOption[]>(() => {
    const ids = new Map<string, number>();
    for (const i of d.team) ids.set(withWhom(i) ?? '', (ids.get(withWhom(i) ?? '') ?? 0) + 1);
    return [...ids]
      .map(([id, n]): ComboOption => ({ value: id || 'none', label: id ? v.name(id) : 'Nobody yet', sub: plural(n, 'open task'), tone: id ? v.user(id)?.tone : undefined, avatar: !!id }))
      .sort((a, b) => Number(a.value === 'none') - Number(b.value === 'none') || a.label.localeCompare(b.label));
  }, [d.team, v]);
  const team = useMemo(() => (who ? d.team.filter((i) => (withWhom(i) ?? 'none') === who) : d.team), [d.team, who]);
  const overdue = d.overdue[of];
  const late = d.overdue.mine.length;

  return (
    <DashPage title="My dashboard" question={`${fmtLong(v.today)} · ${plural(d.pending.length, 'task')} in your hands${late ? ` · ${late} overdue` : ''}`} allowed={seesMyDashboard(v)}>
      <div className="mt-4 flex flex-col gap-4">
        <Card pad={false} aria-label="My pending work">
          <CardHeader className="px-[18px] pt-[18px] pb-2" title="My pending work" sub={d.pending.length ? `${plural(d.pending.length, 'task')} that are your turn, that you help on, or that wait for someone to take over from you, the most pressing first` : 'Open work that is your turn, or that you help on'} action={<More to="/projects/my-work">My work</More>} />
          {d.pending.length === 0 ? (
            <EmptyState compact title="Nothing is in your hands" body="A task shows here when it is your turn on it, or when you are made a helper on it." />
          ) : (
            <ul className="flex flex-col">
              {d.pending.slice(0, SHOWN).map((i) => (
                <TaskRow key={i.task.id} info={i} timer />
              ))}
            </ul>
          )}
          {d.pending.length > SHOWN ? (
            <div className="border-t border-line2 px-[18px] py-2.5 text-sm">
              <Link to="/projects/my-work" className="font-semibold underline-offset-2 hover:underline">
                See all {d.pending.length} in My work
              </Link>
            </div>
          ) : null}
        </Card>

        {d.hasTeam ? (
          <Card pad={false} aria-label="My team’s work">
            <CardHeader
              className="px-[18px] pt-[18px] pb-2"
              title="My team’s work"
              sub={d.team.length ? `${plural(d.team.length, 'open task')} on your boards that ${d.team.length === 1 ? 'is' : 'are'} with someone else, or with nobody yet` : 'Open work on your boards that is not in your own hands'}
              action={
                <span className="flex items-center gap-3">
                  {people.length > 1 ? <Combobox variant="chip" label="Person" options={people} value={who || null} onChange={(x) => q.set({ who: x })} clearable searchable align="end" /> : null}
                  <More to="/projects?view=list&state=open">View all</More>
                </span>
              }
            />
            {team.length === 0 ? (
              <EmptyState compact title={who ? 'Nothing open with them' : 'Nothing else is open on your boards'} body={who ? 'Take the person filter off to see the rest.' : 'Work shows here when it is someone else’s turn on a board you are on.'} />
            ) : (
              <ul className="flex flex-col">
                {team.slice(0, SHOWN).map((i) => (
                  <TaskRow key={i.task.id} info={i} who />
                ))}
              </ul>
            )}
            {team.length > SHOWN ? (
              <div className="border-t border-line2 px-[18px] py-2.5 text-sm">
                <Link to={who && who !== 'none' ? `/projects?view=list&state=open&owner=${who}` : who === 'none' ? '/projects?view=list&state=unassigned' : '/projects?view=list&state=open'} className="font-semibold underline-offset-2 hover:underline">
                  {who === 'none' ? 'See every unassigned task' : `See all ${team.length}`} on the boards
                </Link>
              </div>
            ) : null}
          </Card>
        ) : null}

        {d.hasTeam ? (
          <div className="flex items-center gap-3">
            <Segmented<Of> aria-label="Whose overdue work and deliverables" value={of} onChange={(x) => q.set({ of: x === 'team' ? 'team' : null })} options={[{ value: 'mine', label: OF_WORDS.mine, count: d.overdue.mine.length || undefined }, { value: 'team', label: OF_WORDS.team, count: d.overdue.team.length || undefined }]} />
            <span className="text-xs text-ink3">Switches both cards below. The number is what is overdue.</span>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-4">
          <Card pad={false} aria-label="Overdue now">
            <CardHeader
              className="px-[18px] pt-[18px] pb-2"
              title="Overdue now"
              sub={overdue.length ? `${plural(overdue.length, 'task')} open past the due date, the oldest first` : of === 'mine' ? 'Your open work past its due date' : 'Your team’s open work past its due date'}
              action={overdue.length ? <More to={of === 'mine' ? '/projects?view=list&state=late&owner=me' : '/projects?view=list&state=late'}>View</More> : null}
            />
            {overdue.length === 0 ? (
              <EmptyState compact title="Nothing is overdue" body={of === 'mine' ? 'Everything in your hands is still inside its date.' : 'Everything with your team is still inside its date.'} />
            ) : (
              <ul className="flex flex-col">
                {overdue.slice(0, SHOWN).map((i) => (
                  <OverdueRow key={i.task.id} info={i} who={of === 'team'} />
                ))}
              </ul>
            )}
          </Card>

          <Card pad={false} aria-label="Client deliverables">
            <CardHeader
              className="px-[18px] pt-[18px] pb-2"
              title={`Client deliverables · ${month}`}
              sub={of === 'mine' ? 'Of this month’s deliverables you are on, how many are delivered' : 'Delivered of what each client’s plan promises this month, the furthest behind first'}
              action={<More to={of === 'mine' ? `/projects?view=list&owner=me` : '/clients'}>View</More>}
            />
            <Deliverables lines={d.clients[of]} elapsed={d.elapsed} of={of} month={month} />
          </Card>
        </div>
      </div>
    </DashPage>
  );
}

function OverdueRow({ info, who }: { info: TaskInfo; who: boolean }) {
  const v = useView();
  const openTask = useOpenTask();
  const holder = withWhom(info);
  return (
    <li data-task={info.task.id}>
      <button type="button" onClick={() => openTask(info.task.id)} className="ui-press flex w-full items-center gap-3 border-t border-line2 px-[18px] py-2.5 text-left hover:bg-bg">
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{info.task.title}</span>
          <span className="block truncate text-xs text-ink3">
            {info.client?.name ?? 'Internal'} · {info.board?.name}
            {who ? ` · ${holder ? v.name(holder) : 'Nobody on it'}` : ''}
          </span>
        </span>
        <Pill tone="bad">{plural(diffDays(v.today, info.task.dueOn), 'day')} late</Pill>
      </button>
    </li>
  );
}
