/**
 * Receipts, mounted at /clients/receipts/*.
 *
 *   /                    every receipt this person may see, filtered from the URL
 *   /?client=<id>        the same, with that client's statement: invoices, receipts, running balance
 *   /?receipt=<id>       one receipt in a drawer: what it settled, what is still on account
 *
 * Money here is read by the day it arrived. It is "collected", never "revenue".
 */
import { useMemo, useState } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { Download, HandCoins, Plus, Trash2, X } from 'lucide-react';
import { useAct, useNow, useView, type View } from '@/data';
import { allocateReceipt, deleteReceipt, removeAllocation } from '@/data/actions';
import { invoiceInfo } from '@/data/select';
import { allocationProblem } from '@/domain/billing';
import type { ID, Receipt } from '@/domain/types';
import { fmtDate, fmtMonth, monthKey, plural, type ISODate } from '@/lib/dates';
import { byCurrency, CURRENCIES, fmtMoney, fmtPlain, round2, sum, type Currency } from '@/lib/money';
import { downloadCSV, toCSV } from '@/lib/util';
import { fmtStamp } from '@/lib/when';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import {
  Banner,
  Button,
  Card,
  CardHeader,
  Combobox,
  confirm,
  DL,
  Drawer,
  EmptyState,
  FilterChip,
  IconButton,
  linkClass,
  MoneyInput,
  NoAccess,
  PageHeader,
  Pagination,
  Pill,
  promptText,
  SearchInput,
  SectionLabel,
  Spacer,
  StatStrip,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Toolbar,
  Tr,
  usePaged,
  useSort,
  Who,
} from '@/ui';
import { METHOD_LABEL, METHOD_OPTIONS } from './doc';
import { filterReceipts, receiptRow } from './filter';
import { MoneyList, RangeFilter } from './parts';
import { openInvoicesOf, ReceiptDialog } from './ReceiptDialog';

const BASE = '/clients/receipts';

export default function Receipts() {
  const v = useView();
  // Receipts are part of the invoice ledger: the same permission opens both.
  if (!v.can('invoices.view')) {
    return (
      <>
        <PageHeader title="Receipts" />
        <NoAccess what="receipts" />
      </>
    );
  }
  return (
    <Routes>
      <Route index element={<ReceiptList />} />
      <Route path="*" element={<Navigate to={BASE} replace />} />
    </Routes>
  );
}

// ---------------------------------------------------------------- the list

