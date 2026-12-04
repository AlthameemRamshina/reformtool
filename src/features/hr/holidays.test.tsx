// @vitest-environment jsdom
/**
 * The holiday calendar in the real app: open to everyone to read, changed only by whoever
 * holds the attendance and leave settings, and honest about what a new holiday lands on.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveHoliday } from '@/data/actions';
import { leaveBalances } from '@/data/select';
import { fmtDate } from '@/lib/dates';
import { closeApp, currentView, freshData, installDom, openApp, SEED, signInAs, tables } from '@/test/app';
import { bodyRows, patient, pickDate, requestsOf, rowOf } from './testkit';

patient();
beforeAll(installDom);
beforeEach(freshData);
afterEach(() => {
  closeApp();
  vi.restoreAllMocks();
});

const holidays = () => tables().holidays.filter((h) => h.tenantId === SEED.reformTenantId);
const on = (date: string) => holidays().find((h) => h.date === date);
const monthRow = (month: string) =>
  within(rowOf(screen.getByRole('table', { name: 'Working days by month in 2026' }), month))
    .getAllByRole('cell')
    .map((c) => c.textContent);

describe('the holiday calendar', () => {
  it('shows everyone the year, what is coming first, and what each holiday takes out', async () => {
    const xmas = on('2026-12-25')!;
    const year = holidays().filter((h) => h.date.startsWith('2026-'));
    await openApp('/hr/holidays', 'u_anjali');
    const table = await screen.findByRole('table', { name: 'Holidays in 2026' });
    expect(screen.getByText(new RegExp(`^2026 · ${year.length} holidays, \\d+ on working days$`))).toBeInTheDocument();

    const row = rowOf(table, '25 Dec 2026');
    expect(row).toHaveTextContent(xmas.name);
    expect(row).toHaveTextContent('Friday');
    expect(row).toHaveTextContent('Takes out a working day');
    expect(row).toHaveTextContent('In 23 days');
    // What is still to come is listed before what has passed.
    const dates = bodyRows(table).map((r) => r.firstElementChild?.textContent ?? '');
    expect(dates[0]).toBe('25 Dec 2026');
    const past = year.filter((h) => h.date < '2026-12-02').sort((a, b) => (a.date < b.date ? 1 : -1));
    expect(dates.filter((d) => /^\d/.test(d)).slice(1)).toEqual(past.map((h) => fmtDate(h.date)));
    expect(rowOf(table, fmtDate(past[0].date))).toHaveTextContent(/days ago$/);

    // December has 27 working days on the default shift, less Christmas.
    expect(monthRow('December').slice(1)).toEqual(['−1', '26']);
    expect(monthRow('September').slice(1)).toEqual(['—', '26']);

    // Reading is all a designer gets.
    expect(screen.queryByRole('button', { name: 'Add a holiday' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `Edit ${xmas.name}` })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `Remove ${xmas.name}` })).not.toBeInTheDocument();
    const count = holidays().length;
    await expect(saveHoliday({ date: '2026-12-31', name: 'Year end' })).rejects.toThrow();
    expect(holidays().length).toBe(count);
  });

  it('turns to another year, and says so when a year has none', async () => {
    const { user, url } = await openApp('/hr/holidays?year=2027', 'u_anjali');
    const table = await screen.findByRole('table', { name: 'Holidays in 2027' });
    const row = rowOf(table, '26 Jan 2027');
    expect(row).toHaveTextContent(on('2027-01-26')!.name);
    expect(row).toHaveTextContent('Tuesday');

    await user.click(screen.getByRole('button', { name: 'The year after' }));
    await waitFor(() => expect(url()).toBe('/hr/holidays?year=2028'));
    expect(await screen.findByText('No holidays are set for 2028')).toBeInTheDocument();
    expect(screen.getByText('Whoever manages attendance adds the year’s holidays here.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'This year' }));
    await waitFor(() => expect(url()).toBe('/hr/holidays'));
    expect(await screen.findByRole('table', { name: 'Holidays in 2026' })).toBeInTheDocument();
  });

  it('warns HR that a new holiday lands on approved leave, and gives that day back', async () => {
    const booked = requestsOf('u_fida').find((r) => r.status === 'approved' && r.from === r.to && r.from > '2026-12-02')!;
    signInAs('u_divya');
    const before = leaveBalances(currentView(), 'u_fida').find((b) => b.typeId === booked.typeId)!;
    const awayThen = currentView().activeMembers.filter((m) => currentView().away.get(m.userId)?.has(booked.from)).length;
    expect(awayThen).toBeGreaterThan(0);

    const { user } = await openApp('/hr/holidays', 'u_divya');
    await screen.findByRole('table', { name: 'Holidays in 2026' });
    await user.click(screen.getByRole('button', { name: 'Add a holiday' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a holiday' });

    // Neither field may be left out.
    await user.click(within(dialog).getByRole('button', { name: 'Add holiday' }));
    expect(await within(dialog).findByText('Choose the date.')).toBeInTheDocument();
    expect(within(dialog).getByText('Name the holiday.')).toBeInTheDocument();

    await pickDate(user, within(dialog).getByLabelText(/^Date/), booked.from);
    expect(await within(dialog).findByText('This day already has work or leave on it')).toBeInTheDocument();
    expect(dialog).toHaveTextContent(awayThen === 1 ? '1 person has approved leave that day; it stops counting against their balance.' : `${awayThen} people have approved leave that day; it stops counting against their balance.`);

    await user.type(within(dialog).getByLabelText(/^Name/), 'Office anniversary');
    await user.click(within(dialog).getByRole('button', { name: 'Add holiday' }));
    expect(await screen.findByText('Holiday added')).toBeInTheDocument();
    expect(on(booked.from)).toMatchObject({ name: 'Office anniversary' });
    const table = await screen.findByRole('table', { name: 'Holidays in 2026' });
    await waitFor(() => expect(rowOf(table, fmtDate(booked.from))).toHaveTextContent('Office anniversary'));
    expect(monthRow('December').slice(1)).toEqual(['−2', '25']);

    // Her approved day no longer costs her anything, and she is no longer "away" on it.
    const after = leaveBalances(currentView(), 'u_fida').find((b) => b.typeId === booked.typeId)!;
    expect([after.taken, after.left]).toEqual([before.taken - 1, before.left + 1]);
    expect(currentView().away.get('u_fida')?.has(booked.from) ?? false).toBe(false);
  });

  it('refuses a second holiday on the same date, and says when the date is a weekly off', async () => {
    const xmas = on('2026-12-25')!;
    const { user } = await openApp('/hr/holidays', 'u_divya');
    await screen.findByRole('table', { name: 'Holidays in 2026' });
    await user.click(screen.getByRole('button', { name: 'Add a holiday' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a holiday' });
    await user.type(within(dialog).getByLabelText(/^Name/), 'Winter break');

    await pickDate(user, within(dialog).getByLabelText(/^Date/), '2026-12-25');
    expect(await within(dialog).findByText(`${xmas.name} is already on that date.`)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Add holiday' })).toBeDisabled();
    await expect(saveHoliday({ date: '2026-12-25', name: 'Winter break' })).rejects.toThrow(`${xmas.name} is already on that date.`);

    await pickDate(user, within(dialog).getByLabelText(/^Date/), '2026-12-27');
    expect(await within(dialog).findByText(/That is a Sunday, a weekly off on the default shift/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/is already on that date/)).not.toBeInTheDocument();
    const count = holidays().length;
    await user.click(within(dialog).getByRole('button', { name: 'Add holiday' }));
    expect(await screen.findByText('Holiday added')).toBeInTheDocument();
    expect(holidays().length).toBe(count + 1);
    const table = await screen.findByRole('table', { name: 'Holidays in 2026' });
    await waitFor(() => expect(rowOf(table, '27 Dec 2026')).toHaveTextContent('Falls on a weekly off'));
    // A holiday on a Sunday takes no working day out of the month.
    expect(monthRow('December').slice(1)).toEqual(['−1', '26']);
  });

  it('lets HR rename a holiday and remove it', async () => {
    const xmas = on('2026-12-25')!;
    const { user } = await openApp('/hr/holidays', 'u_divya');
    await screen.findByRole('table', { name: 'Holidays in 2026' });
    await user.click(screen.getByRole('button', { name: `Edit ${xmas.name}` }));
    const dialog = await screen.findByRole('dialog', { name: `Edit ${xmas.name}` });
    // Its own date is not a clash with itself.
    expect(within(dialog).queryByText(/is already on that date/)).not.toBeInTheDocument();
    const name = within(dialog).getByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, 'Christmas Day');
    await user.click(within(dialog).getByRole('button', { name: 'Save holiday' }));
    expect(await screen.findByText('Holiday saved')).toBeInTheDocument();
    expect(on('2026-12-25')).toMatchObject({ id: xmas.id, name: 'Christmas Day' });
    const table = await screen.findByRole('table', { name: 'Holidays in 2026' });
    await waitFor(() => expect(rowOf(table, '25 Dec 2026')).toHaveTextContent('Christmas Day'));

    await user.click(screen.getByRole('button', { name: 'Remove Christmas Day' }));
    const ask = await screen.findByRole('dialog', { name: 'Remove Christmas Day?' });
    expect(ask).toHaveTextContent('25 Dec 2026 becomes an ordinary day again');
    await user.click(within(ask).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Holiday removed')).toBeInTheDocument();
    expect(on('2026-12-25')).toBeUndefined();
    await waitFor(() => expect(monthRow('December').slice(1)).toEqual(['—', '27']));
    expect(within(screen.getByRole('table', { name: 'Holidays in 2026' })).queryByText('Christmas Day')).not.toBeInTheDocument();
  });

  it('gives the founder the same controls', async () => {
    await openApp('/hr/holidays', SEED.ownerUserId);
    await screen.findByRole('table', { name: 'Holidays in 2026' });
    expect(screen.getByRole('button', { name: 'Add a holiday' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Remove ${on('2026-12-25')!.name}` })).toBeInTheDocument();
  });
});
