/**
 * /hr/leave?tab=
 *
 *   mine        my balances for the leave year, my requests, asking for leave
 *   approvals   requests waiting on me, with the balance after and who else is away
 *   calendar    who is away, by week or month (why is shown only where the role may see it)
 *   balances    everyone's balances, and corrections to them
 *
 * Nobody approves their own leave: `canDecideLeave` never includes the viewer.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, Check, ChevronLeft, ChevronRight, Download, Plus, Scale, Trash2, UserRound, X } from 'lucide-react';
import { useAct, useNow, useView, type View } from '@/data';
import { adjustLeave, decideLeave, removeLeaveAdjustment } from '@/data/actions';
import { leaveBalances } from '@/data/select';
import { canDecideLeave, canSeeLeave } from '@/domain/access';
import { leaveDaysIn, overlaps } from '@/domain/leave';
import type { ID, ISODate, LeaveRequest, Member, MonthKey } from '@/domain/types';
import { addDays, eachDay, endOfWeek, fmtDate, fmtDayMonth, fmtLong, fmtMonth, isISODate, isMonthKey, monthEnd, monthStart, parts, startOfWeek, weekday } from '@/lib/dates';
import { cn, firstName, matches, sortBy } from '@/lib/util';
import { timeAgo } from '@/lib/when';
import { useQuery } from '@/shell/params';
import { Banner, Button, Card, Combobox, confirm, DateInput, Dialog, EmptyState, Field, IconButton, Input, MonthPicker, NoAccess, NumberInput, PageHeader, Pill, promptText, SearchInput, SectionLabel, Segmented, Select, Spacer, Table, Tabs, TBody, Td, Th, THead, Toolbar, Tr } from '@/ui';
import { byName, daysWord, exportCsv, inTeam, num, PersonLink, resolveTeam, sameTeam, spanWords, teamOf, teamOptions, type CsvRow } from './common';
import { approverWords, BalanceTable, coverLines, CoverNote, keepsBalance, leaveYearDate, RequestLeaveDialog, RequestsTable, YearStepper } from './LeaveParts';

type LeaveTab = 'mine' | 'approvals' | 'calendar' | 'balances';
const TABS: LeaveTab[] = ['mine', 'approvals', 'calendar', 'balances'];

export function LeavePage() {
  const v = useView();
  const q = useQuery();
  const [asking, setAsking] = useState(false);
  const scope = v.scope('leave.view');
  const wide = scope === 'team' || scope === 'all';
  const mayApprove = v.scope('leave.approve') !== 'none';
  const raw = q.get('tab');
  const tab: LeaveTab = TABS.find((t) => t === raw) ?? 'mine';

  if (scope === 'none') {
    return (
      <>
        <PageHeader title="Leave" />
        <NoAccess what="leave" />
      </>
    );
  }

  const waiting = v.leaveRequests.filter((r) => r.status === 'pending' && canDecideLeave(v.access, r.userId)).length;
  const header = (
    <>
      <PageHeader
        title="Leave"
        sub={tab === 'approvals' ? 'Requests waiting on you' : tab === 'calendar' ? 'Who is away' : tab === 'balances' ? 'What everyone has left' : 'Your balances and requests'}
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setAsking(true)}>
            Request leave
          </Button>
        }
      />
      <Tabs<LeaveTab>
        aria-label="Leave"
        value={tab}
        onChange={(t) => q.set({ tab: t === 'mine' ? null : t, year: null, span: null, on: null, month: null, team: null, q: null })}
        tabs={[
          { value: 'mine', label: 'My leave', icon: UserRound },
          ...(mayApprove ? [{ value: 'approvals' as const, label: 'Approvals', icon: Check, count: waiting || undefined }] : []),
          { value: 'calendar', label: 'Who is away', icon: CalendarDays },
          ...(wide ? [{ value: 'balances' as const, label: 'Balances', icon: Scale }] : []),
        ]}
      />
    </>
  );

  let body;
  if (tab === 'approvals') body = mayApprove ? <Approvals /> : <NoAccess what="leave approvals" body="A request goes to the person’s manager, or to whoever approves leave for the workspace." />;
  else if (tab === 'calendar') body = <AwayCalendar />;
  else if (tab === 'balances') body = wide ? <Balances /> : <NoAccess what="other people’s leave balances" body="Your own balances are under My leave." />;
  else body = <Mine onAsk={() => setAsking(true)} />;

  return (
    <>
      {header}
      {body}
      <RequestLeaveDialog open={asking} onOpenChange={setAsking} />
    </>
  );
}

// ---------------------------------------------------------------- mine

function Mine({ onAsk }: { onAsk: () => void }) {
  const v = useView();
  const q = useQuery();
  const on = leaveYearDate(v, q.get('year'));
  const mine = v.leaveRequests.filter((r) => r.userId === v.me);
  const waiting = mine.filter((r) => r.status === 'pending');
  return (
    <>
      <Toolbar>
        <YearStepper on={on} onChange={(year) => q.set({ year })} />
        <Spacer />
      </Toolbar>
      {waiting.length > 0 ? (
        <Banner tone="info">
          {waiting.length === 1 ? 'One request is' : `${waiting.length} requests are`} waiting on {approverWords(v, v.me)}. Nobody approves their own leave.
        </Banner>
      ) : null}
      <BalanceTable userId={v.me} on={on} />
      <SectionLabel>My requests</SectionLabel>
      {mine.length === 0 ? (
        <EmptyState
          compact
          title="You have not asked for any leave"
          body="A request shows what it costs in working days and what it leaves in your balance before you send it."
          action={
            <Button variant="outline" icon={Plus} onClick={onAsk}>
              Request leave
            </Button>
          }
        />
      ) : (
        <RequestsTable requests={mine} empty="You have not asked for any leave" />
      )}
    </>
  );
}

// ---------------------------------------------------------------- approvals

/** Teammates of a person who are away, or have asked to be, on any of the given days. */
function alsoAway(v: View, r: LeaveRequest): string[] {
  const who = v.member(r.userId);
  if (!who) return [];
  const days = eachDay(r.from, r.to).filter(v.isWorkingFor(r.userId));
  const out: string[] = [];
  for (const m of byName(v, v.activeMembers)) {
    if (!sameTeam(who, m)) continue;
    const map = v.away.get(m.userId);
    const hit = map ? days.filter((d) => map.has(d)) : [];
    if (hit.length > 0) out.push(`${v.name(m.userId)} (${hit.length === 1 ? fmtDayMonth(hit[0]) : `${fmtDayMonth(hit[0])} to ${fmtDayMonth(hit[hit.length - 1])}`})`);
    else if (v.leaveRequests.some((o) => o.id !== r.id && o.userId === m.userId && o.status === 'pending' && overlaps(o, r))) out.push(`${v.name(m.userId)} (has also asked)`);
  }
  return out;
}

