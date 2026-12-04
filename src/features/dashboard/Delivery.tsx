/**
 * Delivery: will we deliver what we promised this month?
 *
 * The month on show decides how the page reads. A month that is over shows how it ended
 * and where the work it did not deliver went. The month that is running shows where it
 * stands against an even pace today. A month to come shows only what is planned.
 * Work carried in from earlier months is always beside the month's own promise, never in it.
 *
 * Every count is the client's whole month, the same for everyone who can see the client
 * (it is added up from `v.ledger`). The rows that are listed, and anything that names a
 * person, are only the tasks this role may open, and the page says how many it left out.
 */
import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, Clock, FilePlus2, Hourglass, Layers, ListChecks, TriangleAlert, XCircle } from 'lucide-react';
import { useView } from '@/data';
import { agencyMonth } from '@/data/select';
import { fmtDate, fmtMonth, monthName, plural } from '@/lib/dates';
import { fmtPct } from '@/lib/money';
import { useQuery } from '@/shell/params';
import { useOpenTask } from '@/shell/drawers';
import { Banner, Card, CardHeader, Combobox, Dot, EmptyState, ListRow, Pill, Progress, StatStrip, Table, TBody, Td, Th, THead, Tr } from '@/ui';
import { boardsMonth, carriedIn, clientRows, deliveryCurve, lateByPerson, lateNow, lateTasks, monthEndResult, monthForBoard, onTimeHistory, ownRows, sittingByKind, waitingNow, waitingOnClients } from './calc';
import { BarList, ChartCard, INK, LATE, LineChart } from './charts';
import { Band, ClientName, DashPage, MonthBar, More, NothingToShow, PacePill, Tile, TileRow, useMonth, WaitPill } from './parts';

const EVEN = 'var(--color-ink3)';

