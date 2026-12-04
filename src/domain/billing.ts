/**
 * Quotations, invoices, receipts: the arithmetic and the states.
 *
 * Never store a derived number. A document's totals come from its lines; what an invoice
 * has been paid comes from the allocations against it; what a client owes comes from both.
 *
 * - A draft invoice has no number and no date, and counts nowhere. Approval dates it,
 *   numbers it in its series for the financial year, and freezes it.
 * - A receipt is cash arriving. An allocation says which invoice it settles; whatever is
 *   not allocated is the client's money on account.
 * - Money collected in a period is read by the receipt's date; money billed by the
 *   invoice's date. A screen never says a bare "revenue": it says billed or collected.
 */
import { addDays, addMonths, dayInMonth, diffDays, monthKey, parts, yearStartFor, type ISODate, type MonthKey } from '@/lib/dates';
import { round2, type Currency } from '@/lib/money';
import type { Allocation, DocItem, GstMode, Invoice, Receipt, Retainer, Tenant } from './types';
import { runsOn } from './plans';

export interface DocTotals {
  /** Service lines before discount. */
  services: number;
  discount: number;
  /** services − discount: the value tax is charged on. */
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
  /** Lines that pass the client's own money through. No discount, no tax. */
  reimbursements: number;
  /** What rounding to the nearest whole unit added or took away. */
  roundOff: number;
  total: number;
}

export function lineAmount(item: Pick<DocItem, 'quantity' | 'rate'>): number {
  return round2(item.quantity * item.rate);
}

export function docTotals(doc: { items: DocItem[]; discount: { kind: 'none' | 'percent' | 'amount'; value: number }; gstMode: GstMode; gstRate: number; currency?: Currency }): DocTotals {
  let services = 0;
  let reimbursements = 0;
  for (const it of doc.items) {
    if (it.kind === 'reimbursement') reimbursements += lineAmount(it);
    else services += lineAmount(it);
  }
  services = round2(services);
  reimbursements = round2(reimbursements);
  let discount = 0;
  if (doc.discount.kind === 'percent') discount = round2((services * Math.max(0, Math.min(100, doc.discount.value))) / 100);
  else if (doc.discount.kind === 'amount') discount = round2(Math.max(0, Math.min(services, doc.discount.value)));
  const taxable = round2(services - discount);
  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  if (doc.gstMode === 'cgst_sgst') {
    cgst = round2((taxable * doc.gstRate) / 200);
    sgst = cgst;
  } else if (doc.gstMode === 'igst') {
    igst = round2((taxable * doc.gstRate) / 100);
  }
  const tax = round2(cgst + sgst + igst);
  const exact = round2(taxable + tax + reimbursements);
  // A rupee invoice is rounded off to the whole rupee, as Indian invoices are. Pounds and dirhams keep their pence and fils.
  const total = (doc.currency ?? 'INR') === 'INR' ? Math.round(exact) : exact;
  return { services, discount, taxable, cgst, sgst, igst, tax, reimbursements, roundOff: round2(total - exact), total };
}

/**
 * The tax a document starts with: none for a client who is not billed with GST or is
 * outside India; CGST + SGST for one in the tenant's own state; IGST for another state.
 */
export function suggestGstMode(tenant: Pick<Tenant, 'stateCode' | 'country'>, party: { country: string; stateCode: string | null }, billsWithGst: boolean): GstMode {
  if (!billsWithGst) return 'none';
  // Countries are typed by hand: "india" and "India " are the same place.
  if (party.country.trim().toLowerCase() !== tenant.country.trim().toLowerCase()) return 'none';
  if (party.stateCode && tenant.stateCode && party.stateCode === tenant.stateCode) return 'cgst_sgst';
  return 'igst';
}

/** "26-27" for a year that starts in April; "2026" for one that starts in January. */
export function fyOf(date: ISODate, fyStartMonth: number): string {
  const y = parts(yearStartFor(date, fyStartMonth)).y;
  return fyStartMonth === 1 ? String(y) : `${String(y % 100).padStart(2, '0')}-${String((y + 1) % 100).padStart(2, '0')}`;
}

export function docNumber(prefix: string, fy: string, seq: number): string {
  return `${prefix}/${fy}/${String(seq).padStart(3, '0')}`;
}

// ---------- invoices

/** What has been credited to an invoice: cash applied plus tax the client deducted. */
export function creditedTo(invoiceId: string, allocations: Iterable<Allocation>): number {
  let n = 0;
  for (const a of allocations) if (a.invoiceId === invoiceId) n += a.amount + a.tds;
  return round2(n);
}

export function invoiceTotal(inv: Invoice): number {
  return docTotals(inv).total;
}

/** What is still due on an approved invoice. A draft, a cancelled or a skipped one is owed nothing. */
export function dueOn(inv: Invoice, allocations: Iterable<Allocation>): number {
  if (inv.status !== 'approved') return 0;
  return round2(Math.max(0, invoiceTotal(inv) - creditedTo(inv.id, allocations)));
}

export type InvoiceState = 'draft' | 'skipped' | 'cancelled' | 'unpaid' | 'part_paid' | 'overdue' | 'paid';

export function invoiceState(inv: Invoice, allocations: Iterable<Allocation>, today: ISODate): InvoiceState {
  if (inv.status === 'draft') return 'draft';
  if (inv.status === 'skipped') return 'skipped';
  if (inv.status === 'cancelled') return 'cancelled';
  const total = invoiceTotal(inv);
  const credited = creditedTo(inv.id, allocations);
  if (credited >= total) return 'paid';
  if (inv.dueDate && inv.dueDate < today) return 'overdue';
  return credited > 0 ? 'part_paid' : 'unpaid';
}

