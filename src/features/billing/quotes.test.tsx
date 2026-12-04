// @vitest-environment jsdom
/**
 * Quotations in the real app: who sees and may change which, a quotation written from the
 * catalogue, sent, answered by the client on the public link and turned into an invoice,
 * and every state the public link can be in.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { boot } from '@/data';
import { createInvoice, createQuote, invoiceFromQuote, sendQuote, updateQuote } from '@/data/actions';
import { docTotals } from '@/domain/billing';
import type { DocItem } from '@/domain/types';
import { fmtMoney } from '@/lib/money';
import { closeApp, currentView, freshData, installDom, openApp, SEED, signInAs, tables, TODAY } from '@/test/app';
import { amountInWords, approvalPreview, gstSuggestion } from './doc';
import { counters, filterQuotes, quoteState } from './filter';

vi.setConfig({ testTimeout: 60_000 });

beforeAll(async () => {
  installDom();
  // The app builds its data once, the first time it starts. Done here, so a test's own data is never rebuilt under it.
  await boot();
});
beforeEach(freshData);
afterEach(closeApp);

const FOUNDER = SEED.ownerUserId;
const REFORM = SEED.reformTenantId;
const tenant = () => tables().tenants.find((t) => t.id === REFORM)!;
const quoteNow = (id: string) => tables().quotations.find((q) => q.id === id)!;
const totalRow = (label: string) => within(screen.getByRole('table', { name: 'Totals' })).getByRole('row', { name: new RegExp(`^${label}`) });
const line = (description: string, quantity: number, rate: number, kind: DocItem['kind'] = 'service'): DocItem => ({ id: description, serviceId: null, description, quantity, rate, kind, sac: null });

describe('who sees which quotations', () => {
  it('a salesperson sees their own, never anyone else’s, and is refused invoices and receipts', async () => {
    await openApp('/leads/quotations', 'u_minha');
    const mine = currentView().quotations;
    const others = tables().quotations.filter((q) => q.tenantId === REFORM && !mine.some((m) => m.id === q.id));
    expect(mine.length).toBeGreaterThan(0);
    expect(others.length).toBeGreaterThan(0);
    expect(mine.length).toBeLessThanOrEqual(25);
    expect(await screen.findByRole('heading', { name: 'Quotations' })).toBeInTheDocument();
    for (const q of mine) expect(await screen.findByRole('link', { name: q.number })).toBeInTheDocument();
    for (const q of others) expect(screen.queryByText(q.number)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New quotation' })).toBeInTheDocument();
    // The sidebar's favourite-view count goes through the same filter.
    expect(counters['/leads/quotations'](currentView(), new URLSearchParams(), '', '/leads/quotations')).toBe(mine.length);

    // Somebody else's quotation by its address: not there, and not told apart from a deleted one.
    closeApp();
    await openApp(`/leads/quotations/${others[0].id}`, 'u_minha');
    expect(await screen.findByText('This quotation is not here')).toBeInTheDocument();

    for (const path of ['/clients/invoices', '/clients/receipts', '/clients/invoices/inv_0066']) {
      closeApp();
      await openApp(path, 'u_minha');
      expect(await screen.findByText(/You do not have access to/)).toBeInTheDocument();
    }
    // And the data layer refuses what the screen never offers.
    signInAs('u_minha');
    expect(currentView().invoices).toHaveLength(0);
    expect(currentView().receipts).toHaveLength(0);
    await expect(createInvoice({ clientId: 'c_01', items: [] })).rejects.toThrow();
    await expect(updateQuote(others[0].id, { notes: 'mine now' })).rejects.toThrow();
  });

  it('an account lead reads the quotations of their clients and leads but cannot write, send or answer one', async () => {
    const { user } = await openApp('/leads/quotations', 'u_nihal');
    const mine = currentView().quotations;
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.length).toBeLessThan(tables().quotations.filter((q) => q.tenantId === REFORM).length);
    expect(await screen.findByRole('link', { name: mine[0].number })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New quotation' })).not.toBeInTheDocument();

    const open = mine.find((q) => q.status === 'sent')!;
    await user.click(screen.getByRole('link', { name: open.number }));
    expect(await screen.findByRole('article', { name: 'Quotation' })).toBeInTheDocument();
    for (const name of ['Send to client', 'Mark accepted', 'Mark declined', 'Edit', 'More actions']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();

    closeApp();
    await openApp('/leads/quotations/new?clientId=c_01', 'u_nihal');
    expect(await screen.findByText('You do not have access to writing quotations')).toBeInTheDocument();
    closeApp();
    await openApp(`/leads/quotations/${open.id}/edit`, 'u_nihal');
    expect(await screen.findByText('You do not have access to changing this quotation')).toBeInTheDocument();
    signInAs('u_nihal');
    await expect(sendQuote(open.id)).rejects.toThrow();
    await expect(createQuote({ clientId: 'c_01', items: [] })).rejects.toThrow();
  });

  it('accounts reads every quotation, changes none, and may invoice an accepted one', async () => {
    await openApp('/leads/quotations', 'u_ramesh');
    const all = tables().quotations.filter((q) => q.tenantId === REFORM);
    expect(currentView().quotations).toHaveLength(all.length);
    expect(await screen.findByText(new RegExp(`^${all.length} quotations`))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New quotation' })).not.toBeInTheDocument();

    const accepted = all.find((q) => q.status === 'accepted' && q.clientId && !tables().invoices.some((i) => i.quotationId === q.id))!;
    closeApp();
    await openApp(`/leads/quotations/${accepted.id}`, 'u_ramesh');
    expect(await screen.findByRole('button', { name: 'Make invoice' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument();
  });
});

describe('the list', () => {
  it('counts each state once, reads expiry from the validity, and filters from the address', async () => {
    const { user, url } = await openApp('/leads/quotations', FOUNDER);
    const v = currentView();
    const all = filterQuotes(v, new URLSearchParams());
    expect(all).toHaveLength(v.quotations.length);
    const expired = all.filter((r) => r.state === 'expired');
    expect(expired.length).toBeGreaterThan(0);
    for (const r of expired) {
      expect(r.quote.status).toBe('sent');
      expect(r.quote.validUntil < TODAY).toBe(true);
    }
    // A sent quotation is "opened" once the client has looked, and expires the day after its last valid day.
    expect(quoteState({ status: 'sent', validUntil: TODAY, opens: [] }, TODAY)).toBe('sent');
    expect(quoteState({ status: 'sent', validUntil: TODAY, opens: ['x'] }, TODAY)).toBe('viewed');
    expect(quoteState({ status: 'sent', validUntil: '2026-12-01', opens: ['x'] }, TODAY)).toBe('expired');
    expect(quoteState({ status: 'accepted', validUntil: '2026-01-01', opens: [] }, TODAY)).toBe('accepted');

    const tabs = await screen.findByRole('radiogroup', { name: 'State' });
    const byState = (s: string) => all.filter((r) => r.state === s).length;
    expect(within(tabs).getByRole('radio', { name: new RegExp(`^All\\s*${all.length}$`) })).toBeInTheDocument();
    expect(['draft', 'sent', 'viewed', 'accepted', 'declined', 'expired'].reduce((n, s) => n + byState(s), 0)).toBe(all.length);

    await user.click(within(tabs).getByRole('radio', { name: /^Expired/ }));
    await waitFor(() => expect(url()).toBe('/leads/quotations?state=expired'));
    const table = screen.getByRole('table');
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(expired.length + 1));

    // Three currencies, each shown in its own; the owner and currency filters are one query away.
    expect(filterQuotes(v, new URLSearchParams('currency=GBP')).every((r) => r.quote.currency === 'GBP')).toBe(true);
    expect(filterQuotes(v, new URLSearchParams('owner=u_minha')).every((r) => r.quote.createdBy === 'u_minha')).toBe(true);
    expect(filterQuotes(v, new URLSearchParams('state=open')).every((r) => r.state === 'sent' || r.state === 'viewed')).toBe(true);
    const some = all[3];
    expect(filterQuotes(v, new URLSearchParams(`q=${encodeURIComponent(some.quote.number)}`)).map((r) => r.quote.id)).toEqual([some.quote.id]);
    expect(filterQuotes(v, new URLSearchParams('from=2026-12-01&to=2026-12-31')).every((r) => r.quote.quoteDate >= '2026-12-01')).toBe(true);
  });
});

describe('writing a quotation', () => {
  it('for a lead: the lead’s services come from the catalogue at that currency’s rate, and the tax is suggested with its reason', async () => {
    const lead = tables().leads.find((l) => l.id === 'ld_0026')!;
    const svc = (id: string) => tables().services.find((s) => s.id === id)!;
    expect(lead.ownerId).toBe('u_minha');
    const first = svc(lead.serviceIds[0]);
    const { user, url } = await openApp(`/leads/quotations/new?leadId=${lead.id}`, 'u_minha');
    expect(await screen.findByLabelText('Line 1 description')).toHaveValue(first.name);
    expect(screen.getByLabelText('Line 1 rate')).toHaveValue(new Intl.NumberFormat('en-IN').format(first.rates.INR!));
    // In India with no state on record: treated as another state, and it says so.
    expect(screen.getByRole('radio', { name: 'IGST' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('gst-reason')).toHaveTextContent('No state is recorded for this party');

    const reel = svc('svc_reel');
    await user.click(screen.getByRole('combobox', { name: 'Add from the catalogue' }));
    await user.click(await screen.findByRole('option', { name: new RegExp(reel.name) }));
    expect(await screen.findByLabelText('Line 2 description')).toHaveValue(reel.name);

    const rate = tenant().settings.billing.gstRate;
    const expected = docTotals({ items: [line(first.name, 1, first.rates.INR!), line(reel.name, 1, reel.rates.INR!)], discount: { kind: 'none', value: 0 }, gstMode: 'igst', gstRate: rate, currency: 'INR' });
    await waitFor(() => expect(totalRow('Total')).toHaveTextContent(fmtMoney(expected.total, 'INR')));
    expect(totalRow(`IGST ${rate}%`)).toHaveTextContent(fmtMoney(expected.igst, 'INR'));

    const before = new Set(tables().quotations.map((q) => q.id));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(url()).toMatch(/^\/leads\/quotations\/(?!new)[^/?]+$/));
    const made = tables().quotations.find((q) => !before.has(q.id))!;
    expect(made).toMatchObject({ status: 'draft', leadId: lead.id, clientId: null, createdBy: 'u_minha', currency: 'INR', gstMode: 'igst' });
    expect(made.items.map((i) => i.serviceId)).toEqual([first.id, reel.id]);
    expect(docTotals(made)).toEqual(expected);
    // A draft is not reachable from a link, and the lead has no client yet to invoice.
    closeApp();
    await openApp(`/q/${made.token}`);
    expect(await screen.findByText('This link does not open a quotation')).toBeInTheDocument();
  });

  it('written for a client, sent, accepted on the client’s link with a note, and turned into a draft invoice', async () => {
    const client = tables().clients.find((c) => c.id === 'c_01')!;
    const before = new Set(tables().quotations.map((q) => q.id));
    const rate = tenant().settings.billing.gstRate;
    const { user, url } = await openApp('/leads/quotations/new?clientId=c_01', FOUNDER);

    // Kerala to Kerala: CGST and SGST, with the reason on the screen.
    expect(await screen.findByTestId('gst-reason')).toHaveTextContent('Same state as the workspace, Kerala (32)');
    expect(screen.getByRole('radio', { name: 'CGST + SGST' })).toHaveAttribute('aria-checked', 'true');
    await user.type(screen.getByLabelText('Line 1 description'), 'Festive campaign film');
    await user.clear(screen.getByLabelText('Line 1 quantity'));
    await user.type(screen.getByLabelText('Line 1 quantity'), '2');
    await user.type(screen.getByLabelText('Line 1 rate'), '12500.50');

    const expected = docTotals({ items: [line('Festive campaign film', 2, 12500.5)], discount: { kind: 'none', value: 0 }, gstMode: 'cgst_sgst', gstRate: rate, currency: 'INR' });
    // 25,001 + 2,250.09 + 2,250.09 = 29,501.18: a rupee document is rounded off to the rupee, and says by how much.
    expect(expected).toMatchObject({ services: 25001, cgst: 2250.09, sgst: 2250.09, total: 29501, roundOff: -0.18 });
    await waitFor(() => expect(totalRow('Total')).toHaveTextContent('₹29,501'));
    expect(totalRow(`CGST ${rate / 2}%`)).toHaveTextContent('₹2,250.09');
    expect(totalRow(`SGST ${rate / 2}%`)).toHaveTextContent('₹2,250.09');
    expect(totalRow('Round-off')).toHaveTextContent('−₹0.18');

    // Changing the tax by hand is allowed, and is called out against the suggestion.
    await user.click(screen.getByRole('radio', { name: 'No GST' }));
    expect(await screen.findByText('You chose No GST; the suggestion is CGST + SGST.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use the suggestion' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'CGST + SGST' })).toHaveAttribute('aria-checked', 'true'));

    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(url()).toMatch(/^\/leads\/quotations\/(?!new)[^/?]+$/));
    const id = url().split('/').pop()!;
    expect(before.has(id)).toBe(false);
    expect(quoteNow(id)).toMatchObject({ status: 'draft', clientId: 'c_01', leadId: null, createdBy: FOUNDER, currency: 'INR', gstMode: 'cgst_sgst', notes: tenant().settings.billing.notes, terms: tenant().settings.billing.terms });
    expect(quoteNow(id).party.company).toBe(client.name);
    expect(docTotals(quoteNow(id))).toEqual(expected);
    expect(tables().quotations.filter((q) => q.number === quoteNow(id).number)).toHaveLength(1);

    // Send: the link appears, ready to copy.
    await user.click(await screen.findByRole('button', { name: 'Send to client' }));
    await waitFor(() => expect(quoteNow(id).status).toBe('sent'));
    const token = quoteNow(id).token;
    expect(((await screen.findByLabelText('Client link')) as HTMLInputElement).value).toContain(`/q/${token}`);

    // The agency previewing its own link is not the client opening it.
    closeApp();
    await openApp(`/q/${token}?preview=1`);
    expect(await screen.findByText('This is a preview')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept quotation' })).not.toBeInTheDocument();
    expect(quoteNow(id).opens).toHaveLength(0);

    // The client, signed in nowhere, opens the link: no shell, the agency's document, one open recorded.
    closeApp();
    const pub = await openApp(`/q/${token}`);
    const sheet = await screen.findByRole('article', { name: 'Quotation' });
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
    expect(within(sheet).getByText(client.name)).toBeInTheDocument();
    expect(within(sheet).getByText('Festive campaign film')).toBeInTheDocument();
    expect(totalRow('Total')).toHaveTextContent('₹29,501');
    expect(within(sheet).getByText(amountInWords(29501, 'INR'))).toBeInTheDocument();
    await waitFor(() => expect(quoteNow(id).opens).toHaveLength(1));

    // No name, no answer.
    await pub.user.click(screen.getByRole('button', { name: 'Accept quotation' }));
    expect(await screen.findByText('Please enter your name.')).toBeInTheDocument();
    expect(quoteNow(id).status).toBe('sent');

    await pub.user.type(screen.getByLabelText(/Your name/), 'Fathima R');
    await pub.user.type(screen.getByLabelText(/A note for the agency/), 'Please start on Monday');
    await pub.user.click(screen.getByRole('button', { name: 'Accept quotation' }));
    await waitFor(() => expect(quoteNow(id).status).toBe('accepted'));
    expect([quoteNow(id).decidedByName, quoteNow(id).decisionNote]).toEqual(['Fathima R', 'Please start on Monday']);
    expect(await screen.findByText('Thank you. Your acceptance has been recorded.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept quotation' })).not.toBeInTheDocument();
    expect(quoteNow(id).opens).toHaveLength(1);
    // Whoever wrote it is told.
    expect(tables().notifications.some((n) => n.userId === FOUNDER && n.title.includes(quoteNow(id).number) && n.title.includes('accepted'))).toBe(true);

    // Accounts opens it, sees what the client said, and makes the invoice: a draft, same lines, same totals.
    closeApp();
    const acc = await openApp(`/leads/quotations/${id}`, 'u_ramesh');
    expect(await screen.findByText('“Please start on Monday”')).toBeInTheDocument();
    await acc.user.click(screen.getByRole('button', { name: 'Make invoice' }));
    await waitFor(() => expect(acc.url()).toMatch(/^\/clients\/invoices\/[^/]+$/));
    const inv = tables().invoices.find((i) => i.quotationId === id)!;
    expect(inv).toMatchObject({ status: 'draft', number: null, seq: null, invoiceDate: null, origin: 'quotation', clientId: 'c_01', series: 'gst', gstMode: 'cgst_sgst' });
    expect(acc.url()).toBe(`/clients/invoices/${inv.id}`);
    expect(docTotals(inv)).toEqual(expected);
    expect(await screen.findByRole('heading', { name: 'Draft invoice' })).toBeInTheDocument();
    // Once, and only once.
    await expect(invoiceFromQuote(id)).rejects.toThrow(/already been invoiced/);
    expect(tables().invoices.filter((i) => i.quotationId === id)).toHaveLength(1);
  });

  it('a draft can be duplicated and deleted; an answered quotation can be neither edited nor deleted', async () => {
    const draft = tables().quotations.find((q) => q.tenantId === REFORM && q.status === 'draft')!;
    const count = tables().quotations.length;
    const { user, url } = await openApp(`/leads/quotations/${draft.id}`, FOUNDER);
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Duplicate as a new draft' }));
    await waitFor(() => expect(tables().quotations).toHaveLength(count + 1));
    const copy = tables().quotations[tables().quotations.length - 1];
    await waitFor(() => expect(url()).toBe(`/leads/quotations/${copy.id}/edit`));
    expect(copy).toMatchObject({ status: 'draft', quoteDate: TODAY, leadId: draft.leadId, createdBy: FOUNDER, sentAt: null });
    expect(copy.number).not.toBe(draft.number);
    expect(copy.token).not.toBe(draft.token);
    expect(docTotals(copy)).toEqual(docTotals(draft));

    closeApp();
    const again = await openApp(`/leads/quotations/${copy.id}`, FOUNDER);
    await again.user.click(await screen.findByRole('button', { name: 'More actions' }));
    await again.user.click(await screen.findByRole('menuitem', { name: 'Delete draft' }));
    await again.user.click(await screen.findByRole('button', { name: 'Delete draft' }));
    await waitFor(() => expect(tables().quotations.some((q) => q.id === copy.id)).toBe(false));
    await waitFor(() => expect(again.url()).toBe('/leads/quotations'));

    const answered = tables().quotations.find((q) => q.tenantId === REFORM && q.status === 'rejected')!;
    closeApp();
    await openApp(`/leads/quotations/${answered.id}/edit`, FOUNDER);
    expect(await screen.findByText('This quotation was declined and is kept as it was')).toBeInTheDocument();
    signInAs(FOUNDER);
    await expect(updateQuote(answered.id, { notes: 'changed' })).rejects.toThrow(/can no longer be edited/);
  });
});

describe('the client’s link', () => {
  it('says plainly when the link is unknown, expired, or already answered, and records nothing', async () => {
    await openApp('/q/not-a-real-token');
    expect(await screen.findByText('This link does not open a quotation')).toBeInTheDocument();

    const expired = tables().quotations.find((q) => q.tenantId === REFORM && q.status === 'sent' && q.validUntil < TODAY)!;
    const opens = expired.opens.length;
    closeApp();
    await openApp(`/q/${expired.token}`);
    expect(await screen.findByText('This quotation has expired')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Quotation' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept quotation' })).not.toBeInTheDocument();
    expect(quoteNow(expired.id).opens).toHaveLength(opens);
    expect(quoteNow(expired.id).status).toBe('sent');

    const accepted = tables().quotations.find((q) => q.tenantId === REFORM && q.status === 'accepted')!;
    closeApp();
    await openApp(`/q/${accepted.token}`);
    expect(await screen.findByText('This quotation has been accepted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept quotation' })).not.toBeInTheDocument();

    const declined = tables().quotations.find((q) => q.tenantId === REFORM && q.status === 'rejected')!;
    closeApp();
    await openApp(`/q/${declined.token}`);
    expect(await screen.findByText('This quotation was declined')).toBeInTheDocument();
  });

  it('a client can decline, in a foreign currency, and the answer shows in the agency’s seat', async () => {
    const live = tables().quotations.find((q) => q.tenantId === REFORM && q.status === 'sent' && q.validUntil >= TODAY && q.currency !== 'INR')!;
    const opens = live.opens.length;
    const { user } = await openApp(`/q/${live.token}`);
    const sheet = await screen.findByRole('article', { name: 'Quotation' });
    // No GST abroad, and pence or fils are kept: the total is exactly what docTotals says.
    const totals = docTotals(live);
    expect(totals.tax).toBe(0);
    expect(totals.roundOff).toBe(0);
    expect(totalRow('Total')).toHaveTextContent(fmtMoney(totals.total, live.currency));
    expect(within(sheet).queryByText(/GST \d/)).not.toBeInTheDocument();
    await waitFor(() => expect(quoteNow(live.id).opens).toHaveLength(opens + 1));

    await user.type(screen.getByLabelText(/Your name/), 'Irfan S');
    await user.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(quoteNow(live.id).status).toBe('rejected'));
    expect(quoteNow(live.id).decidedByName).toBe('Irfan S');
    expect(await screen.findByText('Thank you. Your answer has been recorded.')).toBeInTheDocument();

    closeApp();
    await openApp(`/leads/quotations/${live.id}`, live.createdBy!);
    expect((await screen.findAllByText(/^Declined by Irfan S/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Mark accepted' })).not.toBeInTheDocument();
  });
});

describe('the words and numbers behind the documents', () => {
  it('suggests the tax from where the party is, and says why', () => {
    const t = tenant();
    expect(gstSuggestion(t, { country: 'India', stateCode: '32' }, true)).toMatchObject({ mode: 'cgst_sgst' });
    expect(gstSuggestion(t, { country: 'India', stateCode: '29' }, true)).toEqual({ mode: 'igst', reason: 'Another state, Karnataka (29): the tax is IGST.' });
    expect(gstSuggestion(t, { country: 'India', stateCode: '32' }, false)).toEqual({ mode: 'none', reason: 'This client is not billed with GST: no tax is added.' });
    expect(gstSuggestion(t, { country: 'United Kingdom', stateCode: null }, false).reason).toContain('Billed outside India, in United Kingdom');
    expect(gstSuggestion(t, { country: 'United Arab Emirates', stateCode: null }, true).mode).toBe('none');
  });

  it('writes an amount in words the way each currency is read', () => {
    expect(amountInWords(53100, 'INR')).toBe('Rupees Fifty Three Thousand One Hundred only');
    expect(amountInWords(12345678, 'INR')).toBe('Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight only');
    expect(amountInWords(100000, 'INR')).toBe('Rupees One Lakh only');
    expect(amountInWords(0, 'INR')).toBe('Rupees Zero only');
    expect(amountInWords(1400, 'GBP')).toBe('Pounds One Thousand Four Hundred only');
    expect(amountInWords(3999.99, 'GBP')).toBe('Pounds Three Thousand Nine Hundred Ninety Nine and Ninety Nine Pence only');
    expect(amountInWords(1250000.5, 'AED')).toBe('Dirhams One Million Two Hundred Fifty Thousand and Fifty Fils only');
  });

  it('previews an approval exactly as approving does it', () => {
    signInAs(FOUNDER);
    const v = currentView();
    const draft = v.invoices.find((i) => i.status === 'draft' && i.gstMode !== 'none')!;
    const gst = v.invoices.filter((i) => i.series === 'gst' && i.fy === '26-27' && i.seq != null);
    const next = Math.max(...gst.map((i) => i.seq!)) + 1;
    const p = approvalPreview(v.tenant, v.invoices, draft, TODAY, TODAY);
    expect(p).toMatchObject({ series: 'gst', fy: '26-27', seq: next, number: `${v.tenant.settings.billing.gstInvoicePrefix}/26-27/${String(next).padStart(3, '0')}`, problem: null });
    // A date in the last financial year starts from that year's own sequence.
    expect(approvalPreview(v.tenant, v.invoices, draft, '2026-03-31', TODAY)).toMatchObject({ fy: '25-26', seq: 1 });
    expect(approvalPreview(v.tenant, v.invoices, draft, '2026-12-03', TODAY).problem).toBe('An invoice is dated today or earlier.');
    expect(approvalPreview({ ...v.tenant, gstin: null }, v.invoices, draft, TODAY, TODAY).problem).toContain('no GSTIN');
    expect(approvalPreview(v.tenant, v.invoices, { ...draft, items: [] }, TODAY, TODAY).problem).toBe('Add at least one line before approving.');
  });
});
