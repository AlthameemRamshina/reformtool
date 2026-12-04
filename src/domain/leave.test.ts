import { describe, expect, it } from 'vitest';
import { weekday } from '@/lib/dates';
import { balanceFor, coverOf, entitlement, leaveDaysIn, leaveMap, overlaps, requestProblem, type BalanceInput, type IsWorking } from './leave';
import { at, mkLeave, mkLeaveType, TENANT } from './testkit';
import type { LeaveAdjustment, LeaveRequest } from './types';

// Monday to Saturday, with two holidays.
const HOLIDAYS = new Set(['2026-11-30', '2026-12-25']);
const isWorking: IsWorking = (d) => weekday(d) !== 0 && !HOLIDAYS.has(d);
const casual = mkLeaveType({ id: 'lt_casual', name: 'Casual leave', allowance: 12, carryForwardMax: 5, prorate: true, allowHalfDay: true });

describe('how many days a request is', () => {
  it('counts working days only: no weekly off, no holiday', () => {
    // Fri 27, Sat 28, (Sun 29), (Mon 30 holiday), Tue 1.
    expect(leaveDaysIn({ from: '2026-11-27', to: '2026-12-01', half: null }, isWorking)).toBe(3);
    expect(leaveDaysIn({ from: '2026-12-01', to: '2026-12-01', half: null }, isWorking)).toBe(1);
    expect(leaveDaysIn({ from: '2026-11-29', to: '2026-11-30', half: null }, isWorking)).toBe(0);
    expect(leaveDaysIn({ from: '2026-12-07', to: '2026-12-12', half: null }, isWorking)).toBe(6);
    expect(leaveDaysIn({ from: '2026-12-07', to: '2026-12-13', half: null }, isWorking)).toBe(6);
  });

  it('counts half of one day for a half day, and nothing on a day off', () => {
    expect(leaveDaysIn({ from: '2026-12-01', to: '2026-12-01', half: 'first' }, isWorking)).toBe(0.5);
    expect(leaveDaysIn({ from: '2026-11-29', to: '2026-11-29', half: 'second' }, isWorking)).toBe(0);
  });

  it('clips to a window', () => {
    const req = { from: '2026-11-27', to: '2026-12-03', half: null };
    expect(leaveDaysIn(req, isWorking)).toBe(5);
    expect(leaveDaysIn(req, isWorking, { from: '2026-12-01', to: '2026-12-31' })).toBe(3);
    expect(leaveDaysIn(req, isWorking, { from: '2026-11-01', to: '2026-11-30' })).toBe(2);
    expect(leaveDaysIn(req, isWorking, { from: '2027-01-01', to: '2027-12-31' })).toBe(0);
    expect(leaveDaysIn({ from: '2026-12-05', to: '2026-12-01', half: null }, isWorking)).toBe(0);
  });

  it('knows when two requests overlap, edges included', () => {
    const a = { from: '2026-12-01', to: '2026-12-03' };
    expect(overlaps(a, { from: '2026-12-03', to: '2026-12-05' })).toBe(true);
    expect(overlaps(a, { from: '2026-12-04', to: '2026-12-05' })).toBe(false);
    expect(overlaps(a, { from: '2026-11-20', to: '2026-12-01' })).toBe(true);
    expect(overlaps(a, { from: '2026-12-02', to: '2026-12-02' })).toBe(true);
    expect(overlaps(a, { from: '2026-11-01', to: '2026-12-31' })).toBe(true);
  });
});