function ReceiptList() {
  const v = useView();
  const q = useQuery();
  const [recording, setRecording] = useState(false);
  const mayRecord = v.can('receipts.record');
  const clientId = q.get('client');
  const client = v.client(clientId);

  const rows = useMemo(() => filterReceipts(v, q.params), [v, q.params]);
  /** Everything of this client (or of everyone), whatever the other filters say: the figures above the list. */
  const scope = useMemo(() => v.receipts.filter((r) => !clientId || r.clientId === clientId).map((r) => receiptRow(v, r)), [v, clientId]);
  const thisMonth = scope.filter((r) => monthKey(r.receipt.receivedOn) === v.month);
  const cash = (list: typeof scope) => byCurrency(list.map((r) => ({ amount: r.receipt.amount, currency: r.receipt.currency })));
  const onAccount = byCurrency(scope.map((r) => ({ amount: r.onAccount, currency: r.receipt.currency })));

  const clients = useMemo(() => {
    const ids = new Set(v.receipts.map((r) => r.clientId));
    return v.clients.filter((c) => ids.has(c.id) || c.id === clientId).map((c) => ({ value: c.id, label: c.name, avatar: true, tone: c.tone }));
  }, [v, clientId]);

  const { sorted, sort, onSort } = useSort(
    rows,
    {
      date: (r) => r.receipt.receivedOn,
      client: (r) => r.clientName,
      amount: (r) => r.receipt.amount * r.receipt.fxRate,
      method: (r) => METHOD_LABEL[r.receipt.method],
      reference: (r) => r.receipt.reference,
      onAccount: (r) => r.onAccount * r.receipt.fxRate,
    },
    null,
  );
  const pg = usePaged(sorted, 25);
  const numberOf = (invoiceId: ID) => v.invoices.find((i) => i.id === invoiceId)?.number ?? 'an invoice';

  const exportCsv = () => {
    downloadCSV(
      `receipts-${v.today}`,
      toCSV(
        sorted.map((r) => ({
          'Received on': r.receipt.receivedOn,
          Client: r.clientName,
          Currency: r.receipt.currency,
          Amount: fmtPlain(r.receipt.amount),
          Mode: METHOD_LABEL[r.receipt.method],
          Reference: r.receipt.reference,
          'Set against invoices': fmtPlain(r.allocated),
          'TDS credited': fmtPlain(r.tds),
          'On account': fmtPlain(r.onAccount),
          Invoices: r.invoiceIds.map(numberOf).join(' '),
          Note: r.receipt.note,
        })),
        ['Received on', 'Client', 'Currency', 'Amount', 'Mode', 'Reference', 'Set against invoices', 'TDS credited', 'On account', 'Invoices', 'Note'],
      ),
    );
  };

  return (
    <>
      <PageHeader
        title="Receipts"
        sub={client ? `${client.name}: money received and what it settled` : 'Money received, by the day it arrived'}
        actions={
          mayRecord ? (
            <Button variant="primary" icon={Plus} onClick={() => setRecording(true)}>
              Record receipt
            </Button>
          ) : null
        }
      />

      <StatStrip
        items={[
          { label: `Collected in ${fmtMonth(v.month)}`, value: <MoneyList rows={cash(thisMonth)} empty="Nothing yet" />, sub: `${plural(thisMonth.length, 'receipt')}, by the day the money arrived` },
          { label: 'On account', value: <MoneyList rows={onAccount} empty="Nothing" />, sub: 'Received but not yet set against an invoice', tone: onAccount.length ? 'warn' : undefined },
          { label: 'In this list', value: <MoneyList rows={cash(rows)} empty="Nothing" />, sub: plural(rows.length, 'receipt') },
        ]}
      />

      {clientId && client ? <Statement clientId={client.id} /> : null}
      {clientId && !client ? (
        <Banner tone="warn" title="That client is not one you can open">
          The list below shows nothing for it. Clear the client filter to see the receipts you can.
        </Banner>
      ) : null}

      <Toolbar>
        <SearchInput value={q.get('q')} onChange={(text) => q.set({ q: text })} placeholder="Search reference or client" />
        <Combobox variant="chip" label="Client" value={clientId || null} onChange={(id) => q.set({ client: id })} options={clients} clearable />
        <Combobox variant="chip" label="Mode" value={q.get('method') || null} onChange={(m) => q.set({ method: m })} options={METHOD_OPTIONS} clearable />
        {v.tenant.currencies.length > 1 ? (
          <Combobox variant="chip" label="Currency" value={q.get('currency') || null} onChange={(c) => q.set({ currency: c })} options={v.tenant.currencies.map((c) => ({ value: c, label: `${CURRENCIES[c].name} (${CURRENCIES[c].symbol.trim()})` }))} clearable />
        ) : null}
        <FilterChip label="With money on account" active={q.get('onaccount') === '1'} onClick={() => q.set({ onaccount: q.get('onaccount') === '1' ? null : '1' })} />
        <RangeFilter label="Received" />
        {q.activeCount(['receipt']) > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => q.clear()}>
            Clear filters
          </Button>
        ) : null}
        <Spacer />
        <SaveViewButton suggestedName={client ? `${client.name} receipts` : 'Receipts'} />
        {v.can('data.export') ? <IconButton icon={Download} label="Export these receipts as CSV" size="sm" onClick={exportCsv} disabled={!sorted.length} /> : null}
      </Toolbar>

      {sorted.length === 0 ? (
        <EmptyState
          icon={HandCoins}
          title={v.receipts.length === 0 ? 'No receipts yet' : 'No receipts match these filters'}
          body={v.receipts.length === 0 ? (mayRecord ? 'Record money when it arrives, and say which invoices it settles.' : 'Money received from the clients you look after appears here.') : 'Take a filter off to see more.'}
          action={
            v.receipts.length === 0 ? (
              mayRecord ? (
                <Button variant="primary" icon={Plus} onClick={() => setRecording(true)}>
                  Record receipt
                </Button>
              ) : null
            ) : (
              <Button onClick={() => q.clear()}>Clear filters</Button>
            )
          }
        />
      ) : (
        <Card pad={false}>
          <Table>
            <THead>
              <tr>
                <Th sortKey="date" sort={sort} onSort={onSort} width={120}>
                  Received
                </Th>
                <Th sortKey="client" sort={sort} onSort={onSort}>
                  Client
                </Th>
                <Th sortKey="amount" sort={sort} onSort={onSort} width={140} align="right">
                  Amount
                </Th>
                <Th sortKey="method" sort={sort} onSort={onSort} width={130}>
                  Mode
                </Th>
                <Th sortKey="reference" sort={sort} onSort={onSort} width={170}>
                  Reference
                </Th>
                <Th width={210}>Settled</Th>
                <Th sortKey="onAccount" sort={sort} onSort={onSort} width={150} align="right">
                  On account
                </Th>
              </tr>
            </THead>
            <TBody>
              {pg.rows.map((r) => (
                <Tr key={r.receipt.id} onClick={() => q.set({ receipt: r.receipt.id }, { push: true })} selected={q.get('receipt') === r.receipt.id}>
                  <Td num>{fmtDate(r.receipt.receivedOn)}</Td>
                  <Td>
                    <Who name={r.clientName} shape="square" tone={v.clientLabel(r.receipt.clientId)?.tone} />
                  </Td>
                  <Td num align="right">
                    {fmtMoney(r.receipt.amount, r.receipt.currency)}
                  </Td>
                  <Td>{METHOD_LABEL[r.receipt.method]}</Td>
                  <Td num>{r.receipt.reference || <span className="text-ink3">None</span>}</Td>
                  <Td num>{r.invoiceIds.length === 0 ? <span className="text-ink3">Nothing yet</span> : r.invoiceIds.length === 1 ? numberOf(r.invoiceIds[0]) : plural(r.invoiceIds.length, 'invoice')}</Td>
                  <Td num align="right">
                    {r.onAccount > 0 ? <Pill tone="warn">{fmtMoney(r.onAccount, r.receipt.currency)} on account</Pill> : <span className="text-ink3">All allocated</span>}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination {...pg.props} noun="receipts" />
        </Card>
      )}

      {q.get('receipt') ? <ReceiptDrawer id={q.get('receipt')} onClose={() => q.set({ receipt: null })} /> : null}
      {mayRecord ? <ReceiptDialog open={recording} onOpenChange={setRecording} clientId={client?.id ?? null} /> : null}
    </>
  );
}

// ---------------------------------------------------------------- a client's statement

interface Entry {
  key: string;
  date: ISODate;
  /** Invoices before receipts on the same day. */
  order: number;
  label: string;
  sub: string;
  to: string;
  charge: number;
  credit: number;
}

function statementOf(v: View, clientId: ID, currency: Currency): { entries: Array<Entry & { balance: number }>; owed: number; onAccount: number; cancelled: number } {
  const invoices = v.invoices.filter((i) => i.clientId === clientId && i.currency === currency);
  const receipts = v.receipts.filter((r) => r.clientId === clientId && r.currency === currency);
  const entries: Entry[] = [];
  const dues: number[] = [];
  for (const inv of invoices) {
    if (inv.status !== 'approved' || !inv.invoiceDate) continue;
    const info = invoiceInfo(v, inv);
    dues.push(info.due);
    entries.push({ key: inv.id, date: inv.invoiceDate, order: 0, label: `Invoice ${inv.number ?? ''}`, sub: inv.period ? fmtMonth(inv.period) : (inv.items[0]?.description ?? ''), to: `/clients/invoices/${inv.id}`, charge: info.totals.total, credit: 0 });
  }
  const mine = new Set(invoices.map((i) => i.id));
  for (const a of v.allocations) {
    if (!(a.tds > 0) || !mine.has(a.invoiceId)) continue;
    const inv = invoices.find((i) => i.id === a.invoiceId);
    entries.push({ key: `tds_${a.id}`, date: a.appliedOn, order: 2, label: 'TDS deducted by the client', sub: inv?.number ? `Against ${inv.number}` : '', to: `/clients/invoices/${a.invoiceId}`, charge: 0, credit: a.tds });
  }
  const left: number[] = [];
  for (const r of receipts) {
    left.push(receiptRow(v, r).onAccount);
    entries.push({ key: r.id, date: r.receivedOn, order: 1, label: `Receipt · ${METHOD_LABEL[r.method]}`, sub: r.reference, to: `${BASE}?client=${clientId}&receipt=${r.id}`, charge: 0, credit: r.amount });
  }
  entries.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.key.localeCompare(b.key));
  let balance = 0;
  const running = entries.map((e) => {
    balance = round2(balance + e.charge - e.credit);
    return { ...e, balance };
  });
  return { entries: running, owed: sum(dues), onAccount: sum(left), cancelled: invoices.filter((i) => i.status === 'cancelled').length };
}

