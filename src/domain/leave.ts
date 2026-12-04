/**
 * Leave: how many days a request is, and what is left of a year's allowance.
 *
 * A request is counted in working days: the person's shift days that are not holidays.
 * A request that runs across the end of the leave year is split, each part against its
 * own year. Balances are derived from the requests and adjustments; none is stored.
 */
import { addDays, addMonthsToDate, eachDay, fmtDate, maxDate, minDate, monthKey, yearEndFor, yearLabel, yearStartFor, type ISODate } from '@/lib/dates';
import type { ID, LeaveAdjustment, LeaveRequest, LeaveType } from './types';

export type IsWorking = (d: ISODate) => boolean;

/** Working days a request takes, inside an optional window. A half day is half of its one day. */
export function leaveDaysIn(req: Pick<LeaveRequest, 'from' | 'to' | 'half'>, isWorking: IsWorking, win?: { from: ISODate; to: ISODate }): number {
  const from = win ? maxDate(req.from, win.from) : req.from;
  const to = win ? minDate(req.to, win.to) : req.to;
  if (from > to) return 0;
  const days = eachDay(from, to).filter(isWorking).length;
  return req.half ? Math.min(days, 1) * 0.5 : days;
}

export function overlaps(a: Pick<LeaveRequest, 'from' | 'to'>, b: Pick<LeaveRequest, 'from' | 'to'>): boolean {
  return a.from <= b.to && b.from <= a.to;
}

/** What a request must satisfy before it is saved. Returns a sentence for the person, or null. */
export function requestProblem(req: Pick<LeaveRequest, 'from' | 'to' | 'half' | 'userId'> & { id?: ID }, type: LeaveType | undefined, others: LeaveRequest[], isWorking: IsWorking, joinedOn: ISODate): string | null {
  if (!type || type.archivedAt) return 'Choose a leave type.';
  if (req.from > req.to) return 'The last day is before the first day.';
  if (req.from < joinedOn) return 'Leave cannot start before the joining date.';
  if (req.half && req.from !== req.to) return 'A half day is for a single date.';
  if (req.half && !type.allowHalfDay) return `${type.name} cannot be taken as a half day.`;
  if (leaveDaysIn(req, isWorking) === 0) return 'Those dates are all holidays or weekly offs, so no leave is needed.';
  const clash = others.find((o) => o.userId === req.userId && o.id !== req.id && (o.status === 'pending' || o.status === 'approved') && overlaps(o, req));
  if (clash) return `This overlaps ${clash.from === clash.to ? `a request for ${fmtDate(clash.from)}` : `a request from ${fmtDate(clash.from)} to ${fmtDate(clash.to)}`} that is ${clash.status}.`;
  return null;
}

/**
 * A year's allowance for a person. Someone who joined part-way through the year gets a
 * share by the months left in it, counting the month they joined, to the nearest half day.
 */
export function entitlement(type: LeaveType, joinedOn: ISODate, yearStart: ISODate, yearEnd: ISODate): number {
  if (type.allowance <= 0 || joinedOn > yearEnd) return 0;
  if (!type.prorate || joinedOn <= yearStart) return type.allowance;
  let months = 0;
  for (let d = `${monthKey(joinedOn)}-01`; d <= yearEnd; d = addMonthsToDate(d, 1)) months++;
  return Math.round(((type.allowance * months) / 12) * 2) / 2;
}

export interface LeaveBalance {
  typeId: ID;
  yearStart: ISODate;
  yearEnd: ISODate;
  yearLabel: string;
  /** This year's allowance, prorated for a joiner. */
  entitled: number;
  /** Brought in from last year, within the type's carry-forward limit. */
  carried: number;
  /** Opening balances and corrections typed in for this year. */
  adjusted: number;
  /** Approved days that fall in this year. */
  taken: number;
  /** Requested and not decided yet. */
  pending: number;
  /** entitled + carried + adjusted − taken. Pending does not come off until it is approved. */
  left: number;
}

export interface BalanceInput {
  type: LeaveType;
  userId: ID;
  joinedOn: ISODate;
  /** Any date inside the leave year wanted. */
  on: ISODate;
  /** Month the leave year starts in, 1–12. */
  startMonth: number;
  requests: LeaveRequest[];
  adjustments: LeaveAdjustment[];
  isWorking: IsWorking;
}

export function balanceFor(i: BalanceInput): LeaveBalance {
  const yearStart = yearStartFor(i.on, i.startMonth);
  const yearEnd = yearEndFor(i.on, i.startMonth);
  const win = { from: yearStart, to: yearEnd };
  const mine = i.requests.filter((r) => r.userId === i.userId && r.typeId === i.type.id);
  const taken = mine.filter((r) => r.status === 'approved').reduce((n, r) => n + leaveDaysIn(r, i.isWorking, win), 0);
  const pending = mine.filter((r) => r.status === 'pending').reduce((n, r) => n + leaveDaysIn(r, i.isWorking, win), 0);
  const adjusted = i.adjustments.filter((a) => a.userId === i.userId && a.typeId === i.type.id && a.on >= yearStart && a.on <= yearEnd).reduce((n, a) => n + a.days, 0);
  const entitled = entitlement(i.type, i.joinedOn, yearStart, yearEnd);
  // What last year left, capped. It stops at the year the person joined, so this ends.
  let carried = 0;
  if (i.type.carryForwardMax > 0 && i.joinedOn < yearStart) {
    const prev = balanceFor({ ...i, on: addDays(yearStart, -1) });
    carried = Math.max(0, Math.min(i.type.carryForwardMax, prev.left));
  }
  return { typeId: i.type.id, yearStart, yearEnd, yearLabel: yearLabel(i.on, i.startMonth), entitled, carried, adjusted, taken, pending, left: entitled + carried + adjusted - taken };
}

/**
 * What approving a request would do to the balance: how much is covered, and how much
 * runs past it. Days past a paid type's balance are loss of pay, and the screen says so
 * before anyone approves.
 */
export function coverOf(req: Pick<LeaveRequest, 'from' | 'to' | 'half'>, balance: LeaveBalance, type: LeaveType, isWorking: IsWorking): { days: number; covered: number; over: number } {
  const days = leaveDaysIn(req, isWorking, { from: balance.yearStart, to: balance.yearEnd });
  if (!type.paid || type.allowance <= 0) return { days, covered: 0, over: 0 };
  const covered = Math.max(0, Math.min(days, balance.left));
  return { days, covered, over: days - covered };
}

/** userId → date → share of the day on approved leave. Feeds capacity and attendance. */
export function leaveMap(requests: LeaveRequest[], isWorkingFor: (userId: ID) => IsWorking, statuses: Array<LeaveRequest['status']> = ['approved']): Map<ID, Map<ISODate, number>> {
  const out = new Map<ID, Map<ISODate, number>>();
  for (const r of requests) {
    if (!statuses.includes(r.status)) continue;
    const working = isWorkingFor(r.userId);
    let m = out.get(r.userId);
    if (!m) out.set(r.userId, (m = new Map()));
    for (const d of eachDay(r.from, r.to)) if (working(d)) m.set(d, Math.max(m.get(d) ?? 0, r.half ? 0.5 : 1));
  }
  return out;
}
