/**
 * /hr/payroll — each person's pay for a month, worked out from their attendance.
 *
 * Nothing here is stored: a line is the person's monthly salary for the days of the month they
 * were employed, less the days of pay attendance says were lost (`payLine`, `attendanceMonth`).
 * It needs `people.salary` and everyone's attendance. Setting a salary needs `people.manage` too.
 */
import { useMemo, useState } from 'react';
import { Download, Pencil } from 'lucide-react';
import { useAct, useNow, useView, type View } from '@/data';
import { updatePerson } from '@/data/actions';
import { attendanceMonth } from '@/data/select';
import type { AttendanceSummary } from '@/domain/attendance';
import { payLine, type PayLine } from '@/domain/payroll';
import type { Currency, Member, MonthKey } from '@/domain/types';
import { fmtDate, fmtMonth, isMonthKey, monthEnd, monthName, monthStart } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { matches } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { Banner, Button, Card, Dialog, EmptyState, Field, IconButton, MoneyInput, MonthPicker, NoAccess, PageHeader, SearchInput, Spacer, StatStrip, Table, TBody, Td, Th, THead, Toolbar, Tooltip, Tr, useSort } from '@/ui';
import { employedIn } from './AttendanceMonth';
import { byName, daysWord, exportCsv, num, PersonLink, teamOf } from './common';

interface Row {
  m: Member;
  name: string;
  s: AttendanceSummary;
  pay: PayLine;
}

/** What the lost days are made of: "2 absent · 1 half day · 0.5 for late marks". */
function lostWords(s: AttendanceSummary): string {
  const parts = [s.absent ? `${num(s.absent)} absent` : '', s.halfDays ? `${s.halfDays} half ${s.halfDays === 1 ? 'day' : 'days'}` : '', s.leaveUnpaid ? `${num(s.leaveUnpaid)} unpaid leave` : '', s.latePenalty ? `${num(s.latePenalty)} for ${s.late} late marks` : ''].filter(Boolean);
  return parts.join(' · ');
}

function rowsFor(v: View, month: MonthKey, now: string): Row[] {
  return byName(v, v.members.filter((m) => m.status !== 'invited' && employedIn(m, month))).map((m) => {
    const s = attendanceMonth(v, m.userId, month, now).summary;
    return { m, name: v.name(m.userId), s, pay: payLine(m, month, s) };
  });
}