function Approvals() {
  const v = useView();
  const now = useNow();
  const run = useAct();
  const queue = sortBy(
    v.leaveRequests.filter((r) => r.status === 'pending' && canDecideLeave(v.access, r.userId)),
    (r) => r.from,
  );
  const own = v.leaveRequests.filter((r) => r.userId === v.me && r.status === 'pending');
  const decided = sortBy(
    v.leaveRequests.filter((r) => (r.status === 'approved' || r.status === 'declined') && r.decidedAt != null && canDecideLeave(v.access, r.userId)),
    { by: (r) => r.decidedAt, desc: true },
  ).slice(0, 8);

  const approve = async (r: LeaveRequest) => {
    const note = await promptText({ title: `Approve ${v.name(r.userId)}’s leave`, body: `${v.leaveType(r.typeId)?.name ?? 'Leave'}, ${spanWords(r)}.`, label: 'A note for them (optional)', confirmLabel: 'Approve' });
    if (note == null) return;
    await run(() => decideLeave(r.id, 'approved', note), 'Leave approved');
  };
  const decline = async (r: LeaveRequest) => {
    const note = await promptText({ title: `Decline ${v.name(r.userId)}’s leave`, body: `${v.leaveType(r.typeId)?.name ?? 'Leave'}, ${spanWords(r)}.`, label: 'Why it is declined', required: true, multiline: true, confirmLabel: 'Decline', danger: true });
    if (note == null) return;
    await run(() => decideLeave(r.id, 'declined', note), 'Leave declined');
  };

  return (
    <>
      {own.length > 0 ? (
        <Banner tone="neutral">
          Your own {own.length === 1 ? 'request' : 'requests'} ({own.map((r) => spanWords(r)).join('; ')}) {own.length === 1 ? 'waits' : 'wait'} on {approverWords(v, v.me)}. Nobody approves their own leave.
        </Banner>
      ) : null}
      {queue.length === 0 ? (
        <EmptyState icon={Check} title="Nothing is waiting on you" body="A new request from someone whose leave you decide appears here, and you are told." />
      ) : (
        <div className="flex flex-col gap-3" role="list" aria-label="Requests waiting on you">
          {queue.map((r) => {
            const type = v.leaveType(r.typeId);
            const days = leaveDaysIn(r, v.isWorkingFor(r.userId));
            const others = alsoAway(v, r);
            return (
              <Card key={r.id} role="listitem" aria-label={`${v.name(r.userId)}: ${spanWords(r)}`}>
                <div className="flex items-start gap-4">
                  <div className="w-[230px] flex-none">
                    <PersonLink v={v} userId={r.userId} />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-md font-semibold">{spanWords(r)}</span>
                      <Pill tone="info">{type?.name ?? 'Leave'}</Pill>
                      <span className="num text-sm text-ink2">{daysWord(days)}</span>
                      <span className="text-xs text-ink3">asked {timeAgo(r.createdAt, now, v.tz)}</span>
                    </div>
                    <p className="text-base text-ink2">{r.reason}</p>
                    {/* Whoever decides a request is shown what it does to the balance: the view carries the adjustments for the people they decide for. */}
                    <CoverNote lines={coverLines(v, r.userId, r, r.typeId)} />
                    <p className="text-sm text-ink2">{others.length > 0 ? `Also away on their team then: ${others.join(', ')}.` : 'Nobody else on their team is away then.'}</p>
                  </div>
                  <div className="flex flex-none items-center gap-2">
                    <Button icon={X} onClick={() => decline(r)} disabled={run.pending} aria-label={`Decline ${v.name(r.userId)}’s leave`}>
                      Decline
                    </Button>
                    <Button variant="dark" icon={Check} onClick={() => approve(r)} disabled={run.pending} aria-label={`Approve ${v.name(r.userId)}’s leave`}>
                      Approve
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {decided.length > 0 ? (
        <>
          <SectionLabel>Decided lately</SectionLabel>
          <RequestsTable requests={decided} showPerson empty="Nothing decided yet" />
        </>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- who is away

interface AwayMark {
  userId: ID;
  name: string;
  share: number;
  pending: boolean;
  /** Type and reason, only for someone whose leave the viewer may see. */
  why: string;
}

function AwayCalendar() {
  const v = useView();
  const q = useQuery();
  const span: 'week' | 'month' = q.get('span') === 'week' ? 'week' : 'month';
  const rawMonth = q.get('month');
  const month: MonthKey = isMonthKey(rawMonth) ? rawMonth : v.month;
  const rawOn = q.get('on');
  const weekOf: ISODate = startOfWeek(isISODate(rawOn) ? rawOn : v.today);
  const team = resolveTeam(v, q.get('team'));

  const from = span === 'week' ? weekOf : monthStart(month);
  const to = span === 'week' ? endOfWeek(weekOf) : monthEnd(month);
  const gridFrom = startOfWeek(from);
  const gridTo = endOfWeek(to);
  const people = useMemo(() => byName(v, v.activeMembers).filter((m) => inTeam(m, team)), [v, team]);
  const holidays = new Map(v.holidays.map((h) => [h.date, h.name]));

  const marks = useMemo(() => {
    const byDay = new Map<ISODate, AwayMark[]>();
    const put = (d: ISODate, m: AwayMark) => {
      const list = byDay.get(d);
      if (list) list.push(m);
      else byDay.set(d, [m]);
    };
    for (const m of people) {
      const see = canSeeLeave(v.access, m.userId);
      const name = v.name(m.userId);
      const mine = v.leaveRequests.filter((r) => r.userId === m.userId);
      const why = (d: ISODate, status: LeaveRequest['status']) => {
        if (!see) return '';
        const r = mine.find((x) => x.status === status && x.from <= d && x.to >= d);
        return r ? `${v.leaveType(r.typeId)?.name ?? 'Leave'}: ${r.reason}` : '';
      };
      const map = v.away.get(m.userId);
      if (map) for (const [d, share] of map) if (d >= from && d <= to) put(d, { userId: m.userId, name, share, pending: false, why: why(d, 'approved') });
      // A request still waiting is shown only to someone who may see or decide it.
      const working = v.isWorkingFor(m.userId);
      for (const r of mine) {
        if (r.status !== 'pending') continue;
        for (const d of eachDay(r.from < from ? from : r.from, r.to > to ? to : r.to)) if (working(d) && !map?.has(d)) put(d, { userId: m.userId, name, share: r.half ? 0.5 : 1, pending: true, why: why(d, 'pending') });
      }
    }
    return byDay;
  }, [v, people, from, to]);

  // The same thing as a list: each person's days away in the period, joined across weekly offs and holidays.
  const spans = useMemo(() => {
    const out: Array<{ m: Member; from: ISODate; to: ISODate; days: number; why: string }> = [];
    for (const m of people) {
      const map = v.away.get(m.userId);
      if (!map) continue;
      const working = v.isWorkingFor(m.userId);
      const see = canSeeLeave(v.access, m.userId);
      let cur: { m: Member; from: ISODate; to: ISODate; days: number; why: string } | null = null;
      for (const d of eachDay(from, to)) {
        const share = map.get(d);
        if (share == null) {
          if (cur && working(d)) {
            out.push(cur);
            cur = null;
          }
          continue;
        }
        if (cur) {
          cur.to = d;
          cur.days += share;
        } else {
          const r = see ? v.leaveRequests.find((x) => x.userId === m.userId && x.status === 'approved' && x.from <= d && x.to >= d) : undefined;
          cur = { m, from: d, to: d, days: share, why: r ? `${v.leaveType(r.typeId)?.name ?? 'Leave'}: ${r.reason}` : '' };
        }
      }
      if (cur) out.push(cur);
    }
    return sortBy(out, (s) => s.from, (s) => v.name(s.m.userId));
  }, [v, people, from, to]);

  const days = eachDay(gridFrom, gridTo);
  const anyWhy = spans.some((s) => s.why !== '');

  return (
    <>
      <Toolbar>
        <Segmented<'week' | 'month'>
          aria-label="Period"
          value={span}
          onChange={(s) => q.set({ span: s === 'month' ? null : s, on: null, month: null })}
          options={[
            { value: 'week', label: 'Week' },
            { value: 'month', label: 'Month' },
          ]}
        />
        {span === 'month' ? (
          <MonthPicker value={month} onChange={(m) => q.set({ month: m === v.month ? null : m })} />
        ) : (
          <div className="flex flex-none items-center gap-1.5">
            <IconButton icon={ChevronLeft} label="The week before" size="sm" onClick={() => q.set({ on: addDays(weekOf, -7) })} />
            <span className="num px-1 text-base font-semibold">
              {fmtDayMonth(from)} – {fmtDate(to)}
            </span>
            <IconButton icon={ChevronRight} label="The week after" size="sm" onClick={() => q.set({ on: addDays(weekOf, 7) })} />
            {weekOf !== startOfWeek(v.today) ? (
              <Button size="sm" variant="ghost" onClick={() => q.set({ on: null })}>
                This week
              </Button>
            ) : null}
          </div>
        )}
        <Combobox variant="chip" label="Team" value={team || null} onChange={(t) => q.set({ team: t })} options={teamOptions(v)} clearable />
        <Spacer />
      </Toolbar>

      <Card pad={false} className="overflow-hidden">
        <div className="grid grid-cols-7 border-b border-line bg-bg" aria-hidden="true">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((h) => (
            <div key={h} className="h-sec px-2.5 py-2 text-2xs text-ink3">
              {h}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {days.map((d) => {
            const inside = d >= from && d <= to;
            const list = inside ? (marks.get(d) ?? []) : [];
            const holiday = holidays.get(d);
            const off = v.cal.off.has(weekday(d));
            return (
              <div key={d} className={cn('flex flex-col gap-1 border-r border-b border-line p-2', span === 'week' ? 'min-h-[180px]' : 'min-h-[104px]', (!inside || off || holiday) && 'bg-bg/60')} aria-label={inside ? `${fmtLong(d)}: ${list.length === 0 ? 'nobody away' : `${list.length} away`}` : undefined} role={inside ? 'group' : undefined}>
                <span className="flex items-center gap-1.5">
                  <span className={cn('num text-sm font-semibold', !inside ? 'text-ink3' : d === v.today ? 'text-focus' : 'text-ink')}>{parts(d).d}</span>
                  {d === v.today ? <span className="text-2xs font-semibold text-focus">Today</span> : null}
                  {inside && holiday ? <span className="truncate text-2xs font-medium text-purple">{holiday}</span> : inside && off ? <span className="text-2xs text-ink3">Weekly off</span> : null}
                </span>
                {list.map((a) => (
                  <Link
                    key={`${a.userId}:${a.pending}`}
                    to={`/hr/people/${a.userId}`}
                    title={`${a.name}${a.share < 1 ? ', half a day' : ''}${a.pending ? ', waiting for approval' : ''}${a.why ? ` — ${a.why}` : ''}`}
                    className={cn('truncate rounded-tag px-1.5 py-0.5 text-xs font-medium', a.pending ? 'border border-dashed border-line bg-white text-ink2' : 'bg-lav1 text-lavink')}
                  >
                    {firstName(a.name)}
                    {a.share < 1 ? ' · half' : ''}
                    {a.pending ? ' · asked' : ''}
                  </Link>
                ))}
              </div>
            );
          })}
        </div>
      </Card>

      <SectionLabel>Away {span === 'week' ? 'this week' : `in ${fmtMonth(month)}`}</SectionLabel>
      {spans.length === 0 ? (
        <EmptyState compact icon={CalendarDays} title="Nobody has approved leave in this period" body={team ? 'Take the team filter off to see everyone.' : undefined} />
      ) : (
        <Card pad={false}>
          <Table>
            <THead>
              <tr>
                <Th width={240}>Person</Th>
                <Th width={240}>Away</Th>
                <Th width={110} align="right">
                  Working days
                </Th>
                <Th>{anyWhy ? 'Type and reason' : ''}</Th>
              </tr>
            </THead>
            <TBody>
              {spans.map((s) => (
                <Tr key={`${s.m.userId}:${s.from}`}>
                  <Td>
                    <PersonLink v={v} userId={s.m.userId} />
                  </Td>
                  <Td>{s.from === s.to ? fmtDate(s.from) : `${fmtDate(s.from)} to ${fmtDate(s.to)}`}</Td>
                  <Td num align="right">
                    {num(s.days)}
                  </Td>
                  <Td wrap>{s.why ? <span className="text-ink2">{s.why}</span> : anyWhy ? <span className="text-xs text-ink3">Not visible to your role</span> : null}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      <p className="text-xs text-ink3">Who is away is open to everyone, so work can be planned around it. The type of leave and the reason are shown only to the person, their manager and HR.</p>
    </>
  );
}

// ---------------------------------------------------------------- everyone's balances

function Balances() {
  const v = useView();
  const q = useQuery();
  const [openId, setOpenId] = useState<ID | null>(null);
  const on = leaveYearDate(v, q.get('year'));
  const team = resolveTeam(v, q.get('team'));
  const search = q.get('q');
  const types = v.leaveTypes.filter((t) => !t.archivedAt);
  const canAdjust = v.can('people.manage');
  const canExport = v.can('data.export');

  const all = useMemo(
    () =>
      byName(
        v,
        v.activeMembers.filter((m) => canSeeLeave(v.access, m.userId)),
      ).map((m) => ({ m, name: v.name(m.userId), balances: leaveBalances(v, m.userId, on) })),
    [v, on],
  );
  const rows = all.filter((r) => inTeam(r.m, team) && (matches(r.name, search) || matches(r.m.title, search)));

  const doExport = () => {
    const cols = ['Name', 'Employee code', 'Team', 'Leave year', 'Leave type', 'Entitled', 'Carried over', 'Adjusted', 'Taken', 'Waiting', 'Left'];
    const out: CsvRow[] = [];
    for (const r of rows) {
      for (const b of r.balances) {
        const t = v.leaveType(b.typeId);
        if (!t) continue;
        out.push({ Name: r.name, 'Employee code': r.m.hr.employeeCode, Team: teamOf(v, r.m), 'Leave year': b.yearLabel, 'Leave type': t.name, Entitled: b.entitled, 'Carried over': b.carried, Adjusted: b.adjusted, Taken: b.taken, Waiting: b.pending, Left: keepsBalance(t) ? b.left : '' });
      }
    }
    exportCsv(`leave-balances-${all[0]?.balances[0]?.yearLabel ?? 'year'}`, out, cols);
  };

  return (
    <>
      <Toolbar>
        <YearStepper on={on} onChange={(year) => q.set({ year })} />
        <SearchInput value={search} onChange={(t) => q.set({ q: t })} placeholder="Search a person" />
        <Combobox variant="chip" label="Team" value={team || null} onChange={(t) => q.set({ team: t })} options={teamOptions(v)} clearable />
        <Spacer />
        {canExport ? (
          <Button size="sm" icon={Download} onClick={doExport} disabled={rows.length === 0}>
            Export CSV
          </Button>
        ) : null}
      </Toolbar>
      {rows.length === 0 ? (
        <EmptyState
          title={all.length === 0 ? 'Nobody to show' : 'Nobody matches these filters'}
          body={all.length === 0 ? 'Balances appear for the people whose leave you may see.' : 'Take a filter off to see everyone.'}
          action={
            all.length > 0 ? (
              <Button variant="outline" onClick={() => q.clear(['tab', 'year'])}>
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
                <Th>Person</Th>
                {types.map((t) => (
                  <Th key={t.id} width={128} align="right" title={keepsBalance(t) ? `${t.name}: days left` : `${t.name}: days taken`}>
                    {t.name}
                  </Th>
                ))}
                <Th width={104} />
              </tr>
            </THead>
            <TBody>
              {rows.map((r) => (
                <Tr key={r.m.userId} onClick={() => setOpenId(r.m.userId)}>
                  <Td>
                    <PersonLink v={v} userId={r.m.userId} />
                  </Td>
                  {types.map((t) => {
                    const b = r.balances.find((x) => x.typeId === t.id);
                    if (!b) return <Td key={t.id} />;
                    const kept = keepsBalance(t);
                    return (
                      <Td key={t.id} num align="right">
                        {kept ? (
                          <span className={cn('font-semibold', b.left < 0 && 'text-action-ink')}>{b.left < 0 ? `${num(Math.abs(b.left))} over` : `${num(b.left)} left`}</span>
                        ) : (
                          <span className="text-ink2">{num(b.taken)} taken</span>
                        )}
                        {kept && (b.taken > 0 || b.pending > 0) ? (
                          <span className="block text-xs font-normal text-ink3">
                            {b.taken > 0 ? `${num(b.taken)} taken` : ''}
                            {b.taken > 0 && b.pending > 0 ? ' · ' : ''}
                            {b.pending > 0 ? `${num(b.pending)} waiting` : ''}
                          </span>
                        ) : null}
                      </Td>
                    );
                  })}
                  <Td align="right">
                    <Button size="xs" onClick={() => setOpenId(r.m.userId)} aria-label={`${canAdjust ? 'Adjust' : 'Open'} ${r.name}’s balances`}>
                      {canAdjust ? 'Adjust' : 'Open'}
                    </Button>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      <BalanceDialog userId={openId} on={on} onClose={() => setOpenId(null)} />
    </>
  );
}

function BalanceDialog({ userId, on, onClose }: { userId: ID | null; on: ISODate; onClose: () => void }) {
  const v = useView();
  return (
    <Dialog open={userId != null} onOpenChange={(o) => !o && onClose()} title={userId ? `${v.name(userId)}’s leave balances` : ''} size="lg">
      {userId ? <BalanceBody key={userId} userId={userId} on={on} onClose={onClose} /> : null}
    </Dialog>
  );
}

function BalanceBody({ userId, on, onClose }: { userId: ID; on: ISODate; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const canAdjust = v.can('people.manage');
  const types = v.leaveTypes.filter((t) => !t.archivedAt && keepsBalance(t));
  const balances = leaveBalances(v, userId, on);
  const year = balances[0];
  const [typeId, setTypeId] = useState<ID>(types[0]?.id ?? '');
  const [dir, setDir] = useState<'add' | 'take'>('add');
  const [days, setDays] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const inYear = year && v.today >= year.yearStart && v.today <= year.yearEnd;
  const [date, setDate] = useState<ISODate | ''>(inYear || !year ? v.today : year.yearStart);

  const adjustments = sortBy(
    v.leaveAdjustments.filter((a) => a.userId === userId && (!year || (a.on >= year.yearStart && a.on <= year.yearEnd))),
    { by: (a) => a.on, desc: true },
  );

  const save = async () => {
    if (days == null || days <= 0) return setError('Enter how many days, in halves.');
    if ((days * 2) % 1 !== 0) return setError('Enter days in halves: 0.5, 1, 1.5…');
    if (!date) return setError('Choose a date inside the leave year it counts in.');
    if (!reason.trim()) return setError('Say what the adjustment is for.');
    setError('');
    const row = await run(() => adjustLeave({ userId, typeId, on: date, days: dir === 'add' ? days : -days, reason }), 'Balance adjusted');
    if (row) {
      setDays(null);
      setReason('');
    }
  };
  const remove = async (id: ID, words: string) => {
    if (!(await confirm({ title: 'Remove this adjustment?', body: `${words}. The balance goes back to what it was without it.`, confirmLabel: 'Remove', danger: true }))) return;
    await run(async () => {
      await removeLeaveAdjustment(id);
      return true;
    }, 'Adjustment removed');
  };

  return (
    <div className="flex flex-col gap-4">
      <BalanceTable userId={userId} on={on} />
      <div>
        <SectionLabel>Adjustments in this leave year</SectionLabel>
        {adjustments.length === 0 ? (
          <p className="mt-2 text-sm text-ink3">None. An opening balance or a correction is added here, with its reason.</p>
        ) : (
          <ul className="mt-2 flex flex-col divide-y divide-line rounded-ctl border border-line">
            {adjustments.map((a) => {
              const words = `${a.days > 0 ? '+' : '−'}${num(Math.abs(a.days))} ${v.leaveType(a.typeId)?.name ?? 'leave'}`;
              return (
                <li key={a.id} className="flex items-center gap-3 px-3 py-2">
                  <span className={cn('num w-[150px] flex-none text-base font-semibold', a.days < 0 && 'text-action-ink')}>{words}</span>
                  <span className="min-w-0 flex-1 text-sm text-ink2">
                    {a.reason}
                    <span className="block text-xs text-ink3">
                      {fmtDate(a.on)}
                      {a.by ? ` · by ${v.name(a.by)}` : ''}
                    </span>
                  </span>
                  {canAdjust ? <IconButton icon={Trash2} label={`Remove the adjustment of ${words}`} variant="ghost" size="sm" onClick={() => remove(a.id, words)} disabled={run.pending} /> : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {canAdjust && types.length > 0 ? (
        <form
          className="flex flex-col gap-3 border-t border-line pt-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="text-md font-semibold">Adjust a balance</div>
          <div className="grid grid-cols-[1fr_auto_110px_170px] items-end gap-3">
            <Field label="Leave type">
              <Select value={typeId} onChange={setTypeId} options={types.map((t) => ({ value: t.id, label: t.name }))} />
            </Field>
            <Segmented<'add' | 'take'>
              aria-label="Add or take away"
              value={dir}
              onChange={setDir}
              className="mb-[3px]"
              options={[
                { value: 'add', label: 'Add' },
                { value: 'take', label: 'Take away' },
              ]}
            />
            <Field label="Days">
              <NumberInput value={days} onChange={setDays} min={0} max={365} decimals={1} placeholder="0.5" />
            </Field>
            <Field label="Counts in the year of">
              <DateInput value={date} onChange={setDate} min={year?.yearStart} max={year?.yearEnd} />
            </Field>
          </div>
          <Field label="What it is for" error={error || undefined}>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Opening balance, a comp-off for a Sunday shoot, a correction…" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button type="submit" variant="dark" loading={run.pending}>
              Save adjustment
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex justify-end">
          <Button onClick={onClose}>Close</Button>
        </div>
      )}
    </div>
  );
}
