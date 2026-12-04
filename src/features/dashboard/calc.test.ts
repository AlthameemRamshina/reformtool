// @vitest-environment jsdom
/**
 * The dashboards' aggregation helpers against the sample data, on Wednesday 2 December 2026.
 *
 * Two kinds of expectation, on purpose. A number written out ("30 leads in November") was
 * counted by hand from the sample rows. Beside it, wherever the rule is simple enough to say
 * in one line, the same number is counted again here straight from the raw tables, without
 * the shared selectors, so a pinned figure cannot simply be whatever the helper returned.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { View } from '@/data';
import { agencyMonth, clientMonth } from '@/data/select';
import type { DayRecord } from '@/domain/attendance';
import { carriedInto } from '@/domain/months';
import type { Task } from '@/domain/types';
import { addDays, dateOfTs, startOfWeek } from '@/lib/dates';
import { closeApp, currentView, freshData, installDom, NOW, signInAs, tables, TODAY } from '@/test/app';
import * as c from './calc';

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const R = 't_reform';
const TZ = 'Asia/Kolkata';
const NOV = { from: '2026-11-01', to: '2026-11-30' };
const DEC = { from: '2026-12-01', to: '2026-12-31' };

const as = (userId: string): View => {
  signInAs(userId);
  return currentView();
};
const founder = () => as('u_aisha');

// ---- counting by hand, from the raw rows
const day = (ts: string | null) => (ts ? dateOfTs(ts, TZ) : null);
const mon = (ts: string | null) => day(ts)?.slice(0, 7) ?? null;
const within = (d: string | null, r: { from: string; to: string }) => d != null && d >= r.from && d <= r.to;
const rawTasks = () => tables().tasks.filter((t) => t.tenantId === R);
const rawLeads = () => tables().leads.filter((l) => l.tenantId === R && !l.archivedAt);
const stageKind = () => {
  const kinds = new Map(tables().stages.map((s) => [s.id, s.kind]));
  return (t: Task) => kinds.get(t.stageId);
};
const isOpen = (t: Task) => !t.completedAt && !t.cancelledAt;
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

describe('the period in the URL', () => {
  it('reads a named range, a custom one, and falls back to this month', () => {
    const get = (params: Record<string, string>) => (name: string) => params[name] ?? '';
    expect(c.readRange(get({}), TODAY)).toEqual({ from: '2026-12-01', to: '2026-12-31', preset: 'this_month' });
    expect(c.readRange(get({ range: 'last_month' }), TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-30', preset: 'last_month' });
    expect(c.readRange(get({ from: '2026-11-10', to: '2026-11-19' }), TODAY)).toEqual({ from: '2026-11-10', to: '2026-11-19' });
    // A range that ends before it starts, or a word that is not a range, is this month.
    expect(c.readRange(get({ from: '2026-11-19', to: '2026-11-10' }), TODAY).preset).toBe('this_month');
    expect(c.readRange(get({ range: 'whenever' }), TODAY).preset).toBe('this_month');
  });

  it('writes the default as nothing, a named range as its name and a custom one as two dates', () => {
    expect(c.rangePatch({ from: '2026-12-01', to: '2026-12-31', preset: 'this_month' })).toEqual({ range: null, from: null, to: null });
    expect(c.rangePatch({ from: '2026-11-01', to: '2026-11-30', preset: 'last_month' })).toEqual({ range: 'last_month', from: null, to: null });
    expect(c.rangePatch({ from: '2026-11-10', to: '2026-11-19' })).toEqual({ range: null, from: '2026-11-10', to: '2026-11-19' });
  });

  it('reads a month, and takes the current one for anything else', () => {
    expect(c.readMonth('2026-11', '2026-12')).toBe('2026-11');
    expect(c.readMonth('', '2026-12')).toBe('2026-12');
    expect(c.readMonth('november', '2026-12')).toBe('2026-12');
  });

  it('says what a period is compared with', () => {
    // A whole month against the month before.
    expect(c.comparePeriod(NOV, TODAY)).toEqual({ current: NOV, previous: { from: '2026-10-01', to: '2026-10-31' }, label: 'vs October' });
    // A month still running is cut at today, and compared with the same days of last month.
    expect(c.comparePeriod(DEC, TODAY)).toEqual({ current: { from: '2026-12-01', to: '2026-12-02' }, previous: { from: '2026-11-01', to: '2026-11-02' }, label: 'vs the same days last month' });
    expect(c.comparePeriod({ from: '2026-11-10', to: '2026-11-19' }, TODAY)).toEqual({ current: { from: '2026-11-10', to: '2026-11-19' }, previous: { from: '2026-10-10', to: '2026-10-19' }, label: 'vs the same days last month' });
    // A range across two months is compared with the same number of days before it.
    expect(c.comparePeriod({ from: '2026-11-03', to: '2026-12-02' }, TODAY)).toEqual({ current: { from: '2026-11-03', to: '2026-12-02' }, previous: { from: '2026-10-04', to: '2026-11-02' }, label: 'vs the 30 days before' });
  });

  it('turns two counts into a change, and two rates into points', () => {
    expect(c.changeOf(0, 0)).toBeNull();
    expect(c.changeOf(3, 0)).toEqual({ value: '+3', dir: 'up' });
    expect(c.changeOf(7, 2)).toEqual({ value: '250%', dir: 'up' });
    expect(c.changeOf(5, 10)).toEqual({ value: '50%', dir: 'down' });
    expect(c.changeOf(4, 4)).toEqual({ value: '0%', dir: 'flat' });
    expect(c.pointsOf(0.5, 0.25)).toEqual({ value: '25 pts', dir: 'up' });
    expect(c.pointsOf(0.25, 0.5)).toEqual({ value: '25 pts', dir: 'down' });
    expect(c.pointsOf(0.4, 0.4)).toEqual({ value: '0 pts', dir: 'flat' });
    expect(c.pointsOf(null, 0.4)).toBeNull();
  });

  it('writes minutes after midnight as a time of day', () => {
    expect(c.clockOf(0)).toBe('12:00 AM');
    expect(c.clockOf(576)).toBe('9:36 AM');
    expect(c.clockOf(720)).toBe('12:00 PM');
    expect(c.clockOf(780)).toBe('1:00 PM');
  });
});

describe('sales', () => {
  it('counts every live lead for the founder and only their own for a salesperson', () => {
    const v = founder();
    expect(c.liveLeads(v).length).toBe(63);
    expect(c.liveLeads(v).length).toBe(rawLeads().length);
    const all = c.salesScope(v);
    expect([all.own, all.leads.length, all.unowned]).toEqual([false, 63, 2]);
    expect(all.unowned).toBe(rawLeads().filter((l) => !l.ownerId && !l.wonAt && !l.lostAt).length);

    const mine = c.salesScope(as('u_minha'));
    expect([mine.own, mine.leads.length, mine.unowned]).toEqual([true, 17, 2]);
    expect(mine.leads.every((l) => l.ownerId === 'u_minha')).toBe(true);
    expect(mine.leads.length).toBe(rawLeads().filter((l) => l.ownerId === 'u_minha').length);
  });

  it('adds November up: open at the start, plus new, less won and lost, is open at the end', () => {
    const v = founder();
    const s = c.salesSummary(v, NOV);
    expect(s.compare.label).toBe('vs October');
    expect(s.flow).toMatchObject({ openAtStart: 15, created: 30, won: 2, lost: 14, openAtEnd: 29, winRate: 0.125, wonValue: 95000, avgDeal: 47500 });
    expect(s.flow.openAtStart + s.flow.created - s.flow.won - s.flow.lost).toBe(s.flow.openAtEnd);
    // The same four numbers from the raw rows.
    const leads = rawLeads();
    expect(leads.filter((l) => within(day(l.createdAt), NOV)).length).toBe(30);
    expect(leads.filter((l) => within(day(l.wonAt), NOV)).length).toBe(2);
    expect(leads.filter((l) => within(day(l.lostAt), NOV)).length).toBe(14);
    expect(leads.filter((l) => day(l.createdAt)! < NOV.from && !(l.wonAt && day(l.wonAt)! < NOV.from) && !(l.lostAt && day(l.lostAt)! < NOV.from)).length).toBe(15);
    expect(sum(leads.filter((l) => within(day(l.wonAt), NOV)).map((l) => l.value))).toBe(95000);
    // What became of the 30 that came in.
    expect(s.cohort).toEqual({ created: 30, won: 1, lost: 10, open: 19 });
  });

  it('cuts this month at today and compares it with the same two days of November', () => {
    const v = founder();
    const s = c.salesSummary(v, DEC);
    expect(s.compare.current).toEqual({ from: '2026-12-01', to: '2026-12-02' });
    expect(s.flow).toMatchObject({ openAtStart: 29, created: 7, won: 0, lost: 1, openAtEnd: 35, winRate: 0 });
    expect(s.before).toMatchObject({ created: 2, lost: 3, openAtStart: 15, openAtEnd: 14 });
    expect(rawLeads().filter((l) => !l.wonAt && !l.lostAt).length).toBe(35);
  });

  it('draws leads by day for a month and by month for a year, with nothing for days to come', () => {
    const v = founder();
    const live = c.liveLeads(v);
    const month = c.leadsCreatedSeries(live, DEC, v.today, v.tz);
    expect(month.unit).toBe('day');
    expect(month.points.length).toBe(31);
    expect(month.points.slice(0, 3).map((p) => p.value)).toEqual([2, 5, null]);
    const year = c.leadsCreatedSeries(live, { from: '2026-01-01', to: '2026-12-31' }, v.today, v.tz);
    expect(year.unit).toBe('month');
    expect(year.points.map((p) => p.value)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 26, 30, 7]);
    expect(sum(year.points.map((p) => p.value ?? 0))).toBe(63);
  });

  it('splits November by source, by stage reached and by why leads were lost', () => {
    const v = founder();
    const live = c.liveLeads(v);
    const sources = c.leadsBySource(v, live, NOV);
    expect(sources.map((s) => [s.name, s.created])).toEqual([
      ['Instagram', 6],
      ['Referral', 5],
      ['Website', 5],
      ['Google Ads', 4],
      ['Meta Ads', 3],
      ['WhatsApp', 3],
      ['Event', 2],
      ['Walk-in', 2],
    ]);
    expect(sum(sources.map((s) => s.created))).toBe(30);
    expect(sum(sources.map((s) => s.won))).toBe(1);

    const funnel = c.stageFunnel(v, live, NOV);
    expect(funnel.map((s) => [s.name, s.reached])).toEqual([
      ['New', 30],
      ['Discovery call', 26],
      ['Proposal sent', 17],
      ['Negotiation', 5],
      ['Won', 1],
    ]);
    // Every lead is in the first stage, nobody skips ahead of the stage before, and the last step is the leads won.
    funnel.forEach((s, i) => i > 0 && expect(s.reached).toBeLessThanOrEqual(funnel[i - 1].reached));
    expect(funnel[4].reached).toBe(rawLeads().filter((l) => within(day(l.createdAt), NOV) && l.wonAt).length);
    expect(funnel[1].ofPrevious).toBeCloseTo(26 / 30);

    const lost = c.lostReasonsIn(v, live, NOV);
    expect(lost.map((r) => [r.name, r.count])).toEqual([
      ['No response', 5],
      ['Budget', 4],
      ['Timing', 3],
      ['Chose another agency', 1],
      ['Hired in-house', 1],
    ]);
    expect(sum(lost.map((r) => r.count))).toBe(14);
  });

  it('measures first replies against the 15 minute limit', () => {
    const v = founder();
    const r = c.replyStats(v, c.liveLeads(v), NOV, NOW);
    expect([r.limitMin, r.created, r.answered, r.withinLimit, r.breached.length]).toEqual([15, 30, 30, 10, 20]);
    const nov = rawLeads().filter((l) => within(day(l.createdAt), NOV));
    const minutes = (l: (typeof nov)[number]) => (Date.parse(l.firstResponseAt!) - Date.parse(l.createdAt)) / 60000;
    expect(nov.filter((l) => l.firstResponseAt && minutes(l) <= 15).length).toBe(10);
    expect(nov.filter((l) => l.firstResponseAt && minutes(l) > 15).length).toBe(20);
    // Longest first, and the owners' counts add up to the breaches.
    expect(r.breached[0].minutes).toBe(Math.max(...r.breached.map((b) => b.minutes)));
    expect(r.byOwner.map((o) => o.count)).toEqual([7, 7, 4, 2]);
    expect(sum(r.byOwner.map((o) => o.count))).toBe(20);
  });

  it('counts open follow-ups per owner: overdue, today and the rest of the week', () => {
    const v = founder();
    expect(c.followUpsByOwner(v)).toEqual([
      { ownerId: 'u_rahul', overdue: 2, today: 5, week: 2 },
      { ownerId: 'u_minha', overdue: 2, today: 3, week: 3 },
      { ownerId: 'u_akhil', overdue: 1, today: 2, week: 2 },
      { ownerId: 'u_nihal', overdue: 0, today: 0, week: 1 },
    ]);
    const open = tables().followUps.filter((f) => f.tenantId === R && !f.doneAt);
    expect(open.filter((f) => f.ownerId === 'u_rahul' && day(f.dueAt)! < TODAY).length).toBe(2);
    expect(open.filter((f) => f.ownerId === 'u_rahul' && day(f.dueAt) === TODAY).length).toBe(5);
    expect(open.filter((f) => f.ownerId === 'u_minha' && day(f.dueAt)! < TODAY).length).toBe(2);
    expect(c.followUpsByOwner(v, 'u_minha')).toEqual([{ ownerId: 'u_minha', overdue: 2, today: 3, week: 3 }]);
  });

  it('gives each salesperson their November, and the rows add up to the team’s', () => {
    const v = founder();
    const people = c.salesByPerson(v, c.liveLeads(v), NOV, NOW);
    expect(people.map((p) => [p.ownerId, p.flow.created, p.flow.won, p.flow.lost, p.flow.openAtEnd, p.overdueFollowUps, p.breaches, p.flow.wonValue])).toEqual([
      ['u_akhil', 8, 1, 2, 8, 1, 7, 55000],
      ['u_minha', 8, 1, 4, 8, 2, 4, 40000],
      ['u_rahul', 11, 0, 6, 11, 2, 7, 0],
      ['u_nihal', 3, 0, 2, 2, 0, 2, 0],
    ]);
    expect(sum(people.map((p) => p.flow.created))).toBe(30);
    expect(sum(people.map((p) => p.flow.won))).toBe(2);
    expect(sum(people.map((p) => p.flow.lost))).toBe(14);
    expect(rawLeads().filter((l) => l.ownerId === 'u_rahul' && within(day(l.createdAt), NOV)).length).toBe(11);
  });

  it('gives a salesperson with their own leads one row, equal to their row on the founder’s table', () => {
    const m = as('u_minha');
    const scope = c.salesScope(m);
    const flow = c.salesSummary(m, NOV, scope.leads).flow;
    expect(flow).toMatchObject({ openAtStart: 5, created: 8, won: 1, lost: 4, openAtEnd: 8, wonValue: 40000 });
    const rows = c.salesByPerson(m, scope.leads, NOV, NOW);
    expect(rows.map((p) => [p.ownerId, p.flow.created, p.flow.won, p.flow.lost, p.overdueFollowUps, p.breaches])).toEqual([['u_minha', 8, 1, 4, 2, 4]]);
    expect(c.stageFunnel(m, scope.leads, NOV).map((s) => s.reached)).toEqual([8, 8, 7, 2, 1]);
    const reply = c.replyStats(m, scope.leads, NOV, NOW);
    expect([reply.created, reply.withinLimit, reply.breached.length]).toEqual([8, 4, 4]);
  });

  it('counts quotations by the day they were sent and the day they were answered', () => {
    const v = founder();
    const q = c.quoteStats(v, NOV);
    expect([q.sent, q.accepted, q.rejected, q.waiting]).toEqual([19, 2, 4, 14]);
    expect(q.acceptRate).toBeCloseTo(1 / 3);
    expect(q.sentValue).toEqual([
      { currency: 'INR', amount: 695138 },
      { currency: 'GBP', amount: 1400 },
      { currency: 'AED', amount: 7560 },
    ]);
    expect(q.acceptedValue).toEqual([{ currency: 'INR', amount: 112100 }]);
    const quotes = tables().quotations.filter((x) => x.tenantId === R);
    expect(quotes.filter((x) => within(day(x.sentAt), NOV)).length).toBe(19);
    expect(quotes.filter((x) => x.status === 'accepted' && within(day(x.decidedAt), NOV)).length).toBe(2);
    expect(quotes.filter((x) => x.status === 'rejected' && within(day(x.decidedAt), NOV)).length).toBe(4);
    expect(c.quoteStats(v, { from: '2026-12-01', to: '2026-12-02' })).toMatchObject({ sent: 0, accepted: 0, rejected: 1 });
  });
});

describe('delivery', () => {
  /** A month's plan tasks, sorted by what became of them: counted from the raw rows. */
  const byHand = (month: string) => {
    const plan = rawTasks().filter((t) => t.workMonth === month && t.origin === 'plan');
    const later: Record<string, number> = {};
    for (const t of plan) if (!t.cancelledAt && t.completedAt && mon(t.completedAt)! > month) later[mon(t.completedAt)!] = (later[mon(t.completedAt)!] ?? 0) + 1;
    return {
      plan: plan.length,
      doneInMonth: plan.filter((t) => !t.cancelledAt && t.completedAt && mon(t.completedAt)! <= month).length,
      later,
      open: plan.filter(isOpen).length,
      dropped: plan.filter((t) => t.cancelledAt).length,
    };
  };

  it('reads October, November and December as the raw tasks say', () => {
    const v = founder();
    const oct = agencyMonth(v, '2026-10').book;
    expect([oct.planned, oct.done, oct.doneLate, oct.open, oct.dropped, oct.notCreated]).toEqual([222, 204, 10, 1, 7, 0]);
    expect(byHand('2026-10')).toEqual({ plan: 222, doneInMonth: 204, later: { '2026-11': 10 }, open: 1, dropped: 7 });

    const nov = agencyMonth(v, '2026-11').book;
    expect([nov.planned, nov.done, nov.doneLate, nov.open, nov.dropped, nov.notCreated]).toEqual([238, 189, 15, 28, 6, 0]);
    expect(byHand('2026-11')).toEqual({ plan: 238, doneInMonth: 189, later: { '2026-12': 15 }, open: 28, dropped: 6 });

    const dec = agencyMonth(v, '2026-12');
    expect([dec.book.planned, dec.book.done, dec.book.open, dec.book.dropped]).toEqual([226, 11, 215, 0]);
    expect(byHand('2026-12')).toEqual({ plan: 226, doneInMonth: 11, later: {}, open: 215, dropped: 0 });
    expect(dec.pace.status).toBe('on_pace');

    // January is all plan and no tasks yet.
    const jan = agencyMonth(v, '2027-01');
    expect([jan.book.planned, jan.book.notCreated, jan.book.done, jan.pace.status]).toEqual([225, 225, 0, 'upcoming']);
    expect(rawTasks().filter((t) => t.workMonth === '2027-01').length).toBe(0);
  });

  it('holds one counting row for every plan task behind a month', () => {
    const v = founder();
    for (const month of ['2026-10', '2026-11', '2026-12', '2027-01']) {
      const am = agencyMonth(v, month);
      expect(c.planRows(v, am).length, month).toBe(am.book.planned - am.book.notCreated);
      expect(c.planRows(v, am).length, month).toBe(byHand(month).plan);
    }
    const dec = agencyMonth(v, '2026-12');
    // The month's own client work: the plan, and the eight extras and one-offs for clients.
    expect(c.ownRows(v, dec).length).toBe(226 + 8);
    expect(c.ownRows(v, dec).length).toBe(rawTasks().filter((t) => t.workMonth === '2026-12' && t.clientId).length);
    // Every task of the workspace is a row to count with: the clients' work, and internal work the founder may open.
    expect(c.countRows(v).length).toBe(rawTasks().length);
    expect(new Set(c.countRows(v).map((t) => t.id)).size).toBe(rawTasks().length);
  });

  it('splits a month by board so that the boards add up to the month', () => {
    const v = founder();
    const am = agencyMonth(v, '2026-11');
    const boards = c.boardsMonth(v, am);
    expect(boards.map((b) => [b.board.name, b.book.planned, b.pace.done, b.pace.planned, b.late])).toEqual([
      ['Design', 1, 0, 1, 1],
      ['Social media', 107, 85, 104, 9],
      ['Video', 41, 30, 41, 3],
      ['Posters', 77, 67, 74, 2],
      ['PR', 3, 1, 3, 0],
      ['Web & SEO', 8, 5, 8, 1],
      ['Strategy', 1, 1, 1, 0],
    ]);
    expect(sum(boards.map((b) => b.book.planned))).toBe(am.book.planned);
    expect(sum(boards.map((b) => b.book.done))).toBe(am.book.done);
    expect(sum(boards.map((b) => b.book.dropped))).toBe(am.book.dropped);
    // By hand: November's plan tasks per board, and the ones open and past due.
    const kind = stageKind();
    for (const b of boards) {
      const mine = rawTasks().filter((t) => t.workMonth === '2026-11' && t.origin === 'plan' && t.boardId === b.board.id);
      expect(mine.length, b.board.name).toBe(b.book.planned);
      expect(mine.filter((t) => isOpen(t) && t.dueOn < TODAY && kind(t) !== 'scheduled').length, b.board.name).toBe(b.late);
    }
  });

  it('narrows a month to one board, counts and all', () => {
    const v = founder();
    const am = agencyMonth(v, '2026-11');
    const social = c.monthForBoard(v, am, 'b_social');
    expect(social.book).toMatchObject({ planned: 107, done: 85, doneLate: 3, dropped: 3, open: 16 });
    expect(social.pace.label).toBe('19 short');
    expect(c.boardsMonth(v, social, 'b_social').map((b) => b.board.id)).toEqual(['b_social']);
    expect(c.planRows(v, social, 'b_social').length).toBe(107);
    // Each board's narrowed month is that board's row, and what was carried in splits across the boards.
    const whole = c.boardsMonth(v, am);
    const dec = agencyMonth(v, '2026-12');
    let carried = 0;
    for (const b of v.activeBoards) {
      expect(c.monthForBoard(v, am, b.id).book.planned, b.name).toBe(whole.find((x) => x.board.id === b.id)?.book.planned ?? 0);
      carried += c.monthForBoard(v, dec, b.id).carry.total;
    }
    expect(carried).toBe(dec.carry.total);
  });

  it('counts what was carried into a month and what became of it', () => {
    const v = founder();
    // Clients' work, as each client's month has it.
    expect(agencyMonth(v, '2026-12').carry).toEqual({ total: 48, cleared: 15, dropped: 4, stillOpen: 29 });
    // With the one internal task from November that is still open, as the task list shows it.
    const dec = c.carriedIn(v, '2026-12');
    expect(dec.summary).toEqual({ total: 49, cleared: 15, dropped: 4, stillOpen: 30 });
    expect(dec.byMonth).toEqual([
      { fromMonth: '2026-10', total: 1, cleared: 0, dropped: 0, stillOpen: 1 },
      { fromMonth: '2026-11', total: 48, cleared: 15, dropped: 4, stillOpen: 29 },
    ]);
    expect(dec.hidden).toBe(0);
    // By hand: an earlier month's task that was not finished or dropped before 1 December.
    const first = '2026-12-01';
    const carried = rawTasks().filter((t) => t.workMonth < '2026-12' && !(t.completedAt && day(t.completedAt)! < first) && !(t.cancelledAt && day(t.cancelledAt)! < first));
    expect(carried.length).toBe(49);
    expect(carried.filter((t) => !t.clientId).length).toBe(1);
    expect(carried.filter((t) => t.cancelledAt).length).toBe(4);
    expect(carried.filter((t) => !t.cancelledAt && t.completedAt).length).toBe(15);
    expect(carried.filter(isOpen).length).toBe(30);
    // November took in eleven from October and cleared ten of them.
    expect(c.carriedIn(v, '2026-11').summary).toEqual({ total: 11, cleared: 10, dropped: 0, stillOpen: 1 });
    expect(c.carriedIn(v, '2026-10').summary.total).toBe(0);
    // The boards' shares add up.
    expect(sum(v.activeBoards.map((b) => c.carriedIn(v, '2026-12', b.id).summary.total))).toBe(49);
  });

  it('says where a finished month’s undelivered work went', () => {
    const v = founder();
    const nov = c.monthEndResult(v, agencyMonth(v, '2026-11'));
    expect(nov.finishedLater).toEqual([{ month: '2026-12', count: 15 }]);
    expect([nov.stillOpen, nov.dropped, nov.neverCreated]).toEqual([28, 6, 0]);
    const oct = c.monthEndResult(v, agencyMonth(v, '2026-10'));
    expect(oct.finishedLater).toEqual([{ month: '2026-11', count: 10 }]);
    expect([oct.stillOpen, oct.dropped, oct.neverCreated]).toEqual([1, 7, 0]);
    const jan = c.monthEndResult(v, agencyMonth(v, '2027-01'));
    expect([jan.finishedLater.length, jan.stillOpen, jan.neverCreated]).toEqual([0, 0, 225]);
    // Planned = delivered in the month + finished later + still open + dropped + never made.
    for (const end of [oct, nov, jan]) {
      expect(end.book.done + sum(end.finishedLater.map((f) => f.count)) + end.stillOpen + end.dropped + end.neverCreated).toBe(end.book.planned);
    }
    // November's unfinished work is what December was handed: 28 open, 15 finished in December, 4 of the 6 dropped after the month ended.
    expect(c.carriedIn(v, '2026-12').byMonth[1].total).toBe(28 + 15 + 4 + 1);
  });

  it('draws the running total of deliveries against an even pace', () => {
    const v = founder();
    const nov = c.deliveryCurve(v, agencyMonth(v, '2026-11'));
    expect(nov.done.length).toBe(30);
    expect(nov.done[29]).toBe(189);
    nov.done.forEach((n, i) => i > 0 && expect(n).toBeGreaterThanOrEqual(nov.done[i - 1]));
    expect([nov.planned, Math.round(nov.even[29]), nov.todayIndex]).toEqual([232, 232, null]);
    const dec = c.deliveryCurve(v, agencyMonth(v, '2026-12'));
    expect([dec.done, dec.even.length, dec.planned, dec.todayIndex]).toEqual([[8, 11], 31, 226, 1]);
    // By hand: eight of December's deliverables were done by the end of the 1st, eleven by today.
    const doneBy = (d: string) => rawTasks().filter((t) => t.workMonth === '2026-12' && t.origin === 'plan' && !t.cancelledAt && t.completedAt && day(t.completedAt)! <= d).length;
    expect([doneBy('2026-12-01'), doneBy(TODAY)]).toEqual([8, 11]);
    const jan = c.deliveryCurve(v, agencyMonth(v, '2027-01'));
    expect([jan.done, jan.todayIndex, jan.planned]).toEqual([[], null, 225]);
    // One board's curve ends at that board's deliveries.
    const social = c.monthForBoard(v, agencyMonth(v, '2026-11'), 'b_social');
    expect(c.deliveryCurve(v, social, 'b_social').done[29]).toBe(85);
  });

  it('ranks clients worst first, with what is late, carried and waiting on them', () => {
    const v = founder();
    const dec = c.clientRows(v, agencyMonth(v, '2026-12'));
    expect(dec.length).toBe(13);
    expect(dec.slice(0, 3).map((r) => [r.cm.client.id, r.late, r.carriedOpen, r.waiting, r.longestWait])).toEqual([
      ['c_02', 0, 10, 3, 11],
      ['c_05', 0, 3, 0, 0],
      ['c_04', 0, 2, 0, 0],
    ]);
    expect(sum(dec.map((r) => r.cm.book.planned))).toBe(226);
    expect(sum(dec.map((r) => r.carriedOpen))).toBe(29);
    expect(sum(dec.map((r) => r.waiting))).toBe(11);
    // By hand for Kadavu Resorts: open, with the client, promised for December or before.
    const kind = stageKind();
    const waiting = rawTasks().filter((t) => t.clientId === 'c_02' && isOpen(t) && kind(t) === 'client');
    expect(waiting.length).toBe(3);
    expect(Math.max(...waiting.map((t) => Math.round((Date.parse(TODAY) - Date.parse(day(t.stageSince)!)) / 86_400_000)))).toBe(11);

    const nov = c.clientRows(v, agencyMonth(v, '2026-11'));
    expect(nov.slice(0, 2).map((r) => [r.cm.client.id, r.cm.pace.status, r.late])).toEqual([
      ['c_07', 'short', 7],
      ['c_02', 'short', 6],
    ]);
    expect(sum(nov.map((r) => r.late))).toBe(16);
  });

  it('counts what is late, waiting and due right now', () => {
    const v = founder();
    const kind = stageKind();
    const open = rawTasks().filter(isOpen);
    const late = open.filter((t) => t.dueOn < TODAY && kind(t) !== 'scheduled');
    const now = c.workNow(v);
    expect(now).toEqual({ dueToday: 2, late: 17, waiting: 11, longestWait: 11, unassigned: 6, hidden: { late: 0, waiting: 0 } });
    expect(late.length).toBe(17);
    expect(open.filter((t) => t.dueOn === TODAY).length).toBe(2);
    expect(open.filter((t) => kind(t) === 'client').length).toBe(11);

    const lateNow = c.lateNow(v);
    expect(lateNow.byBoard.map((g) => [v.board(g.key)?.name, g.count, g.oldest])).toEqual([
      ['Social media', 9, 21],
      ['Video', 4, 32],
      ['Posters', 2, 18],
      ['Design', 1, 22],
      ['Web & SEO', 1, 9],
    ]);
    expect(late.filter((t) => t.boardId === 'b_social').length).toBe(9);
    expect(c.lateNow(v, 'b_video').count).toBe(4);

    const infos = c.lateTasks(v);
    expect(infos.length).toBe(17);
    expect(c.lateByPerson(v, infos).map((g) => [g.key, g.count])).toEqual([
      ['u_hiba', 10],
      ['u_nihal', 2],
      ['', 2],
      ['u_vishnu', 1],
      ['u_arjun', 1],
      ['u_tara', 1],
    ]);

    const rows = c.waitingOnClients(v);
    expect(rows.length).toBe(11);
    expect([rows[0].task.clientId, rows[0].days]).toEqual(['c_02', 11]);
    rows.forEach((r, i) => i > 0 && expect(r.days).toBeLessThanOrEqual(rows[i - 1].days));
    expect(c.waitingNow(v)).toEqual({ count: 11, longest: 11, hidden: 0 });
    expect(c.unassignedTasks(v).map((i) => i.task.id)).toEqual(['tk_000356', 'tk_000369', 'tk_000691', 'tk_000692', 'tk_000693', 'tk_000700']);
  });

  it('says where the month’s open work is sitting', () => {
    const v = founder();
    const dec = agencyMonth(v, '2026-12');
    const sitting = c.sittingByKind(v, c.ownRows(v, dec));
    expect(sitting.map((s) => [s.label, s.count])).toEqual([
      ['Not started', 156],
      ['Being made', 41],
      ['In review', 7],
      ['With the client', 8],
      ['Scheduled', 11],
    ]);
    // 215 of the plan and the 8 extras are open.
    expect(sum(sitting.map((s) => s.count))).toBe(dec.book.open + dec.extrasBook.open);
    const kind = stageKind();
    expect(rawTasks().filter((t) => t.workMonth === '2026-12' && t.clientId && isOpen(t) && kind(t) === 'review').length).toBe(7);
  });

  it('rates the finished months that have work on record, and leaves out the ones that do not', () => {
    const v = founder();
    // September is before the workspace kept its work here: no plan, no task, nothing to rate.
    expect(agencyMonth(v, '2026-09').book.planned).toBe(0);
    expect(rawTasks().filter((t) => t.workMonth === '2026-09').length).toBe(0);
    // And a month that had a plan but not one task made from it is not shown as 0% either.
    const first = v.planVersions.find((p) => p.effectiveMonth === '2026-10')!;
    const planned: View = { ...v, planVersions: v.planVersions.map((p) => (p.id === first.id ? { ...p, effectiveMonth: '2026-09' } : p)) };
    expect(agencyMonth(planned, '2026-09').book.planned).toBeGreaterThan(0);
    expect(agencyMonth(planned, '2026-09').book.planned).toBe(agencyMonth(planned, '2026-09').book.notCreated);
    expect(c.onTimeHistory(planned, '2026-12').map((h) => h.month)).toEqual(['2026-10', '2026-11']);
    const history = c.onTimeHistory(v, '2026-12');
    expect(history.map((h) => [h.month, h.owed, h.done, h.doneLate])).toEqual([
      ['2026-10', 215, 204, 10],
      ['2026-11', 232, 189, 15],
    ]);
    expect(history[0].rate).toBeCloseTo(204 / 215);
    expect(history[1].rate).toBeCloseTo(189 / 232);
    // Looking at a finished month ends the history there.
    expect(c.onTimeHistory(v, '2026-10').map((h) => h.month)).toEqual(['2026-10']);
    expect(c.onTimeHistory(v, '2027-01').map((h) => h.month)).toEqual(['2026-10', '2026-11']);
  });
});

