/**
 * The filters of the three money lists, read from the URL. Pure: no React, so the sidebar
 * can count a favourite view before any of these pages has been fetched.
 *
 *   /leads/quotations   state · owner · currency · q · range | from,to · leadId · clientId
 *   /clients/invoices   state · client · series · currency · age · origin · month · range | from,to · q
 *   /clients/receipts   client · method · onaccount · range | from,to · q
 */
import type { View } from '@/data';
import { invoiceInfo, type InvoiceInfo } from '@/data/select';
import { unallocated, type AgeBucket, type InvoiceState } from '@/domain/billing';
import type { ID, Invoice, Quotation, Receipt } from '@/domain/types';
import { dateOfTs, isISODate, isMonthKey, monthKey, presetRange, type DateRange, type ISODate, type RangePreset } from '@/lib/dates';
import { round2 } from '@/lib/money';
import { matches } from '@/lib/util';
import type { ViewCounter } from '@/shell/views';

// ---------------------------------------------------------------- a date range in the URL

const PRESETS: RangePreset[] = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'last_30', 'this_year'];

export interface UrlRange extends DateRange {
  preset?: RangePreset;
}

/** `range=this_month` keeps moving with today; `from` and `to` are two fixed days. Null when neither is set. */
export function readRange(params: URLSearchParams, today: ISODate): UrlRange | null {
  const preset = params.get('range') as RangePreset | null;
  if (preset && PRESETS.includes(preset)) return { ...presetRange(preset, today), preset };
  const from = params.get('from');
  const to = params.get('to');
  if (isISODate(from) && isISODate(to) && from <= to) return { from, to };
  return null;
}

const inside = (d: ISODate | null, r: DateRange | null): boolean => !r || (d != null && d >= r.from && d <= r.to);
const list = (params: URLSearchParams, key: string): string[] => (params.get(key) ?? '').split(',').filter(Boolean);

// ---------------------------------------------------------------- quotations

/** What a quotation is doing now. `viewed` and `expired` are read from a sent one, not stored. */
export type QuoteState = 'draft' | 'sent' | 'viewed' | 'accepted' | 'declined' | 'expired';

export const QUOTE_STATES: Array<{ key: QuoteState; label: string }> = [
  { key: 'draft', label: 'Draft' },
  { key: 'sent', label: 'Sent' },
  { key: 'viewed', label: 'Opened' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'declined', label: 'Declined' },
  { key: 'expired', label: 'Expired' },
];

export function quoteState(q: Pick<Quotation, 'status' | 'validUntil' | 'opens'>, today: ISODate): QuoteState {
  if (q.status === 'draft') return 'draft';
  if (q.status === 'accepted') return 'accepted';
  if (q.status === 'rejected') return 'declined';
  if (q.validUntil < today) return 'expired';
  return q.opens.length > 0 ? 'viewed' : 'sent';
}

export interface QuoteRow {
  quote: Quotation;
  state: QuoteState;
  /** The company, or the person when there is no company. */
  partyName: string;
}

export function quoteRow(v: View, quote: Quotation): QuoteRow {
  return { quote, state: quoteState(quote, v.today), partyName: quote.party.company || quote.party.name };
}

/** Every quotation this person may see that the filters let through, newest first. `state` is left out when `ignoreState` is set, so the tabs can count. */
export function filterQuotes(v: View, params: URLSearchParams, opts: { ignoreState?: boolean } = {}): QuoteRow[] {
  const states = opts.ignoreState ? [] : list(params, 'state');
  const owner = params.get('owner') ?? '';
  const ownerId = owner === 'me' ? v.me : owner;
  const currency = params.get('currency') ?? '';
  const leadId = params.get('leadId') ?? '';
  const clientId = params.get('clientId') ?? '';
  const text = (params.get('q') ?? '').trim();
  const range = readRange(params, v.today);
  const out: QuoteRow[] = [];
  for (const quote of v.quotations) {
    if (ownerId && quote.createdBy !== ownerId) continue;
    if (currency && quote.currency !== currency) continue;
    if (leadId && quote.leadId !== leadId) continue;
    if (clientId && quote.clientId !== clientId) continue;
    if (!inside(quote.quoteDate, range)) continue;
    if (text && !(matches(quote.number, text) || matches(quote.party.company, text) || matches(quote.party.name, text))) continue;
    const row = quoteRow(v, quote);
    // "open" is everything still waiting on the client.
    if (states.length && !states.includes(row.state) && !(states.includes('open') && (row.state === 'sent' || row.state === 'viewed'))) continue;
    out.push(row);
  }
  return out.sort((a, b) => b.quote.quoteDate.localeCompare(a.quote.quoteDate) || b.quote.number.localeCompare(a.quote.number));
}

// ---------------------------------------------------------------- invoices

/** The tabs of the invoice list. An invoice is in exactly one. */
export type InvoiceTab = 'draft' | 'due' | 'overdue' | 'paid' | 'cancelled';

export const INVOICE_TABS: Array<{ key: InvoiceTab; label: string }> = [
  { key: 'draft', label: 'Drafts' },
  { key: 'due', label: 'Due' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'paid', label: 'Paid' },
  { key: 'cancelled', label: 'Cancelled' },
];

export function invoiceTab(state: InvoiceState): InvoiceTab {
  if (state === 'draft') return 'draft';
  if (state === 'overdue') return 'overdue';
  if (state === 'paid') return 'paid';
  if (state === 'cancelled' || state === 'skipped') return 'cancelled';
  return 'due';
}

