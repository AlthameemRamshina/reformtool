// @vitest-environment jsdom
/**
 * Work reports on screen: a person writes and hands in their day, reads their own by day,
 * week and month, and whoever reads other people's sees them sorted and filtered.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { saveReport } from '@/data/actions';
import { reportDays, reportPeriods } from '@/domain/reports';
import type { ID, ISODate } from '@/domain/types';
import { addDays, fmtLong, presetRange } from '@/lib/dates';
import { closeApp, currentView, freshData, installDom, openApp, SEED, signInAs, tables, TODAY } from '@/test/app';
import { daysFor, expectedOn, readablePeople, taskChoices } from './lib';

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const PATIENT = { timeout: 15_000 };
const FOUNDER = SEED.ownerUserId;

/** A past day on which this person has neither time nor a report. */
function freeDay(userId: ID): ISODate {
  for (let d = addDays(TODAY, -1); d > addDays(TODAY, -60); d = addDays(d, -1)) {
    if (!tables().timeLogs.some((l) => l.userId === userId && l.date === d) && !tables().workReports.some((r) => r.userId === userId && r.date === d)) return d;
  }
  throw new Error('no free day');
}
const editor = (day: ISODate) => screen.findByLabelText(`Report for ${fmtLong(day)}`, {}, PATIENT);
const total = () => screen.getByTestId('report-total').textContent;
const counts = () => screen.getByTestId('report-counts').textContent;
const bodyRows = (table: HTMLElement) => within(table).getAllByRole('row').slice(1);

