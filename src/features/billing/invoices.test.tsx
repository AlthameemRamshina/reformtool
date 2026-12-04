// @vitest-environment jsdom
/**
 * Invoices and receipts in the real app: the tax a client starts with and totals to the
 * paisa, penny and fils; approval, numbering and the freeze; the refusals; receipts set
 * against invoices with the rest on account; retainer drafts made once; ageing; and who
 * may see and do what.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { boot } from '@/data';
import { approveInvoice, cancelInvoice, draftRetainerInvoices, recordReceipt, updateInvoice } from '@/data/actions';
import { invoiceInfo } from '@/data/select';
import { transact } from '@/data/store';
import { AGE_BUCKETS, docTotals, unallocated } from '@/domain/billing';
import type { DocItem, GstMode, Invoice } from '@/domain/types';
import { addDays, fmtDate } from '@/lib/dates';
import { byCurrency, fmtMoney, round2, sum, toBase } from '@/lib/money';
import { closeApp, currentView, freshData, installDom, openApp, SEED, signInAs, tables, TODAY } from '@/test/app';
import { GST_MODE_LABEL, retainerDrafts } from './doc';
import { counters, filterInvoices, filterReceipts } from './filter';

vi.setConfig({ testTimeout: 60_000 });

beforeAll(async () => {
  installDom();
  // The app builds its data once, the first time it starts. Done here, so a test's own data is never rebuilt under it.
  await boot();
});
beforeEach(freshData);
afterEach(closeApp);

const FOUNDER = SEED.ownerUserId;
const ACCOUNTS = 'u_ramesh';
const REFORM = SEED.reformTenantId;
const tenant = () => tables().tenants.find((t) => t.id === REFORM)!;
const invNow = (id: string) => tables().invoices.find((i) => i.id === id)!;
const clientName = (id: string) => tables().clients.find((c) => c.id === id)!.name;
const totals = () => screen.getByRole('table', { name: 'Totals' });
const totalRow = (label: string) => within(totals()).getByRole('row', { name: new RegExp(`^${label}`) });
const line = (description: string, quantity: number, rate: number, kind: DocItem['kind'] = 'service'): DocItem => ({ id: description, serviceId: null, description, quantity, rate, kind, sac: null });
const inr = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n);
const reformInvoices = () => tables().invoices.filter((i) => i.tenantId === REFORM);
/** The next number in a series this financial year, worked out from the store. */
function nextNumber(series: Invoice['series']): { seq: number; number: string } {
  const b = tenant().settings.billing;
  const seq = Math.max(0, ...reformInvoices().filter((i) => i.series === series && i.fy === '26-27' && i.seq != null).map((i) => i.seq!)) + 1;
  return { seq, number: `${series === 'gst' ? b.gstInvoicePrefix : b.nonGstInvoicePrefix}/26-27/${String(seq).padStart(3, '0')}` };
}
const gstDraft = () => reformInvoices().find((i) => i.status === 'draft' && i.gstMode !== 'none')!;
const foreignDraft = () => reformInvoices().find((i) => i.status === 'draft' && i.currency !== 'INR')!;
/** A client's approved invoices that are still owed, oldest first, as the founder sees them. */
function openOf(clientId: string) {
  signInAs(FOUNDER);
  const v = currentView();
  return v.invoices
    .filter((i) => i.clientId === clientId)
    .map((i) => invoiceInfo(v, i))
    .filter((x) => x.invoice.status === 'approved' && x.due > 0)
    .sort((a, b) => a.invoice.invoiceDate!.localeCompare(b.invoice.invoiceDate!));
}