describe('what a request must satisfy', () => {
  const ok = { userId: 'u_a', from: '2026-12-08', to: '2026-12-09', half: null as LeaveRequest['half'] };
  const check = (req: Partial<typeof ok> & { id?: string }, others: LeaveRequest[] = [], type = casual) => requestProblem({ ...ok, ...req }, type, others, isWorking, '2026-06-01');

  it('accepts a good one', () => {
    expect(check({})).toBeNull();
    expect(check({ from: '2026-12-08', to: '2026-12-08', half: 'first' })).toBeNull();
  });

  it('needs a leave type that is still in use', () => {
    expect(requestProblem(ok, undefined, [], isWorking, '2026-06-01')).toBe('Choose a leave type.');
    expect(check({}, [], { ...casual, archivedAt: at('2026-10-01') })).toBe('Choose a leave type.');
  });

  it('needs dates in order, and not before joining', () => {
    expect(check({ from: '2026-12-09', to: '2026-12-08' })).toBe('The last day is before the first day.');
    expect(check({ from: '2026-05-29', to: '2026-06-02' })).toBe('Leave cannot start before the joining date.');
    expect(check({ from: '2026-06-01', to: '2026-06-02' })).toBeNull();
  });

  it('keeps a half day to one date and to types that allow it', () => {
    expect(check({ half: 'first' })).toBe('A half day is for a single date.');
    expect(check({ from: '2026-12-08', to: '2026-12-08', half: 'second' }, [], { ...casual, name: 'Sick leave', allowHalfDay: false })).toBe('Sick leave cannot be taken as a half day.');
  });

  it('refuses dates that are all days off', () => {
    expect(check({ from: '2026-11-29', to: '2026-11-30' })).toBe('Those dates are all holidays or weekly offs, so no leave is needed.');
    expect(check({ from: '2026-12-25', to: '2026-12-25', half: 'first' })).toBe('Those dates are all holidays or weekly offs, so no leave is needed.');
  });

  it('refuses an overlap with a request that is pending or approved', () => {
    const approved = mkLeave('u_a', '2026-12-09', '2026-12-11', { id: 'r1', status: 'approved' });
    const pending = mkLeave('u_a', '2026-12-09', '2026-12-11', { id: 'r2', status: 'pending' });
    expect(check({}, [approved])).toBe('This overlaps a request from 9 Dec 2026 to 11 Dec 2026 that is approved.');
    expect(check({}, [pending])).toBe('This overlaps a request from 9 Dec 2026 to 11 Dec 2026 that is pending.');
  });

  it('ignores declined and cancelled requests, other people’s, and the request being edited', () => {
    expect(check({}, [mkLeave('u_a', '2026-12-09', '2026-12-11', { status: 'declined' })])).toBeNull();
    expect(check({}, [mkLeave('u_a', '2026-12-09', '2026-12-11', { status: 'cancelled' })])).toBeNull();
    expect(check({}, [mkLeave('u_b', '2026-12-09', '2026-12-11', { status: 'approved' })])).toBeNull();
    expect(check({ id: 'r1' }, [mkLeave('u_a', '2026-12-08', '2026-12-09', { id: 'r1', status: 'pending' })])).toBeNull();
    expect(check({}, [mkLeave('u_a', '2026-12-10', '2026-12-11', { status: 'approved' })])).toBeNull();
  });
});

describe('a year’s allowance', () => {
  const Y = ['2026-04-01', '2027-03-31'] as const;

  it('is the whole allowance for someone there all year', () => {
    expect(entitlement(casual, '2024-01-15', ...Y)).toBe(12);
    expect(entitlement(casual, '2026-04-01', ...Y)).toBe(12);
  });

  it('is a share by months left, counting the month of joining, to the nearest half day', () => {
    expect(entitlement(casual, '2026-04-02', ...Y)).toBe(12); // joined in the first month
    expect(entitlement(casual, '2026-07-15', ...Y)).toBe(9); // July to March
    expect(entitlement(casual, '2027-01-10', ...Y)).toBe(3);
    expect(entitlement(casual, '2027-03-31', ...Y)).toBe(1);
    expect(entitlement({ ...casual, allowance: 15 }, '2026-10-20', ...Y)).toBe(7.5);
    expect(entitlement({ ...casual, allowance: 14 }, '2027-03-01', ...Y)).toBe(1); // 1.17 → 1
    expect(entitlement({ ...casual, allowance: 18 }, '2027-02-14', ...Y)).toBe(3);
    expect(entitlement({ ...casual, allowance: 10 }, '2026-12-01', ...Y)).toBe(3.5); // 3.33 → 3.5
  });

  it('is nothing for someone who joins after the year, or for a type with no allowance', () => {
    expect(entitlement(casual, '2027-04-01', ...Y)).toBe(0);
    expect(entitlement({ ...casual, allowance: 0 }, '2024-01-01', ...Y)).toBe(0);
  });

  it('is the whole allowance when the type does not prorate', () => {
    expect(entitlement({ ...casual, prorate: false }, '2027-01-10', ...Y)).toBe(12);
  });
});

