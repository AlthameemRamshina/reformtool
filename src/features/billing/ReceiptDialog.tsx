/**
 * Record money arriving: who paid, when, how much and how, and which invoices it settles.
 *
 * The amount is set against the client's open invoices oldest first until someone changes a
 * row. Each row is checked with `allocationProblem` as it is typed, and whatever is not set
 * against an invoice stays on the client's account (`unallocated`). Tax the client deducted
 * at source is entered per invoice: it settles the invoice but is not cash received.
 */
import { useState } from 'react';
import { useAct, useNow, useView } from '@/data';
import { recordReceipt } from '@/data/actions';
import { invoiceInfo, type InvoiceInfo } from '@/data/select';
import { allocationProblem, unallocated } from '@/domain/billing';
import type { Allocation, ID, Receipt } from '@/domain/types';
import { fmtDate, plural, type ISODate } from '@/lib/dates';
import { CURRENCIES, fmtMoney, round2, sum, type Currency } from '@/lib/money';
import { Banner, Button, Combobox, DateInput, Dialog, Field, Input, LinkButton, MoneyInput, Select } from '@/ui';
import { METHOD_OPTIONS } from './doc';

export interface ReceiptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Start with this client. With `lockClient` it cannot be changed. */
  clientId?: ID | null;
  lockClient?: boolean;
  /** Settle this invoice first, ahead of older ones. */
  invoiceId?: ID | null;
}

/** The form's state starts again each time the dialog opens. */
export function ReceiptDialog(props: ReceiptDialogProps) {
  return props.open ? <ReceiptForm {...props} /> : null;
}

type RowEdit = { amount: number | null; tds: number | null };

/** A client's approved invoices in one currency that are still owed, oldest first. */
export function openInvoicesOf(infos: InvoiceInfo[], first?: ID | null): InvoiceInfo[] {
  return infos
    .filter((i) => i.invoice.status === 'approved' && i.due > 0)
    .sort((a, b) => {
      if (first && a.invoice.id === first) return -1;
      if (first && b.invoice.id === first) return 1;
      return (a.invoice.invoiceDate ?? '').localeCompare(b.invoice.invoiceDate ?? '') || (a.invoice.number ?? '').localeCompare(b.invoice.number ?? '');
    });
}

