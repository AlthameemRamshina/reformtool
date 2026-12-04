// @vitest-environment jsdom
/**
 * Leave in the real app: what a request costs before it is sent, the refusals, who decides
 * whose leave, what a decision does to the balance, cancelling, and what each role is
 * shown of other people's leave.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelLeave, decideLeave, requestLeave } from '@/data/actions';
import { leaveBalances } from '@/data/select';
import { fmtDate } from '@/lib/dates';
import { closeApp, currentView, freshData, installDom, openApp, SEED, signInAs, tables } from '@/test/app';
import { bodyRows, catchDownload, patient, pickDate, requestsOf, rowOf } from './testkit';

patient();
beforeAll(installDom);
beforeEach(freshData);
afterEach(() => {
  closeApp();
  vi.restoreAllMocks();
});

const FOUNDER = SEED.ownerUserId;
const CASUAL = 'lt_casual';
const page = () => document.body.textContent ?? '';
const tabNames = () => within(screen.getByRole('tablist', { name: 'Leave' })).getAllByRole('tab').map((t) => t.textContent);
const names = (table: HTMLElement) => bodyRows(table).map((r) => r.firstElementChild?.querySelector('a')?.getAttribute('aria-label'));

/** The view a person has. Only call it for the person the app is open as, or before it is opened. */
function viewOf(userId: string) {
  signInAs(userId);
  return currentView();
}
const balanceOf = (userId: string, typeId = CASUAL) => leaveBalances(viewOf(userId), userId).find((b) => b.typeId === typeId)!;
const pendingOf = (userId: string) => requestsOf(userId).find((r) => r.status === 'pending')!;
const span = (r: { from: string; to: string }) => (r.from === r.to ? fmtDate(r.from) : `${fmtDate(r.from)} to ${fmtDate(r.to)}`);

/** A row of the balances table as text: type, entitled, carried over, adjusted, taken, waiting, left. */
async function balanceRow(type: string, year = '2026'): Promise<string[]> {
  const table = await screen.findByRole('table', { name: `Leave balances for ${year}` });
  return within(rowOf(table, type))
    .getAllByRole('cell')
    .map((c) => c.textContent ?? '');
}
const requestRow = (dates: string) => screen.getByText(dates).closest('tr') as HTMLElement;

