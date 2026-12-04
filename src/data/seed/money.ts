/**
 * Reform Media's sample books: a retainer invoice for every month `periodsDue` says is
 * owed, numbered without a gap in two series; receipts and allocations that leave some
 * invoices paid, some part-paid and some overdue in each ageing bucket; and expenses in
 * every state.
 */
import { addDays, addMonths, dayInMonth, fmtDayMonth, fmtMonth, monthKey, monthStart, type ISODate, type MonthKey } from '@/lib/dates';
import { round2 } from '@/lib/money';
import { docNumber, docTotals, fyOf, periodsDue, suggestGstMode } from '@/domain/billing';
import { coverage, onOrBefore } from '@/domain/plans';
import type { Client, DocItem, DocParty, Expense, ID, Invoice, Receipt, Retainer } from '@/domain/types';
import { cid, clientKey } from './clients';
import { optId, svcId, uid } from './config';
import { makeRng, pad, type Kit } from './kit';

interface Draft {
  client: Client;
  retainer: Retainer | null;
  period: MonthKey | null;
  date: ISODate;
  origin: Invoice['origin'];
  items: Array<{ description: string; quantity: number; rate: number; serviceKey: string | null }>;
  status: Invoice['status'];
  quotationId: ID | null;
  notes: string;
  cancelReason: string;
  createdBy: ID | null;
}

/** This month's retainer invoices: who has been approved already, and who is still a draft. */
const THIS_MONTH: Record<string, Invoice['status']> = { zay: 'approved', kad: 'approved', tid: 'approved', ver: 'approved', har: 'approved', nil: 'skipped' };