describe('the same count whoever is looking', () => {
  // Anjali is a designer: she sees every client with work on her boards, and only the tasks on those boards.
  it('gives a designer the founder’s delivered, planned and carried for each client she can see', () => {
    const f = founder();
    const whole = new Map(['2026-11', '2026-12'].map((m) => [m, agencyMonth(f, m)]));
    const boards = new Map(['2026-11', '2026-12'].map((m) => [m, c.boardsMonth(f, whole.get(m)!).map((b) => [b.board.id, b.book, b.late])]));
    const ends = new Map(['2026-11', '2026-12'].map((m) => [m, c.monthEndResult(f, whole.get(m)!)]));
    const rows = c.clientRows(f, whole.get('2026-12')!).map((r) => [r.cm.client.id, r.late, r.carriedOpen, r.waiting, r.longestWait]);
    const kadavu = clientMonth(f, 'c_02', '2026-12')!;
    const now = c.workNow(f);

    const a = as('u_anjali');
    expect(a.scope('tasks.view')).not.toBe('all');
    expect(a.tasks.length).toBeLessThan(f.tasks.length);
    for (const month of ['2026-11', '2026-12']) {
      const mine = agencyMonth(a, month);
      const theirs = whole.get(month)!;
      expect(mine.book, month).toEqual(theirs.book);
      expect(mine.pace, month).toEqual(theirs.pace);
      expect(mine.carry, month).toEqual(theirs.carry);
      expect(mine.extrasBook, month).toEqual(theirs.extrasBook);
      for (const cm of mine.clients) {
        const same = theirs.clients.find((x) => x.client.id === cm.client.id)!;
        expect([cm.book, cm.pace.done, cm.pace.planned, cm.carry], `${cm.client.name} ${month}`).toEqual([same.book, same.pace.done, same.pace.planned, same.carry]);
      }
      // And everything the dashboards add on top of it.
      expect(c.boardsMonth(a, mine).map((b) => [b.board.id, b.book, b.late]), month).toEqual(boards.get(month));
      expect(c.monthEndResult(a, mine), month).toEqual(ends.get(month));
      expect(c.planRows(a, mine).length, month).toBe(theirs.book.planned);
    }
    const dec = agencyMonth(a, '2026-12');
    expect(c.clientRows(a, dec).map((r) => [r.cm.client.id, r.late, r.carriedOpen, r.waiting, r.longestWait])).toEqual(rows);
    expect([dec.pace.done, dec.pace.planned, dec.carry.stillOpen]).toEqual([11, 226, 29]);
    // One client, spelled out: Kadavu Resorts reads 0 of 24 with ten carried over still open, for both of them.
    const hers = clientMonth(a, 'c_02', '2026-12')!;
    expect([hers.pace.done, hers.pace.planned, hers.carry.total, hers.carry.stillOpen]).toEqual([kadavu.pace.done, kadavu.pace.planned, kadavu.carry.total, kadavu.carry.stillOpen]);
    expect([hers.pace.done, hers.pace.planned, hers.carry.stillOpen]).toEqual([0, 24, 10]);
    // The lists are another matter: she is handed fewer rows than were counted, and the month says how many.
    expect(hers.tasks.length).toBeLessThan(kadavu.tasks.length);
    expect(hers.hidden).toBe(kadavu.tasks.length + kadavu.carriedIn.length - hers.tasks.length - hers.carriedIn.length);
    expect(hers.hidden).toBeGreaterThan(0);

    // Late and waiting are counted for every client she can see; the rows she may open are fewer, and the difference is said.
    const live = c.workNow(a);
    const internalLate = f.tasks.filter((t) => !t.clientId && c.lateTasks(f, [t]).length).length;
    expect(live.late).toBe(now.late - internalLate + a.tasks.filter((t) => !t.clientId && c.lateTasks(a, [t]).length).length);
    expect(live.waiting).toBe(now.waiting);
    expect(live.longestWait).toBe(now.longestWait);
    expect(c.lateTasks(a).length).toBeLessThan(live.late);
    expect(live.hidden.late).toBe(live.late - c.lateTasks(a).length);
    expect(live.hidden.waiting).toBe(live.waiting - c.waitingOnClients(a).length);
    expect(c.lateNow(a).byBoard.find((g) => g.key === 'b_social')?.count).toBe(9);
  });

  it('counts a board the same for a team lead who is not on it', () => {
    const f = founder();
    const social = c.monthForBoard(f, agencyMonth(f, '2026-11'), 'b_social');
    const carried = c.carriedIn(f, '2026-12', 'b_social').summary;
    // Meera leads Design and Posters. Social media is not hers, and its numbers are still the board's own.
    const m = as('u_meera');
    expect([...m.access.myBoards].sort()).toEqual(['b_design', 'b_posters']);
    const hers = c.monthForBoard(m, agencyMonth(m, '2026-11'), 'b_social');
    expect(hers.book).toEqual(social.book);
    expect(hers.carry).toEqual(social.carry);
    expect(hers.clients.length).toBe(social.clients.length);
    // The rows behind it are not hers to open, and the month says so.
    expect(sum(hers.clients.map((x) => x.tasks.length))).toBeLessThan(sum(social.clients.map((x) => x.tasks.length)));
    expect(sum(hers.clients.map((x) => x.hidden))).toBeGreaterThan(0);
    const mine = c.carriedIn(m, '2026-12', 'b_social');
    expect(mine.summary).toEqual(carried);
    expect(mine.hidden).toBe(mine.summary.total - carriedInto(m.tasks.filter((t) => t.boardId === 'b_social'), '2026-12', m.tz, m.today).length);
    expect(mine.hidden).toBeGreaterThan(0);
  });

  it('sorts a client into the same band for a designer as for the founder, money aside', () => {
    const f = founder();
    const plain = { money: false, invoices: false };
    const theirs = new Map(c.clientHealth(f, '2026-12', plain).map((r) => [r.client.id, [r.band, r.reasons, r.waitingDays, r.carriedOpen, r.openWork]]));
    const a = as('u_anjali');
    const mine = c.clientHealth(a, '2026-12', plain);
    expect(mine.length).toBe(13);
    for (const r of mine) expect([r.band, r.reasons, r.waitingDays, r.carriedOpen, r.openWork], r.client.name).toEqual(theirs.get(r.client.id));
    expect(mine.find((r) => r.client.id === 'c_02')?.band).toBe('call');
  });

  it('counts only the clients an account lead manages', () => {
    const f = founder();
    const n = as('u_nihal');
    const mine = agencyMonth(n, '2026-12');
    expect(mine.clients.map((x) => x.client.id).sort()).toEqual(['c_01', 'c_02', 'c_03', 'c_04', 'c_11']);
    const theirs = agencyMonth(f, '2026-12').clients.filter((x) => x.client.accountManagerId === 'u_nihal');
    expect(mine.book.planned).toBe(sum(theirs.map((x) => x.book.planned)));
    expect([mine.book.planned, mine.pace.done, mine.carry.total, mine.carry.stillOpen]).toEqual([102, 6, 19, 12]);
  });
});

