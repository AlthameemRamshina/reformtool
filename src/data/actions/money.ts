/**
 * Quotations, invoices and receipts.
 *
 * An invoice is a draft until someone with `invoices.approve` approves it. Only then does
 * it get its date, its number in the series for the financial year, and its exchange rate —
 * and from then on it is frozen: it can be cancelled, never edited.
 */
import { canEditInvoice, canEditQuote, canSeeClient, canSeeLead } from '@/domain/access';
import { allocationProblem, docNumber, docTotals, fyOf, periodsDue, suggestGstMode } from '@/domain/billing';
import type { BrandTheme, Client, Currency, DocItem, DocParty, GstMode, ID, Invoice, ISODate, Lead, MonthKey, Quotation, Receipt, Retainer, TS } from '@/domain/types';
import { addDays, fmtDate, fmtMonth, isISODate } from '@/lib/dates';
import { newId, newToken } from '@/lib/util';
import { now as clockNow, todayIn } from '../clock';
import { act, asSystem, type Ctx, type UserCtx } from '../ctx';
import { store } from '../store';

type ItemInput = Omit<DocItem, 'id'> & { id?: ID };
type Discount = Quotation['discount'];

function cleanItems(c: Ctx, items: ItemInput[], allowEmpty: boolean): DocItem[] {
  const out = items
    .filter((i) => i.description.trim() || i.rate || i.serviceId)
    .map((i, n) => {
      if (!i.description.trim()) c.invalid(`Line ${n + 1} needs a description.`);
      if (!(i.quantity > 0)) c.invalid(`Line ${n + 1}: the quantity must be more than zero.`);
      if (!(i.rate >= 0)) c.invalid(`Line ${n + 1}: the rate cannot be negative.`);
      if (i.serviceId) c.get('services', i.serviceId, 'service');
      return { id: i.id || newId('it'), serviceId: i.serviceId ?? null, description: i.description.trim(), quantity: i.quantity, rate: i.rate, kind: i.kind ?? 'service', sac: i.sac?.trim() || null };
    });
  if (!out.length && !allowEmpty) c.invalid('Add at least one line.');
  return out;
}

function cleanDiscount(c: Ctx, d: Discount | undefined): Discount {
  if (!d || d.kind === 'none') return { kind: 'none', value: 0 };
  if (!(d.value >= 0)) c.invalid('The discount cannot be negative.');
  if (d.kind === 'percent' && d.value > 100) c.invalid('A discount cannot be more than 100%.');
  return { kind: d.kind, value: d.value };
}

function checkCurrency(c: Ctx, currency: Currency): void {
  if (!c.tenant.currencies.includes(currency)) c.invalid(`${currency} is not switched on for this workspace.`);
}

function partyOfClient(client: Client): DocParty {
  return { name: client.contactName, company: client.name, address: client.billingAddress, phone: client.contactPhone, gstin: client.gstin, stateCode: client.stateCode, country: client.country };
}
function partyOfLead(lead: Lead): DocParty {
  return { name: lead.name, company: lead.company, address: lead.city, phone: lead.phone, gstin: null, stateCode: null, country: lead.country };
}

/** The next number in a run of `prefix/fy/NNN` numbers. */
function nextSeq(numbers: Array<string | null>, prefix: string, fy: string): number {
  const head = `${prefix}/${fy}/`;
  let max = 0;
  for (const n of numbers) if (n?.startsWith(head)) max = Math.max(max, Number(n.slice(head.length)) || 0);
  return max + 1;
}

// ---------------------------------------------------------------- quotations

export interface QuoteInput {
  leadId?: ID | null;
  clientId?: ID | null;
  party?: Partial<DocParty>;
  currency?: Currency;
  quoteDate?: ISODate;
  validUntil?: ISODate;
  items: ItemInput[];
  discount?: Discount;
  gstMode?: GstMode;
  gstRate?: number;
  notes?: string;
  terms?: string;
}

