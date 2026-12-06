import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  addMonthsToDate,
  compareRange,
  dateOfTs,
  dayInMonth,
  daysInMonth,
  diffDays,
  diffMonths,
  eachDay,
  eachMonth,
  endOfDayTs,
  endOfWeek,
  fmtDate,
  fmtDayMonth,
  fmtDuration,
  fmtLong,
  fmtMonth,
  fmtMonthShort,
  fmtRange,
  fmtRelative,
  fmtTime,
  fmtWeekdayDate,
  fmtWeekdayDay,
  hhmm,
  inRange,
  isISODate,
  isMonthKey,
  makeDate,
  maxDate,
  minDate,
  minutesOf,
  monthEnd,
  monthKey,
  monthName,
  monthOfTs,
  monthStart,
  plural,
  presetRange,
  startOfDayTs,
  startOfWeek,
  timeOfTs,
  tsOf,
  weekday,
  yearEndFor,
  yearLabel,
  yearStartFor,
  type RangePreset,
} from './dates';

describe('calendar dates', () => {
  it('adds days across the end of a month, a year and a leap day', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-12-02', 0)).toBe('2026-12-02');
    expect(addDays('2026-12-02', 365)).toBe('2027-12-02');
  });

  it('counts days from the second date to the first', () => {
    expect(diffDays('2026-12-02', '2026-11-30')).toBe(2);
    expect(diffDays('2026-11-30', '2026-12-02')).toBe(-2);
    expect(diffDays('2026-12-02', '2026-12-02')).toBe(0);
    expect(diffDays('2028-03-01', '2028-02-28')).toBe(2);
    expect(diffDays('2027-03-31', '2026-12-02')).toBe(119);
  });

  it('knows the weekday', () => {
    expect(weekday('2026-11-18')).toBe(3); // the concept's "Wednesday 18 November"
    expect(weekday('2026-12-02')).toBe(3);
    expect(weekday('2026-11-01')).toBe(0);
    expect(weekday('2026-12-05')).toBe(6);
    expect(weekday('2026-01-01')).toBe(4);
  });

  it('starts the week on Monday', () => {
    expect(startOfWeek('2026-12-02')).toBe('2026-11-30');
    expect(startOfWeek('2026-11-30')).toBe('2026-11-30');
    expect(startOfWeek('2026-12-06')).toBe('2026-11-30'); // a Sunday belongs to the week before it ends
    expect(startOfWeek('2026-12-07')).toBe('2026-12-07');
    expect(endOfWeek('2026-12-02')).toBe('2026-12-06');
    expect(endOfWeek('2026-12-06')).toBe('2026-12-06');
    expect(endOfWeek('2026-12-31')).toBe('2027-01-03');
  });

  it('validates dates and months', () => {
    expect(isISODate('2026-12-02')).toBe(true);
    expect(isISODate('2026-02-30')).toBe(false);
    expect(isISODate('2026-2-3')).toBe(false);
    expect(isISODate(20261202)).toBe(false);
    expect(isISODate('2028-02-29')).toBe(true);
    expect(isISODate('2026-02-29')).toBe(false);
    expect(isMonthKey('2026-12')).toBe(true);
    expect(isMonthKey('2026-13')).toBe(false);
    expect(isMonthKey('2026-00')).toBe(false);
    expect(isMonthKey('2026-1')).toBe(false);
  });

  it('builds, compares and lists', () => {
    expect(makeDate(2026, 12, 2)).toBe('2026-12-02');
    expect(makeDate(2026, 2, 31)).toBe('2026-03-03');
    expect(minDate('2026-12-02', '2026-11-30')).toBe('2026-11-30');
    expect(maxDate('2026-12-02', '2026-11-30')).toBe('2026-12-02');
    expect(inRange('2026-12-02', '2026-12-02', '2026-12-02')).toBe(true);
    expect(inRange('2026-12-03', '2026-12-01', '2026-12-02')).toBe(false);
    expect(eachDay('2026-11-29', '2026-12-02')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
    expect(eachDay('2026-12-02', '2026-12-01')).toEqual([]);
  });
});

