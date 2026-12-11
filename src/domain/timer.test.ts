import { describe, expect, it } from 'vitest';
import { fmtStopwatch, liveMinutes, liveSeconds, timersOf, timerState } from './timer';
import type { TimeLog } from './types';

const TZ = 'Asia/Kolkata';
const TODAY = '2026-12-02';
// 11:30 in Kozhikode.
const NOW = '2026-12-02T06:00:00.000Z';

let n = 0;
function log(patch: Partial<TimeLog>): TimeLog {
  return { id: `tl_${++n}`, tenantId: 't', taskId: 'tk_a', userId: 'u_me', date: TODAY, minutes: 0, note: '', at: NOW, ...patch };
}
const at = (hhmm: string, date = TODAY) => new Date(`${date}T${hhmm}:00+05:30`).toISOString();

describe('how a timer stands', () => {
  it('an entry with no timer has none, whenever it is from', () => {
    expect(timerState(log({}), TODAY)).toBeNull();
    expect(timerState(log({ timer: null }), TODAY)).toBeNull();
  });

  it('today’s is running or paused; one whose day is over was left running, or is simply settled', () => {
    expect(timerState(log({ timer: { state: 'running', since: NOW } }), TODAY)).toBe('running');
    expect(timerState(log({ timer: { state: 'paused', since: NOW } }), TODAY)).toBe('paused');
    expect(timerState(log({ date: '2026-12-01', timer: { state: 'running', since: at('17:00', '2026-12-01') } }), TODAY)).toBe('left');
    expect(timerState(log({ date: '2026-12-01', timer: { state: 'paused', since: at('17:00', '2026-12-01') } }), TODAY)).toBeNull();
  });
});

describe('the time on an entry at a given moment', () => {
  it('is what is settled, plus the stretch since the timer was started', () => {
    const l = log({ minutes: 20, timer: { state: 'running', since: at('10:00') } });
    expect(liveMinutes(l, at('10:00'), TZ)).toBe(20);
    expect(liveMinutes(l, at('11:30'), TZ)).toBe(110);
    expect(liveSeconds(l, new Date(Date.parse(at('10:00')) + 67_000).toISOString(), TZ)).toBe(20 * 60 + 67);
  });

  it('a stretch is counted to the nearest minute, so half a minute is one and less is none', () => {
    const l = log({ timer: { state: 'running', since: at('10:00') } });
    const after = (seconds: number) => new Date(Date.parse(at('10:00')) + seconds * 1000).toISOString();
    expect(liveMinutes(l, after(29), TZ)).toBe(0);
    expect(liveMinutes(l, after(30), TZ)).toBe(1);
    expect(liveMinutes(l, after(89), TZ)).toBe(1);
  });

  it('a paused or stopped entry holds exactly its minutes', () => {
    expect(liveMinutes(log({ minutes: 45, timer: { state: 'paused', since: at('09:00') } }), NOW, TZ)).toBe(45);
    expect(liveMinutes(log({ minutes: 45 }), NOW, TZ)).toBe(45);
  });

  it('a timer left running overnight counts to the end of its own day and no further', () => {
    const l = log({ date: '2026-12-01', minutes: 30, timer: { state: 'running', since: at('17:00', '2026-12-01') } });
    // Seven hours to midnight, however much later it is looked at.
    expect(liveMinutes(l, at('09:00'), TZ)).toBe(30 + 7 * 60);
    expect(liveMinutes(l, at('09:00', '2026-12-05'), TZ)).toBe(30 + 7 * 60);
    // Before midnight it was simply running.
    expect(liveMinutes(l, at('18:30', '2026-12-01'), TZ)).toBe(30 + 90);
  });

  it('a clock that was moved back never counts below what is settled', () => {
    const l = log({ minutes: 10, timer: { state: 'running', since: at('12:00') } });
    expect(liveMinutes(l, at('11:00'), TZ)).toBe(10);
  });

  it('reads as a stopwatch', () => {
    expect(fmtStopwatch(0)).toBe('0:00:00');
    expect(fmtStopwatch(42 * 60 + 7)).toBe('0:42:07');
    expect(fmtStopwatch(12 * 3600 + 5 * 60)).toBe('12:05:00');
  });
});

describe('the timers a person needs to know of', () => {
  it('gathers their own entry for each task today, what is running, what was left on, and other people’s running timers', () => {
    const typed = log({ taskId: 'tk_a', minutes: 60, at: at('09:00') });
    const paused = log({ taskId: 'tk_a', minutes: 15, at: at('08:00'), timer: { state: 'paused', since: at('08:20') } });
    const running = log({ taskId: 'tk_b', at: at('10:00'), timer: { state: 'running', since: at('10:00') } });
    const older = log({ taskId: 'tk_c', minutes: 30, at: at('09:10') });
    const newer = log({ taskId: 'tk_c', minutes: 10, at: at('10:40') });
    const left = log({ taskId: 'tk_d', date: '2026-11-30', timer: { state: 'running', since: at('16:00', '2026-11-30') } });
    const yesterday = log({ taskId: 'tk_a', date: '2026-12-01', minutes: 90 });
    const theirs = log({ taskId: 'tk_a', userId: 'u_other', timer: { state: 'running', since: at('09:30') } });
    const theirsPaused = log({ taskId: 'tk_b', userId: 'u_other', timer: { state: 'paused', since: at('09:30') } });

    const t = timersOf([typed, paused, running, older, newer, left, yesterday, theirs, theirsPaused], 'u_me', TODAY);
    // The entry with a timer going is the one the timer acts on; with none, the latest of the day.
    expect(t.mine.get('tk_a')).toBe(paused);
    expect(t.mine.get('tk_b')).toBe(running);
    expect(t.mine.get('tk_c')).toBe(newer);
    expect(t.mine.has('tk_d')).toBe(false);
    expect(t.running).toEqual([running]);
    expect(t.left).toEqual([left]);
    expect([...t.others.keys()]).toEqual(['tk_a']);
    expect(t.others.get('tk_a')).toEqual([theirs]);
  });
});