export type AgeBucket = 'not_due' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90_plus';
export const AGE_BUCKETS: Array<{ key: AgeBucket; label: string }> = [
  { key: 'not_due', label: 'Not yet due' },
  { key: 'd1_30', label: '1–30 days' },
  { key: 'd31_60', label: '31–60 days' },
  { key: 'd61_90', label: '61–90 days' },
  { key: 'd90_plus', label: 'Over 90 days' },
];

/** Ageing runs from the due date, never from the last time someone touched the invoice. */
export function ageBucket(inv: Invoice, today: ISODate): AgeBucket {
  const overdue = inv.dueDate ? diffDays(today, inv.dueDate) : 0;
  if (overdue <= 0) return 'not_due';
  if (overdue <= 30) return 'd1_30';
  if (overdue <= 60) return 'd31_60';
  if (overdue <= 90) return 'd61_90';
  return 'd90_plus';
}

export function daysOverdue(inv: Invoice, today: ISODate): number {
  return inv.dueDate ? Math.max(0, diffDays(today, inv.dueDate)) : 0;
}

// ---------- receipts

/** Cash of a receipt not yet applied to an invoice: the client's money on account. */
export function unallocated(receipt: Receipt, allocations: Iterable<Allocation>): number {
  let used = 0;
  for (const a of allocations) if (a.receiptId === receipt.id) used += a.amount;
  return round2(Math.max(0, receipt.amount - used));
}

/** Why an allocation may not be saved, or null. */
export function allocationProblem(a: { amount: number; tds: number }, receipt: Receipt, invoice: Invoice, allocations: Allocation[]): string | null {
  if (a.amount < 0 || a.tds < 0) return 'Amounts cannot be negative.';
  if (a.amount === 0 && a.tds === 0) return 'Enter the amount this receipt settles.';
  if (invoice.status !== 'approved') return 'Only an approved invoice can be settled.';
  if (invoice.clientId !== receipt.clientId) return 'The invoice belongs to another client.';
  if (invoice.currency !== receipt.currency) return `The invoice is in ${invoice.currency} and the receipt in ${receipt.currency}.`;
  if (a.amount > unallocated(receipt, allocations) + 0.001) return 'That is more than is left of this receipt.';
  if (a.amount + a.tds > dueOn(invoice, allocations) + 0.001) return 'That is more than the invoice still owes.';
  return null;
}

// ---------- retainer billing

/**
 * The months a retainer should have an invoice for by today. A retainer bills each month
 * it runs in, in advance, on its billing day: the row for a month is wanted from that day.
 * The first month is wanted from the day the retainer starts. A retainer whose fee has not
 * been entered yet has nothing to bill: its months are wanted once the fee is set.
 */
export function periodsDue(r: Retainer, today: ISODate): MonthKey[] {
  if (!(r.amount > 0)) return [];
  if (r.cycle !== 'monthly') return today >= r.startOn ? [monthKey(r.startOn)] : [];
  const out: MonthKey[] = [];
  const stop = r.status === 'ended' && r.endedOn ? r.endedOn : r.endOn;
  for (let m = monthKey(r.startOn); m <= monthKey(today); m = addMonths(m, 1)) {
    const first = m === monthKey(r.startOn) ? r.startOn : dayInMonth(m, 1);
    if (first > stop) break;
    const billOn = m === monthKey(r.startOn) ? r.startOn : dayInMonth(m, r.billingDay);
    if (today < billOn) continue;
    // A month the retainer does not run in at all (wholly paused) is not billed.
    let runs = false;
    for (let d = first; monthKey(d) === m && d <= stop; d = addDays(d, 1)) {
      if (runsOn(r, d)) {
        runs = true;
        break;
      }
    }
    if (runs) out.push(m);
  }
  return out;
}

// ---------- period figures

export interface PeriodMoney {
  /** Approved invoices dated in the period, in the base currency at each invoice's own rate. */
  billed: number;
  /** Receipts dated in the period, in the base currency at each receipt's own rate. */
  collected: number;
}

export function periodMoney(invoices: Invoice[], receipts: Receipt[], from: ISODate, to: ISODate): PeriodMoney {
  let billed = 0;
  let collected = 0;
  for (const inv of invoices) {
    if (inv.status !== 'approved' || !inv.invoiceDate) continue;
    if (inv.invoiceDate >= from && inv.invoiceDate <= to) billed += invoiceTotal(inv) * inv.fxRate;
  }
  for (const r of receipts) if (r.receivedOn >= from && r.receivedOn <= to) collected += r.amount * r.fxRate;
  return { billed: round2(billed), collected: round2(collected) };
}

/** Everything owed as of today, in the base currency. A live figure: it has no period. */
export function outstanding(invoices: Invoice[], allocations: Allocation[], today: ISODate): { owed: number; overdue: number; count: number; overdueCount: number } {
  const byInvoice = new Map<string, number>();
  for (const a of allocations) byInvoice.set(a.invoiceId, (byInvoice.get(a.invoiceId) ?? 0) + a.amount + a.tds);
  let owed = 0;
  let overdue = 0;
  let count = 0;
  let overdueCount = 0;
  for (const inv of invoices) {
    if (inv.status !== 'approved') continue;
    const due = Math.max(0, invoiceTotal(inv) - (byInvoice.get(inv.id) ?? 0));
    if (due <= 0) continue;
    owed += due * inv.fxRate;
    count++;
    if (inv.dueDate && inv.dueDate < today) {
      overdue += due * inv.fxRate;
      overdueCount++;
    }
  }
  return { owed: round2(owed), overdue: round2(overdue), count, overdueCount };
}
