import { describe, expect, it } from 'vitest';
import { dayRecord, distanceM, shiftWorkingDays, STATUS_LABEL, summarize, type DayInput, type DayLeave, type DayRecord } from './attendance';
import { at, mkAttendance, mkShift, TZ } from './testkit';
import type { Attendance } from './types';

const shift = mkShift(); // Mon–Fri 09:30–18:30, Sat 09:30–14:00, Sun off; grace 10, half day after 120 late or under 480 worked
const TODAY = '2026-12-02'; // Wednesday
const PAID: DayLeave = { typeId: 'lt_casual', name: 'Casual leave', paid: true, half: null };
const UNPAID: DayLeave = { typeId: 'lt_lop', name: 'Loss of pay', paid: false, half: null };

function day(date: string, p: Partial<DayInput> = {}): DayRecord {
  return dayRecord({ date, today: TODAY, now: at(TODAY, '11:00'), tz: TZ, member: { joinedOn: '2026-01-01', leftOn: null }, shift, record: null, leave: null, holiday: null, officeRadiusM: 200, ...p });
}
const mark = (date: string, inTime: string, outTime: string | null, p: Partial<Attendance> = {}) => mkAttendance('u_a', date, inTime, outTime, p);

describe('a day that is not counted', () => {
  it('is nothing before joining or after leaving', () => {
    const before = day('2025-12-31');
    expect(before.status).toBe('na');
    expect(before.counts).toBe(false);
    expect(day('2026-12-01', { member: { joinedOn: '2026-01-01', leftOn: '2026-11-30' } }).status).toBe('na');
    expect(day('2026-11-30', { member: { joinedOn: '2026-01-01', leftOn: '2026-11-30' } }).status).toBe('absent');
    expect(day('2026-01-01', { member: { joinedOn: '2026-01-01', leftOn: null } }).status).toBe('absent');
  });

  it('is a weekly off on a day the shift does not work', () => {
    const r = day('2026-11-29'); // Sunday
    expect(r).toMatchObject({ status: 'off', counts: false, presentDays: 0, absentDays: 0, lop: 0, shift: null });
  });

  it('is a holiday, and keeps its name', () => {
    const r = day('2026-12-01', { holiday: 'Founders’ day' });
    expect(r).toMatchObject({ status: 'holiday', holiday: 'Founders’ day', counts: false, absentDays: 0, lop: 0 });
  });

  it('reads a holiday on a weekly off as the weekly off', () => {
    expect(day('2026-11-29', { holiday: 'Festival' }).status).toBe('off');
  });

  it('is an extra day when someone checks in on an off day or a holiday', () => {
    const sunday = day('2026-11-29', { record: mark('2026-11-29', '10:00', '14:00') });
    expect(sunday).toMatchObject({ status: 'present', extraDay: true, counts: false, presentDays: 0, lop: 0, workedMin: 240 });
    const holiday = day('2026-12-01', { holiday: 'Founders’ day', record: mark('2026-12-01', '10:00', '13:00') });
    expect(holiday).toMatchObject({ status: 'present', extraDay: true, counts: false });
    // Leave on a holiday is not leave: the day was never owed.
    expect(day('2026-12-01', { holiday: 'Founders’ day', leave: PAID })).toMatchObject({ status: 'holiday', leaveDays: 0 });
  });
});