export function Payroll() {
  const v = useView();
  const q = useQuery();
  const now = useNow(60_000);
  const allowed = v.can('people.salary') && v.scope('attendance.view') === 'all';
  const asked = q.get('month');
  const month: MonthKey = isMonthKey(asked) && asked <= v.month ? asked : v.month;
  const text = q.get('q');
  const [editing, setEditing] = useState<Member | null>(null);
  const all = useMemo(() => (allowed ? rowsFor(v, month, now) : []), [allowed, v, month, now]);
  const rows = useMemo(() => (text ? all.filter((r) => matches(r.name, text) || matches(r.m.title, text)) : all), [all, text]);
  const cols = useMemo(
    () => ({
      name: (r: Row) => r.name,
      salary: (r: Row) => r.pay.salary,
      days: (r: Row) => r.pay.employedDays,
      present: (r: Row) => r.s.present,
      leave: (r: Row) => r.s.leavePaid,
      lop: (r: Row) => r.pay.lop,
      deduction: (r: Row) => r.pay.deduction,
      net: (r: Row) => r.pay.net,
    }),
    [],
  );
  const { sorted, sort, onSort } = useSort(rows, cols, null);

  if (!allowed) {
    return (
      <>
        <PageHeader title="Payroll" />
        <NoAccess what="payroll" body="Payroll is read by roles that see salaries and everyone’s attendance." />
      </>
    );
  }

  const base = v.tenant.baseCurrency;
  const money = (n: number | null, c: Currency | null) => (n == null ? '—' : fmtMoney(n, c ?? base));
  const inBase = rows.filter((r) => r.pay.currency === base);
  const sum = (pick: (p: PayLine) => number | null) => inBase.reduce((n, r) => n + (pick(r.pay) ?? 0), 0);
  const unset = rows.filter((r) => r.pay.salary == null).length;
  const running = month === v.month;
  const since = v.tenant.settings.attendanceFrom;
  const mayEdit = v.can('people.manage');
  const th = (key: string) => ({ sortKey: key, sort, onSort });

  const download = () =>
    exportCsv(
      `payroll-${month}`,
      sorted.map((r) => ({
        Name: r.name,
        'Job title': r.m.title,
        Team: teamOf(v, r.m),
        'Monthly salary': r.pay.salary ?? '',
        Currency: r.pay.currency ?? '',
        'Days in the month': r.pay.monthDays,
        'Days employed': r.pay.employedDays,
        'Days present': r.s.present,
        'Paid leave': r.s.leavePaid,
        'Days absent': r.s.absent,
        'Half days': r.s.halfDays,
        'Unpaid leave': r.s.leaveUnpaid,
        'Late marks': r.s.late,
        'Days of pay lost': r.pay.lop,
        'Days paid': r.pay.paidDays,
        Deduction: r.pay.deduction ?? '',
        'Net pay': r.pay.net ?? '',
      })),
      ['Name', 'Job title', 'Team', 'Monthly salary', 'Currency', 'Days in the month', 'Days employed', 'Days present', 'Paid leave', 'Days absent', 'Half days', 'Unpaid leave', 'Late marks', 'Days of pay lost', 'Days paid', 'Deduction', 'Net pay'],
    );

  return (
    <>
      <PageHeader title="Payroll" sub={`${fmtMonth(month)} · what each person’s attendance makes of their salary`} />
      <Toolbar>
        <MonthPicker value={month} max={v.month} onChange={(m) => q.set({ month: m === v.month ? null : m })} />
        <SearchInput value={text} onChange={(x) => q.set({ q: x })} placeholder="Search a person" />
        <Spacer />
        {v.can('data.export') ? <IconButton icon={Download} label="Download this month’s payroll as a spreadsheet" size="sm" onClick={download} disabled={rows.length === 0} /> : null}
      </Toolbar>

      {running ? (
        <Banner tone="info" title={`${monthName(month)} is still running`}>
          Pay lost is counted up to today. The days still to come are paid unless more is lost on them.
        </Banner>
      ) : null}
      {since && since > monthStart(month) && since <= monthEnd(month) ? <Banner tone="neutral">Attendance is counted from {fmtDate(since)}. The days of {monthName(month)} before it are paid in full, since nobody was marked then.</Banner> : null}

      <StatStrip
        items={[
          { label: 'People', value: rows.length, sub: unset ? `${unset} with no salary set` : 'every salary is set', tone: unset ? 'warn' : undefined },
          { label: 'Salaries', value: money(sum((p) => p.gross), base), sub: 'for the days employed' },
          { label: 'Deductions', value: money(sum((p) => p.deduction), base), sub: `${num(rows.reduce((n, r) => n + r.pay.lop, 0))} days of pay lost` },
          { label: running ? 'Net pay so far' : 'Net pay', value: money(sum((p) => p.net), base), sub: inBase.length < rows.length - unset ? `in ${base} only` : `for ${monthName(month)}` },
        ]}
      />

      <Card pad={false} aria-label="Payroll">
        {rows.length === 0 ? (
          <EmptyState title={text ? 'Nobody matches that search' : `Nobody was employed in ${fmtMonth(month)}`} />
        ) : (
          <Table aria-label={`Payroll for ${fmtMonth(month)}`}>
            <THead>
              <tr>
                <Th {...th('name')}>Person</Th>
                <Th width={170} align="right" {...th('salary')}>
                  Monthly salary
                </Th>
                <Th width={110} align="right" {...th('days')}>
                  Days
                </Th>
                <Th width={100} align="right" {...th('present')}>
                  Present
                </Th>
                <Th width={110} align="right" {...th('leave')}>
                  Paid leave
                </Th>
                <Th width={120} align="right" {...th('lop')}>
                  Pay lost
                </Th>
                <Th width={130} align="right" {...th('deduction')}>
                  Deduction
                </Th>
                <Th width={140} align="right" {...th('net')}>
                  Net pay
                </Th>
              </tr>
            </THead>
            <TBody>
              {sorted.map((r) => {
                const lost = lostWords(r.s);
                return (
                  <Tr key={r.m.userId} data-person={r.name}>
                    <Td>
                      <PersonLink v={v} userId={r.m.userId} sub={r.m.title} />
                    </Td>
                    <Td num align="right">
                      <span className="inline-flex items-center justify-end gap-1">
                        {r.pay.salary == null ? <span className="text-ink3">Not set</span> : money(r.pay.salary, r.pay.currency)}
                        {mayEdit ? <IconButton icon={Pencil} label={`${r.pay.salary == null ? 'Set' : 'Change'} ${r.name}’s salary`} size="xs" variant="ghost" onClick={() => setEditing(r.m)} /> : null}
                      </span>
                    </Td>
                    <Td num align="right" title={`Employed ${r.pay.employedDays} of the month’s ${r.pay.monthDays} days`}>
                      {r.pay.employedDays}
                      {r.pay.employedDays < r.pay.monthDays ? <span className="text-ink3"> of {r.pay.monthDays}</span> : null}
                    </Td>
                    <Td num align="right">
                      {num(r.s.present)}
                    </Td>
                    <Td num align="right">
                      {r.s.leavePaid ? num(r.s.leavePaid) : '—'}
                    </Td>
                    <Td num align="right" className={r.pay.lop ? 'font-semibold text-action-ink' : 'text-ink3'}>
                      {r.pay.lop ? (
                        <Tooltip label={lost || 'Days of pay lost'}>
                          <span tabIndex={0}>{daysWord(r.pay.lop)}</span>
                        </Tooltip>
                      ) : (
                        'None'
                      )}
                    </Td>
                    <Td num align="right">
                      {r.pay.deduction ? money(r.pay.deduction, r.pay.currency) : '—'}
                    </Td>
                    <Td num align="right" className="font-semibold">
                      {money(r.pay.net, r.pay.currency)}
                    </Td>
                  </Tr>
                );
              })}
              <tr className="border-t border-line bg-bg font-semibold" data-person="All">
                <Td>All, in {base}</Td>
                <Td num align="right">
                  {money(sum((p) => p.salary), base)}
                </Td>
                <Td />
                <Td />
                <Td />
                <Td num align="right">
                  {num(rows.reduce((n, r) => n + r.pay.lop, 0))}
                </Td>
                <Td num align="right">
                  {money(sum((p) => p.deduction), base)}
                </Td>
                <Td num align="right">
                  {money(sum((p) => p.net), base)}
                </Td>
              </tr>
            </TBody>
          </Table>
        )}
      </Card>
      <p className="text-xs text-ink3">A day is worth the monthly salary divided by the calendar days of the month. Pay is lost for a day absent, half of one for a half day, for unpaid leave, and by the late-mark rule in Settings. Correct a person’s attendance and their line here follows.</p>

      <SalaryDialog member={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function SalaryDialog({ member, onClose }: { member: Member | null; onClose: () => void }) {
  return (
    <Dialog open={member != null} onOpenChange={(o) => !o && onClose()} title="Monthly salary" size="sm">
      {member ? <SalaryForm key={member.userId} member={member} onClose={onClose} /> : null}
    </Dialog>
  );
}

function SalaryForm({ member, onClose }: { member: Member; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const currency = member.hr.salary?.currency ?? v.tenant.baseCurrency;
  const [amount, setAmount] = useState<number | null>(member.hr.salary?.amount ?? null);
  const name = v.name(member.userId);
  const save = async () => {
    if (await run(() => updatePerson(member.userId, { hr: { salary: amount == null ? null : { amount, currency } } }), amount == null ? `${name}’s salary cleared` : `${name}’s salary saved`)) onClose();
  };
  return (
    <form
      className="flex flex-col gap-3.5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label={`${name}’s pay for a full month`} hint="Seen only by roles that hold salaries. Leave it empty to clear it.">
        <MoneyInput value={amount} onChange={setAmount} currency={currency} autoFocus />
      </Field>
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="dark" loading={run.pending}>
          Save
        </Button>
      </div>
    </form>
  );
}
