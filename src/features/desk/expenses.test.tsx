// @vitest-environment jsdom
/**
 * /hr/expenses in the real app: who sees which claims and which buttons, a claim from
 * submitted to paid back, and totals that keep each currency apart.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { decideExpense, submitExpense } from '@/data/actions';
import { fmtMoney } from '@/lib/money';
import { closeApp, freshData, installDom, openApp, signInAs, tables, TODAY } from '@/test/app';

// These tests walk whole flows through the real app; several agents' suites may be running at once.
vi.setConfig({ testTimeout: 30_000 });

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const claims = () => tables().expenses.filter((e) => e.tenantId === 't_reform');
const table = () => screen.findByRole('table', { name: 'Expense claims' });
/** The table's body rows. */
const bodyRows = async () => within(await table()).getAllByRole('row').slice(1);

describe('who sees what', () => {
  it('a designer sees only their own claims, with no deciding and no export', async () => {
    await openApp('/hr/expenses', 'u_dev');
    const mine = claims().filter((e) => e.submittedBy === 'u_dev');
    expect(mine.length).toBeGreaterThan(1);
    expect(await bodyRows()).toHaveLength(mine.length);
    expect(screen.queryByRole('columnheader', { name: /Claimed by/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark paid back' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Person' })).not.toBeInTheDocument();
    // Their own waiting claim can still be changed.
    expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(mine.filter((e) => e.status === 'submitted').length);
  });

  it('accounts sees every claim, decides the waiting ones, pays back the approved ones and can export', async () => {
    await openApp('/hr/expenses', 'u_ramesh');
    const all = claims();
    expect(await bodyRows()).toHaveLength(all.length);
    expect(screen.getByRole('columnheader', { name: /Claimed by/ })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(all.filter((e) => e.status === 'submitted').length);
    expect(screen.getAllByRole('button', { name: 'Mark paid back' })).toHaveLength(all.filter((e) => e.status === 'approved').length);
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Person' })).toBeInTheDocument();
  });

  it('a claim that is not yours to see does not open from a link', async () => {
    const other = claims().find((e) => e.submittedBy !== 'u_dev')!;
    await openApp(`/hr/expenses?expense=${other.id}`, 'u_dev');
    expect(await screen.findByText('This claim is not here')).toBeInTheDocument();
    expect(screen.queryByText(fmtMoney(other.amount, other.currency))).not.toBeInTheDocument();
  });

  it('filters come from the address, and a segment writes to it', async () => {
    const { user, url } = await openApp('/hr/expenses?status=rejected&person=u_meera', 'u_ramesh');
    const expected = claims().filter((e) => e.status === 'rejected' && e.submittedBy === 'u_meera');
    expect(expected).toHaveLength(1);
    expect(await bodyRows()).toHaveLength(1);
    await user.click(screen.getByRole('radio', { name: /Approved/ }));
    await waitFor(() => expect(url()).toContain('status=approved'));
    expect(await bodyRows()).toHaveLength(claims().filter((e) => e.status === 'approved' && e.submittedBy === 'u_meera').length);
  });
});

describe('a claim, start to finish', () => {
  it('is submitted, cannot be decided by its owner, is approved by someone who may, and is marked paid back', async () => {
    // Accounts claims something of their own.
    let app = await openApp('/hr/expenses', 'u_ramesh');
    await app.user.click(await screen.findByRole('button', { name: 'New claim' }));
    const form = await screen.findByRole('dialog', { name: 'New expense claim' });
    await app.user.type(within(form).getByLabelText(/Amount/), '450');
    await app.user.type(within(form).getByLabelText('What it was for'), 'Courier to the printer');
    await app.user.click(within(form).getByRole('button', { name: 'Submit claim' }));
    await waitFor(() => expect(claims().some((e) => e.note === 'Courier to the printer')).toBe(true));
    const claim = () => claims().find((e) => e.note === 'Courier to the printer')!;
    expect(claim()).toMatchObject({ submittedBy: 'u_ramesh', status: 'submitted', amount: 450, currency: 'INR', spentOn: TODAY });

    // Its owner holds the approve permission, and still gets no button for it.
    const row = (await screen.findByText('Courier to the printer')).closest('tr')!;
    expect(within(row).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    await app.user.click(within(row).getByText('Courier to the printer'));
    expect(await screen.findByText('Someone else has to decide your own claim')).toBeInTheDocument();
    // The action refuses too, whatever the screen offers.
    await expect(decideExpense(claim().id, 'approved')).rejects.toThrow('Someone else has to decide your own claim.');
    expect(claim().status).toBe('submitted');
    closeApp();

    // The founder may.
    app = await openApp('/hr/expenses', 'u_aisha');
    const theirs = (await screen.findByText('Courier to the printer')).closest('tr')!;
    await app.user.click(within(theirs).getByRole('button', { name: 'Approve' }));
    await app.user.click(await screen.findByRole('button', { name: 'Approve claim' }));
    await waitFor(() => expect(claim().status).toBe('approved'));
    expect(claim().decidedBy).toBe('u_aisha');

    const approved = (await screen.findByText('Courier to the printer')).closest('tr')!;
    await app.user.click(await within(approved).findByRole('button', { name: 'Mark paid back' }));
    await app.user.click(within(await screen.findByRole('dialog', { name: 'Mark this claim as paid back?' })).getByRole('button', { name: 'Mark paid back' }));
    await waitFor(() => expect(claim().status).toBe('reimbursed'));
    expect(within((await screen.findByText('Courier to the printer')).closest('tr')!).getByText('Paid back')).toBeInTheDocument();
  });

  it('a rejection needs a reason, and the reason is kept', async () => {
    const { user } = await openApp('/hr/expenses?status=submitted', 'u_ramesh');
    const target = claims().find((e) => e.status === 'submitted')!;
    const rows = await bodyRows();
    const row = rows.find((r) => within(r).queryByText(fmtMoney(target.amount, target.currency)))!;
    await user.click(within(row).getByRole('button', { name: 'Reject' }));
    const ask = await screen.findByRole('dialog', { name: 'Reject this claim' });
    await user.click(within(ask).getByRole('button', { name: 'Reject claim' }));
    expect(tables().expenses.find((e) => e.id === target.id)!.status).toBe('submitted');
    await user.type(within(ask).getByLabelText(/Why it is rejected/), 'The bill is for a personal purchase');
    await user.click(within(ask).getByRole('button', { name: 'Reject claim' }));
    await waitFor(() => expect(tables().expenses.find((e) => e.id === target.id)!.status).toBe('rejected'));
    expect(tables().expenses.find((e) => e.id === target.id)!.decisionNote).toBe('The bill is for a personal purchase');
  });

  it('a claimant edits and withdraws their own waiting claim, and nobody else’s', async () => {
    const { user } = await openApp('/hr/expenses', 'u_dev');
    const mine = claims().find((e) => e.submittedBy === 'u_dev' && e.status === 'submitted')!;
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('dialog', { name: 'Edit the claim' });
    const note = within(form).getByLabelText('What it was for');
    await user.clear(note);
    await user.type(note, 'Lunch for the crew');
    await user.click(within(form).getByRole('button', { name: 'Save claim' }));
    await waitFor(() => expect(tables().expenses.find((e) => e.id === mine.id)!.note).toBe('Lunch for the crew'));

    await user.click(await screen.findByText('Lunch for the crew'));
    await user.click(await screen.findByRole('button', { name: 'Withdraw' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Withdraw this claim?' })).getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(tables().expenses.some((e) => e.id === mine.id)).toBe(false));
  });

  it('opens already linked to a shoot when it comes from one', async () => {
    const shoot = tables().shoots.find((s) => s.tenantId === 't_reform' && s.status === 'planned' && s.crewIds.includes('u_shaan') && s.clientId)!;
    const { user, url } = await openApp(`/hr/expenses?new=1&shootId=${shoot.id}`, 'u_shaan');
    const form = await screen.findByRole('dialog', { name: 'New expense claim' });
    expect(within(form).getByLabelText('Shoot')).toHaveTextContent(shoot.title);
    await user.type(within(form).getByLabelText(/Amount/), '1200');
    await user.click(within(form).getByRole('button', { name: 'Submit claim' }));
    await waitFor(() => expect(claims().some((e) => e.shootId === shoot.id && e.amount === 1200)).toBe(true));
    expect(claims().find((e) => e.shootId === shoot.id && e.amount === 1200)).toMatchObject({ submittedBy: 'u_shaan', clientId: shoot.clientId });
    await waitFor(() => expect(url()).not.toContain('new=1'));
  });
});

describe('export', () => {
  it('downloads the rows on show, for a role that may export', async () => {
    const blobs: Blob[] = [];
    const create = vi.fn((b: Blob) => {
      blobs.push(b);
      return 'blob:claims';
    });
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    const { user } = await openApp('/hr/expenses?status=approved', 'u_ramesh');
    const approved = claims().filter((e) => e.status === 'approved');
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByText(`${approved.length} claims exported`)).toBeInTheDocument();
    expect(create).toHaveBeenCalledTimes(1);
    const lines = (await blobs[0].text()).replace(/^\uFEFF/, '').split('\r\n');
    expect(lines[0]).toBe('Spent on,Claimed by,Category,Client,Shoot,Paid to,Note,Amount,Currency,Status,Decided by,Decision note,Bill');
    expect(lines).toHaveLength(approved.length + 1);
    expect(lines.slice(1).every((l) => l.includes(',INR,Approved,'))).toBe(true);
  });
});

describe('totals', () => {
  it('never add one currency to another', async () => {
    signInAs('u_aisha');
    await submitExpense({ spentOn: TODAY, amount: 40, currency: 'GBP', categoryId: null, note: 'Stock footage licence' });
    await submitExpense({ spentOn: TODAY, amount: 150, currency: 'AED', categoryId: null, note: 'Venue deposit' });
    await openApp('/hr/expenses', 'u_ramesh');
    const waiting = claims().filter((e) => e.status === 'submitted');
    const inr = waiting.filter((e) => e.currency === 'INR').reduce((a, e) => a + e.amount, 0);
    const expected = `${fmtMoney(inr, 'INR')} · ${fmtMoney(40, 'GBP')} · ${fmtMoney(150, 'AED')}`;
    expect(await screen.findByText(expected)).toBeInTheDocument();
    // No figure anywhere is the three added up.
    expect(screen.queryByText(fmtMoney(inr + 40 + 150, 'INR'))).not.toBeInTheDocument();
    // The uncategorised group holds the two foreign claims, each in its own currency.
    const byCategory = screen.getByRole('list', { name: 'Totals by category' });
    const none = within(byCategory).getByText('No category').closest('li')!;
    expect(none).toHaveTextContent(`${fmtMoney(40, 'GBP')} · ${fmtMoney(150, 'AED')}`);
  });

  it('follow the filters: by category and by client describe the rows on show', async () => {
    await openApp('/hr/expenses?status=approved', 'u_ramesh');
    const approved = claims().filter((e) => e.status === 'approved');
    const byClient = await screen.findByRole('list', { name: 'Totals by client' });
    const clientIds = new Set(approved.map((e) => e.clientId));
    expect(within(byClient).getAllByRole('listitem')).toHaveLength(clientIds.size);
    const total = approved.reduce((a, e) => a + e.amount, 0);
    expect(screen.getByText(fmtMoney(total, 'INR'))).toBeInTheDocument();
  });
});
