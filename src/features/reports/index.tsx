/**
 * Work reports (`/projects/reports`).
 *
 * Everyone but the owner writes a report for each day they work: the tasks they worked on and
 * for how long, anything that was on no task, and a remark ("My reports"). Whoever reads other
 * people's reports sees them under "Team reports": everyone's for the owner and anyone holding
 * the whole of "See logged time and work reports", and for a lead the people on their boards
 * and the people who report to them. Both read by day, by week or by month, over any period.
 */
import { useMemo, useRef, type ReactNode } from 'react';
import { ClipboardList, Download } from 'lucide-react';
import { useNow, useView, type View } from '@/data';
import { blankDay, dayClock, dayKey, GRAIN_LABEL, GRAINS, lateWords, periodLabel, reportPeriods, type Grain, type ReportDay, type ReportPeriod, type Stamp } from '@/domain/reports';
import { spanMinutes } from '@/domain/spans';
import { liveMinutes, timerState } from '@/domain/timer';
import type { ID, ISODate, Member } from '@/domain/types';
import { eachDay, fmtDayMonth, fmtDuration, fmtLong, fmtRange, fmtTime, fmtWeekdayDate, isISODate, maxDate, minDate, plural } from '@/lib/dates';
import { downloadCSV, toCSV } from '@/lib/util';
import { useQuery, type Query } from '@/shell/params';
import { LeftTimerNotice } from '@/widgets/TaskTimer';
import { Button, Card, CardHeader, Combobox, confirm, DateRangePicker, Dialog, Dot, EmptyState, IconButton, PageHeader, Pagination, Pill, Segmented, Spacer, StatStrip, Table, Tabs, TBody, Td, Th, THead, Toolbar, Tr, usePaged, useSort, Who, type ComboOption } from '@/ui';
import { Composer, StatePill, whenWords } from './Composer';
import { daysFor, expectedOn, filesReports, openKey, rangePatch, readablePeople, readGrain, readOpen, readRange, readsEveryone, REPORT_PRESETS, taskWords, type RangeChoice } from './lib';

type Who_ = 'team' | 'mine';

export default function WorkReports() {
  const v = useView();
  const q = useQuery();
  const people = useMemo(() => readablePeople(v), [v]);
  const files = filesReports(v, v.session.member);
  const reads = people.length > 0;
  const who: Who_ = !files ? 'team' : !reads ? 'mine' : q.get('who') === 'team' ? 'team' : 'mine';

  if (!files && !reads) {
    return (
      <>
        <PageTitle sub="" />
        <EmptyState icon={ClipboardList} title="There is nobody to read reports from yet" body="Each person writes a report of their day here. Once people are added in Settings, what they hand in shows on this page." />
      </>
    );
  }
  return (
    <>
      <PageTitle sub={who === 'mine' ? 'What you worked on, day by day' : readsEveryone(v) ? 'What everyone handed in' : 'The people on your boards, and the people who report to you'} />
      {files && reads ? (
        <Tabs
          aria-label="Whose reports"
          className="mb-4"
          value={who}
          onChange={(w) => q.set({ who: w === 'team' ? 'team' : null, open: null, range: null, from: null, to: null, by: null, role: null, person: null, show: null })}
          tabs={[
            { value: 'mine', label: 'My reports' },
            { value: 'team', label: 'Team reports' },
          ]}
        />
      ) : null}
      {who === 'mine' ? <Mine /> : <Team people={people} />}
    </>
  );
}

function PageTitle({ sub }: { sub: string }) {
  return <PageHeader title="Work reports" sub={sub || undefined} />;
}

// ---------------------------------------------------------------- shared pieces

function usePeriod(q: Query, today: ISODate, fallback: 'this_week' | 'this_month'): { range: RangeChoice; grain: Grain; setRange: (r: RangeChoice) => void; setGrain: (g: Grain) => void } {
  const range = useMemo(() => readRange(q.get, today, fallback), [q, today, fallback]);
  const grain = readGrain(q.get('by'));
  return { range, grain, setRange: (r) => q.set(rangePatch(r, fallback)), setGrain: (g) => q.set({ by: g === 'day' ? null : g }) };
}