describe('my leave', () => {
  it('shows a designer her own balances and requests, and refuses her everyone else’s', async () => {
    const before = balanceOf('u_anjali');
    const { user, url } = await openApp('/hr/leave', 'u_anjali');
    const row = await balanceRow('Casual leave');
    expect(row.slice(1)).toEqual([String(before.entitled), '—', `−${Math.abs(before.adjusted)}`, String(before.taken), String(before.pending), String(before.left)]);
    expect(before.left).toBe(before.entitled + before.carried + before.adjusted - before.taken);
    expect(tabNames()).toEqual(['My leave', 'Who is away']);
    expect(screen.getByText(/One request is waiting on Sneha Krishnan\. Nobody approves their own leave\./)).toBeInTheDocument();
    // Her own requests, each with what happened to it.
    const mine = requestsOf('u_anjali');
    for (const r of mine) expect(screen.getByText(span(r))).toBeInTheDocument();
    expect(within(requestRow(span(pendingOf('u_anjali')))).getByText('Waiting for approval')).toBeInTheDocument();
    // Only her own rows reach her at all.
    expect(currentView().leaveRequests.every((r) => r.userId === 'u_anjali')).toBe(true);
    expect(currentView().leaveAdjustments.every((a) => a.userId === 'u_anjali')).toBe(true);

    await user.click(screen.getByRole('button', { name: 'The leave year before' }));
    await waitFor(() => expect(url()).toBe('/hr/leave?year=2025'));
    expect(await screen.findByRole('table', { name: 'Leave balances for 2025' })).toBeInTheDocument();
    closeApp();

    await openApp('/hr/leave?tab=approvals', 'u_anjali');
    expect(await screen.findByText('You do not have access to leave approvals')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument();
    closeApp();

    await openApp('/hr/leave?tab=balances', 'u_anjali');
    expect(await screen.findByText('You do not have access to other people’s leave balances')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /balances$/ })).not.toBeInTheDocument();
  });

  it('counts a request in working days, says what it leaves, and sends it to the manager', async () => {
    const before = balanceOf('u_anjali');
    const { user } = await openApp('/hr/leave', 'u_anjali');
    await balanceRow('Casual leave');
    await user.click(screen.getByRole('button', { name: 'Request leave' }));
    const dialog = await screen.findByRole('dialog', { name: 'Request leave' });
    expect(within(dialog).getByText('Goes to Sneha Krishnan to approve.')).toBeInTheDocument();

    // Thirteen dates, eleven working days: the Sunday and Christmas are not counted.
    await pickDate(user, within(dialog).getByLabelText(/^First day/), '2026-12-14');
    await pickDate(user, within(dialog).getByLabelText(/^Last day/), '2026-12-26');
    const cost = await within(dialog).findByRole('status', { name: 'What this request costs' });
    expect(cost).toHaveTextContent('This takes 11 days of working time.');
    expect(before.left).toBeLessThan(11);
    expect(cost).toHaveTextContent(`Casual leave 2026: ${before.left} left now, 0 after this.`);
    expect(cost).toHaveTextContent(`${11 - before.left} days are past the balance and will be loss of pay.`);

    // Three days fit inside what she has.
    await pickDate(user, within(dialog).getByLabelText(/^Last day/), '2026-12-16');
    await waitFor(() => expect(cost).toHaveTextContent('This takes 3 days of working time.'));
    expect(cost).toHaveTextContent(`Casual leave 2026: ${before.left} left now, ${before.left - 3} after this.`);
    expect(cost).toHaveTextContent('1 more is already waiting for approval.');
    expect(cost).not.toHaveTextContent('loss of pay');

    // It does not go without a reason.
    const count = tables().leaveRequests.length;
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }));
    expect(await within(dialog).findByText('Add a line about why.')).toBeInTheDocument();
    expect(tables().leaveRequests.length).toBe(count);

    await user.type(within(dialog).getByLabelText(/^Reason/), 'Going home for a wedding');
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Leave requested')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Request leave' })).not.toBeInTheDocument());

    const made = requestsOf('u_anjali').find((r) => r.from === '2026-12-14')!;
    expect(made).toMatchObject({ to: '2026-12-16', half: null, typeId: CASUAL, status: 'pending', reason: 'Going home for a wedding', decidedBy: null });
    expect(within(requestRow('14 Dec 2026 to 16 Dec 2026')).getByText('Waiting for approval')).toBeInTheDocument();
    // Waiting days show, and do not come off the balance until someone approves them.
    const row = await balanceRow('Casual leave');
    expect(row[5]).toBe('4');
    expect(row[6]).toBe(String(before.left));
    // Her manager is told.
    expect(tables().notifications.some((n) => n.userId === 'u_sneha' && n.title === 'Anjali Nair asked for leave' && n.at >= made.createdAt)).toBe(true);
  });

  it('says why a request cannot be made, while it is being filled in', async () => {
    const before = balanceOf('u_anjali');
    const waiting = pendingOf('u_anjali');
    const { user } = await openApp('/hr/leave', 'u_anjali');
    await balanceRow('Casual leave');
    await user.click(screen.getByRole('button', { name: 'Request leave' }));
    const dialog = await screen.findByRole('dialog', { name: 'Request leave' });
    const send = within(dialog).getByRole('button', { name: 'Send request' });

    // The day she has already asked for.
    await pickDate(user, within(dialog).getByLabelText(/^First day/), waiting.from);
    expect(await within(dialog).findByText('This cannot be requested as it is')).toBeInTheDocument();
    expect(within(dialog).getByText(`This overlaps a request for ${fmtDate(waiting.from)} that is pending.`)).toBeInTheDocument();
    expect(send).toBeDisabled();
    await expect(requestLeave({ typeId: CASUAL, from: waiting.from, to: waiting.from, reason: 'Personal' })).rejects.toThrow(/overlaps a request/);

    // A Sunday, then a holiday: nothing to take leave from.
    await pickDate(user, within(dialog).getByLabelText(/^First day/), '2026-12-06');
    expect(await within(dialog).findByText('Those dates are all holidays or weekly offs, so no leave is needed.')).toBeInTheDocument();
    await pickDate(user, within(dialog).getByLabelText(/^First day/), '2026-12-25');
    expect(within(dialog).getByText('Those dates are all holidays or weekly offs, so no leave is needed.')).toBeInTheDocument();
    expect(send).toBeDisabled();

    // Earned leave is not given in halves; casual leave is.
    await user.selectOptions(within(dialog).getByLabelText(/^Leave type/), 'lt_earned');
    await user.click(within(dialog).getByRole('radio', { name: 'Half a day' }));
    await pickDate(user, within(dialog).getByLabelText(/^Date/), '2026-12-08');
    expect(await within(dialog).findByText('Earned leave cannot be taken as a half day.')).toBeInTheDocument();
    expect(send).toBeDisabled();
    await user.selectOptions(within(dialog).getByLabelText(/^Leave type/), CASUAL);
    await user.click(within(dialog).getByRole('radio', { name: 'Second half' }));
    const cost = await within(dialog).findByRole('status', { name: 'What this request costs' });
    expect(cost).toHaveTextContent('This takes half a day of working time.');
    expect(cost).toHaveTextContent(`Casual leave 2026: ${before.left} left now, ${before.left - 0.5} after this.`);
    expect(send).toBeEnabled();

    await user.type(within(dialog).getByLabelText(/^Reason/), 'Bank work');
    await user.click(send);
    expect(await screen.findByText('Leave requested')).toBeInTheDocument();
    expect(requestsOf('u_anjali').find((r) => r.from === '2026-12-08')).toMatchObject({ to: '2026-12-08', half: 'second', status: 'pending' });
    await waitFor(() => expect(screen.getByText('8 Dec 2026, second half')).toBeInTheDocument());
    expect((await balanceRow('Casual leave'))[5]).toBe('1.5');
  });

  it('withdraws a request that is waiting, and cancels approved leave that has not begun', async () => {
    const waiting = pendingOf('u_anjali');
    const { user } = await openApp('/hr/leave', 'u_anjali');
    expect((await balanceRow('Casual leave'))[5]).toBe('1');
    await user.click(screen.getByRole('button', { name: `Withdraw: ${fmtDate(waiting.from)}` }));
    const ask = await screen.findByRole('dialog', { name: 'Withdraw this request?' });
    await user.click(within(ask).getByRole('button', { name: 'Keep it' }));
    expect(tables().leaveRequests.find((r) => r.id === waiting.id)?.status).toBe('pending');

    await user.click(screen.getByRole('button', { name: `Withdraw: ${fmtDate(waiting.from)}` }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Withdraw this request?' })).getByRole('button', { name: 'Withdraw' }));
    expect(await screen.findByText('Request withdrawn')).toBeInTheDocument();
    expect(tables().leaveRequests.find((r) => r.id === waiting.id)?.status).toBe('cancelled');
    await waitFor(() => expect(within(requestRow(fmtDate(waiting.from))).getByText('Cancelled')).toBeInTheDocument());
    expect((await balanceRow('Casual leave'))[5]).toBe('—');
    expect(screen.queryByText(/waiting on Sneha Krishnan/)).not.toBeInTheDocument();
    closeApp();

    // Fida's day next week is approved: cancelling it gives the day back.
    const before = balanceOf('u_fida');
    const booked = requestsOf('u_fida').find((r) => r.status === 'approved' && r.from > currentView().today)!;
    const fida = await openApp('/hr/leave', 'u_fida');
    expect((await balanceRow('Casual leave'))[6]).toBe(String(before.left));
    await fida.user.click(screen.getByRole('button', { name: `Cancel leave: ${fmtDate(booked.from)}` }));
    await fida.user.click(within(await screen.findByRole('dialog', { name: 'Cancel this leave?' })).getByRole('button', { name: 'Cancel leave' }));
    expect(await screen.findByText('Leave cancelled')).toBeInTheDocument();
    expect(tables().leaveRequests.find((r) => r.id === booked.id)?.status).toBe('cancelled');
    await waitFor(async () => expect((await balanceRow('Casual leave'))[6]).toBe(String(before.left + 1)));
    expect(balanceOf('u_fida').taken).toBe(before.taken - 1);
  });

  it('does not let someone cancel leave they are already on', async () => {
    const view = viewOf('u_shaan');
    const running = requestsOf('u_shaan').find((r) => r.status === 'approved' && r.from <= view.today && r.to >= view.today)!;
    expect(running, 'Shaan is on leave today').toBeTruthy();
    await openApp('/hr/leave', 'u_shaan');
    await balanceRow('Earned leave');
    const row = requestRow(span(running));
    expect(within(row).getByText('Started')).toBeInTheDocument();
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    await expect(cancelLeave(running.id)).rejects.toThrow('This leave has started. Ask whoever approved it to cancel it.');
    expect(tables().leaveRequests.find((r) => r.id === running.id)?.status).toBe('approved');
  });
});