/** What a `state` in the URL lets through. Other modules link with their own words for it. */
function tabsFor(states: string[]): Set<InvoiceTab> | null {
  if (!states.length) return null;
  const out = new Set<InvoiceTab>();
  for (const s of states) {
    if (s === 'draft' || s === 'drafts') out.add('draft');
    else if (s === 'due' || s === 'unpaid' || s === 'part_paid') out.add('due');
    else if (s === 'overdue') out.add('overdue');
    else if (s === 'paid') out.add('paid');
    else if (s === 'cancelled' || s === 'skipped') out.add('cancelled');
    else if (s === 'open' || s === 'outstanding' || s === 'owed') {
      out.add('due');
      out.add('overdue');
    }
  }
  return out.size ? out : null;
}

export interface InvoiceRow extends InvoiceInfo {
  tab: InvoiceTab;
  clientName: string;
  /** The day it is listed under: its invoice date, or the day a draft was made. */
  listedOn: ISODate;
}

export function invoiceRow(v: View, inv: Invoice): InvoiceRow {
  const info = invoiceInfo(v, inv);
  return { ...info, tab: invoiceTab(info.state), clientName: v.clientLabel(inv.clientId)?.name ?? inv.party.company ?? '', listedOn: inv.invoiceDate ?? dateOfTs(inv.createdAt, v.tz) };
}

export function filterInvoices(v: View, params: URLSearchParams, opts: { ignoreState?: boolean } = {}): InvoiceRow[] {
  const tabs = opts.ignoreState ? null : tabsFor(list(params, 'state'));
  const client = params.get('client') ?? '';
  const series = params.get('series') ?? '';
  const currency = params.get('currency') ?? '';
  const age = (params.get('age') ?? '') as AgeBucket | '';
  const origin = params.get('origin') ?? '';
  const month = params.get('month');
  const text = (params.get('q') ?? '').trim();
  const range = readRange(params, v.today);
  const out: InvoiceRow[] = [];
  for (const inv of v.invoices) {
    if (client && inv.clientId !== client) continue;
    if (series && inv.series !== series) continue;
    if (currency && inv.currency !== currency) continue;
    if (origin && inv.origin !== origin) continue;
    const row = invoiceRow(v, inv);
    // A month matches the month a retainer invoice bills, or the month any invoice is dated in.
    if (isMonthKey(month) && inv.period !== month && monthKey(row.listedOn) !== month) continue;
    if (!inside(row.listedOn, range)) continue;
    if (age && !(row.due > 0 && row.age === age)) continue;
    if (text && !(matches(inv.number, text) || matches(row.clientName, text) || matches(inv.party.company, text) || matches(inv.party.name, text))) continue;
    if (tabs && !tabs.has(row.tab)) continue;
    out.push(row);
  }
  // Newest first; a draft has no number yet, so it sorts by the day it was made.
  return out.sort((a, b) => b.listedOn.localeCompare(a.listedOn) || (b.invoice.number ?? '').localeCompare(a.invoice.number ?? '') || b.invoice.createdAt.localeCompare(a.invoice.createdAt));
}

// ---------------------------------------------------------------- receipts

export interface ReceiptRow {
  receipt: Receipt;
  clientName: string;
  /** Cash of this receipt set against invoices. */
  allocated: number;
  /** Tax deducted at source, credited to the invoices this receipt settled. Not part of the cash. */
  tds: number;
  /** Cash not yet set against an invoice: the client's money on account. */
  onAccount: number;
  invoiceIds: ID[];
}

export function receiptRow(v: View, receipt: Receipt): ReceiptRow {
  let allocated = 0;
  let tds = 0;
  const invoiceIds: ID[] = [];
  for (const a of v.allocations) {
    if (a.receiptId !== receipt.id) continue;
    allocated += a.amount;
    tds += a.tds;
    invoiceIds.push(a.invoiceId);
  }
  return { receipt, clientName: v.clientLabel(receipt.clientId)?.name ?? '', allocated: round2(allocated), tds: round2(tds), onAccount: unallocated(receipt, v.allocations), invoiceIds };
}

export function filterReceipts(v: View, params: URLSearchParams): ReceiptRow[] {
  const client = params.get('client') ?? '';
  const method = params.get('method') ?? '';
  const currency = params.get('currency') ?? '';
  const onAccount = params.get('onaccount') === '1';
  const text = (params.get('q') ?? '').trim();
  const range = readRange(params, v.today);
  const out: ReceiptRow[] = [];
  for (const r of v.receipts) {
    if (client && r.clientId !== client) continue;
    if (method && r.method !== method) continue;
    if (currency && r.currency !== currency) continue;
    if (!inside(r.receivedOn, range)) continue;
    const row = receiptRow(v, r);
    if (onAccount && !(row.onAccount > 0)) continue;
    if (text && !(matches(r.reference, text) || matches(row.clientName, text) || matches(r.note, text))) continue;
    out.push(row);
  }
  return out.sort((a, b) => b.receipt.receivedOn.localeCompare(a.receipt.receivedOn) || b.receipt.at.localeCompare(a.receipt.at));
}

// ---------------------------------------------------------------- favourite-view counts

export const counters: Record<string, ViewCounter> = {
  '/leads/quotations': (v, params) => filterQuotes(v, params).length,
  '/clients/invoices': (v, params) => filterInvoices(v, params).length,
  '/clients/receipts': (v, params) => filterReceipts(v, params).length,
};
