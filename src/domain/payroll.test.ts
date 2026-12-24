import { describe, expect, it } from 'vitest';
import { payLine } from './payroll';
import type { Member } from './types';

const hr = (amount: number | null): Member['hr'] => ({ employeeCode: '', employment: 'full_time', phone: '', dob: null, address: '', emergency: null, documents: [], salary: amount == null ? null : { amount, currency: 'INR' } });
const person = (amount: number | null, joinedOn = '2026-04-01', leftOn: string | null = null) => ({ joinedOn, leftOn, hr: hr(amount) });

describe('a month’s pay', () => {
  it('is the whole salary for a whole month with no pay lost', () => {
    expect(payLine(person(31000), '2026-12', { lop: 0 })).toMatchObject({ monthDays: 31, employedDays: 31, lop: 0, paidDays: 31, gross: 31000, deduction: 0, net: 31000 });
  });

  it('loses a day’s worth for each day of pay lost, a day being the salary over the month’s calendar days', () => {
    expect(payLine(person(31000), '2026-12', { lop: 2.5 })).toMatchObject({ perDay: 1000, lop: 2.5, paidDays: 28.5, deduction: 2500, net: 28500 });
    // The same two days cost more in a shorter month.
    expect(payLine(person(30000), '2026-11', { lop: 2 })).toMatchObject({ monthDays: 30, deduction: 2000, net: 28000 });
  });

  it('pays for the days employed when someone joins or leaves inside the month', () => {
    expect(payLine(person(31000, '2026-12-17'), '2026-12', { lop: 0 })).toMatchObject({ employedDays: 15, gross: 15000, net: 15000 });
    expect(payLine(person(31000, '2026-04-01', '2026-12-10'), '2026-12', { lop: 1 })).toMatchObject({ employedDays: 10, gross: 10000, deduction: 1000, net: 9000 });
    // Not here at all that month.
    expect(payLine(person(31000, '2027-01-05'), '2026-12', { lop: 0 })).toMatchObject({ employedDays: 0, gross: 0, net: 0 });
  });

  it('never takes off more than there is, and says nothing about money when no salary is set', () => {
    expect(payLine(person(31000, '2026-12-30'), '2026-12', { lop: 5 })).toMatchObject({ employedDays: 2, lop: 2, paidDays: 0, net: 0 });
    expect(payLine(person(null), '2026-12', { lop: 3 })).toMatchObject({ salary: null, lop: 3, paidDays: 28, gross: null, deduction: null, net: null });
  });
});
