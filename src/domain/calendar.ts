/**
 * Days that come round every year: birthdays and the company's own dates.
 *
 * Pure. A person's birthday travels as a month and a day ('MM-DD') and nothing else: the
 * year of birth is never part of it, so nothing built on this can say how old anyone is.
 */
import { parts, type ISODate } from '@/lib/dates';
import type { CompanyDay, ID } from './types';

/** 'MM-DD'. */
export type MonthDay = string;

const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

export const monthDayOf = (d: ISODate): MonthDay => d.slice(5);

const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** A real day of a real month: '02-29' is one, '02-30' and '13-01' are not. */
export function isMonthDay(s: unknown): s is MonthDay {
  if (typeof s !== 'string' || !/^\d{2}-\d{2}$/.test(s)) return false;
  const m = Number(s.slice(0, 2));
  const d = Number(s.slice(3));
  return m >= 1 && m <= 12 && d >= 1 && d <= DAYS_IN[m - 1];
}

export const monthDay = (month: number, day: number): MonthDay => `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** The birthday a person's record gives: the day and month of the date of birth if there is one, else the birthday kept without a year. */
export function birthdayOf(hr: { dob: ISODate | null; birthday?: string | null }): MonthDay | null {
  if (hr.dob) return monthDayOf(hr.dob);
  return isMonthDay(hr.birthday) ? hr.birthday : null;
}

/** The date a yearly day falls on in `year`. 29 February is kept on the 28th in a year that has none. */
export function yearlyOn(md: MonthDay, year: number): ISODate {
  return md === '02-29' && !isLeap(year) ? `${year}-02-28` : `${year}-${md}`;
}

/** Every date a yearly day falls on from `from` to `to`, both included, in order. */
export function yearlyBetween(md: MonthDay, from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let y = parts(from).y; y <= parts(to).y; y++) {
    const d = yearlyOn(md, y);
    if (d >= from && d <= to) out.push(d);
  }
  return out;
}

/** The next date a yearly day falls on, today included. */
export function nextYearly(md: MonthDay, today: ISODate): ISODate {
  const y = parts(today).y;
  const thisYear = yearlyOn(md, y);
  return thisYear >= today ? thisYear : yearlyOn(md, y + 1);
}

export interface CompanyDayOn {
  day: CompanyDay;
  date: ISODate;
  /** Whole years since the day itself, for the company's birthday once it is a year old. Null otherwise. */
  years: number | null;
}

/**
 * The company days that fall from `from` to `to`, in date order. A yearly day comes round
 * from its own date onwards, never before it: a company founded in 2019 had no birthday in 2018.
 */
export function companyDaysBetween(days: readonly CompanyDay[], from: ISODate, to: ISODate): CompanyDayOn[] {
  const out: CompanyDayOn[] = [];
  for (const day of days) {
    if (!day.yearly) {
      if (day.date >= from && day.date <= to) out.push({ day, date: day.date, years: null });
      continue;
    }
    for (const date of yearlyBetween(monthDayOf(day.date), from, to)) {
      if (date < day.date) continue;
      const years = parts(date).y - parts(day.date).y;
      out.push({ day, date, years: day.kind === 'birthday' && years > 0 ? years : null });
    }
  }
  return out.sort((a, b) => (a.date === b.date ? a.day.name.localeCompare(b.day.name) : a.date < b.date ? -1 : 1));
}

export interface BirthdayOn {
  userId: ID;
  date: ISODate;
}

/** Whose birthday falls from `from` to `to`, in date order. */
export function birthdaysBetween(birthdays: ReadonlyMap<ID, MonthDay>, from: ISODate, to: ISODate): BirthdayOn[] {
  const out: BirthdayOn[] = [];
  for (const [userId, md] of birthdays) for (const date of yearlyBetween(md, from, to)) out.push({ userId, date });
  return out.sort((a, b) => (a.date === b.date ? (a.userId < b.userId ? -1 : 1) : a.date < b.date ? -1 : 1));
}

/** "1st", "2nd", "3rd", "11th", "22nd". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}
