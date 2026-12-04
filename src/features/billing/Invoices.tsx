/**
 * Invoices, mounted at /clients/invoices/*.
 *
 *   /                 the list: drafts, due, overdue, paid, cancelled; what is owed and how old it is
 *   /new?clientId=    a new draft
 *   /:id              the invoice as a document, with its actions
 *   /:id/edit         the editor, for a draft only
 *
 * A draft has no number and counts nowhere. Approving dates and numbers it and freezes it:
 * after that it is cancelled, never edited. Money billed is read by the invoice's date.
 */
import { useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Ban, CalendarClock, CheckCheck, Download, Ellipsis, HandCoins, Pencil, Plus, Printer, ReceiptText, SkipForward, Trash2, Undo2 } from 'lucide-react';
import { useAct, useNow, useView } from '@/data';
import { approveInvoice, cancelInvoice, createInvoice, deleteInvoice, draftRetainerInvoices, skipInvoice, updateInvoice } from '@/data/actions';
import { invoiceInfo } from '@/data/select';
import { canEditInvoice } from '@/domain/access';
import { AGE_BUCKETS, docTotals, type AgeBucket } from '@/domain/billing';
import type { Client, Invoice } from '@/domain/types';
import { fmtDate, fmtMonth, isMonthKey, plural, type ISODate } from '@/lib/dates';
import { byCurrency, CURRENCIES, fmtMoney, fmtPlain, sum, toBase, type Currency } from '@/lib/money';
import { cn, downloadCSV, toCSV } from '@/lib/util';
import { fmtStamp } from '@/lib/when';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import {
  Banner,
  Button,
  buttonClass,
  Card,
  CardHeader,
  Combobox,
  confirm,
  DateInput,
  Dialog,
  DL,
  EmptyState,
  Field,
  FilterChip,
  IconButton,
  linkClass,
  Menu,
  NoAccess,
  NumberInput,
  PageHeader,
  Pagination,
  Pill,
  promptText,
  SearchInput,
  Segmented,
  Spacer,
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
import { approvalPreview, billsWithGst, gstSuggestion, invoiceStateWords, itemInputs, linesFrom, METHOD_LABEL, newLine, ORIGIN_LABEL, partyOfClient, retainerDrafts, SERIES_LABEL, stateName, type DocDraft } from './doc';
import { DocForm } from './DocForm';
import { DocSheet } from './DocSheet';
import { filterInvoices, INVOICE_TABS, type InvoiceRow, type InvoiceTab } from './filter';
import { MoneyList, NotHere, printNow, RangeFilter, useDocTitle } from './parts';
import { ReceiptDialog } from './ReceiptDialog';

const BASE = '/clients/invoices';

export default function Invoices() {
  const v = useView();
  if (!v.can('invoices.view')) {
    return (
      <>
        <PageHeader title="Invoices" />
        <NoAccess what="invoices" />
      </>
    );
  }
  return (
    <Routes>
      <Route index element={<InvoiceList />} />
      <Route path="new" element={<InvoiceNew />} />
      <Route path=":id" element={<InvoiceView />} />
      <Route path=":id/edit" element={<InvoiceEdit />} />
      <Route path="*" element={<Navigate to={BASE} replace />} />
    </Routes>
  );
}

/** The tab a `state` in the URL stands for, in the words this page uses. Other pages link with theirs. */
function tabOf(state: string): string {
  if (!state) return 'all';
  if (state === 'drafts') return 'draft';
  if (state === 'unpaid' || state === 'part_paid') return 'due';
  if (state === 'skipped') return 'cancelled';
  return state;
}

const describe = (inv: Invoice): string => (inv.period ? fmtMonth(inv.period) : (inv.items[0]?.description ?? ''));

// ---------------------------------------------------------------- the list

function InvoiceList() {
  const v = useView();
  const q = useQuery();
  const navigate = useNavigate();
  const [recording, setRecording] = useState(false);
  const mayWrite = v.can('invoices.edit');
  const mayRecord = v.can('receipts.record');
  const base = v.tenant.baseCurrency;

  const rows = useMemo(() => filterInvoices(v, q.params), [v, q.params]);
  const all = useMemo(() => filterInvoices(v, q.params, { ignoreState: true }), [v, q.params]);
  /** What is owed, whatever tab or age is on show: the figures above the list answer "how much, how old". */
  const owed = useMemo(() => {
    const p = new URLSearchParams(q.params);
    p.delete('age');
    return filterInvoices(v, p, { ignoreState: true }).filter((r) => r.due > 0);
  }, [v, q.params]);

  const count = (t: InvoiceTab) => all.filter((r) => r.tab === t).length;
  const owedBy = byCurrency(owed.map((r) => ({ amount: r.due, currency: r.invoice.currency })));
  const overdueBy = byCurrency(owed.filter((r) => r.state === 'overdue').map((r) => ({ amount: r.due, currency: r.invoice.currency })));
  const owedInBase = sum(owed.map((r) => toBase(r.due, r.invoice.currency, base, v.tenant.fxRates)));

  const clients = useMemo(() => {
    const ids = new Set(v.invoices.map((i) => i.clientId));
    return [...ids].map((id) => v.clientLabel(id)).filter((c) => c != null).map((c) => ({ value: c!.id, label: c!.name, avatar: true, tone: c!.tone })).sort((a, b) => a.label.localeCompare(b.label));
  }, [v]);

  const { sorted, sort, onSort } = useSort(
    rows,
    {
      number: (r) => r.invoice.number,
      client: (r) => r.clientName,
      date: (r) => r.listedOn,
      due: (r) => r.invoice.dueDate,
      state: (r) => INVOICE_TABS.findIndex((t) => t.key === r.tab),
      total: (r) => r.totals.total * (r.invoice.status === 'approved' ? r.invoice.fxRate : 1),
      balance: (r) => r.dueBase,
    },
    null,
  );
  const pg = usePaged(sorted, 25);
  const age = q.get('age') as AgeBucket | '';
  const month = q.get('month');
  const filtered = q.activeCount() > 0;

  const exportCsv = () => {
    downloadCSV(
      `invoices-${v.today}`,
      toCSV(
        sorted.map((r) => ({
          Number: r.invoice.number ?? '',
          Client: r.clientName,
          Series: SERIES_LABEL[r.invoice.series],
          Origin: ORIGIN_LABEL[r.invoice.origin],
          Period: r.invoice.period ?? '',
          'Invoice date': r.invoice.invoiceDate ?? '',
          'Due date': r.invoice.dueDate ?? '',
          State: invoiceStateWords(r.state, r.invoice, r.daysOverdue, v.today).label,
          Currency: r.invoice.currency,
          'Taxable value': fmtPlain(r.totals.taxable),
          CGST: fmtPlain(r.totals.cgst),
          SGST: fmtPlain(r.totals.sgst),
          IGST: fmtPlain(r.totals.igst),
          Reimbursements: fmtPlain(r.totals.reimbursements),
          Total: fmtPlain(r.totals.total),
          Received: fmtPlain(r.credited),
          Balance: fmtPlain(r.due),
        })),
        ['Number', 'Client', 'Series', 'Origin', 'Period', 'Invoice date', 'Due date', 'State', 'Currency', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Reimbursements', 'Total', 'Received', 'Balance'],
      ),
    );
  };

  return (
    <>
      <PageHeader
        title="Invoices"
        sub={`${plural(v.invoices.filter((i) => i.status === 'approved').length, 'invoice')} raised · ${plural(v.invoices.filter((i) => i.status === 'draft').length, 'draft')} waiting for approval`}
        actions={
          <>
            {mayRecord ? (
              <Button icon={HandCoins} onClick={() => setRecording(true)}>
                Record receipt
              </Button>
            ) : null}
            {mayWrite ? (
              <Button variant="primary" icon={Plus} onClick={() => navigate(`${BASE}/new${q.get('client') ? `?clientId=${q.get('client')}` : ''}`)}>
                New invoice
              </Button>
            ) : null}
          </>
        }
      />

      <Card aria-label="What is owed">
        <div className="flex flex-wrap items-end gap-x-10 gap-y-2">
          <div>
            <div className="text-sm text-ink2">Owed now, on {plural(owed.length, 'invoice')}</div>
            <div className="text-2xl font-bold" data-testid="owed-total">
              <MoneyList rows={owedBy} empty="Nothing is owed" />
            </div>
          </div>
          <div>
            <div className="text-sm text-ink2">Of that, overdue</div>
            <div className={cn('text-lg font-semibold', overdueBy.length ? 'text-action-ink' : 'text-ink3')} data-testid="overdue-total">
              <MoneyList rows={overdueBy} empty="None" />
            </div>
          </div>
          {owedBy.length > 1 ? (
            <div className="text-sm text-ink2">
              All together about <b className="num font-semibold text-ink">{fmtMoney(owedInBase, base)}</b> in {CURRENCIES[base].symbol.trim()} at today’s rate
            </div>
          ) : null}
        </div>
        {owedBy.map(({ currency }) => (
          <AgeStrip key={currency} currency={currency} rows={owed.filter((r) => r.invoice.currency === currency)} many={owedBy.length > 1} active={age && (!q.get('currency') || q.get('currency') === currency) ? age : ''} onPick={(bucket) => q.set(age === bucket && (!q.get('currency') || q.get('currency') === currency) ? { age: null } : { age: bucket, currency: owedBy.length > 1 ? currency : q.get('currency') || null, state: null })} />
        ))}
      </Card>

      {v.scope('invoices.edit') === 'all' ? <RetainerPanel /> : null}

      <Segmented<string>
        aria-label="State"
        value={tabOf(q.get('state'))}
        onChange={(t) => q.set({ state: t === 'all' ? null : t })}
        options={[{ value: 'all', label: 'All', count: all.length }, ...INVOICE_TABS.map((t) => ({ value: t.key as string, label: t.label, count: count(t.key) }))]}
        className="self-start"
      />

      <Toolbar>
        <SearchInput value={q.get('q')} onChange={(text) => q.set({ q: text })} placeholder="Search number or client" />
        <Combobox variant="chip" label="Client" value={q.get('client') || null} onChange={(id) => q.set({ client: id })} options={clients} clearable />
        <Combobox
          variant="chip"
          label="Series"
          value={q.get('series') || null}
          onChange={(s) => q.set({ series: s })}
          options={[
            { value: 'gst', label: SERIES_LABEL.gst },
            { value: 'non_gst', label: SERIES_LABEL.non_gst },
          ]}
          clearable
        />
        {v.tenant.currencies.length > 1 ? (
          <Combobox variant="chip" label="Currency" value={q.get('currency') || null} onChange={(c) => q.set({ currency: c })} options={v.tenant.currencies.map((c) => ({ value: c, label: `${CURRENCIES[c].name} (${CURRENCIES[c].symbol.trim()})` }))} clearable />
        ) : null}
        {isMonthKey(month) ? <FilterChip label="Month" value={fmtMonth(month)} onClear={() => q.set({ month: null })} /> : null}
        {age ? <FilterChip label="Age" value={AGE_BUCKETS.find((b) => b.key === age)?.label ?? age} onClear={() => q.set({ age: null })} /> : null}
        <RangeFilter label="Dated" />
        {filtered ? (
          <Button variant="ghost" size="sm" onClick={() => q.clear()}>
            Clear filters
          </Button>
        ) : null}
        <Spacer />
        <SaveViewButton suggestedName="Invoices" />
        {v.can('data.export') ? <IconButton icon={Download} label="Export these invoices as CSV" size="sm" onClick={exportCsv} disabled={!sorted.length} /> : null}
      </Toolbar>

      {sorted.length === 0 ? (
        <EmptyState
          icon={ReceiptText}
          title={v.invoices.length === 0 ? 'No invoices yet' : 'No invoices match these filters'}
          body={v.invoices.length === 0 ? (mayWrite ? 'Draft one for a client, or let the retainers draft theirs on each billing day.' : 'Invoices of the clients you look after appear here.') : 'Take a filter off, or choose another tab.'}
          action={
            v.invoices.length === 0 ? (
              mayWrite ? (
                <Button variant="primary" icon={Plus} onClick={() => navigate(`${BASE}/new`)}>
                  New invoice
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
                <Th sortKey="number" sort={sort} onSort={onSort} width={140}>
                  Number
                </Th>
                <Th sortKey="client" sort={sort} onSort={onSort}>
                  Client
                </Th>
                <Th width={190}>For</Th>
                <Th sortKey="date" sort={sort} onSort={onSort} width={112}>
                  Dated
                </Th>
                <Th sortKey="due" sort={sort} onSort={onSort} width={112}>
                  Due
                </Th>
                <Th sortKey="state" sort={sort} onSort={onSort} width={170}>
                  State
                </Th>
                <Th sortKey="total" sort={sort} onSort={onSort} width={128} align="right">
                  Total
                </Th>
                <Th sortKey="balance" sort={sort} onSort={onSort} width={128} align="right">
                  Balance
                </Th>
              </tr>
            </THead>
            <TBody>
              {pg.rows.map((r) => (
                <InvoiceLine key={r.invoice.id} row={r} today={v.today} onOpen={() => navigate(`${BASE}/${r.invoice.id}`)} tone={v.clientLabel(r.invoice.clientId)?.tone} />
              ))}
            </TBody>
          </Table>
          <Pagination {...pg.props} noun="invoices" />
        </Card>
      )}

      {mayRecord ? <ReceiptDialog open={recording} onOpenChange={setRecording} clientId={v.client(q.get('client'))?.id ?? null} /> : null}
    </>
  );
}

function InvoiceLine({ row: r, today, onOpen, tone }: { row: InvoiceRow; today: ISODate; onOpen: () => void; tone: ComponentProps<typeof Who>['tone'] }) {
  const inv = r.invoice;
  const words = invoiceStateWords(r.state, inv, r.daysOverdue, today);
  return (
    <Tr onClick={onOpen}>
      <Td num>
        <Link to={`${BASE}/${inv.id}`} className={linkClass({})}>
          {inv.number ?? 'Not numbered'}
        </Link>
      </Td>
      <Td>
        <Who name={r.clientName} shape="square" tone={tone} />
      </Td>
      <Td>
        {describe(inv)}
        {inv.origin !== 'retainer' ? <span className="text-ink3"> · {ORIGIN_LABEL[inv.origin]}</span> : null}
      </Td>
      <Td num>{inv.invoiceDate ? fmtDate(inv.invoiceDate) : <span className="text-ink3">On approval</span>}</Td>
      <Td num>{inv.dueDate ? fmtDate(inv.dueDate) : <span className="text-ink3">—</span>}</Td>
      <Td>
        <Pill tone={words.tone} dot>
          {words.label}
        </Pill>
      </Td>
      <Td num align="right">
        {fmtMoney(r.totals.total, inv.currency)}
      </Td>
      <Td num align="right">
        {inv.status === 'approved' ? r.due > 0 ? fmtMoney(r.due, inv.currency) : <span className="text-ink3">Nil</span> : <span className="text-ink3">—</span>}
      </Td>
    </Tr>
  );
}

/** What is owed in one currency, by how long past its due date: the buckets of `AGE_BUCKETS`. A cell filters the list. */
function AgeStrip({ currency, rows, many, active, onPick }: { currency: Currency; rows: InvoiceRow[]; many: boolean; active: AgeBucket | ''; onPick: (bucket: AgeBucket) => void }) {
  return (
    <div className="mt-3" role="group" aria-label={`Ageing in ${currency}`}>
      {many ? <div className="mb-1 text-xs font-medium text-ink3">{CURRENCIES[currency].name}</div> : null}
      <div className="grid grid-cols-5 gap-2">
        {AGE_BUCKETS.map((b) => {
          const mine = rows.filter((r) => r.age === b.key);
          const amount = sum(mine.map((r) => r.due));
          const on = active === b.key;
          return (
            <button
              key={b.key}
              type="button"
              aria-pressed={on}
              aria-label={`${b.label}: ${fmtMoney(amount, currency)}, ${plural(mine.length, 'invoice')}`}
              onClick={() => onPick(b.key)}
              className={cn('ui-press rounded-kcard border px-3 py-2 text-left', on ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:bg-bg', !mine.length && !on && 'text-ink3')}
            >
              <div className={cn('text-xs', on ? 'text-white/80' : 'text-ink2')}>{b.label}</div>
              <div className={cn('num text-md font-semibold', !on && b.key !== 'not_due' && mine.length > 0 && 'text-action-ink')}>{fmtMoney(amount, currency)}</div>
              <div className={cn('text-xs', on ? 'text-white/70' : 'text-ink3')}>{plural(mine.length, 'invoice')}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Retainer months that should have an invoice by today and do not. Drafting is safe to run twice: a month never gets a second row. */
function RetainerPanel() {
  const v = useView();
  const run = useAct();
  const plan = useMemo(() => retainerDrafts(v), [v]);
  // Without every invoice in view, what is missing cannot be listed here: the action still knows.
  const seesAll = v.scope('invoices.view') === 'all';
  const showMoney = v.can('clients.money');
  const draft = () => run(() => draftRetainerInvoices(), (made) => (made ? `${plural(made, 'retainer invoice')} drafted` : 'Nothing to draft: every month that is due already has its invoice'));

  return (
    <Card aria-label="Retainer invoices to draft">
      <CardHeader
        title="Retainer invoices to draft"
        sub="One draft for each retainer and each month it is billed for, at the retainer’s amount. A month is drafted once and never twice."
        action={
          seesAll && plan.due.length ? (
            <Button variant="dark" size="sm" icon={CalendarClock} onClick={draft} loading={run.pending}>
              Draft {plural(plan.due.length, 'invoice')}
            </Button>
          ) : (
            <Button size="sm" icon={CalendarClock} onClick={draft} loading={run.pending}>
              Check again
            </Button>
          )
        }
      />
      {seesAll ? (
        plan.due.length ? (
          <ul className="mt-3 flex flex-col divide-y divide-line rounded-kcard border border-line">
            {plan.due.map((d) => (
              <li key={`${d.retainerId}:${d.period}`} className="flex items-center gap-3 px-3 py-2 text-base">
                <span className="min-w-0 flex-1 truncate font-medium">{d.clientName}</span>
                <span className="text-ink2">{fmtMonth(d.period)}</span>
                {showMoney ? <span className="num w-[110px] text-right">{fmtMoney(d.amount, d.currency)}</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-ink2">Every retainer month due by today has its invoice. Drafts are made on each billing day; they wait under Drafts for approval.</p>
        )
      ) : (
        <p className="mt-2 text-sm text-ink2">Checks every retainer and drafts whatever month is due and missing.</p>
      )}
      {plan.notes.length ? (
        <ul className="mt-3 flex flex-col gap-1 text-sm text-ink2">
          {plan.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------- one invoice

function InvoiceView() {
  const { id = '' } = useParams();
  const v = useView();
  const now = useNow(60_000);
  const run = useAct();
  const navigate = useNavigate();
  const [approving, setApproving] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const inv = v.invoices.find((x) => x.id === id);
  useDocTitle(inv ? `${inv.number ?? 'Draft invoice'} · ${inv.party.company || inv.party.name}` : null);
  if (!inv) return <NotHere title="Invoice" what="invoice" backTo={BASE} backLabel="All invoices" />;

  const info = invoiceInfo(v, inv);
  const client = v.client(inv.clientId);
  const mayEdit = canEditInvoice(v.access, inv);
  const mayApprove = v.can('invoices.approve');
  const mayRecord = v.can('receipts.record');
  const words = invoiceStateWords(info.state, inv, info.daysOverdue, v.today);
  const allocations = v.allocations.filter((a) => a.invoiceId === inv.id);
  const b = v.tenant.settings.billing;
  const base = v.tenant.baseCurrency;
  const cur = inv.currency;
  const who = inv.party.company || inv.party.name;
  const quote = inv.quotationId ? v.quotations.find((x) => x.id === inv.quotationId) : undefined;
  const tdsCredited = sum(allocations.map((a) => a.tds));

  const skip = async () => {
    const reason = await promptText({ title: `Skip ${inv.period ? fmtMonth(inv.period) : 'this month'} for ${who}?`, label: 'Why it is not being billed', body: 'The month is kept as skipped, so it is not drafted again. It can be brought back.', multiline: true, confirmLabel: 'Skip this month' });
    if (reason == null) return;
    await run(() => skipInvoice(inv.id, true, reason), 'Skipped');
  };
  const unskip = () => run(() => skipInvoice(inv.id, false), 'Brought back as a draft');
  const cancel = async () => {
    const reason = await promptText({
      title: `Cancel invoice ${inv.number}?`,
      label: 'Why it is being cancelled',
      body: info.credited > 0 ? `${fmtMoney(info.credited, cur)} has been received against this invoice. It cannot be cancelled until those allocations are removed from their receipts.` : 'It keeps its number, so the series has no gap, and it stops being owed. This cannot be undone.',
      required: true,
      multiline: true,
      confirmLabel: 'Cancel invoice',
      danger: true,
    });
    if (reason == null) return;
    await run(() => cancelInvoice(inv.id, reason), (r) => `Invoice ${r.number} cancelled`);
  };
  const remove = async () => {
    if (!(await confirm({ title: 'Delete this draft?', body: 'It has no number and has not been sent to anyone. This cannot be undone.', confirmLabel: 'Delete draft', danger: true }))) return;
    if (await run(() => deleteInvoice(inv.id), 'Draft deleted')) navigate(BASE);
  };

  let primary: ReactNode = null;
  if (inv.status === 'draft' && mayApprove) {
    primary = (
      <Button variant="primary" icon={CheckCheck} onClick={() => setApproving(true)}>
        Approve
      </Button>
    );
  } else if (inv.status === 'approved' && info.due > 0 && mayRecord) {
    primary = (
      <Button variant="primary" icon={HandCoins} onClick={() => setReceiving(true)}>
        Record receipt
      </Button>
    );
  }

  const menu = [
    inv.status === 'draft' && inv.origin === 'retainer' && mayApprove && { label: 'Skip this month', icon: SkipForward, onSelect: () => void skip() },
    inv.status === 'draft' && inv.origin !== 'retainer' && mayEdit && { label: 'Delete draft', icon: Trash2, danger: true, onSelect: () => void remove() },
    inv.status === 'approved' && mayApprove && { label: 'Cancel invoice', icon: Ban, danger: true, onSelect: () => void cancel() },
  ].filter((x) => !!x);

  return (
    <>
      <PageHeader
        title={inv.number ?? 'Draft invoice'}
        sub={`${who} · ${words.label}`}
        actions={
          <>
            <Button icon={Printer} onClick={printNow}>
              Print
            </Button>
            {inv.status === 'draft' && mayEdit ? (
              <Button icon={Pencil} onClick={() => navigate(`${BASE}/${inv.id}/edit`)}>
                Edit
              </Button>
            ) : null}
            {inv.status === 'skipped' && mayApprove ? (
              <Button icon={Undo2} onClick={unskip} loading={run.pending}>
                Bring back as a draft
              </Button>
            ) : null}
            {primary}
            {menu.length ? <Menu trigger={<IconButton icon={Ellipsis} label="More actions" />} items={menu} /> : null}
          </>
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-4">
        <DocSheet
          title={inv.gstMode === 'none' ? 'Invoice' : 'Tax invoice'}
          from={v.tenant}
          partyLabel="Bill to"
          party={inv.party}
          meta={[
            { label: 'Number', value: inv.number ?? 'Given on approval' },
            { label: 'Date', value: inv.invoiceDate ? fmtDate(inv.invoiceDate) : 'Given on approval' },
            { label: 'Due', value: inv.dueDate ? fmtDate(inv.dueDate) : `${plural(inv.dueDays, 'day')} after the date` },
            inv.period ? { label: 'Period', value: fmtMonth(inv.period) } : null,
            inv.gstMode !== 'none' && inv.party.stateCode ? { label: 'Place of supply', value: stateName(inv.party.stateCode) } : null,
          ]}
          doc={inv}
          showSac
          payment={inv.status === 'approved' ? { received: info.credited, balance: info.due } : null}
          baseNote={
            cur !== base ? (
              inv.status === 'draft' || inv.status === 'skipped' ? (
                `Converted to ${base} at the rate on the day it is approved.`
              ) : (
                <>
                  1 {cur} = {fmtMoney(inv.fxRate, base)} on the invoice date · {fmtMoney(toBase(info.totals.total, cur, base, { [cur]: inv.fxRate }), base)} in {base}
                </>
              )
            ) : null
          }
          bank={b.bank}
          notes={inv.notes}
          terms={inv.terms}
          signatory={b.signatory}
          stamp={inv.status === 'draft' ? 'Draft · not an invoice yet' : inv.status === 'skipped' ? 'Skipped' : inv.status === 'cancelled' ? 'Cancelled' : null}
        />

        <aside className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Where it stands" action={<Pill tone={words.tone}>{words.label}</Pill>} />
            <p className="mt-2 text-sm text-ink2">
              {inv.status === 'draft' ? 'A draft has no number and no date, and counts nowhere. Approving dates and numbers it; from then on it cannot be edited.' : null}
              {inv.status === 'skipped' ? `This month is not being billed${inv.cancelReason ? `: ${inv.cancelReason}` : ''}. The row is kept so the month is not drafted again.` : null}
              {inv.status === 'cancelled' ? `Cancelled${inv.cancelledAt ? ` ${fmtStamp(inv.cancelledAt, v.tz, now)}` : ''}: ${inv.cancelReason || 'no reason given'}. It keeps its number.` : null}
              {inv.status === 'approved' ? `Approved${inv.approvedBy ? ` by ${v.name(inv.approvedBy)}` : ''}${inv.approvedAt ? ` · ${fmtStamp(inv.approvedAt, v.tz, now)}` : ''}. It is frozen: it can be cancelled with a reason, never edited.` : null}
            </p>
            {inv.status === 'draft' && !mayApprove ? <p className="mt-2 text-xs text-ink3">Someone who approves invoices dates and numbers it.</p> : null}
          </Card>

          {inv.status === 'approved' ? (
            <Card aria-label="Payments">
              <CardHeader title="Payments" sub={`${fmtMoney(info.credited, cur)} received · ${fmtMoney(info.due, cur)} still owed`} />
              {allocations.length === 0 ? (
                <p className="mt-2 text-sm text-ink3">Nothing has been received against it yet.</p>
              ) : (
                <ul className="mt-3 flex flex-col divide-y divide-line rounded-kcard border border-line">
                  {allocations.map((a) => {
                    const r = v.receipts.find((x) => x.id === a.receiptId);
                    return (
                      <li key={a.id} className="flex items-center gap-3 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <Link to={`/clients/receipts?client=${inv.clientId}&receipt=${a.receiptId}`} className={linkClass({ className: 'font-medium' })}>
                            {fmtDate(a.appliedOn)}
                          </Link>
                          <div className="truncate text-xs text-ink3">{r ? `${METHOD_LABEL[r.method]}${r.reference ? ` · ${r.reference}` : ''}` : 'Receipt'}</div>
                        </div>
                        <div className="text-right">
                          <div className="num font-medium">{fmtMoney(a.amount, cur)}</div>
                          {a.tds > 0 ? <div className="num text-xs text-ink3">+ {fmtMoney(a.tds, cur)} TDS</div> : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {tdsCredited > 0 ? <p className="mt-2 text-xs text-ink3">{fmtMoney(tdsCredited, cur)} of what was received is tax the client deducted at source, not cash.</p> : null}
            </Card>
          ) : null}

          <Card>
            <DL
              cols={1}
              items={[
                { label: 'Client', value: client ? <Link to={`/clients/${client.id}`} className={linkClass({})}>{client.name}</Link> : who },
                { label: 'Series', value: `${SERIES_LABEL[inv.series]}${inv.fy ? ` · FY ${inv.fy}` : ''}` },
                { label: 'Raised as', value: ORIGIN_LABEL[inv.origin] },
                quote ? { label: 'Quotation', value: <Link to={`/leads/quotations/${quote.id}`} className={linkClass({})}>{quote.number}</Link> } : null,
                { label: 'Drafted', value: `${inv.createdBy ? v.name(inv.createdBy) : 'By the system'} · ${fmtStamp(inv.createdAt, v.tz, now)}` },
                { label: 'Statement', value: <Link to={`/clients/receipts?client=${inv.clientId}`} className={linkClass({})}>Invoices, receipts and balance</Link> },
              ]}
            />
          </Card>
        </aside>
      </div>

      {approving ? <ApproveDialog invoice={inv} onOpenChange={setApproving} /> : null}
      {mayRecord ? <ReceiptDialog open={receiving} onOpenChange={setReceiving} clientId={inv.clientId} lockClient invoiceId={inv.id} /> : null}
    </>
  );
}

/** Approving: the date, the number it will get, and anything that would refuse it, said before the button is pressed. */
function ApproveDialog({ invoice, onOpenChange }: { invoice: Invoice; onOpenChange: (open: boolean) => void }) {
  const v = useView();
  const run = useAct();
  const [date, setDate] = useState<ISODate | ''>(v.today);
  // The next number is only knowable by someone who sees every invoice in the series.
  const seesAll = v.scope('invoices.view') === 'all';
  const p = approvalPreview(v.tenant, v.invoices, invoice, date, v.today);
  const total = docTotals(invoice).total;
  const base = v.tenant.baseCurrency;

  const approve = async () => {
    const row = await run(() => approveInvoice(invoice.id, { invoiceDate: date || undefined }), (r) => `Approved as ${r.number}`);
    if (row) onOpenChange(false);
  };

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Approve this invoice"
      description={`${invoice.party.company || invoice.party.name} · ${fmtMoney(total, invoice.currency)}`}
      onSubmit={approve}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Not yet
          </Button>
          <Button type="submit" variant="primary" loading={run.pending} disabled={!!p.problem}>
            Approve and number it
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Invoice date" required hint="Today or earlier, and not before the last invoice in its series.">
          <DateInput value={date} onChange={setDate} max={v.today} />
        </Field>
        <div className="rounded-kcard bg-bg px-4 py-3" aria-label="What approving does">
          {seesAll ? (
            <div className="text-sm text-ink2">
              It will be numbered <b className="num text-md font-semibold text-ink">{p.number}</b>
            </div>
          ) : (
            <div className="text-sm text-ink2">It takes the next number in its series when you approve.</div>
          )}
          <div className="mt-1 text-sm text-ink2">
            {SERIES_LABEL[p.series]} · financial year {p.fy} · due {fmtDate(p.dueDate)} ({plural(invoice.dueDays, 'day')})
          </div>
          {invoice.currency !== base && p.fxRate ? (
            <div className="mt-1 text-sm text-ink2">
              Fixed at today’s rate, 1 {invoice.currency} = {fmtMoney(p.fxRate, base)}: {fmtMoney(toBase(total, invoice.currency, base, v.tenant.fxRates), base)} in {base}
            </div>
          ) : null}
        </div>
        {p.problem ? (
          <Banner tone="bad" title="It cannot be approved yet">
            {p.problem}
          </Banner>
        ) : (
          <p className="text-sm text-ink2">After approval it is frozen: no edits, only Cancel with a reason. It starts being owed from its date.</p>
        )}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- writing one

function InvoiceNew() {
  const v = useView();
  const q = useQuery();
  if (!v.can('invoices.edit')) {
    return (
      <>
        <PageHeader title="New invoice" />
        <NoAccess what="drafting invoices" />
      </>
    );
  }
  const clientId = q.get('clientId');
  const client = clientId ? v.client(clientId) : undefined;
  const allowed = client ? canEditInvoice(v.access, { clientId: client.id }) : false;
  if (!client || !allowed) {
    const options = v.clients.filter((c) => !c.archivedAt && canEditInvoice(v.access, { clientId: c.id })).map((c) => ({ value: c.id, label: c.name, sub: c.city, avatar: true, tone: c.tone }));
    return (
      <>
        <PageHeader title="New invoice" sub="For a client" />
        {clientId ? (
          <Banner tone="warn" title="That client is not one you can invoice">
            Choose another below.
          </Banner>
        ) : null}
        <Card className="max-w-[560px]">
          <CardHeader title="Who is it for?" sub="An invoice is for a client. Its currency, address and tax start from theirs." />
          <Field label="Client" className="mt-3">
            <Combobox value={null} onChange={(id) => q.set({ clientId: id })} options={options} searchable placeholder="Choose a client" emptyText="No client matches" />
          </Field>
        </Card>
      </>
    );
  }
  return <InvoiceEditor key={client.id} client={client} />;
}

function InvoiceEdit() {
  const { id = '' } = useParams();
  const v = useView();
  const inv = v.invoices.find((x) => x.id === id);
  if (!inv) return <NotHere title="Invoice" what="invoice" backTo={BASE} backLabel="All invoices" />;
  const client = v.client(inv.clientId);
  if (!canEditInvoice(v.access, inv) || !client) {
    return (
      <>
        <PageHeader title="Edit invoice" />
        <NoAccess
          what="changing this invoice"
          action={
            <Link to={`${BASE}/${inv.id}`} className={buttonClass({ variant: 'dark' })}>
              Open it to read
            </Link>
          }
        />
      </>
    );
  }
  if (inv.status !== 'draft') {
    return (
      <>
        <PageHeader title={`Edit ${inv.number ?? 'invoice'}`} />
        <EmptyState
          icon={ReceiptText}
          title={inv.status === 'approved' ? 'An approved invoice is frozen' : `This invoice is ${inv.status}`}
          body={inv.status === 'approved' ? 'It cannot be edited. Cancel it with a reason and raise a new one to change it.' : 'Only a draft can be edited.'}
          action={
            <Link to={`${BASE}/${inv.id}`} className={buttonClass({ variant: 'dark' })}>
              Open it
            </Link>
          }
        />
      </>
    );
  }
  return <InvoiceEditor key={inv.id} client={client} existing={inv} />;
}

function InvoiceEditor({ client, existing }: { client: Client; existing?: Invoice }) {
  const v = useView();
  const run = useAct();
  const navigate = useNavigate();
  const b = v.tenant.settings.billing;

  const [draft, setDraft] = useState<DocDraft>(() => {
    if (existing) return { party: existing.party, currency: existing.currency, lines: linesFrom(existing.items), discount: existing.discount, gstMode: existing.gstMode, gstRate: existing.gstRate, notes: existing.notes, terms: existing.terms };
    const party = partyOfClient(client);
    const currency = v.tenant.currencies.includes(client.currency) ? client.currency : v.tenant.baseCurrency;
    return { party, currency, lines: [newLine({ sac: b.sac || null })], discount: { kind: 'none', value: 0 }, gstMode: gstSuggestion(v.tenant, party, billsWithGst(v.tenant, party, client)).mode, gstRate: b.gstRate, notes: b.notes, terms: b.terms };
  });
  const [dueDays, setDueDays] = useState<number | null>(existing?.dueDays ?? b.dueDays);
  const dueError = dueDays == null || dueDays < 0 || dueDays > 365 ? 'Days to pay is from 0 to 365.' : undefined;
  const back = existing ? `${BASE}/${existing.id}` : BASE;

  const save = async () => {
    const input = { party: draft.party, currency: draft.currency, items: itemInputs(draft.lines), discount: draft.discount, gstMode: draft.gstMode, gstRate: draft.gstRate, dueDays: dueDays ?? undefined, notes: draft.notes, terms: draft.terms };
    const row = existing ? await run(() => updateInvoice(existing.id, input), 'Draft saved') : await run(() => createInvoice({ ...input, clientId: client.id }), 'Draft saved. It has no number until it is approved.');
    if (row) navigate(`${BASE}/${row.id}`);
  };

  return (
    <>
      <PageHeader
        title={existing ? 'Edit draft invoice' : 'New invoice'}
        sub={`For ${client.name}${existing?.period ? ` · ${fmtMonth(existing.period)}` : ''}`}
        actions={
          <>
            <Button variant="ghost" onClick={() => navigate(back)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={save} loading={run.pending} disabled={!!dueError}>
              Save draft
            </Button>
          </>
        }
      />
      <DocForm kind="invoice" value={draft} onChange={setDraft} client={client}>
        <Field label="Days to pay" required error={dueError} hint="The due date is the invoice date plus these days.">
          <NumberInput value={dueDays} onChange={setDueDays} min={0} max={365} />
        </Field>
      </DocForm>
    </>
  );
}