function balanceWords(balance: number, currency: Currency): string {
  if (balance > 0) return `${fmtMoney(balance, currency)} owed`;
  if (balance < 0) return `${fmtMoney(-balance, currency)} in credit`;
  return 'Settled';
}

/** Every approved invoice and every receipt of one client, oldest first, with what was owed after each. One table per currency. */
function Statement({ clientId }: { clientId: ID }) {
  const v = useView();
  const client = v.client(clientId);
  const currencies = useMemo(() => {
    const set = new Set<Currency>();
    for (const i of v.invoices) if (i.clientId === clientId && i.status === 'approved') set.add(i.currency);
    for (const r of v.receipts) if (r.clientId === clientId) set.add(r.currency);
    return (Object.keys(CURRENCIES) as Currency[]).filter((c) => set.has(c));
  }, [v, clientId]);
  if (!client) return null;
  if (currencies.length === 0) {
    return (
      <Card>
        <CardHeader title={`Statement: ${client.name}`} sub="Nothing has been invoiced to this client or received from them yet." />
      </Card>
    );
  }
  return (
    <>
      {currencies.map((currency) => {
        const s = statementOf(v, clientId, currency);
        const closing = s.entries.length ? s.entries[s.entries.length - 1].balance : 0;
        return (
          <Card key={currency} pad={false} aria-label={`Statement in ${currency}`}>
            <CardHeader
              className="px-[18px] pt-[18px]"
              title={`Statement: ${client.name}${currencies.length > 1 ? ` · ${currency}` : ''}`}
              sub={`Approved invoices by their date, receipts by the day the money arrived.${s.cancelled ? ` ${plural(s.cancelled, 'cancelled invoice')} not counted.` : ''}`}
              action={<Pill tone={closing > 0 ? 'warn' : closing < 0 ? 'info' : 'ok'}>Balance: {balanceWords(closing, currency)}</Pill>}
            />
            <div className="max-h-[420px] overflow-y-auto">
              <Table>
                <THead>
                  <tr>
                    <Th width={120}>Date</Th>
                    <Th>Entry</Th>
                    <Th width={140} align="right">
                      Invoiced
                    </Th>
                    <Th width={140} align="right">
                      Received
                    </Th>
                    <Th width={170} align="right">
                      Balance after
                    </Th>
                  </tr>
                </THead>
                <TBody>
                  {s.entries.map((e) => (
                    <Tr key={e.key}>
                      <Td num>{fmtDate(e.date)}</Td>
                      <Td>
                        <Link to={e.to} className={linkClass({})}>
                          {e.label}
                        </Link>
                        {e.sub ? <span className="text-ink3"> · {e.sub}</span> : null}
                      </Td>
                      <Td num align="right">
                        {e.charge ? fmtMoney(e.charge, currency) : ''}
                      </Td>
                      <Td num align="right">
                        {e.credit ? fmtMoney(e.credit, currency) : ''}
                      </Td>
                      <Td num align="right">
                        {balanceWords(e.balance, currency)}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-line px-[18px] py-3 text-sm text-ink2">
              <span>
                Still owed on invoices: <b className="num font-semibold text-ink">{fmtMoney(s.owed, currency)}</b>
              </span>
              <span>
                On account, not yet set against an invoice: <b className="num font-semibold text-ink">{fmtMoney(s.onAccount, currency)}</b>
              </span>
            </div>
          </Card>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------- one receipt

function ReceiptDrawer({ id, onClose }: { id: ID; onClose: () => void }) {
  const v = useView();
  const now = useNow(60_000);
  const run = useAct();
  const receipt = v.receipts.find((r) => r.id === id);
  const [edits, setEdits] = useState<Record<ID, { amount: number | null; tds: number | null }>>({});
  const mayRecord = v.can('receipts.record');

  if (!receipt) {
    return (
      <Drawer open onOpenChange={(o) => !o && onClose()} title="Receipt">
        <EmptyState compact title="This receipt is not here" body="It may have been deleted, or it is not one you can open." />
      </Drawer>
    );
  }
  return <ReceiptBody receipt={receipt} onClose={onClose} now={now} run={run} edits={edits} setEdits={setEdits} mayRecord={mayRecord} />;
}

function ReceiptBody({
  receipt,
  onClose,
  now,
  run,
  edits,
  setEdits,
  mayRecord,
}: {
  receipt: Receipt;
  onClose: () => void;
  now: string;
  run: ReturnType<typeof useAct>;
  edits: Record<ID, { amount: number | null; tds: number | null }>;
  setEdits: (e: Record<ID, { amount: number | null; tds: number | null }>) => void;
  mayRecord: boolean;
}) {
  const v = useView();
  const row = receiptRow(v, receipt);
  const cur = receipt.currency;
  const allocations = v.allocations.filter((a) => a.receiptId === receipt.id);
  const open = openInvoicesOf(v.invoices.filter((i) => i.clientId === receipt.clientId && i.currency === cur).map((i) => invoiceInfo(v, i)));
  const base = v.tenant.baseCurrency;

  const unallocate = async (allocationId: ID, amount: number, number: string) => {
    if (!(await confirm({ title: 'Remove this allocation?', body: `${fmtMoney(amount, cur)} goes back on the client’s account, and ${number} is owed that much again.`, confirmLabel: 'Remove allocation', danger: true }))) return;
    await run(() => removeAllocation(allocationId), 'Allocation removed');
  };
  const remove = async () => {
    const reason = await promptText({
      title: 'Delete this receipt?',
      label: 'Why it is being deleted',
      body: allocations.length ? `Its ${plural(allocations.length, 'allocation')} go with it: the invoices it settled are owed again. The reason is kept in the audit trail.` : 'The reason is kept in the audit trail.',
      required: true,
      multiline: true,
      confirmLabel: 'Delete receipt',
      danger: true,
    });
    if (reason == null) return;
    if (await run(() => deleteReceipt(receipt.id, reason), 'Receipt deleted')) onClose();
  };

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${fmtMoney(receipt.amount, cur)} from ${row.clientName}`}
      sub={`Received ${fmtDate(receipt.receivedOn)} · ${METHOD_LABEL[receipt.method]}`}
      width={520}
      headerRight={row.onAccount > 0 ? <Pill tone="warn">{fmtMoney(row.onAccount, cur)} on account</Pill> : <Pill tone="ok">All allocated</Pill>}
      footer={
        mayRecord ? (
          <Button variant="danger" icon={Trash2} onClick={remove} loading={run.pending}>
            Delete receipt
          </Button>
        ) : undefined
      }
    >
      <DL
        items={[
          { label: 'Client', value: <Link to={`/clients/${receipt.clientId}`} className={linkClass({})}>{row.clientName}</Link> },
          { label: 'Received on', value: fmtDate(receipt.receivedOn) },
          { label: 'Amount', value: <span className="num">{fmtMoney(receipt.amount, cur)}</span> },
          { label: 'Mode', value: METHOD_LABEL[receipt.method] },
          { label: 'Reference', value: receipt.reference || 'None' },
          cur !== base ? { label: `In ${base}, at the rate on the day`, value: <span className="num">{`${fmtMoney(round2(receipt.amount * receipt.fxRate), base)} (1 ${cur} = ${fmtMoney(receipt.fxRate, base)})`}</span> } : null,
          { label: 'Recorded', value: `${receipt.recordedBy ? `${v.name(receipt.recordedBy)} · ` : ''}${fmtStamp(receipt.at, v.tz, now)}` },
          receipt.note ? { label: 'Note', value: receipt.note, wide: true } : null,
        ]}
      />

      <section aria-label="What it settled">
        <SectionLabel>What it settled</SectionLabel>
        {allocations.length === 0 ? (
          <p className="mt-2 text-sm text-ink3">Nothing yet. The whole amount is on the client’s account.</p>
        ) : (
          <ul className="mt-2 flex flex-col divide-y divide-line rounded-kcard border border-line">
            {allocations.map((a) => {
              const inv = v.invoices.find((i) => i.id === a.invoiceId);
              const number = inv?.number ?? 'an invoice';
              return (
                <li key={a.id} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <Link to={`/clients/invoices/${a.invoiceId}`} className={linkClass({ className: 'num font-medium' })}>
                      {number}
                    </Link>
                    <div className="text-xs text-ink3">{a.tds > 0 ? `plus ${fmtMoney(a.tds, cur)} TDS credited` : 'no TDS'}</div>
                  </div>
                  <span className="num font-medium">{fmtMoney(a.amount, cur)}</span>
                  {mayRecord ? <IconButton icon={X} label={`Remove the allocation to ${number}`} variant="ghost" size="xs" onClick={() => void unallocate(a.id, a.amount, number)} /> : null}
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-2 text-sm text-ink2">
          Set against invoices <b className="num font-semibold text-ink">{fmtMoney(row.allocated, cur)}</b> · on account <b className="num font-semibold text-ink">{fmtMoney(row.onAccount, cur)}</b>
        </p>
      </section>

      {mayRecord && row.onAccount > 0 ? (
        <section aria-label="Allocate what is on account">
          <SectionLabel>Allocate what is on account</SectionLabel>
          {open.length === 0 ? (
            <p className="mt-2 text-sm text-ink3">
              {row.clientName} has no open invoice in {cur}. The money waits on their account until one is approved.
            </p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {open.map((info) => {
                const inv = info.invoice;
                const e = edits[inv.id] ?? { amount: Math.min(row.onAccount, info.due), tds: null };
                const a = { amount: e.amount ?? 0, tds: e.tds ?? 0 };
                const problem = allocationProblem(a, receipt, inv, v.allocations);
                const typed = a.amount > 0 || a.tds > 0;
                return (
                  <li key={inv.id} className="rounded-kcard border border-line px-3 py-2">
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="num font-medium">{inv.number}</div>
                        <div className="text-xs text-ink3">
                          {fmtMoney(info.due, cur)} still owed{inv.invoiceDate ? ` · dated ${fmtDate(inv.invoiceDate)}` : ''}
                        </div>
                      </div>
                      <MoneyInput aria-label={`Amount to allocate to ${inv.number}`} className="w-[128px]" value={e.amount} onChange={(n) => setEdits({ ...edits, [inv.id]: { ...e, amount: n } })} currency={cur} invalid={typed && !!problem} />
                      <MoneyInput aria-label={`TDS to credit on ${inv.number}`} className="w-[104px]" placeholder="TDS" value={e.tds} onChange={(n) => setEdits({ ...edits, [inv.id]: { ...e, tds: n } })} currency={cur} />
                      <Button
                        size="sm"
                        variant="dark"
                        disabled={!!problem}
                        loading={run.pending}
                        aria-label={`Allocate to ${inv.number}`}
                        onClick={async () => {
                          if (await run(() => allocateReceipt(receipt.id, { invoiceId: inv.id, amount: a.amount, tds: a.tds }), `Allocated to ${inv.number}`)) setEdits({});
                        }}
                      >
                        Allocate
                      </Button>
                    </div>
                    {problem ? (
                      <div role="alert" className="mt-1 text-xs font-medium text-action-ink">
                        {problem}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}
    </Drawer>
  );
}