describe('leave', () => {
  it('is a full day of paid leave with no pay lost', () => {
    expect(day('2026-12-01', { leave: PAID })).toMatchObject({ status: 'leave', leaveDays: 1, presentDays: 0, absentDays: 0, lop: 0, counts: true });
  });

  it('is a full day of unpaid leave with the day’s pay lost', () => {
    expect(day('2026-12-01', { leave: UNPAID })).toMatchObject({ status: 'leave', leaveDays: 1, lop: 1, counts: true });
  });

  it('shows leave still to come without counting it yet', () => {
    expect(day('2026-12-10', { leave: PAID })).toMatchObject({ status: 'leave', leaveDays: 1, counts: false });
    expect(day(TODAY, { leave: PAID })).toMatchObject({ status: 'leave', counts: true });
  });

  it('wins over a check-in on a day of full leave', () => {
    expect(day('2026-12-01', { leave: PAID, record: mark('2026-12-01', '09:30', '18:30') })).toMatchObject({ status: 'leave', presentDays: 0, leaveDays: 1 });
  });

  describe('for half a day', () => {
    const half: DayLeave = { ...PAID, half: 'first' };
    const halfUnpaid: DayLeave = { ...UNPAID, half: 'second' };

    it('with a check-in is half present, half leave', () => {
      expect(day('2026-12-01', { leave: half, record: mark('2026-12-01', '14:00', '18:30') })).toMatchObject({ status: 'half_leave', presentDays: 0.5, leaveDays: 0.5, absentDays: 0, lop: 0, counts: true, late: false });
      expect(day('2026-12-01', { leave: halfUnpaid, record: mark('2026-12-01', '09:30', '13:30') })).toMatchObject({ status: 'half_leave', presentDays: 0.5, leaveDays: 0.5, lop: 0.5 });
    });

    it('with no check-in on a past day is half leave, half absent', () => {
      expect(day('2026-12-01', { leave: half })).toMatchObject({ status: 'half_leave', presentDays: 0, leaveDays: 0.5, absentDays: 0.5, lop: 0.5, counts: true });
      expect(day('2026-12-01', { leave: halfUnpaid })).toMatchObject({ status: 'half_leave', absentDays: 0.5, lop: 1 });
    });

    it('with no check-in yet today is still pending', () => {
      expect(day(TODAY, { leave: half })).toMatchObject({ status: 'pending', leaveDays: 0.5, absentDays: 0, lop: 0, counts: false });
    });

    it('on a day to come is upcoming', () => {
      expect(day('2026-12-10', { leave: half })).toMatchObject({ status: 'upcoming', leaveDays: 0.5, counts: false });
    });
  });
});

