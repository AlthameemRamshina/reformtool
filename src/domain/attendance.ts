/**
 * Attendance: what a day counts as, and what a month adds up to.
 *
 * Only the check-in and check-out are stored. Late marks, half days, missed check-outs,
 * absences and loss of pay are all derived here, from the mark, the person's shift, the
 * holiday calendar and their approved leave — so changing a rule or approving a leave
 * request late corrects every figure at once, and nothing has to be recomputed by hand.
 *
 * The order a day is decided in:
 *   1. before joining or after leaving: not counted
 *   2. a weekly off, then a holiday: not a working day (a check-in on one is an extra day)
 *   3. approved leave for the whole day
 *   4. approved leave for half the day, with or without a check-in for the other half
 *   5. a check-in: present, or a half day by the shift's rules
 *   6. no check-in: absent once the day is over; nothing yet for today
 */
import { dateOfTs, eachDay, minutesOf, timeOfTs, weekday, type HHMM, type ISODate, type TS } from '@/lib/dates';
import type { Attendance, ID, Member, Shift, TenantSettings } from './types';

export type DayStatus = 'present' | 'half_day' | 'absent' | 'leave' | 'half_leave' | 'holiday' | 'off' | 'pending' | 'upcoming' | 'na';

export interface DayLeave {
  typeId: ID;
  name: string;
  paid: boolean;
  half: 'first' | 'second' | null;
}

export interface DayInput {
  date: ISODate;
  today: ISODate;
  now: TS;
  tz: string;
  member: Pick<Member, 'joinedOn' | 'leftOn'>;
  shift: Shift | null;
  record: Attendance | null;
  /** Approved leave that covers the date. */
  leave: DayLeave | null;
  /** The holiday's name, when the date is one. */
  holiday: string | null;
  officeRadiusM: number | null;
}

export interface DayRecord {
  date: ISODate;
  status: DayStatus;
  mode: 'office' | 'home' | null;
  inAt: TS | null;
  outAt: TS | null;
  inTime: HHMM | null;
  outTime: HHMM | null;
  shift: { start: HHMM; end: HHMM } | null;
  late: boolean;
  lateMin: number;
  /** Checked in, but not checked out by the time the day was over. */
  missedOut: boolean;
  /** Checked in as "office" from outside the office's radius. */
  away: boolean;
  /** Worked on a weekly off or a holiday. */
  extraDay: boolean;
  workedMin: number | null;
  leave: DayLeave | null;
  holiday: string | null;
  /** Shares of the day: each is 0, 0.5 or 1. */
  presentDays: number;
  leaveDays: number;
  absentDays: number;
  /** Share of the day's pay lost. */
  lop: number;
  /** A working day that has been settled: it counts in "days so far". */
  counts: boolean;
  regularised: boolean;
}

function longestDay(shift: Shift): number {
  let max = 0;
  for (const d of shift.days) if (d) max = Math.max(max, minutesOf(d.end) - minutesOf(d.start));
  return max;
}

export function dayRecord(i: DayInput): DayRecord {
  const sh = i.shift?.days[weekday(i.date)] ?? null;
  const rec = i.record;
  const base: DayRecord = {
    date: i.date,
    status: 'na',
    mode: rec?.mode ?? null,
    inAt: rec?.in.at ?? null,
    outAt: rec?.out?.at ?? null,
    inTime: rec ? timeOfTs(rec.in.at, i.tz) : null,
    outTime: rec?.out ? timeOfTs(rec.out.at, i.tz) : null,
    shift: sh,
    late: false,
    lateMin: 0,
    missedOut: false,
    away: false,
    extraDay: false,
    workedMin: rec?.out ? Math.max(0, Math.round((Date.parse(rec.out.at) - Date.parse(rec.in.at)) / 60000)) : null,
    leave: null,
    holiday: i.holiday,
    presentDays: 0,
    leaveDays: 0,
    absentDays: 0,
    lop: 0,
    counts: false,
    regularised: !!rec?.regularised,
  };
  if (i.date < i.member.joinedOn || (i.member.leftOn && i.date > i.member.leftOn)) return base;

  if (rec) {
    base.away = rec.mode === 'office' && rec.in.distanceM != null && i.officeRadiusM != null && rec.in.distanceM > i.officeRadiusM;
    // A day is over at midnight; today's is "missed" only two hours after the shift ends.
    const overToday = i.date === i.today && sh != null && minutesOf(timeOfTs(i.now, i.tz)) > minutesOf(sh.end) + 120;
    base.missedOut = !rec.out && (i.date < i.today || overToday);
  }

  // 2. not a working day
  if (!sh || i.holiday) {
    if (rec) return { ...base, status: 'present', extraDay: true };
    return { ...base, status: sh ? 'holiday' : 'off' };
  }

  // 3. leave for the whole day
  if (i.leave && !i.leave.half) {
    return { ...base, status: 'leave', leave: i.leave, leaveDays: 1, lop: i.leave.paid ? 0 : 1, counts: i.date <= i.today };
  }

  // 4. leave for half the day
  if (i.leave?.half) {
    const unpaid = i.leave.paid ? 0 : 0.5;
    if (rec) return { ...base, status: 'half_leave', leave: i.leave, presentDays: 0.5, leaveDays: 0.5, lop: unpaid, counts: true };
    if (i.date > i.today) return { ...base, status: 'upcoming', leave: i.leave, leaveDays: 0.5 };
    if (i.date === i.today) return { ...base, status: 'pending', leave: i.leave, leaveDays: 0.5 };
    return { ...base, status: 'half_leave', leave: i.leave, leaveDays: 0.5, absentDays: 0.5, lop: 0.5 + unpaid, counts: true };
  }

  // 5. a check-in
  if (rec && i.shift) {
    const startMin = minutesOf(sh.start);
    const inMin = minutesOf(base.inTime!);
    // A check-in dated the day before the shift's date cannot happen; one after midnight would read early, never late.
    const lateMin = dateOfTs(rec.in.at, i.tz) === i.date ? Math.max(0, inMin - startMin) : 0;
    const late = lateMin > i.shift.graceMin;
    const dayLen = minutesOf(sh.end) - startMin;
    const full = longestDay(i.shift) || dayLen;
    const required = Math.round(i.shift.minFullMin * (dayLen / full));
    const halfByLate = lateMin > i.shift.halfDayLateMin;
    const halfByHours = base.workedMin != null && base.workedMin < required;
    const half = halfByLate || halfByHours;
    return { ...base, status: half ? 'half_day' : 'present', late, lateMin, presentDays: half ? 0.5 : 1, absentDays: 0, lop: half ? 0.5 : 0, counts: true };
  }

  // 6. no check-in
  if (i.date > i.today) return { ...base, status: 'upcoming' };
  if (i.date === i.today) return { ...base, status: 'pending' };
  return { ...base, status: 'absent', absentDays: 1, lop: 1, counts: true };
}

