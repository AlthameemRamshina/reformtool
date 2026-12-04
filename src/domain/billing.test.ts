import { describe, expect, it } from 'vitest';
import {
  AGE_BUCKETS,
  ageBucket,
  allocationProblem,
  creditedTo,
  daysOverdue,
  docNumber,
  docTotals,
  dueOn,
  fyOf,
  invoiceState,
  invoiceTotal,
  lineAmount,
  outstanding,
  periodMoney,
  periodsDue,
  suggestGstMode,
  unallocated,
} from './billing';
import { mkAllocation, mkInvoice, mkReceipt, mkRetainer } from './testkit';
import type { DocItem, GstMode } from './types';

const item = (quantity: number, rate: number, kind: DocItem['kind'] = 'service'): DocItem => ({ id: `i_${quantity}_${rate}_${kind}`, serviceId: null, description: '', quantity, rate, kind, sac: null });
const doc = (items: DocItem[], gstMode: GstMode = 'none', discount: { kind: 'none' | 'percent' | 'amount'; value: number } = { kind: 'none', value: 0 }, gstRate = 18) => ({ items, discount, gstMode, gstRate });

describe('a document’s totals', () => {
  it('multiplies quantity by rate, to the paisa', () => {
    expect(lineAmount({ quantity: 2, rate: 15000 })).toBe(30000);
    expect(lineAmount({ quantity: 3, rate: 33.335 })).toBe(100.01);
    expect(lineAmount({ quantity: 1.5, rate: 999.99 })).toBe(1499.99);
    expect(lineAmount({ quantity: 0, rate: 500 })).toBe(0);
  });

  it('adds services with no tax when the document has none', () => {
    const t = docTotals(doc([item(2, 15000), item(1, 5000)]));
    expect(t).toEqual({ services: 35000, discount: 0, taxable: 35000, cgst: 0, sgst: 0, igst: 0, tax: 0, reimbursements: 0, roundOff: 0, total: 35000 });
  });

  it('splits GST into two equal halves inside the state', () => {
    const t = docTotals(doc([item(1, 50000)], 'cgst_sgst'));
    expect(t).toMatchObject({ taxable: 50000, cgst: 4500, sgst: 4500, igst: 0, tax: 9000, total: 59000, roundOff: 0 });
  });

  it('charges one IGST across states, the same amount in all', () => {
    const t = docTotals(doc([item(1, 50000)], 'igst'));
    expect(t).toMatchObject({ cgst: 0, sgst: 0, igst: 9000, tax: 9000, total: 59000 });
  });

  it('takes a percentage discount off the services before tax', () => {
    const t = docTotals(doc([item(2, 15000), item(1, 4999.99)], 'cgst_sgst', { kind: 'percent', value: 10 }));
    expect(t.services).toBe(34999.99);
    expect(t.discount).toBe(3500);
    expect(t.taxable).toBe(31499.99);
    expect(t.cgst).toBe(2835);
    expect(t.sgst).toBe(2835);
    expect(t.tax).toBe(5670);
    expect(t.total).toBe(37170);
    expect(t.roundOff).toBe(0.01);
  });

  it('takes a fixed discount, never more than the services are worth', () => {
    expect(docTotals(doc([item(1, 10000)], 'igst', { kind: 'amount', value: 2500 }))).toMatchObject({ discount: 2500, taxable: 7500, igst: 1350, total: 8850 });
    expect(docTotals(doc([item(1, 10000)], 'igst', { kind: 'amount', value: 99999 }))).toMatchObject({ discount: 10000, taxable: 0, igst: 0, total: 0 });
    expect(docTotals(doc([item(1, 10000)], 'igst', { kind: 'amount', value: -500 }))).toMatchObject({ discount: 0, taxable: 10000 });
  });

  it('keeps a percentage between 0 and 100', () => {
    expect(docTotals(doc([item(1, 10000)], 'none', { kind: 'percent', value: 150 }))).toMatchObject({ discount: 10000, taxable: 0, total: 0 });
    expect(docTotals(doc([item(1, 10000)], 'none', { kind: 'percent', value: -5 }))).toMatchObject({ discount: 0, total: 10000 });
    expect(docTotals(doc([item(1, 10000)], 'none', { kind: 'none', value: 50 }))).toMatchObject({ discount: 0, total: 10000 });
  });

  it('passes reimbursements through: no discount, no tax', () => {
    const t = docTotals(doc([item(1, 10000), item(1, 1200, 'reimbursement')], 'cgst_sgst', { kind: 'percent', value: 10 }));
    expect(t).toMatchObject({ services: 10000, reimbursements: 1200, discount: 1000, taxable: 9000, cgst: 810, sgst: 810, tax: 1620, total: 11820 });
    // A document of reimbursements only carries no tax at all, and a discount has nothing to bite on.
    expect(docTotals(doc([item(2, 750, 'reimbursement')], 'igst', { kind: 'amount', value: 500 }))).toMatchObject({ services: 0, discount: 0, taxable: 0, tax: 0, reimbursements: 1500, total: 1500 });
  });

  it('rounds each tax to the paisa, half up', () => {
    // 9% of 1,119.50 is 100.755.
    const t = docTotals(doc([item(1, 1119.5)], 'cgst_sgst'));
    expect(t.cgst).toBe(100.76);
    expect(t.sgst).toBe(100.76);
    expect(t.tax).toBe(201.52);
    // 9% of 104.50 is 9.405: a half paisa that binary arithmetic stores a hair low.
    expect(docTotals(doc([item(1, 104.5)], 'cgst_sgst'))).toMatchObject({ cgst: 9.41, sgst: 9.41, tax: 18.82 });
    // 18% of 999.99 is 179.9982.
    expect(docTotals(doc([item(1, 999.99)], 'igst')).igst).toBe(180);
    // Against whole-paisa arithmetic, for a run of ordinary amounts.
    for (let paise = 5000; paise <= 2_000_000; paise += 1150) {
      const half = Math.floor((paise * 9 + 50) / 100); // 9%, half up, in paise
      expect(Math.round(docTotals(doc([item(1, paise / 100)], 'cgst_sgst')).cgst * 100), `₹${paise / 100}`).toBe(half);
    }
    // CGST and SGST are always the same figure, so their sum is always even in paise.
    for (const rate of [1, 33.33, 999.99, 1234.5, 49999.95, 12345.67]) {
      const x = docTotals(doc([item(1, rate)], 'cgst_sgst'));
      expect(x.cgst).toBe(x.sgst);
      expect(x.tax).toBe(Math.round((x.cgst + x.sgst) * 100) / 100);
    }
  });

  it('rounds the total to a whole unit and says which way', () => {
    expect(docTotals(doc([item(1, 100.4)]))).toMatchObject({ total: 100, roundOff: -0.4 });
    expect(docTotals(doc([item(1, 100.5)]))).toMatchObject({ total: 101, roundOff: 0.5 });
    expect(docTotals(doc([item(1, 100.49)]))).toMatchObject({ total: 100, roundOff: -0.49 });
    expect(docTotals(doc([item(1, 100)]))).toMatchObject({ total: 100, roundOff: 0 });
  });

  it('always adds up: taxable + tax + reimbursements + round-off = total', () => {
    const cases = [doc([item(3, 3333.33), item(1, 1200.5, 'reimbursement')], 'cgst_sgst', { kind: 'percent', value: 7.5 }), doc([item(1, 49999.95)], 'igst', { kind: 'amount', value: 123.45 }), doc([item(7, 0.07)], 'cgst_sgst'), doc([], 'igst'), doc([item(12, 4166.67)], 'cgst_sgst', { kind: 'percent', value: 12.5 }, 12)];
    for (const c of cases) {
      const t = docTotals(c);
      expect(Math.round((t.taxable + t.tax + t.reimbursements + t.roundOff) * 100) / 100).toBe(t.total);
      expect(Math.round((t.services - t.discount) * 100) / 100).toBe(t.taxable);
      expect(Number.isInteger(t.total)).toBe(true);
      expect(Math.abs(t.roundOff)).toBeLessThanOrEqual(0.5);
    }
  });

  it('uses the document’s own rate', () => {
    expect(docTotals(doc([item(1, 10000)], 'igst', { kind: 'none', value: 0 }, 5))).toMatchObject({ igst: 500, total: 10500 });
    expect(docTotals(doc([item(1, 10000)], 'cgst_sgst', { kind: 'none', value: 0 }, 5))).toMatchObject({ cgst: 250, sgst: 250, total: 10500 });
  });
});

