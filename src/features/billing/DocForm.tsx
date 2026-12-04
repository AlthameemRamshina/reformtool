/**
 * The one editor a quotation and an invoice are both written in: who it is for, the lines
 * (from the services catalogue or typed), a discount, the tax and why, notes and terms.
 *
 * It holds nothing itself: the page owns the draft and saves it through an action. The
 * running totals are `docTotals` of what has been typed so far.
 */
import type { ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useView } from '@/data';
import { docTotals, lineAmount } from '@/domain/billing';
import type { Client, DocParty, GstMode } from '@/domain/types';
import { CURRENCIES, fmtMoney, type Currency } from '@/lib/money';
import { Banner, Button, Card, CardHeader, Combobox, Field, IconButton, Input, LinkButton, MoneyInput, NumberInput, Segmented, Select, Textarea } from '@/ui';
import { billsWithGst, docOf, GST_MODE_LABEL, GST_STATE_OPTIONS, gstSuggestion, isBlankLine, newLine, SERIES_LABEL, type DocDraft, type DraftLine } from './doc';
import { TotalRows } from './DocSheet';

const UNIT_WORD: Record<string, string> = { month: 'a month', item: 'each', hour: 'an hour', project: 'a project' };

// ---------------------------------------------------------------- the lines

export interface LineEditorProps {
  lines: DraftLine[];
  currency: Currency;
  onChange: (lines: DraftLine[]) => void;
  /** Invoices carry the SAC code of each service line. */
  showSac: boolean;
}