function ReceiptForm({ onOpenChange, clientId: startClient, lockClient, invoiceId }: ReceiptDialogProps) {
  const v = useView();
  const run = useAct();
  const at = useNow(60_000);
  const [clientId, setClientId] = useState<ID | null>(startClient ?? null);
  const client = v.client(clientId);
  const [receivedOn, setReceivedOn] = useState<ISODate | ''>(v.today);
  const [amount, setAmount] = useState<number | null>(null);
  const [currencyChoice, setCurrency] = useState<Currency | null>(null);
  const currency: Currency = currencyChoice ?? client?.currency ?? v.tenant.baseCurrency;
  const [method, setMethod] = useState<Receipt['method']>('bank');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [edits, setEdits] = useState<Record<ID, RowEdit> | null>(null);
  const [tried, setTried] = useState(false);

  const open = client ? openInvoicesOf(v.invoices.filter((i) => i.clientId === client.id && i.currency === currency).map((i) => invoiceInfo(v, i)), invoiceId) : [];

  // Oldest first until a row is changed by hand.
  const rows: Record<ID, RowEdit> = {};
  if (edits) Object.assign(rows, edits);
  else {
    let left = amount ?? 0;
    for (const info of open) {
      const take = Math.min(left, info.due);
      rows[info.invoice.id] = { amount: take > 0 ? round2(take) : null, tds: null };
      left = round2(left - take);
    }
  }
  const editRow = (id: ID, p: Partial<RowEdit>) => setEdits({ ...rows, [id]: { amount: rows[id]?.amount ?? null, tds: rows[id]?.tds ?? null, ...p } });

  // The receipt as it would be saved, so the domain's own checks can be run against it while it is typed.
  const provisional: Receipt = { id: 'rc_new', tenantId: v.tenant.id, clientId: client?.id ?? '', receivedOn: receivedOn || v.today, amount: amount ?? 0, currency, fxRate: 1, method, reference, note, recordedBy: v.me, at };
  const pending: Allocation[] = [];
  const problems = new Map<ID, string>();
  for (const info of open) {
    const r = rows[info.invoice.id];
    const a = { amount: r?.amount ?? 0, tds: r?.tds ?? 0 };
    if (!(a.amount > 0 || a.tds > 0)) continue;
    const problem = allocationProblem(a, provisional, info.invoice, [...v.allocations, ...pending]);
    if (problem) problems.set(info.invoice.id, problem);
    pending.push({ id: `al_new_${pending.length}`, tenantId: v.tenant.id, receiptId: provisional.id, invoiceId: info.invoice.id, amount: a.amount, tds: a.tds, appliedOn: provisional.receivedOn });
  }
  const settled = sum(pending.map((p) => p.amount));
  const tds = sum(pending.map((p) => p.tds));
  const onAccount = unallocated(provisional, pending);

  const clientError = tried && !client ? 'Choose the client who paid.' : undefined;
  const dateError = tried && !receivedOn ? 'Choose the day the money arrived.' : undefined;
  const amountError = tried && !((amount ?? 0) > 0) ? 'Enter the amount received.' : undefined;
  const base = v.tenant.baseCurrency;
  const rate = currency === base ? 1 : v.tenant.fxRates[currency];

  const save = async () => {
    setTried(true);
    if (!client || !receivedOn || !((amount ?? 0) > 0) || problems.size) return;
    const row = await run(
      () => recordReceipt({ clientId: client.id, receivedOn, amount: amount ?? 0, currency, method, reference, note, allocations: pending.map((p) => ({ invoiceId: p.invoiceId, amount: p.amount, tds: p.tds })) }),
      (r) => `Receipt of ${fmtMoney(r.amount, r.currency)} recorded`,
    );
    if (row) onOpenChange(false);
  };

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Record a receipt"
      description="Money that has arrived, by the day it arrived."
      size="lg"
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending} disabled={problems.size > 0}>
            Record receipt
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-3 gap-x-4 gap-y-3">
        <Field label="Client" required error={clientError} className="col-span-2">
          <Combobox
            value={clientId}
            onChange={(id) => {
              setClientId(id);
              setCurrency(null);
              setEdits(null);
            }}
            options={v.clients.filter((c) => !c.archivedAt || c.id === clientId).map((c) => ({ value: c.id, label: c.name, sub: c.city, avatar: true, tone: c.tone }))}
            searchable
            placeholder="Who paid"
            disabled={lockClient && !!client}
          />
        </Field>
        <Field label="Received on" required error={dateError}>
          <DateInput value={receivedOn} onChange={setReceivedOn} max={v.today} />
        </Field>
        <Field label="Amount received" required error={amountError}>
          <MoneyInput value={amount} onChange={setAmount} currency={currency} />
        </Field>
        <Field label="Currency">
          <Select
            value={currency}
            onChange={(c) => {
              setCurrency(c);
              setEdits(null);
            }}
            options={v.tenant.currencies.map((c) => ({ value: c, label: `${CURRENCIES[c].name} (${CURRENCIES[c].symbol.trim()})` }))}
            disabled={v.tenant.currencies.length < 2}
          />
        </Field>
        <Field label="Mode">
          <Select value={method} onChange={setMethod} options={METHOD_OPTIONS} />
        </Field>
        <Field label="Reference" hint="UTR, cheque number or transaction id." className="col-span-2">
          <Input value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <Field label="Note">
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>

      {currency !== base ? (
        rate && rate > 0 ? (
          <p className="mt-3 text-xs text-ink3">
            Recorded at today’s rate: 1 {currency} = {fmtMoney(rate, base)}.
          </p>
        ) : (
          <Banner tone="warn" className="mt-3" title={`No rate is set for ${currency}`}>
            Set what one {currency} is worth in {base} in Settings before recording money in it.
          </Banner>
        )
      ) : null}

      <div className="mt-5">
        <div className="mb-2 flex items-center gap-3">
          <h3 className="text-md font-semibold">Which invoices it settles</h3>
          <span className="text-xs text-ink3">Oldest first, unless you change a row.</span>
          <span className="flex-1" />
          {edits ? <LinkButton onClick={() => setEdits(null)}>Back to oldest first</LinkButton> : null}
        </div>
        {!client ? (
          <p className="rounded-ctl border border-dashed border-line px-3 py-4 text-center text-sm text-ink3">Choose the client to see what they owe.</p>
        ) : open.length === 0 ? (
          <p className="rounded-ctl border border-dashed border-line px-3 py-4 text-center text-sm text-ink3">
            {client.name} has no open invoice in {currency}. The whole amount stays on their account until there is one.
          </p>
        ) : (
          <table aria-label="Open invoices" className="w-full border-collapse text-base">
            <thead>
              <tr className="border-b border-line text-left text-xs font-medium text-ink3">
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Invoice
                </th>
                <th scope="col" className="w-[120px] py-1.5 pr-3 text-right font-medium">
                  Still owed
                </th>
                <th scope="col" className="w-[150px] py-1.5 pr-3 font-medium">
                  From this receipt
                </th>
                <th scope="col" className="w-[130px] py-1.5 font-medium">
                  TDS deducted
                </th>
              </tr>
            </thead>
            <tbody>
              {open.map((info) => {
                const inv = info.invoice;
                const r = rows[inv.id];
                const problem = problems.get(inv.id);
                return (
                  <tr key={inv.id} className="border-b border-line align-top">
                    <td className="py-2 pr-3">
                      <div className="num font-medium">{inv.number}</div>
                      <div className="text-xs text-ink3">
                        {inv.invoiceDate ? fmtDate(inv.invoiceDate) : ''}
                        {info.daysOverdue > 0 ? ` · ${plural(info.daysOverdue, 'day')} overdue` : inv.dueDate ? ` · due ${fmtDate(inv.dueDate)}` : ''}
                      </div>
                      {problem ? (
                        <div role="alert" className="mt-1 text-xs font-medium text-action-ink">
                          {problem}
                        </div>
                      ) : null}
                    </td>
                    <td className="num py-2 pr-3 pt-3 text-right">{fmtMoney(info.due, inv.currency)}</td>
                    <td className="py-2 pr-3">
                      <MoneyInput aria-label={`Amount for ${inv.number}`} value={r?.amount ?? null} onChange={(n) => editRow(inv.id, { amount: n })} currency={currency} invalid={!!problem} />
                    </td>
                    <td className="py-2">
                      <MoneyInput aria-label={`TDS for ${inv.number}`} value={r?.tds ?? null} onChange={(n) => editRow(inv.id, { tds: n })} currency={currency} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-sm text-ink2" aria-label="Allocation summary">
          Settles <b className="num font-semibold text-ink">{fmtMoney(settled, currency)}</b> of invoices
          {tds > 0 ? (
            <>
              , with <b className="num font-semibold text-ink">{fmtMoney(tds, currency)}</b> of TDS credited on top
            </>
          ) : null}
          . <b className="num font-semibold text-ink">{fmtMoney(onAccount, currency)}</b> stays on account.
        </p>
        <p className="mt-1 text-xs text-ink3">TDS is tax the client deducted and paid for you: it settles the invoice but is not cash received.</p>
      </div>
    </Dialog>
  );
}
