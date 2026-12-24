// @vitest-environment jsdom
/**
 * The six dashboards on screen, for the people who may open them, on 2 December 2026.
 *
 * A figure on a page is checked three ways where it can be: against the number counted by
 * hand from the sample data, against the shared function that owns the rule, and against the
 * list the tile links to.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { saveRole } from '@/data/actions';
import { agencyMonth, attendanceMonth, invoiceInfo } from '@/data/select';
import { outstanding } from '@/domain/billing';
import { fmtWait, pipelineFlow } from '@/domain/leads';
import type { PermissionMap } from '@/domain/permissions';
import { fmtLong, fmtMonth } from '@/lib/dates';
import { fmtCompact, fmtMoney, fmtPct } from '@/lib/money';
import { counters as invoiceLists } from '@/features/billing/filter';
import { counters as clientLists } from '@/features/clients/filter';
import { counters as leadLists } from '@/features/leads/filter';
import { counters as taskLists } from '@/features/projects/filter';
import { closeApp, currentView, freshData, installDom, NOW, openApp, signInAs, tables, TODAY } from '@/test/app';
import { attendancePeople, lateNow, teamMembers } from './calc';

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

// ---- reading a page

/**
 * A page is a lazy chunk, and with every test file running at once on a busy machine it can
 * take longer than the library's one second to arrive. The first look at a page waits for it.
 */
const PATIENT = { timeout: 15_000 };
/** A row of tiles, by the name the page gives it. Waits for the page. */
const tiles = (name: string | RegExp) => screen.findByRole('region', { name }, PATIENT);
/** One tile in a row, by its label. */
function tile(row: HTMLElement, label: string): HTMLElement {
  return within(row).getByText(label).closest('.rounded-card') as HTMLElement;
}
/** The big figure on a tile, with its "/ 226" if it has one: "11/226". */
const figure = (el: HTMLElement) => (el.querySelector('.num')?.textContent ?? '').replace(/\s+/g, '');
/** The card that carries a title. */
const card = (title: string | RegExp) => screen.getByRole('heading', { name: title, level: 3 }).closest('.rounded-card') as HTMLElement;
/** A quiet figure in a strip, by its label, inside a card. */
function stripFigure(inside: HTMLElement, label: string): string {
  const figures = within(inside)
    .getAllByText(label)
    .map((el) => el.nextElementSibling)
    .filter((el) => el?.classList.contains('num'));
  expect(figures.length).toBe(1);
  return figures[0]?.textContent ?? '';
}
const tabs = () => within(screen.getByRole('tablist', { name: 'Dashboards' })).getAllByRole('tab').map((t) => t.textContent);
const main = () => screen.getByRole('main');

/**
 * What a table's unsized columns are each left with when its card is `width` px wide. The
 * tables are fixed-layout: a column with no width shares what the sized ones leave, and
 * gets nothing at all once they add up to more than the card.
 */
function leftFor(inside: HTMLElement, width: number): number {
  const heads = within(inside).getAllByRole('columnheader');
  const sized = heads.map((th) => parseFloat(th.style.width)).filter((w) => !Number.isNaN(w));
  expect(sized.length).toBeLessThan(heads.length);
  return (width - sized.reduce((a, b) => a + b, 0)) / (heads.length - sized.length);
}

/** How many rows the list behind a link shows this person. */
function listCount(href: string): number {
  const [path, query = ''] = href.split('?');
  const all = { ...taskLists, ...leadLists, ...invoiceLists, ...clientLists };
  return all[path](currentView(), new URLSearchParams(query), NOW, path);
}

/** The founder changes what a role may do. */
async function setRole(roleId: string, patch: Partial<PermissionMap>): Promise<void> {
  signInAs('u_aisha');
  const role = tables().roles.find((r) => r.id === roleId)!;
  await saveRole({ id: role.id, name: role.name, description: role.description, permissions: { ...role.permissions, ...patch } });
}