function PeriodControls({ p, children }: { p: ReturnType<typeof usePeriod>; children?: ReactNode }) {
  return (
    <Toolbar>
      <DateRangePicker label="Period" value={p.range} onChange={p.setRange} presets={REPORT_PRESETS} />
      <Segmented aria-label="Read the reports by" size="sm" value={p.grain} onChange={p.setGrain} options={GRAINS.map((g) => ({ value: g, label: GRAIN_LABEL[g] }))} />
      {children}
    </Toolbar>
  );
}

/** A day's hours count a timer that is still running, up to the minute they were read: this says so beside them. */
function Timing({ day }: { day: ReportDay }) {
  return day.running ? (
    <Pill tone="ok" dot>
      Timer running
    </Pill>
  ) : null;
}

function HandedIn({ day, tz }: { day: ReportDay; tz: string }) {
  if (day.state === 'submitted' && day.report?.submittedAt) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <span className="num">{whenWords(day.report.submittedAt, tz)}</span>
        {day.lateDays ? <Pill tone="warn">{lateWords(day.lateDays)}</Pill> : null}
        <Timing day={day} />
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Pill tone={day.state === 'draft' ? 'warn' : 'neutral'}>{day.state === 'draft' ? 'Draft' : 'Not handed in'}</Pill>
      <Timing day={day} />
    </span>
  );
}

const dash = (minutes: number) => (minutes > 0 ? fmtDuration(minutes) : '—');

// ---------------------------------------------------------------- my reports

function Mine() {
  const v = useView();
  const q = useQuery();
  const asked = q.get('day');
  const day = isISODate(asked) && asked <= v.today ? asked : v.today;
  const dirtyRef = useRef(false);
  const goDay = async (d: ISODate) => {
    if (d === day || d > v.today) return;
    if (dirtyRef.current && !(await confirm({ title: `Leave ${fmtDayMonth(day)} without saving?`, body: 'The changes you made to this day’s report are not saved yet.', confirmLabel: 'Discard them', danger: true }))) return;
    q.set({ day: d === v.today ? null : d });
  };
  return (
    <div className="flex flex-col gap-4">
      <LeftTimerNotice except={day} />
      <Composer key={day} date={day} onDay={(d) => void goDay(d)} dirtyRef={dirtyRef} />
      <MyHistory current={day} onDay={(d) => void goDay(d)} />
    </div>
  );
}

