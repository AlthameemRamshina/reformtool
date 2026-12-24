/**
 * /hr/attendance
 *
 *   (no view)      my attendance: today's check-in and my month
 *   ?view=day      everyone the viewer may see, on one day (&date=)
 *   ?view=month    people × days for a month (&month=), with the totals the accountant needs
 *
 * The day and month views need team or all scope on `attendance.view`; a correction needs
 * `attendance.manage`. Every status and total comes from `attendanceDays` / `attendanceMonth`.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CalendarCheck, ChevronLeft, ChevronRight, ClipboardPen, Download, LogIn, LogOut, Users } from 'lucide-react';
import { useAct, useNow, useView, type View } from '@/data';
import { checkIn, checkOut } from '@/data/actions';
import { attendanceDays, attendanceMonth } from '@/data/select';
import { canSeeAttendance } from '@/domain/access';
import type { AttendanceSummary, DayRecord } from '@/domain/attendance';
import type { ISODate, Member, MonthKey, TS } from '@/domain/types';
import { addDays, fmtDate, fmtDuration, fmtLong, fmtMonth, fmtTime, fmtWeekdayDate, isISODate, isMonthKey, monthKey, parts, weekday, WEEKDAYS_SHORT } from '@/lib/dates';
import { cn, matches } from '@/lib/util';
import { fmtClock } from '@/lib/when';
import { useQuery, type Query } from '@/shell/params';
import { Banner, Button, buttonClass, Card, Combobox, DateInput, EmptyState, IconButton, Input, MonthPicker, NoAccess, PageHeader, Pill, SearchInput, Segmented, Spacer, Table, Tabs, TBody, Td, Th, THead, Toolbar, Tr, useSort } from '@/ui';
import { correctionRefusal, DayDialog, employedIn, PersonMonth, type DayRef } from './AttendanceMonth';
import { CorrectionsInbox, MyCorrections, RequestCorrectionDialog, waitingCorrections } from './Corrections';
import { byName, dayWords, daysWord, distanceWords, exportCsv, inTeam, num, PersonLink, resolveTeam, teamOf, teamOptions, whereAmI, type CsvRow, type DayWords } from './common';

type AttView = 'me' | 'day' | 'month' | 'requests';

export function AttendancePage() {
  const v = useView();
  const q = useQuery();
  const scope = v.scope('attendance.view');
  const wide = scope === 'team' || scope === 'all';
  const raw = q.get('view');
  // Requests to correct a day are answered by whoever corrects attendance.
  const answers = wide && v.can('attendance.manage');
  const view: AttView = raw === 'day' || raw === 'month' ? raw : raw === 'requests' && answers ? 'requests' : 'me';

  if (scope === 'none') {
    return (
      <>
        <PageHeader title="Attendance" />
        <NoAccess what="attendance" />
      </>
    );
  }
  if (view !== 'me' && !wide) {
    return (
      <>
        <PageHeader title="Attendance" />
        <NoAccess
          what="other people’s attendance"
          body="Your role shows you your own attendance."
          action={
            <Link to="/hr/attendance" className={buttonClass({ variant: 'dark' })}>
              My attendance
            </Link>
          }
        />
      </>
    );
  }

  const tabs = wide ? (
    <Tabs<AttView>
      aria-label="Attendance views"
      value={view}
      onChange={(t) => q.set({ view: t === 'me' ? null : t, date: null, show: null, q: null, team: null })}
      tabs={[
        { value: 'me', label: 'My attendance', icon: CalendarCheck },
        { value: 'day', label: scope === 'team' ? 'My team today' : 'Everyone, by day', icon: Users },
        { value: 'month', label: 'Month', icon: CalendarCheck },
        ...(answers ? [{ value: 'requests' as const, label: 'Corrections', icon: ClipboardPen, count: waitingCorrections(v) || undefined }] : []),
      ]}
    />
  ) : null;

  if (view === 'requests') return <RequestsView tabs={tabs} />;
  if (view === 'day') return <DayView tabs={tabs} />;
  if (view === 'month') return <MonthView tabs={tabs} />;
  return <MyAttendance tabs={tabs} />;
}

function monthParam(q: Query, v: View): MonthKey {
  const m = q.get('month');
  return isMonthKey(m) ? m : v.month;
}

// ---------------------------------------------------------------- mine

function MyAttendance({ tabs }: { tabs: ReactNode }) {
  const v = useView();
  const q = useQuery();
  const month = monthParam(q, v);
  const [asking, setAsking] = useState(false);
  // The owner corrects their own days directly; everyone else asks.
  const asks = !(v.can('attendance.manage') && v.session.role.system === 'owner');
  return (
    <>
      <PageHeader
        title="Attendance"
        sub="Your check-ins, and what each month adds up to"
        actions={
          asks ? (
            <Button icon={ClipboardPen} onClick={() => setAsking(true)}>
              Ask for a correction
            </Button>
          ) : null
        }
      />
      {tabs}
      <TodayCard />
      <MyCorrections />
      <PersonMonth userId={v.me} month={month} onMonth={(m) => q.set({ month: m === v.month ? null : m })} />
      <RequestCorrectionDialog open={asking} onOpenChange={setAsking} />
    </>
  );
}

/** Everyone's requests to have a day corrected, for whoever answers them. A row opens the day itself. */
function RequestsView({ tabs }: { tabs: ReactNode }) {
  const [open, setOpen] = useState<DayRef | null>(null);
  return (
    <>
      <PageHeader title="Attendance" sub="Days people have asked to have corrected" />
      {tabs}
      <CorrectionsInbox onOpenDay={(userId, date) => setOpen({ userId, date })} />
      <DayDialog day={open} onClose={() => setOpen(null)} />
    </>
  );
}