export function seedMoney(k: Kit): void {
  const T = k.t;
  const rng = makeRng('money');
  const tenant = T.tenants.find((t) => t.id === k.tenantId)!;
  const bill = tenant.settings.billing;
  const clients = T.clients.filter((c) => c.tenantId === k.tenantId);
  const clientOf = (key: string) => clients.find((c) => c.id === cid(key))!;
  const party = (c: Client): DocParty => ({ name: c.contactName, company: c.name, address: c.billingAddress, phone: c.contactPhone, gstin: c.gstin, stateCode: c.stateCode, country: c.country });
  const m1 = (day: number) => onOrBefore(dayInMonth(k.M1, day), k.cal);

  // ---------- what was raised
  const drafts: Draft[] = [];
  for (const r of T.retainers.filter((x) => x.tenantId === k.tenantId)) {
    const client = clients.find((c) => c.id === r.clientId)!;
    const key = clientKey(client.id);
    for (const period of periodsDue(r, k.today)) {
      const first = period === monthKey(r.startOn);
      const date = first ? r.startOn : dayInMonth(period, r.billingDay);
      const renewal = r.renewals.find((x) => period <= monthKey(x.previousEndOn));
      let amount = renewal ? renewal.previousAmount : r.amount;
      let label = `Monthly retainer: ${fmtMonth(period)}`;
      if (first && r.startOn > monthStart(period)) {
        // A first month that began part-way through is billed for the share it covers.
        amount = Math.round(amount * coverage(r, period, k.cal).fraction);
        label += ` (from ${fmtDayMonth(r.startOn)})`;
      }
      const status: Invoice['status'] = period < k.M0 ? 'approved' : (THIS_MONTH[key] ?? 'draft');
      const pause = r.pauses[0];
      drafts.push({ client, retainer: r, period, date, origin: 'retainer', items: [{ description: label, quantity: 1, rate: amount, serviceKey: null }], status, quotationId: null, notes: status === 'skipped' && pause ? `Skipped: work is paused from ${fmtDayMonth(pause.from)}. ${pause.reason}.` : bill.notes, cancelReason: '', createdBy: null });
    }
  }
  drafts.push({ client: clientOf('ver'), retainer: null, period: null, date: m1(28), origin: 'extra', items: [{ description: 'Showroom launch reel (extra, outside the plan)', quantity: 1, rate: 25000, serviceKey: 'reel' }], status: 'approved', quotationId: null, notes: bill.notes, cancelReason: '', createdBy: uid('kiran') });
  drafts.push({ client: clientOf('tid'), retainer: null, period: null, date: m1(10), origin: 'manual', items: [{ description: 'Website banner set', quantity: 4, rate: 2000, serviceKey: 'posters' }], status: 'cancelled', quotationId: null, notes: bill.notes, cancelReason: 'Raised twice by mistake: the banners are part of the retainer.', createdBy: uid('ramesh') });
  const safQuote = T.quotations.find((q) => q.tenantId === k.tenantId && q.clientId === cid('saf') && q.status === 'accepted');
  if (safQuote) drafts.push({ client: clientOf('saf'), retainer: null, period: null, date: m1(28), origin: 'quotation', items: [{ description: 'Onboarding and brand identity: advance', quantity: 1, rate: 20000, serviceKey: 'brand' }], status: 'approved', quotationId: safQuote.id, notes: bill.notes, cancelReason: '', createdBy: uid('ramesh') });

  // ---------- numbered in the order they were approved
  const order = (d: Draft) => (d.status === 'approved' || d.status === 'cancelled' ? 0 : 1);
  drafts.sort((a, b) => order(a) - order(b) || (a.date < b.date ? -1 : a.date > b.date ? 1 : a.client.id < b.client.id ? -1 : a.client.id > b.client.id ? 1 : 0));
  const seqOf = new Map<string, number>();
  const invoices: Invoice[] = [];
  drafts.forEach((d, i) => {
    const numbered = d.status === 'approved' || d.status === 'cancelled';
    const series: Invoice['series'] = d.client.billsWithGst ? 'gst' : 'non_gst';
    const fy = numbered ? fyOf(d.date, tenant.settings.fyStartMonth) : null;
    let seq: number | null = null;
    if (fy) {
      seq = (seqOf.get(`${series}:${fy}`) ?? 0) + 1;
      seqOf.set(`${series}:${fy}`, seq);
    }
    const id = `inv_${pad(i + 1, 4)}`;
    const items: DocItem[] = d.items.map((it, n) => ({ id: `${id}_i${n + 1}`, serviceId: it.serviceKey ? svcId(it.serviceKey) : null, description: it.description, quantity: it.quantity, rate: it.rate, kind: 'service', sac: bill.sac }));
    const approvedMs = k.pastMs(d.date, '11:30');
    const inv: Invoice = {
      id,
      ...k.r,
      number: fy && seq ? docNumber(series === 'gst' ? bill.gstInvoicePrefix : bill.nonGstInvoicePrefix, fy, seq) : null,
      series,
      fy,
      seq,
      clientId: d.client.id,
      retainerId: d.retainer?.id ?? null,
      period: d.period,
      origin: d.origin,
      quotationId: d.quotationId,
      party: party(d.client),
      currency: d.client.currency,
      fxRate: d.client.currency === tenant.baseCurrency ? 1 : (tenant.fxRates[d.client.currency] ?? 1),
      items,
      discount: { kind: 'none', value: 0 },
      gstMode: suggestGstMode(tenant, { country: d.client.country, stateCode: d.client.stateCode }, d.client.billsWithGst),
      gstRate: bill.gstRate,
      invoiceDate: numbered ? d.date : null,
      dueDays: bill.dueDays,
      dueDate: numbered ? addDays(d.date, bill.dueDays) : null,
      status: d.status,
      approvedBy: numbered ? uid('ramesh') : null,
      approvedAt: numbered ? k.iso(approvedMs) : null,
      cancelledAt: d.status === 'cancelled' ? k.iso(Math.max(approvedMs, k.pastMs(addDays(d.date, 1), '10:15'))) : null,
      cancelReason: d.cancelReason,
      notes: d.notes,
      terms: bill.terms,
      createdBy: d.createdBy,
      createdAt: k.iso(Math.min(approvedMs, k.pastMs(d.date, '06:05'))),
    };
    invoices.push(inv);
    T.invoices.push(inv);
  });

  // ---------- what was paid
  let rc = 0;
  const receipt = (client: Client, receivedOn: ISODate, amount: number, note = ''): Receipt => {
    rc++;
    const r: Receipt = {
      id: `rc_${pad(rc, 4)}`,
      ...k.r,
      clientId: client.id,
      receivedOn,
      amount,
      currency: client.currency,
      fxRate: client.currency === tenant.baseCurrency ? 1 : (tenant.fxRates[client.currency] ?? 1),
      method: client.currency !== 'INR' ? 'bank' : rng.pick<Receipt['method']>(['bank', 'bank', 'upi', 'bank', 'cheque']),
      reference: `SAMPLE-REF-${pad(rc, 4)}`,
      note,
      recordedBy: uid('ramesh'),
      at: k.past(receivedOn, '15:20'),
    };
    T.receipts.push(r);
    return r;
  };
  const allocate = (r: Receipt, inv: Invoice, amount: number, tds = 0) => {
    T.allocations.push({ id: k.id('al'), ...k.r, receiptId: r.id, invoiceId: inv.id, amount: round2(amount), tds: round2(tds), appliedOn: r.receivedOn });
  };
  const back = (n: number) => addMonths(k.M0, -n);

  const verveBundle: Invoice[] = [];
  for (const inv of invoices) {
    if (inv.status !== 'approved' || !inv.invoiceDate) continue;
    const client = clients.find((c) => c.id === inv.clientId)!;
    const key = clientKey(client.id);
    const totals = docTotals(inv);
    const payOn = addDays(inv.invoiceDate, rng.int(2, 13));
    const period = inv.period;
    // The stories that are not "paid in full within a fortnight".
    if (key === 'lum' && period && period >= back(4)) continue; // stopped paying: three invoices in three ageing buckets
    if (key === 'map' && period === k.M1) continue; // lapsed and unpaid
    if (key === 'urb' && period === k.M1) continue; // overdue by a few days
    if (inv.origin === 'extra') continue; // raised, not yet paid
    if (period === k.M0 && key !== 'zay') continue; // this month's are not due yet
    if (payOn > k.today) continue;
    if (key === 'ver' && period && (period === k.M2 || period === k.M1)) {
      verveBundle.push(inv);
      continue;
    }
    if (key === 'kad' && period === k.M1) {
      allocate(receipt(client, payOn, Math.round(totals.total / 2), 'Part payment: the rest promised after the month’s reels are delivered'), inv, Math.round(totals.total / 2));
      continue;
    }
    if (key === 'tid' && period === k.M1) {
      // Paid a round figure: what is left over sits on account.
      const paid = Math.ceil(totals.total / 10000) * 10000 + 10000;
      allocate(receipt(client, payOn, paid, 'Round-figure transfer: balance to be set against the next invoice'), inv, totals.total);
      continue;
    }
    if (key === 'nor') {
      // The client deducts 2% tax at source on the taxable value.
      const tds = round2(totals.taxable * 0.02);
      allocate(receipt(client, payOn, round2(totals.total - tds), 'TDS deducted at 2%'), inv, round2(totals.total - tds), tds);
      continue;
    }
    allocate(receipt(client, payOn, totals.total), inv, totals.total);
  }
  if (verveBundle.length) {
    const lastDate = verveBundle.map((i) => i.invoiceDate!).sort().slice(-1)[0];
    const on = addDays(lastDate, 11);
    if (on <= k.today) {
      const sum = verveBundle.reduce((n, i) => n + docTotals(i).total, 0);
      const r = receipt(clientOf('ver'), on, sum, 'One transfer for two months');
      for (const inv of verveBundle) allocate(r, inv, docTotals(inv).total);
    }
  }

  // ---------- expenses
  const ago = (n: number) => addDays(k.today, -n);
  const m2 = (day: number) => onOrBefore(dayInMonth(k.M2, day), k.cal);
  const shootIds = T.shoots.filter((s) => s.tenantId === k.tenantId).map((s) => s.id);
  const spend = (spentOn: ISODate, amount: number, category: string, client: string | null, shoot: number | null, payee: string, note: string, by: string, status: Expense['status'], decisionNote = '') => {
    const on = spentOn > k.today ? k.today : spentOn;
    const decided = status !== 'submitted';
    T.expenses.push({
      id: k.id('ex'),
      ...k.r,
      spentOn: on,
      amount,
      currency: 'INR',
      categoryId: optId('ec', category),
      clientId: client ? cid(client) : null,
      shootId: shoot != null ? (shootIds[shoot] ?? null) : null,
      payee,
      note,
      billUrl: status === 'rejected' && decisionNote.startsWith('No bill') ? null : `https://files.example.com/bills/${pad(T.expenses.length + 1, 4)}.jpg`,
      submittedBy: uid(by),
      status,
      decidedBy: decided ? uid('ramesh') : null,
      decidedAt: decided ? k.past(addDays(on, 2), '12:10') : null,
      decisionNote,
      at: k.past(on, '19:05'),
    });
  };
  spend(m2(9), 2350, 'Shoot props', 'zay', 0, 'Props store', 'Props for the festive shoot', 'shaan', 'reimbursed');
  spend(m2(14), 640, 'Travel', 'kad', null, 'Cab', 'Cab to the client meeting', 'nihal', 'reimbursed');
  spend(m2(22), 1499, 'Software', null, null, 'Music library', 'Stock music licence', 'dev', 'reimbursed');
  spend(m2(27), 5600, 'Miscellaneous', null, null, 'Electronics store', 'Hard drive, 2 TB, for footage backup', 'shaan', 'reimbursed');
  spend(m1(3), 1800, 'Printing', 'zay', null, 'Print shop', 'Print proofs for the hoarding', 'anjali', 'reimbursed');
  spend(m1(8), 1500, 'Miscellaneous', null, null, 'Event desk', 'Press club event pass', 'irene', 'rejected', 'No bill attached.');
  spend(m1(12), 6500, 'Equipment rental', 'kad', 1, 'Rental house', 'Drone rental for the walkthrough', 'shaan', 'reimbursed');
  spend(m1(12), 1240, 'Food', 'kad', 1, 'Restaurant', 'Crew lunch on the shoot day', 'dev', 'approved');
  spend(m1(15), 900, 'Travel', 'nor', null, 'Fuel', 'Site visit fuel', 'akhil', 'reimbursed');
  spend(m1(18), 920, 'Travel', 'map', null, 'Train', 'Train to Kochi and back', 'tara', 'reimbursed');
  spend(m1(22), 8000, 'Talent fee', 'ver', 2, 'Model', 'Model fee for the showroom launch', 'vishnu', 'approved');
  spend(m1(25), 5000, 'Client ad spend', 'ver', null, 'Ad platform', 'Boosted posts for launch week', 'faris', 'approved');
  spend(m1(27), 3999, 'Software', null, null, 'Plugin vendor', 'Design plugin, annual', 'meera', 'rejected', 'Already covered by the team licence.');
  spend(ago(5), 2400, 'Software', 'saf', null, 'Type foundry', 'Font licence for the identity', 'meera', 'approved');
  spend(ago(3), 480, 'Travel', 'ver', null, 'Cab', 'Cab to the showroom', 'kiran', 'submitted');
  spend(ago(2), 2200, 'Shoot props', 'urb', null, 'Art supplies', 'Backdrop paper roll for the lookbook', 'shaan', 'submitted');
  spend(ago(1), 760, 'Food', null, null, 'Bakery', 'Team snacks for the late edit', 'dev', 'submitted');
  spend(ago(0), 320, 'Miscellaneous', 'nor', null, 'Courier', 'Courier of printed proofs to the client', 'tara', 'submitted');
}