describe('a check-in', () => {
  const D = '2026-12-01'; // Tuesday, shift 09:30–18:30

  it('on time, a full day worked, is present', () => {
    expect(day(D, { record: mark(D, '09:30', '18:30') })).toMatchObject({ status: 'present', late: false, lateMin: 0, presentDays: 1, absentDays: 0, lop: 0, counts: true, workedMin: 540, inTime: '09:30', outTime: '18:30', missedOut: false, extraDay: false });
    expect(day(D, { record: mark(D, '09:10', '18:30') })).toMatchObject({ status: 'present', late: false, lateMin: 0 }); // early is not negative lateness
  });

  it('is not late inside the grace period, and is one minute past it', () => {
    expect(day(D, { record: mark(D, '09:35', '18:30') })).toMatchObject({ status: 'present', late: false, lateMin: 5 });
    expect(day(D, { record: mark(D, '09:40', '18:30') })).toMatchObject({ status: 'present', late: false, lateMin: 10 });
    expect(day(D, { record: mark(D, '09:41', '18:30') })).toMatchObject({ status: 'present', late: true, lateMin: 11, presentDays: 1, lop: 0 });
  });

  it('is a half day when the check-in is too late', () => {
    // Two hours late is the limit; a minute more is a half day, however long they stay.
    expect(day(D, { record: mark(D, '11:30', '19:30') })).toMatchObject({ status: 'present', late: true, lateMin: 120 });
    expect(day(D, { record: mark(D, '11:31', '20:00') })).toMatchObject({ status: 'half_day', late: true, lateMin: 121, presentDays: 0.5, lop: 0.5, counts: true });
  });

  it('is a half day when too few hours were worked', () => {
    expect(day(D, { record: mark(D, '09:30', '17:30') })).toMatchObject({ status: 'present', workedMin: 480 });
    expect(day(D, { record: mark(D, '09:30', '17:29') })).toMatchObject({ status: 'half_day', workedMin: 479, presentDays: 0.5, lop: 0.5, late: false });
    expect(day(D, { record: mark(D, '09:30', '13:00') })).toMatchObject({ status: 'half_day' });
  });

  it('scales the hours a short Saturday needs', () => {
    const SAT = '2026-11-28'; // 09:30–14:00: half the length of a weekday, so half the hours
    expect(day(SAT, { record: mark(SAT, '09:30', '13:30') })).toMatchObject({ status: 'present', workedMin: 240, presentDays: 1 });
    expect(day(SAT, { record: mark(SAT, '09:30', '13:29') })).toMatchObject({ status: 'half_day', workedMin: 239 });
    expect(day(SAT, { record: mark(SAT, '09:30', '14:00') }).shift).toEqual({ start: '09:30', end: '14:00' });
  });

  it('counts a day still in progress as present so far', () => {
    const r = day(TODAY, { record: mark(TODAY, '09:32', null) });
    expect(r).toMatchObject({ status: 'present', presentDays: 1, counts: true, workedMin: null, outAt: null, outTime: null, missedOut: false });
  });

  it('flags a check-in marked "office" from outside the office', () => {
    const far = mark(D, '09:30', '18:30');
    far.in.distanceM = 500;
    expect(day(D, { record: far }).away).toBe(true);
    const near = mark(D, '09:30', '18:30');
    near.in.distanceM = 200;
    expect(day(D, { record: near }).away).toBe(false); // on the line is inside
    const home = mark(D, '09:30', '18:30', { mode: 'home' });
    home.in.distanceM = 9000;
    expect(day(D, { record: home })).toMatchObject({ away: false, mode: 'home' });
    // No position, or no office set: nothing to compare.
    expect(day(D, { record: mark(D, '09:30', '18:30') }).away).toBe(false);
    expect(day(D, { record: far, officeRadiusM: null }).away).toBe(false);
  });

  it('remembers a correction', () => {
    const fixed = mark(D, '09:30', '18:30', { regularised: { by: 'u_hr', at: at('2026-12-02'), reason: 'Forgot to check out', previousIn: at(D, '09:30'), previousOut: null } });
    expect(day(D, { record: fixed }).regularised).toBe(true);
    expect(day(D, { record: mark(D, '09:30', '18:30') }).regularised).toBe(false);
  });
});

describe('a missed check-out', () => {
  it('is flagged on any past day with no check-out', () => {
    const r = day('2026-12-01', { record: mark('2026-12-01', '09:30', null) });
    expect(r).toMatchObject({ missedOut: true, status: 'present', workedMin: null, presentDays: 1 });
  });

  it('is flagged today only two hours after the shift ends', () => {
    const rec = mark(TODAY, '09:30', null);
    const atTime = (t: string) => day(TODAY, { record: rec, now: at(TODAY, t) }).missedOut;
    expect(atTime('18:30')).toBe(false);
    expect(atTime('20:30')).toBe(false);
    expect(atTime('20:31')).toBe(true);
    expect(atTime('23:59')).toBe(true);
  });

  it('is never flagged once there is a check-out', () => {
    expect(day('2026-12-01', { record: mark('2026-12-01', '09:30', '18:30') }).missedOut).toBe(false);
  });
});

describe('no check-in', () => {
  it('is absent once the day is over', () => {
    expect(day('2026-12-01')).toMatchObject({ status: 'absent', absentDays: 1, lop: 1, counts: true, presentDays: 0 });
  });
  it('is pending today, at any hour', () => {
    expect(day(TODAY)).toMatchObject({ status: 'pending', absentDays: 0, lop: 0, counts: false });
    expect(day(TODAY, { now: at(TODAY, '23:30') }).status).toBe('pending');
  });
  it('is upcoming on a day to come', () => {
    expect(day('2026-12-03')).toMatchObject({ status: 'upcoming', counts: false, lop: 0 });
  });
});

