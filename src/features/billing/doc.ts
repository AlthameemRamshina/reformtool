/**
 * What the quotation and invoice screens share that is not a component: the half-typed
 * document a form holds, the words for each GST mode and why it was suggested, the number
 * an invoice will get, and the words on a printed document. Pure: no React.
 *
 * No arithmetic lives here. Totals are `docTotals`, the suggested tax is `suggestGstMode`,
 * the financial year is `fyOf`, the number is `docNumber`: all from the domain.
 */
import type { View } from '@/data';
import { docNumber, docTotals, fyOf, periodsDue, suggestGstMode, type InvoiceState } from '@/domain/billing';
import type { Client, DocItem, DocParty, GstMode, ID, Invoice, Lead, Quotation, Receipt, Tenant } from '@/domain/types';
import { addDays, dayInMonth, fmtDate, fmtDayMonth, fmtMonth, isISODate, plural, type ISODate, type MonthKey } from '@/lib/dates';
import type { Currency } from '@/lib/money';
import type { QuoteState } from './filter';

// ---------------------------------------------------------------- GST

/** GST state codes: the first two digits of a GSTIN. */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
};

export const GST_STATE_OPTIONS = Object.entries(GST_STATES)
  .map(([code, name]) => ({ value: code, label: name, sub: code }))
  .sort((a, b) => a.label.localeCompare(b.label));

/** "Kerala (32)", or the bare code for one that is not in the list. */
export function stateName(code: string | null | undefined): string {
  if (!code) return '';
  const name = GST_STATES[code];
  return name ? `${name} (${code})` : `State ${code}`;
}

export const GST_MODE_LABEL: Record<GstMode, string> = { cgst_sgst: 'CGST + SGST', igst: 'IGST', none: 'No GST' };

/** Mirrors what the actions assume: a client says whether it is billed with GST; a lead is, when it is in the workspace's country. */
export function billsWithGst(tenant: Pick<Tenant, 'country'>, party: Pick<DocParty, 'country'>, client: Pick<Client, 'billsWithGst'> | null | undefined): boolean {
  return client ? client.billsWithGst : party.country === tenant.country;
}

export interface GstSuggestion {
  mode: GstMode;
  /** One sentence saying why. */
  reason: string;
}

/** The tax a document starts with, from `suggestGstMode`, and the reason in words. */
export function gstSuggestion(tenant: Pick<Tenant, 'stateCode' | 'country'>, party: Pick<DocParty, 'country' | 'stateCode'>, withGst: boolean): GstSuggestion {
  const mode = suggestGstMode(tenant, party, withGst);
  if (mode === 'cgst_sgst') return { mode, reason: `Same state as the workspace, ${stateName(tenant.stateCode)}: the tax is split into CGST and SGST.` };
  if (mode === 'igst') {
    if (party.stateCode) return { mode, reason: `Another state, ${stateName(party.stateCode)}: the tax is IGST.` };
    return { mode, reason: `No state is recorded for this party, so it is treated as another state: IGST. Set the state if it is in ${stateName(tenant.stateCode) || 'the workspace’s state'}.` };
  }
  if (party.country !== tenant.country) return { mode, reason: `Billed outside ${tenant.country}${party.country ? `, in ${party.country}` : ''}: no GST is charged.` };
  return { mode, reason: 'This client is not billed with GST: no tax is added.' };
}

// ---------------------------------------------------------------- the party

/** The same blocks the actions start a document with. */
export function partyOfClient(client: Client): DocParty {
  return { name: client.contactName, company: client.name, address: client.billingAddress, phone: client.contactPhone, gstin: client.gstin, stateCode: client.stateCode, country: client.country };
}
export function partyOfLead(lead: Lead): DocParty {
  return { name: lead.name, company: lead.company, address: lead.city, phone: lead.phone, gstin: null, stateCode: null, country: lead.country };
}

// ---------------------------------------------------------------- a document being typed

export interface DraftLine {
  /** Stable while the form is open. */
  key: string;
  /** The saved line's id, when there is one. */
  id?: ID;
  serviceId: ID | null;
  description: string;
  quantity: number | null;
  rate: number | null;
  kind: DocItem['kind'];
  sac: string | null;
}