describe('deciding leave', () => {
  it('gives a team lead her reports’ requests to decide, and never her own', async () => {
    const before = balanceOf('u_anjali');
    const waiting = pendingOf('u_anjali');
    // She asks for a day herself: it goes to her manager, not into her own queue.
    signInAs('u_sneha');
    const own = await requestLeave({ typeId: CASUAL, from: '2026-12-21', to: '2026-12-21', reason: 'Personal' });

    const { user } = await openApp('/hr/leave?tab=approvals', 'u_sneha');
    const list = await screen.findByRole('list', { name: 'Requests waiting on you' });
    const cards = within(list).getAllByRole('listitem');
    expect(cards.map((c) => c.getAttribute('aria-label'))).toEqual([`Anjali Nair: ${fmtDate(waiting.from)}`]);
    expect(screen.getByRole('tab', { name: /Approvals/ })).toHaveTextContent('1');
    expect(screen.getByText(/Your own request \(21 Dec 2026\) waits on Meera Thomas\. Nobody approves their own leave\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve Sneha Krishnan’s leave' })).not.toBeInTheDocument();
    await expect(decideLeave(own.id, 'approved')).rejects.toThrow('Nobody decides their own leave.');
    expect(tables().leaveRequests.find((r) => r.id === own.id)?.status).toBe('pending');

    // What approving it would leave her, and who else is away, are on the card.
    expect(cards[0]).toHaveTextContent('Personal');
    expect(cards[0]).toHaveTextContent(`Casual leave 2026: ${before.left} left now, ${before.left - 1} after this.`);
    expect(cards[0]).toHaveTextContent(/Also away on their team then: |Nobody else on their team is away then\./);

    await user.click(within(cards[0]).getByRole('button', { name: 'Approve Anjali Nair’s leave' }));
    const ask = await screen.findByRole('dialog', { name: 'Approve Anjali Nair’s leave' });
    await user.type(within(ask).getByLabelText(/A note for them/), 'Enjoy the day');
    await user.click(within(ask).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Leave approved')).toBeInTheDocument();
    expect(tables().leaveRequests.find((r) => r.id === waiting.id)).toMatchObject({ status: 'approved', decidedBy: 'u_sneha', decisionNote: 'Enjoy the day' });
    expect(await screen.findByText('Nothing is waiting on you')).toBeInTheDocument();
    expect(screen.getByText('Approved by Sneha Krishnan: Enjoy the day')).toBeInTheDocument();
    expect(tables().notifications.some((n) => n.userId === 'u_anjali' && n.title === 'Your leave was approved')).toBe(true);
    closeApp();

    // The same team lead sees her team's balances and nobody else's.
    await openApp('/hr/leave?tab=balances', 'u_sneha');
    const table = await screen.findByRole('table');
    expect(names(table)).toEqual(['Anjali Nair', 'Liya Joseph', 'Sneha Krishnan']);
    expect(screen.getByRole('button', { name: 'Open Anjali Nair’s balances' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Adjust/ })).not.toBeInTheDocument();
    closeApp();

    // Anjali's balance afterwards: the day is taken, nothing is waiting.
    await openApp('/hr/leave', 'u_anjali');
    const row = await balanceRow('Casual leave');
    expect(row.slice(4)).toEqual([String(before.taken + 1), '—', String(before.left - 1)]);
    expect(within(requestRow(fmtDate(waiting.from))).getByText('Approved')).toBeInTheDocument();
    expect(within(requestRow(fmtDate(waiting.from))).getByText('Approved by Sneha Krishnan: Enjoy the day')).toBeInTheDocument();
  });

  it('asks HR for a reason before a request is declined', async () => {
    const dev = viewOf('u_divya').name('u_dev');
    const waiting = pendingOf('u_dev');
    const before = balanceOf('u_dev');
    const { user } = await openApp('/hr/leave?tab=approvals', 'u_divya');
    const list = await screen.findByRole('list', { name: 'Requests waiting on you' });
    const queued = tables().leaveRequests.filter((r) => r.tenantId === SEED.reformTenantId && r.status === 'pending' && r.userId !== 'u_divya').length;
    expect(within(list).getAllByRole('listitem')).toHaveLength(queued);
    expect(queued).toBeGreaterThan(1);

    await user.click(screen.getByRole('button', { name: `Decline ${dev}’s leave` }));
    const ask = await screen.findByRole('dialog', { name: `Decline ${dev}’s leave` });
    await user.click(within(ask).getByRole('button', { name: 'Decline' }));
    expect(await within(ask).findByText('This cannot be left empty.')).toBeInTheDocument();
    expect(tables().leaveRequests.find((r) => r.id === waiting.id)?.status).toBe('pending');

    await user.type(within(ask).getByLabelText(/Why it is declined/), 'Two shoots that week');
    await user.click(within(ask).getByRole('button', { name: 'Decline' }));
    expect(await screen.findByText('Leave declined')).toBeInTheDocument();
    expect(tables().leaveRequests.find((r) => r.id === waiting.id)).toMatchObject({ status: 'declined', decidedBy: 'u_divya', decisionNote: 'Two shoots that week' });
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Requests waiting on you' })).getAllByRole('listitem')).toHaveLength(queued - 1));
    expect(screen.getByText('Declined by Divya Menon: Two shoots that week')).toBeInTheDocument();
    // A declined request costs nothing.
    const after = balanceOf('u_dev');
    expect([after.left, after.taken, after.pending]).toEqual([before.left, before.taken, before.pending - 2]);
  });

  it('lets HR ask for leave on someone’s behalf from their page', async () => {
    const { user } = await openApp('/hr/people/u_liya', 'u_divya');
    await screen.findByRole('heading', { name: 'Liya Joseph', level: 2 });
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Request leave for them' }));
    const dialog = await screen.findByRole('dialog', { name: 'Request leave' });
    expect(within(dialog).getByText('Goes to Sneha Krishnan to approve.')).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText(/^Leave type/), 'lt_sick');
    await pickDate(user, within(dialog).getByLabelText(/^First day/), '2026-12-03');
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Called in unwell');
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Leave requested for Liya Joseph')).toBeInTheDocument();
    expect(requestsOf('u_liya').find((r) => r.from === '2026-12-03')).toMatchObject({ typeId: 'lt_sick', status: 'pending', reason: 'Called in unwell' });
  });
});

describe('who is away', () => {
  it('tells a designer who is away and when, and not why', async () => {
    await openApp('/hr/leave?tab=calendar', 'u_anjali');
    expect(await screen.findByText('Away in December 2026')).toBeInTheDocument();
    const table = screen.getByRole('table');
    const fida = requestsOf('u_fida').find((r) => r.status === 'approved')!;
    const fidaName = currentView().name('u_fida');
    expect(names(table)).toEqual(expect.arrayContaining([fidaName, 'Sneha Krishnan', 'Shaan Mohammed']));
    expect(within(rowOf(table, fidaName)).getByText(fmtDate(fida.from))).toBeInTheDocument();
    expect(within(rowOf(table, 'Sneha Krishnan')).getByText('10 Dec 2026 to 12 Dec 2026')).toBeInTheDocument();
    // No reasons, no leave types, for anyone but herself.
    expect(page()).not.toContain(fida.reason);
    expect(page()).not.toContain('Family trip');
    expect(page()).not.toContain('Passport office');
    expect(page()).not.toMatch(/Earned leave|Casual leave/);
    // Her own request that is still waiting shows; other people's do not.
    expect(screen.getByRole('link', { name: 'Anjali · asked' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Dev · asked/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Kiran · half' })).toBeInTheDocument();
  });

  it('shows a team lead the reasons on her own team only, and HR all of them', async () => {
    const lead = await openApp('/hr/leave?tab=calendar', 'u_sneha');
    expect(await screen.findByText('Away in December 2026')).toBeInTheDocument();
    let table = screen.getByRole('table');
    expect(within(rowOf(table, 'Sneha Krishnan')).getByText('Earned leave: Family trip')).toBeInTheDocument();
    expect(within(rowOf(table, 'Shaan Mohammed')).getByText('Not visible to your role')).toBeInTheDocument();
    expect(page()).not.toContain('Cousin’s wedding');
    // A week at a time.
    await lead.user.click(screen.getByRole('radio', { name: 'Week' }));
    await waitFor(() => expect(lead.url()).toBe('/hr/leave?tab=calendar&span=week'));
    expect(await screen.findByText('Away this week')).toBeInTheDocument();
    expect(names(screen.getByRole('table'))).toContain('Shaan Mohammed');
    expect(names(screen.getByRole('table'))).not.toContain('Sneha Krishnan');
    closeApp();

    await openApp('/hr/leave?tab=calendar', 'u_divya');
    expect(await screen.findByText('Away in December 2026')).toBeInTheDocument();
    table = screen.getByRole('table');
    expect(within(rowOf(table, 'Shaan Mohammed')).getByText('Earned leave: Cousin’s wedding')).toBeInTheDocument();
    expect(within(rowOf(table, 'Sneha Krishnan')).getByText('Earned leave: Family trip')).toBeInTheDocument();
    expect(screen.queryByText('Not visible to your role')).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Dev · asked' }).length).toBe(2);
  });

  it('says so when nobody is away', async () => {
    await openApp('/hr/leave?tab=calendar&month=2027-03', FOUNDER);
    expect(await screen.findByText('Away in March 2027')).toBeInTheDocument();
    expect(screen.getByText('Nobody has approved leave in this period')).toBeInTheDocument();
  });
});

describe('everyone’s balances', () => {
  it('lets HR adjust a balance with a reason, and take the adjustment off again', async () => {
    const before = balanceOf('u_anjali');
    const { user } = await openApp('/hr/leave?tab=balances', 'u_divya');
    const table = await screen.findByRole('table');
    const active = tables().members.filter((m) => m.tenantId === SEED.reformTenantId && m.status === 'active').length;
    expect(bodyRows(table)).toHaveLength(active);
    expect(rowOf(table, 'Anjali Nair')).toHaveTextContent(`${before.left} left`);
    expect(rowOf(table, 'Anjali Nair')).toHaveTextContent('1 waiting');

    await user.click(screen.getByRole('button', { name: 'Adjust Anjali Nair’s balances' }));
    const dialog = await screen.findByRole('dialog', { name: 'Anjali Nair’s leave balances' });
    expect(within(dialog).getAllByText('Leave taken before the workspace was set up').length).toBeGreaterThan(0);

    // Nothing is saved without a number and a reason.
    const count = tables().leaveAdjustments.length;
    await user.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
    expect(await within(dialog).findByText('Enter how many days, in halves.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Days/), '1.5');
    await user.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
    expect(await within(dialog).findByText('Say what the adjustment is for.')).toBeInTheDocument();
    expect(tables().leaveAdjustments.length).toBe(count);

    await user.type(within(dialog).getByLabelText(/^What it is for/), 'Worked two half Sundays in November');
    await user.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
    expect(await screen.findByText('Balance adjusted')).toBeInTheDocument();
    const added = tables().leaveAdjustments.find((a) => a.reason === 'Worked two half Sundays in November')!;
    expect(added).toMatchObject({ userId: 'u_anjali', typeId: CASUAL, days: 1.5, by: 'u_divya' });
    const inDialog = () =>
      within(rowOf(within(dialog).getByRole('table', { name: 'Leave balances for 2026' }), 'Casual leave'))
        .getAllByRole('cell')
        .map((c) => c.textContent);
    await waitFor(() => expect(inDialog()[6]).toBe(String(before.left + 1.5)));

    // Taking days away is the same form, the other way.
    await user.click(within(dialog).getByRole('radio', { name: 'Take away' }));
    await user.type(within(dialog).getByLabelText(/^Days/), '1');
    await user.type(within(dialog).getByLabelText(/^What it is for/), 'Counted twice');
    await user.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
    await waitFor(() => expect(tables().leaveAdjustments.find((a) => a.reason === 'Counted twice')).toMatchObject({ userId: 'u_anjali', days: -1 }));
    await waitFor(() => expect(inDialog()[6]).toBe(String(before.left + 0.5)));

    await user.click(within(dialog).getByRole('button', { name: 'Remove the adjustment of +1.5 Casual leave' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Remove this adjustment?' })).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Adjustment removed')).toBeInTheDocument();
    expect(tables().leaveAdjustments.some((a) => a.id === added.id)).toBe(false);
    await waitFor(() => expect(inDialog()[6]).toBe(String(before.left - 1)));

    // The list behind the dialog has moved with it.
    await user.click(within(dialog).getAllByRole('button', { name: 'Close' }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(rowOf(screen.getByRole('table'), 'Anjali Nair')).toHaveTextContent(`${before.left - 1} left`);
    expect(balanceOf('u_anjali').adjusted).toBe(before.adjusted - 1);
  });

  it('exports the balances HR is looking at', async () => {
    const b = balanceOf('u_anjali');
    const { user, url } = await openApp('/hr/leave?tab=balances', 'u_divya');
    await screen.findByRole('table');
    await user.type(screen.getByPlaceholderText('Search a person'), 'Anjali');
    await waitFor(() => expect(bodyRows(screen.getByRole('table'))).toHaveLength(1));
    expect(url()).toContain('q=Anjali');
    const read = catchDownload();
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    const lines = (await read()).replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
    expect(lines[0]).toBe('Name,Employee code,Team,Leave year,Leave type,Entitled,Carried over,Adjusted,Taken,Waiting,Left');
    expect(lines.slice(1).every((l) => l.startsWith('Anjali Nair,'))).toBe(true);
    const casual = lines.find((l) => l.includes(',Casual leave,'))!;
    expect(casual).toMatch(new RegExp(`^Anjali Nair,RM-\\d+,.*,2026,Casual leave,${b.entitled},${b.carried},${b.adjusted},${b.taken},${b.pending},${b.left}$`));

    await user.clear(screen.getByPlaceholderText('Search a person'));
    await user.type(screen.getByPlaceholderText('Search a person'), 'zzzz');
    expect(await screen.findByText('Nobody matches these filters')).toBeInTheDocument();
  });

  it('shows accounts everyone’s balances to read, with nothing to decide or adjust', async () => {
    const { user } = await openApp('/hr/leave?tab=balances', 'u_ramesh');
    await screen.findByRole('table');
    expect(tabNames()).toEqual(['My leave', 'Who is away', 'Balances']);
    expect(screen.queryByRole('button', { name: /^Adjust/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open Anjali Nair’s balances' }));
    const dialog = await screen.findByRole('dialog', { name: 'Anjali Nair’s leave balances' });
    expect(within(dialog).getByRole('table', { name: 'Leave balances for 2026' })).toBeInTheDocument();
    expect(within(dialog).queryByText('Adjust a balance')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /^Remove the adjustment/ })).not.toBeInTheDocument();
    closeApp();

    await openApp('/hr/leave?tab=approvals', 'u_ramesh');
    expect(await screen.findByText('You do not have access to leave approvals')).toBeInTheDocument();
  });

  it('gives the founder every request to decide but her own', async () => {
    await openApp('/hr/leave?tab=approvals', FOUNDER);
    const list = await screen.findByRole('list', { name: 'Requests waiting on you' });
    const queued = tables().leaveRequests.filter((r) => r.tenantId === SEED.reformTenantId && r.status === 'pending' && r.userId !== FOUNDER).length;
    expect(within(list).getAllByRole('listitem')).toHaveLength(queued);
    expect(tabNames().map((t) => t?.replace(/\d+$/, ''))).toEqual(['My leave', 'Approvals', 'Who is away', 'Balances']);
  });
});