describe('a new invoice takes its tax from where the client is', () => {
  it.each([
    ['c_01', 'cgst_sgst', 'gst', 'Same state as the workspace, Kerala (32)'],
    ['c_03', 'igst', 'gst', 'Another state, Karnataka (29)'],
    ['c_11', 'none', 'non_gst', 'not billed with GST'],
    ['c_13', 'none', 'non_gst', 'Billed outside India, in United Kingdom'],
    ['c_14', 'none', 'non_gst', 'Billed outside India, in United Arab Emirates'],
  ] as const)('%s: %s, in the %s series, with totals equal to docTotals', async (clientId, mode: GstMode, series, reason) => {
    const client = tables().clients.find((c) => c.id === clientId)!;
    const cur = client.currency;
    const rate = tenant().settings.billing.gstRate;
    const before = new Set(tables().invoices.map((i) => i.id));
    const { user, url } = await openApp(`/clients/invoices/new?clientId=${clientId}`, ACCOUNTS);
    expect(await screen.findByTestId('gst-reason')).toHaveTextContent(reason);
    expect(screen.getByRole('radio', { name: GST_MODE_LABEL[mode] })).toHaveAttribute('aria-checked', 'true');

    await user.type(screen.getByLabelText('Line 1 description'), 'Campaign film');
    await user.clear(screen.getByLabelText('Line 1 quantity'));
    await user.type(screen.getByLabelText('Line 1 quantity'), '3');
    await user.type(screen.getByLabelText('Line 1 rate'), '1333.33');

    const expected = docTotals({ items: [line('Campaign film', 3, 1333.33)], discount: { kind: 'none', value: 0 }, gstMode: mode, gstRate: rate, currency: cur });
    // 3 × 1,333.33 = 3,999.99. With 18% tax that is 4,719.99: a rupee invoice rounds to 4,720 and says 0.01 was added.
    if (mode === 'cgst_sgst') expect(expected).toMatchObject({ taxable: 3999.99, cgst: 360, sgst: 360, igst: 0, total: 4720, roundOff: 0.01 });
    if (mode === 'igst') expect(expected).toMatchObject({ taxable: 3999.99, cgst: 0, sgst: 0, igst: 720, total: 4720, roundOff: 0.01 });
    if (mode === 'none' && cur === 'INR') expect(expected).toMatchObject({ tax: 0, total: 4000, roundOff: 0.01 });
    // Pounds and dirhams keep their pence and fils.
    if (cur !== 'INR') expect(expected).toMatchObject({ tax: 0, total: 3999.99, roundOff: 0 });
    await waitFor(() => expect(totalRow('Total')).toHaveTextContent(fmtMoney(expected.total, cur)));

    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(url()).toMatch(/^\/clients\/invoices\/(?!new)[^/?]+$/));
    const inv = tables().invoices.find((i) => !before.has(i.id))!;
    expect(inv).toMatchObject({ status: 'draft', number: null, seq: null, fy: null, invoiceDate: null, clientId, currency: cur, gstMode: mode, series, origin: 'manual', createdBy: ACCOUNTS });
    expect(docTotals(inv)).toEqual(expected);

    // The document shows the split the totals were made from.
    await screen.findByRole('article', { name: mode === 'none' ? 'Invoice' : 'Tax invoice' });
    expect(totalRow('Total')).toHaveTextContent(fmtMoney(expected.total, cur));
    if (mode === 'cgst_sgst') {
      expect(totalRow(`CGST ${rate / 2}%`)).toHaveTextContent(fmtMoney(expected.cgst, cur));
      expect(totalRow(`SGST ${rate / 2}%`)).toHaveTextContent(fmtMoney(expected.sgst, cur));
      expect(within(totals()).queryByRole('row', { name: /^IGST/ })).not.toBeInTheDocument();
    } else if (mode === 'igst') {
      expect(totalRow(`IGST ${rate}%`)).toHaveTextContent(fmtMoney(expected.igst, cur));
      expect(within(totals()).queryByRole('row', { name: /^CGST/ })).not.toBeInTheDocument();
    } else {
      expect(within(totals()).queryByRole('row', { name: /GST/ })).not.toBeInTheDocument();
    }
  });

  it('a discount comes off the services only; a reimbursement is neither discounted nor taxed', async () => {
    const before = new Set(tables().invoices.map((i) => i.id));
    const { user, url } = await openApp('/clients/invoices/new?clientId=c_08', ACCOUNTS);
    await user.type(await screen.findByLabelText('Line 1 description'), 'Lookbook shoot');
    await user.clear(screen.getByLabelText('Line 1 quantity'));
    await user.type(screen.getByLabelText('Line 1 quantity'), '10');
    await user.type(screen.getByLabelText('Line 1 rate'), '1234.56');
    await user.click(screen.getByRole('button', { name: 'Add a reimbursement' }));
    await user.type(await screen.findByLabelText('Line 2 description'), 'Courier of samples');
    await user.type(screen.getByLabelText('Line 2 rate'), '499.50');
    await user.selectOptions(screen.getByLabelText('Discount on services'), 'percent');
    const pct = await screen.findByLabelText('Discount %');
    await user.clear(pct);
    await user.type(pct, '10');

    const expected = docTotals({ items: [line('Lookbook shoot', 10, 1234.56), line('Courier of samples', 1, 499.5, 'reimbursement')], discount: { kind: 'percent', value: 10 }, gstMode: 'igst', gstRate: 18, currency: 'INR' });
    // 12,345.60 − 1,234.56 = 11,111.04 taxable; 18% of that is 1,999.99; plus 499.50 passed on = 13,610.53, rounded to 13,611.
    expect(expected).toMatchObject({ services: 12345.6, discount: 1234.56, taxable: 11111.04, igst: 1999.99, reimbursements: 499.5, total: 13611, roundOff: 0.47 });
    await waitFor(() => expect(totalRow('Total')).toHaveTextContent('₹13,611'));
    expect(totalRow('Services')).toHaveTextContent('₹12,345.60');
    expect(totalRow('Discount 10%')).toHaveTextContent('−₹1,234.56');
    expect(totalRow('Taxable value')).toHaveTextContent('₹11,111.04');
    expect(totalRow('IGST 18%')).toHaveTextContent('₹1,999.99');
    expect(totalRow('Reimbursements, not taxed')).toHaveTextContent('₹499.50');
    expect(totalRow('Round-off')).toHaveTextContent('₹0.47');

    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(url()).toMatch(/^\/clients\/invoices\/(?!new)[^/?]+$/));
    const inv = tables().invoices.find((i) => !before.has(i.id))!;
    expect(inv.items.map((i) => i.kind)).toEqual(['service', 'reimbursement']);
    expect(inv.discount).toEqual({ kind: 'percent', value: 10 });
    expect(docTotals(inv)).toEqual(expected);
  });
});