export const createQuote = (input: QuoteInput) =>
  act((c: UserCtx) => {
    const lead = input.leadId ? c.get('leads', input.leadId, 'lead') : null;
    const client = input.clientId ? c.get('clients', input.clientId, 'client') : lead?.clientId ? (c.find('clients', lead.clientId) ?? null) : null;
    if (!lead && !client) c.invalid('A quotation is for a lead or a client. Choose one.');
    if (lead) c.check(canSeeLead(c.acc, lead));
    if (client && !lead) c.check(canSeeClient(c.acc, client));
    c.check(canEditQuote(c.acc, { clientId: client?.id ?? null, createdBy: c.me, leadOwnerId: lead?.ownerId }));
    const b = c.tenant.settings.billing;
    const currency = input.currency ?? client?.currency ?? lead?.currency ?? c.tenant.baseCurrency;
    checkCurrency(c, currency);
    const party: DocParty = { ...(client ? partyOfClient(client) : partyOfLead(lead!)), ...input.party };
    const quoteDate = input.quoteDate ?? c.today;
    if (!isISODate(quoteDate)) c.invalid('Choose the quotation date.');
    const validUntil = input.validUntil ?? addDays(quoteDate, b.validityDays);
    if (validUntil < quoteDate) c.invalid('It cannot stop being valid before it is dated.');
    const fy = fyOf(quoteDate, c.tenant.settings.fyStartMonth);
    const number = docNumber(b.quotePrefix, fy, nextSeq(c.all('quotations').map((q) => q.number), b.quotePrefix, fy));
    const row = c.add('quotations', {
      number,
      leadId: lead?.id ?? null,
      clientId: client?.id ?? null,
      party,
      currency,
      quoteDate,
      validUntil,
      items: cleanItems(c, input.items, true),
      discount: cleanDiscount(c, input.discount),
      gstMode: input.gstMode ?? suggestGstMode(c.tenant, party, client ? client.billsWithGst : party.country === c.tenant.country),
      gstRate: input.gstRate ?? b.gstRate,
      status: 'draft',
      token: newToken(),
      sentAt: null,
      opens: [],
      decidedAt: null,
      decidedByName: '',
      decisionNote: '',
      notes: input.notes ?? b.notes,
      terms: input.terms ?? b.terms,
      createdBy: c.me,
      createdAt: c.now,
    });
    c.audit('quotation', row.id, 'created', `Drafted quotation ${number} for ${party.company || party.name}`);
    return row;
  });

function editableQuote(c: UserCtx, id: ID): Quotation {
  const q = c.get('quotations', id, 'quotation');
  const lead = q.leadId ? c.find('leads', q.leadId) : undefined;
  c.check(canEditQuote(c.acc, { clientId: q.clientId, createdBy: q.createdBy, leadOwnerId: lead?.ownerId }));
  return q;
}

export const updateQuote = (id: ID, input: Partial<Omit<QuoteInput, 'leadId' | 'clientId'>>) =>
  act((c: UserCtx) => {
    const before = editableQuote(c, id);
    if (before.status === 'accepted' || before.status === 'rejected') c.invalid(`This quotation was ${before.status} and can no longer be edited. Duplicate it to make a new one.`);
    const next: Quotation = { ...before };
    if (input.party) next.party = { ...before.party, ...input.party };
    if (input.currency) {
      checkCurrency(c, input.currency);
      next.currency = input.currency;
    }
    if (input.quoteDate) next.quoteDate = input.quoteDate;
    if (input.validUntil) next.validUntil = input.validUntil;
    if (next.validUntil < next.quoteDate) c.invalid('It cannot stop being valid before it is dated.');
    if (input.items) next.items = cleanItems(c, input.items, true);
    if (input.discount) next.discount = cleanDiscount(c, input.discount);
    if (input.gstMode) next.gstMode = input.gstMode;
    if (input.gstRate !== undefined) {
      if (!(input.gstRate >= 0 && input.gstRate <= 100)) c.invalid('The GST rate is a percentage.');
      next.gstRate = input.gstRate;
    }
    if (input.notes !== undefined) next.notes = input.notes;
    if (input.terms !== undefined) next.terms = input.terms;
    const row = c.put('quotations', next);
    if (before.status === 'sent') c.audit('quotation', id, 'edited_after_sending', `Edited ${row.number} after it was sent`, before, row);
    return row;
  });