describe('team', () => {
  it('lists the people who do board work, as far as the role may see their load', () => {
    const v = founder();
    const team = c.teamMembers(v);
    expect(team.length).toBe(22);
    // Sales, HR and accounts are on no board and on no task.
    for (const id of ['u_rahul', 'u_minha', 'u_akhil', 'u_divya', 'u_ramesh']) expect(team.some((m) => m.userId === id), id).toBe(false);
    expect(c.teamMembers(as('u_meera')).map((m) => m.userId)).toEqual(['u_amal', 'u_anjali', 'u_liya', 'u_meera', 'u_sneha']);
    expect(c.teamMembers(as('u_minha'))).toEqual([]);
  });

  it('adds each person’s week up against their hours', () => {
    const v = founder();
    const weekStart = startOfWeek(v.today);
    expect(weekStart).toBe('2026-11-30');
    const week = c.weekLoad(v, c.teamMembers(v), weekStart);
    expect(week.length).toBe(22);
    for (const r of week) {
      expect(r.days.length).toBe(7);
      expect(sum(r.days.map((d) => d.load)), r.member.userId).toBe(r.load);
      expect(sum(r.days.map((d) => d.capacity)), r.member.userId).toBe(r.capacity);
    }
    expect(week.slice(0, 2).map((r) => [r.member.userId, r.load, r.capacity, r.tone])).toEqual([
      ['u_shaan', 1800, 1080, 'over'],
      ['u_dev', 2235, 2340, 'tight'],
    ]);
    expect((['over', 'tight', 'fine', 'free'] as const).map((t) => week.filter((r) => r.tone === t).length)).toEqual([1, 1, 19, 1]);
    // Shaan is on leave until Wednesday, so his three days of leave have no hours and Tuesday's work is over.
    const shaan = week[0].days.map((d) => [d.date.slice(8), d.load, d.capacity, d.reason]);
    expect(shaan.slice(0, 4)).toEqual([
      ['30', 0, 0, 'leave'],
      ['01', 990, 0, 'leave'],
      ['02', 630, 0, 'leave'],
      ['03', 0, 420, 'work'],
    ]);
    // Who has more today than their hours, furthest over first.
    expect(c.overOn(week, v.today).map((o) => [o.row.member.userId, o.cell.load, o.cell.capacity])).toEqual([
      ['u_shaan', 630, 0],
      ['u_dev', 975, 420],
      ['u_amal', 720, 300],
      ['u_hiba', 515, 420],
    ]);
  });

  it('names the maker of a deliverable: the owner of its main stage', () => {
    const v = founder();
    const reel = v.tasks.find((t) => t.id === 'tk_000091')!;
    // Script by Hiba, shoot by Shaan, edited by Dev: the edit is the main stage.
    expect(reel.steps.map((s) => s.userId)).toEqual(['u_hiba', 'u_shaan', 'u_dev', 'u_vishnu', 'u_nihal']);
    expect(c.makerOf(v, reel)).toBe('u_dev');
    const nobodyOnMain = { ...reel, steps: reel.steps.map((s) => (s.userId === 'u_dev' ? { ...s, userId: null } : s)) };
    expect(c.makerOf(v, nobodyOnMain)).toBe('u_hiba');
    expect(c.makerOf(v, { ...reel, steps: [] })).toBeNull();
  });

  it('counts what a month finished: its own done work and the carried-in work it cleared', () => {
    const v = founder();
    expect(c.finishedIn(v, '2026-10').length).toBe(214);
    expect(c.finishedIn(v, '2026-11').length).toBe(215);
    expect(c.finishedIn(v, '2026-12').length).toBe(26);
    expect(c.finishedIn(v, '2027-01').length).toBe(0);
    // By hand for November: 205 of its own tasks are done, and 10 of October's were finished during it.
    const done = (t: Task) => !!t.completedAt && !t.cancelledAt;
    expect(rawTasks().filter((t) => t.workMonth === '2026-11' && done(t)).length).toBe(205);
    expect(rawTasks().filter((t) => t.workMonth < '2026-11' && done(t) && mon(t.completedAt) === '2026-11').length).toBe(10);
  });

  it('credits finished work to its maker, with how much of it was by the due date', () => {
    const v = founder();
    const ids = new Set(c.teamMembers(v).map((m) => m.userId));
    const nov = c.outputByPerson(v, '2026-11', ids);
    expect(nov.slice(0, 3)).toEqual([
      { userId: 'u_fida', done: 63, onTime: 49, share: 49 / 63 },
      { userId: 'u_faris', done: 30, onTime: 20, share: 20 / 30 },
      { userId: 'u_anjali', done: 27, onTime: 21, share: 21 / 27 },
    ]);
    // Two of the 215 were made by someone who has since left.
    expect(sum(nov.map((r) => r.done))).toBe(213);
    for (const r of nov) expect(r.onTime).toBeLessThanOrEqual(r.done);
    const dec = c.outputByPerson(v, '2026-12', ids);
    expect(sum(dec.map((r) => r.done))).toBe(26);
    expect(dec.slice(0, 2).map((r) => [r.userId, r.done, r.onTime])).toEqual([
      ['u_anjali', 5, 4],
      ['u_sneha', 5, 4],
    ]);
    // Only the people asked for.
    expect(c.outputByPerson(v, '2026-11', new Set(['u_fida'])).map((r) => r.userId)).toEqual(['u_fida']);
  });

  it('sets logged time against the estimates on the steps a person owns', () => {
    const v = founder();
    const ids = new Set(c.teamMembers(v).map((m) => m.userId));
    const rows = c.hoursAgainstEstimates(v, '2026-11', ids);
    expect(rows.length).toBe(20);
    expect(rows[0]).toEqual({ userId: 'u_shaan', estimateMin: 3600, loggedMin: 3665 });
    rows.forEach((r, i) => i > 0 && expect(r.loggedMin).toBeLessThanOrEqual(rows[i - 1].loggedMin));
    // By hand for Shaan: his steps on November's tasks, and his time logs on them.
    const nov = rawTasks().filter((t) => t.workMonth === '2026-11' && !t.cancelledAt);
    const novIds = new Set(nov.map((t) => t.id));
    expect(sum(nov.flatMap((t) => t.steps.filter((s) => s.userId === 'u_shaan').map((s) => s.estimateMin)))).toBe(3600);
    expect(sum(tables().timeLogs.filter((l) => l.tenantId === R && l.userId === 'u_shaan' && novIds.has(l.taskId)).map((l) => l.minutes))).toBe(3665);
  });

  it('measures how long work sat in review, and what is in review now', () => {
    const v = founder();
    const nov = c.reviewTurnaround(v, '2026-11');
    expect(nov.reviews).toBe(203);
    expect(nov.medianHours).toBeCloseTo(25.53, 1);
    expect(sum(nov.byReviewer.map((r) => r.reviews))).toBeLessThanOrEqual(203);
    const dec = c.reviewTurnaround(v, '2026-12');
    expect(dec.reviews).toBe(46);
    // In review today is the same whichever month is asked about.
    expect(nov.waiting.length).toBe(8);
    expect(dec.waiting.map((w) => w.task.id)).toEqual(nov.waiting.map((w) => w.task.id));
    expect([dec.waiting[0].task.id, dec.waiting[0].days, dec.waiting[0].reviewerId]).toEqual(['tk_000547', 1, 'u_vishnu']);
    const kind = stageKind();
    expect(rawTasks().filter((t) => isOpen(t) && kind(t) === 'review').length).toBe(8);
  });

  it('says who is away in the next two weeks', () => {
    const v = founder();
    const away = c.awayBetween(v, c.teamMembers(v), v.today, addDays(v.today, 13));
    expect(away).toEqual([
      { userId: 'u_shaan', days: [{ date: '2026-12-02', share: 1 }] },
      { userId: 'u_kiran', days: [{ date: '2026-12-05', share: 0.5 }] },
      { userId: 'u_fida', days: [{ date: '2026-12-07', share: 1 }] },
      { userId: 'u_sneha', days: [{ date: '2026-12-10', share: 1 }, { date: '2026-12-11', share: 1 }, { date: '2026-12-12', share: 1 }] },
    ]);
    expect(c.awayBetween(v, c.teamMembers(v), v.today, v.today).map((a) => a.userId)).toEqual(['u_shaan']);
  });
});