export interface AttendanceSummary {
  /** Working days settled so far in the period. Today counts once the person has checked in. */
  workingDays: number;
  present: number;
  halfDays: number;
  absent: number;
  late: number;
  missedOut: number;
  wfh: number;
  away: number;
  extraDays: number;
  leavePaid: number;
  leaveUnpaid: number;
  holidays: number;
  offs: number;
  /** Days of pay lost to the late-mark rule. */
  latePenalty: number;
  /** All days of pay lost: absences, unpaid leave, half days and the late penalty. */
  lop: number;
  /** Calendar days in the period the person was employed, up to today. */
  employedDays: number;
  payableDays: number;
  /** present ÷ workingDays, or null when there were none. */
  rate: number | null;
}

/**
 * Adds up the day records it is given. It does not know what today is: for a month still in
 * progress pass only the days up to today (as `attendanceMonth` in `@/data/select` does),
 * or the weekly offs and holidays still to come are counted as days already earned.
 */
export function summarize(records: DayRecord[], settings: Pick<TenantSettings, 'latePenalty'>): AttendanceSummary {
  const s: AttendanceSummary = { workingDays: 0, present: 0, halfDays: 0, absent: 0, late: 0, missedOut: 0, wfh: 0, away: 0, extraDays: 0, leavePaid: 0, leaveUnpaid: 0, holidays: 0, offs: 0, latePenalty: 0, lop: 0, employedDays: 0, payableDays: 0, rate: null };
  let lop = 0;
  for (const r of records) {
    if (r.status === 'na' || r.status === 'upcoming') continue;
    s.employedDays++;
    if (r.status === 'holiday') s.holidays++;
    if (r.status === 'off') s.offs++;
    if (r.extraDay) s.extraDays++;
    if (r.missedOut) s.missedOut++;
    if (!r.counts) continue;
    s.workingDays++;
    s.present += r.presentDays;
    s.absent += r.absentDays;
    if (r.status === 'half_day') s.halfDays++;
    if (r.late) s.late++;
    if (r.away) s.away++;
    if (r.mode === 'home' && r.presentDays > 0) s.wfh++;
    if (r.leave) {
      if (r.leave.paid) s.leavePaid += r.leaveDays;
      else s.leaveUnpaid += r.leaveDays;
    }
    lop += r.lop;
  }
  if (settings.latePenalty && settings.latePenalty.every > 0) s.latePenalty = Math.floor(s.late / settings.latePenalty.every) * settings.latePenalty.lopDays;
  s.lop = lop + s.latePenalty;
  s.payableDays = Math.max(0, s.employedDays - s.lop);
  s.rate = s.workingDays > 0 ? s.present / s.workingDays : null;
  return s;
}

/** Days of a range that are working days for a shift, holidays excluded. */
export function shiftWorkingDays(shift: Shift | null, from: ISODate, to: ISODate, holidays: Set<ISODate>): ISODate[] {
  if (!shift || from > to) return [];
  return eachDay(from, to).filter((d) => shift.days[weekday(d)] != null && !holidays.has(d));
}

/** Metres between two points on the earth. */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

export const STATUS_LABEL: Record<DayStatus, string> = {
  present: 'Present',
  half_day: 'Half day',
  absent: 'Absent',
  leave: 'On leave',
  half_leave: 'Half-day leave',
  holiday: 'Holiday',
  off: 'Weekly off',
  pending: 'Not in yet',
  upcoming: '',
  na: '',
};
