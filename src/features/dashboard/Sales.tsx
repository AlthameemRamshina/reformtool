/**
 * Sales: leads, win rate and the pipeline for a period.
 *
 * A lead is counted by the date that made it count: created in the period, won in it, lost
 * in it. Someone who sees only their own leads gets a dashboard about themself, and it
 * says so. A value is drawn only for a role with `leads.value`.
 */
import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, Clock, Timer, Trophy, TriangleAlert, Users, Wallet } from 'lucide-react';
import { useNow, useView } from '@/data';
import { fmtWait } from '@/domain/leads';
import { plural } from '@/lib/dates';
import { fmtCompact, fmtMoney, fmtPct } from '@/lib/money';
import { Banner, Card, CardHeader, EmptyState, ListRow, Pill, Progress, Table, TBody, Td, Th, THead, Tr } from '@/ui';
import { changeOf, followUpsByOwner, leadsBySource, leadsCreatedSeries, lostReasonsIn, pointsOf, quoteStats, replyStats, salesByPerson, salesScope, salesSummary, stageFunnel } from './calc';
import { BarList, ChartCard, Funnel, INK, StackedColumns } from './charts';
import { leadsIn } from './Overview';
import { Band, DashPage, More, NothingToShow, Person, RangeBar, sayMoney, Tile, TileRow, useRange } from './parts';