/** Today's check-in and check-out, with where and a note. */
function TodayCard() {
  const v = useView();
  const now = useNow();
  const run = useAct();
  const [mode, setMode] = useState<'office' | 'home'>('office');
  const [note, setNote] = useState('');
  const me = v.session.member;
  const d = attendanceDays(v, v.me, v.today, v.today, now)[0] as DayRecord | undefined;
  const rec = v.attendance.find((a) => a.userId === v.me && a.date === v.today) ?? null;
  const onLeave = (v.away.get(v.me)?.get(v.today) ?? 0) >= 1;
  const shift = d?.shift ?? null;
  const grace = v.shiftOf(v.me)?.graceMin ?? 0;

  const inNow = async () => {
    const at = await whereAmI();
    const ok = await run(() => checkIn({ mode, ...at, note }), mode === 'home' ? 'Checked in, working from home' : 'Checked in');
    if (ok) setNote('');
  };
  const outNow = async () => {
    const at = await whereAmI();
    await run(() => checkOut(at), 'Checked out');
  };

  let body: ReactNode;
  if (me.joinedOn > v.today) {
    body = <p className="text-base text-ink2">Your joining date, {fmtDate(me.joinedOn)}, has not arrived yet. Check-in opens that morning.</p>;
  } else if (!rec && onLeave) {
    body = (
      <p className="text-base text-ink2">
        You are on approved leave today. If you are working after all,{' '}
        <Link to="/hr/leave" className="font-semibold text-ink underline underline-offset-2">
          cancel the leave
        </Link>{' '}
        first.
      </p>
    );
  } else if (!rec) {
    body = (
      <div className="flex flex-col gap-3">
        <p className="text-base text-ink2">
          {shift && !d?.holiday
            ? `Your shift today is ${fmtTime(shift.start)} to ${fmtTime(shift.end)}${grace > 0 ? `, with ${grace} minutes’ grace` : ''}.`
            : d?.holiday
              ? `Today is a holiday (${d.holiday}). A check-in counts as an extra day worked.`
              : 'Today is a weekly off for you. A check-in counts as an extra day worked.'}
        </p>
        <div className="flex flex-wrap items-center gap-2.5">
          <Segmented<'office' | 'home'>
            aria-label="Where you are working today"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'office', label: 'At the office' },
              { value: 'home', label: 'Working from home' },
            ]}
          />
          <Input aria-label="A note for today" value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note for today (optional)" className="w-[280px]" maxLength={160} />
          <Button variant="primary" icon={LogIn} onClick={inNow} loading={run.pending}>
            {mode === 'home' ? 'Check in from home' : 'Check in at the office'}
          </Button>
        </div>
      </div>
    );
  } else if (!rec.out) {
    body = (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-base text-ink2">
          In since <b className="font-semibold text-ink">{fmtClock(rec.in.at, v.tz)}</b>
          {rec.mode === 'home' ? ', working from home' : ''}
          {d?.late ? `, late by ${fmtDuration(d.lateMin)}` : ''}
          {d?.away && rec.in.distanceM != null ? `, ${distanceWords(rec.in.distanceM)}` : ''}.{rec.note ? ` “${rec.note}”` : ''}
        </p>
        <span className="flex-1" />
        <Button variant="primary" icon={LogOut} onClick={outNow} loading={run.pending}>
          Check out now
        </Button>
      </div>
    );
  } else {
    body = (
      <p className="text-base text-ink2">
        <b className="num font-semibold text-ink">
          {fmtClock(rec.in.at, v.tz)} – {fmtClock(rec.out.at, v.tz)}
        </b>
        {d?.workedMin != null ? ` · ${fmtDuration(d.workedMin)} worked` : ''}
        {rec.mode === 'home' ? ' · from home' : ''}. Today is recorded; whoever manages attendance can correct it if it is wrong.
      </p>
    );
  }

  const w = d ? dayWords(d, me) : null;
  return (
    <Card>
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-md font-semibold">Today · {fmtLong(v.today)}</h2>
        {w?.label ? <Pill tone={w.tone}>{w.label}</Pill> : null}
      </div>
      {body}
    </Card>
  );
}

