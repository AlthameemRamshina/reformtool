import { describe, expect, it } from 'vitest';
import { birthdayOf, birthdaysBetween, companyDaysBetween, isMonthDay, monthDay, monthDayOf, nextYearly, ordinal, yearlyBetween, yearlyOn } from './calendar';
import type { CompanyDay } from './types';

const day = (over: Partial<CompanyDay>): CompanyDay => ({ id: 'cd', tenantId: 't', kind: 'event', name: 'A day', date: '2026-06-10', yearly: false, note: '', createdAt: '2026-01-01T00:00:00.000Z', createdBy: null, ...over });

describe('a day that comes round every year', () => {
  it('falls on the same month and day each year', () => {
    expect(yearlyOn('03-14', 2027)).toBe('2027-03-14');
    expect(monthDayOf('1994-11-05')).toBe('11-05');
  });

  it('keeps 29 February on the 28th in a year without one, and on the 29th in a leap year', () => {
    expect(yearlyOn('02-29', 2027)).toBe('2027-02-28');
    expect(yearlyOn('02-29', 2028)).toBe('2028-02-29');
    expect(yearlyOn('02-29', 2100)).toBe('2100-02-28');
    expect(yearlyOn('02-29', 2000)).toBe('2000-02-29');
  });

  it('lists each time it falls in a range, across a year end', () => {
    expect(yearlyBetween('01-02', '2026-12-01', '2027-01-31')).toEqual(['2027-01-02']);
    expect(yearlyBetween('12-31', '2026-12-01', '2028-01-31')).toEqual(['2026-12-31', '2027-12-31']);
    expect(yearlyBetween('06-10', '2026-07-01', '2026-12-31')).toEqual([]);
    // Both ends count.
    expect(yearlyBetween('12-01', '2026-12-01', '2026-12-01')).toEqual(['2026-12-01']);
  });

  it('comes next today if it is today, else later this year, else next year', () => {
    expect(nextYearly('12-03', '2026-12-03')).toBe('2026-12-03');
    expect(nextYearly('12-25', '2026-12-03')).toBe('2026-12-25');
    expect(nextYearly('12-02', '2026-12-03')).toBe('2027-12-02');
    expect(nextYearly('02-29', '2027-03-01')).toBe('2028-02-29');
    expect(nextYearly('02-29', '2026-12-03')).toBe('2027-02-28');
  });
});

describe('company days', () => {
  it('a one-off day happens once', () => {
    const outing = day({ name: 'Team outing', date: '2026-12-19' });
    expect(companyDaysBetween([outing], '2026-12-01', '2026-12-31').map((o) => [o.date, o.years])).toEqual([['2026-12-19', null]]);
    expect(companyDaysBetween([outing], '2027-12-01', '2027-12-31')).toEqual([]);
  });

  it('the company’s birthday comes round every year and counts the years', () => {
    const founded = day({ kind: 'birthday', name: 'Company birthday', date: '2019-03-14', yearly: true });
    expect(companyDaysBetween([founded], '2027-03-01', '2027-03-31').map((o) => [o.date, o.years])).toEqual([['2027-03-14', 8]]);
    // The day it was founded is the day itself, not a birthday yet.
    expect(companyDaysBetween([founded], '2019-03-01', '2019-03-31').map((o) => [o.date, o.years])).toEqual([['2019-03-14', null]]);
    // And there was none before that.
    expect(companyDaysBetween([founded], '2018-01-01', '2018-12-31')).toEqual([]);
    expect(companyDaysBetween([founded], '2026-12-01', '2028-12-31').map((o) => o.years)).toEqual([8, 9]);
  });

  it('a yearly day that is not the birthday repeats without a count', () => {
    const annual = day({ name: 'Annual day', date: '2024-08-20', yearly: true });
    expect(companyDaysBetween([annual], '2026-08-01', '2026-08-31').map((o) => [o.date, o.years])).toEqual([['2026-08-20', null]]);
  });

  it('comes back in date order, by name on the same day', () => {
    const a = day({ id: 'a', name: 'Zest', date: '2026-12-10' });
    const b = day({ id: 'b', name: 'Alpha', date: '2026-12-10' });
    const c = day({ id: 'c', name: 'Earlier', date: '2026-12-02' });
    expect(companyDaysBetween([a, b, c], '2026-12-01', '2026-12-31').map((o) => o.day.name)).toEqual(['Earlier', 'Alpha', 'Zest']);
  });
});

describe('birthdays', () => {
  it('lists whose birthday falls in a range, in date order, and knows nothing of the year of birth', () => {
    const birthdays = new Map([
      ['u_b', '12-20'],
      ['u_a', '12-05'],
      ['u_c', '01-02'],
      ['u_leap', '02-29'],
    ]);
    expect(birthdaysBetween(birthdays, '2026-12-01', '2026-12-31')).toEqual([
      { userId: 'u_a', date: '2026-12-05' },
      { userId: 'u_b', date: '2026-12-20' },
    ]);
    expect(birthdaysBetween(birthdays, '2026-12-28', '2027-03-01')).toEqual([
      { userId: 'u_c', date: '2027-01-02' },
      { userId: 'u_leap', date: '2027-02-28' },
    ]);
  });
});

describe('a birthday kept as a day and a month', () => {
  it('is a real day of a real month, written MM-DD', () => {
    for (const ok of ['01-01', '02-29', '04-30', '12-31']) expect(isMonthDay(ok), ok).toBe(true);
    for (const bad of ['02-30', '04-31', '13-01', '00-10', '06-00', '6-5', '2026-06-05', '', null, undefined, 605]) expect(isMonthDay(bad), String(bad)).toBe(false);
    expect(monthDay(3, 4)).toBe('03-04');
    expect(monthDay(11, 20)).toBe('11-20');
    // The dialog builds it from what was typed, and only then asks whether the day exists.
    expect(isMonthDay(monthDay(2, 30))).toBe(false);
  });

  it('comes from the date of birth when there is one, and from the day and month otherwise', () => {
    expect(birthdayOf({ dob: '1994-11-05' })).toBe('11-05');
    expect(birthdayOf({ dob: null, birthday: '03-14' })).toBe('03-14');
    // The date of birth is the fuller record, so it wins.
    expect(birthdayOf({ dob: '1994-11-05', birthday: '03-14' })).toBe('11-05');
    expect(birthdayOf({ dob: null })).toBeNull();
    expect(birthdayOf({ dob: null, birthday: null })).toBeNull();
    expect(birthdayOf({ dob: null, birthday: '02-30' })).toBeNull();
  });
});

describe('ordinal', () => {
  it('reads as a person would say it', () => {
    expect([1, 2, 3, 4, 8, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '8th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th']);
  });
});