export default function Delivery() {
  const v = useView();
  const q = useQuery();
  const navigate = useNavigate();
  const openTask = useOpenTask();
  const state = useMonth();
  const { month, phase } = state;
  const seesWork = v.scope('tasks.view') !== 'none';
  const boardId = v.board(q.get('board'))?.id ?? '';

  const d = useMemo(() => {
    if (!seesWork) return null;
    const whole = agencyMonth(v, month);
    const board = boardId || undefined;
    const am = board ? monthForBoard(v, whole, board) : whole;
    // Rows to list and anything about people: the tasks this role may open.
    const open = board ? v.tasks.filter((t) => t.boardId === board) : v.tasks;
    return {
      am,
      boardChoices: boardsMonth(v, whole),
      boards: boardsMonth(v, am, board),
      curve: deliveryCurve(v, am, board),
      clients: clientRows(v, am, board),
      carry: carriedIn(v, month, board),
      sitting: sittingByKind(v, ownRows(v, am, board)),
      waiting: waitingNow(v, board),
      waitingRows: waitingOnClients(v, open),
      late: lateNow(v, board),
      latePeople: lateByPerson(v, lateTasks(v, open)),
      extras: am.clients.flatMap((c) => c.extras),
      history: board ? [] : onTimeHistory(v, month),
      end: monthEndResult(v, am, board),
      hidden: am.clients.reduce((n, c) => n + c.hidden, 0),
    };
  }, [v, seesWork, month, boardId]);

  const clientLink = (id: string) => (v.scope('clients.view') !== 'none' ? `/clients/${id}?tab=deliverables&month=${month}` : `/projects?month=${month}&client=${id}`);
  // Dropped work has no stage, so it is on no kanban: a link to it asks for the list.
  const with_ = (extra: string) => `/projects?month=${month}${boardId ? `&board=${boardId}` : ''}${extra ? `&${extra}` : ''}`;
  const name = monthName(month);

  return (
    <DashPage title="Delivery" question="Will we deliver what we promised this month?" allowed={v.can('dash.delivery')}>
      {!d ? (
        <NothingToShow what="tasks" />
      ) : (
        <>
          <MonthBar state={state}>
            <Combobox
              variant="chip"
              label="Board"
              clearable
              value={boardId || null}
              onChange={(id) => q.set({ board: id })}
              options={v.activeBoards.filter((b) => d.boardChoices.some((x) => x.board.id === b.id) || b.id === boardId).map((b) => ({ value: b.id, label: b.name, dot: b.color }))}
            />
          </MonthBar>
          {d.hidden > 0 ? (
            <Banner tone="info" title="The counts are each client’s whole month">
              {plural(d.hidden, 'task')} counted here {d.hidden === 1 ? 'is' : 'are'} on boards you are not on. The figures include them; the task lists, and who has what, show only the tasks you can open.
              {v.scope('clients.view') !== 'all' ? ' Only the clients you can see are counted.' : ''}
            </Banner>
          ) : v.scope('clients.view') !== 'all' ? (
            <Banner tone="info" title="These are the clients you can see">
              Each one’s month is counted whole. Clients you do not manage or work for are not in these figures.
            </Banner>
          ) : null}

          {d.am.book.planned === 0 && d.carry.summary.total === 0 && d.am.extrasBook.planned === 0 ? (
            <EmptyState
              title={`Nothing is planned for ${fmtMonth(month)}`}
              body={phase === 'future' ? 'A month’s tasks are made from each client’s plan on the 1st, or from the client’s page before that.' : 'No client had a plan, an extra or carried-over work in this month.'}
              action={
                v.scope('clients.view') !== 'none' ? (
                  <Link to="/clients/plans" className="text-base font-semibold underline">
                    Open the plans
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <>
              {phase === 'current' ? (
                <TileRow label={`${name} so far`}>
                  <Tile tone="lav" icon={CheckCircle2} label="Done of the plan" value={d.am.pace.done} suffix={`/ ${d.am.pace.planned}`} to={with_('state=done')} sub={`An even pace would be ${Math.round(d.am.pace.expected)} by today`}>
                    <PacePill pace={d.am.pace} />
                  </Tile>
                  <Tile tone="blush" icon={Clock} label="Late right now" value={d.late.count} to={with_('state=late')} sub={d.late.count ? 'Open and past the due date, any month' : 'Nothing is late'} />
                  <Tile
                    tone="butter"
                    icon={Hourglass}
                    label="Waiting on clients"
                    value={d.waiting.count}
                    to={with_('state=waiting')}
                    sub={d.waiting.count ? `Longest wait: ${plural(d.waiting.longest, 'day')}` : 'Nothing is with a client'}
                  />
                  <Tile
                    tone="peach"
                    icon={Layers}
                    label="Carried in, still open"
                    value={d.carry.summary.stillOpen}
                    to={with_('state=carried')}
                    sub={d.carry.summary.total ? `Of ${d.carry.summary.total} carried in: ${d.carry.summary.cleared} cleared, ${d.carry.summary.dropped} dropped` : 'Nothing came in from earlier months'}
                  />
                </TileRow>
              ) : phase === 'past' ? (
                <TileRow label={`How ${name} ended`}>
                  <Tile
                    tone="lav"
                    icon={CheckCircle2}
                    label="Delivered in the month"
                    value={d.end.book.done}
                    suffix={`/ ${d.end.pace.planned}`}
                    to={with_('state=done')}
                    sub={d.end.pace.planned ? `${fmtPct(d.end.book.done / d.end.pace.planned)} on time` : 'Nothing was owed'}
                  >
                    <PacePill pace={d.end.pace} />
                  </Tile>
                  <Tile tone="butter" icon={Clock} label="Delivered after it ended" value={d.end.book.doneLate} to={with_('state=done')} sub={d.end.book.doneLate ? 'Finished in a later month' : 'Nothing was finished late'} />
                  <Tile tone="blush" icon={TriangleAlert} label="Still open today" value={d.end.stillOpen} to={with_('state=open')} sub={d.end.stillOpen ? 'Carried into the months after' : 'Nothing is left open'} />
                  <Tile tone="plain" icon={XCircle} label="Dropped" value={d.end.dropped} to={with_('state=dropped&view=list')} sub={d.end.dropped ? 'Cancelled, with a reason on each' : 'Nothing was dropped'} />
                </TileRow>
              ) : (
                <TileRow label={`Planned for ${name}`}>
                  <Tile tone="lav" icon={ListChecks} label="Planned" value={d.am.book.planned} to={with_('')} sub={`Across ${plural(d.am.clients.filter((c) => c.book.planned > 0).length, 'client')}`} />
                  <Tile tone="mint" icon={CheckCircle2} label="Made into tasks" value={d.am.book.planned - d.am.book.notCreated} to={with_('')} sub="Already on the boards" />
                  <Tile tone="butter" icon={FilePlus2} label="Not made yet" value={d.am.book.notCreated} to="/clients/plans" sub={d.am.book.notCreated ? 'Created on the 1st, or from the plan' : 'Every unit has its task'} />
                  <Tile tone="plain" icon={Layers} label="Boards with work" value={d.boards.length} to={with_('')} sub="By the plan" />
                </TileRow>
              )}

              <Band>
                <ChartCard
                  title={phase === 'future' ? 'Planned by board' : 'Plan against done, by board'}
                  sub={phase === 'current' ? 'The tick is where an even pace would be today' : phase === 'past' ? 'Delivered inside the month, of what was owed' : 'What each board is to deliver'}
                  empty={d.boards.length === 0}
                  emptyTitle="No board has planned work in this month"
                  table={{ columns: ['Board', 'Done in the month', 'Owed', 'Late now', 'Pace'], rows: d.boards.map((b) => [b.board.name, b.pace.done, b.pace.planned, b.late, b.pace.label]) }}
                >
                  <ul className="flex flex-col gap-1">
                    {d.boards.map((b) => (
                      <li key={b.board.id}>
                        <Link to={`/projects/board/${b.board.slug}?month=${month}`} className="ui-press -mx-2 flex h-9 items-center gap-2.5 rounded-[8px] px-2 hover:bg-bg">
                          <span className="flex w-[124px] flex-none items-center gap-1.5 text-base">
                            <Dot color={b.board.color} />
                            <span className="truncate">{b.board.name}</span>
                          </span>
                          <Progress
                            value={b.pace.done}
                            max={b.pace.planned}
                            color={b.board.color}
                            track={b.board.tint}
                            marker={phase === 'current' ? b.pace.elapsed : null}
                            label={`${b.board.name}: ${b.pace.done} of ${b.pace.planned} done`}
                          />
                          <span className="num w-[58px] flex-none text-right text-sm text-ink2">
                            {b.pace.done} / {b.pace.planned}
                          </span>
                          <span className="flex w-[92px] flex-none justify-end">
                            <PacePill pace={b.pace} />
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </ChartCard>

                {phase === 'future' ? (
                  <ChartCard
                    title="Planned by client"
                    sub={`What each client is owed in ${name}`}
                    empty={d.clients.length === 0}
                    table={{ columns: ['Client', 'Planned'], rows: d.clients.map((r) => [r.cm.client.name, r.cm.book.planned]) }}
                  >
                    <BarList
                      label="Planned by client"
                      items={[...d.clients].sort((a, b) => b.cm.book.planned - a.cm.book.planned).map((r) => ({ key: r.cm.client.id, name: r.cm.client.name, value: r.cm.book.planned, to: clientLink(r.cm.client.id) }))}
                    />
                  </ChartCard>
                ) : (
                  <ChartCard
                    title={phase === 'current' ? 'Pace this month' : `How ${name} ran`}
                    sub="Deliverables finished, running total, against an even pace to the plan"
                    legend={[
                      { name: 'Done', color: INK, line: true },
                      { name: 'Even pace', color: EVEN, line: true },
                    ]}
                    empty={d.curve.planned === 0}
                    emptyTitle="Nothing was planned, so there is no pace to draw"
                    table={{
                      columns: ['Day', 'Done so far', 'Even pace'],
                      rows: d.curve.even.map((e, i) => [fmtDate(`${month}-${String(i + 1).padStart(2, '0')}`), d.curve.done[i] ?? '—', Math.round(e)]),
                    }}
                  >
                    <LineChart
                      label={`Deliverables finished in ${fmtMonth(month)} against an even pace`}
                      series={[
                        { name: 'Even pace', values: d.curve.even, color: EVEN, quiet: true, endLabel: `Plan ${d.curve.planned}` },
                        { name: 'Done', values: d.curve.even.map((_, i) => d.curve.done[i] ?? null), color: INK, area: true, endLabel: d.curve.done.length === d.curve.even.length ? `${d.curve.done[d.curve.done.length - 1] ?? 0} done` : undefined },
                      ]}
                      labels={d.curve.even.map((_, i) => fmtDate(`${month}-${String(i + 1).padStart(2, '0')}`).replace(/ \d{4}$/, ''))}
                      axisLabels={d.curve.even.map((_, i) => String(i + 1))}
                      today={d.curve.todayIndex}
                      yMax={d.curve.planned}
                      format={(n) => String(Math.round(n))}
                    />
                  </ChartCard>
                )}
              </Band>

              <Card pad={false} className="flex-none">
                <CardHeader
                  className="px-[18px] pt-[18px]"
                  title="By client"
                  sub={phase === 'future' ? 'What each client is owed' : 'Worst first: behind, then short, then by how far the pace trails'}
                  action={v.scope('clients.view') !== 'none' ? <More to="/clients">Clients</More> : undefined}
                />
                {d.clients.length === 0 ? (
                  <EmptyState compact title="No client has work in this month" />
                ) : (
                  <div className="overflow-x-auto">
                    {/* The sized columns add up to 722 px, so the client keeps 262 px of a 1280 px window (984 px with the sidebar open). */}
                    <Table style={{ minWidth: 922 }}>
                      <THead>
                        <tr>
                          <Th>Client</Th>
                          <Th width={72} align="right">
                            Planned
                          </Th>
                          <Th width={170}>Done of what is owed</Th>
                          <Th width={64} align="right">
                            Late
                          </Th>
                          <Th width={72} align="right">
                            Dropped
                          </Th>
                          <Th width={110} align="right">
                            Carried in, open
                          </Th>
                          <Th width={116}>With the client</Th>
                          <Th width={118}>Pace</Th>
                        </tr>
                      </THead>
                      <TBody>
                        {d.clients.map((r) => (
                          <Tr key={r.cm.client.id} onClick={() => navigate(clientLink(r.cm.client.id))}>
                            <Td>
                              <ClientName v={v} clientId={r.cm.client.id} sub={[r.cm.partial ? 'Part of the month covered' : null, r.cm.client.accountManagerId ? v.name(r.cm.client.accountManagerId) : 'No account manager'].filter(Boolean).join(' · ')} />
                            </Td>
                            <Td num align="right">
                              {r.cm.book.planned}
                            </Td>
                            <Td>
                              <span className="flex items-center gap-2">
                                <Progress value={r.cm.pace.done} max={r.cm.pace.planned} marker={phase === 'current' ? r.cm.pace.elapsed : null} label={`${r.cm.client.name}: ${r.cm.pace.done} of ${r.cm.pace.planned} done`} thin />
                                <span className="num w-[48px] flex-none text-right text-sm">
                                  {r.cm.pace.done} / {r.cm.pace.planned}
                                </span>
                              </span>
                            </Td>
                            <Td num align="right">
                              {r.late ? <span className="font-semibold text-action-ink">{r.late} late</span> : '0'}
                            </Td>
                            <Td num align="right">
                              {r.cm.book.dropped}
                            </Td>
                            <Td num align="right">
                              {r.carriedOpen}
                            </Td>
                            <Td>{r.waiting ? <WaitPill days={r.longestWait} /> : <span className="text-ink3">Nothing</span>}</Td>
                            <Td>
                              <PacePill pace={r.cm.pace} />
                            </Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  </div>
                )}
              </Card>

              {phase !== 'future' ? (
                <Band>
                  <Card className="flex min-w-0 flex-col">
                    <CardHeader
                      title={`Carried into ${name}`}
                      sub="Work of earlier months that was still open when this one began, and what became of it. Internal work is counted too."
                      action={<More to={with_('state=carried')}>Carried in</More>}
                    />
                    {d.carry.summary.total === 0 ? (
                      <EmptyState compact icon={CheckCircle2} title="Nothing was carried in" body="Every earlier month was finished or closed before this one began." />
                    ) : (
                      <>
                        <StatStrip
                          className="mb-3 border-0 px-0 py-0"
                          items={[
                            { label: 'Carried in', value: d.carry.summary.total },
                            { label: 'Cleared in the month', value: d.carry.summary.cleared, tone: 'ok' },
                            { label: 'Dropped', value: d.carry.summary.dropped },
                            { label: phase === 'current' ? 'Still open' : 'Still open at the end', value: d.carry.summary.stillOpen, tone: d.carry.summary.stillOpen ? 'bad' : undefined },
                          ]}
                        />
                        <BarList
                          label="Carried in, by the month it was promised for"
                          labelWidth={118}
                          items={d.carry.byMonth.map((c) => ({ key: c.fromMonth, name: `From ${fmtMonth(c.fromMonth)}`, value: c.total, note: `${c.stillOpen} still open`, to: with_('state=carried') }))}
                        />
                        {d.carry.hidden ? (
                          <p className="mt-2 text-xs text-ink3">
                            {d.carry.hidden} of these {d.carry.hidden === 1 ? 'is' : 'are'} on boards you are not on, so the list behind this card is shorter.
                          </p>
                        ) : null}
                      </>
                    )}
                  </Card>

                  {phase === 'past' ? (
                    <ChartCard
                      title={`Where ${name}’s unfinished work went`}
                      sub={`${d.end.book.planned - d.end.book.done} of ${d.end.book.planned} planned were not delivered inside the month`}
                      empty={d.end.book.planned - d.end.book.done === 0}
                      emptyTitle="Everything planned was delivered inside the month"
                      table={{
                        columns: ['What became of it', 'Deliverables'],
                        rows: [...d.end.finishedLater.map((f) => [`Finished in ${fmtMonth(f.month)}`, f.count]), ['Still open today', d.end.stillOpen], ['Dropped', d.end.dropped], ['Never made into a task', d.end.neverCreated]],
                      }}
                      note="Planned = delivered in the month + finished later + still open + dropped + never made."
                    >
                      <BarList
                        label="What became of the unfinished work"
                        labelWidth={170}
                        items={[
                          ...d.end.finishedLater.map((f) => ({ key: f.month, name: `Finished in ${fmtMonth(f.month)}`, value: f.count, to: with_('state=done') })),
                          { key: 'open', name: 'Still open today', value: d.end.stillOpen, color: LATE, to: with_('state=open') },
                          { key: 'dropped', name: 'Dropped', value: d.end.dropped, color: EVEN, to: with_('state=dropped&view=list') },
                          { key: 'never', name: 'Never made into a task', value: d.end.neverCreated, color: EVEN, to: '/clients/plans' },
                        ].filter((i) => i.value > 0)}
                      />
                    </ChartCard>
                  ) : (
                    <ChartCard
                      title="Where the month’s open work is sitting"
                      sub={`Open deliverables of ${name}, by the kind of stage they are in`}
                      action={<More to={with_('state=open')}>Open work</More>}
                      empty={d.sitting.every((s) => s.count === 0)}
                      emptyTitle="Nothing of this month is open"
                      table={{ columns: ['Stage', 'Open'], rows: d.sitting.map((s) => [s.label, s.count]) }}
                    >
                      <BarList label="Open work by stage" labelWidth={132} items={d.sitting.map((s) => ({ key: s.kind, name: s.label, value: s.count, to: with_(s.kind === 'client' ? 'state=waiting' : 'state=open') }))} />
                    </ChartCard>
                  )}
                </Band>
              ) : null}

              {phase === 'current' ? (
                <>
                  <Band>
                    <ChartCard
                      title="Late work, by board"
                      sub="Open and past its due date today, whichever month it was for"
                      action={<More to={with_('state=late')}>Late work</More>}
                      empty={d.late.byBoard.length === 0}
                      emptyTitle="Nothing is late"
                      table={{ columns: ['Board', 'Late', 'Oldest, days'], rows: d.late.byBoard.map((g) => [v.board(g.key)?.name ?? 'Board', g.count, g.oldest]) }}
                    >
                      <BarList
                        label="Late work by board"
                        items={d.late.byBoard.map((g) => ({
                          key: g.key,
                          name: v.board(g.key)?.name ?? 'Board',
                          value: g.count,
                          color: LATE,
                          note: `oldest ${g.oldest}d`,
                          to: `/projects?month=${month}&board=${g.key}&state=late`,
                        }))}
                      />
                    </ChartCard>
                    <ChartCard
                      title="Late work, by whose turn it is"
                      sub="The person the task is waiting on today"
                      empty={d.latePeople.length === 0}
                      emptyTitle={d.late.hidden ? 'None of the late work is on your boards' : 'Nothing is late'}
                      note={d.late.hidden ? `${plural(d.late.hidden, 'late task')} on boards you are not on ${d.late.hidden === 1 ? 'is' : 'are'} not in this chart: who has them is not yours to see.` : undefined}
                      table={{ columns: ['Person', 'Late', 'Oldest, days'], rows: d.latePeople.map((g) => [g.key ? v.name(g.key) : 'Nobody assigned', g.count, g.oldest]) }}
                    >
                      <BarList
                        label="Late work by person"
                        items={d.latePeople.slice(0, 8).map((g) => ({
                          key: g.key || 'none',
                          name: g.key ? v.name(g.key) : 'Nobody assigned',
                          value: g.count,
                          color: LATE,
                          note: `oldest ${g.oldest}d`,
                          to: with_(`state=late&owner=${g.key || 'none'}`),
                        }))}
                      />
                    </ChartCard>
                  </Band>

                  <Card pad={false} className="flex-none">
                    <CardHeader className="px-[18px] pt-[18px]" title="Waiting longest on clients" sub="Sent for approval and not answered yet" action={v.scope('clients.view') !== 'none' ? <More to="/clients/approvals">Approvals</More> : undefined} />
                    {d.waiting.count === 0 ? (
                      <EmptyState compact icon={CheckCircle2} title="Nothing is waiting on a client" />
                    ) : (
                      <div>
                        {d.waitingRows.slice(0, 6).map((w) => (
                          <ListRow key={w.task.id} className="min-h-12 py-1.5" onClick={() => openTask(w.task.id)}>
                            <span className="min-w-0 flex-1">
                              <ClientName v={v} clientId={w.task.clientId} sub={w.task.title} />
                            </span>
                            <span className="w-[150px] flex-none truncate text-sm text-ink2">{v.board(w.task.boardId)?.name}</span>
                            <WaitPill days={w.days} />
                          </ListRow>
                        ))}
                        {d.waitingRows.length > 6 ? <p className="px-[18px] py-2 text-xs text-ink3">And {d.waitingRows.length - 6} more waiting on clients.</p> : null}
                        {d.waiting.hidden ? (
                          <p className="px-[18px] py-2 text-xs text-ink3">
                            {d.waiting.hidden} more {d.waiting.hidden === 1 ? 'is' : 'are'} on boards you are not on.
                          </p>
                        ) : null}
                      </div>
                    )}
                  </Card>
                </>
              ) : null}

              <Band>
                <Card pad={false} className="flex min-w-0 flex-col">
                  <CardHeader
                    className="px-[18px] pt-[18px]"
                    title="Extras, outside the plan"
                    sub={`${plural(d.am.extrasBook.planned, 'task')} for ${name} that no plan line promised: ${d.am.extrasBook.delivered} done, ${d.am.extrasBook.open} open`}
                    action={<More to={with_('origin=extra')}>Extras</More>}
                  />
                  {d.am.extrasBook.planned === 0 ? (
                    <EmptyState compact title="No extras in this month" body="Everything on the boards came from a client’s plan." />
                  ) : (
                    <div>
                      {d.extras.slice(0, 5).map((t) => (
                        <ListRow key={t.id} className="min-h-12 py-1.5" onClick={() => openTask(t.id)} done={!!t.completedAt}>
                          <span className="min-w-0 flex-1">
                            <ClientName v={v} clientId={t.clientId} sub={t.title} />
                          </span>
                          <Pill tone={t.cancelledAt ? 'neutral' : t.completedAt ? 'ok' : 'info'}>{t.cancelledAt ? 'Dropped' : t.completedAt ? 'Done' : 'Open'}</Pill>
                        </ListRow>
                      ))}
                      {d.extras.length > 5 ? <p className="px-[18px] py-2 text-xs text-ink3">And {d.extras.length - 5} more extras.</p> : null}
                      {d.am.extrasBook.planned > d.extras.length ? (
                        <p className="px-[18px] py-2 text-xs text-ink3">
                          {d.am.extrasBook.planned - d.extras.length} more {d.am.extrasBook.planned - d.extras.length === 1 ? 'is' : 'are'} on boards you are not on.
                        </p>
                      ) : null}
                    </div>
                  )}
                </Card>

                {boardId ? null : (
                  <ChartCard
                    title="Delivered on time, the last finished months"
                    sub="Delivered inside its own month, of what was owed. Up to three months, where work was on the boards."
                    empty={d.history.every((h) => h.owed === 0)}
                    emptyTitle="No finished month has work on record yet"
                    table={{ columns: ['Month', 'On time', 'Delivered in the month', 'Owed', 'Delivered late'], rows: d.history.map((h) => [fmtMonth(h.month), fmtPct(h.rate), h.done, h.owed, h.doneLate]) }}
                  >
                    <BarList
                      label="On-time rate by month"
                      max={1}
                      labelWidth={118}
                      items={d.history.map((h) => ({ key: h.month, name: fmtMonth(h.month), value: h.rate ?? 0, display: fmtPct(h.rate), note: `${h.done} of ${h.owed}`, to: `/dashboard/delivery?month=${h.month}` }))}
                    />
                  </ChartCard>
                )}
              </Band>
            </>
          )}
        </>
      )}
    </DashPage>
  );
}