// ---------------------------------------------------------------- one day, everyone

type Show = 'all' | 'in' | 'late' | 'not_in' | 'leave' | 'home' | 'out';

interface DayRow {
  m: Member;
  name: string;
  d: DayRecord;
  w: DayWords;
  /** The last day they worked before this one, when it has no check-out. */
  missedBefore: ISODate | null;
  is: Record<Exclude<Show, 'all'>, boolean>;
}

/** The people whose attendance this viewer may see, who have a seat (an invitation is not one yet). */
function visiblePeople(v: View): Member[] {
  return byName(
    v,
    v.members.filter((m) => m.status !== 'invited' && canSeeAttendance(v.access, m.userId)),
  );
}

function dayRows(v: View, date: ISODate, now: TS): DayRow[] {
  const out: DayRow[] = [];
  for (const m of visiblePeople(v)) {
    const d = attendanceDays(v, m.userId, date, date, now)[0] as DayRecord | undefined;
    if (!d || d.status === 'na') continue;
    const worked = attendanceDays(v, m.userId, addDays(date, -7), addDays(date, -1), now).filter((x) => x.inAt != null);
    const prev = worked[worked.length - 1];
    const absentNow = !d.inAt && (d.status === 'pending' || d.status === 'absent' || d.status === 'half_leave');
    out.push({
      m,
      name: v.name(m.userId),
      d,
      w: dayWords(d, m),
      missedBefore: prev?.missedOut ? prev.date : null,
      is: { in: d.inAt != null, late: d.late, not_in: absentNow, leave: d.status === 'leave' || d.status === 'half_leave' || d.leave != null, home: d.inAt != null && d.mode === 'home', out: d.outAt != null },
    });
  }
  return out;
}

