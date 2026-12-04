/**
 * Overview: how is the agency doing?
 *
 * Four numbers for the period, four for right now, then the charts and what needs someone
 * today. A part the role may not see is not drawn at all: no blurred tile, no zero.
 * Counts of work are each client's whole month (from the ledger), the same for everyone who
 * can see the client; a tile says when some of what it counts is on boards the role is not on.
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Banknote, Building2, CalendarClock, CheckCircle2, Clock, FileWarning, Hourglass, Layers, PhoneIncoming, Trophy, TriangleAlert, Users, type LucideIcon } from 'lucide-react';
import { useNow, useView } from '@/data';
import { agencyMonth } from '@/data/select';
import { fmtDate, fmtDuration, monthName, plural, startOfWeek } from '@/lib/dates';
import { fmtCompact, fmtMoney, fmtPct } from '@/lib/money';
import { buttonClass, Card, CardHeader, Dot, EmptyState, ListRow, Meter, Pill, Progress } from '@/ui';
import {
  attendancePeople,
  attendanceToday,
  boardsMonth,
  changeOf,
  leadsCreatedSeries,
  liveLeads,
  moneyInPeriod,
  needsAttention,
  owedByAge,
  pointsOf,
  renewalsWithin,
  salesSummary,
  carriedIn,
  stageFunnel,
  teamMembers,
  weekLoad,
  workNow,
  type Attention,
  type RangeChoice,
} from './calc';
import { BarList, ChartCard, Funnel, INK, LATE, LineChart, Sparkline } from './charts';
import { Band, ClientName, DashPage, LoadPill, More, NothingToShow, PacePill, PARTIAL_LOAD, Person, RangeBar, splitMoney, Tile, TileRow, useRange } from './parts';

/** The leads list for the same period. */
export function leadsIn(range: RangeChoice, extra = ''): string {
  return `/leads?${range.preset ? `preset=${range.preset}` : `from=${range.from}&to=${range.to}`}${extra ? `&${extra}` : ''}`;
}

const ATTENTION_ICON: Record<Attention['kind'], LucideIcon> = { retainer: FileWarning, behind: TriangleAlert, lead: PhoneIncoming, invoice: Banknote, leave: CalendarClock };

