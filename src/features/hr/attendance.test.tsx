// @vitest-environment jsdom
/**
 * Attendance in the real app: checking in and out, who sees whose days, the day and month
 * views, corrections, and the days that are easy to get wrong (a holiday, half a day of
 * leave, a forgotten check-out, a late shift, a weekly off that was worked).
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { attendanceDays, attendanceMonth } from '@/data/select';
import { fmtDate, fmtLong, fmtTime, fmtWeekdayDate, timeOfTs } from '@/lib/dates';
import { closeApp, currentView, freshData, installDom, NOW, openApp, SEED, signInAs, tables, TODAY } from '@/test/app';
import { bodyRows, catchDownload, markOf, memberOf, patient, rowOf, setTime } from './testkit';

patient();
beforeAll(installDom);
beforeEach(freshData);
afterEach(() => {
  closeApp();
  vi.restoreAllMocks();
});

const FOUNDER = SEED.ownerUserId;
const TZ = 'Asia/Kolkata';
const LAST_MONTH = '2026-11';
const marks = () => tables().attendance.filter((a) => a.tenantId === SEED.reformTenantId);
const names = (table: HTMLElement) => bodyRows(table).map((r) => r.firstElementChild?.querySelector('a')?.getAttribute('aria-label'));

/** A past day somebody other than HR checked in on and never checked out of. */
function forgottenCheckOut() {
  const hit = marks()
    .filter((a) => a.out === null && a.date < TODAY && a.date.startsWith(LAST_MONTH) && a.userId !== 'u_divya' && memberOf(a.userId).status === 'active')
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  expect(hit, 'the sample data has a forgotten check-out last month').toBeTruthy();
  return hit;
}

