/**
 * Payroll: what a month's attendance makes of a monthly salary.
 *
 * Nothing is stored. A person's pay for a month is their salary for the days of it they were
 * employed, less the days of pay lost: absences, unpaid leave, half days, and the late-mark
 * rule, all of which attendance already counts (`summarize`). A day is worth the salary
 * divided by the calendar days of that month.
 *
 * Days before the workspace began counting attendance are paid in full: nobody was marked
 * then, so nothing can be held against them.
 */
import { daysInMonth, eachDay, maxDate, minDate, monthEnd, monthStart, type ISODate, type MonthKey } from '@/lib/dates';
import type { AttendanceSummary } from './attendance';
import type { Currency, Member } from './types';

export interface PayLine {
  /** Calendar days in the month. */
  monthDays: number;
  /** Calendar days of the month the person was employed. */
  employedDays: number;
  /** Days of pay lost so far in the month, the late-mark rule included. */
  lop: number;
  /** employedDays less lop. */
  paidDays: number;
  salary: number | null;
  currency: Currency | null;
  /** What one day is worth. Null when no salary is set. */
  perDay: number | null;
  /** The salary for the days employed: the whole of it for a whole month. */
  gross: number | null;
  /** What the lost days take off. */
  deduction: number | null;
  net: number | null;
}

const rupees = (n: number) => Math.round(n);

export function payLine(member: Pick<Member, 'joinedOn' | 'leftOn' | 'hr'>, month: MonthKey, summary: Pick<AttendanceSummary, 'lop'>): PayLine {
  const first = monthStart(month);
  const last = monthEnd(month);
  const from = maxDate(first, member.joinedOn);
  const to: ISODate = member.leftOn ? minDate(last, member.leftOn) : last;
  const monthDays = daysInMonth(month);
  const employedDays = from <= to ? eachDay(from, to).length : 0;
  const lop = Math.min(employedDays, summary.lop);
  const pay = member.hr.salary;
  const base: PayLine = { monthDays, employedDays, lop, paidDays: employedDays - lop, salary: pay?.amount ?? null, currency: pay?.currency ?? null, perDay: null, gross: null, deduction: null, net: null };
  if (!pay) return base;
  const perDay = pay.amount / monthDays;
  const gross = rupees(perDay * employedDays);
  const deduction = Math.min(gross, rupees(perDay * lop));
  return { ...base, perDay, gross, deduction, net: gross - deduction };
}
