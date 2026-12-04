/**
 * Team: who has the hours, who is over, and what each person finished.
 *
 * Load, "over today" and who is away are always about now: this week. Finished work, time
 * and reviews follow the month chosen. Only the people whose load this role may see are
 * here; with own scope that is the person themself.
 */
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Gauge, Plane, UserX } from 'lucide-react';
import { useView } from '@/data';
import type { LoadTone } from '@/domain/capacity';
import { dateOfTs, addDays, fmtDuration, fmtRange, fmtWeekdayDate, monthName, plural, startOfWeek, WEEKDAYS_SHORT, weekday } from '@/lib/dates';
import { fmtPct } from '@/lib/money';
import { useOpenTask } from '@/shell/drawers';
import { Banner, Card, CardHeader, EmptyState, ListRow, Meter, Pill, StatStrip } from '@/ui';
import { awayBetween, finishedIn, hoursAgainstEstimates, outputByPerson, overOn, reviewTurnaround, teamMembers, unassignedTasks, weekLoad, type DayCell } from './calc';
import { BarList, ChartCard, HeatGrid, inkStep, LATE, type HeatCell } from './charts';
import { Band, ClientName, DashPage, LoadPill, MonthBar, More, NothingToShow, PARTIAL_LOAD, Person, Tile, TileRow, useMonth } from './parts';

const TONE_FILL: Record<LoadTone, string> = { free: 'var(--color-line2)', fine: inkStep(0.28), tight: inkStep(0.62), over: LATE };
const TONE_WORD: Record<LoadTone, string> = { free: 'Free', fine: 'Fits', tight: 'Tight', over: 'Over' };
const OFF_WORD: Record<DayCell['reason'], string> = { work: '', off: 'Off', holiday: 'Holiday', leave: 'On leave', half_leave: 'Half day', not_here: 'Not here' };

/** "6h", "7.5h": short enough for a cell. */
function hours(minutes: number): string {
  const h = Math.round((minutes / 60) * 10) / 10;
  return `${h}h`;
}

const SAYS = {
  past: 'Load and who is away are this week. Finished work, time and reviews are for the month chosen.',
  current: 'Load and who is away are this week. Finished work, time and reviews are for this month so far.',
  future: 'Load and who is away are this week. Nothing has been finished in a month that has not started.',
};