describe('approving', () => {
  it('dates a draft, gives it the next number in its series and financial year, and freezes it', async () => {
    const draft = gstDraft();
    const next = nextNumber('gst');
    // A draft counts nowhere: it is owed nothing.
    signInAs(ACCOUNTS);
    expect(invoiceInfo(currentView(), draft)).toMatchObject({ state: 'draft', due: 0 });

    const { user } = await openApp(`/clients/invoices/${draft.id}`, ACCOUNTS);
    expect(await screen.findByRole('heading', { name: 'Draft invoice' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve this invoice' });
    // The number it will get is on the screen before it is given.
    expect(within(dialog).getByText(next.number)).toBeInTheDocument();
    expect(within(dialog).getByText(new RegExp(`GST series · financial year 26-27 · due ${fmtDate(addDays(TODAY, draft.dueDays))}`))).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Approve and number it' }));

    await waitFor(() => expect(invNow(draft.id).status).toBe('approved'));
    expect(invNow(draft.id)).toMatchObject({ number: next.number, seq: next.seq, fy: '26-27', series: 'gst', invoiceDate: TODAY, dueDate: addDays(TODAY, draft.dueDays), approvedBy: ACCOUNTS, fxRate: 1 });
    expect(docTotals(invNow(draft.id))).toEqual(docTotals(draft));
    expect(reformInvoices().filter((i) => i.number === next.number)).toHaveLength(1);
    // It is owed from now on.
    expect(invoiceInfo(currentView(), invNow(draft.id))).toMatchObject({ state: 'unpaid', due: docTotals(draft).total });

    // Frozen: no edit, no second approval, on the screen or underneath it.
    expect(await screen.findByRole('heading', { name: next.number })).toBeInTheDocument();
    for (const name of ['Edit', 'Approve']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    await expect(updateInvoice(draft.id, { notes: 'changed after approval' })).rejects.toThrow(/frozen/);
    await expect(approveInvoice(draft.id)).rejects.toThrow(/already approved/);
    closeApp();
    await openApp(`/clients/invoices/${draft.id}/edit`, ACCOUNTS);
    expect(await screen.findByText('An approved invoice is frozen')).toBeInTheDocument();
    expect(invNow(draft.id).notes).toBe(draft.notes);
  });

  it('numbers a foreign invoice in the non-GST series and fixes it at the day’s rate', async () => {
    const draft = foreignDraft();
    const next = nextNumber('non_gst');
    const rate = tenant().fxRates[draft.currency]!;
    const total = docTotals(draft).total;
    const { user } = await openApp(`/clients/invoices/${draft.id}`, ACCOUNTS);
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve this invoice' });
    expect(within(dialog).getByText(next.number)).toBeInTheDocument();
    expect(within(dialog).getByText(new RegExp(`1 ${draft.currency} = ${fmtMoney(rate, 'INR')}`))).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Approve and number it' }));
    await waitFor(() => expect(invNow(draft.id).status).toBe('approved'));
    expect(invNow(draft.id)).toMatchObject({ number: next.number, seq: next.seq, series: 'non_gst', fxRate: rate, invoiceDate: TODAY });
    // The document says the rate it was fixed at and what that comes to in rupees.
    const inBase = fmtMoney(toBase(total, draft.currency, 'INR', { [draft.currency]: rate }), 'INR');
    expect(await screen.findByText(`1 ${draft.currency} = ${fmtMoney(rate, 'INR')} on the invoice date · ${inBase} in INR`)).toBeInTheDocument();
    expect(totalRow('Total')).toHaveTextContent(fmtMoney(total, draft.currency));
    expect(totalRow('Balance due')).toHaveTextContent(fmtMoney(total, draft.currency));
  });

  it('refuses a GST invoice while the workspace has no GSTIN, in words, and approves nothing', async () => {
    transact((tx) => {
      const t = tx.t.tenants.find((x) => x.id === REFORM)!;
      tx.replace('tenants', { ...t, gstin: null });
    });
    const draft = gstDraft();
    const { user } = await openApp(`/clients/invoices/${draft.id}`, ACCOUNTS);
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve this invoice' });
    expect(within(dialog).getByText(/The workspace has no GSTIN, and this invoice charges GST/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Approve and number it' })).toBeDisabled();
    await expect(approveInvoice(draft.id)).rejects.toThrow(/GSTIN/);
    expect(invNow(draft.id)).toMatchObject({ status: 'draft', number: null });
    // A non-GST invoice does not need one.
    const other = foreignDraft();
    await expect(approveInvoice(other.id)).resolves.toMatchObject({ status: 'approved', series: 'non_gst' });
  });

  it('refuses a date before the last invoice in the series, and a date in the future', async () => {
    const draft = gstDraft();
    const latest = reformInvoices().filter((i) => i.series === 'gst' && i.fy === '26-27' && i.invoiceDate).map((i) => i.invoiceDate!).sort().pop()!;
    expect(latest).toBe('2026-12-01');
    const { user } = await openApp(`/clients/invoices/${draft.id}`, ACCOUNTS);
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve this invoice' });
    await user.click(within(dialog).getByLabelText(/Invoice date/));
    await user.click(await screen.findByRole('button', { name: 'Previous month' }));
    await user.click(await screen.findByRole('button', { name: 'Monday 30 November 2026' }));
    expect(await within(dialog).findByText(`The last invoice in this series is dated ${fmtDate(latest)}. This one cannot be dated before it.`)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Approve and number it' })).toBeDisabled();
    await expect(approveInvoice(draft.id, { invoiceDate: '2026-11-30' })).rejects.toThrow(/cannot be dated before it/);
    await expect(approveInvoice(draft.id, { invoiceDate: addDays(TODAY, 1) })).rejects.toThrow(/today or earlier/);
    expect(invNow(draft.id)).toMatchObject({ status: 'draft', number: null, invoiceDate: null });
  });
});

describe('cancelling', () => {
  it('is refused while money is allocated; an unpaid invoice is cancelled with a reason and keeps its number', async () => {
    const paid = reformInvoices().find((i) => i.status === 'approved' && tables().allocations.some((a) => a.invoiceId === i.id) && openOf(i.clientId).some((x) => x.invoice.id === i.id))!;
    const { user } = await openApp(`/clients/invoices/${paid.id}`, ACCOUNTS);
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Cancel invoice' }));
    const prompt = await screen.findByRole('dialog', { name: `Cancel invoice ${paid.number}?` });
    await user.type(within(prompt).getByLabelText(/Why it is being cancelled/), 'Raised in error');
    await user.click(within(prompt).getByRole('button', { name: 'Cancel invoice' }));
    expect(await screen.findByText('Money has been received against this invoice. Remove those allocations first.')).toBeInTheDocument();
    expect(invNow(paid.id).status).toBe('approved');

    const unpaid = reformInvoices().find((i) => i.status === 'approved' && !tables().allocations.some((a) => a.invoiceId === i.id) && i.origin === 'extra')!;
    closeApp();
    const again = await openApp(`/clients/invoices/${unpaid.id}`, ACCOUNTS);
    await again.user.click(await screen.findByRole('button', { name: 'More actions' }));
    await again.user.click(await screen.findByRole('menuitem', { name: 'Cancel invoice' }));
    const ask = await screen.findByRole('dialog', { name: `Cancel invoice ${unpaid.number}?` });
    // No reason, no cancellation.
    await again.user.click(within(ask).getByRole('button', { name: 'Cancel invoice' }));
    expect(await within(ask).findByText('This cannot be left empty.')).toBeInTheDocument();
    expect(invNow(unpaid.id).status).toBe('approved');
    await again.user.type(within(ask).getByLabelText(/Why it is being cancelled/), 'The client withdrew the extra');
    await again.user.click(within(ask).getByRole('button', { name: 'Cancel invoice' }));
    await waitFor(() => expect(invNow(unpaid.id).status).toBe('cancelled'));
    expect(invNow(unpaid.id)).toMatchObject({ number: unpaid.number, seq: unpaid.seq, cancelReason: 'The client withdrew the extra' });
    signInAs(ACCOUNTS);
    expect(invoiceInfo(currentView(), invNow(unpaid.id))).toMatchObject({ state: 'cancelled', due: 0 });
    // Its place in the series is not given to the next invoice.
    expect(nextNumber('gst').seq).toBeGreaterThan(unpaid.seq!);
    expect(await screen.findByText(/It keeps its number\.$/)).toBeInTheDocument();
  });
});

describe('receipts', () => {
  it('sets a receipt against the oldest invoices first, checks each row as it is typed, and leaves the rest on account', async () => {
    const clientId = 'c_12';
    const open = openOf(clientId);
    expect(open).toHaveLength(2);
    const extra = 8400;
    const amount = round2(open[0].due + open[1].due + extra);
    const { user } = await openApp(`/clients/receipts?client=${clientId}`, ACCOUNTS);
    await user.click(await screen.findByRole('button', { name: 'Record receipt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a receipt' });
    await user.type(within(dialog).getByLabelText(/Amount received/), String(amount));
    const first = within(dialog).getByLabelText(`Amount for ${open[0].invoice.number}`);
    const second = within(dialog).getByLabelText(`Amount for ${open[1].invoice.number}`);
    await waitFor(() => expect(first).toHaveValue(inr(open[0].due)));
    expect(second).toHaveValue(inr(open[1].due));
    const summary = within(dialog).getByLabelText('Allocation summary');
    expect(summary).toHaveTextContent(`Settles ${fmtMoney(open[0].due + open[1].due, 'INR')} of invoices`);
    expect(summary).toHaveTextContent(`${fmtMoney(extra, 'INR')} stays on account`);

    // More than the invoice owes is caught while it is typed, in the domain's own words.
    await user.clear(first);
    await user.type(first, String(open[0].due + 1));
    expect(await within(dialog).findByText('That is more than the invoice still owes.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Record receipt' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Back to oldest first' }));
    await waitFor(() => expect(within(dialog).queryByText('That is more than the invoice still owes.')).not.toBeInTheDocument());
    await waitFor(() => expect(first).toHaveValue(inr(open[0].due)));

    await user.type(within(dialog).getByLabelText(/^Reference/), 'UTR-TEST-0001');
    await user.click(within(dialog).getByRole('button', { name: 'Record receipt' }));
    await waitFor(() => expect(tables().receipts.some((r) => r.reference === 'UTR-TEST-0001')).toBe(true));
    const rc = tables().receipts.find((r) => r.reference === 'UTR-TEST-0001')!;
    expect(rc).toMatchObject({ clientId, amount, currency: 'INR', receivedOn: TODAY, method: 'bank', recordedBy: ACCOUNTS, fxRate: 1 });
    expect(tables().allocations.filter((a) => a.receiptId === rc.id).map((a) => [a.invoiceId, a.amount, a.tds])).toEqual([
      [open[0].invoice.id, open[0].due, 0],
      [open[1].invoice.id, open[1].due, 0],
    ]);
    expect(unallocated(rc, tables().allocations)).toBe(extra);
    signInAs(ACCOUNTS);
    const v = currentView();
    for (const o of open) expect(invoiceInfo(v, invNow(o.invoice.id))).toMatchObject({ state: 'paid', due: 0 });

    // On the page: the receipt with its remainder, and a statement that ends in credit by exactly that much.
    expect((await screen.findAllByText(`${fmtMoney(extra, 'INR')} on account`)).length).toBeGreaterThan(0);
    const statement = screen.getByLabelText('Statement in INR');
    expect(within(statement).getByText(`Balance: ${fmtMoney(extra, 'INR')} in credit`)).toBeInTheDocument();
  });

  it('credits tax deducted at source to the invoice without counting it as cash', async () => {
    const clientId = 'c_02';
    const open = openOf(clientId);
    const target = open[0];
    const tds = 600;
    const cash = round2(target.due - tds);
    const { user } = await openApp(`/clients/invoices/${target.invoice.id}`, ACCOUNTS);
    await user.click(await screen.findByRole('button', { name: 'Record receipt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a receipt' });
    await user.type(within(dialog).getByLabelText(/Amount received/), String(cash));
    await waitFor(() => expect(within(dialog).getByLabelText(`Amount for ${target.invoice.number}`)).toHaveValue(inr(cash)));
    await user.type(within(dialog).getByLabelText(`TDS for ${target.invoice.number}`), String(tds));
    await waitFor(() => expect(within(dialog).getByLabelText('Allocation summary')).toHaveTextContent(`with ${fmtMoney(tds, 'INR')} of TDS credited on top`));
    expect(within(dialog).getByLabelText('Allocation summary')).toHaveTextContent('₹0 stays on account');
    const before = tables().receipts.length;
    await user.click(within(dialog).getByRole('button', { name: 'Record receipt' }));
    await waitFor(() => expect(tables().receipts).toHaveLength(before + 1));
    const rc = tables().receipts[tables().receipts.length - 1];
    expect(rc).toMatchObject({ clientId, amount: cash });
    expect(tables().allocations.filter((a) => a.receiptId === rc.id)).toMatchObject([{ invoiceId: target.invoice.id, amount: cash, tds }]);
    signInAs(ACCOUNTS);
    expect(invoiceInfo(currentView(), invNow(target.invoice.id))).toMatchObject({ state: 'paid', due: 0 });
    // The invoice now reads as paid, and says how much of that was tax and not cash.
    expect(await screen.findByText(`${fmtMoney(tds, 'INR')} of what was received is tax the client deducted at source, not cash.`)).toBeInTheDocument();
    expect(totalRow('Balance due')).toHaveTextContent('₹0');
  });

  it('allocates money on account later, takes an allocation back, and deletes a receipt only with a reason', async () => {
    const rc = tables().receipts.find((r) => r.tenantId === REFORM && unallocated(r, tables().allocations) > 0)!;
    const left = unallocated(rc, tables().allocations);
    const target = openOf(rc.clientId)[0];
    const take = Math.min(left, target.due);
    const settledBefore = tables().allocations.filter((a) => a.receiptId === rc.id);
    const rcNow = () => tables().receipts.find((r) => r.id === rc.id)!;

    const { user, url } = await openApp(`/clients/receipts?client=${rc.clientId}&receipt=${rc.id}`, ACCOUNTS);
    const drawer = await screen.findByRole('dialog', { name: new RegExp(`from ${clientName(rc.clientId)}`) });
    const box = within(drawer).getByLabelText(`Amount to allocate to ${target.invoice.number}`);
    expect(box).toHaveValue(inr(take));
    const go = within(drawer).getByRole('button', { name: `Allocate to ${target.invoice.number}` });

    await user.clear(box);
    await user.type(box, String(left + 1));
    expect(await within(drawer).findByText('That is more than is left of this receipt.')).toBeInTheDocument();
    expect(go).toBeDisabled();
    await user.clear(box);
    await user.type(box, String(take));
    await user.click(go);
    await waitFor(() => expect(unallocated(rcNow(), tables().allocations)).toBe(round2(left - take)));
    const made = tables().allocations.find((a) => a.receiptId === rc.id && a.invoiceId === target.invoice.id)!;
    expect(made).toMatchObject({ amount: take, tds: 0 });

    await user.click(await within(drawer).findByRole('button', { name: `Remove the allocation to ${target.invoice.number}` }));
    await user.click(await screen.findByRole('button', { name: 'Remove allocation' }));
    await waitFor(() => expect(tables().allocations.some((a) => a.id === made.id)).toBe(false));
    expect(unallocated(rcNow(), tables().allocations)).toBe(left);

    await user.click(await screen.findByRole('button', { name: 'Delete receipt' }));
    const prompt = await screen.findByRole('dialog', { name: 'Delete this receipt?' });
    await user.click(within(prompt).getByRole('button', { name: 'Delete receipt' }));
    expect(await within(prompt).findByText('This cannot be left empty.')).toBeInTheDocument();
    expect(tables().receipts.some((r) => r.id === rc.id)).toBe(true);
    await user.type(within(prompt).getByLabelText(/Why it is being deleted/), 'Entered twice');
    await user.click(within(prompt).getByRole('button', { name: 'Delete receipt' }));
    await waitFor(() => expect(tables().receipts.some((r) => r.id === rc.id)).toBe(false));
    expect(tables().allocations.some((a) => a.receiptId === rc.id)).toBe(false);
    // What it had settled is owed again.
    signInAs(ACCOUNTS);
    for (const a of settledBefore) expect(invoiceInfo(currentView(), invNow(a.invoiceId)).due).toBe(round2(a.amount + a.tds));
    await waitFor(() => expect(url()).toBe(`/clients/receipts?client=${rc.clientId}`));
  });

  it('a statement lists invoices by their date and receipts by the day they arrived, with the balance after each', async () => {
    // A client who deducts tax at source: the invoice, the cash and the tax add up to nothing owed.
    const withTds = tables().allocations.find((a) => a.tenantId === REFORM && a.tds > 0)!;
    const clientId = invNow(withTds.invoiceId).clientId;
    await openApp(`/clients/receipts?client=${clientId}`, ACCOUNTS);
    const statement = await screen.findByLabelText('Statement in INR');
    signInAs(ACCOUNTS);
    const v = currentView();
    const approved = v.invoices.filter((i) => i.clientId === clientId && i.status === 'approved');
    const receipts = v.receipts.filter((r) => r.clientId === clientId);
    const owed = sum(approved.map((i) => invoiceInfo(v, i).due));
    const onAccount = sum(receipts.map((r) => unallocated(r, v.allocations)));
    const tdsRows = v.allocations.filter((a) => a.tds > 0 && approved.some((i) => i.id === a.invoiceId));
    // One row per approved invoice, per receipt, and per deduction; the heading row makes one more.
    expect(within(statement).getAllByRole('row')).toHaveLength(approved.length + receipts.length + tdsRows.length + 1);
    expect(within(statement).getByText('TDS deducted by the client')).toBeInTheDocument();
    const closing = round2(owed - onAccount);
    expect(within(statement).getByText(`Balance: ${closing > 0 ? `${fmtMoney(closing, 'INR')} owed` : closing < 0 ? `${fmtMoney(-closing, 'INR')} in credit` : 'Settled'}`)).toBeInTheDocument();
    // Collected is read by the receipt's date; billed by the invoice's.
    const nov = new URLSearchParams('from=2026-11-01&to=2026-11-30');
    expect(filterReceipts(v, nov).length).toBeGreaterThan(0);
    expect(filterReceipts(v, nov).every((r) => r.receipt.receivedOn >= '2026-11-01' && r.receipt.receivedOn <= '2026-11-30')).toBe(true);
    expect(filterInvoices(v, nov).every((r) => r.listedOn >= '2026-11-01' && r.listedOn <= '2026-11-30')).toBe(true);
    expect(filterReceipts(v, new URLSearchParams('onaccount=1')).every((r) => r.onAccount > 0)).toBe(true);
    expect(counters['/clients/receipts'](v, new URLSearchParams(`client=${clientId}`), '', '/clients/receipts')).toBe(receipts.length);
  });
});

describe('retainer invoices', () => {
  it('are drafted once and only once, and the panel says what it will make and what it will not', async () => {
    const drafts = reformInvoices().filter((i) => i.origin === 'retainer' && i.status === 'draft');
    expect(drafts.length).toBeGreaterThan(0);
    const count = reformInvoices().length;
    transact((tx) => void tx.removeWhere('invoices', (i) => drafts.some((d) => d.id === i.id)));
    signInAs(ACCOUNTS);
    const key = (x: { retainerId: string | null; period: string | null }) => `${x.retainerId}:${x.period}`;
    expect(retainerDrafts(currentView()).due.map(key).sort()).toEqual(drafts.map(key).sort());

    const { user } = await openApp('/clients/invoices', ACCOUNTS);
    const panel = await screen.findByLabelText('Retainer invoices to draft');
    for (const d of drafts) expect(within(panel).getByText(clientName(d.clientId))).toBeInTheDocument();
    // What is deliberately not billed is explained, not silently missing.
    expect(within(panel).getByText(/December 2026 was skipped/)).toBeInTheDocument();
    expect(within(panel).getAllByText(/is drafted on its billing day/).length).toBeGreaterThan(0);
    expect(within(panel).getByText(/the retainer lapsed on/)).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: `Draft ${drafts.length} invoices` }));
    await waitFor(() => expect(reformInvoices()).toHaveLength(count));
    for (const d of drafts) {
      const made = reformInvoices().find((i) => key(i) === key(d))!;
      expect(made).toMatchObject({ status: 'draft', number: null, origin: 'retainer', clientId: d.clientId, currency: d.currency, gstMode: d.gstMode });
      expect(docTotals(made)).toEqual(docTotals(d));
    }

    // Asked again, from the screen and from underneath: nothing more is made.
    await user.click(await within(panel).findByRole('button', { name: 'Check again' }));
    expect(await screen.findByText(/Nothing to draft/)).toBeInTheDocument();
    await expect(draftRetainerInvoices()).resolves.toBe(0);
    expect(reformInvoices()).toHaveLength(count);
    const keys = reformInvoices().filter((i) => i.retainerId && i.period).map(key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('a month can be skipped with a reason and brought back, and is never drafted a second time', async () => {
    const draft = reformInvoices().find((i) => i.origin === 'retainer' && i.status === 'draft')!;
    const { user } = await openApp(`/clients/invoices/${draft.id}`, ACCOUNTS);
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Skip this month' }));
    const prompt = await screen.findByRole('dialog', { name: /^Skip December 2026 for/ });
    await user.type(within(prompt).getByLabelText(/Why it is not being billed/), 'Work on hold this month');
    await user.click(within(prompt).getByRole('button', { name: 'Skip this month' }));
    await waitFor(() => expect(invNow(draft.id).status).toBe('skipped'));
    expect(invNow(draft.id).cancelReason).toBe('Work on hold this month');
    await expect(draftRetainerInvoices()).resolves.toBe(0);
    await user.click(await screen.findByRole('button', { name: 'Bring back as a draft' }));
    await waitFor(() => expect(invNow(draft.id).status).toBe('draft'));
    // A retainer month is skipped, not deleted.
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    expect(screen.queryByRole('menuitem', { name: 'Delete draft' })).not.toBeInTheDocument();
  });
});

describe('what is owed', () => {
  it('ages a client’s debt from each invoice’s due date into the five buckets', async () => {
    const { user, url } = await openApp('/clients/invoices?client=c_09', FOUNDER);
    const v = currentView();
    const owed = v.invoices
      .filter((i) => i.clientId === 'c_09')
      .map((i) => invoiceInfo(v, i))
      .filter((x) => x.due > 0);
    expect(owed.map((x) => x.age).sort()).toEqual(['d31_60', 'd61_90', 'd90_plus']);
    const strip = await screen.findByRole('group', { name: 'Ageing in INR' });
    for (const b of AGE_BUCKETS) {
      const mine = owed.filter((x) => x.age === b.key);
      expect(within(strip).getByRole('button', { name: `${b.label}: ${fmtMoney(sum(mine.map((x) => x.due)), 'INR')}, ${mine.length} invoice${mine.length === 1 ? '' : 's'}` })).toBeInTheDocument();
    }
    const all = fmtMoney(sum(owed.map((x) => x.due)), 'INR');
    expect(screen.getByTestId('owed-total')).toHaveTextContent(all);
    expect(screen.getByTestId('overdue-total')).toHaveTextContent(all);

    await user.click(within(strip).getByRole('button', { name: /^Over 90 days/ }));
    await waitFor(() => expect(url()).toContain('age=d90_plus'));
    const oldest = owed.find((x) => x.age === 'd90_plus')!;
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^RM/ })).toHaveLength(1));
    expect(screen.getByRole('link', { name: oldest.invoice.number! })).toBeInTheDocument();
    // The figures above the list do not shrink with the bucket on show.
    expect(screen.getByTestId('owed-total')).toHaveTextContent(all);
  });

  it('keeps currencies apart, counts each invoice in one tab, and never counts a draft as owed', async () => {
    await openApp('/clients/invoices', FOUNDER);
    const v = currentView();
    const rows = filterInvoices(v, new URLSearchParams());
    expect(rows).toHaveLength(v.invoices.length);
    const owed = rows.filter((r) => r.due > 0);
    expect(owed.every((r) => r.invoice.status === 'approved')).toBe(true);
    const by = byCurrency(owed.map((r) => ({ amount: r.due, currency: r.invoice.currency })));
    expect(by.length).toBeGreaterThan(1);
    // ₹ and £ side by side, never one figure; one conversion, labelled as such.
    expect(await screen.findByTestId('owed-total')).toHaveTextContent(by.map((m) => fmtMoney(m.amount, m.currency)).join(' · '));
    const inBase = sum(owed.map((r) => toBase(r.due, r.invoice.currency, 'INR', v.tenant.fxRates)));
    expect(screen.getByText(fmtMoney(inBase, 'INR')).parentElement).toHaveTextContent(/in ₹ at today’s rate$/);
    for (const m of by) expect(screen.getByRole('group', { name: `Ageing in ${m.currency}` })).toBeInTheDocument();

    const tabs = screen.getByRole('radiogroup', { name: 'State' });
    const tab = (t: string) => rows.filter((r) => r.tab === t).length;
    expect(tab('draft') + tab('due') + tab('overdue') + tab('paid') + tab('cancelled')).toBe(rows.length);
    expect(within(tabs).getByRole('radio', { name: new RegExp(`^Drafts\\s*${tab('draft')}$`) })).toBeInTheDocument();
    expect(within(tabs).getByRole('radio', { name: new RegExp(`^Overdue\\s*${tab('overdue')}$`) })).toBeInTheDocument();

    // The same filters, from the address: what other pages link to and what a favourite view counts.
    const n = (query: string) => counters['/clients/invoices'](v, new URLSearchParams(query), '', '/clients/invoices');
    expect(n('state=overdue')).toBe(tab('overdue'));
    expect(n('state=open')).toBe(tab('due') + tab('overdue'));
    expect(n('state=unpaid')).toBe(tab('due'));
    expect(filterInvoices(v, new URLSearchParams('series=non_gst')).every((r) => r.invoice.series === 'non_gst' && r.invoice.gstMode === 'none')).toBe(true);
    expect(filterInvoices(v, new URLSearchParams('client=c_09')).every((r) => r.invoice.clientId === 'c_09')).toBe(true);
    expect(filterInvoices(v, new URLSearchParams('month=2026-11')).every((r) => r.invoice.period === '2026-11' || r.listedOn.startsWith('2026-11'))).toBe(true);
    expect(n('month=2026-11')).toBeGreaterThan(0);
    // Numbers in each series run without a gap.
    for (const series of ['gst', 'non_gst'] as const) {
      const seqs = v.invoices.filter((i) => i.series === series && i.seq != null).map((i) => i.seq!).sort((a, b) => a - b);
      expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    }
  });
});

describe('who sees and does what', () => {
  it('an account lead reads the invoices and receipts of their own clients and can change nothing', async () => {
    await openApp('/clients/invoices', 'u_nihal');
    const v = currentView();
    const managed = new Set(tables().clients.filter((c) => c.accountManagerId === 'u_nihal').map((c) => c.id));
    expect(v.invoices.length).toBeGreaterThan(0);
    expect(v.invoices.length).toBeLessThan(reformInvoices().length);
    expect(v.invoices.every((i) => managed.has(i.clientId))).toBe(true);
    expect(v.receipts.every((r) => managed.has(r.clientId))).toBe(true);
    const tabs = await screen.findByRole('radiogroup', { name: 'State' });
    expect(within(tabs).getByRole('radio', { name: new RegExp(`^All\\s*${v.invoices.length}$`) })).toBeInTheDocument();
    for (const name of ['New invoice', 'Record receipt']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Retainer invoices to draft')).not.toBeInTheDocument();

    // Another manager's invoice by its address is not there.
    const theirs = reformInvoices().find((i) => !managed.has(i.clientId))!;
    closeApp();
    await openApp(`/clients/invoices/${theirs.id}`, 'u_nihal');
    expect(await screen.findByText('This invoice is not here')).toBeInTheDocument();

    // Their own, unpaid: the document and nothing to press but Print.
    const own = v.invoices.find((i) => i.status === 'approved' && invoiceInfo(v, i).due > 0)!;
    closeApp();
    await openApp(`/clients/invoices/${own.id}`, 'u_nihal');
    expect(await screen.findByRole('article', { name: 'Tax invoice' })).toBeInTheDocument();
    for (const name of ['Record receipt', 'More actions', 'Approve', 'Edit']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();

    closeApp();
    await openApp(`/clients/invoices/new?clientId=${own.clientId}`, 'u_nihal');
    expect(await screen.findByText('You do not have access to drafting invoices')).toBeInTheDocument();

    const receipt = v.receipts[0];
    closeApp();
    await openApp(`/clients/receipts?receipt=${receipt.id}`, 'u_nihal');
    const drawer = await screen.findByRole('dialog', { name: new RegExp(`from ${clientName(receipt.clientId)}`) });
    expect(within(drawer).queryByRole('button', { name: 'Delete receipt' })).not.toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: /^Remove the allocation/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record receipt', hidden: true })).not.toBeInTheDocument();

    // And underneath the screen, the same refusals.
    signInAs('u_nihal');
    await expect(recordReceipt({ clientId: own.clientId, receivedOn: TODAY, amount: 100, method: 'bank' })).rejects.toThrow();
    await expect(cancelInvoice(own.id, 'no')).rejects.toThrow();
    await expect(updateInvoice(own.id, { notes: 'no' })).rejects.toThrow();
    await expect(draftRetainerInvoices()).rejects.toThrow();
    const anyDraft = reformInvoices().find((i) => i.status === 'draft')!;
    await expect(approveInvoice(anyDraft.id)).rejects.toThrow();
  });

  it('accounts sees every invoice and may draft, approve and record; HR is refused the money pages', async () => {
    await openApp('/clients/invoices', ACCOUNTS);
    expect(currentView().invoices).toHaveLength(reformInvoices().length);
    expect(await screen.findByRole('button', { name: 'New invoice' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record receipt' })).toBeInTheDocument();
    expect(screen.getByLabelText('Retainer invoices to draft')).toBeInTheDocument();
    // Nothing of another workspace is ever in view.
    expect(currentView().invoices.every((i) => i.tenantId === REFORM)).toBe(true);
    expect(currentView().receipts.every((r) => r.tenantId === REFORM)).toBe(true);

    for (const path of ['/clients/invoices', '/clients/receipts']) {
      closeApp();
      await openApp(path, 'u_divya');
      expect(await screen.findByText(/You do not have access to/)).toBeInTheDocument();
    }
    signInAs('u_divya');
    expect(currentView().invoices).toHaveLength(0);
    expect(currentView().receipts).toHaveLength(0);
    expect(currentView().allocations).toHaveLength(0);
  });
});