describe('which GST a document starts with', () => {
  const tenant = { stateCode: '32', country: 'India' };
  it('is CGST + SGST inside the tenant’s state', () => {
    expect(suggestGstMode(tenant, { country: 'India', stateCode: '32' }, true)).toBe('cgst_sgst');
  });
  it('is IGST for another state, or when the state is not known', () => {
    expect(suggestGstMode(tenant, { country: 'India', stateCode: '29' }, true)).toBe('igst');
    expect(suggestGstMode(tenant, { country: 'India', stateCode: null }, true)).toBe('igst');
    expect(suggestGstMode({ stateCode: null, country: 'India' }, { country: 'India', stateCode: '32' }, true)).toBe('igst');
  });
  it('is none for a client abroad', () => {
    expect(suggestGstMode(tenant, { country: 'United Arab Emirates', stateCode: null }, true)).toBe('none');
    expect(suggestGstMode(tenant, { country: 'United Kingdom', stateCode: '32' }, true)).toBe('none');
  });
  it('is none for a client not billed with GST, wherever they are', () => {
    expect(suggestGstMode(tenant, { country: 'India', stateCode: '32' }, false)).toBe('none');
  });
});

describe('numbering', () => {
  it('labels the financial year a date falls in', () => {
    expect(fyOf('2026-03-31', 4)).toBe('25-26');
    expect(fyOf('2026-04-01', 4)).toBe('26-27');
    expect(fyOf('2026-12-02', 4)).toBe('26-27');
    expect(fyOf('2027-03-31', 4)).toBe('26-27');
    expect(fyOf('2026-12-02', 1)).toBe('2026');
    expect(fyOf('2027-01-01', 1)).toBe('2027');
    expect(fyOf('2099-12-01', 4)).toBe('99-00');
    expect(fyOf('2009-05-01', 4)).toBe('09-10');
  });
  it('writes a number with its prefix, year and a padded sequence', () => {
    expect(docNumber('RM', '26-27', 1)).toBe('RM/26-27/001');
    expect(docNumber('RM', '26-27', 42)).toBe('RM/26-27/042');
    expect(docNumber('RM', '26-27', 999)).toBe('RM/26-27/999');
    expect(docNumber('RM', '26-27', 1234)).toBe('RM/26-27/1234');
  });
});