export interface DocDraft {
  party: DocParty;
  currency: Currency;
  lines: DraftLine[];
  discount: Quotation['discount'];
  gstMode: GstMode;
  gstRate: number;
  notes: string;
  terms: string;
}

let lineSeq = 0;
export function newLine(patch: Partial<Omit<DraftLine, 'key'>> = {}): DraftLine {
  lineSeq += 1;
  return { key: `new_${lineSeq}`, serviceId: null, description: '', quantity: 1, rate: null, kind: 'service', sac: null, ...patch };
}

export function linesFrom(items: DocItem[]): DraftLine[] {
  return items.map((i) => ({ key: i.id, id: i.id, serviceId: i.serviceId, description: i.description, quantity: i.quantity, rate: i.rate, kind: i.kind, sac: i.sac }));
}

/** A row nothing has been typed into. The actions drop these too. */
export function isBlankLine(l: DraftLine): boolean {
  return !(l.description.trim() || l.rate || l.serviceId);
}

/** The lines as the document would hold them, for `docTotals` and the preview. */
export function itemsOf(lines: DraftLine[]): DocItem[] {
  return lines.filter((l) => !isBlankLine(l)).map((l) => ({ id: l.id ?? l.key, serviceId: l.serviceId, description: l.description.trim(), quantity: l.quantity ?? 0, rate: l.rate ?? 0, kind: l.kind, sac: l.sac?.trim() || null }));
}

/** The lines as an action takes them: a new line has no id yet. */
export function itemInputs(lines: DraftLine[]): Array<Omit<DocItem, 'id'> & { id?: ID }> {
  return lines.filter((l) => !isBlankLine(l)).map((l) => ({ id: l.id, serviceId: l.serviceId, description: l.description.trim(), quantity: l.quantity ?? 0, rate: l.rate ?? 0, kind: l.kind, sac: l.sac?.trim() || null }));
}

/** What `docTotals` wants, from a draft. */
export function docOf(d: Pick<DocDraft, 'lines' | 'discount' | 'gstMode' | 'gstRate' | 'currency'>): { items: DocItem[]; discount: Quotation['discount']; gstMode: GstMode; gstRate: number; currency: Currency } {
  return { items: itemsOf(d.lines), discount: d.discount, gstMode: d.gstMode, gstRate: d.gstRate, currency: d.currency };
}

/** What stops a draft being saved, in the order a person would fix it. The actions check the same things. */
export function lineProblem(lines: DraftLine[]): string | null {
  const kept = lines.filter((l) => !isBlankLine(l));
  for (let n = 0; n < kept.length; n++) {
    const l = kept[n];
    if (!l.description.trim()) return `Line ${n + 1} needs a description.`;
    if (!((l.quantity ?? 0) > 0)) return `Line ${n + 1}: the quantity must be more than zero.`;
  }
  return null;
}

// ---------------------------------------------------------------- states, in words

export const QUOTE_STATE_LABEL: Record<QuoteState, string> = { draft: 'Draft', sent: 'Sent', viewed: 'Opened', accepted: 'Accepted', declined: 'Declined', expired: 'Expired' };
export const QUOTE_STATE_TONE: Record<QuoteState, 'neutral' | 'info' | 'pur' | 'ok' | 'ink' | 'warn'> = { draft: 'neutral', sent: 'info', viewed: 'pur', accepted: 'ok', declined: 'ink', expired: 'warn' };

export const METHOD_LABEL: Record<Receipt['method'], string> = { bank: 'Bank transfer', upi: 'UPI', cash: 'Cash', cheque: 'Cheque', card: 'Card' };
export const METHOD_OPTIONS = (Object.keys(METHOD_LABEL) as Array<Receipt['method']>).map((m) => ({ value: m, label: METHOD_LABEL[m] }));

export const ORIGIN_LABEL: Record<Invoice['origin'], string> = { manual: 'Raised by hand', retainer: 'Monthly retainer', quotation: 'From a quotation', extra: 'Extra work' };
export const SERIES_LABEL: Record<Invoice['series'], string> = { gst: 'GST series', non_gst: 'Non-GST series' };

