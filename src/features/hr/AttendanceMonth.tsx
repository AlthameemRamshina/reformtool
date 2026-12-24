/**
 * One person's month of attendance, and one day of it.
 *
 * `PersonMonth` is the calendar and the month's figures; the attendance page shows it for
 * the signed-in person and a profile shows it for whoever the viewer may see. `DayDialog`
 * opens one day: what was recorded, what it counted as and why, and — for someone who
 * manages attendance — the correction. Every figure comes from `attendanceMonth`.
 */
import { useEffect, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useAct, useNow, useView, type View } from '@/data';
import { regulariseAttendance, removeAttendance } from '@/data/actions';
import { attendanceDays, attendanceMonth } from '@/data/select';
import type { DayRecord } from '@/domain/attendance';
import type { ID, ISODate, MonthKey } from '@/domain/types';
import { fmtDate, fmtDuration, fmtLong, fmtMonth, fmtTime, monthEnd, monthKey, monthStart, parts, weekday } from '@/lib/dates';
import { cn } from '@/lib/util';
import { fmtClock, fmtStamp } from '@/lib/when';
import { Banner, Button, Card, Dialog, DL, Field, MonthPicker, Pill, promptText, Segmented, StatStrip, Textarea, TimeInput, Toolbar } from '@/ui';
import { dayWords, daysWord, distanceWords, num } from './common';
import { DayCorrection } from './Corrections';

// ---------------------------------------------------------------- one day

export interface DayRef {
  userId: ID;
  date: ISODate;
}

/** May the viewer correct this person's day: the permission, and never their own unless they own the workspace. */
export function correctionRefusal(v: View, userId: ID): string | null {
  if (!v.can('attendance.manage')) return 'no-permission';
  if (userId === v.me && v.session.role.system !== 'owner') return 'Someone else has to correct your own attendance.';
  return null;
}

export function DayDialog({ day, onClose }: { day: DayRef | null; onClose: () => void }) {
  return (
    <Dialog open={day != null} onOpenChange={(o) => !o && onClose()} title={day ? <DayTitle day={day} /> : ''} size="md">
      {day ? <DayBody key={`${day.userId}:${day.date}`} day={day} onClose={onClose} /> : null}
    </Dialog>
  );
}

function DayTitle({ day }: { day: DayRef }) {
  const v = useView();
  return (
    <>
      {v.name(day.userId)} · {fmtLong(day.date)}
    </>
  );
}

