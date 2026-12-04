import { describe, expect, it } from 'vitest';
import { addDays, monthEnd } from '@/lib/dates';
import { addBooks, bookOf, carriedInto, completionSeries, emptyBook, evenSeries, isCarried, isOpen, monthElapsed, monthPhase, outcomeOf, paceOf, summarizeCarry, wasOpenOn, type MonthBook } from './months';
import { at, designStages, kindOfIn, mkTask, rng, TZ } from './testkit';
import type { Task } from './types';

const stages = designStages();
const kindOf = kindOfIn(stages);

const book = (p: Partial<MonthBook>): MonthBook => ({ ...emptyBook(), ...p });

describe('where a month stands against today', () => {
  it('names the phase', () => {
    expect(monthPhase('2026-11', '2026-12-02')).toBe('past');
    expect(monthPhase('2026-12', '2026-12-02')).toBe('current');
    expect(monthPhase('2027-01', '2026-12-02')).toBe('future');
  });
  it('measures the share of the month gone, counting today', () => {
    expect(monthElapsed('2026-11', '2026-11-18')).toBeCloseTo(0.6, 10); // 18 of 30
    expect(monthElapsed('2026-12', '2026-12-31')).toBe(1);
    expect(monthElapsed('2026-12', '2026-12-01')).toBeCloseTo(1 / 31, 10);
    expect(monthElapsed('2026-11', '2026-12-02')).toBe(1);
    expect(monthElapsed('2027-01', '2026-12-02')).toBe(0);
  });
});

describe('what became of a task', () => {
  it('is done when it was finished on or before the last day of its month', () => {
    expect(outcomeOf(mkTask({ dueOn: '2026-11-20', completedAt: at('2026-11-19') }), kindOf, TZ)).toBe('done');
    expect(outcomeOf(mkTask({ dueOn: '2026-11-20', completedAt: at('2026-11-30', '23:59') }), kindOf, TZ)).toBe('done');
    // Finished before its month even began still counts for that month.
    expect(outcomeOf(mkTask({ dueOn: '2026-11-03', completedAt: at('2026-10-30') }), kindOf, TZ)).toBe('done');
  });

  it('is done late one minute into the next month, by the tenant’s clock and not UTC', () => {
    // 00:01 on 1 December in Kozhikode is still 30 November in UTC.
    const t = mkTask({ dueOn: '2026-11-20', completedAt: at('2026-12-01', '00:01') });
    expect(t.completedAt!.startsWith('2026-11-30')).toBe(true);
    expect(outcomeOf(t, kindOf, TZ)).toBe('done_late');
    expect(outcomeOf(mkTask({ dueOn: '2026-11-20', completedAt: at('2027-02-10') }), kindOf, TZ)).toBe('done_late');
  });

  it('is not started in a to-do stage and in progress anywhere else', () => {
    expect(outcomeOf(mkTask({ stageId: 's_todo' }), kindOf, TZ)).toBe('not_started');
    expect(outcomeOf(mkTask({ stageId: 's_work' }), kindOf, TZ)).toBe('in_progress');
    expect(outcomeOf(mkTask({ stageId: 's_review' }), kindOf, TZ)).toBe('in_progress');
    expect(outcomeOf(mkTask({ stageId: 's_client' }), kindOf, TZ)).toBe('in_progress');
    expect(outcomeOf(mkTask({ stageId: 's_sched' }), kindOf, TZ)).toBe('in_progress');
  });

  it('is dropped once cancelled, even if it had been finished', () => {
    expect(outcomeOf(mkTask({ cancelledAt: at('2026-11-12') }), kindOf, TZ)).toBe('dropped');
    expect(outcomeOf(mkTask({ completedAt: at('2026-11-10'), cancelledAt: at('2026-11-12') }), kindOf, TZ)).toBe('dropped');
  });
});

