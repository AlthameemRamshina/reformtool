/**
 * Client health: a scorecard per client, sorted into "needs a call", "watch" and "fine" by
 * rules that are written on the page.
 *
 * Money appears only for a role that may see it: the retainer's value needs `clients.money`,
 * what is overdue needs `invoices.view`. A rule about invoices applies only for someone who
 * can open them, so a band never gives an overdue invoice away. Pace, carried and waiting
 * are counts of the client's own month, the same for everyone who can see the client.
 */
import { Fragment, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, CheckCircle2, Eye, PhoneCall, TriangleAlert } from 'lucide-react';
import { useView } from '@/data';
import type { RetainerInfo } from '@/data/select';
import { addDays, fmtDate, fmtDayMonth, monthName, plural } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { Card, CardHeader, EmptyState, GroupHeader, Pill, Progress, Table, TBody, Td, Th, THead, Tr, type PillTone } from '@/ui';
import { BAND_LABEL, byManager, clientHealth, HEALTH, renewalsWithin, type Band as HealthBand } from './calc';
import { ChartCard, Timeline } from './charts';
import { Band, ClientName, DashPage, MonthBar, More, NothingToShow, PacePill, Person, Tile, TileRow, useMonth, WaitPill } from './parts';

const SPAN = 90;
const BAND_TONE: Record<HealthBand, PillTone> = { call: 'bad', watch: 'warn', fine: 'ok' };

/**
 * The scorecard's sized columns, in px. With every column on they add up to 794, which leaves
 * "Why" 190 px of a 1280 px window (the card is 984 px wide with the sidebar open). Client is
 * sized too, so it is never the column that gives way; below `whyAtLeast` the table scrolls
 * sideways inside its card instead of squeezing a column to nothing.
 */
const COL = { client: 200, pace: 160, carried: 76, waiting: 116, retainer: 150, overdue: 92, whyAtLeast: 176 } as const;

const SAYS = {
  past: 'Pace and carried-over work are for the month chosen, as it ended. Waiting, retainers and money are as of today.',
  current: 'Pace and carried-over work are for this month so far. Waiting, retainers and money are as of today.',
  future: 'The month chosen has not started: pace reads “Not started”. Waiting, retainers and money are as of today.',
};

function RetainerPill({ info }: { info: RetainerInfo | null }) {
  if (!info) return <span className="text-ink3">No retainer</span>;
  const d = info.daysLeft ?? 0;
  if (info.state === 'lapsed')
    return <Pill tone="bad">Lapsed {plural(-d, 'day')} ago</Pill>;
  if (info.state === 'paused') return <Pill tone="warn">Paused</Pill>;
  if (info.state === 'ended') return <Pill tone="neutral">Ended</Pill>;
  if (info.state === 'upcoming') return <Pill tone="info">Starts {fmtDayMonth(info.retainer.startOn)}</Pill>;
  if (info.retainer.cycle !== 'monthly') return <Pill tone="neutral">One-time</Pill>;
  return <Pill tone={info.renewalDue ? 'warn' : 'ok'}>{d === 0 ? 'Ends today' : `Renews in ${plural(d, 'day')}`}</Pill>;
}