function DayView({ tabs }: { tabs: ReactNode }) {
  const v = useView();
  const q = useQuery();
  const now = useNow();
  const [open, setOpen] = useState<DayRef | null>(null);
  const rawDate = q.get('date');
  const date = isISODate(rawDate) && rawDate <= v.today ? rawDate : v.today;
  const isToday = date === v.today;
  const team = resolveTeam(v, q.get('team'));
  const search = q.get('q');
  const rawShow = q.get('show');
  const show: Show = (['in', 'late', 'not_in', 'leave', 'home', 'out'] as const).find((s) => s === rawShow) ?? 'all';
  const canExport = v.can('data.export');

  const all = useMemo(() => dayRows(v, date, now), [v, date, now]);
  const scoped = all.filter((r) => inTeam(r.m, team) && (matches(r.name, search) || matches(r.m.title, search)));
  const rows = show === 'all' ? scoped : scoped.filter((r) => r.is[show]);
  const count = (k: Exclude<Show, 'all'>) => scoped.filter((r) => r.is[k]).length;
  const missed = scoped.filter((r) => r.missedBefore != null);
  const holiday = v.holidays.find((h) => h.date === date);
  const { sorted, sort, onSort } = useSort(rows, { name: (r) => r.name, status: (r) => r.w.label, in: (r) => r.d.inTime, out: (r) => r.d.outTime, worked: (r) => r.d.workedMin }, { key: 'name', dir: 'asc' });

  const go = (d: ISODate) => q.set({ date: d === v.today ? null : d });
  const where = (r: DayRow): string => {
    if (!r.d.inAt) return '';
    if (r.d.mode === 'home') return 'Home';
    const rec = v.attendance.find((a) => a.userId === r.m.userId && a.date === date);
    return r.d.away && rec?.in.distanceM != null ? `Office, ${distanceWords(rec.in.distanceM).replace(' from the office', ' away')}` : 'Office';
  };
  const extra = (r: DayRow): string[] => [...r.w.notes.filter((n) => n !== 'From home' && n !== 'Outside the office' && n !== 'No check-out' && !n.startsWith('Late by')), ...(r.missedBefore ? [`No check-out on ${fmtWeekdayDate(r.missedBefore)}`] : [])];

  const doExport = () => {
    const out: CsvRow[] = sorted.map((r) => ({
      Name: r.name,
      'Employee code': r.m.hr.employeeCode,
      Team: teamOf(v, r.m),
      Date: date,
      Status: r.w.label,
      'Check-in': r.d.inTime ?? '',
      'Check-out': r.d.outTime ?? '',
      'Worked minutes': r.d.workedMin ?? '',
      Where: where(r),
      'Late by minutes': r.d.late ? r.d.lateMin : 0,
      Notes: [...(r.d.missedOut ? ['No check-out'] : []), ...extra(r)].join('; '),
    }));
    exportCsv(`attendance-${date}`, out, ['Name', 'Employee code', 'Team', 'Date', 'Status', 'Check-in', 'Check-out', 'Worked minutes', 'Where', 'Late by minutes', 'Notes']);
  };

  return (
    <>
      <PageHeader
        title="Attendance"
        sub={`${fmtLong(date)}${isToday ? ', today' : ''} · ${scoped.length} ${scoped.length === 1 ? 'person' : 'people'}`}
        actions={
          canExport ? (
            <Button icon={Download} onClick={doExport} disabled={sorted.length === 0}>
              Export CSV
            </Button>
          ) : null
        }
      />
      {tabs}
      <Toolbar>
        <IconButton icon={ChevronLeft} label="The day before" size="sm" onClick={() => go(addDays(date, -1))} />
        <DateInput variant="chip" label="Day" value={date} onChange={(d) => go(d || v.today)} max={v.today} />
        <IconButton icon={ChevronRight} label="The day after" size="sm" disabled={isToday} onClick={() => go(addDays(date, 1))} />
        {!isToday ? (
          <Button size="sm" variant="ghost" onClick={() => go(v.today)}>
            Today
          </Button>
        ) : null}
        <SearchInput value={search} onChange={(t) => q.set({ q: t })} placeholder="Search a person" />
        <Combobox variant="chip" label="Team" value={team || null} onChange={(t) => q.set({ team: t })} options={teamOptions(v)} clearable />
        <Spacer />
      </Toolbar>
      <Segmented<Show>
        aria-label="Show"
        value={show}
        onChange={(s) => q.set({ show: s === 'all' ? null : s })}
        options={[
          { value: 'all', label: 'Everyone', count: scoped.length },
          { value: 'in', label: 'In', count: count('in') },
          { value: 'late', label: 'Late', count: count('late') },
          { value: 'not_in', label: isToday ? 'Not in yet' : 'Absent', count: count('not_in') },
          { value: 'leave', label: 'On leave', count: count('leave') },
          { value: 'home', label: 'From home', count: count('home') },
          { value: 'out', label: 'Checked out', count: count('out') },
        ]}
      />
      {holiday ? <Banner tone="info">{holiday.name} is a holiday on this day. Nobody is expected in; a check-in counts as an extra day.</Banner> : null}
      {missed.length > 0 ? (
        <Banner tone="warn" title={`${missed.length} ${missed.length === 1 ? 'person has' : 'people have'} no check-out on the last day they worked`}>
          {missed.map((r) => `${r.name} (${fmtWeekdayDate(r.missedBefore!)})`).join(', ')}.{v.can('attendance.manage') ? ' Open the day to put the time in.' : ''}
        </Banner>
      ) : null}
      {sorted.length === 0 ? (
        <EmptyState
          title={all.length === 0 ? 'Nobody to show for this day' : 'Nobody matches these filters'}
          body={all.length === 0 ? 'Nobody you may see was on the team that day.' : 'Take a filter off to see everyone.'}
          action={
            all.length > 0 ? (
              <Button variant="outline" onClick={() => q.clear(['view', 'date'])}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card pad={false}>
          <Table>
            <THead>
              <tr>
                <Th sortKey="name" sort={sort} onSort={onSort}>
                  Person
                </Th>
                <Th sortKey="status" sort={sort} onSort={onSort} width={190}>
                  Status
                </Th>
                <Th sortKey="in" sort={sort} onSort={onSort} width={150}>
                  In
                </Th>
                <Th sortKey="out" sort={sort} onSort={onSort} width={120}>
                  Out
                </Th>
                <Th sortKey="worked" sort={sort} onSort={onSort} width={90} align="right">
                  Worked
                </Th>
                <Th width={150}>Where</Th>
                <Th width={220}>Notes</Th>
                <Th width={96} />
              </tr>
            </THead>
            <TBody>
              {sorted.map((r) => {
                const notes = extra(r);
                const fix = correctionRefusal(v, r.m.userId) == null;
                return (
                  <Tr key={r.m.userId} onClick={() => setOpen({ userId: r.m.userId, date })}>
                    <Td>
                      <PersonLink v={v} userId={r.m.userId} />
                    </Td>
                    <Td>{r.w.label ? <Pill tone={r.w.tone}>{r.w.label}</Pill> : null}</Td>
                    <Td num>
                      {r.d.inTime ? fmtTime(r.d.inTime) : <span className="text-ink3">—</span>}
                      {r.d.late ? <span className="ml-1.5 text-xs font-medium text-action-ink">late by {fmtDuration(r.d.lateMin)}</span> : null}
                    </Td>
                    <Td num>{r.d.outTime ? fmtTime(r.d.outTime) : r.d.missedOut ? <span className="text-xs font-medium text-action-ink">No check-out</span> : <span className="text-ink3">—</span>}</Td>
                    <Td num align="right">
                      {r.d.workedMin != null ? fmtDuration(r.d.workedMin) : <span className="text-ink3">—</span>}
                    </Td>
                    <Td>{where(r) || <span className="text-ink3">—</span>}</Td>
                    <Td wrap>
                      <span className="text-sm text-ink2">{notes.join(' · ')}</span>
                    </Td>
                    <Td align="right">
                      <Button size="xs" variant={fix ? 'outline' : 'ghost'} onClick={() => setOpen({ userId: r.m.userId, date })} aria-label={`${fix ? 'Correct' : 'Details for'} ${r.name}`}>
                        {fix ? 'Correct' : 'Details'}
                      </Button>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        </Card>
      )}
      <DayDialog day={open} onClose={() => setOpen(null)} />
    </>
  );
}

// ---------------------------------------------------------------- a month, everyone

/** The short mark in a cell of the month. Its words are in the cell's label and in the key under the table. */
function cellCode(d: DayRecord): string {
  if (d.status === 'na' || d.status === 'upcoming') return '';
  if (d.extraDay) return 'X';
  switch (d.status) {
    case 'present':
      return d.missedOut ? 'P!' : d.late ? 'Lt' : 'P';
    case 'half_day':
      return 'H';
    case 'absent':
      return 'A';
    case 'leave':
      return 'Lv';
    case 'half_leave':
      return '½';
    case 'holiday':
      return 'Ho';
    case 'off':
      return '·';
    case 'pending':
      return '?';
    default:
      return '';
  }
}

const KEY: Array<[string, string]> = [
  ['P', 'Present'],
  ['Lt', 'Present, late'],
  ['P!', 'Present, no check-out'],
  ['H', 'Half day'],
  ['A', 'Absent'],
  ['Lv', 'On leave'],
  ['½', 'Half-day leave'],
  ['Ho', 'Holiday'],
  ['·', 'Weekly off'],
  ['X', 'Worked on a weekly off or holiday'],
  ['?', 'Not in yet'],
];

const CELL_TONE: Record<string, string> = {
  P: 'text-green-d',
  Lt: 'bg-butter text-amber',
  'P!': 'bg-butter text-amber',
  H: 'bg-butter text-amber',
  A: 'bg-action-tint text-action-ink',
  Lv: 'bg-lav1 text-lavink',
  '½': 'bg-lav1 text-lavink',
  Ho: 'bg-lilac text-purple',
  '·': 'text-ink3',
  X: 'bg-mint text-green-d',
  '?': 'text-ink3',
};

interface MonthRow {
  m: Member;
  name: string;
  days: DayRecord[];
  s: AttendanceSummary;
}

function MonthView({ tabs }: { tabs: ReactNode }) {
  const v = useView();
  const q = useQuery();
  const now = useNow();
  const [open, setOpen] = useState<DayRef | null>(null);
  const month = monthParam(q, v);
  const team = resolveTeam(v, q.get('team'));
  const search = q.get('q');
  const canExport = v.can('data.export');

  const all = useMemo<MonthRow[]>(
    () =>
      visiblePeople(v)
        .filter((m) => employedIn(m, month))
        .map((m) => {
          const { days, summary } = attendanceMonth(v, m.userId, month, now);
          return { m, name: v.name(m.userId), days, s: summary };
        }),
    [v, month, now],
  );
  const rows = all.filter((r) => inTeam(r.m, team) && (matches(r.name, search) || matches(r.m.title, search)));
  const dates = rows[0]?.days.map((d) => d.date) ?? [];
  const holidays = new Map(v.holidays.map((h) => [h.date, h.name]));
  const future = `${month}-01` > v.today;

  const doExport = () => {
    const cols = ['Name', 'Employee code', 'Team', 'Month', 'Working days', 'Present', 'Half days', 'Late marks', 'Paid leave', 'Unpaid leave', 'Absent', 'Missed check-outs', 'Days from home', 'Extra days worked', 'Late penalty days', 'Loss of pay days', 'Days employed', 'Payable days'];
    const out: CsvRow[] = rows.map((r) => ({
      Name: r.name,
      'Employee code': r.m.hr.employeeCode,
      Team: teamOf(v, r.m),
      Month: month,
      'Working days': r.s.workingDays,
      Present: r.s.present,
      'Half days': r.s.halfDays,
      'Late marks': r.s.late,
      'Paid leave': r.s.leavePaid,
      'Unpaid leave': r.s.leaveUnpaid,
      Absent: r.s.absent,
      'Missed check-outs': r.s.missedOut,
      'Days from home': r.s.wfh,
      'Extra days worked': r.s.extraDays,
      'Late penalty days': r.s.latePenalty,
      'Loss of pay days': r.s.lop,
      'Days employed': r.s.employedDays,
      'Payable days': r.s.payableDays,
    }));
    exportCsv(`attendance-${month}`, out, cols);
  };

  const rule = v.tenant.settings.latePenalty;
  const totals: Array<[string, (s: AttendanceSummary) => number, string]> = [
    ['Present', (s) => s.present, 'Days present'],
    ['Late', (s) => s.late, 'Late marks'],
    ['Leave', (s) => s.leavePaid + s.leaveUnpaid, 'Days of leave, paid and unpaid'],
    ['Absent', (s) => s.absent, 'Days absent'],
    ['LOP', (s) => s.lop, 'Days of pay lost: absences, unpaid leave, half days and the late-mark rule'],
    ['Payable', (s) => s.payableDays, 'Days employed, less loss of pay'],
  ];

  return (
    <>
      <PageHeader
        title="Attendance"
        sub={`${fmtMonth(month)} · ${rows.length} ${rows.length === 1 ? 'person' : 'people'}`}
        actions={
          canExport ? (
            <Button icon={Download} onClick={doExport} disabled={rows.length === 0}>
              Export CSV
            </Button>
          ) : null
        }
      />
      {tabs}
      <Toolbar>
        <MonthPicker value={month} onChange={(m) => q.set({ month: m === v.month ? null : m })} />
        <SearchInput value={search} onChange={(t) => q.set({ q: t })} placeholder="Search a person" />
        <Combobox variant="chip" label="Team" value={team || null} onChange={(t) => q.set({ team: t })} options={teamOptions(v)} clearable />
        <Spacer />
      </Toolbar>
      <p className="text-sm text-ink2">
        {future ? 'This month has not begun, so nothing is counted yet.' : month === v.month ? `Totals count up to today, ${fmtDate(v.today)}.` : 'Totals are for the whole month.'}{' '}
        {rule ? `Every ${rule.every} late marks cost ${daysWord(rule.lopDays)} of pay.` : 'Late marks cost no pay.'} Someone who joined or left part-way is counted only for the days they were here.
      </p>
      {rows.length === 0 ? (
        <EmptyState
          title={all.length === 0 ? `Nobody you may see was on the team in ${fmtMonth(month)}` : 'Nobody matches these filters'}
          body={all.length === 0 ? 'Pick another month.' : 'Take a filter off to see everyone.'}
          action={
            all.length > 0 ? (
              <Button variant="outline" onClick={() => q.clear(['view', 'month'])}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card pad={false} className="overflow-x-auto">
          <table className="w-max min-w-full border-collapse text-sm" aria-label={`Attendance for ${fmtMonth(month)}`}>
            <thead>
              <tr className="border-b border-line bg-bg text-ink3">
                <th scope="col" className="sticky left-0 z-10 w-[220px] min-w-[220px] bg-bg px-[18px] py-2 text-left text-xs font-medium">
                  Person
                </th>
                {dates.map((d) => {
                  const h = holidays.get(d);
                  return (
                    <th key={d} scope="col" className={cn('w-[30px] min-w-[30px] px-0 py-1.5 text-center text-2xs font-medium', d === v.today && 'text-focus')} title={`${fmtLong(d)}${h ? `, ${h}` : ''}`}>
                      <span className="block">{WEEKDAYS_SHORT[weekday(d)].slice(0, 2)}</span>
                      <span className="num block text-xs font-semibold text-ink2">{parts(d).d}</span>
                    </th>
                  );
                })}
                {totals.map(([label, , title]) => (
                  <th key={label} scope="col" title={title} className="w-[62px] min-w-[62px] px-2 py-2 text-right text-xs font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.m.userId} className="border-b border-line last:border-b-0">
                  <th scope="row" className="sticky left-0 z-10 bg-white px-[18px] py-1.5 text-left font-normal">
                    <Link to={`/hr/people/${r.m.userId}?tab=attendance${month === v.month ? '' : `&month=${month}`}`} className="block truncate text-base font-semibold text-ink hover:underline">
                      {r.name}
                    </Link>
                    <span className="block truncate text-xs text-ink3">
                      {r.m.status === 'deactivated' && r.m.leftOn ? `Left ${fmtDate(r.m.leftOn)}` : monthKey(r.m.joinedOn) === month ? `Joined ${fmtDate(r.m.joinedOn)}` : r.m.title}
                    </span>
                  </th>
                  {r.days.map((d) => {
                    const code = cellCode(d);
                    const w = dayWords(d, r.m);
                    const said = [w.label || (d.date > v.today ? 'Still to come' : 'Nothing recorded'), ...w.notes].join(', ');
                    return (
                      <td key={d.date} className={cn('p-px text-center', d.status === 'na' && 'bg-bg')}>
                        <button
                          type="button"
                          onClick={() => setOpen({ userId: r.m.userId, date: d.date })}
                          title={`${fmtWeekdayDate(d.date)}: ${said}`}
                          aria-label={`${r.name}, ${fmtWeekdayDate(d.date)}: ${said}`}
                          className={cn('num grid h-7 w-[28px] place-items-center rounded-[6px] text-2xs font-semibold hover:ring-1 hover:ring-ink3', CELL_TONE[code] ?? 'text-ink3', d.date === v.today && 'ring-1 ring-focus')}
                        >
                          {code}
                        </button>
                      </td>
                    );
                  })}
                  {totals.map(([label, get]) => {
                    const n = get(r.s);
                    return (
                      <td key={label} className={cn('num px-2 text-right text-base', label === 'LOP' && n > 0 ? 'font-semibold text-action-ink' : label === 'Payable' ? 'font-semibold text-ink' : 'text-ink2')}>
                        {num(n)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {rows.length > 0 ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink2" aria-label="What the marks mean">
          {KEY.map(([code, words]) => (
            <span key={code} className="inline-flex items-center gap-1.5">
              <span className={cn('num grid h-5 min-w-[22px] place-items-center rounded-[5px] px-1 text-2xs font-semibold', CELL_TONE[code])}>{code}</span>
              {words}
            </span>
          ))}
        </div>
      ) : null}
      <DayDialog day={open} onClose={() => setOpen(null)} />
    </>
  );
}