describe('a month’s book', () => {
  const tasks = [
    mkTask({ dueOn: '2026-11-05', completedAt: at('2026-11-05') }),
    mkTask({ dueOn: '2026-11-09', completedAt: at('2026-11-12') }),
    mkTask({ dueOn: '2026-11-28', completedAt: at('2026-12-03') }),
    mkTask({ dueOn: '2026-11-20', stageId: 's_work' }),
    mkTask({ dueOn: '2026-11-25', stageId: 's_client' }),
    mkTask({ dueOn: '2026-11-30', stageId: 's_todo' }),
    mkTask({ dueOn: '2026-11-15', cancelledAt: at('2026-11-10') }),
  ];

  it('sorts every task into exactly one outcome', () => {
    const b = bookOf(tasks, kindOf, TZ);
    expect(b).toEqual({ planned: 7, done: 2, doneLate: 1, inProgress: 2, notStarted: 1, notCreated: 0, dropped: 1, open: 3, delivered: 3 });
  });

  it('counts what the plan owes but nobody has created yet as not started', () => {
    const b = bookOf(tasks, kindOf, TZ, 10);
    expect(b.planned).toBe(10);
    expect(b.notCreated).toBe(3);
    expect(b.notStarted).toBe(4);
    expect(b.open).toBe(6);
    // More tasks than the plan expects: the tasks are what is owed.
    expect(bookOf(tasks, kindOf, TZ, 4).planned).toBe(7);
    expect(bookOf(tasks, kindOf, TZ, 4).notCreated).toBe(0);
  });

  it('shows what an empty month owes', () => {
    expect(bookOf([], kindOf, TZ, 6)).toEqual({ planned: 6, done: 0, doneLate: 0, inProgress: 0, notStarted: 6, notCreated: 6, dropped: 0, open: 6, delivered: 0 });
    expect(bookOf([], kindOf, TZ)).toEqual(emptyBook());
  });

  it('always adds back up to what was promised, over any mix', () => {
    const r = rng(7);
    for (let run = 0; run < 60; run++) {
      const list: Task[] = [];
      const n = Math.floor(r() * 30);
      for (let i = 0; i < n; i++) {
        const day = 1 + Math.floor(r() * 30);
        const dueOn = `2026-11-${String(day).padStart(2, '0')}`;
        const roll = r();
        const stageId = ['s_todo', 's_work', 's_review', 's_client', 's_sched'][Math.floor(r() * 5)];
        if (roll < 0.35) list.push(mkTask({ dueOn, stageId: 's_done', completedAt: at(addDays(dueOn, Math.floor(r() * 20) - 5), '15:00') }));
        else if (roll < 0.5) list.push(mkTask({ dueOn, stageId, cancelledAt: at(addDays(dueOn, Math.floor(r() * 20) - 5)) }));
        else list.push(mkTask({ dueOn, stageId }));
      }
      const expected = Math.floor(r() * 40);
      const b = bookOf(list, kindOf, TZ, expected);
      // notCreated is part of notStarted, so it is not added a second time.
      expect(b.done + b.doneLate + b.inProgress + b.notStarted + b.dropped, `run ${run}`).toBe(b.planned);
      expect(b.planned).toBe(Math.max(n, expected));
      expect(b.open).toBe(b.inProgress + b.notStarted);
      expect(b.delivered).toBe(b.done + b.doneLate);
      expect(b.delivered + b.open + b.dropped).toBe(b.planned);
      expect(b.notCreated).toBeLessThanOrEqual(b.notStarted);
    }
  });

  it('adds books field by field', () => {
    const a = bookOf(tasks, kindOf, TZ, 10);
    const sum = addBooks(a, a);
    for (const k of Object.keys(a) as Array<keyof MonthBook>) expect(sum[k]).toBe(a[k] * 2);
    expect(addBooks(a, emptyBook())).toEqual(a);
  });
});