describe('every day', () => {
  it('splits into shares that never exceed one day', () => {
    const inputs: Array<Partial<DayInput>> = [
      {},
      { leave: PAID },
      { leave: UNPAID },
      { leave: { ...PAID, half: 'first' } },
      { leave: { ...UNPAID, half: 'second' } },
      { record: mark('2026-12-01', '09:30', '18:30') },
      { record: mark('2026-12-01', '12:00', '18:30') },
      { record: mark('2026-12-01', '09:30', '12:00') },
      { record: mark('2026-12-01', '09:30', null) },
      { leave: { ...PAID, half: 'first' }, record: mark('2026-12-01', '14:00', '18:30') },
      { holiday: 'Holiday' },
    ];
    for (const p of inputs) {
      const r = day('2026-12-01', p);
      expect(r.presentDays + r.leaveDays + r.absentDays, JSON.stringify(p)).toBeLessThanOrEqual(1);
      expect(r.lop).toBeLessThanOrEqual(1);
      expect(r.lop).toBeGreaterThanOrEqual(0);
      // A settled working day is fully accounted for: present, on leave or absent — a half day's other half is unpaid.
      if (r.counts) expect(r.presentDays + r.leaveDays + r.absentDays + (r.status === 'half_day' ? 0.5 : 0)).toBe(1);
    }
  });

  it('has a label for every status', () => {
    for (const s of ['present', 'half_day', 'absent', 'leave', 'half_leave', 'holiday', 'off', 'pending'] as const) expect(STATUS_LABEL[s].length).toBeGreaterThan(0);
  });
});