/** An invoice's state as a pill would say it. Words always; the tone only repeats them. */
export function invoiceStateWords(state: InvoiceState, inv: Pick<Invoice, 'dueDate'>, daysLate: number, today: ISODate): { label: string; tone: 'neutral' | 'info' | 'ok' | 'warn' | 'bad' | 'ink' } {
  switch (state) {
    case 'draft':
      return { label: 'Draft', tone: 'neutral' };
    case 'skipped':
      return { label: 'Skipped', tone: 'neutral' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'ink' };
    case 'paid':
      return { label: 'Paid', tone: 'ok' };
    case 'overdue':
      return { label: `Overdue · ${plural(daysLate, 'day')}`, tone: 'bad' };
    case 'part_paid':
      return { label: inv.dueDate ? `Part paid · due ${inv.dueDate === today ? 'today' : fmtDayMonth(inv.dueDate)}` : 'Part paid', tone: 'warn' };
    case 'unpaid':
      return { label: inv.dueDate ? (inv.dueDate === today ? 'Due today' : `Due ${fmtDayMonth(inv.dueDate)}`) : 'Due', tone: 'info' };
  }
}

// ---------------------------------------------------------------- approving an invoice

export interface ApprovalPreview {
  series: Invoice['series'];
  fy: string;
  seq: number;
  /** The number it will get if approved with this date. */
  number: string;
  dueDate: ISODate;
  /** What one unit of the invoice's currency is worth in the base currency today. Null when no rate is set. */
  fxRate: number | null;
  /** Why approval would be refused, or null. */
  problem: string | null;
  /** True for the refusals a different date would cure. */
  dateProblem: boolean;
}

/**
 * What approving would do, worked out the way `approveInvoice` does it: the series from the
 * tax, the financial year from the date, the next sequence in that series and year. Only
 * right for someone who sees every invoice: pass the whole list.
 */
export function approvalPreview(tenant: Tenant, invoices: Invoice[], inv: Invoice, date: ISODate | '', today: ISODate): ApprovalPreview {
  const b = tenant.settings.billing;
  const series: Invoice['series'] = inv.gstMode === 'none' ? 'non_gst' : 'gst';
  const on = isISODate(date) ? date : today;
  const fy = fyOf(on, tenant.settings.fyStartMonth);
  const same = invoices.filter((i) => i.series === series && i.fy === fy && i.seq != null);
  const latest = same.reduce<ISODate | null>((d, i) => (i.invoiceDate && (!d || i.invoiceDate > d) ? i.invoiceDate : d), null);
  const seq = same.reduce((n, i) => Math.max(n, i.seq ?? 0), 0) + 1;
  const fxRate = inv.currency === tenant.baseCurrency ? 1 : (tenant.fxRates[inv.currency] ?? null);
  let problem: string | null = null;
  let dateProblem = false;
  if (!inv.items.length) problem = 'Add at least one line before approving.';
  else if (docTotals(inv).total <= 0) problem = 'The invoice adds up to nothing. Check the lines.';
  else if (!isISODate(date)) {
    problem = 'Choose the invoice date.';
    dateProblem = true;
  } else if (date > today) {
    problem = 'An invoice is dated today or earlier.';
    dateProblem = true;
  } else if (series === 'gst' && !tenant.gstin) problem = 'The workspace has no GSTIN, and this invoice charges GST. Add the GSTIN in Settings before approving a GST invoice.';
  else if (latest && date < latest) {
    problem = `The last invoice in this series is dated ${fmtDate(latest)}. This one cannot be dated before it.`;
    dateProblem = true;
  } else if (!fxRate || !(fxRate > 0)) problem = `Set what one ${inv.currency} is worth in ${tenant.baseCurrency} in Settings, then approve.`;
  return { series, fy, seq, number: docNumber(series === 'gst' ? b.gstInvoicePrefix : b.nonGstInvoicePrefix, fy, seq), dueDate: addDays(on, inv.dueDays), fxRate: fxRate && fxRate > 0 ? fxRate : null, problem, dateProblem };
}

// ---------------------------------------------------------------- retainer months to draft

export interface RetainerDue {
  retainerId: ID;
  clientId: ID;
  clientName: string;
  period: MonthKey;
  /** 0 for someone who is not shown client money. */
  amount: number;
  currency: Currency;
}

/**
 * The retainer months `periodsDue` says should have an invoice by today and do not have one,
 * and a sentence for each retainer that is deliberately not being billed this month. The
 * drafting itself is `draftRetainerInvoices`; this only says what it will do.
 */