describe('the founder’s dashboards', () => {
  it('Overview: the period, right now and money, each equal to the shared answer', async () => {
    const { user, url } = await openApp('/dashboard', 'u_aisha');
    const period = await tiles('This period');
    const v = currentView();
    const am = agencyMonth(v, v.month);
    const flow = pipelineFlow(v.leads.filter((l) => !l.archivedAt), '2026-12-01', TODAY, TODAY, v.tz, (l) => l.value);

    expect(screen.getByRole('heading', { name: 'Overview', level: 1 })).toBeInTheDocument();
    expect(figure(tile(period, 'New leads'))).toBe('7');
    expect(flow.created).toBe(7);
    expect(tile(period, 'New leads')).toHaveTextContent('vs the same days last month');
    expect(figure(tile(period, 'Win rate'))).toBe(fmtPct(flow.winRate));
    expect(tile(period, 'Win rate')).toHaveTextContent('0 won, 1 lost');
    expect(figure(tile(period, 'Deliverables done, December'))).toBe('11/226');
    expect([am.pace.done, am.pace.planned]).toEqual([11, 226]);
    expect(tile(period, 'Deliverables done, December')).toHaveTextContent('On pace');
    expect(figure(tile(period, 'Active clients'))).toBe('11');
    expect(tile(period, 'Active clients')).toHaveTextContent('1 renewal due in 30 days');
    expect(tile(period, 'Active clients')).toHaveTextContent('1 lapsed');

    const now = screen.getByRole('region', { name: 'Right now' });
    expect(figure(tile(now, 'Late right now'))).toBe('17');
    expect(figure(tile(now, 'Waiting on clients'))).toBe('11');
    expect(tile(now, 'Waiting on clients')).toHaveTextContent('Longest wait: 11 days');
    expect(figure(tile(now, 'Carried over, still open'))).toBe('30');
    expect(tile(now, 'Carried over, still open')).toHaveTextContent('Of 49 carried in: 15 cleared, 4 dropped');
    expect(figure(tile(now, 'In today'))).toBe('23/27');
    expect(tile(now, 'In today')).toHaveTextContent('3 late, 1 on leave, 3 not in yet');
    // The lists behind the tiles hold the same rows.
    expect(listCount('/projects?state=late')).toBe(17);
    expect(listCount('/projects?state=waiting')).toBe(11);
    expect(listCount('/leads?preset=this_month')).toBe(7);
    expect(listCount('/clients?status=active')).toBe(11);

    const money = screen.getByRole('region', { name: 'Money' });
    const owed = outstanding(v.invoices, v.allocations, v.today);
    expect(figure(tile(money, 'Billed'))).toBe(fmtMoney(289100, 'INR'));
    expect(tile(money, 'Billed')).toHaveTextContent(`and ${fmtMoney(1400, 'GBP')}`);
    expect(figure(tile(money, 'Collected'))).toBe(fmtMoney(23600, 'INR'));
    expect(figure(tile(money, 'Owed to us'))).toBe(fmtMoney(569940, 'INR'));
    expect(tile(money, 'Owed to us')).toHaveTextContent(`${owed.count} invoices`);
    expect(tile(money, 'Owed to us')).toHaveTextContent(`${fmtCompact(owed.owed, 'INR')} converted`);
    expect(figure(tile(money, 'Overdue'))).toBe(fmtMoney(251340, 'INR'));
    expect(tile(money, 'Overdue')).toHaveTextContent('6 invoices past due');
    expect([owed.count, owed.overdueCount]).toEqual([12, 6]);
    expect(listCount('/clients/invoices?state=owed')).toBe(12);
    expect(listCount('/clients/invoices?state=overdue')).toBe(6);

    // What needs someone, and the panels beside it.
    const attention = card('Needs attention');
    expect(within(attention).getByText('Maple Kids: retainer lapsed, 8 tasks still open')).toBeInTheDocument();
    expect(within(attention).getByText('4 leave requests waiting for your decision')).toBeInTheDocument();
    expect(within(card('Deliverables by board')).getByRole('progressbar', { name: 'Posters: 9 of 75 done' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Today' })).getByText('Due today').nextElementSibling).toHaveTextContent('2');
    expect(within(card('Retainers to renew')).getByText('Lapsed 2 days ago')).toBeInTheDocument();
    expect(within(card('Owed, by how long past due')).getByRole('link', { name: `Over 90 days: ${fmtCompact(35400, 'INR')}` })).toHaveAttribute('href', '/clients/invoices?state=overdue&age=d90_plus');

    // A tile opens the list behind it.
    await user.click(tile(now, 'Carried over, still open'));
    expect(url()).toBe('/projects?month=2026-12&state=carried');
  });

  it('Sales: November adds up, by source, stage and salesperson', async () => {
    await openApp('/dashboard/sales?range=last_month', 'u_aisha');
    const period = await tiles('This period');
    const v = currentView();
    const flow = pipelineFlow(v.leads.filter((l) => !l.archivedAt), '2026-11-01', '2026-11-30', TODAY, v.tz, (l) => l.value);

    expect(screen.getByText(/Changes are vs October/)).toBeInTheDocument();
    expect(figure(tile(period, 'New leads'))).toBe('30');
    expect(flow.created).toBe(30);
    expect(figure(tile(period, 'Win rate'))).toBe(fmtPct(0.125));
    expect(tile(period, 'Win rate')).toHaveTextContent('2 won, 14 lost in the period');
    expect(figure(tile(period, 'First reply, median'))).toBe(fmtWait(Math.round(flow.firstReplyMedian!)).replace(/\s+/g, ''));
    expect(tile(period, 'First reply, median')).toHaveTextContent('The limit is 15 min · 20 past it');
    expect(figure(tile(period, 'Won value'))).toBe(fmtCompact(95000, 'INR'));
    expect(listCount('/leads?preset=last_month')).toBe(30);

    // Open at the start, plus new, less won and lost, is open at the end.
    const pipeline = card('What the period did to the pipeline');
    const line = (label: string) => within(pipeline).getByText(label).closest('a')!;
    expect(line('Open when it began')).toHaveTextContent(/15$/);
    expect(line('New in the period')).toHaveTextContent(/30$/);
    expect(line('Won')).toHaveTextContent(/2$/);
    expect(line('Lost')).toHaveTextContent(/14$/);
    expect(line('Open at the end')).toHaveTextContent(/29$/);

    expect(within(card('Where they came from')).getByRole('link', { name: 'Instagram: 6' })).toBeInTheDocument();
    expect(within(card('Why leads were lost')).getByRole('link', { name: 'No response: 5' })).toBeInTheDocument();
    expect(within(card('First reply against the limit')).getByText('10 of 30 within the limit')).toBeInTheDocument();
    const stages = within(card('Through the stages')).getAllByRole('listitem').map((li) => li.textContent);
    expect(stages.length).toBe(5);
    expect(stages[0]).toMatch(/New.*30/);
    expect(stages[4]).toMatch(/Won.*1/);

    // One row per salesperson; the rows add up to the tiles.
    const people = within(card('By salesperson')).getAllByRole('row').slice(1);
    expect(people.length).toBe(4);
    const rahul = people.find((r) => r.textContent?.includes(v.name('u_rahul')))!;
    expect(within(rahul).getAllByRole('cell').slice(1, 4).map((c) => c.textContent)).toEqual(['11', '0', '6']);
    expect(within(card('By salesperson')).getByRole('columnheader', { name: 'Won value' })).toBeInTheDocument();
    expect(within(card('Quotations')).getByText('Sent').nextElementSibling).toHaveTextContent('19');
  });

  it('Sales: a period with no leads says so instead of drawing nothing', async () => {
    await openApp('/dashboard/sales?from=2026-01-05&to=2026-01-20', 'u_aisha');
    const period = await tiles('This period');
    expect(figure(tile(period, 'New leads'))).toBe('0');
    expect(tile(period, 'Win rate')).toHaveTextContent('Nothing was decided in the period');
    expect(screen.getByText('No leads came in during this period')).toBeInTheDocument();
    expect(screen.getByText('No lead was lost in this period')).toBeInTheDocument();
    expect(screen.getByText('Nobody had a lead in this period')).toBeInTheDocument();
  });

  it('Team: who is over, what is nobody’s, and what the month finished', async () => {
    await openApp('/dashboard/team', 'u_aisha');
    const row = await tiles('Now and this month');
    const v = currentView();
    expect(figure(tile(row, 'Over capacity today'))).toBe('4/22');
    expect(teamMembers(v).length).toBe(22);
    expect(tile(row, 'Over capacity today')).toHaveTextContent('Shaan, Dev, Amal, Hiba');
    expect(figure(tile(row, 'Unassigned work'))).toBe('6');
    expect(listCount('/projects?state=unassigned')).toBe(6);
    expect(figure(tile(row, 'Finished in December'))).toBe('26');
    expect(figure(tile(row, 'Away today'))).toBe('1');
    expect(tile(row, 'Away today')).toHaveTextContent('Shaan');

    // The founder sees every task, so load is the whole of it and "fits" can be said.
    expect(screen.queryByText('Load here is from the work you can see')).not.toBeInTheDocument();
    const load = card('Load against capacity, this week');
    expect(stripFigure(load, 'Over this week')).toBe('1');
    expect(stripFigure(load, 'Tight this week')).toBe('1');
    expect(stripFigure(load, 'Fits this week')).toBe('19');
    expect(within(load).getByRole('img', { name: /^Load against capacity by person and day\. 22 rows by 7 columns/ })).toBeInTheDocument();
    expect(within(card('Over today')).getAllByRole('meter').length).toBe(4);
    expect(within(card('Finished in December, by maker')).getByRole('link', { name: `${v.name('u_anjali')}: 5` })).toHaveAttribute('href', '/projects?month=2026-12&owner=u_anjali&state=done');
    expect(stripFigure(card('Review turnaround'), 'In review now')).toBe('8');
    // Six rows, one for each, so there is no "and more" line under them.
    expect(within(card('Unassigned work')).getAllByRole('button').length).toBe(6);
    expect(within(card('Unassigned work')).queryByText(/more without a person/)).not.toBeInTheDocument();
  });

  it('Team: a finished month keeps this week’s load and shows that month’s output', async () => {
    await openApp('/dashboard/team?month=2026-11', 'u_aisha');
    const row = await tiles('Now and this month');
    expect(figure(tile(row, 'Finished in November'))).toBe('215');
    expect(listCount('/projects?month=2026-11&state=done')).toBe(215);
    expect(figure(tile(row, 'Over capacity today'))).toBe('4/22');
    expect(within(card('Finished in November, by maker')).getByRole('link', { name: /: 63$/ })).toBeInTheDocument();
    expect(stripFigure(card('Review turnaround'), 'Reviews finished')).toBe('203');
    expect(screen.getByText('Load and who is away are this week. Finished work, time and reviews are for the month chosen.')).toBeInTheDocument();
  });

  it('Attendance: today’s people, then the month from the same records as the HR pages', async () => {
    await openApp('/dashboard/attendance', 'u_aisha');
    const today = await tiles(`Today, ${fmtLong(TODAY)}`);
    expect(figure(tile(today, 'In today'))).toBe('23/27');
    expect(figure(tile(today, 'Late'))).toBe('3');
    expect(figure(tile(today, 'Working from home'))).toBe('0');
    expect(tile(today, 'Working from home')).toHaveTextContent('Everyone in is at the office');
    expect(figure(tile(today, 'On leave'))).toBe('1');
    expect(figure(tile(today, 'Not in yet'))).toBe('3');
    expect(tables().attendance.filter((a) => a.tenantId === 't_reform' && a.date === TODAY).length).toBe(23);
    expect(within(card('Leave waiting for approval')).getByText('4 requests waiting · 4 for you to decide')).toBeInTheDocument();
  });

  it('Attendance: November’s late marks and loss of pay are the sum of each person’s month', async () => {
    await openApp('/dashboard/attendance?month=2026-11', 'u_aisha');
    await tiles(`Today, ${fmtLong(TODAY)}`);
    const v = currentView();
    // Everyone who had a seat in November, as the HR month view lists them.
    const months = attendancePeople(v)
      .map((m) => attendanceMonth(v, m.userId, '2026-11', NOW))
      .filter((m) => m.days.some((d) => d.status !== 'na'));
    const total = (pick: (s: (typeof months)[number]['summary']) => number) => months.reduce((n, m) => n + pick(m.summary), 0);
    expect(months.length).toBe(27);
    const strip = main();
    expect(stripFigure(strip, 'Late marks')).toBe(String(total((s) => s.late)));
    expect(stripFigure(strip, 'Days absent')).toBe(String(total((s) => s.absent)));
    expect(stripFigure(strip, 'Missed check-outs')).toBe(String(total((s) => s.missedOut)));
    expect(total((s) => s.late)).toBeGreaterThan(40);
    expect(within(card('Person by day')).getByRole('img', { name: /^Attendance by person and day in November 2026\. 27 rows by 30 columns/ })).toBeInTheDocument();
    expect(within(card('Leave taken in November')).getByRole('link', { name: 'Sick leave: 2' })).toBeInTheDocument();
    for (const link of screen.getAllByRole('link', { name: /Month view/ })) expect(link).toHaveAttribute('href', '/hr/attendance?view=month&month=2026-11');
  });

  it('Client health: the bands, the reasons and the money columns', async () => {
    await openApp('/dashboard/clients', 'u_aisha');
    const bands = await tiles('Clients by band');
    expect(figure(tile(bands, 'Needs a call'))).toBe('3/14');
    expect(tile(bands, 'Needs a call')).toHaveTextContent('Maple Kids, Kadavu Resorts, Lumen Eye Care');
    expect(figure(tile(bands, 'Watch'))).toBe('5');
    expect(figure(tile(bands, 'Fine'))).toBe('6');
    expect(figure(tile(bands, 'Renewals in 90 days'))).toBe('1');
    expect(tile(bands, 'Renewals in 90 days')).toHaveTextContent('1 lapsed');

    const score = card('Scorecard');
    expect(within(score).getByRole('columnheader', { name: 'Overdue' })).toBeInTheDocument();
    const row = (name: string) => within(score).getByText(name).closest('tr') as HTMLElement;
    // The manager sits under the client's name, and the retainer's value under its renewal.
    expect(within(score).queryByRole('columnheader', { name: 'Account manager' })).not.toBeInTheDocument();
    expect(row('Kadavu Resorts')).toHaveTextContent(tables().users.find((u) => u.id === 'u_nihal')!.name);
    expect(row('Verve Motors')).toHaveTextContent(`${fmtMoney(95000, 'INR')} a month`);
    expect(row('Maple Kids')).toHaveTextContent('Retainer lapsed 2 days ago · Waiting on them 5 days · 8 from earlier months still open · Invoice 16 days overdue');
    expect(row('Kadavu Resorts')).toHaveTextContent('0 / 24');
    expect(row('Kadavu Resorts')).toHaveTextContent('11d waiting');
    expect(row('Lumen Eye Care')).toHaveTextContent(fmtMoney(106200, 'INR'));
    expect(row('Lumen Eye Care')).toHaveTextContent('3 invoices overdue, the oldest by 108 days');
    expect(row('Harbour & Hale')).toHaveTextContent(fmtMoney(1400, 'GBP'));
    expect(row('Zaytoon Bakes')).toHaveTextContent('Nothing to flag');
    // The page's overdue amount is what the invoice list adds up for that client.
    const v = currentView();
    const lumen = v.invoices.filter((i) => i.clientId === 'c_09').map((i) => invoiceInfo(v, i)).filter((i) => i.state === 'overdue');
    expect(lumen.reduce((n, i) => n + i.due, 0)).toBe(106200);

    const managers = within(card('By account manager')).getAllByRole('row').slice(1);
    expect(managers.length).toBe(3);
    expect(managers[0]).toHaveTextContent('6 of 102 done');
    expect(within(card(/^Renewals, next 90 days/)).getByRole('link', { name: /^Urban Thread: .* in 29 days$/ })).toHaveAttribute('href', '/clients/c_08');
  });
});

describe('Delivery, a month at a time', () => {
  it('this month: where it stands, with the pace marker and what was carried in', async () => {
    const { user, url } = await openApp('/dashboard/delivery', 'u_aisha');
    const row = await tiles('December so far');
    const v = currentView();
    const am = agencyMonth(v, '2026-12');
    expect(screen.getByText('This month is running: the tick marks where an even pace would be today.')).toBeInTheDocument();
    expect(figure(tile(row, 'Done of the plan'))).toBe('11/226');
    expect([am.pace.done, am.pace.planned]).toEqual([11, 226]);
    expect(tile(row, 'Done of the plan')).toHaveTextContent(`An even pace would be ${Math.round(am.pace.expected)} by today`);
    expect(tile(row, 'Done of the plan')).toHaveTextContent('On pace');
    expect(figure(tile(row, 'Late right now'))).toBe('17');
    expect(figure(tile(row, 'Waiting on clients'))).toBe('11');
    expect(figure(tile(row, 'Carried in, still open'))).toBe('30');
    expect(tile(row, 'Carried in, still open')).toHaveTextContent('Of 49 carried in: 15 cleared, 4 dropped');
    // The founder may open every task, so nothing is counted that the lists do not show.
    expect(screen.queryByText('The counts are each client’s whole month')).not.toBeInTheDocument();
    expect(listCount('/projects?month=2026-12&state=late')).toBe(17);
    expect(listCount('/projects?month=2026-12&state=waiting')).toBe(11);
    expect(listCount('/projects?month=2026-12&state=carried')).toBe(49);

    // The pace chart knows where today is.
    const pace = card('Pace this month');
    expect(within(pace).getByRole('img', { name: /^Deliverables finished in December 2026 against an even pace/ })).toBeInTheDocument();
    expect(within(pace).getByText('Today')).toBeInTheDocument();
    expect(within(card('Plan against done, by board')).getByRole('progressbar', { name: 'Posters: 9 of 75 done' })).toBeInTheDocument();

    // Carried in, and where it came from.
    const carried = card('Carried into December');
    expect(stripFigure(carried, 'Carried in')).toBe('49');
    expect(stripFigure(carried, 'Cleared in the month')).toBe('15');
    expect(stripFigure(carried, 'Dropped')).toBe('4');
    expect(stripFigure(carried, 'Still open')).toBe('30');
    expect(within(carried).getByRole('link', { name: `From ${fmtMonth('2026-10')}: 1` })).toBeInTheDocument();
    expect(within(carried).getByRole('link', { name: `From ${fmtMonth('2026-11')}: 48` })).toHaveAttribute('href', '/projects?month=2026-12&state=carried');
    expect(within(card('Where the month’s open work is sitting')).getByRole('link', { name: 'With the client: 8' })).toBeInTheDocument();
    expect(within(card('Late work, by board')).getByRole('link', { name: 'Social media: 9' })).toHaveAttribute('href', '/projects?month=2026-12&board=b_social&state=late');
    expect(listCount('/projects?month=2026-12&board=b_social&state=late')).toBe(9);
    expect(within(card('Late work, by whose turn it is')).getByRole('link', { name: `${v.name('u_hiba')}: 10` })).toBeInTheDocument();
    expect(within(card('Waiting longest on clients')).getAllByText('11d waiting').length).toBe(1);
    expect(card('Extras, outside the plan')).toHaveTextContent('8 tasks for December that no plan line promised: 0 done, 8 open');
    expect(within(card(/^Delivered on time/)).getByRole('link', { name: `${fmtMonth('2026-11')}: ${fmtPct(189 / 232)}` })).toHaveAttribute('href', '/dashboard/delivery?month=2026-11');
    expect(within(card(/^Delivered on time/)).queryByRole('link', { name: new RegExp(fmtMonth('2026-09')) })).not.toBeInTheDocument();

    // The switcher travels to last month, and the URL carries it.
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(url()).toBe('/dashboard/delivery?month=2026-11');
    expect(await tiles('How November ended')).toBeInTheDocument();
  });

  it('last month: how it ended, what it was handed and where its unfinished work went', async () => {
    await openApp('/dashboard/delivery?month=2026-11', 'u_aisha');
    const row = await tiles('How November ended');
    const v = currentView();
    const am = agencyMonth(v, '2026-11');
    expect(screen.getByText('This month is over: the figures are how it ended.')).toBeInTheDocument();
    expect(figure(tile(row, 'Delivered in the month'))).toBe('189/232');
    expect([am.book.done, am.pace.planned, am.book.doneLate, am.book.dropped]).toEqual([189, 232, 15, 6]);
    expect(tile(row, 'Delivered in the month')).toHaveTextContent(`${fmtPct(189 / 232)} on time`);
    expect(tile(row, 'Delivered in the month')).toHaveTextContent('43 short');
    expect(figure(tile(row, 'Delivered after it ended'))).toBe('15');
    expect(figure(tile(row, 'Still open today'))).toBe('28');
    expect(figure(tile(row, 'Dropped'))).toBe('6');
    // A finished month has no "right now" tiles and no pace marker.
    expect(within(row).queryByText('Late right now')).not.toBeInTheDocument();
    expect(within(card('How November ran')).queryByText('Today')).not.toBeInTheDocument();
    expect(screen.queryByText('Late work, by board')).not.toBeInTheDocument();

    // What October left it, and what became of that.
    const carried = card('Carried into November');
    expect(stripFigure(carried, 'Carried in')).toBe('11');
    expect(stripFigure(carried, 'Cleared in the month')).toBe('10');
    expect(stripFigure(carried, 'Still open at the end')).toBe('1');
    expect(within(carried).getByRole('link', { name: `From ${fmtMonth('2026-10')}: 11` })).toBeInTheDocument();
    expect(listCount('/projects?month=2026-11&state=carried')).toBe(11);

    // Where the 49 it did not deliver in time went.
    const went = card('Where November’s unfinished work went');
    expect(went).toHaveTextContent('49 of 238 planned were not delivered inside the month');
    expect(within(went).getByRole('link', { name: `Finished in ${fmtMonth('2026-12')}: 15` })).toBeInTheDocument();
    expect(within(went).getByRole('link', { name: 'Still open today: 28' })).toHaveAttribute('href', '/projects?month=2026-11&state=open');
    expect(within(went).getByRole('link', { name: 'Dropped: 6' })).toHaveAttribute('href', '/projects?month=2026-11&state=dropped&view=list');
    expect(within(went).queryByRole('link', { name: /Never made/ })).not.toBeInTheDocument();
    expect(listCount('/projects?month=2026-11&state=dropped')).toBe(6);

    const clients = card('By client');
    const first = within(clients).getAllByRole('row')[1];
    expect(first).toHaveTextContent('Maple Kids');
    expect(first).toHaveTextContent('7 late');
    expect(first).toHaveTextContent('8 short');
  });

  it('next month: only what is planned', async () => {
    await openApp('/dashboard/delivery?month=2027-01', 'u_aisha');
    const row = await tiles('Planned for January');
    const v = currentView();
    const am = agencyMonth(v, '2027-01');
    expect(screen.getByText('This month has not started: the figures are what is planned.')).toBeInTheDocument();
    expect(figure(tile(row, 'Planned'))).toBe('225');
    expect(am.book.planned).toBe(225);
    expect(figure(tile(row, 'Made into tasks'))).toBe('0');
    expect(figure(tile(row, 'Not made yet'))).toBe('225');
    expect(figure(tile(row, 'Boards with work'))).toBe('7');
    // Nothing is done, late or carried in a month that has not begun.
    for (const gone of ['Late right now', 'Done of the plan', 'Delivered in the month', 'Carried into January', 'Late work, by board', 'Pace this month']) expect(screen.queryByText(gone)).not.toBeInTheDocument();
    expect(within(card('Planned by board')).getAllByText('Not started').length).toBe(7);
    expect(within(card('Planned by client')).getByRole('link', { name: 'Verve Motors: 29' })).toHaveAttribute('href', '/clients/c_12?tab=deliverables&month=2027-01');
  });

  it('a month before the workspace had any work says there is nothing, in words', async () => {
    await openApp('/dashboard/delivery?month=2025-01', 'u_aisha');
    expect(await screen.findByText('Nothing is planned for January 2025', undefined, PATIENT)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /January/ })).not.toBeInTheDocument();
  });

  it('one board: the figures are that board’s, and they follow into the list', async () => {
    await openApp('/dashboard/delivery?month=2026-11&board=b_social', 'u_aisha');
    const row = await tiles('How November ended');
    expect(figure(tile(row, 'Delivered in the month'))).toBe('85/104');
    expect(figure(tile(row, 'Delivered after it ended'))).toBe('3');
    expect(figure(tile(row, 'Dropped'))).toBe('3');
    expect(figure(tile(row, 'Still open today'))).toBe('16');
    expect(listCount('/projects?month=2026-11&board=b_social&state=dropped')).toBe(3);
    // The history compares whole months, so it steps aside for one board.
    expect(screen.queryByText(/^Delivered on time/)).not.toBeInTheDocument();
  });
});

describe('room on the page', () => {
  it('leaves the name column readable in a 1280 px window with the sidebar open', async () => {
    // 1280 less the 240 px sidebar and the page's two 28 px margins: 984 px for a card the width
    // of the page, 484 px for one of two side by side. This checks the budget the columns are
    // given, not the drawing: there is no layout in these tests.
    const FULL = 1280 - 240 - 2 * 28;
    const HALF = (FULL - 16) / 2;
    await openApp('/dashboard/clients', 'u_aisha');
    await tiles('Clients by band');
    const score = card('Scorecard');
    // Money and invoice columns are on for the founder, so this is the scorecard at its widest.
    expect(within(score).getByRole('columnheader', { name: 'Overdue' })).toBeInTheDocument();
    expect(parseFloat(within(score).getByRole('columnheader', { name: 'Client' }).style.width)).toBeGreaterThanOrEqual(170);
    expect(leftFor(score, FULL)).toBeGreaterThanOrEqual(170);
    expect(leftFor(card('By account manager'), HALF)).toBeGreaterThanOrEqual(170);
    closeApp();

    await openApp('/dashboard/delivery?month=2026-11', 'u_aisha');
    await tiles('How November ended');
    expect(leftFor(card('By client'), FULL)).toBeGreaterThanOrEqual(170);
  });
});

describe('who sees what', () => {
  it('shows each person only the dashboards their role opens', async () => {
    await openApp('/dashboard', 'u_aisha');
    await tiles('This period');
    expect(tabs()).toEqual(['Overview', 'Sales', 'Delivery', 'Team', 'Attendance', 'Client health', 'Work']);
    closeApp();

    await openApp('/dashboard/delivery', 'u_meera');
    await tiles('December so far');
    expect(tabs()).toEqual(['My dashboard', 'Delivery', 'Team', 'Work']);
    closeApp();

    await openApp('/dashboard/clients', 'u_ramesh');
    await tiles('Clients by band');
    expect(tabs()).toEqual(['Attendance', 'Client health']);
    closeApp();

    // One dashboard needs no strip.
    await openApp('/dashboard/sales', 'u_minha');
    await tiles('This period');
    expect(screen.queryByRole('tablist', { name: 'Dashboards' })).not.toBeInTheDocument();
  });

  it('refuses a dashboard the role does not open', async () => {
    await openApp('/dashboard/delivery', 'u_minha');
    expect(await screen.findByRole('heading', { name: 'Not available to you' }, PATIENT)).toBeInTheDocument();
    expect(screen.queryByText('Done of the plan')).not.toBeInTheDocument();
    closeApp();
    await openApp('/dashboard', 'u_meera');
    expect(await screen.findByRole('heading', { name: 'Not available to you' }, PATIENT)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Money' })).not.toBeInTheDocument();
  });

  it('carries the month from one monthly dashboard to the next', async () => {
    const { user, url } = await openApp('/dashboard/delivery?month=2026-11', 'u_aisha');
    await tiles('How November ended');
    await user.click(within(screen.getByRole('tablist', { name: 'Dashboards' })).getByRole('tab', { name: 'Team' }));
    expect(url()).toBe('/dashboard/team?month=2026-11');
    expect(figure(tile(await tiles('Now and this month'), 'Finished in November'))).toBe('215');
    // Sales is read by date range, so the month does not follow there.
    await user.click(within(screen.getByRole('tablist', { name: 'Dashboards' })).getByRole('tab', { name: 'Sales' }));
    expect(url()).toBe('/dashboard/sales');
  });

  it('gives a salesperson a Sales dashboard about their own leads', async () => {
    await openApp('/dashboard/sales?range=last_month', 'u_minha');
    const period = await tiles('This period');
    const v = currentView();
    expect(screen.getByText('These are your own numbers')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '2 open leads nobody owns yet' })).toHaveAttribute('href', '/leads?owner=none');
    // Eight of November's thirty leads are hers.
    expect(figure(tile(period, 'New leads'))).toBe('8');
    expect(tile(period, 'Win rate')).toHaveTextContent('1 won, 4 lost in the period');
    expect(figure(tile(period, 'Won value'))).toBe(fmtCompact(40000, 'INR'));
    expect(tables().leads.filter((l) => l.tenantId === 't_reform' && l.ownerId === 'u_minha' && l.createdAt >= '2026-10-31T18:30' && l.createdAt < '2026-11-30T18:30').length).toBe(8);
    const pipeline = card('What the period did to the pipeline');
    expect(within(pipeline).getByText('Open at the end').closest('a')).toHaveTextContent(/8$/);
    // One row, hers; nobody else is named anywhere on the page.
    const rows = within(card('Your period')).getAllByRole('row').slice(1);
    expect(rows.length).toBe(1);
    expect(rows[0]).toHaveTextContent(v.name('u_minha'));
    expect(within(card('Follow-ups')).getAllByRole('row').slice(1).length).toBe(1);
    for (const other of ['u_rahul', 'u_akhil']) expect(main()).not.toHaveTextContent(tables().users.find((u) => u.id === other)!.name);
    expect(within(card('Quotations')).getByText('Sent').nextElementSibling).toHaveTextContent('8');
  });

  it('draws no value anywhere on Sales for a role without leads.value', async () => {
    await setRole('role_sales', { 'leads.value': false });
    await openApp('/dashboard/sales?range=last_month', 'u_minha');
    const period = await tiles('This period');
    expect(currentView().can('leads.value')).toBe(false);
    expect(within(period).queryByText('Won value')).not.toBeInTheDocument();
    // The fourth tile is a count instead: not a blank, not a zero rupee figure.
    expect(figure(tile(period, 'Open at the end'))).toBe('8');
    expect(within(card('Your period')).queryByRole('columnheader', { name: 'Won value' })).not.toBeInTheDocument();
    expect(card('What the period did to the pipeline')).not.toHaveTextContent('Won value');
    for (const section of [period, card('Your period'), card('What the period did to the pipeline'), card('Through the stages')]) expect(section).not.toHaveTextContent('₹');
    // The counts are untouched.
    expect(figure(tile(period, 'New leads'))).toBe('8');
  });

  it('shows accounts the money on Client health, and a team lead none of it', async () => {
    await openApp('/dashboard/clients', 'u_ramesh');
    await tiles('Clients by band');
    const score = card('Scorecard');
    expect(within(score).getByRole('columnheader', { name: 'Overdue' })).toBeInTheDocument();
    expect(within(score).getByText('Lumen Eye Care').closest('tr')).toHaveTextContent(fmtMoney(106200, 'INR'));
    expect(within(score).getByText('Verve Motors').closest('tr')).toHaveTextContent(`${fmtMoney(95000, 'INR')} a month`);
    expect(screen.getByText('an invoice is more than 30 days overdue')).toBeInTheDocument();
    closeApp();

    // A team lead who is given this dashboard gets the clients they can see, without a rupee on the page.
    await setRole('role_team_lead', { 'dash.clients': true });
    await openApp('/dashboard/clients', 'u_meera');
    await tiles('Clients by band');
    const hers = card('Scorecard');
    expect(within(hers).queryByRole('columnheader', { name: 'Overdue' })).not.toBeInTheDocument();
    expect(hers).not.toHaveTextContent('a month');
    expect(main()).not.toHaveTextContent('₹');
    expect(main()).not.toHaveTextContent(/nvoice/);
    // Lumen Eye Care was only there for its unpaid invoices: it is neither shown nor counted.
    expect(within(hers).queryByText('Lumen Eye Care')).not.toBeInTheDocument();
    // The pace is still the client's own, though she is on two boards of seven.
    expect(within(hers).getByText('Kadavu Resorts').closest('tr')).toHaveTextContent('0 / 24');
  });

  it('shows the money tiles on Overview to accounts and not to a team lead', async () => {
    await setRole('role_accounts', { 'dash.overview': true });
    await setRole('role_team_lead', { 'dash.overview': true });

    await openApp('/dashboard', 'u_ramesh');
    const money = await tiles('Money');
    expect(figure(tile(money, 'Owed to us'))).toBe(fmtMoney(569940, 'INR'));
    expect(figure(tile(money, 'Overdue'))).toBe(fmtMoney(251340, 'INR'));
    expect(screen.getByRole('heading', { name: 'Owed, by how long past due' })).toBeInTheDocument();
    // Accounts sees no tasks and no leads: those tiles are not there at all, rather than there and empty.
    for (const gone of ['New leads', 'Win rate', 'Late right now', 'Deliverables by board', 'Lead pipeline', 'Team load this week']) expect(screen.queryByText(gone)).not.toBeInTheDocument();
    closeApp();

    await openApp('/dashboard', 'u_meera');
    const now = await tiles('Right now');
    expect(screen.queryByRole('region', { name: 'Money' })).not.toBeInTheDocument();
    for (const gone of ['Billed', 'Collected', 'Owed to us', 'Owed, by how long past due', 'New leads', 'Lead pipeline']) expect(screen.queryByText(gone)).not.toBeInTheDocument();
    expect(main()).not.toHaveTextContent('₹');
    // What she does see is counted the same as for the founder, and says what is not hers to open.
    const v = currentView();
    expect(figure(tile(screen.getByRole('region', { name: 'This period' }), 'Deliverables done, December'))).toBe('11/226');
    expect(figure(tile(now, 'Late right now'))).toBe(String(lateNow(v).count));
    expect(tile(now, 'Late right now')).toHaveTextContent(`${lateNow(v).hidden} on boards you are not on`);
  });

  it('gives a team lead the whole month on Delivery and says which rows are not hers', async () => {
    await openApp('/dashboard/delivery', 'u_meera');
    const row = await tiles('December so far');
    const v = currentView();
    // The same figure the founder reads.
    expect(figure(tile(row, 'Done of the plan'))).toBe('11/226');
    const hidden = agencyMonth(v, '2026-12').clients.reduce((n, c) => n + c.hidden, 0);
    expect(hidden).toBeGreaterThan(0);
    expect(screen.getByText('The counts are each client’s whole month')).toBeInTheDocument();
    expect(main()).toHaveTextContent(`${hidden} tasks counted here are on boards you are not on`);
    // The list behind "late" is shorter than the count, and the page says by how many.
    const late = lateNow(v);
    expect(figure(tile(row, 'Late right now'))).toBe(String(late.count));
    expect(listCount('/projects?month=2026-12&state=late')).toBe(late.count - late.hidden);
    expect(card('Late work, by whose turn it is')).toHaveTextContent(`${late.hidden} late tasks on boards you are not on are not in this chart`);
    expect(within(card('Plan against done, by board')).getByRole('progressbar', { name: 'Social media: 0 of 99 done' })).toBeInTheDocument();
  });

  it('tells a team lead that the load she sees is only the work she can see', async () => {
    await openApp('/dashboard/team', 'u_meera');
    const row = await tiles('Now and this month');
    expect(figure(tile(row, 'Over capacity today')).endsWith('/5')).toBe(true);
    expect(screen.getByText('Load here is from the work you can see')).toBeInTheDocument();
    expect(main()).toHaveTextContent('Finished work, unassigned work and reviews on this page are counted from the same tasks.');
    const load = card('Load against capacity, this week');
    expect(load).toHaveTextContent('Counts only the work you can see.');
    // Nobody is called free or fitting on a partial count.
    expect(within(load).queryByText('Fits this week')).not.toBeInTheDocument();
    expect(within(load).queryByText(/· Fits$/)).not.toBeInTheDocument();
    expect(within(load).queryByText(/· Free$/)).not.toBeInTheDocument();
    expect(within(load).getByRole('img', { name: /5 rows by 7 columns/ })).toBeInTheDocument();
  });

  it('gives someone with only their own attendance a dashboard about themself', async () => {
    await setRole('role_creative', { 'dash.attendance': true });
    await openApp('/dashboard/attendance?month=2026-11', 'u_anjali');
    const today = await tiles(`Today, ${fmtLong(TODAY)}`);
    const v = currentView();
    expect(v.scope('attendance.view')).toBe('own');
    expect(figure(tile(today, 'In today'))).toBe('1/1');
    expect(screen.getByRole('heading', { name: 'Your month, day by day' })).toBeInTheDocument();
    expect(within(card('Your month, day by day')).getByRole('img', { name: /1 rows by 30 columns/ })).toBeInTheDocument();
    const mine = attendanceMonth(v, 'u_anjali', '2026-11', NOW).summary;
    const strip = main();
    expect(stripFigure(strip, 'Late marks')).toBe(String(mine.late));
    // Nobody else's month is on the page.
    expect(within(card('Late marks and loss of pay')).getAllByRole('row').slice(1).length).toBe(1);
    expect(main()).not.toHaveTextContent(tables().users.find((u) => u.id === 'u_meera')!.name);
  });
});