describe('a balance', () => {
  const adj = (on: string, days: number, userId = 'u_a', typeId = 'lt_casual'): LeaveAdjustment => ({ id: `adj_${on}_${days}`, tenantId: TENANT, userId, typeId, on, days, reason: '', by: null, at: at(on) });
  const requests: LeaveRequest[] = [
    mkLeave('u_a', '2025-03-03', '2025-03-07'), // 5 days in 2025
    mkLeave('u_a', '2026-11-02', '2026-11-04'), // 3 days in 2026
    mkLeave('u_a', '2026-12-10', '2026-12-10', { status: 'pending' }),
    mkLeave('u_a', '2026-12-30', '2027-01-02'), // Wed, Thu | Fri, Sat: two days each side of the year
    mkLeave('u_a', '2026-08-03', '2026-08-07', { status: 'declined' }),
    mkLeave('u_a', '2026-09-01', '2026-09-03', { status: 'cancelled' }),
    mkLeave('u_b', '2026-06-01', '2026-06-10'), // someone else
    mkLeave('u_a', '2026-06-01', '2026-06-02', { typeId: 'lt_sick' }), // another type
  ];
  const input = (on: string, p: Partial<BalanceInput> = {}): BalanceInput => ({ type: casual, userId: 'u_a', joinedOn: '2025-01-01', on, startMonth: 1, requests, adjustments: [adj('2026-02-01', 1), adj('2026-02-01', 4, 'u_b'), adj('2025-06-01', 9, 'u_a', 'lt_sick')], isWorking, ...p });

  it('is derived for the leave year the date falls in', () => {
    const b = balanceFor(input('2026-12-02'));
    expect(b).toMatchObject({ typeId: 'lt_casual', yearStart: '2026-01-01', yearEnd: '2026-12-31', yearLabel: '2026' });
  });

  it('adds allowance, what was carried and adjustments, and takes off approved days', () => {
    const y2025 = balanceFor(input('2025-08-01'));
    expect(y2025).toMatchObject({ entitled: 12, carried: 0, adjusted: 0, taken: 5, pending: 0, left: 7 });
    const y2026 = balanceFor(input('2026-12-02'));
    // 7 left in 2025, capped at 5. 3 days in November and the two December days of the year-end request.
    expect(y2026).toMatchObject({ entitled: 12, carried: 5, adjusted: 1, taken: 5, pending: 1, left: 13 });
  });

  it('does not take pending days off until they are approved', () => {
    const b = balanceFor(input('2026-12-02'));
    expect(b.pending).toBe(1);
    expect(b.left).toBe(b.entitled + b.carried + b.adjusted - b.taken);
  });

  it('splits a request across the year boundary, each part against its own year', () => {
    const y2027 = balanceFor(input('2027-01-15'));
    expect(y2027.taken).toBe(2);
    // 13 left in 2026, capped at 5.
    expect(y2027).toMatchObject({ entitled: 12, carried: 5, adjusted: 0, left: 15, yearLabel: '2027' });
    expect(balanceFor(input('2026-12-02')).taken + y2027.taken - 3).toBe(4); // the request's four days, counted once
  });

  it('caps what carries forward, and carries nothing for a type that does not', () => {
    expect(balanceFor(input('2026-12-02', { type: { ...casual, carryForwardMax: 2 } })).carried).toBe(2);
    expect(balanceFor(input('2026-12-02', { type: { ...casual, carryForwardMax: 0 } })).carried).toBe(0);
    expect(balanceFor(input('2026-12-02', { type: { ...casual, carryForwardMax: 30 } })).carried).toBe(7);
  });

  it('never carries a negative balance forward', () => {
    const over = [mkLeave('u_a', '2025-03-03', '2025-03-22')]; // 18 working days against 12
    const b = balanceFor(input('2026-06-01', { requests: over, adjustments: [] }));
    expect(balanceFor(input('2025-06-01', { requests: over, adjustments: [] })).left).toBe(-6);
    expect(b.carried).toBe(0);
    expect(b.left).toBe(12);
  });

  it('starts the chain in the year the person joined', () => {
    // Joined July 2025: 6 of 12 for that year, nothing carried into it.
    const first = balanceFor(input('2025-08-01', { joinedOn: '2025-07-10', requests: [], adjustments: [] }));
    expect(first).toMatchObject({ entitled: 6, carried: 0, left: 6 });
    const second = balanceFor(input('2026-08-01', { joinedOn: '2025-07-10', requests: [], adjustments: [] }));
    expect(second).toMatchObject({ entitled: 12, carried: 5, left: 17 });
    // Someone who joined long ago does not recurse forever or pile up carry.
    const old = balanceFor(input('2026-08-01', { joinedOn: '2012-03-01', requests: [], adjustments: [] }));
    expect(old).toMatchObject({ entitled: 12, carried: 5, left: 17 });
  });

  it('works for a leave year that starts in April', () => {
    const b = balanceFor(input('2026-12-02', { startMonth: 4, joinedOn: '2026-07-15', adjustments: [] }));
    expect(b).toMatchObject({ yearStart: '2026-04-01', yearEnd: '2027-03-31', yearLabel: '2026-27', entitled: 9, carried: 0 });
    // The November days and all four year-end days fall in this one year.
    expect(b.taken).toBe(7);
    expect(b.left).toBe(2);
  });

  it('counts an opening balance typed in for a year', () => {
    const b = balanceFor(input('2026-12-02', { adjustments: [adj('2026-01-01', 3), adj('2026-12-31', -1), adj('2027-01-01', 8)] }));
    expect(b.adjusted).toBe(2);
  });
});