export const sendQuote = (id: ID) =>
  act((c: UserCtx) => {
    const before = editableQuote(c, id);
    if (before.status === 'accepted' || before.status === 'rejected') c.invalid(`This quotation was already ${before.status}.`);
    if (!before.items.length) c.invalid('Add at least one line before sending.');
    if (docTotals(before).total <= 0) c.invalid('The quotation adds up to nothing. Check the lines.');
    const row = c.set('quotations', id, { status: 'sent', sentAt: c.now });
    if (row.leadId) {
      const lead = c.find('leads', row.leadId);
      c.add('leadEvents', { leadId: row.leadId, at: c.now, actorId: c.me, kind: 'quote', text: `Quotation ${row.number} sent` });
      if (lead && !lead.firstResponseAt) c.set('leads', lead.id, { firstResponseAt: c.now });
    }
    c.audit('quotation', id, 'sent', `Sent quotation ${row.number}`);
    return row;
  });

function decideQuoteInner(c: Ctx, q: Quotation, decision: 'accepted' | 'rejected', byName: string, note = ''): Quotation {
  const said = note.replace(/\s+/g, ' ').trim().slice(0, 500);
  const row = c.set('quotations', q.id, { status: decision, decidedAt: c.now, decidedByName: byName.replace(/\s+/g, ' ').trim(), decisionNote: said });
  if (q.leadId) c.add('leadEvents', { leadId: q.leadId, at: c.now, actorId: c.actor.id, kind: 'quote', text: `Quotation ${q.number} ${decision}${byName.trim() ? ` by ${byName.trim()}` : ''}${said ? `: “${said}”` : ''}` });
  c.audit('quotation', q.id, decision, `Quotation ${q.number} ${decision}${byName.trim() ? ` by ${byName.trim()}` : ''}`);
  const lead = q.leadId ? c.find('leads', q.leadId) : undefined;
  c.notify(q.createdBy, 'lead', `Quotation ${q.number} ${decision}`, q.party.company || q.party.name, `/leads/quotations/${q.id}`);
  if (lead?.ownerId && lead.ownerId !== q.createdBy) c.notify(lead.ownerId, 'lead', `Quotation ${q.number} ${decision}`, q.party.company || q.party.name, `/leads/quotations/${q.id}`);
  return row;
}

/** Record the client's answer given on a call or a message. */
export const decideQuote = (id: ID, decision: 'accepted' | 'rejected', byName = '') =>
  act((c: UserCtx) => {
    const before = editableQuote(c, id);
    if (before.status === 'draft') c.invalid('Send the quotation before recording an answer.');
    if (before.status !== 'sent') c.invalid(`This quotation was already ${before.status}.`);
    return decideQuoteInner(c, before, decision, byName);
  });

export const duplicateQuote = (id: ID) =>
  act((c: UserCtx) => {
    const src = editableQuote(c, id);
    const b = c.tenant.settings.billing;
    const fy = fyOf(c.today, c.tenant.settings.fyStartMonth);
    const number = docNumber(b.quotePrefix, fy, nextSeq(c.all('quotations').map((q) => q.number), b.quotePrefix, fy));
    const { id: _id, tenantId: _tenant, sample: _sample, ...rest } = src;
    return c.add('quotations', { ...rest, number, quoteDate: c.today, validUntil: addDays(c.today, b.validityDays), items: src.items.map((i) => ({ ...i, id: newId('it') })), status: 'draft', token: newToken(), sentAt: null, opens: [], decidedAt: null, decidedByName: '', decisionNote: '', createdBy: c.me, createdAt: c.now });
  });