describe('an invoice', () => {
  const today = '2026-12-02';
  const inv = mkInvoice({ id: 'inv', dueDate: '2026-12-10' }); // total 10,000

  it('has a total from its lines', () => {
    expect(invoiceTotal(inv)).toBe(10000);
    expect(invoiceTotal(mkInvoice({ gstMode: 'cgst_sgst' }))).toBe(11800);
  });

  it('is credited with cash applied plus tax deducted at source', () => {
    const allocs = [mkAllocation('r1', 'inv', 4000, 500), mkAllocation('r2', 'inv', 1000), mkAllocation('r1', 'other', 9999, 99)];
    expect(creditedTo('inv', allocs)).toBe(5500);
    expect(dueOn(inv, allocs)).toBe(4500);
    expect(creditedTo('nothing', allocs)).toBe(0);
  });

  it('owes nothing while a draft, or once cancelled or skipped', () => {
    for (const status of ['draft', 'cancelled', 'skipped'] as const) expect(dueOn(mkInvoice({ status }), []), status).toBe(0);
    expect(dueOn(inv, [])).toBe(10000);
    expect(dueOn(inv, [mkAllocation('r1', 'inv', 12000)])).toBe(0); // over-credited is not negative
  });

  it('reads its state from its status, what has been credited, and its due date', () => {
    expect(invoiceState(mkInvoice({ status: 'draft', number: null }), [], today)).toBe('draft');
    expect(invoiceState(mkInvoice({ status: 'skipped' }), [], today)).toBe('skipped');
    expect(invoiceState(mkInvoice({ status: 'cancelled' }), [], today)).toBe('cancelled');
    expect(invoiceState(inv, [], today)).toBe('unpaid');
    expect(invoiceState(inv, [mkAllocation('r1', 'inv', 4000)], today)).toBe('part_paid');
    expect(invoiceState(inv, [mkAllocation('r1', 'inv', 10000)], today)).toBe('paid');
  });

  it('is paid when cash and TDS together cover it', () => {
    expect(invoiceState(inv, [mkAllocation('r1', 'inv', 9000, 1000)], today)).toBe('paid');
    expect(invoiceState(inv, [mkAllocation('r1', 'inv', 9000, 999.99)], today)).toBe('part_paid');
    expect(invoiceState(inv, [mkAllocation('r1', 'inv', 5000), mkAllocation('r2', 'inv', 4000, 1000)], today)).toBe('paid');
  });

  it('is overdue the day after its due date, part-paid or not, and never once paid', () => {
    const late = mkInvoice({ id: 'late', dueDate: '2026-11-30' });
    expect(invoiceState(late, [], today)).toBe('overdue');
    expect(invoiceState(late, [mkAllocation('r1', 'late', 4000)], today)).toBe('overdue');
    expect(invoiceState(late, [mkAllocation('r1', 'late', 10000)], today)).toBe('paid');
    expect(invoiceState(mkInvoice({ dueDate: today }), [], today)).toBe('unpaid'); // due today is not overdue
    expect(invoiceState(mkInvoice({ dueDate: '2026-12-01' }), [], today)).toBe('overdue');
    // A cancelled invoice past its date is cancelled, not overdue.
    expect(invoiceState(mkInvoice({ status: 'cancelled', dueDate: '2026-11-01' }), [], today)).toBe('cancelled');
  });

  it('ages from the due date, in the buckets the report shows', () => {
    const due = (n: number) => mkInvoice({ dueDate: ['2026-12-02', '2026-12-01', '2026-11-02', '2026-11-01', '2026-10-03', '2026-10-02', '2026-09-03', '2026-09-02'][n] });
    // 0, 1, 30, 31, 60, 61, 90 and 91 days past due on 2 December.
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((n) => daysOverdue(due(n), today))).toEqual([0, 1, 30, 31, 60, 61, 90, 91]);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((n) => ageBucket(due(n), today))).toEqual(['not_due', 'd1_30', 'd1_30', 'd31_60', 'd31_60', 'd61_90', 'd61_90', 'd90_plus']);
    expect(ageBucket(mkInvoice({ dueDate: '2026-12-20' }), today)).toBe('not_due');
    expect(daysOverdue(mkInvoice({ dueDate: '2026-12-20' }), today)).toBe(0);
    expect(ageBucket(mkInvoice({ dueDate: null }), today)).toBe('not_due');
    expect(AGE_BUCKETS.map((b) => b.key)).toEqual(['not_due', 'd1_30', 'd31_60', 'd61_90', 'd90_plus']);
  });
});

