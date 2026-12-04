/**
 * Attendance: who is in today, and how the month has gone.
 *
 * Every status comes from the attendance rules (`attendanceDays`, `summarize`): a late mark,
 * a half day, loss of pay and a missed check-out are never worked out here. Only the people
 * this role may see are counted; with own scope the page is about the person themself.
 */
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, CheckCircle2, Clock, Home, LogIn, Plane, UserRoundX } from 'lucide-react';
import { useNow, useView } from '@/data';
import { leaveDaysIn } from '@/domain/leave';
import { fmtLong, fmtMonth, fmtRange, fmtTime, fmtWeekdayDate, monthName, plural, WEEKDAYS_SHORT, weekday } from '@/lib/dates';
import { sortBy } from '@/lib/util';
import { Card, CardHeader, EmptyState, ListRow, Pill, StatStrip, Table, TBody, Td, Th, THead, Tr } from '@/ui';
import { attendanceGrid, attendancePeople, attendanceToday, averageCheckIn, clockOf, dayTotals, leaveTakenByType, leaveWaiting, MARK_LABEL, markOf, type DayMark, type TodayRow } from './calc';
import { BarList, ChartCard, HeatGrid, LATE, StackedColumns, type HeatCell } from './charts';
import { Band, DashPage, MonthBar, More, NothingToShow, Person, Tile, TileRow, useMonth } from './parts';

/**
 * Present, late, on leave, absent. Checked with the palette validator on a white surface
 * (lightness band, chroma floor, colour-blind separation, contrast). "Late" follows the
 * tenant's action colour, as late does everywhere; the default brand's crimson is the one
 * that was validated. Every use also carries a legend, a letter or words.
 */
const PRESENT = '#12885B';
const LEAVE = '#2E8FB8';
const ABSENT = '#6B3A8C';
const FILL: Record<DayMark, string> = { present: PRESENT, late: LATE, leave: LEAVE, absent: ABSENT, off: 'var(--color-line2)', holiday: 'var(--color-line2)', pending: 'var(--color-butter)', none: 'var(--color-bg)' };
const LETTER: Record<DayMark, string> = { present: '', late: 'L', leave: 'Lv', absent: 'A', off: '', holiday: 'H', pending: '?', none: '' };

const SAYS = {
  past: 'Today is at the top. Below it, this month is over: the figures are how it ended.',
  current: 'Today is at the top. Below it, the month so far: days still to come are not counted.',
  future: 'Today is at the top. The month chosen has not started, so it has nothing to count yet.',
};

function names(v: { name: (id: string) => string }, rows: TodayRow[]): string {
  const first = rows.slice(0, 3).map((r) => v.name(r.userId).split(' ')[0]);
  return rows.length > 3 ? `${first.join(', ')} +${rows.length - 3}` : first.join(', ');
}