export const deleteQuote = (id: ID) =>
  act((c: UserCtx) => {
    const before = editableQuote(c, id);
    if (before.status !== 'draft') c.invalid('Only a draft can be deleted. A sent quotation is kept as a record.');
    c.del('quotations', id);
    c.audit('quotation', id, 'deleted', `Deleted draft quotation ${before.number}`);
  });

// ---- the public quotation link

export interface PublicQuote {
  state: 'open' | 'accepted' | 'rejected' | 'expired';
  workspace: { name: string; legalName: string; wordmark: [string, string]; logoUrl: string | null; brand: BrandTheme; address: string; phone: string; email: string; gstin: string | null; signatory: string };
  quote: Pick<Quotation, 'number' | 'party' | 'currency' | 'quoteDate' | 'validUntil' | 'items' | 'discount' | 'gstMode' | 'gstRate' | 'notes' | 'terms' | 'decidedByName' | 'decisionNote' | 'decidedAt'>;
}

function quoteByTokenRaw(token: string): Quotation | undefined {
  return token ? store.getState().tables.quotations.find((q) => q.token === token) : undefined;
}

export function quoteByToken(token: string): PublicQuote | null {
  const q = quoteByTokenRaw(token);
  if (!q || q.status === 'draft') return null;
  const tenant = store.getState().tables.tenants.find((t) => t.id === q.tenantId);
  if (!tenant || tenant.status !== 'active') return null;
  const state: PublicQuote['state'] = q.status === 'accepted' ? 'accepted' : q.status === 'rejected' ? 'rejected' : q.validUntil < todayIn(tenant.timezone) ? 'expired' : 'open';
  return {
    state,
    workspace: { name: tenant.name, legalName: tenant.legalName, wordmark: tenant.wordmark, logoUrl: tenant.logoUrl, brand: tenant.brand, address: tenant.address, phone: tenant.phone, email: tenant.email, gstin: tenant.gstin, signatory: tenant.settings.billing.signatory },
    quote: { number: q.number, party: q.party, currency: q.currency, quoteDate: q.quoteDate, validUntil: q.validUntil, items: q.items, discount: q.discount, gstMode: q.gstMode, gstRate: q.gstRate, notes: q.notes, terms: q.terms, decidedByName: q.decidedByName, decisionNote: q.decisionNote ?? '', decidedAt: q.decidedAt },
  };
}

export function openQuoteLink(token: string): void {
  const q = quoteByTokenRaw(token);
  if (!q || q.status !== 'sent') return;
  const at: TS = clockNow();
  asSystem(
    q.tenantId,
    (c: Ctx) => {
      c.set('quotations', q.id, { opens: [...q.opens, at] });
      // The first time only: whoever sent it wants to know it has been seen.
      if (q.opens.length === 0) c.notify(q.createdBy, 'system', `${q.party.name} opened quotation ${q.number}`, 'It is in front of them now. A good moment to follow up.', `/leads/quotations/${q.id}`);
    },
    'Client',
  );
}

export function decideQuoteByToken(token: string, decision: 'accepted' | 'rejected', name: string, note = ''): Promise<Quotation> {
  return new Promise((resolve, reject) => {
    try {
      const q = quoteByTokenRaw(token);
      if (!q) throw new Error('This link is not valid.');
      resolve(
        asSystem(
          q.tenantId,
          (c: Ctx) => {
            const fresh = c.get('quotations', q.id, 'quotation');
            if (fresh.status !== 'sent') c.invalid('This quotation has already been answered.');
            if (fresh.validUntil < c.today) c.invalid('This quotation has expired. Ask the agency for a new one.');
            if (!name.trim()) c.invalid('Please enter your name.');
            return decideQuoteInner(c, fresh, decision, name, note);
          },
          `${name.trim() || 'Client'} (client)`,
        ),
      );
    } catch (e) {
      reject(e);
    }
  });
}