describe('a receipt', () => {
  const receipt = mkReceipt({ id: 'rc', amount: 10000 });
  const invoice = mkInvoice({ id: 'inv' }); // 10,000

  it('keeps what is not applied as the client’s money on account', () => {
    expect(unallocated(receipt, [])).toBe(10000);
    // TDS is the client's deduction, not cash out of this receipt.
    expect(unallocated(receipt, [mkAllocation('rc', 'a', 4000, 500), mkAllocation('rc', 'b', 2500), mkAllocation('other', 'a', 9000)])).toBe(3500);
    expect(unallocated(receipt, [mkAllocation('rc', 'a', 12000)])).toBe(0);
  });

  it('accepts an allocation that fits both the receipt and the invoice', () => {
    expect(allocationProblem({ amount: 10000, tds: 0 }, receipt, invoice, [])).toBeNull();
    expect(allocationProblem({ amount: 9000, tds: 1000 }, receipt, invoice, [])).toBeNull();
    expect(allocationProblem({ amount: 0, tds: 1000 }, receipt, invoice, [])).toBeNull(); // TDS alone
  });

  it('says what is wrong with one that does not', () => {
    expect(allocationProblem({ amount: -1, tds: 0 }, receipt, invoice, [])).toBe('Amounts cannot be negative.');
    expect(allocationProblem({ amount: 100, tds: -1 }, receipt, invoice, [])).toBe('Amounts cannot be negative.');
    expect(allocationProblem({ amount: 0, tds: 0 }, receipt, invoice, [])).toBe('Enter the amount this receipt settles.');
    expect(allocationProblem({ amount: 100, tds: 0 }, receipt, mkInvoice({ status: 'draft' }), [])).toBe('Only an approved invoice can be settled.');
    expect(allocationProblem({ amount: 100, tds: 0 }, receipt, mkInvoice({ status: 'cancelled' }), [])).toBe('Only an approved invoice can be settled.');
    expect(allocationProblem({ amount: 100, tds: 0 }, receipt, mkInvoice({ clientId: 'c_b' }), [])).toBe('The invoice belongs to another client.');
    expect(allocationProblem({ amount: 100, tds: 0 }, receipt, mkInvoice({ currency: 'GBP' }), [])).toBe('The invoice is in GBP and the receipt in INR.');
    expect(allocationProblem({ amount: 10000.01, tds: 0 }, receipt, mkInvoice({ items: [{ id: 'x', serviceId: null, description: '', quantity: 1, rate: 50000, kind: 'service', sac: null }] }), [])).toBe('That is more than is left of this receipt.');
    expect(allocationProblem({ amount: 4000, tds: 0 }, receipt, invoice, [mkAllocation('rc', 'elsewhere', 7000)])).toBe('That is more than is left of this receipt.');
    expect(allocationProblem({ amount: 9500, tds: 501 }, receipt, invoice, [])).toBe('That is more than the invoice still owes.');
    expect(allocationProblem({ amount: 6000, tds: 0 }, receipt, invoice, [mkAllocation('earlier', 'inv', 5000)])).toBe('That is more than the invoice still owes.');
  });
});