describe('writing a day’s report', () => {
  it('a designer picks the tasks she worked on, watches the day add up, and hands it in', async () => {
    signInAs('u_anjali');
    const day = freeDay('u_anjali');
    const [first, second] = taskChoices(currentView(), day, new Set());
    const { user } = await openApp(`/projects/reports?day=${day}`);
    const box = await editor(day);
    // She writes reports and reads nobody else's: there is no "Team reports" to switch to.
    expect(screen.queryByRole('tablist', { name: 'Whose reports' })).not.toBeInTheDocument();
    expect(screen.getByTestId('report-state')).toHaveTextContent('Not handed in');
    expect(total()).toBe('0m');
    expect(within(box).getByRole('button', { name: 'Submit report' })).toBeDisabled();

    // The tasks offered are the ones she may log time on, hers first.
    await user.click(within(box).getByRole('combobox', { name: 'Add a task you worked on' }));
    const offered = await screen.findAllByRole('option');
    expect(offered[0]).toHaveTextContent(first!.label);
    await user.click(offered[0]!);
    const time1 = within(box).getByLabelText(`Time spent on ${first!.label}`);
    await waitFor(() => expect(time1).toHaveFocus());
    await user.type(time1, '1h 30m');
    await user.tab();
    await user.type(within(box).getByLabelText(`Remark on ${first!.label}`), 'First round');
    expect(total()).toBe('1h 30m');
    expect(counts()).toBe('1 task');

    // A task already on the report is not offered again.
    await user.click(within(box).getByRole('combobox', { name: 'Add a task you worked on' }));
    const next = await screen.findAllByRole('option');
    expect(next).toHaveLength(offered.length - 1);
    expect(next[0]).toHaveTextContent(second!.label);
    await user.click(next[0]!);
    await user.type(within(box).getAllByPlaceholderText('1h 30m')[1]!, '45');
    await user.tab();
    expect(total()).toBe('2h 15m');
    expect(counts()).toBe('2 tasks');

    await user.click(within(box).getByRole('button', { name: 'Add other work' }));
    await user.type(within(box).getByRole('textbox', { name: 'Other work 1' }), 'Client call');
    await user.type(within(box).getByRole('textbox', { name: 'Time spent on Client call' }), '30m');
    await user.tab();
    expect(total()).toBe('2h 45m');
    expect(counts()).toBe('2 tasks · 1 other');
    // The panel beside it names each task and its time.
    const sums = screen.getByRole('list', { name: 'Time by task' });
    expect(within(sums).getAllByRole('listitem').map((li) => li.textContent)).toEqual([`${first!.label}1h 30m`, `${second!.label}45m`, 'Client call30m']);

    await user.type(within(box).getByPlaceholderText(/Anything the day’s work needs said/), 'Waiting on the fonts.');
    // Nothing is saved until she says so.
    expect(tables().timeLogs.some((l) => l.userId === 'u_anjali' && l.date === day)).toBe(false);
    await user.click(within(box).getByRole('button', { name: 'Submit report' }));

    await waitFor(() => expect(screen.getByTestId('report-state')).toHaveTextContent(/Handed in · 2 Dec, 11:30 AM/));
    expect(screen.getByTestId('report-state')).toHaveTextContent(/days? later/);
    const report = tables().workReports.find((r) => r.userId === 'u_anjali' && r.date === day)!;
    expect(report).toMatchObject({ remarks: 'Waiting on the fonts.', changedAt: null });
    expect(report.other.map((o) => [o.what, o.minutes])).toEqual([['Client call', 30]]);
    expect(tables().timeLogs.filter((l) => l.userId === 'u_anjali' && l.date === day).map((l) => [l.taskId, l.minutes, l.note])).toEqual([[first!.value, 90, 'First round'], [second!.value, 45, '']]);
    // Handed in, it can still be corrected; nothing is waiting to be saved now.
    expect(within(box).getByRole('button', { name: 'Save changes' })).toBeDisabled();
    expect(within(box).queryByRole('button', { name: 'Submit report' })).not.toBeInTheDocument();
  });

  it('a line with no time is pointed out, and nothing is saved until it is put right', async () => {
    signInAs('u_anjali');
    const day = freeDay('u_anjali');
    const { user } = await openApp(`/projects/reports?day=${day}`);
    const box = await editor(day);
    await user.click(within(box).getByRole('combobox', { name: 'Add a task you worked on' }));
    await user.click((await screen.findAllByRole('option'))[0]!);
    await user.click(within(box).getByRole('button', { name: 'Save draft' }));
    expect(await within(box).findByRole('alert')).toHaveTextContent('Enter the time spent on every line, like 1h 30m.');
    expect(tables().workReports.some((r) => r.userId === 'u_anjali' && r.date === day)).toBe(false);

    await user.type(within(box).getByPlaceholderText('1h 30m'), '2h');
    await user.tab();
    await user.click(within(box).getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(screen.getByTestId('report-state')).toHaveTextContent('Draft · not handed in'));
    expect(tables().workReports.find((r) => r.userId === 'u_anjali' && r.date === day)).toMatchObject({ submittedAt: null });
    expect(within(box).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('time already logged on the day is on the report before anything is typed, and another day is a step away', async () => {
    signInAs('u_anjali');
    const logged = tables().timeLogs.filter((l) => l.userId === 'u_anjali').sort((a, b) => (a.date < b.date ? 1 : -1))[0]!;
    const sameDay = tables().timeLogs.filter((l) => l.userId === 'u_anjali' && l.date === logged.date);
    const { user, url } = await openApp(`/projects/reports?day=${logged.date}`);
    const box = await editor(logged.date);
    expect(within(within(box).getByRole('list', { name: 'Tasks worked on' })).getAllByRole('listitem')).toHaveLength(sameDay.length);
    await user.click(within(box).getByRole('button', { name: 'The day before' }));
    await editor(addDays(logged.date, -1));
    expect(url()).toContain(`day=${addDays(logged.date, -1)}`);
    // A day that has not happened cannot be opened.
    await user.click(screen.getByRole('button', { name: 'Today' }));
    const today = await editor(TODAY);
    expect(within(today).getByRole('button', { name: 'The day after' })).toBeDisabled();
  });

  it('someone whose work is on no board reports it as other work', async () => {
    const { user } = await openApp('/projects/reports', 'u_divya');
    const box = await editor(TODAY);
    await user.click(within(box).getByRole('button', { name: 'Add other work' }));
    await user.type(within(box).getByRole('textbox', { name: 'Other work 1' }), 'Payroll');
    await user.type(within(box).getByRole('textbox', { name: 'Time spent on Payroll' }), '3h');
    await user.tab();
    await user.click(within(box).getByRole('button', { name: 'Submit report' }));
    await waitFor(() => expect(screen.getByTestId('report-state')).toHaveTextContent(/Handed in/));
    expect(tables().workReports.find((r) => r.userId === 'u_divya' && r.date === TODAY)!.other.map((o) => [o.what, o.minutes])).toEqual([['Payroll', 180]]);
    expect(screen.getByTestId('report-state')).not.toHaveTextContent(/later/);
  });
});

describe('my reports', () => {
  it('lists the days of a period, and reads them by week and by month', async () => {
    signInAs('u_anjali');
    const v = currentView();
    const range = presetRange('last_3_months', TODAY);
    const days = daysFor(v, range, new Set(['u_anjali']));
    expect(days.length).toBeGreaterThan(3);
    const { user, url } = await openApp('/projects/reports?range=last_3_months');
    const card = await screen.findByLabelText('My reports', {}, PATIENT);
    const table = within(card).getByRole('table', { name: 'My reports by day' });
    expect(bodyRows(table)).toHaveLength(Math.min(15, days.length));
    const handedIn = days.filter((d) => d.state === 'submitted').length;
    expect(within(card).getByTestId('mine-in')).toHaveTextContent(String(handedIn));
    expect(within(card).getByTestId('mine-out')).toHaveTextContent(String(days.length - handedIn));

    await user.click(within(card).getByRole('radio', { name: 'Weekly' }));
    expect(url()).toContain('by=week');
    const weeks = reportPeriods(days, 'week');
    const byWeek = within(card).getByRole('table', { name: 'My reports by period' });
    expect(bodyRows(byWeek)).toHaveLength(Math.min(15, weeks.length));
    expect(bodyRows(byWeek)[0]).toHaveTextContent(`${weeks[0]!.handedIn === 1 ? '1 day' : `${weeks[0]!.handedIn} days`}`);

    await user.click(within(card).getByRole('radio', { name: 'Monthly' }));
    expect(bodyRows(within(card).getByRole('table', { name: 'My reports by period' }))).toHaveLength(reportPeriods(days, 'month').length);

    // A day in the list opens in the editor above.
    await user.click(within(card).getByRole('radio', { name: 'Daily' }));
    await user.click(bodyRows(within(card).getByRole('table', { name: 'My reports by day' }))[1]!);
    await editor(days[1]!.date);
  });
});

describe('reading the team’s reports', () => {
  it('the owner reads everyone’s: handed-in reports for the period, each one opening whole', async () => {
    signInAs(FOUNDER);
    const v = currentView();
    const range = presetRange('this_week', TODAY);
    const people = readablePeople(v);
    const handedIn = daysFor(v, range, new Set(people.map((m) => m.userId))).filter((d) => d.state === 'submitted');
    expect(handedIn.length).toBeGreaterThan(3);
    const { user, url } = await openApp('/projects/reports');
    const card = await screen.findByLabelText('Team reports', {}, PATIENT);
    // The owner reads reports and writes none: no editor, no tabs.
    expect(screen.queryByRole('tablist', { name: 'Whose reports' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit report' })).not.toBeInTheDocument();
    expect(screen.getByTestId('team-in')).toHaveTextContent(String(handedIn.length));
    const table = within(card).getByRole('table', { name: 'Team reports by day' });
    expect(bodyRows(table)).toHaveLength(Math.min(25, handedIn.length));
    // Newest day first, and within a day by role, then name.
    const pos = (userId: ID) => v.role(v.member(userId)?.roleId)?.position ?? 99;
    const top = [...handedIn].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : pos(a.userId) - pos(b.userId) || v.name(a.userId).localeCompare(v.name(b.userId))))[0]!;
    expect(bodyRows(table)[0]).toHaveTextContent(v.name(top.userId));

    // Sorted by hours, the longest day comes first when asked twice.
    await user.click(within(table).getByRole('button', { name: /Hours/ }));
    await user.click(within(table).getByRole('button', { name: /Hours/ }));
    const longest = [...handedIn].sort((a, b) => b.minutes - a.minutes)[0]!;
    expect(bodyRows(within(card).getByRole('table', { name: 'Team reports by day' }))[0]).toHaveTextContent(v.name(longest.userId));

    await user.click(bodyRows(within(card).getByRole('table', { name: 'Team reports by day' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: new RegExp(`${v.name(longest.userId)} · ${fmtLong(longest.date)}`) });
    expect(url()).toContain(`open=${longest.userId}`);
    expect(within(dialog).getByText(/Handed in ·/)).toBeInTheDocument();
    expect(within(within(dialog).getByRole('list', { name: 'Tasks worked on' })).getAllByRole('listitem')).toHaveLength(longest.lines.length);
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('narrows to a role and a person, shows who has not handed in, and reads by week', async () => {
    signInAs(FOUNDER);
    const v = currentView();
    const range = presetRange('this_week', TODAY);
    const people = readablePeople(v);
    const { user, url } = await openApp('/projects/reports?person=u_anjali');
    const card = await screen.findByLabelText('Team reports', {}, PATIENT);
    const hers = daysFor(v, range, new Set(['u_anjali']));
    const rows = bodyRows(within(card).getByRole('table', { name: 'Team reports by day' }));
    expect(rows).toHaveLength(hers.filter((d) => d.state === 'submitted').length);
    for (const r of rows) expect(r).toHaveTextContent('Anjali Nair');

    // Everyone who was at work and has nothing in: a day owed counts although nothing was logged on it.
    await openAgain('/projects/reports?range=yesterday&show=out');
    const yesterday = addDays(TODAY, -1);
    const have = daysFor(v, { from: yesterday, to: yesterday }, new Set(people.map((m) => m.userId)));
    const owed = expectedOn(v, people, yesterday).filter((m) => !have.some((d) => d.userId === m.userId && d.state === 'submitted'));
    const extra = have.filter((d) => d.state !== 'submitted' && !owed.some((m) => m.userId === d.userId));
    await waitFor(() => expect(screen.getByTestId('team-out')).toHaveTextContent(String(owed.length + extra.length)));
    expect(owed.length).toBeGreaterThan(0);
    const out = bodyRows(within(await screen.findByLabelText('Team reports')).getByRole('table', { name: 'Team reports by day' }));
    expect(out).toHaveLength(Math.min(25, owed.length + extra.length));
    for (const r of out) expect(r).toHaveTextContent('Not handed in');

    await user.click(screen.getByRole('radio', { name: 'Weekly' }));
    expect(url()).toContain('by=week');
    expect(await screen.findByRole('table', { name: 'Team reports by period' })).toBeInTheDocument();
  });

  it('a lead writes their own and reads their team’s, and nobody else’s', async () => {
    signInAs('u_meera');
    const v = currentView();
    const people = readablePeople(v);
    expect(people.length).toBeGreaterThan(0);
    expect(people.length).toBeLessThan(v.activeMembers.length - 1);
    const { user, url } = await openApp('/projects/reports');
    await editor(TODAY);
    await user.click(screen.getByRole('tab', { name: 'Team reports' }));
    expect(url()).toContain('who=team');
    const card = await screen.findByLabelText('Team reports', {}, PATIENT);
    expect(screen.getByText('The people on your boards, and the people who report to you')).toBeInTheDocument();
    const handedIn = daysFor(v, presetRange('this_week', TODAY), new Set(people.map((m) => m.userId))).filter((d) => d.state === 'submitted');
    expect(screen.getByTestId('team-in')).toHaveTextContent(String(handedIn.length));
    const names = new Set(people.map((m) => v.name(m.userId)));
    if (handedIn.length) for (const r of bodyRows(within(card).getByRole('table', { name: 'Team reports by day' }))) expect([...names].some((n) => r.textContent!.includes(n))).toBe(true);
  });

  it('a report handed in a moment ago is in the owner’s list at once', async () => {
    signInAs('u_anjali');
    const [task] = taskChoices(currentView(), TODAY, new Set());
    const mine = tables().timeLogs.filter((l) => l.userId === 'u_anjali' && l.date === TODAY);
    await saveReport(TODAY, { lines: [...mine.map((l) => ({ id: l.id, taskId: l.taskId, minutes: l.minutes, note: l.note })), ...(mine.some((l) => l.taskId === task!.value) ? [] : [{ taskId: task!.value, minutes: 50 }])], other: [], remarks: 'Done for today.' }, { submit: true });
    await openApp('/projects/reports?range=today&person=u_anjali', FOUNDER);
    const card = await screen.findByLabelText('Team reports', {}, PATIENT);
    const rows = bodyRows(within(card).getByRole('table', { name: 'Team reports by day' }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('Anjali Nair');
    expect(rows[0]).toHaveTextContent('Done for today.');
    expect(rows[0]).toHaveTextContent('2 Dec, 11:30 AM');
  });
});

/** Open another address in the app that is already on screen. */
async function openAgain(path: string): Promise<void> {
  closeApp();
  await openApp(path, FOUNDER);
}