describe('attendance', () => {
  const rec = (over: Partial<DayRecord>): DayRecord => ({ status: 'present', inAt: null, late: false, leave: null, ...over }) as DayRecord;

  it('gives a day one word', () => {
    expect(c.markOf(rec({ status: 'present', inAt: NOW }))).toBe('present');
    expect(c.markOf(rec({ status: 'present', inAt: NOW, late: true }))).toBe('late');
    expect(c.markOf(rec({ status: 'leave' }))).toBe('leave');
    expect(c.markOf(rec({ status: 'half_leave' }))).toBe('leave');
    // Half a day of leave and at work for the other half: they came in, so the day reads as worked.
    expect(c.markOf(rec({ status: 'half_leave', inAt: NOW }))).toBe('present');
    expect(c.markOf(rec({ status: 'absent' }))).toBe('absent');
    expect(c.markOf(rec({ status: 'pending' }))).toBe('pending');
    expect(c.markOf(rec({ status: 'holiday' }))).toBe('holiday');
    expect(c.markOf(rec({ status: 'off' }))).toBe('off');
    expect(c.markOf(rec({ status: 'upcoming' }))).toBe('none');
    expect(c.markOf(rec({ status: 'na' }))).toBe('none');
  });

  it('lists the people a role may see', () => {
    // Everyone with a seat: the 27 working now and Sharon, who left in November. Not Basil, who is only invited.
    const everyone = c.attendancePeople(founder()).map((m) => m.userId);
    expect(everyone.length).toBe(28);
    expect(everyone).toContain('u_sharon');
    expect(everyone).not.toContain('u_basil');
    expect(c.attendancePeople(as('u_divya')).length).toBe(28);
    expect(c.attendancePeople(as('u_minha')).map((m) => m.userId)).toEqual(['u_minha']);
  });

  it('sorts today’s people into in, late, on leave and not in yet', () => {
    const v = founder();
    const today = c.attendanceToday(v, c.attendancePeople(v), NOW);
    const ids = (rows: Array<{ userId: string }>) => rows.map((r) => r.userId).sort();
    expect(today.in.length).toBe(23);
    expect(ids(today.late)).toEqual(['u_akhil', 'u_irene', 'u_tara']);
    expect(ids(today.home)).toEqual([]);
    expect(ids(today.leave)).toEqual(['u_shaan']);
    expect(ids(today.notIn)).toEqual(['u_adil', 'u_gokul', 'u_nihal']);
    expect(today.off).toEqual([]);
    // Everyone working here today is in exactly one of in, on leave and not in yet.
    expect(today.in.length + today.leave.length + today.notIn.length).toBe(27);
    expect(tables().attendance.filter((a) => a.tenantId === R && a.date === TODAY).length).toBe(23);
  });

  it('counts each day of November once per person, matching the check-ins on record', () => {
    const v = founder();
    const grid = c.attendanceGrid(v, c.attendancePeople(v), '2026-11', NOW);
    // Neha joined on 1 December, so November is not hers. Sharon worked most of it.
    expect(grid.some((r) => r.member.userId === 'u_neha')).toBe(false);
    expect(grid.some((r) => r.member.userId === 'u_sharon')).toBe(true);
    expect(grid.length).toBe(27);
    for (const r of grid) expect(r.days.length).toBe(30);

    const totals = c.dayTotals(grid, '2026-11', v.today);
    expect(totals.length).toBe(30);
    // Sundays and the holiday on the 13th are closed. (One person worked on Sunday the 1st.)
    expect(totals.filter((t) => t.closed).map((t) => Number(t.date.slice(8)))).toEqual([8, 13, 15, 22, 29]);
    const records = tables().attendance.filter((a) => a.tenantId === R);
    for (const t of totals) {
      expect(t.present + t.late, t.date).toBe(records.filter((a) => a.date === t.date).length);
      expect(t.present + t.late + t.leave + t.absent, t.date).toBeLessThanOrEqual(27);
      expect(t.future).toBe(false);
    }
    expect([totals[27].present, totals[27].late, totals[27].leave, totals[27].absent]).toEqual([26, 0, 0, 0]);
    // The late days on the chart are the late marks in the people's summaries.
    expect(sum(totals.map((t) => t.late))).toBe(sum(grid.map((r) => r.summary.late)));

    const aisha = grid.find((r) => r.member.userId === 'u_aisha')!.summary;
    expect(aisha).toMatchObject({ workingDays: 24, present: 21, late: 3, absent: 2, latePenalty: 0.5, lop: 3.5 });
  });

  it('shows December only as far as today, and drops someone who has left', () => {
    const v = founder();
    const grid = c.attendanceGrid(v, c.attendancePeople(v), '2026-12', NOW);
    expect(grid.length).toBe(27);
    expect(grid.some((r) => r.member.userId === 'u_sharon')).toBe(false);
    expect(grid.some((r) => r.member.userId === 'u_neha')).toBe(true);
    const totals = c.dayTotals(grid, '2026-12', v.today);
    expect(totals.slice(0, 3).map((t) => [t.present, t.late, t.leave, t.absent, t.future])).toEqual([
      [23, 3, 1, 0, false],
      [20, 3, 1, 0, false],
      [0, 0, 0, 0, true],
    ]);
    expect(c.averageCheckIn(grid, v.today)).toBe(571);
    expect(c.leaveTakenByType(grid, v.today)).toEqual([{ typeId: 'lt_earned', name: 'Earned leave', days: 2, people: 1 }]);
    // A month that has not started has people in it and nothing counted.
    const jan = c.attendanceGrid(v, c.attendancePeople(v), '2027-01', NOW);
    expect(jan.length).toBe(27);
    expect(c.dayTotals(jan, '2027-01', v.today).every((t) => t.future && t.present + t.late + t.leave + t.absent === 0)).toBe(true);
    expect(c.averageCheckIn(jan, v.today)).toBeNull();
  });

  it('adds up leave by type and says which requests are waiting, and for whom', () => {
    const v = founder();
    const grid = c.attendanceGrid(v, c.attendancePeople(v), '2026-11', NOW);
    const leave = c.leaveTakenByType(grid, v.today);
    expect(leave.find((l) => l.typeId === 'lt_sick')).toEqual({ typeId: 'lt_sick', name: 'Sick leave', days: 2, people: 1 });
    expect(leave.find((l) => l.typeId === 'lt_lop')).toEqual({ typeId: 'lt_lop', name: 'Loss of pay', days: 2, people: 1 });
    leave.forEach((l, i) => i > 0 && expect(l.days).toBeLessThanOrEqual(leave[i - 1].days));
    expect(sum(leave.map((l) => l.days))).toBe(sum(grid.flatMap((r) => r.days.map((d) => d.leaveDays))));

    const waiting = c.leaveWaiting(v);
    expect(waiting.requests.map((r) => r.userId).sort()).toEqual(['u_akhil', 'u_anjali', 'u_dev', 'u_hiba']);
    expect(waiting.mine.length).toBe(4);
    expect(tables().leaveRequests.filter((r) => r.tenantId === R && r.status === 'pending').length).toBe(4);
    // Accounts sees them and decides none; a designer sees her own and cannot decide it.
    const accounts = c.leaveWaiting(as('u_ramesh'));
    expect([accounts.requests.length, accounts.mine.length]).toEqual([4, 0]);
    const own = c.leaveWaiting(as('u_anjali'));
    expect([own.requests.map((r) => r.userId), own.mine.length]).toEqual([['u_anjali'], 0]);
  });
});