export default function ClientHealth() {
  const v = useView();
  const navigate = useNavigate();
  const state = useMonth();
  const { month, phase } = state;
  const seesClients = v.scope('clients.view') !== 'none';
  const money = v.can('clients.money');
  const invoices = v.scope('invoices.view') !== 'none';
  const partial = v.scope('clients.view') !== 'all';

  const d = useMemo(() => {
    if (!seesClients) return null;
    const rows = clientHealth(v, month, { money, invoices });
    return { rows, managers: byManager(v, rows), renewals: renewalsWithin(v, SPAN) };
  }, [v, seesClients, month, money, invoices]);

  const count = (band: HealthBand) => d?.rows.filter((r) => r.band === band).length ?? 0;
  const lapsed = d?.renewals.filter((r) => r.info.state === 'lapsed').length ?? 0;
  const window = v.tenant.settings.renewalReminderDays;
  const columns = 6 + (invoices ? 1 : 0);
  const scoreMin = COL.client + COL.pace + COL.carried + COL.waiting + COL.retainer + (invoices ? COL.overdue : 0) + COL.whyAtLeast;
  const rules: Array<[HealthBand, string[]]> = [
    [
      'call',
      [
        'the retainer has lapsed',
        'the month is behind an even pace by a tenth of the plan or more',
        `work has waited on them ${HEALTH.waitCall} days or more`,
        `${HEALTH.carriedCall} or more deliverables from earlier months are still open`,
        ...(invoices ? [`an invoice is more than ${HEALTH.overdueCallDays} days overdue`] : []),
      ],
    ],
    [
      'watch',
      [
        `the retainer ends within ${window} days, or is paused`,
        `work has waited on them ${HEALTH.waitWatch} or ${HEALTH.waitCall - 1} days`,
        'anything from an earlier month is still open',
        'a finished month ended short',
        ...(invoices ? ['any invoice is overdue'] : []),
      ],
    ],
    ['fine', ['none of the above']],
  ];

  return (
    <DashPage title="Client health" question="Which clients need a call?" allowed={v.can('dash.clients')}>
      {!d ? (
        <NothingToShow what="clients" />
      ) : d.rows.length === 0 ? (
        <>
          <MonthBar state={state} says={SAYS} />
          <EmptyState title="No clients to score" body={partial ? 'You see the clients you manage or work for, and there are none yet.' : 'Add a client and its plan, and its health shows here.'} />
        </>
      ) : (
        <>
          <MonthBar state={state} says={SAYS} />

          <TileRow label="Clients by band">
            <Tile tone="blush" icon={PhoneCall} label={BAND_LABEL.call} value={count('call')} suffix={`/ ${d.rows.length}`} to="/clients" sub={count('call') ? d.rows.filter((r) => r.band === 'call').slice(0, 3).map((r) => r.client.name).join(', ') : 'Nobody needs a call'} />
            <Tile tone="butter" icon={Eye} label={BAND_LABEL.watch} value={count('watch')} to="/clients" sub={count('watch') ? d.rows.filter((r) => r.band === 'watch').slice(0, 3).map((r) => r.client.name).join(', ') : 'Nothing to watch'} />
            <Tile tone="mint" icon={CheckCircle2} label={BAND_LABEL.fine} value={count('fine')} to="/clients" sub="On pace, answered and covered" />
            <Tile tone="lav" icon={CalendarClock} label={`Renewals in ${SPAN} days`} value={d.renewals.length - lapsed} to={`/clients?renewal=30`} sub={lapsed ? undefined : 'No retainer has lapsed'}>
              {lapsed ? (
                <Pill tone="bad" icon={TriangleAlert}>
                  {lapsed} lapsed
                </Pill>
              ) : null}
            </Tile>
          </TileRow>

          <Card className="flex-none">
            <CardHeader title="How a client is sorted" sub={partial ? 'These are the clients you manage or work for. The first rule that fits decides the band.' : 'The first rule that fits decides the band. The reasons are on each row.'} />
            <dl className="grid grid-cols-3 gap-5">
              {rules.map(([band, list]) => (
                <div key={band}>
                  <dt>
                    <Pill tone={BAND_TONE[band]}>{BAND_LABEL[band]}</Pill>
                  </dt>
                  <dd className="mt-2 text-sm text-ink2">
                    <ul className="flex list-disc flex-col gap-1 pl-4">
                      {list.map((rule) => (
                        <li key={rule}>{rule}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card pad={false} className="flex-none">
            <CardHeader
              className="px-[18px] pt-[18px]"
              title="Scorecard"
              sub={`Pace for ${monthName(month)}${phase === 'current' ? ' so far' : ''}, and work carried in from earlier months that is still open; the rest as of today`}
              action={<More to="/clients">Clients</More>}
            />
            <div className="overflow-x-auto">
              <Table style={{ minWidth: scoreMin }}>
                <THead>
                  <tr>
                    <Th width={COL.client}>Client</Th>
                    <Th width={COL.pace}>Pace</Th>
                    <Th width={COL.carried} align="right" title="From earlier months, still open">
                      Carried in
                    </Th>
                    <Th width={COL.waiting}>Waiting on them</Th>
                    <Th width={COL.retainer}>Retainer</Th>
                    {invoices ? (
                      <Th width={COL.overdue} align="right">
                        Overdue
                      </Th>
                    ) : null}
                    <Th>Why</Th>
                  </tr>
                </THead>
                <TBody>
                  {(['call', 'watch', 'fine'] as const).map((band) => {
                    const list = d.rows.filter((r) => r.band === band);
                    if (!list.length) return null;
                    return (
                      <Fragment key={band}>
                        <tr>
                          <td colSpan={columns} className="p-0">
                            <GroupHeader tone={band === 'call' ? 'bad' : undefined} count={list.length}>
                              {BAND_LABEL[band]}
                            </GroupHeader>
                          </td>
                        </tr>
                        {list.map((r) => (
                          <Tr key={r.client.id} onClick={() => navigate(`/clients/${r.client.id}?tab=deliverables&month=${month}`)}>
                            <Td>
                              <ClientName v={v} clientId={r.client.id} sub={[r.client.status === 'onboarding' ? 'Onboarding' : null, r.client.accountManagerId ? v.name(r.client.accountManagerId) : 'No account manager'].filter(Boolean).join(' · ')} />
                            </Td>
                            <Td>
                              {r.cm && r.cm.pace.planned > 0 ? (
                                <span className="flex flex-col gap-1.5">
                                  <span className="flex items-center justify-between gap-2">
                                    <span className="num flex-none text-sm">
                                      {r.cm.pace.done} / {r.cm.pace.planned}
                                    </span>
                                    <PacePill pace={r.cm.pace} />
                                  </span>
                                  <Progress className="flex-none" value={r.cm.pace.done} max={r.cm.pace.planned} marker={phase === 'current' ? r.cm.pace.elapsed : null} label={`${r.client.name}: ${r.cm.pace.done} of ${r.cm.pace.planned} done`} thin />
                                </span>
                              ) : (
                                <span className="text-ink3">No plan this month</span>
                              )}
                            </Td>
                            <Td num align="right">
                              {r.carriedOpen}
                            </Td>
                            <Td>{r.waitingCount ? <WaitPill days={r.waitingDays} /> : <span className="text-ink3">Nothing</span>}</Td>
                            <Td>
                              <span className="flex flex-col items-start gap-0.5">
                                <RetainerPill info={r.retainer} />
                                {money && r.monthly ? (
                                  <span className="num text-xs text-ink3">
                                    {fmtMoney(r.monthly.amount, r.monthly.currency)}
                                    {r.retainer?.retainer.cycle === 'monthly' ? ' a month' : ''}
                                  </span>
                                ) : null}
                              </span>
                            </Td>
                            {invoices ? (
                              <Td num align="right">
                                {r.overdue ? <span className="font-semibold text-action-ink">{fmtMoney(r.overdue.amount, r.overdue.currency)}</span> : '—'}
                              </Td>
                            ) : null}
                            <Td wrap>
                              <span className="text-sm text-ink2">{r.reasons.length ? r.reasons.join(' · ') : 'Nothing to flag'}</span>
                            </Td>
                          </Tr>
                        ))}
                      </Fragment>
                    );
                  })}
                </TBody>
              </Table>
            </div>
          </Card>

          <Band>
            <ChartCard
              title={`Renewals, next ${SPAN} days`}
              sub="Monthly retainers by the day they end. A lapsed one sits at today."
              action={<More to="/clients?renewal=30">Renewals</More>}
              empty={d.renewals.length === 0}
              emptyTitle={`No retainer ends in the next ${SPAN} days`}
              table={{ columns: ['Client', 'Retainer', 'Ends', 'Days left'], rows: d.renewals.map((r) => [r.client.name, r.info.retainer.name, fmtDate(r.info.retainer.endOn), r.info.daysLeft ?? 0]) }}
            >
              <Timeline
                label="Retainer renewals"
                span={SPAN}
                ticks={[0, 30, 60, 90].map((day) => ({ day, label: day === 0 ? 'Today' : fmtDayMonth(addDays(v.today, day)) }))}
                items={d.renewals.map((r) => ({
                  key: r.client.id,
                  name: r.client.name,
                  day: r.info.daysLeft ?? 0,
                  late: r.info.state === 'lapsed',
                  when: r.info.state === 'lapsed' ? `Lapsed ${plural(-(r.info.daysLeft ?? 0), 'day')} ago` : `${fmtDayMonth(r.info.retainer.endOn)} · ${r.info.daysLeft === 0 ? 'today' : `in ${plural(r.info.daysLeft ?? 0, 'day')}`}`,
                  to: `/clients/${r.client.id}`,
                }))}
              />
            </ChartCard>

            <Card pad={false} className="flex min-w-0 flex-col">
              <CardHeader className="px-[18px] pt-[18px]" title="By account manager" sub={`Their clients by band, and ${monthName(month)}’s deliverables across them`} />
              <div className="overflow-x-auto">
                <Table style={{ minWidth: 432 }}>
                  <THead>
                    <tr>
                      <Th>Account manager</Th>
                      <Th width={60} align="right">
                        Clients
                      </Th>
                      <Th width={90} align="right">
                        Needs a call
                      </Th>
                      <Th width={58} align="right">
                        Watch
                      </Th>
                      <Th width={54} align="right">
                        Fine
                      </Th>
                    </tr>
                  </THead>
                  <TBody>
                    {d.managers.map((mgr) => (
                      <Tr key={mgr.managerId ?? 'none'} onClick={() => navigate(`/clients?manager=${mgr.managerId ?? 'none'}`)}>
                        <Td>
                          <Person v={v} userId={mgr.managerId} sub={mgr.owed > 0 ? `${mgr.done} of ${mgr.owed} done` : `Nothing owed in ${monthName(month)}`} />
                        </Td>
                        <Td num align="right">
                          {mgr.clients}
                        </Td>
                        <Td num align="right">
                          {mgr.call ? <span className="font-semibold text-action-ink">{mgr.call}</span> : '0'}
                        </Td>
                        <Td num align="right">
                          {mgr.watch}
                        </Td>
                        <Td num align="right">
                          {mgr.fine}
                        </Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              </div>
            </Card>
          </Band>
        </>
      )}
    </DashPage>
  );
}