function DayBody({ day, onClose }: { day: DayRef; onClose: () => void }) {
  const v = useView();
  const now = useNow();
  const run = useAct();
  const member = v.member(day.userId);
  const d = attendanceDays(v, day.userId, day.date, day.date, now)[0] as DayRecord | undefined;
  const rec = v.attendance.find((a) => a.userId === day.userId && a.date === day.date) ?? null;
  const [mode, setMode] = useState<'office' | 'home'>(rec?.mode ?? 'office');
  const [inTime, setInTime] = useState(d?.inTime ?? d?.shift?.start ?? '');
  const [outTime, setOutTime] = useState(d?.outTime ?? '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  if (!member || !d) return <p className="text-sm text-ink2">This person is not in the workspace.</p>;

  const w = dayWords(d, member);
  const office = v.tenant.settings.office;
  const refusal = correctionRefusal(v, day.userId);
  const inRange = day.date <= v.today && d.status !== 'na';
  const canCorrect = refusal == null && inRange;
  const place = (m: number | null | undefined) => (m == null ? '' : office && m > office.radiusM ? `, ${distanceWords(m)}` : ', at the office');

  const save = async () => {
    if (!inTime) return setError('Enter the check-in time.');
    if (!reason.trim()) return setError('Say why the record is being corrected.');
    setError('');
    const ok = await run(() => regulariseAttendance({ userId: day.userId, date: day.date, mode, inTime, outTime: outTime || null, reason }), 'Attendance corrected');
    if (ok) onClose();
  };
  const remove = async () => {
    if (!rec) return;
    const why = await promptText({ title: 'Remove this mark', body: `${v.name(day.userId)} will read as not checked in on ${fmtDate(day.date)}.`, label: 'Why it is being removed', required: true, multiline: true, confirmLabel: 'Remove mark', danger: true });
    if (why == null) return;
    const ok = await run(async () => {
      await removeAttendance(rec.id, why);
      return true;
    }, 'Mark removed');
    if (ok) onClose();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {w.label ? <Pill tone={w.tone}>{w.label}</Pill> : <Pill>Not counted yet</Pill>}
        {w.notes.map((n) => (
          <Pill key={n} tone="neutral">
            {n}
          </Pill>
        ))}
      </div>
      <DL
        cols={2}
        items={[
          { label: 'Shift', value: d.shift ? `${fmtTime(d.shift.start)} – ${fmtTime(d.shift.end)}` : 'Not a working day' },
          { label: 'Worked', value: d.workedMin != null ? fmtDuration(d.workedMin) : d.inAt ? 'No check-out, so not known' : 'Nothing recorded' },
          { label: 'Check-in', value: d.inAt ? `${fmtClock(d.inAt, v.tz)}${rec?.mode === 'home' ? ', from home' : place(rec?.in.distanceM)}` : 'None' },
          { label: 'Check-out', value: d.outAt ? `${fmtClock(d.outAt, v.tz)}${rec?.mode === 'home' ? '' : place(rec?.out?.distanceM)}` : d.inAt ? 'None' : '—' },
          d.late && { label: 'Late', value: `${fmtDuration(d.lateMin)} after the shift began` },
          d.leave != null && { label: 'Leave', value: `${d.leave.name}${d.leave.half ? `, ${d.leave.half === 'first' ? 'first half' : 'second half'}` : ''}${d.leave.paid ? '' : ' (unpaid)'}` },
          d.holiday ? { label: 'Holiday', value: d.holiday } : null,
          d.lop > 0 && d.counts && { label: 'Loss of pay', value: daysWord(d.lop) },
          rec?.note ? { label: 'Note', value: rec.note, wide: true } : null,
        ]}
      />
      {d.away && rec?.in.distanceM != null ? (
        <Banner tone="warn" title="Marked as at the office from outside it">
          The check-in was {distanceWords(rec.in.distanceM)}
          {office ? `; the office counts within ${office.radiusM} m` : ''}.
        </Banner>
      ) : null}
      {d.missedOut ? (
        <Banner tone="warn" title="No check-out was recorded">
          The day counts as present, but the hours are not known until someone corrects it.
        </Banner>
      ) : null}
      {rec?.regularised ? (
        <Banner tone="neutral" title={`Corrected by ${v.name(rec.regularised.by)} on ${fmtStamp(rec.regularised.at, v.tz, now)}`}>
          {rec.regularised.reason}
          <span className="mt-1 block text-ink2">
            Before the correction: {rec.regularised.previousIn ? `in at ${fmtClock(rec.regularised.previousIn, v.tz)}` : 'no check-in'}, {rec.regularised.previousOut ? `out at ${fmtClock(rec.regularised.previousOut, v.tz)}` : 'no check-out'}.
          </span>
        </Banner>
      ) : null}
      {v.can('attendance.manage') && refusal && refusal !== 'no-permission' && inRange ? <Banner tone="neutral">{refusal}</Banner> : null}
      {inRange ? <DayCorrection userId={day.userId} date={day.date} /> : null}
      {canCorrect ? (
        <form
          className="flex flex-col gap-3 border-t border-line pt-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="text-md font-semibold">Correct this day</div>
          <Segmented<'office' | 'home'>
            aria-label="Where they worked"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'office', label: 'At the office' },
              { value: 'home', label: 'From home' },
            ]}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Check-in time" required>
              <TimeInput value={inTime} onChange={setInTime} />
            </Field>
            <Field label="Check-out time" hint={d.shift ? `The shift ends at ${fmtTime(d.shift.end)}. Leave empty if they are still in.` : 'Leave empty if they are still in.'}>
              <TimeInput value={outTime} onChange={setOutTime} />
            </Field>
          </div>
          <Field label="Why it is being corrected" required error={error || undefined}>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Forgot to check out; team lead confirmed the time" />
          </Field>
          <p className="text-xs text-ink3">The times recorded before are kept and shown with the correction. {v.name(day.userId).split(' ')[0]} is told.</p>
          <div className="flex items-center gap-2">
            {rec ? (
              <Button variant="ghost" icon={Trash2} onClick={remove} disabled={run.pending}>
                Remove this mark
              </Button>
            ) : null}
            <span className="flex-1" />
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button type="submit" variant="dark" loading={run.pending}>
              Save correction
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- one month

const HEAD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** A person's month: what it adds up to, then every day of it. */
export function PersonMonth({ userId, month, onMonth }: { userId: ID; month: MonthKey; onMonth: (m: MonthKey) => void }) {
  const v = useView();
  const now = useNow();
  const member = v.member(userId);
  const [open, setOpen] = useState<DayRef | null>(null);
  const { days, summary } = useMemo(() => attendanceMonth(v, userId, month, now), [v, userId, month, now]);
  // A different person or month never keeps the last one's day open.
  useEffect(() => setOpen(null), [userId, month]);
  if (!member) return null;

  const mine = userId === v.me;
  const first = monthStart(month);
  const last = monthEnd(month);
  const rule = v.tenant.settings.latePenalty;
  const lead = (weekday(first) + 6) % 7;
  const future = first > v.today;
  const current = month === v.month;

  const penalty = rule
    ? `Every ${rule.every} late marks in a month cost ${daysWord(rule.lopDays)} of pay. ${summary.late === 0 ? 'No late marks so far.' : `${summary.late} late ${summary.late === 1 ? 'mark' : 'marks'} so far ${summary.latePenalty > 0 ? `cost ${daysWord(summary.latePenalty)}` : 'cost nothing yet'}.`}`
    : 'Late marks are counted, but they cost no pay.';

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <MonthPicker value={month} onChange={onMonth} />
      </Toolbar>

      {member.joinedOn > last ? (
        <Banner tone="neutral">
          {mine ? 'You join' : `${v.name(userId)} joins`} on {fmtDate(member.joinedOn)}, so nothing in this month is counted.
        </Banner>
      ) : member.joinedOn > first ? (
        <Banner tone="info">
          {mine ? 'You joined' : `${v.name(userId)} joined`} on {fmtDate(member.joinedOn)}. The days before that are not counted against {mine ? 'you' : 'them'}.
        </Banner>
      ) : null}
      {member.leftOn && member.leftOn < first ? (
        <Banner tone="neutral">
          {v.name(userId)} left on {fmtDate(member.leftOn)}, so nothing in this month is counted.
        </Banner>
      ) : member.leftOn && member.leftOn <= last ? (
        <Banner tone="neutral">
          {v.name(userId)}’s last day was {fmtDate(member.leftOn)}. The days after that are not counted.
        </Banner>
      ) : null}

      <StatStrip
        items={[
          { label: 'Present', value: num(summary.present), sub: `of ${summary.workingDays} working ${summary.workingDays === 1 ? 'day' : 'days'} so far` },
          { label: 'Late marks', value: String(summary.late), sub: summary.latePenalty > 0 ? `cost ${daysWord(summary.latePenalty)}` : summary.halfDays > 0 ? `${summary.halfDays} half ${summary.halfDays === 1 ? 'day' : 'days'}` : 'no pay lost', tone: summary.latePenalty > 0 ? 'bad' : summary.late > 0 ? 'warn' : undefined },
          { label: 'Leave', value: num(summary.leavePaid + summary.leaveUnpaid), sub: summary.leaveUnpaid > 0 ? `${num(summary.leaveUnpaid)} unpaid` : 'paid' },
          { label: 'Absent', value: num(summary.absent), sub: summary.missedOut > 0 ? `${summary.missedOut} missed check-${summary.missedOut === 1 ? 'out' : 'outs'}` : 'days', tone: summary.absent > 0 ? 'bad' : undefined },
          { label: 'Loss of pay', value: num(summary.lop), sub: summary.lop === 0 ? 'days' : 'days of pay lost', tone: summary.lop > 0 ? 'bad' : 'ok' },
          { label: 'Payable days', value: num(summary.payableDays), sub: `of ${summary.employedDays} employed` },
        ]}
      />
      <p className="text-sm text-ink2">
        {penalty} {future ? 'This month has not begun, so nothing is counted yet.' : current ? `Counted up to today, ${fmtDate(v.today)}; later days are shown but not counted.` : ''}
        {summary.wfh > 0 ? ` ${summary.wfh} ${summary.wfh === 1 ? 'day' : 'days'} from home.` : ''}
        {summary.extraDays > 0 ? ` ${summary.extraDays} extra ${summary.extraDays === 1 ? 'day' : 'days'} worked on a weekly off or holiday.` : ''}
        {summary.away > 0 ? ` ${summary.away} office check-${summary.away === 1 ? 'in' : 'ins'} from outside the office.` : ''}
      </p>

      <Card pad={false} className="overflow-hidden">
        <div className="grid grid-cols-7 border-b border-line bg-bg" aria-hidden="true">
          {HEAD.map((h) => (
            <div key={h} className="h-sec px-2.5 py-2 text-2xs text-ink3">
              {h}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7" role="group" aria-label={`${v.name(userId)}’s days in ${fmtMonth(month)}`}>
          {Array.from({ length: lead }, (_, i) => (
            <div key={`lead-${i}`} className="min-h-[108px] border-r border-b border-line bg-bg/60" aria-hidden="true" />
          ))}
          {days.map((d) => {
            const w = dayWords(d, member);
            const isToday = d.date === v.today;
            const later = d.date > v.today;
            const said = [w.label || (later ? 'Still to come' : 'Nothing recorded'), ...w.notes].join(', ');
            return (
              <button
                key={d.date}
                type="button"
                onClick={() => setOpen({ userId, date: d.date })}
                aria-label={`${fmtLong(d.date)}: ${said}`}
                className={cn('flex min-h-[108px] flex-col items-start gap-1 border-r border-b border-line p-2 text-left transition-colors hover:bg-bg', d.status === 'na' && 'bg-bg/60', later && 'opacity-70', isToday && 'bg-focus-tint/40')}
              >
                <span className="flex w-full items-center gap-1.5">
                  <span className={cn('num text-sm font-semibold', isToday ? 'text-focus' : 'text-ink')}>{parts(d.date).d}</span>
                  {isToday ? <span className="text-2xs font-semibold text-focus">Today</span> : null}
                </span>
                {w.label ? <Pill tone={w.tone}>{w.label}</Pill> : null}
                {d.inTime ? (
                  <span className="num text-xs text-ink2">
                    {fmtTime(d.inTime)} – {d.outTime ? fmtTime(d.outTime) : d.missedOut ? 'no check-out' : 'still in'}
                  </span>
                ) : null}
                {d.workedMin != null ? <span className="num text-2xs text-ink3">{fmtDuration(d.workedMin)} worked</span> : null}
                {w.notes.length ? <span className="text-2xs leading-snug text-ink2">{w.notes.join(' · ')}</span> : null}
              </button>
            );
          })}
        </div>
      </Card>
      <DayDialog day={open} onClose={() => setOpen(null)} />
    </div>
  );
}

/** Is the person employed at any point in the month. */
export function employedIn(m: { joinedOn: ISODate; leftOn: ISODate | null }, month: MonthKey): boolean {
  return m.joinedOn <= monthEnd(month) && (m.leftOn == null || m.leftOn >= monthStart(month));
}

export function monthOf(d: ISODate): MonthKey {
  return monthKey(d);
}
