// @vitest-environment jsdom
/**
 * The newer parts of HR on screen: checking in from the sidebar, asking for a day to be
 * corrected and answering it, the payroll sheet, and the assets list.
 */
import { configure, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { attendanceMonth } from '@/data/select';
import { payLine } from '@/domain/payroll';
import { fmtDate } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { closeApp, currentView, freshData, installDom, NOW, openApp, SEED, signInAs, tables, TODAY } from '@/test/app';
import { markOf, memberOf, rowOf } from './testkit';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 60_000 });
beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const LONG = { timeout: 15_000 };
const HR = 'u_divya';
const nameOf = (userId: string) => tables().users.find((u) => u.id === userId)!.name;

describe('today’s check-in, in the sidebar', () => {
  it('is above the person’s name on every page: check in, then check out, then the day as recorded', async () => {
    const me = tables().members.find((m) => m.tenantId === SEED.reformTenantId && m.status === 'active' && m.userId !== SEED.ownerUserId && !markOf(m.userId, TODAY) && !tables().leaveRequests.some((r) => r.userId === m.userId && r.status === 'approved' && r.from <= TODAY && r.to >= TODAY))!.userId;
    const { user } = await openApp('/hr/people', me);
    const box = await screen.findByRole('region', { name: 'Today’s attendance' }, LONG);
    expect(within(box).getByTestId('checkin-state')).toHaveTextContent(/Not in yet|Not a working day/);
    expect(within(box).getByRole('link', { name: 'Attendance' })).toHaveAttribute('href', '/hr/attendance');

    await user.click(within(box).getByRole('button', { name: 'Check in' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Working from home' }));
    await waitFor(() => expect(markOf(me, TODAY)).toMatchObject({ mode: 'home', out: null }), { timeout: 6000 });
    await waitFor(() => expect(within(box).getByTestId('checkin-state')).toHaveTextContent('In at 11:30 AM · home'));

    await user.click(within(box).getByRole('button', { name: 'Check out' }));
    await waitFor(() => expect(markOf(me, TODAY)!.out).not.toBeNull(), { timeout: 6000 });
    await waitFor(() => expect(within(box).getByTestId('checkin-state')).toHaveTextContent('11:30 AM – 11:30 AM'));
    expect(within(box).queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('a day that is wrong', () => {
  it('its person asks for it to be corrected, and whoever looks after attendance approves it', async () => {
    const first = await openApp('/hr/attendance', 'u_anjali');
    await first.user.click(await screen.findByRole('button', { name: 'Ask for a correction' }, LONG));
    const dialog = await screen.findByRole('dialog', { name: 'Ask for a correction' });
    // The reason is asked for before anything is sent.
    await first.user.click(within(dialog).getByRole('button', { name: 'Ask for the correction' }));
    expect(await within(dialog).findByText('Say what happened on that day.')).toBeInTheDocument();
    await first.user.type(within(dialog).getByLabelText(/What happened/), 'Left at 6:30 after the shoot and forgot to check out');
    await first.user.click(within(dialog).getByRole('button', { name: 'Ask for the correction' }));
    expect(await screen.findByText('Sent. You are told when it is answered.')).toBeInTheDocument();
    const asked = tables().corrections.find((r) => r.userId === 'u_anjali')!;
    expect(asked).toMatchObject({ date: TODAY, status: 'pending' });
    const hers = await screen.findByLabelText('Corrections you asked for');
    expect(hers).toHaveTextContent('Waiting');
    expect(hers).toHaveTextContent('Left at 6:30 after the shoot and forgot to check out');
    closeApp();

    // HR finds it under Corrections, with what is recorded beside what is asked for.
    const second = await openApp('/hr/attendance?view=requests', HR);
    const table = await screen.findByRole('table', { name: 'Correction requests' }, LONG);
    const row = rowOf(table, nameOf('u_anjali'));
    expect(row).toHaveTextContent('Left at 6:30 after the shoot and forgot to check out');
    await second.user.click(within(row).getByRole('button', { name: `Approve ${nameOf('u_anjali')}’s correction for ${fmtDate(TODAY)}` }));
    expect(await screen.findByText('Approved: the day is corrected')).toBeInTheDocument();
    expect(tables().corrections.find((r) => r.id === asked.id)).toMatchObject({ status: 'approved', decidedBy: HR });
    expect(markOf('u_anjali', TODAY)!.regularised).toMatchObject({ by: HR });
    await waitFor(() => expect(rowOf(table, nameOf('u_anjali'))).toHaveTextContent('Approved'));
  });

  it('someone who does not correct attendance has no Corrections tab, and a typed address shows their own page', async () => {
    await openApp('/hr/attendance?view=requests', 'u_meera');
    expect(await screen.findByRole('tab', { name: /My attendance/ }, LONG)).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Corrections/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Correction requests' })).not.toBeInTheDocument();
  });
});

describe('payroll', () => {
  it('shows each person’s pay for the month from their attendance, and follows a salary that is changed', async () => {
    signInAs(SEED.ownerUserId);
    const v = currentView();
    const who = 'u_anjali';
    const expected = () => payLine(memberOf(who), '2026-12', attendanceMonth(currentView(), who, '2026-12', NOW).summary);
    const before = expected();
    expect(before.net).not.toBeNull();
    const { user } = await openApp('/hr/payroll', SEED.ownerUserId);
    const table = await screen.findByRole('table', { name: 'Payroll for December 2026' }, LONG);
    const people = v.members.filter((m) => m.status !== 'invited' && m.joinedOn <= '2026-12-31' && (!m.leftOn || m.leftOn >= '2026-12-01'));
    expect(table.querySelectorAll('tbody tr[data-person]').length).toBe(people.length + 1);
    const row = () => table.querySelector<HTMLElement>(`tr[data-person="${nameOf(who)}"]`)!;
    expect(row()).toHaveTextContent(fmtMoney(before.salary!, 'INR'));
    expect(row()).toHaveTextContent(fmtMoney(before.net!, 'INR'));
    expect(screen.getByText('December is still running')).toBeInTheDocument();

    await user.click(within(row()).getByRole('button', { name: `Change ${nameOf(who)}’s salary` }));
    const dialog = await screen.findByRole('dialog', { name: 'Monthly salary' });
    const field = within(dialog).getByLabelText(`${nameOf(who)}’s pay for a full month`);
    await user.clear(field);
    await user.type(field, '62000');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(memberOf(who).hr.salary).toEqual({ amount: 62000, currency: 'INR' }));
    const after = expected();
    expect(after.perDay).toBe(2000);
    await waitFor(() => expect(row()).toHaveTextContent(fmtMoney(after.net!, 'INR')));
    // The deduction is the days of pay lost at the new day's worth.
    expect(after.deduction).toBe(Math.round(2000 * after.lop));
  });

  it('is not opened by someone who does not see salaries', async () => {
    await openApp('/hr/payroll', 'u_anjali');
    expect(await screen.findByText('You do not have access to this page', {}, LONG)).toBeInTheDocument();
  });
});

describe('assets', () => {
  it('whoever manages people adds one with who has it, what it cost and its bill, and takes one off', async () => {
    const { user } = await openApp('/hr/assets', HR);
    expect(await screen.findByText('No assets yet', {}, LONG)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add asset' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an asset' });
    // A name is asked for, and a bill is a link.
    await user.type(within(dialog).getByLabelText(/Link to the bill/), 'the blue folder');
    await user.click(within(dialog).getByRole('button', { name: 'Add asset' }));
    expect(await within(dialog).findByText('Say what the asset is.')).toBeInTheDocument();
    expect(within(dialog).getByText('Paste the full link, starting with https://')).toBeInTheDocument();
    expect(tables().assets).toEqual([]);

    await user.type(within(dialog).getByLabelText(/What it is/), 'MacBook Air 13');
    await user.type(within(dialog).getByLabelText('Category'), 'Laptop');
    await user.click(within(dialog).getByLabelText(/Who has it/));
    await user.click(await screen.findByRole('option', { name: new RegExp(`^${nameOf('u_anjali')}`) }));
    await user.type(within(dialog).getByLabelText('Amount'), '94900');
    const link = within(dialog).getByLabelText(/Link to the bill/);
    await user.clear(link);
    await user.type(link, 'https://drive.example/bills/macbook.pdf');
    await user.click(within(dialog).getByRole('button', { name: 'Add asset' }));
    await waitFor(() => expect(tables().assets).toHaveLength(1));
    expect(tables().assets[0]).toMatchObject({ name: 'MacBook Air 13', category: 'Laptop', holderId: 'u_anjali', heldSince: TODAY, status: 'in_use', amount: 94900, billUrl: 'https://drive.example/bills/macbook.pdf' });

    const table = await screen.findByRole('table', { name: 'Assets' });
    const row = table.querySelector<HTMLElement>('tr[data-asset="MacBook Air 13"]')!;
    expect(row).toHaveTextContent(nameOf('u_anjali'));
    expect(row).toHaveTextContent('In use');
    expect(row).toHaveTextContent(fmtMoney(94900, 'INR'));
    expect(within(row).getByRole('link', { name: 'Open the bill for MacBook Air 13' })).toHaveAttribute('href', 'https://drive.example/bills/macbook.pdf');

    // Opened, it can be taken off the list.
    await user.click(within(row).getByText('MacBook Air 13'));
    const edit = await screen.findByRole('dialog', { name: 'Asset' });
    await user.click(within(edit).getByRole('button', { name: 'Remove' }));
    // It asks first, and says what Retired is for.
    expect(await screen.findByText('Remove MacBook Air 13 from the list?')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Remove' }).at(-1)!);
    await waitFor(() => expect(tables().assets).toEqual([]));
  });

  it('is not opened by anyone else', async () => {
    await openApp('/hr/assets', 'u_anjali');
    expect(await screen.findByText('You do not have access to this page', {}, LONG)).toBeInTheDocument();
  });
});