describe('retainer billing', () => {
  const r = mkRetainer({ startOn: '2026-10-20', endOn: '2027-03-31', billingDay: 5 });

  it('wants nothing before the retainer starts, and its first month from the day it does', () => {
    expect(periodsDue(r, '2026-10-19')).toEqual([]);
    expect(periodsDue(r, '2026-10-20')).toEqual(['2026-10']);
    expect(periodsDue(r, '2026-10-31')).toEqual(['2026-10']);
  });

  it('wants each later month from its billing day', () => {
    expect(periodsDue(r, '2026-11-04')).toEqual(['2026-10']);
    expect(periodsDue(r, '2026-11-05')).toEqual(['2026-10', '2026-11']);
    expect(periodsDue(r, '2026-12-02')).toEqual(['2026-10', '2026-11']);
    expect(periodsDue(r, '2026-12-05')).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(periodsDue(r, '2027-01-05')).toEqual(['2026-10', '2026-11', '2026-12', '2027-01']);
  });

  it('skips a month the retainer is paused all through, and bills one it runs in for even a day', () => {
    const paused = { ...r, pauses: [{ from: '2026-11-01', to: '2026-11-30', reason: '' }] };
    expect(periodsDue(paused, '2026-12-10')).toEqual(['2026-10', '2026-12']);
    const mostly = { ...r, pauses: [{ from: '2026-11-02', to: '2026-11-30', reason: '' }] };
    expect(periodsDue(mostly, '2026-12-10')).toEqual(['2026-10', '2026-11', '2026-12']);
    const open = { ...r, pauses: [{ from: '2026-11-01', to: null, reason: '' }] };
    expect(periodsDue(open, '2027-02-10')).toEqual(['2026-10']);
  });

  it('stops when the retainer is ended, and when it lapses', () => {
    expect(periodsDue({ ...r, status: 'ended', endedOn: '2026-11-15' }, '2027-02-10')).toEqual(['2026-10', '2026-11']);
    expect(periodsDue({ ...r, status: 'ended', endedOn: '2026-10-31' }, '2027-02-10')).toEqual(['2026-10']);
    // Lapsed and not renewed: nothing after its last month.
    expect(periodsDue(r, '2027-08-01')).toEqual(['2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03']);
  });

  it('never lists a month twice, and keeps them in order', () => {
    const list = periodsDue(mkRetainer({ startOn: '2025-01-31', endOn: '2027-12-31', billingDay: 28 }), '2026-12-02');
    expect(new Set(list).size).toBe(list.length);
    expect([...list].sort()).toEqual(list);
    expect(list[0]).toBe('2025-01');
    expect(list[list.length - 1]).toBe('2026-11'); // December's billing day, the 28th, has not come
    expect(list.length).toBe(23);
  });

  it('bills a one-time engagement once, from its start', () => {
    const once = mkRetainer({ cycle: 'one_time', startOn: '2026-11-10', endOn: '2027-01-31' });
    expect(periodsDue(once, '2026-11-09')).toEqual([]);
    expect(periodsDue(once, '2026-11-10')).toEqual(['2026-11']);
    expect(periodsDue(once, '2027-03-01')).toEqual(['2026-11']);
  });
});