describe('client health', () => {
  it('sorts the clients into bands, with the reasons on each', () => {
    const v = founder();
    const rows = c.clientHealth(v, '2026-12', { money: true, invoices: true });
    expect(rows.map((r) => [r.client.id, r.band])).toEqual([
      ['c_07', 'call'],
      ['c_02', 'call'],
      ['c_09', 'call'],
      ['c_08', 'watch'],
      ['c_06', 'watch'],
      ['c_05', 'watch'],
      ['c_04', 'watch'],
      ['c_12', 'watch'],
      ['c_11', 'fine'],
      ['c_13', 'fine'],
      ['c_14', 'fine'],
      ['c_10', 'fine'],
      ['c_03', 'fine'],
      ['c_01', 'fine'],
    ]);
    const of = (id: string) => rows.find((r) => r.client.id === id)!;
    // Maple Kids: the retainer ended on 30 November with eight tasks still open.
    expect(of('c_07').reasons).toEqual(['Retainer lapsed 2 days ago', 'Waiting on them 5 days', '8 from earlier months still open', 'Invoice 16 days overdue']);
    expect([of('c_07').openWork, of('c_07').carriedOpen, of('c_07').waitingDays]).toEqual([8, 8, 5]);
    expect(rawTasks().filter((t) => t.clientId === 'c_07' && isOpen(t)).length).toBe(8);
    expect(of('c_02').reasons).toEqual(['Waiting on them 11 days', '10 from earlier months still open', 'Invoice 16 days overdue']);
    // Lumen Eye Care has ended, and still owes three invoices.
    expect(of('c_09').reasons).toEqual(['3 invoices overdue, the oldest by 108 days']);
    expect(of('c_09').overdue).toEqual({ amount: 106200, currency: 'INR', count: 3, days: 108 });
    expect(of('c_08').reasons).toEqual(['1 from earlier months still open', 'Invoice 7 days overdue', 'Renews in 29 days']);
    expect(of('c_06').reasons).toEqual(['1 from earlier months still open', 'Retainer paused']);
    expect(of('c_01').reasons).toEqual([]);
    expect([of('c_13').monthly, of('c_14').monthly]).toEqual([
      { amount: 1400, currency: 'GBP' },
      { amount: 9500, currency: 'AED' },
    ]);
  });

  it('keeps money out of the bands and the rows for a role that may not see it', () => {
    const v = founder();
    const rows = c.clientHealth(v, '2026-12', { money: false, invoices: false });
    expect(rows.every((r) => r.monthly == null && r.overdue == null)).toBe(true);
    expect(rows.flatMap((r) => r.reasons).some((reason) => /nvoice/.test(reason))).toBe(false);
    // Lumen Eye Care was only on the list for its invoices; without them an ended client with no work is not scored.
    expect(rows.length).toBe(13);
    expect(rows.some((r) => r.client.id === 'c_09')).toBe(false);
    // Urban Thread stays on watch for its other reasons.
    expect(rows.find((r) => r.client.id === 'c_08')?.reasons).toEqual(['1 from earlier months still open', 'Renews in 29 days']);
  });

  it('reads a finished month as it ended', () => {
    const v = founder();
    const rows = c.clientHealth(v, '2026-11', { money: true, invoices: true });
    const of = (id: string) => rows.find((r) => r.client.id === id)!;
    expect(of('c_02').reasons).toEqual(['Waiting on them 11 days', '1 from earlier months still open', 'Invoice 16 days overdue', '12 short in November']);
    expect(of('c_13')).toMatchObject({ band: 'watch', reasons: ['2 short in November'] });
    expect(rows.filter((r) => r.band === 'fine').map((r) => r.client.id).sort()).toEqual(['c_01', 'c_03', 'c_10', 'c_11', 'c_14']);
  });

  it('finds the retainers that end soon, lapsed ones first', () => {
    const v = founder();
    expect(c.renewalsWithin(v, 30).map((r) => [r.client.id, r.info.state, r.info.daysLeft])).toEqual([
      ['c_07', 'lapsed', -2],
      ['c_08', 'active', 29],
    ]);
    expect(c.renewalsWithin(v, 7).map((r) => r.client.id)).toEqual(['c_07']);
    expect(tables().retainers.find((r) => r.clientId === 'c_08')?.endOn).toBe('2026-12-31');
    expect(tables().retainers.find((r) => r.clientId === 'c_07')?.endOn).toBe('2026-11-30');
  });

  it('adds the clients up per account manager', () => {
    const v = founder();
    const rows = c.clientHealth(v, '2026-12', { money: true, invoices: true });
    expect(c.byManager(v, rows)).toEqual([
      { managerId: 'u_nihal', clients: 5, call: 1, watch: 1, fine: 3, owed: 102, done: 6 },
      { managerId: 'u_tara', clients: 5, call: 1, watch: 3, fine: 1, owed: 55, done: 0 },
      { managerId: 'u_kiran', clients: 4, call: 1, watch: 1, fine: 2, owed: 69, done: 5 },
    ]);
    expect(sum(c.byManager(v, rows).map((m) => m.owed))).toBe(agencyMonth(v, '2026-12').pace.planned);
    expect(tables().clients.filter((x) => x.tenantId === R && x.accountManagerId === 'u_nihal').length).toBe(5);
  });
});

