/**
 * Quotations, mounted at /leads/quotations/*.
 *
 *   /                 the list, filtered from the URL
 *   /new?leadId=      a new quotation for a lead        (also ?clientId=)
 *   /:id              the quotation as a document, with its actions
 *   /:id/edit         the editor
 *
 * A salesperson sees and edits their own; an account lead reads those of their clients;
 * accounts reads all. Every button here is also refused by the action behind it.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Check, Copy, Download, Ellipsis, ExternalLink, FilePlus2, FileText, MessageCircle, Pencil, Plus, Printer, Send, Trash2, X } from 'lucide-react';
import { useAct, useNow, useView, type View } from '@/data';
import { createQuote, decideQuote, deleteQuote, duplicateQuote, invoiceFromQuote, sendQuote, updateQuote } from '@/data/actions';
import { canEditInvoice, canEditQuote } from '@/domain/access';
import { docTotals } from '@/domain/billing';
import type { Client, ID, Lead, Quotation } from '@/domain/types';
import { addDays, diffDays, fmtDate, fmtDayMonth, plural, type ISODate } from '@/lib/dates';
import { byCurrency, CURRENCIES, fmtMoney, fmtPlain } from '@/lib/money';
import { downloadCSV, toCSV } from '@/lib/util';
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
  DL,
  EmptyState,
  Field,
  IconButton,
  Input,
  linkClass,
  Menu,
  NoAccess,
  PageHeader,
  Pagination,
  Pill,
  promptText,
  SearchInput,
  Segmented,
  Spacer,
  StatStrip,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Timeline,
  Toolbar,
  Tr,
  usePaged,
  useSort,
  Who,
} from '@/ui';
import { billsWithGst, gstSuggestion, itemInputs, linesFrom, newLine, partyOfClient, partyOfLead, QUOTE_STATE_LABEL, QUOTE_STATE_TONE, type DocDraft } from './doc';
import { DocForm } from './DocForm';
import { DocSheet } from './DocSheet';
import { filterQuotes, QUOTE_STATES, quoteState, type QuoteRow, type QuoteState } from './filter';
import { copyText, MoneyList, NotHere, printNow, RangeFilter, useDocTitle } from './parts';

const BASE = '/leads/quotations';

export default function Quotes() {
  const v = useView();
  if (!v.can('quotes.view')) {
    return (
      <>
        <PageHeader title="Quotations" />
        <NoAccess what="quotations" />
      </>
    );
  }
  return (
    <Routes>
      <Route index element={<QuoteList />} />
      <Route path="new" element={<QuoteNew />} />
      <Route path=":id" element={<QuoteView />} />
      <Route path=":id/edit" element={<QuoteEdit />} />
      <Route path="*" element={<Navigate to={BASE} replace />} />
    </Routes>
  );
}

/** The lead a quotation was written for, if this person may see it, and whether they may change the quotation. */
function quoteAccess(v: View, quote: Quotation): { lead: Lead | undefined; client: Client | undefined; editable: boolean } {
  const lead = quote.leadId ? v.leads.find((l) => l.id === quote.leadId) : undefined;
  const client = v.client(quote.clientId ?? lead?.clientId);
  return { lead, client, editable: canEditQuote(v.access, { clientId: quote.clientId, createdBy: quote.createdBy, leadOwnerId: lead?.ownerId }) };
}

function validityWords(q: Quotation, state: QuoteState, today: ISODate): string {
  if (state === 'expired') return `Expired ${fmtDayMonth(q.validUntil)}`;
  if (state === 'sent' || state === 'viewed') {
    const left = diffDays(q.validUntil, today);
    return left === 0 ? 'Last day today' : left <= 5 ? `${fmtDayMonth(q.validUntil)} · ${plural(left, 'day')} left` : fmtDate(q.validUntil);
  }
  return fmtDate(q.validUntil);
}

// ---------------------------------------------------------------- the list

interface ListRow extends QuoteRow {
  total: number;
  owner: string;
}