describe('work carried into a month', () => {
  // November's work, and what became of it.
  const finishedInTime = mkTask({ id: 'in_time', dueOn: '2026-11-20', completedAt: at('2026-11-29') });
  const finishedLate = mkTask({ id: 'late', dueOn: '2026-11-28', completedAt: at('2026-12-03') });
  const stillOpen = mkTask({ id: 'open', dueOn: '2026-11-25', stageId: 's_work' });
  const droppedLater = mkTask({ id: 'dropped_dec', dueOn: '2026-11-27', cancelledAt: at('2026-12-05') });
  const droppedInMonth = mkTask({ id: 'dropped_nov', dueOn: '2026-11-15', cancelledAt: at('2026-11-20') });
  const october = mkTask({ id: 'oct', dueOn: '2026-10-30', stageId: 's_client' });
  const decembers = mkTask({ id: 'dec', dueOn: '2026-12-10', stageId: 's_work' });
  const all = [finishedInTime, finishedLate, stillOpen, droppedLater, droppedInMonth, october, decembers];
  const fates = (month: string, today: string) => Object.fromEntries(carriedInto(all, month, TZ, today).map((c) => [c.task.id, c.fate]));

  it('lists earlier months’ work that was open on the 1st, with what happened to each', () => {
    expect(fates('2026-12', '2026-12-10')).toEqual({ late: 'cleared', open: 'still_open', dropped_dec: 'dropped', oct: 'still_open' });
  });

  it('never lists work finished or dropped before the month began', () => {
    const ids = carriedInto(all, '2026-12', TZ, '2026-12-10').map((c) => c.task.id);
    expect(ids).not.toContain('in_time');
    expect(ids).not.toContain('dropped_nov');
  });

  it('never lists a task as carried into its own month, or an earlier one', () => {
    for (const month of ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02']) {
      for (const c of carriedInto(all, month, TZ, '2027-02-10')) expect(c.task.workMonth < month, `${c.task.id} in ${month}`).toBe(true);
    }
    expect(carriedInto(all, '2026-10', TZ, '2027-02-10')).toEqual([]);
    expect(carriedInto([decembers], '2026-12', TZ, '2026-12-10')).toEqual([]);
  });

  it('says where each one came from', () => {
    const list = carriedInto(all, '2026-12', TZ, '2026-12-10');
    expect(list.find((c) => c.task.id === 'oct')!.fromMonth).toBe('2026-10');
    expect(list.find((c) => c.task.id === 'open')!.fromMonth).toBe('2026-11');
  });

  it('keeps showing open work in every later month, and stops the month after it is cleared', () => {
    const today = '2027-02-10';
    for (const month of ['2026-12', '2027-01', '2027-02']) expect(fates(month, today).open, month).toBe('still_open');
    // Finished on 3 December: carried into December and cleared there; gone from January on.
    expect(fates('2026-12', today).late).toBe('cleared');
    expect(fates('2027-01', today).late).toBeUndefined();
    expect(fates('2027-01', today).dropped_dec).toBeUndefined();
    // The December task is open too, so it is carried into January and February.
    expect(fates('2027-01', today).dec).toBe('still_open');
    expect(fates('2026-12', today).dec).toBeUndefined();
  });

  it('reads the fate as of the month in view, not as of today', () => {
    // Open through all of November, finished on 3 December.
    const octTask = mkTask({ id: 'slow', dueOn: '2026-10-20', completedAt: at('2026-12-03') });
    expect(carriedInto([octTask], '2026-11', TZ, '2027-02-10')[0].fate).toBe('still_open');
    expect(carriedInto([octTask], '2026-12', TZ, '2027-02-10')[0].fate).toBe('cleared');
    expect(carriedInto([octTask], '2027-01', TZ, '2027-02-10')).toEqual([]);
    // Dropped in December: still open as far as November's view goes.
    const cut = mkTask({ id: 'cut', dueOn: '2026-10-20', cancelledAt: at('2026-12-05') });
    expect(carriedInto([cut], '2026-11', TZ, '2027-02-10')[0].fate).toBe('still_open');
    expect(carriedInto([cut], '2026-12', TZ, '2027-02-10')[0].fate).toBe('dropped');
  });

  it('counts how late: to the day it was finished, or to today, or to the end of a month that is over', () => {
    const byId = (month: string, today: string) => Object.fromEntries(carriedInto(all, month, TZ, today).map((c) => [c.task.id, c.daysLate]));
    const dec = byId('2026-12', '2026-12-10');
    expect(dec.late).toBe(5); // due 28 Nov, done 3 Dec
    expect(dec.open).toBe(15); // due 25 Nov, today 10 Dec
    expect(dec.dropped_dec).toBe(8); // due 27 Nov, dropped 5 Dec
    expect(byId('2026-12', '2027-02-10').open).toBe(36); // December is over: counted to 31 Dec
    expect(byId('2027-02', '2027-02-10').open).toBe(77);
  });

  it('never reports negative lateness for work finished ahead of its due date', () => {
    const early = mkTask({ dueOn: '2026-11-30', workMonth: '2026-11', completedAt: at('2026-12-01') });
    const moved = { ...early, dueOn: '2026-12-15' }; // due date pushed out, then finished before it
    expect(carriedInto([moved], '2026-12', TZ, '2026-12-20')[0].daysLate).toBe(0);
  });

  it('shows work that was created after its own month had ended in the month it turned up', () => {
    // A November deliverable only added on 3 December (the plan was raised late).
    const backfilled = mkTask({ id: 'back', dueOn: '2026-11-30', workMonth: '2026-11', createdAt: at('2026-12-03'), stageId: 's_work' });
    // It did not exist during November, so nothing was carried into November's view…
    expect(carriedInto([backfilled], '2026-11', TZ, '2026-12-10')).toEqual([]);
    // …but it is late November work sitting in December, and must not vanish from December.
    expect(carriedInto([backfilled], '2026-12', TZ, '2026-12-10').map((c) => c.fate)).toEqual(['still_open']);
    expect(carriedInto([backfilled], '2027-01', TZ, '2027-01-10').map((c) => c.fate)).toEqual(['still_open']);
    // And once finished in December it is cleared there and gone from January.
    const done = { ...backfilled, completedAt: at('2026-12-08') };
    expect(carriedInto([done], '2026-12', TZ, '2026-12-10').map((c) => c.fate)).toEqual(['cleared']);
    expect(carriedInto([done], '2027-01', TZ, '2027-01-10')).toEqual([]);
  });

  it('summarises', () => {
    expect(summarizeCarry(carriedInto(all, '2026-12', TZ, '2026-12-10'))).toEqual({ total: 4, cleared: 1, dropped: 1, stillOpen: 2 });
    expect(summarizeCarry([])).toEqual({ total: 0, cleared: 0, dropped: 0, stillOpen: 0 });
  });

  it('a month’s own book and its carried list never share a task', () => {
    const decOwn = all.filter((t) => t.workMonth === '2026-12').map((t) => t.id);
    const carried = carriedInto(all, '2026-12', TZ, '2026-12-10').map((c) => c.task.id);
    expect(decOwn.filter((id) => carried.includes(id))).toEqual([]);
  });

  it('accounts for every open task of an earlier month in the current month’s carried list, over any mix', () => {
    const r = rng(11);
    const today = '2026-12-10';
    const list: Task[] = [];
    for (let i = 0; i < 300; i++) {
      const month = ['2026-09', '2026-10', '2026-11', '2026-12'][Math.floor(r() * 4)];
      const dueOn = `${month}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`;
      const roll = r();
      // Closed anywhere from a week before it was due to today.
      const span = Math.max(1, (new Date(`${today}T00:00:00Z`).getTime() - new Date(`${dueOn}T00:00:00Z`).getTime()) / 86400000 + 7);
      const closedOn = addDays(dueOn, Math.min(Math.floor(r() * span) - 7, Math.floor((new Date(`${today}T00:00:00Z`).getTime() - new Date(`${dueOn}T00:00:00Z`).getTime()) / 86400000)));
      const closed = closedOn < `${month}-01` ? `${month}-01` : closedOn;
      list.push(mkTask({ id: `g${i}`, dueOn, stageId: roll < 0.4 ? 's_done' : 's_work', completedAt: roll < 0.4 ? at(closed, '16:00') : null, cancelledAt: roll >= 0.4 && roll < 0.5 ? at(closed, '16:00') : null }));
    }
    const carried = carriedInto(list, '2026-12', TZ, today);
    const stillOpen = new Set(carried.filter((c) => c.fate === 'still_open').map((c) => c.task.id));
    // Exactly the tasks that isCarried() flags today.
    expect([...stillOpen].sort()).toEqual(list.filter((t) => isCarried(t, today)).map((t) => t.id).sort());
    // Nothing is in both December's own book and its carried list, and nothing is listed twice.
    expect(carried.every((c) => c.task.workMonth < '2026-12')).toBe(true);
    expect(new Set(carried.map((c) => c.task.id)).size).toBe(carried.length);
    // Each earlier month: what it left open on its last day is what the next month was handed.
    for (const [month, next] of [['2026-09', '2026-10'], ['2026-10', '2026-11'], ['2026-11', '2026-12']]) {
      const own = list.filter((t) => t.workMonth === month);
      const leftOpen = own.filter((t) => wasOpenOn(t, monthEnd(month), TZ)).map((t) => t.id).sort();
      const handed = carriedInto(own, next, TZ, today).map((c) => c.task.id).sort();
      expect(handed, `${month} → ${next}`).toEqual(leftOpen);
      // And the month's own book says the same number: delivered late + still open + dropped after the month.
      const b = bookOf(own, kindOf, TZ);
      const droppedAfter = own.filter((t) => t.cancelledAt && wasOpenOn(t, monthEnd(month), TZ)).length;
      expect(b.doneLate + b.open + droppedAfter, month).toBe(leftOpen.length);
    }
    // The fates of December's carried list add up.
    const s = summarizeCarry(carried);
    expect(s.cleared + s.dropped + s.stillOpen).toBe(s.total);
  });

  it('tells open from closed', () => {
    expect(isOpen(stillOpen)).toBe(true);
    expect(isOpen(finishedLate)).toBe(false);
    expect(isOpen(droppedLater)).toBe(false);
    expect(wasOpenOn(finishedLate, '2026-12-02', TZ)).toBe(true);
    expect(wasOpenOn(finishedLate, '2026-12-03', TZ)).toBe(false); // open at the end of the day it was finished? no
    expect(wasOpenOn(stillOpen, '2026-10-31', TZ)).toBe(false); // not made yet
    expect(isCarried(stillOpen, '2026-12-02')).toBe(true);
    expect(isCarried(stillOpen, '2026-11-30')).toBe(false);
    expect(isCarried(finishedLate, '2026-12-10')).toBe(false);
    expect(isCarried(decembers, '2026-12-31')).toBe(false);
  });
});