describe('money', () => {
  it('adds up what was billed and collected, each currency on its own', () => {
    const v = founder();
    const nov = c.moneyInPeriod(v, NOV);
    expect(nov.billed).toEqual([
      { currency: 'INR', amount: 606198 },
      { currency: 'GBP', amount: 1400 },
      { currency: 'AED', amount: 9500 },
    ]);
    expect(nov.collected).toEqual([
      { currency: 'INR', amount: 536316.34 },
      { currency: 'GBP', amount: 1400 },
      { currency: 'AED', amount: 9500 },
    ]);
    expect(nov.mixed).toBe(true);
    expect(nov.base).toMatchObject({ billed: 973098, collected: 903216.34 });
    // By hand: the rupee receipts dated in November.
    const receipts = tables().receipts.filter((r) => r.tenantId === R && r.currency === 'INR' && within(r.receivedOn, NOV));
    expect(Math.round(sum(receipts.map((r) => r.amount)) * 100) / 100).toBe(536316.34);
    expect(receipts.length).toBe(8);

    const dec = c.moneyInPeriod(v, { from: '2026-12-01', to: '2026-12-02' });
    expect(dec.billed).toEqual([
      { currency: 'INR', amount: 289100 },
      { currency: 'GBP', amount: 1400 },
    ]);
    expect(dec.collected).toEqual([{ currency: 'INR', amount: 23600 }]);
  });

  it('ages what is owed, and the buckets add up to the total', () => {
    const v = founder();
    const owed = c.owedByAge(v);
    expect(owed.rows.map((r) => [r.key, r.count])).toEqual([
      ['not_due', 6],
      ['d1_30', 3],
      ['d31_60', 1],
      ['d61_90', 1],
      ['d90_plus', 1],
    ]);
    expect(owed.total).toEqual([
      { currency: 'INR', amount: 569940 },
      { currency: 'GBP', amount: 1400 },
    ]);
    expect(owed.overdue).toEqual([{ currency: 'INR', amount: 251340 }]);
    expect(owed.base).toMatchObject({ owed: 718340, overdue: 251340, count: 12, overdueCount: 6 });
    expect(sum(owed.rows.map((r) => r.count))).toBe(owed.base.count);
    expect(sum(owed.rows.map((r) => r.base))).toBe(owed.base.owed);
    expect(sum(owed.rows.slice(1).map((r) => r.base))).toBe(owed.base.overdue);
    // Lumen Eye Care's three unpaid invoices are one in each of the three oldest buckets.
    expect(owed.rows.slice(2).map((r) => r.amounts)).toEqual([[{ currency: 'INR', amount: 35400 }], [{ currency: 'INR', amount: 35400 }], [{ currency: 'INR', amount: 35400 }]]);
  });
});