export default function Sales() {
  const v = useView();
  const now = useNow();
  const navigate = useNavigate();
  const state = useRange();
  const { range, compare } = state;
  const seesLeads = v.scope('leads.view') !== 'none';
  const seesValue = v.can('leads.value');
  const seesQuotes = v.scope('quotes.view') !== 'none';
  const base = v.tenant.baseCurrency;

  const d = useMemo(() => {
    if (!seesLeads) return null;
    const scope = salesScope(v);
    const leads = scope.leads;
    return {
      scope,
      summary: salesSummary(v, range, leads),
      series: leadsCreatedSeries(leads, range, v.today, v.tz),
      sources: leadsBySource(v, leads, compare.current),
      funnel: stageFunnel(v, leads, compare.current),
      lost: lostReasonsIn(v, leads, compare.current),
    };
  }, [v, seesLeads, range, compare]);
  const live = useMemo(() => {
    if (!d) return null;
    const follow = followUpsByOwner(v, d.scope.own ? v.me : undefined);
    return { reply: replyStats(v, d.scope.leads, compare.current, now), people: salesByPerson(v, d.scope.leads, range, now), follow };
  }, [v, d, range, compare, now]);
  const quotes = useMemo(() => (seesQuotes ? quoteStats(v, compare.current) : null), [v, seesQuotes, compare]);

  const flow = d?.summary.flow;
  const before = d?.summary.before;
  const wonStage = v.leadStages.find((s) => s.type === 'won' && !s.archivedAt);
  const lostStage = v.leadStages.find((s) => s.type === 'lost' && !s.archivedAt);
  const foreignWon = seesValue && d ? d.scope.leads.some((l) => l.wonAt && l.currency !== base) : false;

  return (
    <DashPage title="Sales" question="Are leads coming in, and are we winning them?" allowed={v.can('dash.sales')}>
      {!d || !flow || !before || !live ? (
        <NothingToShow what="leads" />
      ) : (
        <>
          <RangeBar state={state} />
          {d.scope.own ? (
            <Banner tone="info" title="These are your own numbers">
              Only the leads you own are counted.
              {d.scope.unowned ? (
                <>
                  {' '}
                  <Link to="/leads?owner=none" className="font-semibold underline">
                    {plural(d.scope.unowned, 'open lead')} nobody owns yet
                  </Link>{' '}
                  {d.scope.unowned === 1 ? 'is' : 'are'} not in them.
                </>
              ) : null}
            </Banner>
          ) : null}

          <TileRow label="This period">
            <Tile tone="blush" icon={Users} label="New leads" value={flow.created} to={leadsIn(range)} change={changeOf(flow.created, before.created)} sub={compare.label} />
            <Tile
              tone="mint"
              icon={Trophy}
              label="Win rate"
              value={fmtPct(flow.winRate)}
              to={wonStage ? `/leads?stage=${wonStage.id}` : '/leads/pipeline'}
              change={pointsOf(flow.winRate, before.winRate)}
              sub={flow.won + flow.lost ? `${flow.won} won, ${flow.lost} lost in the period` : 'Nothing was decided in the period'}
            />
            <Tile
              tone="lav"
              icon={Timer}
              label="First reply, median"
              value={flow.firstReplyMedian == null ? '—' : fmtWait(Math.round(flow.firstReplyMedian))}
              to={leadsIn(range)}
              sub={`The limit is ${fmtWait(live.reply.limitMin)} · ${live.reply.breached.length} past it`}
            >
              {live.reply.breached.length ? (
                <Pill tone="bad" icon={TriangleAlert}>
                  {live.reply.breached.length} late
                </Pill>
              ) : null}
            </Tile>
            {seesValue ? (
              <Tile
                tone="butter"
                icon={Wallet}
                label="Won value"
                value={fmtCompact(flow.wonValue, base)}
                to={wonStage ? `/leads?stage=${wonStage.id}` : '/leads'}
                change={changeOf(flow.wonValue, before.wonValue)}
                sub={flow.avgDeal == null ? 'No deal closed in the period' : `Average deal ${fmtCompact(flow.avgDeal, base)}${foreignWon ? `, converted to ${base}` : ''}`}
              />
            ) : (
              <Tile tone="butter" icon={Clock} label="Open at the end" value={flow.openAtEnd} to="/leads/pipeline" sub={`${flow.openAtStart} were open when the period began`} />
            )}
          </TileRow>

          <div className="grid flex-none grid-cols-3 gap-4">
            <ChartCard
              className="col-span-2"
              title="Leads created"
              sub={`By ${d.series.unit} · ${flow.created} in the period`}
              action={<More to={leadsIn(range)}>Leads</More>}
              empty={flow.created === 0}
              emptyTitle="No leads came in during this period"
              emptyBody="Pick a wider range, or check that new enquiries are being added as leads."
              table={{ columns: [d.series.unit === 'day' ? 'Day' : 'Month', 'New leads'], rows: d.series.points.filter((p) => p.value != null).map((p) => [p.label, p.value as number]) }}
            >
              <StackedColumns
                label={`Leads created by ${d.series.unit}`}
                w={720}
                h={220}
                series={[{ name: 'New leads', color: INK }]}
                today={d.series.unit === 'day' ? d.series.points.findIndex((p) => p.key === v.today) : null}
                columns={d.series.points.map((p) => ({
                  key: p.key,
                  label: p.label,
                  tick: d.series.unit === 'day' ? String(Number(p.key.slice(8, 10))) : p.label.slice(0, 3),
                  values: [p.value ?? 0],
                  quiet: p.value == null ? 'Not yet' : undefined,
                  to: d.series.unit === 'day' ? `/leads?from=${p.key}&to=${p.key}` : undefined,
                }))}
              />
            </ChartCard>
            <ChartCard
              title="Where they came from"
              sub="Leads created in the period, by source"
              empty={d.sources.length === 0}
              emptyTitle="No leads in this period"
              table={{ columns: ['Source', 'Leads', 'Won so far'], rows: d.sources.map((s) => [s.name, s.created, s.won]) }}
            >
              <BarList
                label="Leads by source"
                labelWidth={112}
                items={d.sources.map((s) => ({ key: s.id ?? 'none', name: s.name, value: s.created, note: s.won ? `${s.won} won` : undefined, to: s.id ? leadsIn(range, `source=${s.id}`) : leadsIn(range) }))}
              />
            </ChartCard>
          </div>

          <Band>
            <ChartCard
              title="Through the stages"
              sub="Leads created in the period, by how far they got, and the share that went on"
              action={<More to="/leads/pipeline">Pipeline</More>}
              empty={flow.created === 0}
              emptyTitle="No leads to follow through the stages"
              table={{ columns: ['Stage', 'Reached', 'Of the stage before'], rows: d.funnel.map((s) => [s.name, s.reached, s.ofPrevious == null ? '—' : fmtPct(s.ofPrevious)]) }}
              note="A lead counts at every stage it has been in or passed. A lost lead stops at the last stage it reached."
            >
              <Funnel label="Leads through the stages" items={d.funnel.map((s) => ({ key: s.stageId, name: s.name, value: s.reached, ofPrevious: s.ofPrevious, to: leadsIn(range, `stage=${s.stageId}`) }))} />
            </ChartCard>

            <Card className="flex min-w-0 flex-col">
              <CardHeader title="What the period did to the pipeline" sub="Open at the start, plus new, less won and lost, is what is open at the end" action={<More to="/leads/pipeline">Pipeline</More>} />
              <dl className="flex flex-col">
                {(
                  [
                    ['Open when it began', flow.openAtStart, '', '/leads/pipeline'],
                    ['New in the period', flow.created, '+', leadsIn(range)],
                    ['Won', flow.won, '−', wonStage ? `/leads?stage=${wonStage.id}` : '/leads'],
                    ['Lost', flow.lost, '−', lostStage ? `/leads?stage=${lostStage.id}` : '/leads'],
                    ['Open at the end', flow.openAtEnd, '=', '/leads/pipeline'],
                  ] as const
                ).map(([label, n, sign, to], i) => (
                  <Link key={label} to={to} className={`ui-press -mx-2 flex h-9 items-center gap-2 rounded-[8px] px-2 hover:bg-bg ${i === 4 ? 'mt-1 border-t border-line pt-1 font-semibold' : ''}`}>
                    <dt className="flex-1 text-base">{label}</dt>
                    <dd className="num text-base">
                      <span className="mr-1 text-ink3" aria-hidden="true">
                        {sign}
                      </span>
                      {n}
                    </dd>
                  </Link>
                ))}
              </dl>
              <p className="mt-2.5 text-xs text-ink3">
                {flow.daysToClose == null ? 'Nothing was won in the period.' : `Won leads took ${flow.daysToClose.toFixed(1)} days from first contact, on average.`}
                {seesValue && flow.won ? ` Won value ${fmtMoney(Math.round(flow.wonValue), base)}${foreignWon ? `, converted to ${base}` : ''}.` : ''}
              </p>
            </Card>
          </Band>

          <Band>
            <ChartCard
              title="Why leads were lost"
              sub={`${plural(flow.lost, 'lead')} lost in the period`}
              action={lostStage ? <More to={`/leads?stage=${lostStage.id}`}>Lost leads</More> : undefined}
              empty={d.lost.length === 0}
              emptyTitle="No lead was lost in this period"
              table={{ columns: ['Reason', 'Leads'], rows: d.lost.map((r) => [r.name, r.count]) }}
            >
              <BarList label="Lost reasons" items={d.lost.map((r) => ({ key: r.id ?? 'none', name: r.name, value: r.count, to: lostStage ? `/leads?stage=${lostStage.id}` : undefined }))} />
            </ChartCard>

            <Card pad={false} className="flex min-w-0 flex-col">
              <CardHeader
                className="px-[18px] pt-[18px]"
                title="First reply against the limit"
                sub={`Leads created in the period · the limit is ${fmtWait(live.reply.limitMin)}`}
                action={<More to="/leads?waiting=1">Waiting now</More>}
              />
              {live.reply.created === 0 ? (
                <EmptyState compact title="No leads in this period" />
              ) : (
                <>
                  <div className="flex items-center gap-3 px-[18px] pb-3">
                    <Progress value={live.reply.withinLimit} max={live.reply.created} tone="focus" label={`${live.reply.withinLimit} of ${live.reply.created} answered within the limit`} />
                    <span className="num flex-none text-sm text-ink2">
                      {live.reply.withinLimit} of {live.reply.created} within the limit
                    </span>
                  </div>
                  {live.reply.breached.length === 0 ? (
                    <EmptyState compact icon={CheckCircle2} title="Nobody waited past the limit" />
                  ) : (
                    <div>
                      {live.reply.breached.slice(0, 5).map((b) => (
                        <ListRow key={b.lead.id} className="min-h-12 py-1.5" onClick={() => navigate(`/leads?lead=${b.lead.id}`)}>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-base font-medium">{b.lead.name}</span>
                            <span className="block truncate text-xs text-ink3">{b.lead.ownerId ? v.name(b.lead.ownerId) : 'Nobody owns it'}</span>
                          </span>
                          <Pill tone="bad" icon={TriangleAlert}>
                            {b.waiting ? `Waiting ${fmtWait(b.minutes)}` : `Answered after ${fmtWait(b.minutes)}`}
                          </Pill>
                        </ListRow>
                      ))}
                      {live.reply.breached.length > 5 ? <p className="px-[18px] py-2 text-xs text-ink3">And {live.reply.breached.length - 5} more past the limit.</p> : null}
                    </div>
                  )}
                </>
              )}
            </Card>
          </Band>

          <Band>
            <Card pad={false} className="flex min-w-0 flex-col">
              <CardHeader className="px-[18px] pt-[18px]" title="Follow-ups" sub="Open follow-ups per owner, as of today" action={<More to="/leads/follow-ups">Follow-ups</More>} />
              {live.follow.length === 0 ? (
                <EmptyState compact icon={CheckCircle2} title="No follow-ups are due this week" />
              ) : (
                <Table>
                  <THead>
                    <tr>
                      <Th>Owner</Th>
                      <Th width={96} align="right">
                        Overdue
                      </Th>
                      <Th width={96} align="right">
                        Due today
                      </Th>
                      <Th width={110} align="right">
                        Rest of week
                      </Th>
                    </tr>
                  </THead>
                  <TBody>
                    {live.follow.map((r) => (
                      <Tr key={r.ownerId ?? 'none'} onClick={() => navigate(`/leads/follow-ups${r.overdue ? '/overdue' : ''}?owner=${r.ownerId ?? 'none'}`)}>
                        <Td>
                          <Person v={v} userId={r.ownerId} />
                        </Td>
                        <Td num align="right">
                          {r.overdue ? (
                            <Pill tone="bad" icon={TriangleAlert}>
                              {r.overdue} overdue
                            </Pill>
                          ) : (
                            '0'
                          )}
                        </Td>
                        <Td num align="right">
                          {r.today}
                        </Td>
                        <Td num align="right">
                          {r.week}
                        </Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              )}
            </Card>

            {quotes ? (
              <Card className="flex min-w-0 flex-col">
                <CardHeader title="Quotations" sub="Sent and answered in the period" action={<More to="/leads/quotations?state=sent">Quotations</More>} />
                {quotes.sent + quotes.accepted + quotes.rejected === 0 ? (
                  <EmptyState compact title="No quotation was sent or answered in this period" />
                ) : (
                  <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
                    {(
                      [
                        ['Sent', quotes.sent, quotes.sentValue, '/leads/quotations?state=sent'],
                        ['Accepted', quotes.accepted, quotes.acceptedValue, '/leads/quotations?state=accepted'],
                        ['Declined', quotes.rejected, null, '/leads/quotations?state=rejected'],
                        ['Still waiting', quotes.waiting, null, '/leads/quotations?state=sent'],
                      ] as const
                    ).map(([label, n, value, to]) => (
                      <Link key={label} to={to} className="ui-press -m-1.5 rounded-[8px] p-1.5 hover:bg-bg">
                        <dt className="text-xs text-ink3">{label}</dt>
                        <dd className="num text-2xl font-semibold tracking-[-0.015em]">{n}</dd>
                        {value ? <dd className="num truncate text-xs text-ink2">{value.length ? sayMoney(value, base) : 'No value'}</dd> : null}
                      </Link>
                    ))}
                  </dl>
                )}
                {quotes.acceptRate != null ? <p className="mt-3 text-xs text-ink3">{fmtPct(quotes.acceptRate)} of the quotations answered in the period were accepted. Each currency is totalled on its own.</p> : null}
              </Card>
            ) : null}
          </Band>

          <Card pad={false} className="flex-none">
            <CardHeader className="px-[18px] pt-[18px]" title={d.scope.own ? 'Your period' : 'By salesperson'} sub="Counted by the date that made each lead count: created, won or lost in the period" />
            {live.people.length === 0 ? (
              <EmptyState compact title="Nobody had a lead in this period" />
            ) : (
              <Table>
                <THead>
                  <tr>
                    <Th>Person</Th>
                    <Th width={76} align="right">
                      New
                    </Th>
                    <Th width={76} align="right">
                      Won
                    </Th>
                    <Th width={76} align="right">
                      Lost
                    </Th>
                    <Th width={92} align="right">
                      Win rate
                    </Th>
                    <Th width={92} align="right">
                      Open at the end
                    </Th>
                    <Th width={130} align="right">
                      Overdue follow-ups
                    </Th>
                    <Th width={110} align="right">
                      Late replies
                    </Th>
                    {seesValue ? (
                      <Th width={130} align="right">
                        Won value
                      </Th>
                    ) : null}
                  </tr>
                </THead>
                <TBody>
                  {live.people.map((p) => (
                    <Tr key={p.ownerId ?? 'none'} onClick={() => navigate(leadsIn(range, `owner=${p.ownerId ?? 'none'}`))}>
                      <Td>
                        <Person v={v} userId={p.ownerId} sub={v.member(p.ownerId)?.title} />
                      </Td>
                      <Td num align="right">
                        {p.flow.created}
                      </Td>
                      <Td num align="right">
                        {p.flow.won}
                      </Td>
                      <Td num align="right">
                        {p.flow.lost}
                      </Td>
                      <Td num align="right">
                        {fmtPct(p.flow.winRate)}
                      </Td>
                      <Td num align="right">
                        {p.flow.openAtEnd}
                      </Td>
                      <Td num align="right">
                        {p.overdueFollowUps}
                      </Td>
                      <Td num align="right">
                        {p.breaches}
                      </Td>
                      {seesValue ? (
                        <Td num align="right">
                          {fmtMoney(Math.round(p.flow.wonValue), base)}
                        </Td>
                      ) : null}
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
        </>
      )}
    </DashPage>
  );
}