function MyHistory({ current, onDay }: { current: ISODate; onDay: (d: ISODate) => void }) {
  const v = useView();
  const q = useQuery();
  const p = usePeriod(q, v.today, 'this_month');
  const now = useNow(60_000);
  const mine = useMemo(() => new Set([v.me]), [v.me]);
  const days = useMemo(() => daysFor(v, p.range, mine, now), [v, p.range, mine, now]);
  const periods = useMemo(() => reportPeriods(days, p.grain), [days, p.grain]);
  const handedIn = days.filter((d) => d.state === 'submitted');
  const open = days.length - handedIn.length;
  const dayPages = usePaged(days, 15);
  const periodPages = usePaged(periods, 15);

  return (
    <Card pad={false} aria-label="My reports">
      <CardHeader className="px-[18px] pt-[18px]" title="My reports" sub={`${fmtRange(p.range)} · read ${GRAIN_LABEL[p.grain].toLowerCase()}`} />
      <div className="px-[18px] pb-3">
        <PeriodControls p={p} />
        <StatStrip
          className="mt-3"
          items={[
            { label: 'Reports handed in', value: <span data-testid="mine-in">{handedIn.length}</span>, sub: !handedIn.length ? 'in this period' : handedIn.some((d) => d.lateDays) ? `${handedIn.filter((d) => d.lateDays).length} of them late` : 'all on the day' },
            { label: 'Hours worked', value: dash(days.reduce((n, d) => n + d.minutes, 0)), sub: `${dash(days.reduce((n, d) => n + d.taskMinutes, 0))} on tasks` },
            { label: 'Tasks worked on', value: new Set(days.flatMap((d) => d.lines.map((l) => l.taskId))).size },
            { label: 'Not handed in', value: <span data-testid="mine-out">{open}</span>, tone: open ? 'warn' : undefined, sub: open ? 'days with time or a draft' : 'nothing waiting' },
          ]}
        />
      </div>
      {days.length === 0 ? (
        <EmptyState compact title="No reports in this period" body="Pick another period, or write today’s report above." />
      ) : p.grain === 'day' ? (
        <Table aria-label="My reports by day">
          <THead>
            <tr>
              <Th width={150}>Day</Th>
              <Th width={80} align="right">
                Tasks
              </Th>
              <Th width={110} align="right">
                On tasks
              </Th>
              <Th width={110} align="right">
                Other work
              </Th>
              <Th width={110} align="right">
                Total
              </Th>
              <Th width={230}>Handed in</Th>
              <Th>Remarks</Th>
            </tr>
          </THead>
          <TBody>
            {dayPages.rows.map((d) => (
              <Tr key={d.date} onClick={() => onDay(d.date)} selected={d.date === current}>
                <Td>{fmtWeekdayDate(d.date)}</Td>
                <Td num align="right">
                  {d.tasks}
                </Td>
                <Td num align="right">
                  {dash(d.taskMinutes)}
                </Td>
                <Td num align="right">
                  {dash(d.otherMinutes)}
                </Td>
                <Td num align="right" className="font-semibold">
                  {dash(d.minutes)}
                </Td>
                <Td>
                  <HandedIn day={d} tz={v.tz} />
                </Td>
                <Td className="text-ink2">{d.report?.remarks || '—'}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      ) : (
        <PeriodTable periods={periodPages.rows} v={v} people={false} onOpen={(x) => q.set({ range: null, from: maxDate(x.start, p.range.from), to: minDate(x.end, p.range.to), by: null })} />
      )}
      {days.length ? <Pagination {...(p.grain === 'day' ? dayPages.props : periodPages.props)} noun={p.grain === 'day' ? 'days' : p.grain === 'week' ? 'weeks' : 'months'} /> : null}
    </Card>
  );
}

function PeriodTable({ periods, v, people, onOpen, sort, onSort }: { periods: ReportPeriod[]; v: View; people: boolean; onOpen: (p: ReportPeriod) => void; sort?: ReturnType<typeof useSort>['sort']; onSort?: (key: string) => void }) {
  const th = (key: string) => (sort !== undefined && onSort ? { sortKey: key, sort, onSort } : {});
  return (
    <Table aria-label={people ? 'Team reports by period' : 'My reports by period'}>
      <THead>
        <tr>
          <Th width={220} {...th('date')}>
            {periods[0]?.grain === 'month' ? 'Month' : 'Week'}
          </Th>
          {people ? <Th {...th('person')}>Person</Th> : null}
          {people ? (
            <Th width={200} {...th('role')}>
              Role
            </Th>
          ) : null}
          <Th width={130} align="right" {...th('in')}>
            Handed in
          </Th>
          <Th width={140} align="right" {...th('open')}>
            Not handed in
          </Th>
          <Th width={90} align="right" {...th('tasks')}>
            Tasks
          </Th>
          <Th width={120} align="right" {...th('minutes')}>
            Hours
          </Th>
        </tr>
      </THead>
      <TBody>
        {periods.map((x) => (
          <Tr key={`${x.userId}|${x.start}`} onClick={() => onOpen(x)}>
            <Td>{periodLabel(x.start, x.grain)}</Td>
            {people ? (
              <Td>
                <Who name={v.name(x.userId)} tone={v.user(x.userId)?.tone} sub={v.member(x.userId)?.title} size="sm" />
              </Td>
            ) : null}
            {people ? <Td className="text-ink2">{v.role(v.member(x.userId)?.roleId)?.name ?? '—'}</Td> : null}
            <Td num align="right">
              {plural(x.handedIn, 'day')}
            </Td>
            <Td num align="right" className={x.open ? 'text-action-ink' : 'text-ink3'}>
              {x.open ? plural(x.open, 'day') : 'None'}
            </Td>
            <Td num align="right">
              {x.tasks}
            </Td>
            <Td num align="right" className="font-semibold">
              {dash(x.minutes)}
            </Td>
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}

// ---------------------------------------------------------------- team reports

type Show = 'in' | 'out' | 'all';

function Team({ people }: { people: Member[] }) {
  const v = useView();
  const q = useQuery();
  const p = usePeriod(q, v.today, 'this_week');
  const now = useNow(60_000);
  const roleId = q.get('role');
  const personId = q.get('person');
  const show: Show = q.get('show') === 'out' ? 'out' : q.get('show') === 'all' ? 'all' : 'in';

  const roleOptions = useMemo<ComboOption[]>(() => v.roles.filter((r) => people.some((m) => m.roleId === r.id)).map((r) => ({ value: r.id, label: r.name })), [v, people]);
  const personOptions = useMemo<ComboOption[]>(() => people.filter((m) => !roleId || m.roleId === roleId).map((m) => ({ value: m.userId, label: v.name(m.userId), sub: m.title, tone: v.user(m.userId)?.tone, avatar: true })), [v, people, roleId]);
  const shownPeople = useMemo(() => people.filter((m) => (!roleId || m.roleId === roleId) && (!personId || m.userId === personId)), [people, roleId, personId]);

  // Every day in the period that has something, and every day that was owed a report and has nothing.
  const days = useMemo(() => {
    const ids = new Set(shownPeople.map((m) => m.userId));
    const have = daysFor(v, p.range, ids, now);
    const seen = new Set(have.map((d) => dayKey(d.userId, d.date)));
    // Reports are owed from the first day one was handed in: before that nobody was asked for one.
    const first = v.workReports.reduce<ISODate | null>((min, r) => (r.submittedAt && (!min || r.date < min) ? r.date : min), null);
    const out = [...have];
    if (first) {
      const from = maxDate(p.range.from, first);
      const to = minDate(p.range.to, v.today);
      if (from <= to) for (const date of eachDay(from, to)) for (const m of expectedOn(v, shownPeople, date)) if (!seen.has(dayKey(m.userId, date))) out.push(blankDay(m.userId, date));
    }
    const pos = (userId: ID) => v.role(v.member(userId)?.roleId)?.position ?? 99;
    return out.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : pos(a.userId) - pos(b.userId) || v.name(a.userId).localeCompare(v.name(b.userId))));
  }, [v, p.range, shownPeople, now]);

  const handedIn = days.filter((d) => d.state === 'submitted');
  const notIn = days.filter((d) => d.state !== 'submitted');
  const listed = show === 'in' ? handedIn : show === 'out' ? notIn : days;
  const periods = useMemo(() => reportPeriods(days, p.grain), [days, p.grain]);

  const dayCols = useMemo(
    () => ({
      date: (d: ReportDay) => d.date,
      person: (d: ReportDay) => v.name(d.userId),
      role: (d: ReportDay) => v.role(v.member(d.userId)?.roleId)?.position ?? 99,
      tasks: (d: ReportDay) => d.tasks,
      minutes: (d: ReportDay) => d.minutes,
      at: (d: ReportDay) => d.report?.submittedAt ?? null,
    }),
    [v],
  );
  const periodCols = useMemo(
    () => ({
      date: (x: ReportPeriod) => x.start,
      person: (x: ReportPeriod) => v.name(x.userId),
      role: (x: ReportPeriod) => v.role(v.member(x.userId)?.roleId)?.position ?? 99,
      in: (x: ReportPeriod) => x.handedIn,
      open: (x: ReportPeriod) => x.open,
      tasks: (x: ReportPeriod) => x.tasks,
      minutes: (x: ReportPeriod) => x.minutes,
    }),
    [v],
  );
  const daySort = useSort(listed, dayCols, null);
  const periodSort = useSort(periods, periodCols, null);
  const dayPages = usePaged(daySort.sorted, 25);
  const periodPages = usePaged(periodSort.sorted, 25);

  const opened = readOpen(q.get('open'));
  const openDay = opened ? (days.find((d) => d.userId === opened.userId && d.date === opened.date) ?? null) : null;

  const exportCsv = () => {
    const rows =
      p.grain === 'day'
        ? daySort.sorted.map((d) => ({
            Day: d.date,
            Person: v.name(d.userId),
            Role: v.role(v.member(d.userId)?.roleId)?.name ?? '',
            Tasks: d.tasks,
            'Minutes on tasks': d.taskMinutes,
            'Minutes on other work': d.otherMinutes,
            'Total minutes': d.minutes,
            'By the clock': dayClock(d, v.today, v.tz)
              .stamps.map((s) => `${fmtTime(s.from)} – ${s.to ? fmtTime(s.to) : 'now'} ${stampWords(v, s).title}`)
              .join('; '),
            'Handed in': d.report?.submittedAt ? whenWords(d.report.submittedAt, v.tz) : 'Not handed in',
            Late: d.lateDays ? lateWords(d.lateDays) : '',
            Remarks: d.report?.remarks ?? '',
          }))
        : periodSort.sorted.map((x) => ({
            From: x.start,
            To: x.end,
            Person: v.name(x.userId),
            Role: v.role(v.member(x.userId)?.roleId)?.name ?? '',
            'Days handed in': x.handedIn,
            'Days not handed in': x.open,
            Tasks: x.tasks,
            'Total minutes': x.minutes,
          }));
    downloadCSV(`work-reports-${p.range.from}-to-${p.range.to}`, toCSV(rows));
  };

  const late = handedIn.filter((d) => d.lateDays).length;
  const writers = new Set(handedIn.map((d) => d.userId)).size;
  return (
    <div className="flex flex-col gap-4">
      <PeriodControls p={p}>
        <Combobox variant="chip" label="Role" value={roleId || null} onChange={(r) => q.set({ role: r, person: null })} options={roleOptions} clearable />
        <Combobox variant="chip" label="Person" value={personId || null} onChange={(u) => q.set({ person: u })} options={personOptions} clearable searchable />
        <Spacer />
        {v.can('data.export') ? <IconButton icon={Download} label="Download these reports as a spreadsheet" size="sm" onClick={exportCsv} disabled={days.length === 0} /> : null}
      </PeriodControls>

      <StatStrip
        items={[
          { label: 'Reports handed in', value: <span data-testid="team-in">{handedIn.length}</span>, sub: `${fmtRange(p.range)}` },
          { label: 'Not handed in', value: <span data-testid="team-out">{notIn.length}</span>, tone: notIn.length ? 'bad' : undefined, sub: notIn.length ? 'days owed, or with time and no report' : 'nothing owed' },
          { label: 'Hours reported', value: dash(handedIn.reduce((n, d) => n + d.minutes, 0)), sub: `${dash(handedIn.reduce((n, d) => n + d.taskMinutes, 0))} on tasks` },
          { label: 'People who handed in', value: writers, sub: `of ${plural(shownPeople.filter((m) => m.status === 'active').length, 'person', 'people')}${readsEveryone(v) ? '' : ' you read'}` },
          { label: 'Handed in late', value: late, tone: late ? 'warn' : undefined, sub: late ? 'a day or more after' : 'all on the day' },
        ]}
      />

      <Card pad={false} aria-label="Team reports">
        <div className="flex flex-wrap items-center gap-3 px-[18px] pt-[14px] pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-md font-semibold">{p.grain === 'day' ? 'Reports, day by day' : p.grain === 'week' ? 'Reports, week by week' : 'Reports, month by month'}</h2>
            <p className="text-xs text-ink3">Click a column to sort by date, person, role, hours or when it was handed in.</p>
          </div>
          {p.grain === 'day' ? (
            <Segmented
              aria-label="Which days"
              size="sm"
              value={show}
              onChange={(s) => q.set({ show: s === 'in' ? null : s })}
              options={[
                { value: 'in', label: 'Handed in', count: handedIn.length },
                { value: 'out', label: 'Not handed in', count: notIn.length },
                { value: 'all', label: 'All', count: days.length },
              ]}
            />
          ) : null}
        </div>
        {p.grain === 'day' ? (
          listed.length === 0 ? (
            <EmptyState compact title={show === 'out' ? 'Nothing is owed in this period' : 'No reports handed in for this period'} body={show === 'out' ? 'Everyone who was at work has handed in.' : notIn.length ? `${plural(notIn.length, 'day is', 'days are')} not handed in yet: see “Not handed in”.` : 'Pick another period, or check again at the end of the day.'} />
          ) : (
            <>
              <Table aria-label="Team reports by day">
                <THead>
                  <tr>
                    <Th width={130} sortKey="date" sort={daySort.sort} onSort={daySort.onSort}>
                      Day
                    </Th>
                    <Th sortKey="person" sort={daySort.sort} onSort={daySort.onSort}>
                      Person
                    </Th>
                    <Th width={190} sortKey="role" sort={daySort.sort} onSort={daySort.onSort}>
                      Role
                    </Th>
                    <Th width={80} align="right" sortKey="tasks" sort={daySort.sort} onSort={daySort.onSort}>
                      Tasks
                    </Th>
                    <Th width={100} align="right" sortKey="minutes" sort={daySort.sort} onSort={daySort.onSort}>
                      Hours
                    </Th>
                    <Th width={230} sortKey="at" sort={daySort.sort} onSort={daySort.onSort}>
                      Handed in
                    </Th>
                    <Th>Remarks</Th>
                  </tr>
                </THead>
                <TBody>
                  {dayPages.rows.map((d) => (
                    <Tr key={dayKey(d.userId, d.date)} onClick={() => q.set({ open: openKey(d.userId, d.date) }, { push: true })}>
                      <Td>{fmtWeekdayDate(d.date)}</Td>
                      <Td>
                        <Who name={v.name(d.userId)} tone={v.user(d.userId)?.tone} sub={v.member(d.userId)?.title} size="sm" />
                      </Td>
                      <Td className="text-ink2">{v.role(v.member(d.userId)?.roleId)?.name ?? '—'}</Td>
                      <Td num align="right">
                        {d.tasks}
                      </Td>
                      <Td num align="right" className="font-semibold">
                        {dash(d.minutes)}
                      </Td>
                      <Td>
                        <HandedIn day={d} tz={v.tz} />
                      </Td>
                      <Td className="text-ink2">{d.report?.remarks || '—'}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
              <Pagination {...dayPages.props} noun="reports" />
            </>
          )
        ) : periods.length === 0 ? (
          <EmptyState compact title="No reports in this period" body="Pick another period." />
        ) : (
          <>
            <PeriodTable periods={periodPages.rows} v={v} people sort={periodSort.sort} onSort={periodSort.onSort} onOpen={(x) => q.set({ person: x.userId, range: null, from: maxDate(x.start, p.range.from), to: minDate(x.end, p.range.to), by: null, show: 'all' })} />
            <Pagination {...periodPages.props} noun={p.grain === 'week' ? 'weeks' : 'months'} />
          </>
        )}
      </Card>

      <ReportDialog day={openDay} onClose={() => q.set({ open: null })} />
    </div>
  );
}

// ---------------------------------------------------------------- one report, read

/** What a stretch was spent on, in words: the task, or the other work. */
function stampWords(v: View, s: Stamp): { title: string; sub: string; note: string; color: string | null } {
  if (s.other) return { title: s.other.what, sub: 'Other work, on no task', note: s.other.note, color: null };
  const w = taskWords(v, s.line!.taskId);
  return { title: w.title, sub: w.sub, note: s.line!.note, color: w.task ? (v.board(w.task.boardId)?.color ?? '#ccc') : '#ccc' };
}

/**
 * The day in the order it happened: each stretch with its times and what it went on. A remark
 * is said once, at its entry's first stretch. Shown when anything on the day has a time of day;
 * what has only a length is in the lists under it.
 */
function ByTheClock({ day }: { day: ReportDay }) {
  const v = useView();
  const clock = useMemo(() => dayClock(day, v.today, v.tz), [day, v.today, v.tz]);
  if (!clock.stamps.length) return null;
  const said = new Set<string>();
  return (
    <>
      <section className="flex flex-col gap-1.5">
        <div className="h-sec">By the clock</div>
        <ol aria-label="The day by the clock" className="flex flex-col rounded-kcard border border-line">
          {clock.stamps.map((s, i) => {
            const w = stampWords(v, s);
            const id = s.line?.id ?? s.other!.id;
            const first = !said.has(id);
            said.add(id);
            return (
              <li key={`${id}-${i}`} className="flex items-start gap-3 border-b border-line2 px-3 py-2.5 last:border-b-0">
                <span className="num w-[152px] flex-none pt-px text-sm font-semibold">
                  {fmtTime(s.from)} – {s.to ? fmtTime(s.to) : 'now'}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {w.color ? <Dot color={w.color} size={7} /> : null}
                    <span className="truncate font-medium">{w.title}</span>
                  </div>
                  <div className="text-xs text-ink3">{w.sub}</div>
                  {first && w.note ? <div className="mt-1 text-sm text-ink2">{w.note}</div> : null}
                </div>
                {s.to ? (
                  <span className="num flex-none text-sm text-ink2">{fmtDuration(spanMinutes({ from: s.from, to: s.to }))}</span>
                ) : (
                  <Pill tone="ok" dot>
                    Timer running
                  </Pill>
                )}
              </li>
            );
          })}
        </ol>
        {clock.loose.length ? <p className="text-xs text-ink3">{clock.loose.length === 1 ? 'One more entry has' : `${clock.loose.length} more entries have`} a length and no time of day: the full list is below.</p> : null}
      </section>
      {/* The lists under it are the same day added up, entry by entry. */}
      <div className="h-sec -mb-2">The day in all</div>
    </>
  );
}

function ReportDialog({ day, onClose }: { day: ReportDay | null; onClose: () => void }) {
  const v = useView();
  const q = useQuery();
  const now = useNow(60_000);
  if (!day) return null;
  const m = v.member(day.userId);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={`${v.name(day.userId)} · ${fmtLong(day.date)}`}
      description={[m?.title, v.role(m?.roleId)?.name].filter(Boolean).join(' · ')}
      footer={
        <Button variant="dark" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <StatePill day={day} tz={v.tz} />
          <Spacer />
          <span className="text-sm text-ink2">
            <span className="num text-lg font-semibold text-ink" data-testid="read-total">
              {fmtDuration(day.minutes)}
            </span>{' '}
            · {plural(day.tasks, 'task')}
            {day.other.length ? ` · ${day.other.length} other` : ''}
          </span>
        </div>
        {day.state !== 'submitted' ? <p className="text-sm text-ink2">{day.lines.length ? 'Not handed in. This is the time logged on tasks for the day so far.' : 'Nothing was handed in for this day, and no time was logged.'}</p> : null}
        <ByTheClock day={day} />
        {day.lines.length ? (
          <ul aria-label="Tasks worked on" className="flex flex-col rounded-kcard border border-line">
            {day.lines.map((l) => {
              const w = taskWords(v, l.taskId);
              const timer = timerState(l, v.today);
              return (
                <li key={l.id} className="flex items-start gap-3 border-b border-line2 px-3 py-2.5 last:border-b-0">
                  <Dot color={w.task ? (v.board(w.task.boardId)?.color ?? '#ccc') : '#ccc'} className="mt-1.5" />
                  <div className="min-w-0 flex-1">
                    {w.task ? (
                      <button type="button" className="max-w-full truncate text-left font-medium underline-offset-2 hover:underline" onClick={() => q.set({ open: null, task: l.taskId }, { push: true })}>
                        {w.title}
                      </button>
                    ) : (
                      <div className="font-medium text-ink2">{w.title}</div>
                    )}
                    <div className="text-xs text-ink3">{w.sub}</div>
                    {l.note ? <div className="mt-1 text-sm text-ink2">{l.note}</div> : null}
                  </div>
                  {timer === 'running' ? (
                    <Pill tone="ok" dot>
                      Timer running
                    </Pill>
                  ) : timer === 'paused' ? (
                    <Pill tone="warn">Paused</Pill>
                  ) : timer === 'left' ? (
                    <Pill tone="warn">Left running · counted to midnight</Pill>
                  ) : null}
                  <span className="num flex-none font-semibold">{fmtDuration(liveMinutes(l, now, v.tz))}</span>
                </li>
              );
            })}
          </ul>
        ) : null}
        {day.other.length ? (
          <ul aria-label="Other work" className="flex flex-col rounded-kcard border border-line">
            {day.other.map((o) => (
              <li key={o.id} className="flex items-start gap-3 border-b border-line2 px-3 py-2.5 last:border-b-0">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{o.what}</div>
                  <div className="text-xs text-ink3">Other work, on no task</div>
                  {o.note ? <div className="mt-1 text-sm text-ink2">{o.note}</div> : null}
                </div>
                <span className="num flex-none font-semibold">{fmtDuration(o.minutes)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {day.report?.remarks ? (
          <div>
            <div className="h-sec mb-1">Remarks</div>
            <p className="text-sm whitespace-pre-wrap">{day.report.remarks}</p>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