function QuoteList() {
  const v = useView();
  const q = useQuery();
  const navigate = useNavigate();
  const mayWrite = v.can('quotes.edit');

  const decorate = (r: QuoteRow): ListRow => ({ ...r, total: docTotals(r.quote).total, owner: r.quote.createdBy ? v.name(r.quote.createdBy) : '' });
  const rows = useMemo(() => filterQuotes(v, q.params).map(decorate), [v, q.params]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => filterQuotes(v, q.params, { ignoreState: true }).map(decorate), [v, q.params]); // eslint-disable-line react-hooks/exhaustive-deps

  const count = (s: QuoteState) => all.filter((r) => r.state === s).length;
  const waiting = all.filter((r) => r.state === 'sent' || r.state === 'viewed');
  const accepted = all.filter((r) => r.state === 'accepted');
  const money = (list: ListRow[]) => byCurrency(list.map((r) => ({ amount: r.total, currency: r.quote.currency })));

  const owners = useMemo(() => {
    const ids = new Set<ID>();
    for (const x of v.quotations) if (x.createdBy) ids.add(x.createdBy);
    return [...ids].map((id) => ({ value: id, label: v.name(id), avatar: true, tone: v.person(id)?.tone })).sort((a, b) => a.label.localeCompare(b.label));
  }, [v]);

  const { sorted, sort, onSort } = useSort(
    rows,
    {
      number: (r) => r.quote.number,
      party: (r) => r.partyName,
      state: (r) => QUOTE_STATES.findIndex((s) => s.key === r.state),
      total: (r) => r.total,
      date: (r) => r.quote.quoteDate,
      valid: (r) => r.quote.validUntil,
      owner: (r) => r.owner,
    },
    null,
  );
  const pg = usePaged(sorted, 25);
  const stateParam = q.get('state');
  const filtered = q.activeCount() > 0;

  const exportCsv = () => {
    downloadCSV(
      `quotations-${v.today}`,
      toCSV(
        sorted.map((r) => ({
          Number: r.quote.number,
          For: r.partyName,
          Contact: r.quote.party.name,
          State: QUOTE_STATE_LABEL[r.state],
          Dated: r.quote.quoteDate,
          'Valid until': r.quote.validUntil,
          Currency: r.quote.currency,
          Total: fmtPlain(r.total),
          Owner: r.owner,
        })),
        ['Number', 'For', 'Contact', 'State', 'Dated', 'Valid until', 'Currency', 'Total', 'Owner'],
      ),
    );
  };

  return (
    <>
      <PageHeader
        title="Quotations"
        sub={`${plural(v.quotations.length, 'quotation')} · ${waiting.length} waiting on the client`}
        actions={
          mayWrite ? (
            <Button variant="primary" icon={Plus} onClick={() => navigate(`${BASE}/new`)}>
              New quotation
            </Button>
          ) : null
        }
      />

      {v.quotations.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No quotations yet"
          body={mayWrite ? 'Write one for a lead or a client. It takes its lines from the services catalogue.' : 'Quotations written for your leads and clients appear here.'}
          action={
            mayWrite ? (
              <Button variant="primary" icon={Plus} onClick={() => navigate(`${BASE}/new`)}>
                New quotation
              </Button>
            ) : null
          }
        />
      ) : (
        <>
          <StatStrip
            items={[
              { label: 'Waiting on the client', value: <MoneyList rows={money(waiting)} empty="Nothing" />, sub: plural(waiting.length, 'quotation') },
              { label: 'Accepted', value: <MoneyList rows={money(accepted)} empty="Nothing" />, sub: plural(accepted.length, 'quotation'), tone: accepted.length ? 'ok' : undefined },
              { label: 'Drafts', value: String(count('draft')), sub: 'Not sent yet' },
              { label: 'Expired unanswered', value: String(count('expired')), sub: 'Past their validity', tone: count('expired') ? 'warn' : undefined },
            ]}
          />

          <Segmented<string>
            aria-label="State"
            value={stateParam || 'all'}
            onChange={(s) => q.set({ state: s === 'all' ? null : s })}
            options={[{ value: 'all', label: 'All', count: all.length }, ...QUOTE_STATES.map((s) => ({ value: s.key as string, label: s.label, count: count(s.key) }))]}
            className="self-start"
          />

          <Toolbar>
            <SearchInput value={q.get('q')} onChange={(text) => q.set({ q: text })} placeholder="Search number or name" />
            {owners.length > 1 ? <Combobox variant="chip" label="Owner" value={q.get('owner') === 'me' ? v.me : q.get('owner') || null} onChange={(id) => q.set({ owner: id })} options={owners} clearable /> : null}
            {v.tenant.currencies.length > 1 ? (
              <Combobox variant="chip" label="Currency" value={q.get('currency') || null} onChange={(c) => q.set({ currency: c })} options={v.tenant.currencies.map((c) => ({ value: c, label: `${CURRENCIES[c].name} (${CURRENCIES[c].symbol.trim()})` }))} clearable />
            ) : null}
            <RangeFilter label="Dated" />
            {filtered ? (
              <Button variant="ghost" size="sm" onClick={() => q.clear()}>
                Clear filters
              </Button>
            ) : null}
            <Spacer />
            <SaveViewButton suggestedName="Quotations" />
            {v.can('data.export') ? <IconButton icon={Download} label="Export these quotations as CSV" size="sm" onClick={exportCsv} disabled={!sorted.length} /> : null}
          </Toolbar>

          {sorted.length === 0 ? (
            <EmptyState
              title="No quotations match these filters"
              body="Take a filter off to see more."
              action={
                <Button variant="outline" onClick={() => q.clear()}>
                  Clear filters
                </Button>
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
                    <Th sortKey="party" sort={sort} onSort={onSort}>
                      For
                    </Th>
                    <Th sortKey="state" sort={sort} onSort={onSort} width={130}>
                      State
                    </Th>
                    <Th sortKey="total" sort={sort} onSort={onSort} width={140} align="right">
                      Total
                    </Th>
                    <Th sortKey="date" sort={sort} onSort={onSort} width={120}>
                      Dated
                    </Th>
                    <Th sortKey="valid" sort={sort} onSort={onSort} width={170}>
                      Valid until
                    </Th>
                    <Th sortKey="owner" sort={sort} onSort={onSort} width={170}>
                      Owner
                    </Th>
                  </tr>
                </THead>
                <TBody>
                  {pg.rows.map((r) => (
                    <Tr key={r.quote.id} onClick={() => navigate(`${BASE}/${r.quote.id}`)}>
                      <Td num>
                        <Link to={`${BASE}/${r.quote.id}`} className={linkClass({})}>
                          {r.quote.number}
                        </Link>
                      </Td>
                      <Td>
                        <Who name={r.partyName} sub={`${r.quote.clientId ? 'Client' : 'Lead'}${r.quote.party.company && r.quote.party.name ? ` · ${r.quote.party.name}` : ''}`} shape="square" />
                      </Td>
                      <Td>
                        <Pill tone={QUOTE_STATE_TONE[r.state]} dot>
                          {QUOTE_STATE_LABEL[r.state]}
                        </Pill>
                      </Td>
                      <Td num align="right">
                        {fmtMoney(r.total, r.quote.currency)}
                      </Td>
                      <Td num>{fmtDate(r.quote.quoteDate)}</Td>
                      <Td num>{validityWords(r.quote, r.state, v.today)}</Td>
                      <Td>{r.owner || <span className="text-ink3">Nobody</span>}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
              <Pagination {...pg.props} noun="quotations" />
            </Card>
          )}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- one quotation

function QuoteView() {
  const { id = '' } = useParams();
  const v = useView();
  const now = useNow(60_000);
  const run = useAct();
  const navigate = useNavigate();
  const quote = v.quotations.find((x) => x.id === id);
  useDocTitle(quote ? `${quote.number} · ${quote.party.company || quote.party.name}` : null);
  if (!quote) return <NotHere title="Quotation" what="quotation" backTo={BASE} backLabel="All quotations" />;

  const { lead, client, editable } = quoteAccess(v, quote);
  const state = quoteState(quote, v.today);
  const answer = { name: quote.decidedByName, comment: quote.decisionNote ?? '' };
  const link = `${window.location.origin}/q/${quote.token}`;
  const live = quote.status === 'sent';
  const invoice = v.invoices.find((i) => i.quotationId === quote.id && i.status !== 'cancelled');
  const invoiceClientId = quote.clientId ?? lead?.clientId ?? null;
  const mayInvoice = quote.status === 'accepted' && !invoice && invoiceClientId != null && canEditInvoice(v.access, { clientId: invoiceClientId });
  const b = v.tenant.settings.billing;

  const send = () => run(() => sendQuote(quote.id), state === 'draft' ? 'Sent. The client’s link is ready to share.' : 'Sent again');
  const decide = async (decision: 'accepted' | 'rejected') => {
    const who = await promptText({
      title: decision === 'accepted' ? 'Mark as accepted' : 'Mark as declined',
      label: 'Who answered',
      body: 'For an answer given on a call or in a message. It is recorded on the quotation and in the lead’s history.',
      initial: quote.party.name,
      confirmLabel: decision === 'accepted' ? 'Mark accepted' : 'Mark declined',
    });
    if (who == null) return;
    await run(() => decideQuote(quote.id, decision, who), decision === 'accepted' ? 'Marked accepted' : 'Marked declined');
  };
  const duplicate = async () => {
    const row = await run(() => duplicateQuote(quote.id), (r) => `Duplicated as ${r.number}`);
    if (row) navigate(`${BASE}/${row.id}/edit`);
  };
  const remove = async () => {
    if (!(await confirm({ title: `Delete draft ${quote.number}?`, body: 'It has not been sent to anyone. This cannot be undone.', confirmLabel: 'Delete draft', danger: true }))) return;
    const ok = await run(async () => {
      await deleteQuote(quote.id);
      return true;
    }, 'Draft deleted');
    if (ok) navigate(BASE);
  };
  const makeInvoice = async () => {
    const inv = await run(() => invoiceFromQuote(quote.id), 'Draft invoice made from the quotation');
    if (inv) navigate(`/clients/invoices/${inv.id}`);
  };

  const waDigits = quote.party.phone.replace(/\D/g, '');
  const waText = `${quote.party.name ? `Hello ${quote.party.name}, ` : ''}here is our quotation ${quote.number}: ${link}`;

  let primary: ReactNode = null;
  if (editable && state === 'draft') {
    primary = (
      <Button variant="primary" icon={Send} onClick={send} loading={run.pending}>
        Send to client
      </Button>
    );
  } else if (editable && (state === 'sent' || state === 'viewed')) {
    primary = (
      <Button variant="primary" icon={Check} onClick={() => decide('accepted')} loading={run.pending}>
        Mark accepted
      </Button>
    );
  } else if (mayInvoice) {
    primary = (
      <Button variant="primary" icon={FilePlus2} onClick={makeInvoice} loading={run.pending}>
        Make invoice
      </Button>
    );
  }

  const canStillEdit = editable && quote.status !== 'accepted' && quote.status !== 'rejected';

  return (
    <>
      <PageHeader
        title={quote.number}
        sub={`Quotation for ${quote.party.company || quote.party.name} · ${QUOTE_STATE_LABEL[state]}`}
        actions={
          <>
            <Button icon={Printer} onClick={printNow}>
              Print
            </Button>
            {editable && (state === 'sent' || state === 'viewed') ? (
              <Button icon={X} onClick={() => decide('rejected')}>
                Mark declined
              </Button>
            ) : null}
            {canStillEdit && state === 'draft' ? (
              <Button icon={Pencil} onClick={() => navigate(`${BASE}/${quote.id}/edit`)}>
                Edit
              </Button>
            ) : null}
            {invoice ? (
              <Link to={`/clients/invoices/${invoice.id}`} className={buttonClass({ variant: 'outline' })}>
                Open invoice {invoice.number ?? '(draft)'}
              </Link>
            ) : null}
            {primary}
            {editable ? (
              <Menu
                trigger={<IconButton icon={Ellipsis} label="More actions" />}
                items={[
                  canStillEdit && state !== 'draft' && { label: 'Edit', icon: Pencil, onSelect: () => navigate(`${BASE}/${quote.id}/edit`) },
                  state === 'expired' && { label: 'Mark accepted', icon: Check, onSelect: () => void decide('accepted') },
                  state === 'expired' && { label: 'Mark declined', icon: X, onSelect: () => void decide('rejected') },
                  live && { label: 'Send again', icon: Send, onSelect: () => void send() },
                  { label: 'Duplicate as a new draft', icon: Copy, onSelect: () => void duplicate() },
                  quote.status === 'draft' && 'separator',
                  quote.status === 'draft' && { label: 'Delete draft', icon: Trash2, danger: true, onSelect: () => void remove() },
                ]}
              />
            ) : null}
          </>
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-4">
        <DocSheet
          title="Quotation"
          from={v.tenant}
          partyLabel="Prepared for"
          party={quote.party}
          meta={[
            { label: 'Number', value: quote.number },
            { label: 'Date', value: fmtDate(quote.quoteDate) },
            { label: 'Valid until', value: fmtDate(quote.validUntil) },
          ]}
          doc={quote}
          showSac={quote.gstMode !== 'none'}
          notes={quote.notes}
          terms={quote.terms}
          signatory={b.signatory}
          stamp={state === 'draft' ? 'Draft' : state === 'expired' ? 'Expired' : state === 'declined' ? 'Declined' : null}
        />

        <aside className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Where it stands" action={<Pill tone={QUOTE_STATE_TONE[state]}>{QUOTE_STATE_LABEL[state]}</Pill>} />
            <p className="mt-2 text-sm text-ink2">
              {state === 'draft' ? 'Not sent yet. The client cannot open it until you send it.' : null}
              {state === 'sent' ? `Sent ${quote.sentAt ? fmtStamp(quote.sentAt, v.tz, now) : ''}. The client has not opened the link yet.` : null}
              {state === 'viewed' ? `Opened ${plural(quote.opens.length, 'time')}, last ${fmtStamp(quote.opens[quote.opens.length - 1], v.tz, now)}. Waiting for an answer.` : null}
              {state === 'expired' ? `It was valid until ${fmtDate(quote.validUntil)} and was not answered. The link no longer takes an answer: extend the validity, or duplicate it as a new one.` : null}
              {state === 'accepted' ? `Accepted${answer.name ? ` by ${answer.name}` : ''}${quote.decidedAt ? ` · ${fmtStamp(quote.decidedAt, v.tz, now)}` : ''}.` : null}
              {state === 'declined' ? `Declined${answer.name ? ` by ${answer.name}` : ''}${quote.decidedAt ? ` · ${fmtStamp(quote.decidedAt, v.tz, now)}` : ''}.` : null}
            </p>
            {answer.comment ? <p className="mt-2 rounded-ctl bg-bg px-3 py-2 text-sm">“{answer.comment}”</p> : null}
            {quote.status === 'accepted' && !invoice && invoiceClientId == null ? <Banner tone="info" className="mt-3" title="Not a client yet">Turn the lead into a client, then make the invoice from here.</Banner> : null}
          </Card>

          {live ? (
            <Card>
              <CardHeader title="The client’s link" sub="Anyone with the link can read the quotation and answer it. No sign-in." />
              <div className="mt-3 flex items-center gap-2">
                <Input readOnly aria-label="Client link" value={link} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1" />
                <IconButton icon={Copy} label="Copy the client’s link" onClick={() => void copyText(link, 'Link copied')} />
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <a href={`https://wa.me/${waDigits}?text=${encodeURIComponent(waText)}`} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'outline', size: 'sm' })}>
                  <MessageCircle size={15} strokeWidth={1.8} aria-hidden="true" />
                  Share on WhatsApp
                </a>
                <a href={`/q/${quote.token}?preview=1`} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'ghost', size: 'sm' })}>
                  <ExternalLink size={15} strokeWidth={1.8} aria-hidden="true" />
                  Preview
                </a>
              </div>
              <p className="mt-2 text-xs text-ink3">A preview is not counted as the client opening it.</p>
            </Card>
          ) : null}

          <Card>
            <DL
              cols={1}
              items={[
                lead ? { label: 'Lead', value: <Link to={`/leads?lead=${lead.id}`} className={linkClass({})}>{lead.company || lead.name}</Link> } : null,
                client ? { label: 'Client', value: <Link to={`/clients/${client.id}`} className={linkClass({})}>{client.name}</Link> } : null,
                { label: 'Owner', value: quote.createdBy ? v.name(quote.createdBy) : 'Nobody' },
                { label: 'Total', value: <span className="num">{fmtMoney(docTotals(quote).total, quote.currency)}</span> },
                invoice ? { label: 'Invoice', value: <Link to={`/clients/invoices/${invoice.id}`} className={linkClass({})}>{invoice.number ?? 'Draft invoice'}</Link> } : null,
              ]}
            />
          </Card>

          <Card>
            <CardHeader title="History" />
            <Timeline
              className="mt-3"
              items={[
                ...(quote.decidedAt ? [{ title: `${quote.status === 'accepted' ? 'Accepted' : 'Declined'}${answer.name ? ` by ${answer.name}` : ''}`, meta: fmtStamp(quote.decidedAt, v.tz, now), tone: quote.status === 'accepted' ? ('ok' as const) : ('bad' as const) }] : []),
                ...[...quote.opens].reverse().map((at) => ({ title: 'The client opened the link', meta: fmtStamp(at, v.tz, now) })),
                ...(quote.sentAt ? [{ title: 'Sent to the client', meta: fmtStamp(quote.sentAt, v.tz, now) }] : []),
                { title: `Written${quote.createdBy ? ` by ${v.name(quote.createdBy)}` : ''}`, meta: fmtStamp(quote.createdAt, v.tz, now), tone: 'muted' as const },
              ]}
            />
          </Card>
        </aside>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- writing one

function QuoteNew() {
  const v = useView();
  const q = useQuery();
  if (!v.can('quotes.edit')) {
    return (
      <>
        <PageHeader title="New quotation" />
        <NoAccess what="writing quotations" />
      </>
    );
  }
  const leadId = q.get('leadId');
  const clientId = q.get('clientId');
  const lead = leadId ? v.leads.find((l) => l.id === leadId) : undefined;
  const client = clientId ? v.client(clientId) : lead?.clientId ? v.client(lead.clientId) : undefined;
  const asked = !!(leadId || clientId);
  const found = clientId ? !!client : leadId ? !!lead : false;

  const options = [
    ...v.clients.filter((c) => !c.archivedAt).map((c) => ({ value: `c:${c.id}`, label: c.name, sub: `Client${c.city ? ` · ${c.city}` : ''}`, avatar: true, tone: c.tone })),
    ...v.leads.filter((l) => !l.archivedAt && v.leadStage(l.stageId)?.type === 'open').map((l) => ({ value: `l:${l.id}`, label: l.company || l.name, sub: `Lead${l.company ? ` · ${l.name}` : ''}`, keywords: l.name })),
  ];
  const choose = (value: string | null) => {
    if (!value) return q.set({ leadId: null, clientId: null });
    const [kind, id] = [value.slice(0, 1), value.slice(2)];
    q.set(kind === 'c' ? { clientId: id, leadId: null } : { leadId: id, clientId: null });
  };

  if (!found) {
    return (
      <>
        <PageHeader title="New quotation" sub="For a lead or a client" />
        {asked ? (
          <Banner tone="warn" title="That lead or client is not one you can open">
            Choose another below.
          </Banner>
        ) : null}
        <Card className="max-w-[560px]">
          <CardHeader title="Who is it for?" sub="A quotation is always for a lead or a client. Its currency, address and tax start from theirs." />
          <Field label="Lead or client" className="mt-3">
            <Combobox value={null} onChange={choose} options={options} searchable placeholder="Choose a lead or a client" emptyText="Nobody matches" />
          </Field>
        </Card>
      </>
    );
  }
  return <QuoteEditor key={`${lead?.id ?? ''}:${client?.id ?? ''}`} lead={lead ?? null} client={client ?? null} forClient={!!clientId} />;
}

function QuoteEdit() {
  const { id = '' } = useParams();
  const v = useView();
  const run = useAct();
  const navigate = useNavigate();
  const quote = v.quotations.find((x) => x.id === id);
  if (!quote) return <NotHere title="Quotation" what="quotation" backTo={BASE} backLabel="All quotations" />;
  const { lead, client, editable } = quoteAccess(v, quote);
  if (!editable) {
    return (
      <>
        <PageHeader title={`Edit ${quote.number}`} />
        <NoAccess
          what="changing this quotation"
          action={
            <Link to={`${BASE}/${quote.id}`} className={buttonClass({ variant: 'dark' })}>
              Open it to read
            </Link>
          }
        />
      </>
    );
  }
  if (quote.status === 'accepted' || quote.status === 'rejected') {
    const duplicate = async () => {
      const row = await run(() => duplicateQuote(quote.id), (r) => `Duplicated as ${r.number}`);
      if (row) navigate(`${BASE}/${row.id}/edit`);
    };
    return (
      <>
        <PageHeader title={`Edit ${quote.number}`} />
        <EmptyState
          icon={FileText}
          title={`This quotation was ${quote.status === 'accepted' ? 'accepted' : 'declined'} and is kept as it was`}
          body="What the client answered cannot be changed afterwards. Duplicate it to write a new one from the same lines."
          action={
            <>
              <Link to={`${BASE}/${quote.id}`} className={buttonClass({ variant: 'outline' })}>
                Open it
              </Link>
              <Button variant="dark" icon={Copy} onClick={duplicate} loading={run.pending}>
                Duplicate as a new draft
              </Button>
            </>
          }
        />
      </>
    );
  }
  return <QuoteEditor key={quote.id} existing={quote} lead={lead ?? null} client={client ?? null} forClient={!!quote.clientId} />;
}

function QuoteEditor({ existing, lead, client, forClient }: { existing?: Quotation; lead: Lead | null; client: Client | null; forClient: boolean }) {
  const v = useView();
  const run = useAct();
  const navigate = useNavigate();
  const b = v.tenant.settings.billing;

  const [draft, setDraft] = useState<DocDraft>(() => {
    if (existing) return { party: existing.party, currency: existing.currency, lines: linesFrom(existing.items), discount: existing.discount, gstMode: existing.gstMode, gstRate: existing.gstRate, notes: existing.notes, terms: existing.terms };
    const party = client ? partyOfClient(client) : partyOfLead(lead!);
    const wanted = client?.currency ?? lead?.currency ?? v.tenant.baseCurrency;
    const currency = v.tenant.currencies.includes(wanted) ? wanted : v.tenant.baseCurrency;
    // A lead already says which services it asked about: those are the first lines.
    const asked = (lead?.serviceIds ?? []).map((sid) => v.service(sid)).filter((s) => s != null && !s.archivedAt);
    const lines = asked.length ? asked.map((s) => newLine({ serviceId: s!.id, description: s!.name, quantity: 1, rate: s!.rates[currency] ?? null, sac: s!.sac ?? (b.sac || null) })) : [newLine({ sac: b.sac || null })];
    return { party, currency, lines, discount: { kind: 'none', value: 0 }, gstMode: gstSuggestion(v.tenant, party, billsWithGst(v.tenant, party, client)).mode, gstRate: b.gstRate, notes: b.notes, terms: b.terms };
  });
  const [quoteDate, setQuoteDate] = useState<ISODate | ''>(existing?.quoteDate ?? v.today);
  const [validUntil, setValidUntil] = useState<ISODate | ''>(existing?.validUntil ?? addDays(v.today, b.validityDays));

  const dateError = !quoteDate ? 'Choose the quotation date.' : undefined;
  const validError = !validUntil ? 'Choose the last day it is valid.' : quoteDate && validUntil < quoteDate ? 'It cannot stop being valid before it is dated.' : undefined;
  const back = existing ? `${BASE}/${existing.id}` : BASE;

  const save = async () => {
    const input = { party: draft.party, currency: draft.currency, quoteDate: quoteDate || undefined, validUntil: validUntil || undefined, items: itemInputs(draft.lines), discount: draft.discount, gstMode: draft.gstMode, gstRate: draft.gstRate, notes: draft.notes, terms: draft.terms };
    const row = existing ? await run(() => updateQuote(existing.id, input), 'Saved') : await run(() => createQuote({ ...input, leadId: lead?.id ?? null, clientId: forClient ? (client?.id ?? null) : null }), (r) => `Draft ${r.number} saved`);
    if (row) navigate(`${BASE}/${row.id}`);
  };

  const who = draft.party.company || draft.party.name;
  return (
    <>
      <PageHeader
        title={existing ? `Edit ${existing.number}` : 'New quotation'}
        sub={`For ${who}${lead && !forClient ? ' · lead' : ' · client'}`}
        actions={
          <>
            <Button variant="ghost" onClick={() => navigate(back)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={save} loading={run.pending} disabled={!!dateError || !!validError}>
              {existing ? 'Save changes' : 'Save draft'}
            </Button>
          </>
        }
      />
      {existing?.status === 'sent' ? (
        <Banner tone="warn" title="This quotation has already been sent">
          The client’s link shows what you save here straight away, and the change is recorded.
        </Banner>
      ) : null}
      <DocForm kind="quotation" value={draft} onChange={setDraft} client={client}>
        <Field label="Quotation date" required error={dateError}>
          <DateInput value={quoteDate} onChange={setQuoteDate} />
        </Field>
        <Field label="Valid until" required error={validError} hint={`The workspace’s usual validity is ${plural(b.validityDays, 'day')}.`}>
          <DateInput value={validUntil} onChange={setValidUntil} min={quoteDate || undefined} />
        </Field>
      </DocForm>
    </>
  );
}