// ---------------------------------------------------------------- invoices

export interface InvoiceInput {
  clientId: ID;
  items: ItemInput[];
  discount?: Discount;
  gstMode?: GstMode;
  gstRate?: number;
  currency?: Currency;
  dueDays?: number;
  party?: Partial<DocParty>;
  notes?: string;
  terms?: string;
  origin?: Invoice['origin'];
  quotationId?: ID | null;
}

function draftFor(c: Ctx, client: Client, input: Omit<InvoiceInput, 'clientId'>, extra: { retainerId?: ID | null; period?: MonthKey | null; origin?: Invoice['origin']; createdBy: ID | null }): Omit<Invoice, 'id' | 'tenantId'> {
  const b = c.tenant.settings.billing;
  const currency = input.currency ?? client.currency;
  checkCurrency(c, currency);
  const party: DocParty = { ...partyOfClient(client), ...input.party };
  const gstMode = input.gstMode ?? suggestGstMode(c.tenant, party, client.billsWithGst);
  const dueDays = input.dueDays ?? b.dueDays;
  if (!(dueDays >= 0 && dueDays <= 365)) c.invalid('Days to pay is from 0 to 365.');
  return {
    number: null,
    series: gstMode === 'none' ? 'non_gst' : 'gst',
    fy: null,
    seq: null,
    clientId: client.id,
    retainerId: extra.retainerId ?? null,
    period: extra.period ?? null,
    origin: extra.origin ?? input.origin ?? 'manual',
    quotationId: input.quotationId ?? null,
    party,
    currency,
    fxRate: 1,
    items: cleanItems(c, input.items, true),
    discount: cleanDiscount(c, input.discount),
    gstMode,
    gstRate: input.gstRate ?? b.gstRate,
    invoiceDate: null,
    dueDays,
    dueDate: null,
    status: 'draft',
    approvedBy: null,
    approvedAt: null,
    cancelledAt: null,
    cancelReason: '',
    notes: input.notes ?? b.notes,
    terms: input.terms ?? b.terms,
    createdBy: extra.createdBy,
    createdAt: c.now,
  };
}

export const createInvoice = (input: InvoiceInput) =>
  act((c: UserCtx) => {
    const client = c.get('clients', input.clientId, 'client');
    c.check(canEditInvoice(c.acc, { clientId: client.id }));
    const row = c.add('invoices', draftFor(c, client, input, { createdBy: c.me }));
    c.audit('invoice', row.id, 'drafted', `Drafted an invoice for ${client.name}`);
    return row;
  });

/** A draft invoice from a quotation the client accepted. */
export const invoiceFromQuote = (quoteId: ID) =>
  act((c: UserCtx) => {
    const q = c.get('quotations', quoteId, 'quotation');
    if (q.status !== 'accepted') c.invalid('Only an accepted quotation can be invoiced.');
    const lead = q.leadId ? c.find('leads', q.leadId) : undefined;
    const clientId = q.clientId ?? lead?.clientId;
    if (!clientId) c.invalid('Turn the lead into a client first, then invoice it.');
    const client = c.get('clients', clientId, 'client');
    c.check(canEditInvoice(c.acc, { clientId: client.id }));
    const already = c.all('invoices').find((i) => i.quotationId === quoteId && i.status !== 'cancelled');
    if (already) c.conflict('This quotation has already been invoiced.', { id: already.id });
    const row = c.add('invoices', draftFor(c, client, { items: q.items.map((i) => ({ ...i, id: undefined })), discount: q.discount, gstMode: q.gstMode, gstRate: q.gstRate, currency: q.currency, quotationId: q.id, notes: q.notes }, { origin: 'quotation', createdBy: c.me }));
    c.audit('invoice', row.id, 'drafted', `Drafted an invoice for ${client.name} from quotation ${q.number}`);
    return row;
  });