describe('needs attention', () => {
  it('lists what the founder can act on, most pressing first', () => {
    const v = founder();
    const list = c.needsAttention(v, NOW);
    expect(list.map((a) => a.kind)).toEqual(['retainer', 'lead', 'lead', 'invoice', 'invoice', 'invoice', 'leave']);
    expect([list[0].title, list[0].to]).toEqual(['Maple Kids: retainer lapsed, 8 tasks still open', '/clients/c_07']);
    expect(list[1].title).toBe('Haritha Hameed has waited 41 min for a first answer');
    expect(list[3].title).toBe('RM/26-27/023 is 108 days overdue');
    expect(list[3].to).toBe('/clients/invoices?state=overdue&client=c_09');
    expect([list[6].title, list[6].to]).toEqual(['4 leave requests waiting for your decision', '/hr/leave?tab=approvals']);
    // Nobody is behind on 2 December, so no client is named for pace.
    expect(c.clientRows(v, agencyMonth(v, v.month)).some((r) => r.cm.pace.status === 'behind')).toBe(false);
  });

  it('shows each role only what it can do something about', () => {
    expect(c.needsAttention(as('u_minha'), NOW).map((a) => a.kind)).toEqual(['lead']);
    expect(c.needsAttention(as('u_divya'), NOW).map((a) => a.kind)).toEqual(['leave']);
    expect(c.needsAttention(as('u_ramesh'), NOW).map((a) => a.kind)).toEqual(['invoice', 'invoice', 'invoice']);
    expect(c.needsAttention(as('u_meera'), NOW)).toEqual([]);
    expect(c.needsAttention(as('u_anjali'), NOW)).toEqual([]);
  });
});
