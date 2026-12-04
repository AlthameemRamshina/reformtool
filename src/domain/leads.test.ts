import { describe, expect, it } from 'vitest';
import { addDays, diffDays } from '@/lib/dates';
import { cohortOf, firstReplyMin, fmtWait, followBucket, inFollowTab, leadOpenOn, nextFollowUp, partOfDay, pipelineFlow, scoreFromReply, waiting, winRate } from './leads';
import { at, mkFollowUp, mkLead, rng, TZ } from './testkit';
import type { Lead } from './types';

const TODAY = '2026-12-02'; // Wednesday; the week ends Sunday 6 December

describe('follow-up buckets', () => {
  const bucket = (date: string, time = '11:00', today = TODAY) => followBucket(at(date, time), today, TZ);

  it('puts each follow-up in exactly one bucket', () => {
    expect(bucket('2026-11-20')).toBe('overdue');
    expect(bucket('2026-12-01', '23:59')).toBe('overdue');
    expect(bucket('2026-12-02', '00:00')).toBe('today');
    expect(bucket('2026-12-02', '23:59')).toBe('today');
    expect(bucket('2026-12-03')).toBe('tomorrow');
    expect(bucket('2026-12-04')).toBe('week');
    expect(bucket('2026-12-06')).toBe('week'); // Sunday is the last day of this week
    expect(bucket('2026-12-07')).toBe('month');
    expect(bucket('2026-12-31')).toBe('month'); // the last day of the month
    expect(bucket('2027-01-01')).toBe('later');
  });

  it('reads the date by the tenant’s clock', () => {
    // 18:45 UTC on the 2nd is a quarter past midnight on the 3rd in Kozhikode.
    expect(followBucket('2026-12-02T18:45:00.000Z', TODAY, TZ)).toBe('tomorrow');
    expect(followBucket('2026-12-02T18:15:00.000Z', TODAY, TZ)).toBe('today');
    expect(followBucket('2026-12-01T18:15:00.000Z', TODAY, TZ)).toBe('overdue');
  });

  it('calls Monday "tomorrow" on a Sunday, not "this week"', () => {
    expect(bucket('2026-12-07', '11:00', '2026-12-06')).toBe('tomorrow');
    expect(bucket('2026-12-08', '11:00', '2026-12-06')).toBe('month');
  });

  it('handles a week that runs past the end of the month', () => {
    // Thursday 31 December: the week ends Sunday 3 January.
    expect(bucket('2027-01-01', '11:00', '2026-12-31')).toBe('tomorrow');
    expect(bucket('2027-01-02', '11:00', '2026-12-31')).toBe('week');
    expect(bucket('2027-01-03', '11:00', '2026-12-31')).toBe('week');
    expect(bucket('2027-01-04', '11:00', '2026-12-31')).toBe('later');
  });
});