export const updateInvoice = (id: ID, input: Partial<Omit<InvoiceInput, 'clientId' | 'origin' | 'quotationId'>>) =>
  act((c: UserCtx) => {
    const before = c.get('invoices', id, 'invoice');
    c.check(canEditInvoice(c.acc, before));
    if (before.status !== 'draft') c.invalid('An approved invoice is frozen. Cancel it and raise a new one to change it.');
    const next: Invoice = { ...before };
    if (input.party) next.party = { ...before.party, ...input.party };
    if (input.currency) {
      checkCurrency(c, input.currency);
      next.currency = input.currency;
    }
    if (input.items) next.items = cleanItems(c, input.items, true);
    if (input.discount) next.discount = cleanDiscount(c, input.discount);
    if (input.gstMode) {
      next.gstMode = input.gstMode;
      next.series = input.gstMode === 'none' ? 'non_gst' : 'gst';
    }
    if (input.gstRate !== undefined) {
      if (!(input.gstRate >= 0 && input.gstRate <= 100)) c.invalid('The GST rate is a percentage.');
      next.gstRate = input.gstRate;
    }
    if (input.dueDays !== undefined) {
      if (!(input.dueDays >= 0 && input.dueDays <= 365)) c.invalid('Days to pay is from 0 to 365.');
      next.dueDays = Math.round(input.dueDays);
    }
    if (input.notes !== undefined) next.notes = input.notes;
    if (input.terms !== undefined) next.terms = input.terms;
    return c.put('invoices', next);
  });

export const approveInvoice = (id: ID, opts: { invoiceDate?: ISODate } = {}) =>
  act((c: UserCtx) => {
    c.need('invoices.approve');
    const before = c.get('invoices', id, 'invoice');
    if (before.status !== 'draft') c.invalid(`This invoice is already ${before.status}.`);
    if (!before.items.length) c.invalid('Add at least one line before approving.');
    if (docTotals(before).total <= 0) c.invalid('The invoice adds up to nothing. Check the lines.');
    const date = opts.invoiceDate ?? c.today;
    if (!isISODate(date) || date > c.today) c.invalid('An invoice is dated today or earlier.');
    const b = c.tenant.settings.billing;
    const series: Invoice['series'] = before.gstMode === 'none' ? 'non_gst' : 'gst';
    if (series === 'gst' && !c.tenant.gstin) c.invalid('Add the workspace’s GSTIN in Settings before approving a GST invoice.');
    const fy = fyOf(date, c.tenant.settings.fyStartMonth);
    const same = c.all('invoices').filter((i) => i.series === series && i.fy === fy && i.seq != null);
    // Numbers run in date order: an invoice cannot be dated before the last one in its series.
    const latest = same.reduce<ISODate | null>((d, i) => (i.invoiceDate && (!d || i.invoiceDate > d) ? i.invoiceDate : d), null);
    if (latest && date < latest) c.invalid(`The last invoice in this series is dated ${fmtDate(latest)}. This one cannot be dated before it.`);
    const seq = same.reduce((n, i) => Math.max(n, i.seq ?? 0), 0) + 1;
    const base = c.tenant.baseCurrency;
    const fxRate = before.currency === base ? 1 : c.tenant.fxRates[before.currency];
    if (!fxRate || !(fxRate > 0)) c.invalid(`Set what one ${before.currency} is worth in ${base} in Settings, then approve.`);
    const row = c.put('invoices', { ...before, series, fy, seq, number: docNumber(series === 'gst' ? b.gstInvoicePrefix : b.nonGstInvoicePrefix, fy, seq), invoiceDate: date, dueDate: addDays(date, before.dueDays), fxRate, status: 'approved', approvedBy: c.me, approvedAt: c.now });
    c.audit('invoice', id, 'approved', `Approved invoice ${row.number} for ${row.party.company || row.party.name}: ${docTotals(row).total} ${row.currency}`);
    c.notify(c.find('clients', row.clientId)?.accountManagerId, 'invoice', `Invoice ${row.number} approved`, row.party.company || row.party.name, `/clients/invoices/${row.id}`);
    return row;
  });