describe('pace', () => {
  it('has nothing to say when nothing was promised', () => {
    expect(paceOf(emptyBook(), '2026-11', '2026-11-18').status).toBe('none');
    // Everything promised was dropped: nothing is owed any more.
    expect(paceOf(book({ planned: 3, dropped: 3 }), '2026-11', '2026-11-18').status).toBe('none');
  });

  it('is upcoming before the month starts', () => {
    const p = paceOf(book({ planned: 10 }), '2027-01', '2026-12-02');
    expect(p.status).toBe('upcoming');
    expect(p.elapsed).toBe(0);
  });

  it('matches the two figures drawn in the concept, on 18 November', () => {
    // 12 of 18 done with 60% of the month gone: 67% − 60% = +7 points → ahead.
    const ahead = paceOf(book({ planned: 18, done: 12 }), '2026-11', '2026-11-18');
    expect(ahead.status).toBe('ahead');
    expect(ahead.elapsed).toBeCloseTo(0.6, 10);
    expect(ahead.expected).toBeCloseTo(10.8, 10);
    // 9 of 24: 37.5% − 60% → behind.
    expect(paceOf(book({ planned: 24, done: 9 }), '2026-11', '2026-11-18').status).toBe('behind');
  });

  it('turns ahead at +6 points and behind at −10, both inclusive', () => {
    // 15 November is exactly half of a 30-day month.
    const at15 = (done: number) => paceOf(book({ planned: 100, done }), '2026-11', '2026-11-15').status;
    expect(at15(56)).toBe('ahead'); // +6 exactly
    expect(at15(55)).toBe('on_pace');
    expect(at15(50)).toBe('on_pace');
    expect(at15(41)).toBe('on_pace');
    expect(at15(40)).toBe('behind'); // −10 exactly
    expect(at15(39)).toBe('behind');
    // The same line at other sizes, where the arithmetic lands on a float that is not exact.
    const at18 = (planned: number, done: number) => paceOf(book({ planned, done }), '2026-11', '2026-11-18').status; // 60% gone
    expect(at18(50, 33)).toBe('ahead'); // 66% − 60%
    expect(at18(50, 25)).toBe('behind'); // 50% − 60%
    expect(at18(10, 5)).toBe('behind');
    expect(at18(20, 10)).toBe('behind');
    expect(at18(50, 32)).toBe('on_pace');
    expect(at18(50, 26)).toBe('on_pace');
  });

  it('counts only what was delivered inside the month, and stops owing what was dropped', () => {
    // 10 promised, 2 dropped → 8 owed; 5 done inside the month, 1 done late.
    const p = paceOf(book({ planned: 10, dropped: 2, done: 5, doneLate: 1, inProgress: 2 }), '2026-11', '2026-11-15');
    expect(p.planned).toBe(8);
    expect(p.done).toBe(5);
    expect(p.ratio).toBeCloseTo(0.625, 10);
    expect(p.status).toBe('ahead');
  });

  it('is complete once everything owed is delivered, at any point in the month', () => {
    expect(paceOf(book({ planned: 6, done: 6 }), '2026-11', '2026-11-04').status).toBe('complete');
    expect(paceOf(book({ planned: 6, done: 6 }), '2026-11', '2026-12-02').status).toBe('complete');
    expect(paceOf(book({ planned: 7, done: 6, dropped: 1 }), '2026-11', '2026-12-02').status).toBe('complete');
  });

  it('is short when the month is over and some of it was not delivered inside it', () => {
    const p = paceOf(book({ planned: 12, done: 9, doneLate: 1, inProgress: 2 }), '2026-11', '2026-12-02');
    expect(p.status).toBe('short');
    expect(p.short).toBe(3); // the one delivered late was still not delivered in time
    expect(p.label).toBe('3 short');
    expect(p.elapsed).toBe(1);
  });

  it('labels every status in words', () => {
    expect(paceOf(book({ planned: 18, done: 12 }), '2026-11', '2026-11-18').label).toBe('Ahead');
    expect(paceOf(book({ planned: 24, done: 9 }), '2026-11', '2026-11-18').label).toBe('Behind');
    expect(paceOf(book({ planned: 10, done: 6 }), '2026-11', '2026-11-18').label).toBe('On pace');
    expect(paceOf(book({ planned: 6, done: 6 }), '2026-11', '2026-11-18').label).toBe('All done');
    expect(paceOf(book({ planned: 6 }), '2027-01', '2026-11-18').label).toBe('Not started');
    expect(paceOf(emptyBook(), '2026-11', '2026-11-18').label).toBe('No plan');
  });
});