describe('months', () => {
  it('reads the month of a date and its ends', () => {
    expect(monthKey('2026-12-02')).toBe('2026-12');
    expect(monthStart('2026-11')).toBe('2026-11-01');
    expect(monthEnd('2026-11')).toBe('2026-11-30');
    expect(monthEnd('2026-12')).toBe('2026-12-31');
    expect(monthEnd('2026-02')).toBe('2026-02-28');
    expect(monthEnd('2028-02')).toBe('2028-02-29');
    expect(daysInMonth('2026-02')).toBe(28);
    expect(daysInMonth('2028-02')).toBe(29);
  });

  it('adds months across years, both ways', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-11', 14)).toBe('2028-01');
    expect(addMonths('2026-01', -13)).toBe('2024-12');
    expect(addMonths('2026-06', 0)).toBe('2026-06');
    expect(diffMonths('2027-01', '2026-11')).toBe(2);
    expect(diffMonths('2026-11', '2027-01')).toBe(-2);
    expect(eachMonth('2026-10', '2027-01')).toEqual(['2026-10', '2026-11', '2026-12', '2027-01']);
  });

  it('clamps a day to the month', () => {
    expect(dayInMonth('2026-02', 31)).toBe('2026-02-28');
    expect(dayInMonth('2028-02', 30)).toBe('2028-02-29');
    expect(dayInMonth('2026-02', 0)).toBe('2026-02-01');
    expect(dayInMonth('2026-11', 5)).toBe('2026-11-05');
    expect(addMonthsToDate('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsToDate('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonthsToDate('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonthsToDate('2026-10-31', 1)).toBe('2026-11-30');
  });

  it('finds the leave year and the financial year', () => {
    expect(yearStartFor('2026-12-02', 4)).toBe('2026-04-01');
    expect(yearStartFor('2027-03-31', 4)).toBe('2026-04-01');
    expect(yearStartFor('2027-04-01', 4)).toBe('2027-04-01');
    expect(yearStartFor('2026-12-02', 1)).toBe('2026-01-01');
    expect(yearEndFor('2026-12-02', 4)).toBe('2027-03-31');
    expect(yearEndFor('2027-03-31', 4)).toBe('2027-03-31');
    expect(yearEndFor('2026-12-02', 1)).toBe('2026-12-31');
    expect(yearEndFor('2027-06-01', 7)).toBe('2027-06-30');
    expect(yearEndFor('2027-07-01', 7)).toBe('2028-06-30');
    expect(yearLabel('2026-12-02', 4)).toBe('2026-27');
    expect(yearLabel('2027-02-01', 4)).toBe('2026-27');
    expect(yearLabel('2027-04-01', 4)).toBe('2027-28');
    expect(yearLabel('2026-12-02', 1)).toBe('2026');
    expect(yearLabel('2099-05-01', 4)).toBe('2099-00');
  });
});

describe('timestamps in a timezone', () => {
  it('puts a moment on the right calendar date either side of local midnight', () => {
    // Kozhikode is UTC+5:30, so local midnight is 18:30 UTC.
    expect(dateOfTs('2026-12-01T18:29:59.000Z', 'Asia/Kolkata')).toBe('2026-12-01');
    expect(timeOfTs('2026-12-01T18:29:59.000Z', 'Asia/Kolkata')).toBe('23:59');
    expect(dateOfTs('2026-12-01T18:30:00.000Z', 'Asia/Kolkata')).toBe('2026-12-02');
    expect(timeOfTs('2026-12-01T18:30:00.000Z', 'Asia/Kolkata')).toBe('00:00');
    // Dubai is UTC+4.
    expect(dateOfTs('2026-12-01T19:59:00.000Z', 'Asia/Dubai')).toBe('2026-12-01');
    expect(timeOfTs('2026-12-01T19:59:00.000Z', 'Asia/Dubai')).toBe('23:59');
    expect(dateOfTs('2026-12-01T20:00:00.000Z', 'Asia/Dubai')).toBe('2026-12-02');
    expect(timeOfTs('2026-12-01T20:00:00.000Z', 'Asia/Dubai')).toBe('00:00');
    // The same instant is two different dates in the two places.
    expect(dateOfTs('2026-12-01T19:00:00.000Z', 'Asia/Kolkata')).toBe('2026-12-02');
    expect(dateOfTs('2026-12-01T19:00:00.000Z', 'Asia/Dubai')).toBe('2026-12-01');
    expect(monthOfTs('2026-11-30T18:30:00.000Z', 'Asia/Kolkata')).toBe('2026-12');
    expect(monthOfTs('2026-11-30T18:29:00.000Z', 'Asia/Kolkata')).toBe('2026-11');
    expect(dateOfTs(Date.parse('2026-12-31T18:30:00.000Z'), 'Asia/Kolkata')).toBe('2027-01-01');
  });

  it('turns a wall-clock time into the right instant', () => {
    expect(tsOf('2026-12-02', '09:30', 'Asia/Kolkata')).toBe('2026-12-02T04:00:00.000Z');
    expect(tsOf('2026-12-02', '00:00', 'Asia/Kolkata')).toBe('2026-12-01T18:30:00.000Z');
    expect(tsOf('2026-12-02', '09:30', 'Asia/Dubai')).toBe('2026-12-02T05:30:00.000Z');
    expect(tsOf('2026-12-02', '23:59', 'Asia/Dubai')).toBe('2026-12-02T19:59:00.000Z');
    // A zone with daylight saving, on each side of it.
    expect(tsOf('2026-07-01', '09:00', 'Europe/London')).toBe('2026-07-01T08:00:00.000Z');
    expect(tsOf('2026-12-02', '09:00', 'Europe/London')).toBe('2026-12-02T09:00:00.000Z');
  });

  it('round-trips date and time through a timestamp', () => {
    for (const tz of ['Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'UTC']) {
      for (const date of ['2026-01-01', '2026-02-28', '2028-02-29', '2026-11-30', '2026-12-31']) {
        for (const time of ['00:00', '00:01', '05:29', '09:30', '12:00', '18:30', '23:59']) {
          const ts = tsOf(date, time, tz);
          expect(dateOfTs(ts, tz), `${date} ${time} ${tz}`).toBe(date);
          expect(timeOfTs(ts, tz), `${date} ${time} ${tz}`).toBe(time);
        }
      }
    }
  });

  it('bounds a day', () => {
    expect(startOfDayTs('2026-12-02', 'Asia/Kolkata')).toBe('2026-12-01T18:30:00.000Z');
    expect(endOfDayTs('2026-12-02', 'Asia/Kolkata')).toBe('2026-12-02T18:30:00.000Z');
    expect(endOfDayTs('2026-12-31', 'Asia/Dubai')).toBe('2026-12-31T20:00:00.000Z');
  });

  it('converts between HH:MM and minutes', () => {
    expect(minutesOf('09:30')).toBe(570);
    expect(minutesOf('00:00')).toBe(0);
    expect(minutesOf('23:59')).toBe(1439);
    expect(hhmm(570)).toBe('09:30');
    expect(hhmm(0)).toBe('00:00');
    expect(hhmm(1500)).toBe('01:00');
    expect(hhmm(-30)).toBe('23:30');
  });
});

describe('ranges', () => {
  const today = '2026-12-02'; // a Wednesday

  it('resolves every preset', () => {
    const want: Record<RangePreset, [string, string]> = {
      today: ['2026-12-02', '2026-12-02'],
      yesterday: ['2026-12-01', '2026-12-01'],
      tomorrow: ['2026-12-03', '2026-12-03'],
      this_week: ['2026-11-30', '2026-12-06'],
      last_week: ['2026-11-23', '2026-11-29'],
      this_month: ['2026-12-01', '2026-12-31'],
      last_month: ['2026-11-01', '2026-11-30'],
      next_month: ['2027-01-01', '2027-01-31'],
      last_30: ['2026-11-03', '2026-12-02'],
      last_3_months: ['2026-09-03', '2026-12-02'],
      last_6_months: ['2026-06-03', '2026-12-02'],
      this_year: ['2026-01-01', '2026-12-31'],
    };
    for (const [preset, [from, to]] of Object.entries(want) as Array<[RangePreset, [string, string]]>) {
      expect(presetRange(preset, today), preset).toEqual({ from, to });
    }
    expect(diffDays(presetRange('last_30', today).to, presetRange('last_30', today).from)).toBe(29);
  });

  it('resolves presets at the turn of a year', () => {
    expect(presetRange('last_month', '2027-01-10')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(presetRange('next_month', '2026-12-31')).toEqual({ from: '2027-01-01', to: '2027-01-31' });
    expect(presetRange('yesterday', '2027-01-01')).toEqual({ from: '2026-12-31', to: '2026-12-31' });
    expect(presetRange('this_week', '2027-01-01')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
  });

  it('compares a whole past month with the whole month before', () => {
    expect(compareRange({ from: '2026-11-01', to: '2026-11-30' }, today)).toEqual({
      current: { from: '2026-11-01', to: '2026-11-30' },
      previous: { from: '2026-10-01', to: '2026-10-31' },
    });
    expect(compareRange({ from: '2026-03-01', to: '2026-03-31' }, today).previous).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });

  it('cuts a month in progress at today and compares the same days last month', () => {
    expect(compareRange({ from: '2026-12-01', to: '2026-12-31' }, today)).toEqual({
      current: { from: '2026-12-01', to: '2026-12-02' },
      previous: { from: '2026-11-01', to: '2026-11-02' },
    });
    // 1–18 November against 1–18 October, never against all of October.
    expect(compareRange({ from: '2026-11-01', to: '2026-11-30' }, '2026-11-18').previous).toEqual({ from: '2026-10-01', to: '2026-10-18' });
  });

  it('clamps the same days when last month is shorter', () => {
    expect(compareRange({ from: '2026-03-29', to: '2026-03-31' }, '2026-03-31').previous).toEqual({ from: '2026-02-28', to: '2026-02-28' });
  });

  it('compares a range across months with the same number of days before it', () => {
    const r = compareRange(presetRange('last_30', today), today);
    expect(r.current).toEqual({ from: '2026-11-03', to: '2026-12-02' });
    expect(r.previous).toEqual({ from: '2026-10-04', to: '2026-11-02' });
    expect(diffDays(r.previous.to, r.previous.from)).toBe(29);
  });

  it('leaves a range wholly in the future alone', () => {
    expect(compareRange({ from: '2027-01-01', to: '2027-01-31' }, today)).toEqual({
      current: { from: '2027-01-01', to: '2027-01-31' },
      previous: { from: '2026-12-01', to: '2026-12-31' },
    });
  });
});

describe('display', () => {
  it('formats dates', () => {
    expect(fmtDate('2026-12-02')).toBe('2 Dec 2026');
    expect(fmtDayMonth('2026-11-19')).toBe('19 Nov');
    expect(fmtWeekdayDay('2026-11-19')).toBe('Thu 19');
    expect(fmtWeekdayDate('2026-11-19')).toBe('Thu 19 Nov');
    expect(fmtLong('2026-11-18')).toBe('Wednesday 18 November');
    expect(fmtMonth('2026-11')).toBe('November 2026');
    expect(fmtMonthShort('2026-11')).toBe('Nov 2026');
    expect(monthName('2026-01')).toBe('January');
  });

  it('formats times on a 12-hour clock', () => {
    expect(fmtTime('09:30')).toBe('9:30 AM');
    expect(fmtTime('00:05')).toBe('12:05 AM');
    expect(fmtTime('12:00')).toBe('12:00 PM');
    expect(fmtTime('18:00')).toBe('6:00 PM');
    expect(fmtTime('23:59')).toBe('11:59 PM');
  });

  it('formats ranges by how much they share', () => {
    expect(fmtRange({ from: '2026-12-02', to: '2026-12-02' })).toBe('2 Dec 2026');
    expect(fmtRange({ from: '2026-11-01', to: '2026-11-18' })).toBe('1 – 18 Nov');
    expect(fmtRange({ from: '2026-11-28', to: '2026-12-02' })).toBe('28 Nov – 2 Dec');
    expect(fmtRange({ from: '2026-12-28', to: '2027-01-02' })).toBe('28 Dec 2026 – 2 Jan 2027');
  });

  it('says a date the way a person would', () => {
    expect(fmtRelative('2026-12-02', '2026-12-02')).toBe('Today');
    expect(fmtRelative('2026-12-03', '2026-12-02')).toBe('Tomorrow');
    expect(fmtRelative('2026-12-01', '2026-12-02')).toBe('Yesterday');
    expect(fmtRelative('2026-12-04', '2026-12-02')).toBe('Fri 4 Dec');
    expect(fmtRelative('2027-01-04', '2026-12-02')).toBe('4 Jan 2027');
  });

  it('formats durations and counts', () => {
    expect(fmtDuration(150)).toBe('2h 30m');
    expect(fmtDuration(45)).toBe('45m');
    expect(fmtDuration(420)).toBe('7h');
    expect(fmtDuration(0)).toBe('0m');
    expect(fmtDuration(-10)).toBe('0m');
    expect(fmtDuration(89.6)).toBe('1h 30m');
    expect(plural(1, 'day')).toBe('1 day');
    expect(plural(3, 'day')).toBe('3 days');
    expect(plural(0, 'day')).toBe('0 days');
    expect(plural(2, 'person', 'people')).toBe('2 people');
  });
});