describe('a month’s summary', () => {
  // Monday 23 to Monday 30 November, read on the 30th at 11:00.
  const today = '2026-11-30';
  const d = (date: string, p: Partial<DayInput> = {}) => day(date, { today, now: at(today, '11:00'), ...p });
  const week: DayRecord[] = [
    d('2026-11-23', { record: mark('2026-11-23', '09:30', '18:30') }), // present
    d('2026-11-24', { record: mark('2026-11-24', '09:45', '18:30') }), // late
    d('2026-11-25', { record: mark('2026-11-25', '09:50', '18:30') }), // late
    d('2026-11-26'), // absent
    d('2026-11-27', { leave: PAID }), // paid leave
    d('2026-11-28', { record: mark('2026-11-28', '09:30', '12:00') }), // Saturday, left early: half day
    d('2026-11-29'), // Sunday
    d('2026-11-30', { record: mark('2026-11-30', '09:55', null, { mode: 'home' }) }), // today, late, at home, still in
  ];

  it('adds up days, shares and marks', () => {
    const s = summarize(week, { latePenalty: null });
    expect(s).toMatchObject({ employedDays: 8, workingDays: 7, present: 4.5, halfDays: 1, absent: 1, late: 3, missedOut: 0, wfh: 1, away: 0, extraDays: 0, leavePaid: 1, leaveUnpaid: 0, holidays: 0, offs: 1, latePenalty: 0 });
    expect(s.lop).toBe(1.5); // the absence and the half day
    expect(s.payableDays).toBe(6.5);
    expect(s.rate).toBeCloseTo(4.5 / 7, 10);
  });

  it('takes pay for every third late mark when the rule is on', () => {
    const s = summarize(week, { latePenalty: { every: 3, lopDays: 0.5 } });
    expect(s.latePenalty).toBe(0.5);
    expect(s.lop).toBe(2);
    expect(s.payableDays).toBe(6);
    // Two more late marks do not make a second penalty; a sixth does.
    const five = [...week, d('2026-11-20', { record: mark('2026-11-20', '09:50', '18:30') }), d('2026-11-19', { record: mark('2026-11-19', '09:50', '18:30') })];
    expect(summarize(five, { latePenalty: { every: 3, lopDays: 0.5 } })).toMatchObject({ late: 5, latePenalty: 0.5 });
    const six = [...five, d('2026-11-18', { record: mark('2026-11-18', '09:50', '18:30') })];
    expect(summarize(six, { latePenalty: { every: 3, lopDays: 0.5 } })).toMatchObject({ late: 6, latePenalty: 1 });
    expect(summarize(week, { latePenalty: { every: 0, lopDays: 1 } }).latePenalty).toBe(0);
  });

  it('counts unpaid leave, extra days, holidays and missed check-outs', () => {
    const more: DayRecord[] = [
      d('2026-11-16', { leave: UNPAID }),
      d('2026-11-17', { leave: { ...UNPAID, half: 'first' }, record: mark('2026-11-17', '14:00', '18:30') }),
      d('2026-11-18', { holiday: 'Festival' }),
      d('2026-11-22', { record: mark('2026-11-22', '10:00', '13:00') }), // worked a Sunday
      d('2026-11-19', { record: mark('2026-11-19', '09:30', null) }), // never checked out
    ];
    const s = summarize(more, { latePenalty: null });
    expect(s).toMatchObject({ employedDays: 5, workingDays: 3, leaveUnpaid: 1.5, leavePaid: 0, holidays: 1, offs: 0, extraDays: 1, missedOut: 1, present: 1.5, absent: 0 });
    expect(s.lop).toBe(1.5);
    expect(s.payableDays).toBe(3.5);
  });

  it('leaves out days before joining and days still to come', () => {
    const s = summarize([d('2025-12-31'), d('2026-12-01'), d('2026-11-23', { record: mark('2026-11-23', '09:30', '18:30') })], { latePenalty: null });
    expect(s).toMatchObject({ employedDays: 1, workingDays: 1, present: 1 });
  });

  it('counts today as employed but not yet as a working day until there is a check-in', () => {
    const s = summarize([d(today)], { latePenalty: null });
    expect(s).toMatchObject({ employedDays: 1, workingDays: 0, absent: 0 });
    expect(s.rate).toBeNull();
    expect(s.lop).toBe(0);
  });

  it('has no rate when there were no working days, and never pays negative days', () => {
    expect(summarize([], { latePenalty: null })).toMatchObject({ workingDays: 0, rate: null, payableDays: 0, lop: 0 });
    const s = summarize([d('2026-11-26')], { latePenalty: null });
    expect(s.payableDays).toBe(0);
    expect(s.rate).toBe(0);
  });
});

describe('helpers', () => {
  it('lists the days a shift works in a range, holidays out', () => {
    expect(shiftWorkingDays(shift, '2026-11-27', '2026-12-02', new Set(['2026-12-01']))).toEqual(['2026-11-27', '2026-11-28', '2026-11-30', '2026-12-02']);
    expect(shiftWorkingDays(null, '2026-11-27', '2026-12-02', new Set())).toEqual([]);
    expect(shiftWorkingDays(shift, '2026-12-02', '2026-11-27', new Set())).toEqual([]);
  });

  it('measures the distance between two points', () => {
    const office = { lat: 11.2588, lng: 75.7804 };
    expect(distanceM(office, office)).toBe(0);
    // One thousandth of a degree of latitude is about 111 metres anywhere on earth.
    const north = distanceM(office, { lat: 11.2598, lng: 75.7804 });
    expect(north).toBeGreaterThan(108);
    expect(north).toBeLessThan(114);
    expect(distanceM(office, { lat: 11.2598, lng: 75.7804 })).toBe(distanceM({ lat: 11.2598, lng: 75.7804 }, office));
    // Kozhikode to Kochi is roughly 150 km.
    const far = distanceM(office, { lat: 9.9312, lng: 76.2673 });
    expect(far).toBeGreaterThan(140_000);
    expect(far).toBeLessThan(165_000);
  });
});