describe('my attendance', () => {
  it('checks in at the office and out again, once each', async () => {
    // Gokul is on the late shift (12:00): at 11:30 he has not come in yet.
    expect(markOf('u_gokul', TODAY)).toBeUndefined();
    const { user } = await openApp('/hr/attendance', 'u_gokul');
    expect(await screen.findByText(/Your shift today is 12:00 PM to 9:00 PM/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Check in at the office' }));
    await waitFor(() => expect(markOf('u_gokul', TODAY)).toBeTruthy());
    expect(markOf('u_gokul', TODAY)).toMatchObject({ mode: 'office', out: null, note: '' });
    expect(timeOfTs(markOf('u_gokul', TODAY)!.in.at, TZ)).toBe('11:30');
    expect(await screen.findByText(/In since/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Check in / })).not.toBeInTheDocument();
    // Half an hour before the shift begins is not late.
    expect(screen.getByRole('button', { name: `${fmtLong(TODAY)}: Present` })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Check out now' }));
    await waitFor(() => expect(markOf('u_gokul', TODAY)!.out).not.toBeNull());
    expect(await screen.findByText(/Today is recorded/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check out now' })).not.toBeInTheDocument();
    expect(marks().filter((a) => a.userId === 'u_gokul' && a.date === TODAY)).toHaveLength(1);
  });

  it('checks in from home with a note', async () => {
    const { user } = await openApp('/hr/attendance', 'u_gokul');
    await user.click(await screen.findByRole('radio', { name: 'Working from home' }));
    await user.type(screen.getByRole('textbox', { name: 'A note for today' }), 'Site visit in the evening');
    await user.click(screen.getByRole('button', { name: 'Check in from home' }));
    await waitFor(() => expect(markOf('u_gokul', TODAY)).toMatchObject({ mode: 'home', note: 'Site visit in the evening' }));
    expect(await screen.findByText(/In since/)).toHaveTextContent(/working from home/);
    expect(screen.getByRole('button', { name: `${fmtLong(TODAY)}: Present, From home` })).toBeInTheDocument();
  });

  it('offers no check-in to someone on approved leave today', async () => {
    await openApp('/hr/attendance', 'u_shaan');
    expect(await screen.findByText(/You are on approved leave today/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Check in / })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(`^${fmtLong(TODAY)}: On leave, Earned leave`) })).toBeInTheDocument();
  });

  it('adds a month up the way the rules say, and counts nothing after today', async () => {
    await openApp('/hr/attendance', 'u_anjali');
    await screen.findByRole('button', { name: new RegExp(`^${fmtLong(TODAY)}:`) });
    const { summary } = attendanceMonth(currentView(), 'u_anjali', TODAY.slice(0, 7), NOW);
    expect(summary.employedDays).toBe(2);
    expect(screen.getByText('of 2 employed')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`Counted up to today, ${fmtDate(TODAY)}; later days are shown but not counted`))).toBeInTheDocument();
    expect(screen.getByText(/Every 3 late marks in a month cost half a day of pay/)).toBeInTheDocument();
    // Christmas is shown ahead of time as a holiday, not as a day to be absent on.
    expect(screen.getByRole('button', { name: 'Friday 25 December: Holiday, Christmas' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thursday 31 December: Still to come' })).toBeInTheDocument();
    // Her own view has no way into anyone else's.
    expect(screen.queryByRole('tablist', { name: 'Attendance views' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save correction' })).not.toBeInTheDocument();
  });

  it('refuses a designer the day and month views by address', async () => {
    await openApp('/hr/attendance?view=day', 'u_anjali');
    expect(await screen.findByText('You do not have access to other people’s attendance')).toBeInTheDocument();
    closeApp();
    await openApp(`/hr/attendance?view=month&month=${LAST_MONTH}`, 'u_anjali');
    expect(await screen.findByText('You do not have access to other people’s attendance')).toBeInTheDocument();
    expect(currentView().attendance.every((a) => a.userId === 'u_anjali')).toBe(true);
  });
});

describe('a day, for the people the viewer may see', () => {
  it('shows a team lead herself and the people who report to her', async () => {
    await openApp('/hr/attendance?view=day', 'u_sneha');
    const table = await screen.findByRole('table');
    expect(names(table)).toEqual(['Anjali Nair', 'Liya Joseph', 'Sneha Krishnan']);
    // She sees, she does not correct.
    expect(screen.queryByRole('button', { name: /^Correct / })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Details for Anjali Nair' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
  });

  it('shows HR everyone: in, late by how much, not in yet, on leave, at home', async () => {
    const { user, url } = await openApp('/hr/attendance?view=day', 'u_divya');
    const table = await screen.findByRole('table');
    const active = tables().members.filter((m) => m.tenantId === SEED.reformTenantId && m.status === 'active');
    expect(bodyRows(table)).toHaveLength(active.length);
    expect(names(table)).not.toContain('Sharon Elias');
    expect(names(table)).not.toContain('Basil Navas');
    const today = marks().filter((a) => a.date === TODAY);
    const show = screen.getByRole('radiogroup', { name: 'Show' });
    const countOf = (label: RegExp) => Number(/(\d+)$/.exec(within(show).getByRole('radio', { name: label }).textContent ?? '')![1]);
    expect(countOf(/^Everyone/)).toBe(active.length);
    expect(countOf(/^In/)).toBe(today.length);
    expect(countOf(/^From home/)).toBe(today.filter((a) => a.mode === 'home').length);
    expect(countOf(/^Checked out/)).toBe(today.filter((a) => a.out).length);
    expect(within(rowOf(table, 'Shaan Mohammed')).getByText('On leave')).toBeInTheDocument();

    const v = currentView();
    const late = active.map((m) => ({ m, d: attendanceDays(v, m.userId, TODAY, TODAY, NOW)[0] })).filter((x) => x.d.late);
    expect(countOf(/^Late/)).toBe(late.length);
    for (const x of late) expect(within(rowOf(table, v.name(x.m.userId))).getByText(/^late by \d/)).toBeInTheDocument();

    // HR corrects anyone's day but her own.
    expect(screen.getByRole('button', { name: 'Correct Anjali Nair' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Details for Divya Menon' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Correct Divya Menon' })).not.toBeInTheDocument();

    await user.click(within(show).getByRole('radio', { name: /^Not in yet/ }));
    await waitFor(() => expect(url()).toContain('show=not_in'));
    const notIn = active.filter((m) => !today.some((a) => a.userId === m.userId) && attendanceDays(v, m.userId, TODAY, TODAY, NOW)[0].status === 'pending');
    await waitFor(() => expect(screen.queryAllByRole('row').length - 1).toBe(notIn.length));
    expect(notIn.map((m) => m.userId)).toContain('u_gokul');
  });

  it('shows accounts everyone, to read and export, with nothing to correct', async () => {
    const read = catchDownload();
    const { user } = await openApp('/hr/attendance?view=day', 'u_ramesh');
    const table = await screen.findByRole('table');
    expect(bodyRows(table).length).toBeGreaterThan(20);
    expect(screen.queryByRole('button', { name: /^Correct / })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    const csv = await read();
    expect(csv).toContain('Name,Employee code,Team,Date,Status,Check-in,Check-out');
    expect(csv).toMatch(new RegExp(`Shaan Mohammed,[^\\r\\n]*,${TODAY},On leave`));
  });

  it('opens a past day from the address, and says who had not checked out the day before', async () => {
    const missed = forgottenCheckOut();
    const name = currentViewAs('u_divya').name(missed.userId);
    await openApp(`/hr/attendance?view=day&date=${missed.date}`, 'u_divya');
    const table = await screen.findByRole('table');
    expect(within(rowOf(table, name)).getByText('No check-out')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Absent/ })).toBeInTheDocument();
    closeApp();

    // The next day they worked, the list still says so, until someone puts the time in.
    const next = marks()
      .filter((a) => a.userId === missed.userId && a.date > missed.date)
      .sort((a, b) => (a.date < b.date ? -1 : 1))[0];
    expect(next, 'they worked again after it').toBeTruthy();
    await openApp(`/hr/attendance?view=day&date=${next.date}`, 'u_divya');
    const later = await screen.findByRole('table');
    expect(within(rowOf(later, name)).getByText(new RegExp(`No check-out on ${fmtWeekdayDate(missed.date)}`))).toBeInTheDocument();
    expect(screen.getByText(/no check-out on the last day they worked/)).toBeInTheDocument();
  });
});

function currentViewAs(userId: string) {
  signInAs(userId);
  return currentView();
}

describe('correcting a day', () => {
  it('puts in a forgotten check-out, keeps what was recorded before, and says who corrected it', async () => {
    const missed = forgottenCheckOut();
    const name = currentViewAs('u_divya').name(missed.userId);
    const { user } = await openApp(`/hr/attendance?view=day&date=${missed.date}`, 'u_divya');
    await user.click(await screen.findByRole('button', { name: `Correct ${name}` }));
    const dialog = await screen.findByRole('dialog', { name: `${name} · ${fmtLong(missed.date)}` });
    expect(within(dialog).getByText('No check-out was recorded')).toBeInTheDocument();

    // No reason, no correction.
    setTime(within(dialog).getByLabelText(/Check-out time/), '18:35');
    await user.click(within(dialog).getByRole('button', { name: 'Save correction' }));
    expect(await within(dialog).findByText('Say why the record is being corrected.')).toBeInTheDocument();
    expect(markOf(missed.userId, missed.date)!.out).toBeNull();

    // A check-out before the check-in is refused by the action, in words.
    await user.type(within(dialog).getByLabelText(/Why it is being corrected/), 'Forgot to check out; the team lead confirmed the time');
    setTime(within(dialog).getByLabelText(/Check-out time/), '06:00');
    await user.click(within(dialog).getByRole('button', { name: 'Save correction' }));
    expect(await screen.findByText('The check-out must be after the check-in.')).toBeInTheDocument();
    expect(markOf(missed.userId, missed.date)!.out).toBeNull();

    setTime(within(dialog).getByLabelText(/Check-out time/), '18:35');
    await user.click(within(dialog).getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(markOf(missed.userId, missed.date)!.out).not.toBeNull());
    const fixed = markOf(missed.userId, missed.date)!;
    expect(timeOfTs(fixed.out!.at, TZ)).toBe('18:35');
    expect(fixed.in.at).toBe(missed.in.at);
    expect(fixed.regularised).toMatchObject({ by: 'u_divya', reason: 'Forgot to check out; the team lead confirmed the time', previousIn: missed.in.at, previousOut: null });
    // The person is told.
    expect(tables().notifications.some((n) => n.userId === missed.userId && /attendance .* was corrected/.test(n.title))).toBe(true);

    const table = await screen.findByRole('table');
    await waitFor(() => expect(within(rowOf(table, name)).getByText(fmtTime('18:35'))).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: `Correct ${name}` }));
    const again = await screen.findByRole('dialog', { name: `${name} · ${fmtLong(missed.date)}` });
    expect(within(again).getByText(/^Corrected by Divya Menon on /)).toBeInTheDocument();
    expect(within(again).getByText(new RegExp(`Before the correction: in at ${fmtTime(timeOfTs(missed.in.at, TZ))}, no check-out\\.`))).toBeInTheDocument();
  });

  it('marks a day nobody recorded, and removes a mark that was wrong', async () => {
    const v = currentViewAs('u_divya');
    const absent = v.activeMembers
      .filter((m) => m.userId !== 'u_divya')
      .flatMap((m) => attendanceDays(v, m.userId, `${LAST_MONTH}-01`, `${LAST_MONTH}-30`, NOW).map((d) => ({ m, d })))
      .find((x) => x.d.status === 'absent');
    expect(absent, 'the sample data has an absence last month').toBeTruthy();
    const { m, d } = absent!;
    const name = v.name(m.userId);
    const { user } = await openApp(`/hr/people/${m.userId}?tab=attendance&month=${LAST_MONTH}`, 'u_divya');
    await user.click(await screen.findByRole('button', { name: `${fmtLong(d.date)}: Absent` }));
    let dialog = await screen.findByRole('dialog', { name: `${name} · ${fmtLong(d.date)}` });
    setTime(within(dialog).getByLabelText(/Check-in time/), '09:35');
    setTime(within(dialog).getByLabelText(/Check-out time/), '18:30');
    await user.type(within(dialog).getByLabelText(/Why it is being corrected/), 'Was at a shoot all day; the phone was off');
    await user.click(within(dialog).getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(markOf(m.userId, d.date)).toBeTruthy());
    expect(markOf(m.userId, d.date)!.regularised).toMatchObject({ by: 'u_divya', previousIn: null, previousOut: null });
    const present = await screen.findByRole('button', { name: `${fmtLong(d.date)}: Present, Corrected` });

    await user.click(present);
    dialog = await screen.findByRole('dialog', { name: `${name} · ${fmtLong(d.date)}` });
    await user.click(within(dialog).getByRole('button', { name: 'Remove this mark' }));
    const ask = await screen.findByRole('dialog', { name: 'Remove this mark' });
    await user.type(within(ask).getByLabelText(/Why it is being removed/), 'Entered on the wrong person');
    await user.click(within(ask).getByRole('button', { name: 'Remove mark' }));
    await waitFor(() => expect(markOf(m.userId, d.date)).toBeUndefined());
    expect(await screen.findByRole('button', { name: `${fmtLong(d.date)}: Absent` })).toBeInTheDocument();
  });

  it('does not let HR correct her own day, and lets the founder correct anyone’s', async () => {
    const own = marks()
      .filter((a) => a.userId === 'u_divya' && a.date < TODAY)
      .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    const { user } = await openApp(`/hr/attendance?view=day&date=${own.date}`, 'u_divya');
    await user.click(await screen.findByRole('button', { name: 'Details for Divya Menon' }));
    const dialog = await screen.findByRole('dialog', { name: `Divya Menon · ${fmtLong(own.date)}` });
    expect(within(dialog).getByText('Someone else has to correct your own attendance.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Save correction' })).not.toBeInTheDocument();
    closeApp();

    await openApp(`/hr/attendance?view=day&date=${own.date}`, FOUNDER);
    expect(await screen.findByRole('button', { name: 'Correct Aisha Rahman' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Correct Divya Menon' })).toBeInTheDocument();
  });

  it('shows a team lead a correction made to her report’s day, without letting her make one', async () => {
    const fixed = marks().find((a) => a.userId === 'u_liya' && a.regularised)!;
    expect(fixed, 'the sample data has a corrected day for Liya').toBeTruthy();
    const { user } = await openApp(`/hr/people/u_liya?tab=attendance&month=${fixed.date.slice(0, 7)}`, 'u_sneha');
    await user.click(await screen.findByRole('button', { name: new RegExp(`^${fmtLong(fixed.date)}: Present,.*Corrected$`) }));
    const dialog = await screen.findByRole('dialog', { name: `Liya Joseph · ${fmtLong(fixed.date)}` });
    expect(within(dialog).getByText(/^Corrected by Divya Menon on /)).toBeInTheDocument();
    expect(within(dialog).getByText(/Forgot to check out: her team lead confirmed she left at 6:35 PM/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Before the correction: in at .*, no check-out\./)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Save correction' })).not.toBeInTheDocument();
  });
});

describe('a month, people by days', () => {
  it('reads last month right for a leaver, a holiday, a worked Sunday and a check-in from far away', async () => {
    const read = catchDownload();
    const { user } = await openApp(`/hr/attendance?view=month&month=${LAST_MONTH}`, 'u_divya');
    const table = await screen.findByRole('table', { name: 'Attendance for November 2026' });
    const rows = within(table).getAllByRole('row').slice(1);
    const who = rows.map((r) => within(r).getByRole('link').textContent);
    // Everyone who was here at some point in November: Sharon until she left, not Neha (joined in December), not Basil (invited).
    expect(who).toContain('Sharon Elias');
    expect(who).not.toContain('Neha Balan');
    expect(who).not.toContain('Basil Navas');
    const sharon = memberOf('u_sharon');
    const sharonRow = rows[who.indexOf('Sharon Elias')];
    expect(within(sharonRow).getByText(`Left ${fmtDate(sharon.leftOn!)}`)).toBeInTheDocument();
    expect(within(sharonRow).getByRole('button', { name: /Sharon Elias, Mon 30 Nov: After the last day/ }).textContent).toBe('');

    expect(screen.getByRole('button', { name: 'Anjali Nair, Fri 13 Nov: Holiday, Founders\' day (office closed)' })).toHaveTextContent('Ho');
    expect(screen.getByRole('button', { name: /^Shaan Mohammed, Sun 1 Nov: Worked on a weekly off/ })).toHaveTextContent('X');
    expect(screen.getByRole('button', { name: /^Anjali Nair, Sun 1 Nov: Weekly off$/ })).toBeInTheDocument();
    const far = marks().find((a) => a.userId === 'u_akhil' && a.in.distanceM === 2400)!;
    expect(screen.getByRole('button', { name: new RegExp(`^Akhil Ramesh, ${fmtWeekdayDate(far.date)}: .*Outside the office`) })).toBeInTheDocument();

    // The totals are the selector's, to the half day.
    const v = currentView();
    const { summary } = attendanceMonth(v, 'u_akhil', LAST_MONTH, NOW);
    const akhil = within(rows[who.indexOf('Akhil Ramesh')]).getAllByRole('cell').slice(-6).map((c) => Number(c.textContent));
    expect(akhil).toEqual([summary.present, summary.late, summary.leavePaid + summary.leaveUnpaid, summary.absent, summary.lop, summary.payableDays]);
    expect(summary.leaveUnpaid).toBe(2);
    expect(summary.lop).toBeGreaterThanOrEqual(2);
    expect(summary.payableDays).toBe(30 - summary.lop);
    const left = attendanceMonth(v, 'u_sharon', LAST_MONTH, NOW).summary;
    expect(left.employedDays).toBe(Number(sharon.leftOn!.slice(8)));

    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    const csv = await read();
    expect(csv.split('\r\n')[0]).toBe('Name,Employee code,Team,Month,Working days,Present,Half days,Late marks,Paid leave,Unpaid leave,Absent,Missed check-outs,Days from home,Extra days worked,Late penalty days,Loss of pay days,Days employed,Payable days');
    expect(csv).toContain(`Akhil Ramesh,${memberOf('u_akhil').hr.employeeCode},Sales,${LAST_MONTH},${summary.workingDays},${summary.present},${summary.halfDays},${summary.late},${summary.leavePaid},${summary.leaveUnpaid},${summary.absent},${summary.missedOut},${summary.wfh},${summary.extraDays},${summary.latePenalty},${summary.lop},${summary.employedDays},${summary.payableDays}`);
  });

  it('counts this month only up to today, and a joiner only from their first day', async () => {
    await openApp('/hr/attendance?view=month', 'u_divya');
    const table = await screen.findByRole('table', { name: 'Attendance for December 2026' });
    const rows = within(table).getAllByRole('row').slice(1);
    const who = rows.map((r) => within(r).getByRole('link').textContent);
    expect(who).toContain('Neha Balan');
    expect(who).not.toContain('Sharon Elias');
    const neha = rows[who.indexOf('Neha Balan')];
    expect(within(neha).getByText(`Joined ${fmtDate(memberOf('u_neha').joinedOn)}`)).toBeInTheDocument();
    expect(within(neha).getAllByRole('cell').slice(-1)[0]).toHaveTextContent(String(attendanceMonth(currentView(), 'u_neha', '2026-12', NOW).summary.payableDays));
    expect(screen.getByText(new RegExp(`Totals count up to today, ${fmtDate(TODAY)}\\.`))).toBeInTheDocument();
    expect(within(neha).getByRole('button', { name: 'Neha Balan, Thu 3 Dec: Still to come' }).textContent).toBe('');
    expect(within(neha).getByRole('button', { name: 'Neha Balan, Fri 25 Dec: Holiday, Christmas' })).toHaveTextContent('Ho');
  });

  it('shows a team lead her own team’s month, and links each person to their page', async () => {
    await openApp(`/hr/attendance?view=month&month=${LAST_MONTH}`, 'u_sneha');
    const table = await screen.findByRole('table', { name: 'Attendance for November 2026' });
    const links = within(table).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Anjali Nair', 'Liya Joseph', 'Sharon Elias', 'Sneha Krishnan']);
    expect(links[0]).toHaveAttribute('href', `/hr/people/u_anjali?tab=attendance&month=${LAST_MONTH}`);
  });
});

describe('days that are easy to get wrong', () => {
  it('reads half a day of leave, a late shift and a forgotten check-out in a person’s month', async () => {
    const v = currentViewAs('u_divya');
    const half = v.leaveRequests.find((r) => r.userId === 'u_faris' && r.half === 'first' && r.status === 'approved')!;
    await openApp(`/hr/people/u_faris?tab=attendance&month=${half.from.slice(0, 7)}`, 'u_divya');
    expect(await screen.findByRole('button', { name: new RegExp(`^${fmtLong(half.from)}: Half-day leave, Casual leave, first half`) })).toBeInTheDocument();
    const farisDay = attendanceDays(v, 'u_faris', half.from, half.from, NOW)[0];
    expect(farisDay).toMatchObject({ status: 'half_leave', presentDays: 0.5, leaveDays: 0.5, lop: 0 });
    closeApp();

    // The late shift starts at noon: coming in at ten to twelve is on time, not two hours late.
    const noon = attendanceDays(v, 'u_gokul', `${LAST_MONTH}-01`, `${LAST_MONTH}-30`, NOW).find((d) => d.status === 'present' && !d.late && !d.missedOut && d.mode === 'office' && d.inTime != null && d.inTime > '11:30' && !d.regularised)!;
    expect(noon, 'Gokul has an ordinary day last month').toBeTruthy();
    await openApp(`/hr/people/u_gokul?tab=attendance&month=${LAST_MONTH}`, 'u_divya');
    expect(await screen.findByRole('button', { name: `${fmtLong(noon.date)}: Present` })).toBeInTheDocument();
    closeApp();

    const missed = forgottenCheckOut();
    await openApp(`/hr/people/${missed.userId}?tab=attendance&month=${LAST_MONTH}`, 'u_divya');
    const cell = await screen.findByRole('button', { name: new RegExp(`^${fmtLong(missed.date)}: Present, .*No check-out`) });
    expect(within(cell).getByText(/no check-out$/)).toBeInTheDocument();
  });
});