describe('the delivery curve', () => {
  const tasks = [
    mkTask({ dueOn: '2026-11-03', completedAt: at('2026-10-30') }), // early: counts from day 1
    mkTask({ dueOn: '2026-11-05', completedAt: at('2026-11-05') }),
    mkTask({ dueOn: '2026-11-05', completedAt: at('2026-11-05', '23:50') }),
    mkTask({ dueOn: '2026-11-12', completedAt: at('2026-11-18') }),
    mkTask({ dueOn: '2026-11-28', completedAt: at('2026-12-03') }), // late: not on November's curve
    mkTask({ dueOn: '2026-11-10', completedAt: at('2026-11-08'), cancelledAt: at('2026-11-09') }), // dropped
    mkTask({ dueOn: '2026-11-20', stageId: 's_work' }),
    mkTask({ dueOn: '2026-12-04', completedAt: at('2026-11-20') }), // December's task
  ];

  it('runs day by day and stops at today for a month in progress', () => {
    const s = completionSeries(tasks, '2026-11', TZ, '2026-11-18');
    expect(s.length).toBe(18);
    expect(s[0]).toBe(1);
    expect(s[3]).toBe(1);
    expect(s[4]).toBe(3);
    expect(s[16]).toBe(3);
    expect(s[17]).toBe(4);
    for (let i = 1; i < s.length; i++) expect(s[i]).toBeGreaterThanOrEqual(s[i - 1]);
  });

  it('covers the whole of a month that is over, and ends at what was delivered in time', () => {
    const s = completionSeries(tasks, '2026-11', TZ, '2026-12-10');
    expect(s.length).toBe(30);
    expect(s[29]).toBe(4);
    expect(s[29]).toBe(bookOf(tasks.filter((t) => t.workMonth === '2026-11'), kindOf, TZ).done);
  });

  it('is empty for a month that has not started', () => {
    expect(completionSeries(tasks, '2027-01', TZ, '2026-12-10')).toEqual([]);
  });

  it('draws an even pace that ends on the plan', () => {
    const e = evenSeries(18, '2026-11');
    expect(e.length).toBe(30);
    expect(e[29]).toBe(18);
    expect(e[14]).toBeCloseTo(9, 10);
    expect(e[17]).toBeCloseTo(10.8, 10);
    expect(evenSeries(31, '2026-12').length).toBe(31);
    expect(evenSeries(0, '2026-11').every((v) => v === 0)).toBe(true);
    expect(monthEnd('2026-11')).toBe('2026-11-30');
  });
});