export const cancelInvoice = (id: ID, reason: string) =>
  act((c: UserCtx) => {
    c.need('invoices.approve');
    const before = c.get('invoices', id, 'invoice');
    if (before.status !== 'approved') c.invalid('Only an approved invoice can be cancelled. Delete or skip a draft instead.');
    if (!reason.trim()) c.invalid('Say why the invoice is being cancelled.');
    if (c.all('allocations').some((a) => a.invoiceId === id)) c.invalid('Money has been received against this invoice. Remove those allocations first.');
    // The number is kept: a cancelled invoice still occupies its place in the series.
    const row = c.set('invoices', id, { status: 'cancelled', cancelledAt: c.now, cancelReason: reason.trim() });
    c.audit('invoice', id, 'cancelled', `Cancelled invoice ${row.number}: ${reason.trim()}`);
    return row;
  });

/** Skip a retainer month that is not to be billed, or bring it back. The row stays so the month is not drafted again. */
export const skipInvoice = (id: ID, skipped: boolean, reason = '') =>
  act((c: UserCtx) => {
    c.need('invoices.approve');
    const before = c.get('invoices', id, 'invoice');
    if (before.origin !== 'retainer') c.invalid('Only a retainer month can be skipped. Delete a draft you do not need.');
    if (skipped ? before.status !== 'draft' : before.status !== 'skipped') c.invalid(`This invoice is ${before.status}.`);
    const row = c.set('invoices', id, { status: skipped ? 'skipped' : 'draft', cancelReason: skipped ? reason.trim() : '' });
    c.audit('invoice', id, skipped ? 'skipped' : 'unskipped', `${skipped ? 'Skipped' : 'Brought back'} the ${before.period} retainer invoice for ${before.party.company || before.party.name}`);
    return row;
  });

export const deleteInvoice = (id: ID) =>
  act((c: UserCtx) => {
    const before = c.get('invoices', id, 'invoice');
    c.check(canEditInvoice(c.acc, before));
    if (before.status !== 'draft') c.invalid('Only a draft can be deleted.');
    if (before.origin === 'retainer') c.invalid('A retainer month is skipped, not deleted, so it is not drafted again.');
    c.del('invoices', id);
    c.audit('invoice', id, 'deleted', `Deleted a draft invoice for ${before.party.company || before.party.name}`);
  });

/**
 * One draft per retainer per month it should be billed for. Run by the system at start-up
 * and by anyone who drafts invoices. Never makes a second row for the same month.
 */
export function ensureRetainerInvoices(c: Ctx): number {
  const have = new Set(c.all('invoices').filter((i) => i.retainerId && i.period).map((i) => `${i.retainerId}:${i.period}`));
  const b = c.tenant.settings.billing;
  let made = 0;
  for (const r of c.all('retainers') as Retainer[]) {
    const client = c.find('clients', r.clientId);
    if (!client || client.archivedAt) continue;
    for (const period of periodsDue(r, c.today)) {
      if (have.has(`${r.id}:${period}`)) continue;
      const item: ItemInput = { serviceId: null, description: `${r.name} — ${fmtMonth(period)}`, quantity: 1, rate: r.amount, kind: 'service', sac: b.sac || null };
      c.add('invoices', draftFor(c, client, { items: [item], currency: r.currency }, { retainerId: r.id, period, origin: 'retainer', createdBy: c.actor.id }));
      have.add(`${r.id}:${period}`);
      made++;
    }
  }
  return made;
}

export const draftRetainerInvoices = () =>
  act((c: UserCtx) => {
    c.check(c.scope('invoices.edit') === 'all', 'Only someone who drafts invoices for every client can run this.');
    const made = ensureRetainerInvoices(c);
    if (made) c.audit('invoice', null, 'retainer_drafts', `Drafted ${made} retainer invoice${made === 1 ? '' : 's'}`);
    return made;
  });