export default function Overview() {
  const v = useView();
  const now = useNow();
  const state = useRange();
  const { range, compare } = state;
  const sees = {
    leads: v.scope('leads.view') !== 'none',
    work: v.scope('tasks.view') !== 'none',
    clients: v.scope('clients.view') !== 'none',
    people: v.scope('attendance.view') === 'all' || v.scope('attendance.view') === 'team',
    load: v.scope('workload.view') === 'all' || v.scope('workload.view') === 'team',
    money: v.can('dash.money') && v.scope('invoices.view') !== 'none',
  };
  const base = v.tenant.baseCurrency;

  const leads = useMemo(() => {
    if (!sees.leads) return null;
    const list = liveLeads(v);
    return { summary: salesSummary(v, range, list), series: leadsCreatedSeries(list, range, v.today, v.tz), funnel: stageFunnel(v, list, compare.current) };
  }, [v, sees.leads, range, compare]);
  const work = useMemo(() => {
    if (!sees.work) return null;
    const am = agencyMonth(v, v.month);
    return { am, boards: boardsMonth(v, am), now: workNow(v), carry: carriedIn(v, v.month).summary };
  }, [v, sees.work]);
  const people = useMemo(() => (sees.people ? attendanceToday(v, attendancePeople(v), now) : null), [v, sees.people, now]);
  const money = useMemo(() => (sees.money ? { now: moneyInPeriod(v, compare.current), before: moneyInPeriod(v, compare.previous), owed: owedByAge(v) } : null), [v, sees.money, compare]);
  const renewals = useMemo(() => (sees.clients ? renewalsWithin(v, 30) : null), [v, sees.clients]);
  const activeClients = useMemo(() => v.clients.filter((c) => !c.archivedAt && c.status === 'active').length, [v]);
  const attention = useMemo(() => needsAttention(v, now), [v, now]);
  const load = useMemo(() => (sees.load ? weekLoad(v, teamMembers(v), startOfWeek(v.today)) : null), [v, sees.load]);

  const partialLoad = v.scope('tasks.view') !== 'all';
  const anything = sees.leads || sees.work || sees.clients || sees.people || sees.money;
  const lapsed = renewals?.filter((r) => r.info.state === 'lapsed') ?? [];
  const due = renewals?.filter((r) => r.info.state !== 'lapsed') ?? [];
  const sparkValues = leads?.series.points.filter((p) => p.value != null).map((p) => p.value as number) ?? [];

  return (
    <DashPage title="Overview" question="How is the agency doing?" allowed={v.can('dash.overview')}>
      {!anything ? (
        <NothingToShow what="leads, work, clients, people and money" />
      ) : (
        <>
          <RangeBar state={state} />

          <TileRow label="This period">
            {leads ? (
              <Tile tone="blush" icon={Users} label="New leads" value={leads.summary.flow.created} to={leadsIn(range)} change={changeOf(leads.summary.flow.created, leads.summary.before.created)} sub={compare.label}>
                <Sparkline values={sparkValues} label={`New leads by ${leads.series.unit}`} color={INK} />
              </Tile>
            ) : null}
            {leads ? (
              <Tile
                tone="mint"
                icon={Trophy}
                label="Win rate"
                value={fmtPct(leads.summary.flow.winRate)}
                to="/leads/pipeline"
                change={pointsOf(leads.summary.flow.winRate, leads.summary.before.winRate)}
                sub={`${leads.summary.flow.won} won, ${leads.summary.flow.lost} lost`}
              />
            ) : null}
            {work ? (
              <Tile
                tone="lav"
                icon={CheckCircle2}
                label={`Deliverables done, ${monthName(v.month)}`}
                value={work.am.pace.done}
                suffix={`/ ${work.am.pace.planned}`}
                to={`/projects?month=${v.month}`}
                sub={work.am.pace.planned > 0 ? `${fmtPct(work.am.pace.ratio)} done, ${fmtPct(work.am.pace.elapsed)} of the month gone` : 'Nothing planned this month'}
              >
                <PacePill pace={work.am.pace} />
              </Tile>
            ) : null}
            {sees.clients ? (
              <Tile tone="butter" icon={Building2} label="Active clients" value={activeClients} to="/clients?status=active" sub={renewals ? `${plural(due.length, 'renewal')} due in 30 days` : undefined}>
                {lapsed.length ? (
                  <Pill tone="bad" icon={TriangleAlert}>
                    {lapsed.length} lapsed
                  </Pill>
                ) : null}
              </Tile>
            ) : null}
          </TileRow>

          {work || people ? (
            <TileRow label="Right now">
              {work ? (
                <Tile
                  icon={Clock}
                  label="Late right now"
                  value={work.now.late}
                  to="/projects?state=late"
                  sub={work.now.late ? `Open and past the due date${work.now.hidden.late ? ` · ${work.now.hidden.late} on boards you are not on` : ''}` : 'Nothing is late'}
                />
              ) : null}
              {work ? (
                <Tile
                  icon={Hourglass}
                  label="Waiting on clients"
                  value={work.now.waiting}
                  to="/projects?state=waiting"
                  sub={work.now.waiting ? `Longest wait: ${plural(work.now.longestWait, 'day')}${work.now.hidden.waiting ? ` · ${work.now.hidden.waiting} on boards you are not on` : ''}` : 'Nothing is with a client'}
                />
              ) : null}
              {work ? (
                <Tile
                  icon={Layers}
                  label="Carried over, still open"
                  value={work.carry.stillOpen}
                  to={`/projects?month=${v.month}&state=carried`}
                  sub={work.carry.total ? `Of ${work.carry.total} carried in: ${work.carry.cleared} cleared, ${work.carry.dropped} dropped` : 'Nothing came in from earlier months'}
                />
              ) : null}
              {people ? (
                <Tile
                  icon={Users}
                  label="In today"
                  value={people.in.length}
                  suffix={`/ ${people.in.length + people.notIn.length + people.leave.length}`}
                  to={`/hr/attendance?view=day&date=${v.today}`}
                  sub={`${people.late.length} late, ${people.leave.length} on leave, ${people.notIn.length} not in yet`}
                />
              ) : null}
            </TileRow>
          ) : null}

          {money ? (
            <TileRow label="Money">
              {(['billed', 'collected'] as const).map((key) => {
                const m = splitMoney(money.now[key], base);
                return (
                  <Tile
                    key={key}
                    tone={key === 'billed' ? 'sky' : 'mint'}
                    icon={Banknote}
                    label={key === 'billed' ? 'Billed' : 'Collected'}
                    value={m.main}
                    to={key === 'billed' ? '/clients/invoices' : '/clients/receipts'}
                    change={changeOf(money.now.base[key], money.before.base[key])}
                    sub={[m.others ? `and ${m.others}` : '', money.now.mixed ? `${fmtCompact(money.now.base[key], base)} in all, converted` : compare.label].filter(Boolean).join(' · ')}
                  />
                );
              })}
              <Tile
                tone="peach"
                icon={Banknote}
                label="Owed to us"
                value={splitMoney(money.owed.total, base).main}
                to="/clients/invoices?state=owed"
                sub={[splitMoney(money.owed.total, base).others ? `and ${splitMoney(money.owed.total, base).others}` : '', `${plural(money.owed.base.count, 'invoice')}`, money.owed.mixed ? `${fmtCompact(money.owed.base.owed, base)} converted` : ''].filter(Boolean).join(' · ')}
              />
              <Tile
                tone="blush"
                icon={TriangleAlert}
                label="Overdue"
                value={splitMoney(money.owed.overdue, base).main}
                to="/clients/invoices?state=overdue"
                sub={[splitMoney(money.owed.overdue, base).others ? `and ${splitMoney(money.owed.overdue, base).others}` : '', `${plural(money.owed.base.overdueCount, 'invoice')} past due`].filter(Boolean).join(' · ')}
              />
            </TileRow>
          ) : null}

          {work || leads ? (
            <Band cols={work && leads ? 3 : 2}>
              {work ? (
                <ChartCard
                  title="Deliverables by board"
                  sub={`This month · the tick is where an even pace would be today`}
                  action={v.can('dash.delivery') ? <More to="/dashboard/delivery">Delivery</More> : undefined}
                  empty={work.boards.length === 0}
                  emptyTitle="Nothing is planned this month"
                  table={{ columns: ['Board', 'Done', 'Planned', 'Late', 'Pace'], rows: work.boards.map((b) => [b.board.name, b.pace.done, b.pace.planned, b.late, b.pace.label]) }}
                >
                  <ul className="flex flex-col gap-1">
                    {work.boards.map((b) => (
                      <li key={b.board.id}>
                        <Link to={`/projects/board/${b.board.slug}?month=${v.month}`} className="ui-press -mx-2 flex h-9 items-center gap-2.5 rounded-[8px] px-2 hover:bg-bg">
                          <span className="flex w-[104px] flex-none items-center gap-1.5 truncate text-base">
                            <Dot color={b.board.color} />
                            <span className="truncate">{b.board.name}</span>
                          </span>
                          <Progress value={b.pace.done} max={b.pace.planned} color={b.board.color} track={b.board.tint} marker={b.pace.elapsed} label={`${b.board.name}: ${b.pace.done} of ${b.pace.planned} done`} />
                          <span className="num w-[52px] flex-none text-right text-sm text-ink2">
                            {b.pace.done} / {b.pace.planned}
                          </span>
                          <PacePill pace={b.pace} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </ChartCard>
              ) : null}
              {leads ? (
                <ChartCard
                  title="New leads"
                  sub={`By ${leads.series.unit} · ${leads.summary.flow.created} in the period`}
                  action={<More to={leadsIn(range)}>Leads</More>}
                  empty={leads.summary.flow.created === 0}
                  emptyTitle="No leads came in during this period"
                  table={{ columns: [leads.series.unit === 'day' ? 'Day' : 'Month', 'New leads'], rows: leads.series.points.filter((p) => p.value != null).map((p) => [p.label, p.value as number]) }}
                >
                  <LineChart
                    label={`New leads by ${leads.series.unit}`}
                    w={work ? 380 : 560}
                    h={work ? 210 : 220}
                    series={[{ name: 'New leads', values: leads.series.points.map((p) => p.value), color: INK, area: true }]}
                    labels={leads.series.points.map((p) => p.label)}
                    today={leads.series.unit === 'day' ? leads.series.points.findIndex((p) => p.key === v.today) : null}
                  />
                </ChartCard>
              ) : null}
              {work ? (
                <section aria-label="Today" className="flex min-w-0 flex-col rounded-card bg-focus p-[18px] text-on-focus">
                  <h3 className="text-md font-semibold opacity-80">Due today</h3>
                  <div className="num mt-1 text-4xl font-semibold tracking-[-0.02em]">{work.now.dueToday}</div>
                  <ul className="mt-3 flex flex-col gap-1.5 text-base">
                    <li>
                      <Link to="/projects?state=late" className="hover:underline">
                        <b className="num font-semibold">{work.now.late}</b> late and still open
                      </Link>
                    </li>
                    <li>
                      <Link to="/projects?state=waiting" className="hover:underline">
                        <b className="num font-semibold">{work.now.waiting}</b> waiting on a client
                      </Link>
                    </li>
                    <li>
                      <Link to="/projects?state=unassigned" className="hover:underline">
                        <b className="num font-semibold">{work.now.unassigned}</b> not assigned to anyone
                      </Link>
                    </li>
                  </ul>
                  <span className="flex-1" />
                  <Link to="/projects?state=open" className={buttonClass({ variant: 'here', className: 'mt-4 self-start' })}>
                    Open today’s work
                  </Link>
                </section>
              ) : null}
            </Band>
          ) : null}

          <Band cols={leads && load ? 3 : 2}>
            <Card pad={false} className="flex min-w-0 flex-col">
              <CardHeader className="px-[18px] pt-[18px]" title="Needs attention" sub="Only what you can act on, most pressing first" />
              {attention.length === 0 ? (
                <EmptyState compact icon={CheckCircle2} title="Nothing needs you right now" body="No lapsed retainers, nobody behind, no lead or invoice waiting too long." />
              ) : (
                <div>
                  {attention.slice(0, 7).map((a) => {
                    const AttIcon = ATTENTION_ICON[a.kind];
                    return (
                      <ListRow key={a.key} className="py-2">
                        <span className="grid size-8 flex-none place-items-center rounded-[9px] bg-action-tint text-action-ink">
                          <AttIcon size={16} aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-base font-medium">{a.title}</span>
                          <span className="block truncate text-xs text-ink3">{a.sub}</span>
                        </span>
                        <Link to={a.to} className={buttonClass({ variant: 'outline', size: 'xs' })}>
                          {a.action}
                        </Link>
                      </ListRow>
                    );
                  })}
                  {attention.length > 7 ? <p className="px-[18px] py-2.5 text-xs text-ink3">And {attention.length - 7} more of the same kinds.</p> : null}
                </div>
              )}
            </Card>

            {leads ? (
              <ChartCard
                title="Lead pipeline"
                sub="Leads created in the period, by how far they got"
                action={<More to="/leads/pipeline">Pipeline</More>}
                empty={leads.summary.flow.created === 0}
                emptyTitle="No leads to follow through the stages"
                table={{ columns: ['Stage', 'Reached', 'Of the stage before'], rows: leads.funnel.map((s) => [s.name, s.reached, s.ofPrevious == null ? '—' : fmtPct(s.ofPrevious)]) }}
              >
                <Funnel label="Lead pipeline" items={leads.funnel.map((s) => ({ key: s.stageId, name: s.name, value: s.reached, ofPrevious: s.ofPrevious, to: leadsIn(range, `stage=${s.stageId}`) }))} />
              </ChartCard>
            ) : null}

            {load ? (
              <ChartCard
                title="Team load this week"
                sub="Planned work against the hours each person has"
                action={v.can('dash.team') ? <More to="/dashboard/team">Team</More> : undefined}
                empty={load.length === 0}
                emptyTitle="Nobody has planned work this week"
                note={partialLoad ? PARTIAL_LOAD : undefined}
                table={{ columns: ['Person', 'Load', 'Capacity', 'State'], rows: load.map((r) => [v.name(r.member.userId), fmtDuration(r.load), fmtDuration(r.capacity), r.tone]) }}
              >
                <ul className="flex flex-col gap-1">
                  {load.slice(0, 6).map((r) => (
                    <li key={r.member.userId} className="flex h-10 items-center gap-2.5">
                      <span className="w-[128px] flex-none">
                        <Person v={v} userId={r.member.userId} sub={r.member.title} />
                      </span>
                      <Meter value={r.load} max={r.capacity} label={`${v.name(r.member.userId)}: ${fmtDuration(r.load)} of ${fmtDuration(r.capacity)}`} />
                      <span className="num w-[78px] flex-none text-right text-sm text-ink2">
                        {fmtDuration(r.load)} / {fmtDuration(r.capacity)}
                      </span>
                      <LoadPill tone={r.tone} partial={partialLoad} />
                    </li>
                  ))}
                </ul>
              </ChartCard>
            ) : null}
          </Band>

          {money || renewals ? (
            <Band>
              {money ? (
                <ChartCard
                  title="Owed, by how long past due"
                  sub={money.owed.mixed ? `Bars are converted to ${base} at each invoice’s own rate; the amounts beside them are in the invoice’s currency` : `As of today, in ${base}`}
                  action={<More to="/clients/invoices?state=owed">Invoices</More>}
                  empty={money.owed.base.count === 0}
                  emptyTitle="Nothing is owed"
                  emptyBody="Every approved invoice has been paid in full."
                  table={{ columns: ['Age', 'Invoices', 'Owed', `In ${base}, converted`], rows: money.owed.rows.map((r) => [r.label, r.count, r.amounts.map((a) => fmtMoney(a.amount, a.currency)).join(' · ') || '—', fmtMoney(r.base, base)]) }}
                >
                  <BarList
                    label="Owed by age"
                    labelWidth={104}
                    items={money.owed.rows.map((r) => ({
                      key: r.key,
                      name: r.label,
                      value: r.base,
                      display: fmtCompact(r.base, base),
                      note: money.owed.mixed ? r.amounts.map((a) => fmtCompact(a.amount, a.currency)).join(' · ') || '—' : plural(r.count, 'invoice'),
                      color: r.key === 'not_due' ? INK : LATE,
                      to: `/clients/invoices?state=${r.key === 'not_due' ? 'owed' : 'overdue'}&age=${r.key}`,
                    }))}
                  />
                </ChartCard>
              ) : null}
              {renewals ? (
                <Card pad={false} className="flex min-w-0 flex-col">
                  <CardHeader className="px-[18px] pt-[18px]" title="Retainers to renew" sub="Ending in the next 30 days, and those already lapsed" action={<More to="/clients?renewal=30">Clients</More>} />
                  {renewals.length === 0 ? (
                    <EmptyState compact icon={CheckCircle2} title="No retainer ends in the next 30 days" />
                  ) : (
                    <div>
                      {renewals.slice(0, 6).map((r) => (
                        <ListRow key={r.client.id} className="py-2">
                          <Link to={`/clients/${r.client.id}`} className="min-w-0 flex-1 hover:underline">
                            <ClientName v={v} clientId={r.client.id} sub={`${r.info.retainer.name} · ends ${fmtDate(r.info.retainer.endOn)}`} />
                          </Link>
                          {r.info.state === 'lapsed' ? (
                            <Pill tone="bad" icon={TriangleAlert}>
                              Lapsed {plural(-(r.info.daysLeft ?? 0), 'day')} ago
                            </Pill>
                          ) : (
                            <Pill tone={(r.info.daysLeft ?? 0) <= 7 ? 'warn' : 'neutral'}>{r.info.daysLeft === 0 ? 'Ends today' : `In ${plural(r.info.daysLeft ?? 0, 'day')}`}</Pill>
                          )}
                        </ListRow>
                      ))}
                    </div>
                  )}
                </Card>
              ) : null}
            </Band>
          ) : null}
        </>
      )}
    </DashPage>
  );
}