/** Rows of description, quantity and rate. A line is a service (discounted and taxed) or a reimbursement (neither). */
export function LineEditor({ lines, currency, onChange, showSac }: LineEditorProps) {
  const v = useView();
  const defaultSac = v.tenant.settings.billing.sac || null;
  const catalogue = v.services.filter((s) => !s.archivedAt);
  const patch = (key: string, p: Partial<DraftLine>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const remove = (key: string) => onChange(lines.filter((l) => l.key !== key));

  const addService = (serviceId: string | null) => {
    const svc = serviceId ? v.service(serviceId) : undefined;
    if (!svc) return;
    // The rate is filled in only for someone who is shown the catalogue's rates; the view leaves them out otherwise.
    const line = newLine({ serviceId: svc.id, description: svc.name, quantity: 1, rate: svc.rates[currency] ?? null, sac: svc.sac ?? defaultSac });
    // A first empty row is used up rather than left behind.
    const blank = lines.findIndex(isBlankLine);
    onChange(blank >= 0 ? lines.map((l, i) => (i === blank ? { ...line, key: l.key } : l)) : [...lines, line]);
  };

  const cols = showSac ? 'grid-cols-[132px_minmax(0,1fr)_78px_136px_96px_112px_34px]' : 'grid-cols-[132px_minmax(0,1fr)_78px_136px_112px_34px]';

  return (
    <div className="flex flex-col gap-2">
      <div className={`grid ${cols} gap-2 px-0.5 text-xs font-medium text-ink3`} aria-hidden="true">
        <span>Kind</span>
        <span>Description</span>
        <span className="text-right">Qty</span>
        <span className="text-right">Rate</span>
        {showSac ? <span>SAC</span> : null}
        <span className="text-right">Amount</span>
        <span />
      </div>
      {lines.length === 0 ? <p className="rounded-ctl border border-dashed border-line px-3 py-4 text-center text-sm text-ink3">No lines yet. Add a service from the catalogue, or type one.</p> : null}
      {lines.map((l, i) => {
        const n = i + 1;
        return (
          <div key={l.key} role="group" aria-label={`Line ${n}`} className={`grid ${cols} items-center gap-2`}>
            <Select
              size="md"
              aria-label={`Line ${n} kind`}
              value={l.kind}
              onChange={(kind) => patch(l.key, { kind, sac: kind === 'reimbursement' ? null : (l.sac ?? defaultSac) })}
              options={[
                { value: 'service', label: 'Service' },
                { value: 'reimbursement', label: 'Reimbursement' },
              ]}
            />
            <Input aria-label={`Line ${n} description`} value={l.description} onChange={(e) => patch(l.key, { description: e.target.value })} placeholder={l.kind === 'reimbursement' ? 'What was paid for on the client’s behalf' : 'What is being charged for'} />
            <NumberInput aria-label={`Line ${n} quantity`} value={l.quantity} onChange={(quantity) => patch(l.key, { quantity })} min={0} decimals={2} className="text-right" />
            <MoneyInput aria-label={`Line ${n} rate`} value={l.rate} onChange={(rate) => patch(l.key, { rate })} currency={currency} />
            {showSac ? l.kind === 'reimbursement' ? <span className="text-xs text-ink3">Not taxed</span> : <Input aria-label={`Line ${n} SAC`} value={l.sac ?? ''} onChange={(e) => patch(l.key, { sac: e.target.value })} placeholder="SAC" /> : null}
            <span className="num text-right text-base font-medium" aria-label={`Line ${n} amount`}>
              {fmtMoney(lineAmount({ quantity: l.quantity ?? 0, rate: l.rate ?? 0 }), currency)}
            </span>
            <IconButton icon={Trash2} label={`Remove line ${n}`} variant="ghost" size="sm" onClick={() => remove(l.key)} />
          </div>
        );
      })}
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Combobox
          className="w-[280px]"
          label="Add from the catalogue"
          placeholder="Add from the catalogue"
          value={null}
          onChange={addService}
          searchable
          emptyText="No service matches"
          options={catalogue.map((s) => ({
            value: s.id,
            label: s.name,
            sub: s.rates[currency] != null ? `${fmtMoney(s.rates[currency]!, currency)} ${UNIT_WORD[s.unit] ?? ''}`.trim() : undefined,
          }))}
        />
        <Button size="sm" icon={Plus} onClick={() => onChange([...lines, newLine({ sac: defaultSac })])}>
          Add a line
        </Button>
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => onChange([...lines, newLine({ kind: 'reimbursement' })])}>
          Add a reimbursement
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the whole form

export interface DocFormProps {
  kind: 'quotation' | 'invoice';
  value: DocDraft;
  onChange: (next: DocDraft) => void;
  /** The client the document is for, when it is for one: it says whether GST is charged at all. */
  client: Client | null;
  /** Fields only this kind of document has (dates, validity, days to pay). Each is a `Field`. */
  children?: ReactNode;
}

export function DocForm({ kind, value, onChange, client, children }: DocFormProps) {
  const v = useView();
  const set = (p: Partial<DocDraft>) => onChange({ ...value, ...p });
  const suggest = (party: DocParty) => gstSuggestion(v.tenant, party, billsWithGst(v.tenant, party, client));
  const suggestion = suggest(value.party);
  const doc = docOf(value);
  const totals = docTotals(doc);
  const inCountry = value.party.country === v.tenant.country;

  /** The tax follows the party until someone chooses otherwise. */
  const setParty = (p: Partial<DocParty>) => {
    const party = { ...value.party, ...p };
    const next = suggest(party);
    set({ party, gstMode: value.gstMode === suggestion.mode ? next.mode : value.gstMode });
  };

  /** A catalogue line still at the catalogue's rate takes the new currency's rate. A typed rate is left as typed. */
  const setCurrency = (currency: Currency) => {
    const lines = value.lines.map((l) => {
      const svc = l.serviceId ? v.service(l.serviceId) : undefined;
      if (!svc) return l;
      const was = svc.rates[value.currency];
      const now = svc.rates[currency];
      return now != null && (l.rate == null || l.rate === was) ? { ...l, rate: now } : l;
    });
    set({ currency, lines });
  };

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader title={kind === 'invoice' ? 'Bill to' : 'Prepared for'} sub="Printed on the document. Changing it here does not change the client’s or the lead’s own record." />
        <div className="mt-3 grid grid-cols-3 gap-x-4 gap-y-3">
          <Field label="Company">
            <Input value={value.party.company} onChange={(e) => setParty({ company: e.target.value })} />
          </Field>
          <Field label="Contact person">
            <Input value={value.party.name} onChange={(e) => setParty({ name: e.target.value })} />
          </Field>
          <Field label="Phone">
            <Input value={value.party.phone} onChange={(e) => setParty({ phone: e.target.value })} />
          </Field>
          <Field label="Address" className="col-span-2">
            <Textarea rows={2} value={value.party.address} onChange={(e) => setParty({ address: e.target.value })} />
          </Field>
          <Field label="Country">
            <Input value={value.party.country} onChange={(e) => setParty({ country: e.target.value })} />
          </Field>
          <Field label="GSTIN" hint={inCountry ? 'Leave empty for a party that is not registered.' : `Only for a party in ${v.tenant.country}.`}>
            <Input value={value.party.gstin ?? ''} onChange={(e) => setParty({ gstin: e.target.value.toUpperCase().trim() || null })} disabled={!inCountry} />
          </Field>
          <Field label="State" hint={inCountry ? 'Decides CGST + SGST against IGST.' : undefined}>
            <Combobox value={inCountry ? value.party.stateCode : null} onChange={(stateCode) => setParty({ stateCode })} options={GST_STATE_OPTIONS} clearable searchable placeholder={inCountry ? 'Choose the state' : 'Not in ' + v.tenant.country} disabled={!inCountry} />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader title="Lines" sub="A service line is discounted and taxed. A reimbursement passes the client’s own cost through: no discount, no tax." />
        <div className="mt-3 grid grid-cols-4 gap-x-4 gap-y-3">
          <Field label="Currency" hint={v.tenant.currencies.length > 1 ? 'Catalogue lines take that currency’s rate; a rate you typed stays as typed.' : undefined}>
            <Select value={value.currency} onChange={setCurrency} options={v.tenant.currencies.map((c) => ({ value: c, label: `${CURRENCIES[c].name} (${CURRENCIES[c].symbol.trim()})` }))} disabled={v.tenant.currencies.length < 2} />
          </Field>
          {children}
        </div>
        <div className="mt-4">
          <LineEditor lines={value.lines} currency={value.currency} onChange={(lines) => set({ lines })} showSac={kind === 'invoice' || value.gstMode !== 'none'} />
        </div>

        <div className="mt-5 grid grid-cols-[minmax(0,1fr)_340px] gap-8 border-t border-line pt-4">
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Discount on services" className="w-[180px]">
                <Select
                  value={value.discount.kind}
                  onChange={(k) => set({ discount: { kind: k, value: k === 'none' ? 0 : value.discount.kind === k ? value.discount.value : 0 } })}
                  options={[
                    { value: 'none', label: 'No discount' },
                    { value: 'percent', label: 'A percentage' },
                    { value: 'amount', label: 'An amount' },
                  ]}
                />
              </Field>
              {value.discount.kind === 'percent' ? (
                <Field label="Discount %" className="w-[120px]">
                  <NumberInput value={value.discount.value} onChange={(n) => set({ discount: { kind: 'percent', value: n ?? 0 } })} min={0} max={100} decimals={2} />
                </Field>
              ) : null}
              {value.discount.kind === 'amount' ? (
                <Field label="Discount amount" className="w-[160px]">
                  <MoneyInput value={value.discount.value} onChange={(n) => set({ discount: { kind: 'amount', value: n ?? 0 } })} currency={value.currency} />
                </Field>
              ) : null}
            </div>

            <div>
              <div className="mb-[5px] text-xs font-medium text-ink2">GST</div>
              <div className="flex flex-wrap items-center gap-3">
                <Segmented<GstMode>
                  aria-label="GST"
                  value={value.gstMode}
                  onChange={(gstMode) => set({ gstMode })}
                  options={[
                    { value: 'cgst_sgst', label: GST_MODE_LABEL.cgst_sgst },
                    { value: 'igst', label: GST_MODE_LABEL.igst },
                    { value: 'none', label: GST_MODE_LABEL.none },
                  ]}
                />
                {value.gstMode !== 'none' ? (
                  <span className="flex items-center gap-2 text-sm text-ink2">
                    at
                    <NumberInput aria-label="GST rate %" value={value.gstRate} onChange={(n) => set({ gstRate: n ?? 0 })} min={0} max={100} decimals={2} className="w-[76px]" />%
                  </span>
                ) : null}
              </div>
              {value.gstMode === suggestion.mode ? (
                <p className="mt-2 text-sm text-ink2" data-testid="gst-reason">
                  <span className="font-medium text-ink">Suggested: {GST_MODE_LABEL[suggestion.mode]}.</span> {suggestion.reason}
                </p>
              ) : (
                <Banner tone="warn" className="mt-2" title={`You chose ${GST_MODE_LABEL[value.gstMode]}; the suggestion is ${GST_MODE_LABEL[suggestion.mode]}.`} action={<LinkButton onClick={() => set({ gstMode: suggestion.mode })}>Use the suggestion</LinkButton>}>
                  <span data-testid="gst-reason">{suggestion.reason}</span>
                </Banner>
              )}
              {kind === 'invoice' ? <p className="mt-1 text-xs text-ink3">When approved it is numbered in the {SERIES_LABEL[value.gstMode === 'none' ? 'non_gst' : 'gst'].toLowerCase()}.</p> : null}
            </div>
          </div>
          <div>
            <TotalRows doc={doc} totals={totals} />
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title="Notes and terms" sub="Start from the workspace’s billing settings; change them for this document only." />
        <div className="mt-3 grid grid-cols-2 gap-4">
          <Field label="Notes">
            <Textarea rows={3} value={value.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
          <Field label="Terms">
            <Textarea rows={3} value={value.terms} onChange={(e) => set({ terms: e.target.value })} />
          </Field>
        </div>
      </Card>
    </div>
  );
}