describe('what approving would do', () => {
  const balance = (left: number) => ({ typeId: 'lt_casual', yearStart: '2026-01-01', yearEnd: '2026-12-31', yearLabel: '2026', entitled: 12, carried: 0, adjusted: 0, taken: 12 - left, pending: 0, left });

  it('covers a request the balance can take', () => {
    expect(coverOf({ from: '2026-12-08', to: '2026-12-09', half: null }, balance(5), casual, isWorking)).toEqual({ days: 2, covered: 2, over: 0 });
  });
  it('says how many days run past the balance: those are loss of pay', () => {
    expect(coverOf({ from: '2026-12-07', to: '2026-12-10', half: null }, balance(2), casual, isWorking)).toEqual({ days: 4, covered: 2, over: 2 });
    expect(coverOf({ from: '2026-12-07', to: '2026-12-10', half: null }, balance(0), casual, isWorking)).toEqual({ days: 4, covered: 0, over: 4 });
    expect(coverOf({ from: '2026-12-07', to: '2026-12-10', half: null }, balance(-3), casual, isWorking)).toEqual({ days: 4, covered: 0, over: 4 });
    expect(coverOf({ from: '2026-12-08', to: '2026-12-08', half: 'first' }, balance(0.5), casual, isWorking)).toEqual({ days: 0.5, covered: 0.5, over: 0 });
  });
  it('has nothing to cover for unpaid leave or a type with no allowance', () => {
    expect(coverOf({ from: '2026-12-07', to: '2026-12-10', half: null }, balance(2), { ...casual, paid: false }, isWorking)).toEqual({ days: 4, covered: 0, over: 0 });
    expect(coverOf({ from: '2026-12-07', to: '2026-12-10', half: null }, balance(2), { ...casual, allowance: 0 }, isWorking)).toEqual({ days: 4, covered: 0, over: 0 });
  });
  it('counts only the days inside the balance’s year', () => {
    expect(coverOf({ from: '2026-12-30', to: '2027-01-02', half: null }, balance(5), casual, isWorking)).toEqual({ days: 2, covered: 2, over: 0 });
  });
});

describe('the leave map for capacity', () => {
  it('marks each working day of approved leave, half days as half', () => {
    const map = leaveMap(
      [
        mkLeave('u_a', '2026-11-27', '2026-12-01'),
        mkLeave('u_a', '2026-12-08', '2026-12-08', { half: 'first' }),
        mkLeave('u_b', '2026-12-08', '2026-12-08'),
        mkLeave('u_a', '2026-12-15', '2026-12-16', { status: 'pending' }),
        mkLeave('u_a', '2026-12-17', '2026-12-17', { status: 'declined' }),
      ],
      () => isWorking,
    );
    expect(Object.fromEntries(map.get('u_a')!)).toEqual({ '2026-11-27': 1, '2026-11-28': 1, '2026-12-01': 1, '2026-12-08': 0.5 });
    expect(Object.fromEntries(map.get('u_b')!)).toEqual({ '2026-12-08': 1 });
  });

  it('can include pending requests when asked', () => {
    const map = leaveMap([mkLeave('u_a', '2026-12-15', '2026-12-16', { status: 'pending' })], () => isWorking, ['approved', 'pending']);
    expect([...map.get('u_a')!.keys()]).toEqual(['2026-12-15', '2026-12-16']);
  });

  it('uses each person’s own working days', () => {
    const map = leaveMap([mkLeave('u_a', '2026-12-05', '2026-12-07'), mkLeave('u_b', '2026-12-05', '2026-12-07')], (userId) => (userId === 'u_a' ? isWorking : (d) => weekday(d) !== 0 && weekday(d) !== 6));
    expect([...map.get('u_a')!.keys()]).toEqual(['2026-12-05', '2026-12-07']);
    expect([...map.get('u_b')!.keys()]).toEqual(['2026-12-07']);
  });

  it('keeps the larger share when a half day and a full day land on one date', () => {
    const map = leaveMap([mkLeave('u_a', '2026-12-08', '2026-12-08', { half: 'first' }), mkLeave('u_a', '2026-12-08', '2026-12-08')], () => isWorking);
    expect(map.get('u_a')!.get('2026-12-08')).toBe(1);
  });
});