export function retainerDrafts(v: View): { due: RetainerDue[]; notes: string[] } {
  const have = new Set(v.invoices.filter((i) => i.retainerId && i.period).map((i) => `${i.retainerId}:${i.period}`));
  const due: RetainerDue[] = [];
  const notes: string[] = [];
  for (const r of v.retainers) {
    const client = v.client(r.clientId);
    if (!client || client.archivedAt) continue;
    const periods = periodsDue(r, v.today);
    for (const period of periods) if (!have.has(`${r.id}:${period}`)) due.push({ retainerId: r.id, clientId: client.id, clientName: client.name, period, amount: r.amount, currency: r.currency });
    const now = v.invoices.find((i) => i.retainerId === r.id && i.period === v.month);
    if (now?.status === 'skipped') {
      notes.push(`${client.name}: ${fmtMonth(v.month)} was skipped${now.cancelReason ? ` (${now.cancelReason})` : ''}. The month is kept so it is not drafted again.`);
    } else if (r.status !== 'ended' && r.cycle === 'monthly' && !periods.includes(v.month)) {
      const pause = r.pauses.find((p) => p.from <= v.today && (p.to == null || p.to >= v.today));
      const billOn = dayInMonth(v.month, r.billingDay);
      if (v.today > r.endOn) notes.push(`${client.name}: the retainer lapsed on ${fmtDate(r.endOn)}. Nothing is billed until it is renewed.`);
      else if (pause) notes.push(`${client.name}: paused since ${fmtDate(pause.from)}${pause.reason ? ` (${pause.reason})` : ''}. A month it does not run in at all is not billed.`);
      else if (v.today < billOn && r.startOn <= billOn) notes.push(`${client.name}: ${fmtMonth(v.month)} is drafted on its billing day, ${fmtDayMonth(billOn)}.`);
    }
  }
  due.sort((a, b) => a.period.localeCompare(b.period) || a.clientName.localeCompare(b.clientName));
  return { due, notes };
}

// ---------------------------------------------------------------- an amount in words

const ONES = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below100(n: number): string {
  if (n < 20) return ONES[n];
  return n % 10 ? `${TENS[Math.floor(n / 10)]} ${ONES[n % 10]}` : TENS[Math.floor(n / 10)];
}
function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? below100(r) : ''].filter(Boolean).join(' ');
}
/** Crore, lakh, thousand: the way a rupee amount is read. */
function indianWords(n: number): string {
  if (n === 0) return 'Zero';
  const out: string[] = [];
  const crore = Math.floor(n / 1e7);
  const lakh = Math.floor((n % 1e7) / 1e5);
  const thousand = Math.floor((n % 1e5) / 1000);
  const rest = n % 1000;
  if (crore) out.push(`${indianWords(crore)} Crore`);
  if (lakh) out.push(`${below100(lakh)} Lakh`);
  if (thousand) out.push(`${below100(thousand)} Thousand`);
  if (rest) out.push(below1000(rest));
  return out.join(' ');
}
function westernWords(n: number): string {
  if (n === 0) return 'Zero';
  const out: string[] = [];
  const units: Array<[number, string]> = [
    [1e9, 'Billion'],
    [1e6, 'Million'],
    [1e3, 'Thousand'],
  ];
  let left = n;
  for (const [size, name] of units) {
    const q = Math.floor(left / size);
    if (q) out.push(`${westernWords(q)} ${name}`);
    left %= size;
  }
  if (left) out.push(below1000(left));
  return out.join(' ');
}

const UNIT_WORDS: Record<Currency, [string, string]> = { INR: ['Rupees', 'Paise'], GBP: ['Pounds', 'Pence'], AED: ['Dirhams', 'Fils'] };

/** "Rupees Fifty Three Thousand One Hundred only" · "Pounds One Thousand Two Hundred and Fifty Pence only". */
export function amountInWords(amount: number, currency: Currency): string {
  const minor = Math.round(Math.abs(amount) * 100);
  const whole = Math.floor(minor / 100);
  const part = minor % 100;
  const [major, small] = UNIT_WORDS[currency];
  const words = currency === 'INR' ? indianWords(whole) : westernWords(whole);
  return `${major} ${words}${part ? ` and ${below100(part)} ${small}` : ''} only`;
}