describe('follow-up tabs', () => {
  const f = (date: string, done = false) => mkFollowUp(at(date), done ? { doneAt: at(date, '12:00'), doneBy: 'u_s1' } : {});
  const tab = (name: Parameters<typeof inFollowTab>[1], date: string, done = false) => inFollowTab(f(date, done), name, TODAY, TZ);

  it('shows in Overdue only what was due before today and is still open', () => {
    expect(tab('overdue', '2026-12-01')).toBe(true);
    expect(tab('overdue', '2026-11-03')).toBe(true);
    expect(tab('overdue', '2026-12-01', true)).toBe(false);
    expect(tab('overdue', '2026-12-02')).toBe(false);
    expect(tab('overdue', '2026-12-03')).toBe(false);
  });

  it('shows the day’s own follow-ups in Today and Tomorrow, done or not', () => {
    expect(tab('today', '2026-12-02')).toBe(true);
    expect(tab('today', '2026-12-02', true)).toBe(true);
    expect(tab('today', '2026-12-01')).toBe(false);
    expect(tab('today', '2026-12-03')).toBe(false);
    expect(tab('tomorrow', '2026-12-03')).toBe(true);
    expect(tab('tomorrow', '2026-12-02')).toBe(false);
    expect(tab('tomorrow', '2026-12-04')).toBe(false);
  });

  it('widens: This week holds today and tomorrow, This month holds the week', () => {
    for (const d of ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-06']) expect(tab('week', d), d).toBe(true);
    expect(tab('week', '2026-11-29')).toBe(false);
    expect(tab('week', '2026-12-07')).toBe(false);
    for (const d of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-06', '2026-12-07', '2026-12-31']) expect(tab('month', d), d).toBe(true);
    expect(tab('month', '2026-11-30')).toBe(false); // this week, but last month
    expect(tab('month', '2027-01-01')).toBe(false);
  });

  it('names the part of the day', () => {
    const part = (time: string) => partOfDay(at(TODAY, time), TZ);
    expect(part('09:00')).toBe('Morning');
    expect(part('11:59')).toBe('Morning');
    expect(part('12:00')).toBe('Afternoon');
    expect(part('16:59')).toBe('Afternoon');
    expect(part('17:00')).toBe('Evening');
    expect(part('21:30')).toBe('Evening');
    expect(part('00:10')).toBe('Morning');
  });

  it('finds a lead’s next thing to do: its earliest open follow-up', () => {
    const list = [
      mkFollowUp(at('2026-12-05'), { id: 'later', leadId: 'l1' }),
      mkFollowUp(at('2026-12-03'), { id: 'next', leadId: 'l1' }),
      mkFollowUp(at('2026-11-28'), { id: 'done', leadId: 'l1', doneAt: at('2026-11-28', '15:00') }),
      mkFollowUp(at('2026-11-20'), { id: 'other', leadId: 'l2' }),
    ];
    expect(nextFollowUp('l1', list)!.id).toBe('next');
    expect(nextFollowUp('l2', list)!.id).toBe('other');
    expect(nextFollowUp('l3', list)).toBeNull();
    // An overdue one is still the next thing to do.
    expect(nextFollowUp('l1', [...list, mkFollowUp(at('2026-11-25'), { id: 'overdue', leadId: 'l1' })])!.id).toBe('overdue');
  });
});

describe('answer time', () => {
  const created = at('2026-12-02', '10:00');

  it('measures minutes to the first answer', () => {
    expect(firstReplyMin(mkLead({ createdAt: created, firstResponseAt: at('2026-12-02', '10:12') }))).toBe(12);
    expect(firstReplyMin(mkLead({ createdAt: created, firstResponseAt: created }))).toBe(0);
    expect(firstReplyMin(mkLead({ createdAt: created, firstResponseAt: at('2026-12-03', '10:00') }))).toBe(1440);
    expect(firstReplyMin(mkLead({ createdAt: created }))).toBeNull();
    // An answer logged with a time before the lead's own is zero, not negative.
    expect(firstReplyMin(mkLead({ createdAt: created, firstResponseAt: at('2026-12-02', '09:50') }))).toBe(0);
  });

  it('flags a new lead only once it has waited longer than the limit', () => {
    const lead = mkLead({ createdAt: created });
    expect(waiting(lead, 'open', at('2026-12-02', '10:00'), 15)).toEqual({ minutes: 0, breached: false });
    expect(waiting(lead, 'open', at('2026-12-02', '10:14'), 15)).toEqual({ minutes: 14, breached: false });
    expect(waiting(lead, 'open', at('2026-12-02', '10:15'), 15)).toEqual({ minutes: 15, breached: false }); // exactly the limit
    expect(waiting(lead, 'open', at('2026-12-02', '10:16'), 15)).toEqual({ minutes: 16, breached: true });
    expect(waiting(lead, 'open', at('2026-12-03', '10:00'), 15)).toEqual({ minutes: 1440, breached: true });
  });

  it('stops the clock once the lead is answered, closed or archived', () => {
    const now = at('2026-12-02', '11:00');
    expect(waiting(mkLead({ createdAt: created, firstResponseAt: at('2026-12-02', '10:05') }), 'open', now, 15)).toBeNull();
    expect(waiting(mkLead({ createdAt: created }), 'won', now, 15)).toBeNull();
    expect(waiting(mkLead({ createdAt: created }), 'lost', now, 15)).toBeNull();
    expect(waiting(mkLead({ createdAt: created, archivedAt: now }), 'open', now, 15)).toBeNull();
    expect(waiting(mkLead({ createdAt: created }), undefined, now, 15)).toBeNull();
  });

  it('writes a wait in words', () => {
    expect(fmtWait(0)).toBe('0 min');
    expect(fmtWait(12)).toBe('12 min');
    expect(fmtWait(59)).toBe('59 min');
    expect(fmtWait(60)).toBe('1h');
    expect(fmtWait(135)).toBe('2h 15m');
    expect(fmtWait(1439)).toBe('23h 59m');
    expect(fmtWait(1440)).toBe('1 day');
    expect(fmtWait(3000)).toBe('2 days');
  });

  it('scores a lead by how fast it was answered', () => {
    expect(scoreFromReply(5)).toBe('hot');
    expect(scoreFromReply(60)).toBe('hot');
    expect(scoreFromReply(61)).toBe('warm');
    expect(scoreFromReply(1440)).toBe('warm');
    expect(scoreFromReply(1441)).toBe('cold');
    expect(scoreFromReply(null)).toBe('warm');
  });
});

describe('win rate', () => {
  it('is won over decided, and nothing when nothing was decided', () => {
    expect(winRate(3, 1)).toBe(0.75);
    expect(winRate(0, 4)).toBe(0);
    expect(winRate(2, 0)).toBe(1);
    expect(winRate(0, 0)).toBeNull();
  });
});

describe('open on a date', () => {
  const lead = mkLead({ createdAt: at('2026-11-10') });
  it('is open from the day it is created until the day it is decided', () => {
    expect(leadOpenOn(lead, '2026-11-09', TZ)).toBe(false);
    expect(leadOpenOn(lead, '2026-11-10', TZ)).toBe(true);
    expect(leadOpenOn(lead, '2027-06-01', TZ)).toBe(true);
    const won = { ...lead, wonAt: at('2026-11-20') };
    expect(leadOpenOn(won, '2026-11-19', TZ)).toBe(true);
    expect(leadOpenOn(won, '2026-11-20', TZ)).toBe(false); // decided that day: not open at its end
    const lost = { ...lead, lostAt: at('2026-11-25') };
    expect(leadOpenOn(lost, '2026-11-24', TZ)).toBe(true);
    expect(leadOpenOn(lost, '2026-11-25', TZ)).toBe(false);
  });
});

describe('what a period did to the pipeline', () => {
  const toBase = (l: Lead) => (l.currency === 'GBP' ? l.value * 105 : l.value);
  const flow = (leads: Lead[], from: string, to: string, today = TODAY) => pipelineFlow(leads, from, to, today, TZ, toBase);

  it('counts each lead by the date that made it count', () => {
    const leads = [
      mkLead({ id: 'carried', createdAt: at('2026-10-20') }), // open before, still open
      mkLead({ id: 'oct_won_nov', createdAt: at('2026-10-05'), wonAt: at('2026-11-12'), value: 40000 }), // October's lead, November's win
      mkLead({ id: 'oct_lost_oct', createdAt: at('2026-10-02'), lostAt: at('2026-10-28') }), // decided before the period: not in it at all
      mkLead({ id: 'nov_open', createdAt: at('2026-11-03'), firstResponseAt: at('2026-11-03', '10:10') }),
      mkLead({ id: 'nov_won', createdAt: at('2026-11-05'), firstResponseAt: at('2026-11-05', '10:30'), wonAt: at('2026-11-25'), value: 1000, currency: 'GBP' }),
      mkLead({ id: 'nov_lost', createdAt: at('2026-11-08'), firstResponseAt: at('2026-11-08', '12:00'), lostAt: at('2026-11-18') }),
      mkLead({ id: 'nov_won_dec', createdAt: at('2026-11-28'), wonAt: at('2026-12-01'), value: 9000 }), // November's lead, December's win
      mkLead({ id: 'dec', createdAt: at('2026-12-01') }),
      mkLead({ id: 'archived', createdAt: at('2026-11-06'), wonAt: at('2026-11-07'), value: 999999, archivedAt: at('2026-11-09') }),
    ];
    const f = flow(leads, '2026-11-01', '2026-11-30');
    expect(f).toMatchObject({ openAtStart: 2, created: 4, won: 2, lost: 1, openAtEnd: 3 });
    expect(f.winRate).toBeCloseTo(2 / 3, 10);
    expect(f.wonValue).toBe(40000 + 105000);
    expect(f.avgDeal).toBe(72500);
    // Median first reply over November's own answered leads: 10, 30 and 120 minutes.
    expect(f.firstReplyMedian).toBe(30);
    // 5 Oct → 12 Nov is 38 days; 5 Nov → 25 Nov is 20.
    expect(f.daysToClose).toBe(29);
    // October's view of the same leads.
    expect(flow(leads, '2026-10-01', '2026-10-31')).toMatchObject({ openAtStart: 0, created: 3, won: 0, lost: 1, openAtEnd: 2 });
  });

  it('cuts a period still running at today', () => {
    const leads = [mkLead({ createdAt: at('2026-11-20') }), mkLead({ createdAt: at('2026-12-01'), wonAt: at('2026-12-02', '09:00'), value: 5000 }), mkLead({ createdAt: at('2026-12-02', '08:00') })];
    const f = flow(leads, '2026-12-01', '2026-12-31');
    expect(f).toMatchObject({ openAtStart: 1, created: 2, won: 1, lost: 0, openAtEnd: 2 });
  });

  it('has nothing to say about a period with no leads', () => {
    expect(flow([], '2026-11-01', '2026-11-30')).toEqual({ openAtStart: 0, created: 0, won: 0, lost: 0, openAtEnd: 0, winRate: null, firstReplyMedian: null, avgDeal: null, wonValue: 0, daysToClose: null });
  });

  it('always balances: open at start + created − won − lost = open at end', () => {
    const r = rng(42);
    const day = (n: number) => addDays('2026-08-01', n);
    const span = diffDays(TODAY, '2026-08-01');
    const leads: Lead[] = [];
    for (let i = 0; i < 400; i++) {
      const c = Math.floor(r() * (span + 1));
      const created = day(c);
      const roll = r();
      // Decided some days after it was created, never after today; some on the very day they came in.
      const d = Math.min(span, c + Math.floor(r() * 45));
      const decided = at(day(d), d === c ? '17:00' : '11:00');
      leads.push(
        mkLead({
          createdAt: at(created, '10:00'),
          wonAt: roll < 0.25 ? decided : null,
          lostAt: roll >= 0.25 && roll < 0.55 ? decided : null,
          archivedAt: r() < 0.05 ? at(created, '18:00') : null,
          value: Math.round(r() * 50000),
        }),
      );
    }
    const periods: Array<[string, string]> = [
      ['2026-11-01', '2026-11-30'],
      ['2026-12-01', '2026-12-31'], // runs past today
      ['2026-10-15', '2026-11-15'],
      ['2026-08-01', '2026-12-02'], // everything
      ['2026-07-01', '2026-07-31'], // before any lead
      ['2026-12-02', '2026-12-02'], // today alone
      ['2026-11-30', '2026-12-06'], // this week
      ['2027-01-01', '2027-01-31'], // not started
      ['2026-09-07', '2026-09-07'],
    ];
    for (const [from, to] of periods) {
      const f = flow(leads, from, to);
      expect(f.openAtStart + f.created - f.won - f.lost, `${from} → ${to}`).toBe(f.openAtEnd);
    }
    // Back-to-back periods chain: where one ends, the next begins.
    expect(flow(leads, '2026-10-01', '2026-10-31').openAtEnd).toBe(flow(leads, '2026-11-01', '2026-11-30').openAtStart);
    expect(flow(leads, '2026-11-01', '2026-11-30').openAtEnd).toBe(flow(leads, '2026-12-01', '2026-12-31').openAtStart);
    // And the whole span accounts for every lead that is not archived.
    const all = flow(leads, '2026-08-01', '2026-12-02');
    expect(all.openAtStart).toBe(0);
    expect(all.created).toBe(leads.filter((l) => !l.archivedAt).length);
    expect(all.openAtEnd).toBe(leads.filter((l) => !l.archivedAt && !l.wonAt && !l.lostAt).length);
  });

  it('says what became of the leads a period brought in', () => {
    const leads = [
      mkLead({ createdAt: at('2026-11-03') }),
      mkLead({ createdAt: at('2026-11-05'), wonAt: at('2026-12-01') }), // won later: still November's lead
      mkLead({ createdAt: at('2026-11-08'), lostAt: at('2026-11-18') }),
      mkLead({ createdAt: at('2026-11-30', '23:30') }),
      mkLead({ createdAt: at('2026-12-01', '00:10') }), // 30 November in UTC, 1 December here
      mkLead({ createdAt: at('2026-10-31') }),
      mkLead({ createdAt: at('2026-11-10'), archivedAt: at('2026-11-11') }),
    ];
    const c = cohortOf(leads, '2026-11-01', '2026-11-30', TZ);
    expect(c).toEqual({ created: 4, won: 1, lost: 1, open: 2 });
    expect(c.won + c.lost + c.open).toBe(c.created);
  });
});