// ---------------------------------------------------------------- receipts

export interface ReceiptInput {
  clientId: ID;
  receivedOn: ISODate;
  amount: number;
  currency?: Currency;
  method: Receipt['method'];
  reference?: string;
  note?: string;
  /** Which invoices it settles. Whatever is left stays on the client's account. */
  allocations?: Array<{ invoiceId: ID; amount: number; tds: number }>;
}

function allocate(c: Ctx, receipt: Receipt, a: { invoiceId: ID; amount: number; tds: number }): void {
  const invoice = c.get('invoices', a.invoiceId, 'invoice');
  const amount = Math.round((a.amount || 0) * 100) / 100;
  const tds = Math.round((a.tds || 0) * 100) / 100;
  const problem = allocationProblem({ amount, tds }, receipt, invoice, c.all('allocations'));
  if (problem) c.invalid(`${invoice.number ?? 'Invoice'}: ${problem}`);
  c.add('allocations', { receiptId: receipt.id, invoiceId: invoice.id, amount, tds, appliedOn: receipt.receivedOn });
}

export const recordReceipt = (input: ReceiptInput) =>
  act((c: UserCtx) => {
    c.need('receipts.record');
    const client = c.get('clients', input.clientId, 'client');
    if (!isISODate(input.receivedOn) || input.receivedOn > c.today) c.invalid('Choose the day the money arrived, up to today.');
    if (!(input.amount > 0)) c.invalid('Enter the amount received.');
    const currency = input.currency ?? client.currency;
    checkCurrency(c, currency);
    const base = c.tenant.baseCurrency;
    const fxRate = currency === base ? 1 : c.tenant.fxRates[currency];
    if (!fxRate || !(fxRate > 0)) c.invalid(`Set what one ${currency} is worth in ${base} in Settings first.`);
    const row = c.add('receipts', { clientId: client.id, receivedOn: input.receivedOn, amount: Math.round(input.amount * 100) / 100, currency, fxRate, method: input.method, reference: (input.reference ?? '').trim(), note: (input.note ?? '').trim(), recordedBy: c.me, at: c.now });
    for (const a of input.allocations ?? []) if (a.amount > 0 || a.tds > 0) allocate(c, row, a);
    c.audit('receipt', row.id, 'recorded', `Recorded ${row.amount} ${row.currency} from ${client.name}`);
    c.notify(client.accountManagerId, 'invoice', `Payment received from ${client.name}`, `${row.amount} ${row.currency}`, `/clients/${client.id}?tab=billing`);
    return row;
  });

export const allocateReceipt = (receiptId: ID, a: { invoiceId: ID; amount: number; tds: number }) =>
  act((c: UserCtx) => {
    c.need('receipts.record');
    allocate(c, c.get('receipts', receiptId, 'receipt'), a);
    c.audit('receipt', receiptId, 'allocated', `Allocated ${a.amount} to ${c.find('invoices', a.invoiceId)?.number ?? 'an invoice'}`);
  });

export const removeAllocation = (allocationId: ID) =>
  act((c: UserCtx) => {
    c.need('receipts.record');
    const a = c.get('allocations', allocationId, 'allocation');
    c.del('allocations', allocationId);
    c.audit('receipt', a.receiptId, 'unallocated', `Removed ${a.amount} from ${c.find('invoices', a.invoiceId)?.number ?? 'an invoice'}`);
  });

export const deleteReceipt = (id: ID, reason: string) =>
  act((c: UserCtx) => {
    c.need('receipts.record');
    const before = c.get('receipts', id, 'receipt');
    if (!reason.trim()) c.invalid('Say why the receipt is being removed.');
    const freed = c.delWhere('allocations', (a) => a.receiptId === id);
    c.del('receipts', id);
    c.audit('receipt', id, 'deleted', `Removed a receipt of ${before.amount} ${before.currency} (${freed} allocation${freed === 1 ? '' : 's'}): ${reason.trim()}`, before);
  });