export default function Attendance() {
  const v = useView();
  const now = useNow(60_000);
  const navigate = useNavigate();
  const state = useMonth();
  const { month, phase } = state;

  const members = useMemo(() => attendancePeople(v), [v]);
  const today = useMemo(() => attendanceToday(v, members, now), [v, members, now]);
  const d = useMemo(() => {
    const grid = attendanceGrid(v, members, month, now);
    return { grid, totals: dayTotals(grid, month, v.today), avgIn: averageCheckIn(grid, v.today), leave: leaveTakenByType(grid, v.today) };
  }, [v, members, month, now]);
  const waiting = useMemo(() => leaveWaiting(v), [v]);

  const only = members.length === 1 && members[0].userId === v.me;
  const dayLink = `/hr/attendance?view=day&date=${v.today}`;
  const monthLink = `/hr/attendance?view=month&month=${month}`;
  const expected = today.in.length + today.notIn.length + today.leave.length;
  const sum = (pick: (s: (typeof d.grid)[number]['summary']) => number) => d.grid.reduce((n, r) => n + pick(r.summary), 0);
  const counted = d.totals.some((t) => !t.future && !t.closed);
  const people = sortBy(d.grid, { by: (r) => r.summary.lop, desc: true }, { by: (r) => r.summary.late, desc: true }, (r) => v.name(r.member.userId));

  const cellOf = (row: (typeof d.grid)[number], i: number): HeatCell => {
    const r = row.days[i];
    const mark = markOf(r);
    const day = fmtWeekdayDate(r.date);
    const detail =
      mark === 'present' || mark === 'late'
        ? `${r.status === 'half_day' ? 'Half day' : MARK_LABEL[mark]}${r.inTime ? `, in at ${fmtTime(r.inTime)}` : ''}${r.late ? `, ${r.lateMin} min late` : ''}${r.mode === 'home' ? ', from home' : ''}${r.missedOut ? ', no check-out' : ''}`
        : mark === 'leave'
          ? `${r.leave?.name ?? 'Leave'}${r.leave?.half ? ', half day' : ''}`
          : mark === 'holiday'
            ? (r.holiday ?? 'Holiday')
            : mark === 'none'
              ? r.date > v.today
                ? 'Not yet'
                : v.tenant.settings.attendanceFrom && r.date < v.tenant.settings.attendanceFrom
                  ? 'Not counted'
                  : 'Not employed'
              : MARK_LABEL[mark];
    return { fill: FILL[mark], text: LETTER[mark], textColor: mark === 'pending' || mark === 'holiday' ? 'var(--color-ink2)' : '#fff', tip: `${day}: ${detail}`, to: mark === 'none' ? undefined : `/hr/attendance?view=day&date=${r.date}` };
  };

  return (
    <DashPage title="Attendance" question="Who is in, and how has the month gone?" allowed={v.can('dash.attendance')}>
      {members.length === 0 ? (
        <NothingToShow what="attendance" />
      ) : (
        <>
          <MonthBar state={state} says={SAYS} />

          <TileRow label={`Today, ${fmtLong(v.today)}`}>
            <Tile tone="mint" icon={LogIn} label="In today" value={today.in.length} suffix={`/ ${expected}`} to={dayLink} sub={today.in.length ? names(v, today.in) : expected ? 'Nobody has checked in yet' : 'Not a working day'} />
            <Tile tone="blush" icon={Clock} label="Late" value={today.late.length} to={dayLink} sub={today.late.length ? names(v, today.late) : 'Nobody came in late'} />
            <Tile tone="sky" icon={Home} label="Working from home" value={today.home.length} to={dayLink} sub={today.home.length ? names(v, today.home) : 'Everyone in is at the office'} />
            <Tile tone="lav" icon={Plane} label="On leave" value={today.leave.length} to={dayLink} sub={today.leave.length ? names(v, today.leave) : 'Nobody is on leave'} />
            <Tile tone="butter" icon={UserRoundX} label="Not in yet" value={today.notIn.length} to={dayLink} sub={today.notIn.length ? names(v, today.notIn) : 'Everyone expected is accounted for'} />
          </TileRow>

          {phase === 'future' || !counted ? (
            <EmptyState icon={CalendarClock} title={`${fmtMonth(month)} has nothing to count yet`} body="Attendance is counted from the days that have passed. Pick this month or an earlier one." />
          ) : (
            <>
              <StatStrip
                className="flex-none"
                items={[
                  { label: 'Average check-in', value: d.avgIn == null ? '—' : clockOf(d.avgIn), sub: `in ${monthName(month)}${phase === 'current' ? ' so far' : ''}` },
                  { label: 'Late marks', value: sum((s) => s.late), tone: sum((s) => s.late) ? 'bad' : undefined, sub: `across ${plural(d.grid.filter((r) => r.summary.late > 0).length, 'person', 'people')}` },
                  { label: 'Days absent', value: sum((s) => s.absent), sub: 'no check-in and no leave' },
                  { label: 'Missed check-outs', value: sum((s) => s.missedOut), tone: sum((s) => s.missedOut) ? 'warn' : undefined, sub: 'checked in, never out' },
                  { label: 'Loss-of-pay days', value: sum((s) => s.lop), sub: 'absences, unpaid leave, half days, late penalty' },
                ]}
              />

              <ChartCard
                className="flex-none"
                title={`Each day of ${monthName(month)}`}
                sub={only ? 'Your days: in on time, in late, on leave or absent' : 'People per day: in on time, in late, on leave or absent. A person is in exactly one.'}
                action={<More to={monthLink}>Month view</More>}
                legend={[
                  { name: 'Present', color: PRESENT },
                  { name: 'Late', color: LATE },
                  { name: 'On leave', color: LEAVE },
                  { name: 'Absent', color: ABSENT },
                ]}
                table={{
                  columns: ['Day', 'Present', 'Late', 'On leave', 'Absent'],
                  rows: d.totals.filter((t) => !t.future && !t.closed).map((t) => [fmtWeekdayDate(t.date), t.present, t.late, t.leave, t.absent]),
                }}
              >
                <StackedColumns
                  label={`Attendance by day in ${fmtMonth(month)}`}
                  h={210}
                  totalLabel="Expected"
                  today={phase === 'current' ? d.totals.findIndex((t) => t.date === v.today) : null}
                  series={[
                    { name: 'Present', color: PRESENT },
                    { name: 'Late', color: LATE },
                    { name: 'On leave', color: LEAVE },
                    { name: 'Absent', color: ABSENT },
                  ]}
                  columns={d.totals.map((t) => ({
                    key: t.date,
                    label: fmtWeekdayDate(t.date),
                    tick: String(Number(t.date.slice(8, 10))),
                    values: [t.present, t.late, t.leave, t.absent],
                    quiet: t.future ? 'Not yet' : t.closed ? 'Weekly off or holiday' : undefined,
                    to: t.future ? undefined : `/hr/attendance?view=day&date=${t.date}`,
                  }))}
                />
              </ChartCard>

              <ChartCard
                className="flex-none"
                title={only ? 'Your month, day by day' : 'Person by day'}
                sub="L is late, A is absent, Lv is leave, H is a holiday, ? is not in yet today. Grey is a weekly off."
                action={<More to={monthLink}>Month view</More>}
                legend={[
                  { name: 'Present', color: PRESENT },
                  { name: 'Late', color: LATE, letter: 'L' },
                  { name: 'On leave', color: LEAVE, letter: 'Lv' },
                  { name: 'Absent', color: ABSENT, letter: 'A' },
                ]}
                table={{
                  columns: ['Person', 'Present', 'Late marks', 'Absent', 'Leave', 'Missed check-outs', 'Average check-in', 'Loss of pay'],
                  rows: people.map((r) => [v.name(r.member.userId), r.summary.present, r.summary.late, r.summary.absent, r.summary.leavePaid + r.summary.leaveUnpaid, r.summary.missedOut, r.avgInMin == null ? '—' : clockOf(r.avgInMin), r.summary.lop]),
                }}
              >
                <HeatGrid
                  label={`Attendance by person and day in ${fmtMonth(month)}`}
                  endW={112}
                  columns={d.totals.map((t) => ({ key: t.date, top: String(Number(t.date.slice(8, 10))), bottom: WEEKDAYS_SHORT[weekday(t.date)].slice(0, 1), strong: t.date === v.today }))}
                  rows={d.grid.map((r) => ({
                    key: r.member.userId,
                    name: v.name(r.member.userId),
                    to: `/hr/people/${r.member.userId}`,
                    cells: r.days.map((_, i) => cellOf(r, i)),
                    end: `${r.summary.late} late · ${r.summary.lop} LOP`,
                  }))}
                />
              </ChartCard>

              <Card pad={false} className="flex-none">
                <CardHeader
                  className="px-[18px] pt-[18px]"
                  title="Late marks and loss of pay"
                  sub={`${monthName(month)}${phase === 'current' ? ' so far' : ''}, most loss of pay first${v.tenant.settings.latePenalty ? ` · every ${v.tenant.settings.latePenalty.every} late marks cost ${plural(v.tenant.settings.latePenalty.lopDays, 'day')} of pay` : ''}`}
                  action={<More to={monthLink}>Month view</More>}
                />
                <Table>
                  <THead>
                    <tr>
                      <Th>Person</Th>
                      <Th width={90} align="right">
                        Present
                      </Th>
                      <Th width={100} align="right">
                        Late marks
                      </Th>
                      <Th width={86} align="right">
                        Absent
                      </Th>
                      <Th width={86} align="right">
                        Leave
                      </Th>
                      <Th width={130} align="right">
                        Missed check-outs
                      </Th>
                      <Th width={130} align="right">
                        Average check-in
                      </Th>
                      <Th width={110} align="right">
                        Loss of pay
                      </Th>
                    </tr>
                  </THead>
                  <TBody>
                    {people.map((r) => (
                      <Tr key={r.member.userId} onClick={() => navigate(`/hr/people/${r.member.userId}`)}>
                        <Td>
                          <Person v={v} userId={r.member.userId} sub={r.member.title} />
                        </Td>
                        <Td num align="right">
                          {r.summary.present} / {r.summary.workingDays}
                        </Td>
                        <Td num align="right">
                          {r.summary.late ? <span className="font-semibold text-action-ink">{r.summary.late} late</span> : '0'}
                        </Td>
                        <Td num align="right">
                          {r.summary.absent}
                        </Td>
                        <Td num align="right">
                          {r.summary.leavePaid + r.summary.leaveUnpaid}
                        </Td>
                        <Td num align="right">
                          {r.summary.missedOut}
                        </Td>
                        <Td num align="right">
                          {r.avgInMin == null ? '—' : clockOf(r.avgInMin)}
                        </Td>
                        <Td num align="right">
                          {r.summary.lop ? plural(r.summary.lop, 'day') : '0'}
                        </Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              </Card>
            </>
          )}

          <Band>
            <ChartCard
              title={`Leave taken in ${monthName(month)}`}
              sub="Approved leave on days that have passed, in days, by type"
              action={<More to="/hr/leave">Leave</More>}
              empty={d.leave.length === 0}
              emptyTitle="No leave was taken in this month"
              table={{ columns: ['Type', 'Days', 'People'], rows: d.leave.map((l) => [l.name, l.days, l.people]) }}
            >
              <BarList label="Leave taken by type" items={d.leave.map((l) => ({ key: l.typeId, name: l.name, value: l.days, display: String(l.days), note: plural(l.people, 'person', 'people'), color: LEAVE, to: '/hr/leave' }))} />
            </ChartCard>

            <Card pad={false} className="flex min-w-0 flex-col">
              <CardHeader
                className="px-[18px] pt-[18px]"
                title="Leave waiting for approval"
                sub={waiting.requests.length ? `${plural(waiting.requests.length, 'request')} waiting · ${waiting.mine.length} for you to decide` : 'Requests nobody has answered yet'}
                action={<More to="/hr/leave?tab=approvals">Approvals</More>}
              />
              {waiting.requests.length === 0 ? (
                <EmptyState compact icon={CheckCircle2} title="No leave request is waiting" />
              ) : (
                <div>
                  {waiting.requests.slice(0, 6).map((r) => {
                    const days = leaveDaysIn(r, v.isWorkingFor(r.userId));
                    return (
                      <ListRow key={r.id} className="min-h-12 py-1.5" onClick={() => navigate('/hr/leave?tab=approvals')}>
                        <span className="min-w-0 flex-1">
                          <Person v={v} userId={r.userId} sub={`${v.leaveType(r.typeId)?.name ?? 'Leave'} · ${fmtRange({ from: r.from, to: r.to })}`} />
                        </span>
                        <span className="num flex-none text-sm text-ink2">{plural(days, 'day')}</span>
                        <Pill tone={waiting.mine.includes(r) ? 'warn' : 'neutral'}>{waiting.mine.includes(r) ? 'Yours to decide' : 'Waiting'}</Pill>
                      </ListRow>
                    );
                  })}
                  {waiting.requests.length > 6 ? <p className="px-[18px] py-2 text-xs text-ink3">And {waiting.requests.length - 6} more waiting.</p> : null}
                </div>
              )}
            </Card>
          </Band>
        </>
      )}
    </DashPage>
  );
}