describe('figures for a period', () => {
  const invoices = [
    mkInvoice({ id: 'a', invoiceDate: '2026-11-01', dueDate: '2026-11-16' }), // 10,000 INR
    mkInvoice({ id: 'b', invoiceDate: '2026-11-30', dueDate: '2026-12-15', gstMode: 'igst' }), // 11,800
    mkInvoice({ id: 'c', invoiceDate: '2026-12-01', dueDate: '2026-12-16' }), // next month
    mkInvoice({ id: 'd', invoiceDate: '2026-11-15', dueDate: '2026-11-30', currency: 'GBP', fxRate: 105, items: [{ id: 'x', serviceId: null, description: '', quantity: 1, rate: 1000, kind: 'service', sac: null }] }), // £1,000
    mkInvoice({ id: 'e', invoiceDate: null, dueDate: null, status: 'draft', number: null }),
    mkInvoice({ id: 'f', invoiceDate: '2026-11-10', status: 'cancelled' }),
    mkInvoice({ id: 'g', invoiceDate: null, status: 'skipped' }),
  ];
  const receipts = [
    mkReceipt({ id: 'r1', receivedOn: '2026-11-01', amount: 4000 }),
    mkReceipt({ id: 'r2', receivedOn: '2026-11-30', amount: 6000 }),
    mkReceipt({ id: 'r3', receivedOn: '2026-12-01', amount: 9999 }),
    mkReceipt({ id: 'r4', receivedOn: '2026-11-20', amount: 500, currency: 'GBP', fxRate: 106 }),
  ];

  it('reads billed by invoice date and collected by receipt date, each at its own rate', () => {
    expect(periodMoney(invoices, receipts, '2026-11-01', '2026-11-30')).toEqual({ billed: 10000 + 11800 + 105000, collected: 4000 + 6000 + 53000 });
    expect(periodMoney(invoices, receipts, '2026-12-01', '2026-12-31')).toEqual({ billed: 10000, collected: 9999 });
    expect(periodMoney(invoices, receipts, '2026-10-01', '2026-10-31')).toEqual({ billed: 0, collected: 0 });
  });

  it('counts only approved invoices as billed', () => {
    const p = periodMoney(invoices.filter((i) => ['e', 'f', 'g'].includes(i.id)), [], '2026-01-01', '2026-12-31');
    expect(p.billed).toBe(0);
  });

  it('totals what is owed today, and how much of it is overdue', () => {
    const today = '2026-12-02';
    const allocs = [mkAllocation('r1', 'a', 4000), mkAllocation('r2', 'b', 11000, 800), mkAllocation('r4', 'd', 500)];
    // a: 6,000 left, overdue. b: paid by cash + TDS. c: 10,000, not due. d: £500 left at 105, overdue. Drafts and cancelled owe nothing.
    expect(outstanding(invoices, allocs, today)).toEqual({ owed: 6000 + 10000 + 52500, overdue: 6000 + 52500, count: 3, overdueCount: 2 });
    expect(outstanding(invoices, allocs, '2026-11-10')).toMatchObject({ overdue: 0, overdueCount: 0, count: 3 });
    expect(outstanding([], [], today)).toEqual({ owed: 0, overdue: 0, count: 0, overdueCount: 0 });
  });

  it('agrees with the invoices’ own states', () => {
    const today = '2026-12-02';
    const allocs = [mkAllocation('r1', 'a', 4000), mkAllocation('r2', 'b', 11000, 800), mkAllocation('r4', 'd', 500)];
    const states = invoices.map((i) => invoiceState(i, allocs, today));
    const o = outstanding(invoices, allocs, today);
    expect(states.filter((s) => s === 'overdue').length).toBe(o.overdueCount);
    expect(states.filter((s) => s === 'overdue' || s === 'unpaid' || s === 'part_paid').length).toBe(o.count);
  });
});