export default function Team() {
  const v = useView();
  const navigate = useNavigate();
  const openTask = useOpenTask();
  const state = useMonth();
  const { month } = state;
  const partial = v.scope('tasks.view') !== 'all';
  const seesTime = v.scope('time.view') !== 'none';
  const weekStart = startOfWeek(v.today);

  const d = useMemo(() => {
    const members = teamMembers(v);
    if (!members.length) return null;
    const ids = new Set(members.map((m) => m.userId));
    const week = weekLoad(v, members, weekStart);
    return { members, ids, week, over: overOn(week, v.today), away: awayBetween(v, members, v.today, addDays(v.today, 13)), unassigned: unassignedTasks(v) };
  }, [v, weekStart]);
  const m = useMemo(() => {
    if (!d) return null;
    return { finished: finishedIn(v, month), output: outputByPerson(v, month, d.ids), hours: seesTime ? hoursAgainstEstimates(v, month, d.ids) : null, review: reviewTurnaround(v, month) };
  }, [v, d, month, seesTime]);

  const name = monthName(month);
  const onTime = m ? m.finished.filter((t) => t.completedAt && dateOfTs(t.completedAt, v.tz) <= t.dueOn).length : 0;
  const awayToday = d?.away.filter((a) => a.days.some((x) => x.date === v.today)) ?? [];
  const tones = (['over', 'tight', 'fine', 'free'] as const).map((tone) => ({ tone, n: d?.week.filter((r) => r.tone === tone).length ?? 0 }));
  const only = d?.members.length === 1 && d.members[0].userId === v.me;

  const cellOf = (c: DayCell): HeatCell => {
    const day = fmtWeekdayDate(c.date);
    if (c.capacity === 0 && c.load === 0) return { fill: 'var(--color-bg)', text: c.reason === 'off' ? '' : OFF_WORD[c.reason].slice(0, 5), textColor: 'var(--color-ink3)', tip: `${day}: ${OFF_WORD[c.reason] || 'No hours'}` };
    return {
      fill: TONE_FILL[c.tone],
      text: c.load > 0 ? hours(c.load) : '',
      textColor: c.tone === 'over' || c.tone === 'tight' ? '#fff' : 'var(--color-ink)',
      tip: `${day}: ${fmtDuration(c.load)} planned of ${fmtDuration(c.capacity)}${partial && (c.tone === 'fine' || c.tone === 'free') ? '' : ` · ${TONE_WORD[c.tone]}`}${c.reason === 'half_leave' ? ' · half day of leave' : ''}`,
    };
  };

  return (
    <DashPage title="Team" question="Who has the hours, and who is over?" allowed={v.can('dash.team')}>
      {!d || !m ? (
        <NothingToShow what="people’s load" />
      ) : (
        <>
          <MonthBar state={state} says={SAYS} />
          {partial ? (
            <Banner tone="info" title="Load here is from the work you can see">
              {PARTIAL_LOAD} “Over” and “Tight” still hold; nobody is called free. Finished work, unassigned work and reviews on this page are counted from the same tasks.
            </Banner>
          ) : null}

          <TileRow label="Now and this month">
            <Tile
              tone="blush"
              icon={Gauge}
              label="Over capacity today"
              value={d.over.length}
              suffix={`/ ${d.members.length}`}
              sub={d.over.length ? d.over.map((o) => v.name(o.row.member.userId).split(' ')[0]).join(', ') : 'Nobody has more than their hours'}
            />
            <Tile tone="butter" icon={UserX} label="Unassigned work" value={d.unassigned.length} to="/projects?state=unassigned" sub={d.unassigned.length ? 'Someone’s turn, with nobody to do it' : 'Every open task has its person'} />
            <Tile
              tone="mint"
              icon={CheckCircle2}
              label={`Finished in ${name}`}
              value={m.finished.length}
              to={`/projects?month=${month}&state=done`}
              sub={m.finished.length ? `${fmtPct(onTime / m.finished.length)} by the due date` : 'Nothing finished yet'}
            />
            <Tile tone="sky" icon={Plane} label="Away today" value={awayToday.length} to="/hr/leave" sub={awayToday.length ? awayToday.map((a) => v.name(a.userId).split(' ')[0]).join(', ') : 'Nobody is on leave'} />
          </TileRow>

          <ChartCard
            title={only ? 'Your week against your hours' : 'Load against capacity, this week'}
            sub={`${fmtRange({ from: weekStart, to: addDays(weekStart, 6) })} · planned work on each day, of the hours the person has that day`}
            legend={(partial ? (['tight', 'over'] as const) : (['free', 'fine', 'tight', 'over'] as const)).map((tone) => ({ name: TONE_WORD[tone], color: TONE_FILL[tone] }))}
            table={{
              columns: ['Person', ...d.week[0].days.map((c) => fmtWeekdayDate(c.date)), 'Week', 'Capacity', ...(partial ? [] : ['State'])],
              rows: d.week.map((r) => [v.name(r.member.userId), ...r.days.map((c) => (c.capacity === 0 && c.load === 0 ? OFF_WORD[c.reason] || '—' : fmtDuration(c.load))), fmtDuration(r.load), fmtDuration(r.capacity), ...(partial ? [] : [TONE_WORD[r.tone]])]),
            }}
            note={partial ? PARTIAL_LOAD : 'Fits is under 90% of the day’s hours, Tight is from 90%, Over is past them. A step planned for a day now gone sits on today.'}
            className="flex-none"
          >
            {!partial ? (
              <StatStrip
                className="mb-3 border-0 px-0 py-0"
                items={tones.map((t) => ({ label: `${TONE_WORD[t.tone]} this week`, value: t.n, tone: t.tone === 'over' && t.n ? 'bad' : t.tone === 'tight' && t.n ? 'warn' : undefined }))}
              />
            ) : null}
            <HeatGrid
              label="Load against capacity by person and day"
              cellH={24}
              endW={128}
              columns={d.week[0].days.map((c) => ({ key: c.date, top: String(Number(c.date.slice(8, 10))), bottom: WEEKDAYS_SHORT[weekday(c.date)], strong: c.date === v.today }))}
              rows={d.week.map((r) => ({
                key: r.member.userId,
                name: v.name(r.member.userId),
                to: `/projects?state=open&owner=${r.member.userId}`,
                cells: r.days.map(cellOf),
                end: `${fmtDuration(r.load)} / ${fmtDuration(r.capacity)}${partial && (r.tone === 'fine' || r.tone === 'free') ? '' : ` · ${TONE_WORD[r.tone]}`}`,
              }))}
            />
          </ChartCard>

          <Band>
            <Card pad={false} className="flex min-w-0 flex-col">
              <CardHeader className="px-[18px] pt-[18px]" title="Over today" sub="More planned for today than the hours they have, late steps included" />
              {d.over.length === 0 ? (
                <EmptyState compact icon={CheckCircle2} title="Nobody is over today" />
              ) : (
                <div>
                  {d.over.map((o) => (
                    <ListRow key={o.row.member.userId} className="min-h-12 py-1.5" onClick={() => navigate(`/projects?state=open&owner=${o.row.member.userId}`)}>
                      <span className="w-[170px] flex-none">
                        <Person v={v} userId={o.row.member.userId} sub={o.row.member.title} />
                      </span>
                      <Meter value={o.cell.load} max={o.cell.capacity} label={`${v.name(o.row.member.userId)} today: ${fmtDuration(o.cell.load)} of ${fmtDuration(o.cell.capacity)}`} />
                      <span className="num w-[92px] flex-none text-right text-sm text-ink2">
                        {fmtDuration(o.cell.load)} / {fmtDuration(o.cell.capacity)}
                      </span>
                      <LoadPill tone="over" />
                    </ListRow>
                  ))}
                </div>
              )}
            </Card>

            <Card pad={false} className="flex min-w-0 flex-col">
              <CardHeader className="px-[18px] pt-[18px]" title="Away" sub="Approved leave today and in the next two weeks" action={<More to="/hr/leave">Leave</More>} />
              {d.away.length === 0 ? (
                <EmptyState compact title="Nobody is away in the next two weeks" />
              ) : (
                <div>
                  {d.away.slice(0, 6).map((a) => {
                    const first = a.days[0];
                    const last = a.days[a.days.length - 1];
                    const total = a.days.reduce((n, x) => n + x.share, 0);
                    return (
                      <ListRow key={a.userId} className="min-h-12 py-1.5">
                        <span className="min-w-0 flex-1">
                          <Person v={v} userId={a.userId} sub={v.member(a.userId)?.title} />
                        </span>
                        <span className="num flex-none text-sm text-ink2">{first.date === last.date ? fmtWeekdayDate(first.date) : fmtRange({ from: first.date, to: last.date })}</span>
                        <Pill tone={a.days.some((x) => x.date === v.today) ? 'warn' : 'neutral'}>{a.days.some((x) => x.date === v.today) ? 'Away today' : plural(total, 'day')}</Pill>
                      </ListRow>
                    );
                  })}
                  {d.away.length > 6 ? <p className="px-[18px] py-2 text-xs text-ink3">And {d.away.length - 6} more with leave coming up.</p> : null}
                </div>
              )}
            </Card>
          </Band>

          <Band>
            <ChartCard
              title={`Finished in ${name}, by maker`}
              sub="The month’s own deliverables that are done, and carried-in work cleared during it"
              action={<More to={`/projects?month=${month}&state=done`}>Done</More>}
              empty={m.output.length === 0}
              emptyTitle={state.phase === 'future' ? 'This month has not started' : 'Nothing has been finished in this month'}
              table={{ columns: ['Person', 'Finished', 'By the due date', 'On time'], rows: m.output.map((r) => [v.name(r.userId), r.done, r.onTime, fmtPct(r.share)]) }}
              note="Counted for the person who made the piece. The list behind a row also shows finished work they reviewed or helped on."
            >
              <BarList
                label="Finished by maker"
                items={m.output.slice(0, 10).map((r) => ({ key: r.userId, name: v.name(r.userId), value: r.done, note: `${fmtPct(r.share)} on time`, to: `/projects?month=${month}&owner=${r.userId}&state=done` }))}
              />
            </ChartCard>

            {m.hours ? (
              <Card className="flex min-w-0 flex-col">
                <CardHeader title="Time logged against estimates" sub={`On ${name}’s work: what each person logged, of the estimates on the steps they own`} />
                {m.hours.length === 0 ? (
                  <EmptyState compact title="No time is logged or estimated for this month" />
                ) : (
                  <ul className="flex flex-col gap-0.5">
                    {m.hours.slice(0, 10).map((r) => (
                      <li key={r.userId} className="flex h-9 items-center gap-2.5">
                        <span className="w-[150px] flex-none truncate text-base">{v.name(r.userId)}</span>
                        <Meter value={r.loggedMin} max={r.estimateMin} label={`${v.name(r.userId)}: ${fmtDuration(r.loggedMin)} logged of ${fmtDuration(r.estimateMin)} estimated`} thin />
                        <span className="num w-[116px] flex-none text-right text-sm text-ink2">
                          {fmtDuration(r.loggedMin)} / {fmtDuration(r.estimateMin)}
                        </span>
                        <span className="num w-[52px] flex-none text-right text-sm font-semibold">{r.estimateMin > 0 ? fmtPct(r.loggedMin / r.estimateMin) : '—'}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-2.5 text-xs text-ink3">Past 100% the work took longer than it was estimated to. Only the time you may see is counted.</p>
              </Card>
            ) : (
              <Card className="flex min-w-0 flex-col">
                <CardHeader title="Time logged against estimates" />
                <EmptyState compact title="Your role does not see logged time" />
              </Card>
            )}
          </Band>

          <Band>
            <Card className="flex min-w-0 flex-col">
              <CardHeader title="Review turnaround" sub={`Reviews finished in ${name}: from the work arriving to the review being done`} />
              <StatStrip
                className="mb-3 border-0 px-0 py-0"
                items={[
                  { label: 'Reviews finished', value: m.review.reviews },
                  { label: 'Median time in review', value: m.review.medianHours == null ? '—' : fmtDuration(Math.round(m.review.medianHours * 60)) },
                  { label: 'In review now', value: m.review.waiting.length, sub: m.review.waiting.length ? `longest ${plural(m.review.waiting[0].days, 'day')}` : undefined, tone: m.review.waiting[0]?.days >= 3 ? 'warn' : undefined },
                ]}
              />
              {m.review.byReviewer.length === 0 ? (
                <EmptyState compact title="No review was finished in this month" />
              ) : (
                <BarList
                  label="Median time in review by reviewer"
                  items={m.review.byReviewer.slice(0, 6).map((r) => ({
                    key: r.userId,
                    name: v.name(r.userId),
                    value: r.medianHours ?? 0,
                    display: fmtDuration(Math.round((r.medianHours ?? 0) * 60)),
                    note: plural(r.reviews, 'review'),
                    to: `/projects?month=${month}&owner=${r.userId}`,
                  }))}
                />
              )}
            </Card>

            <Card pad={false} className="flex min-w-0 flex-col">
              <CardHeader className="px-[18px] pt-[18px]" title="Unassigned work" sub="Open tasks that are someone’s turn and have nobody to do them" action={<More to="/projects?state=unassigned">Unassigned</More>} />
              {d.unassigned.length === 0 ? (
                <EmptyState compact icon={CheckCircle2} title="Every open task has its person" />
              ) : (
                <div>
                  {d.unassigned.slice(0, 6).map((i) => (
                    <ListRow key={i.task.id} className="min-h-12 py-1.5" onClick={() => openTask(i.task.id)}>
                      <span className="min-w-0 flex-1">
                        <ClientName v={v} clientId={i.task.clientId} sub={i.task.title} />
                      </span>
                      <span className="w-[120px] flex-none truncate text-sm text-ink2">{i.board?.name}</span>
                      <Pill tone={i.due.tone === 'bad' ? 'bad' : i.due.tone === 'warn' ? 'warn' : 'neutral'}>{i.due.label}</Pill>
                    </ListRow>
                  ))}
                  {d.unassigned.length > 6 ? <p className="px-[18px] py-2 text-xs text-ink3">And {d.unassigned.length - 6} more without a person.</p> : null}
                </div>
              )}
            </Card>
          </Band>
        </>
      )}
    </DashPage>
  );
}
