/**
 * Add a client, or edit one: who they are, how they are billed and who looks after them.
 * The same form does both; `client` decides which.
 */
import { useEffect, useMemo, useState } from 'react';
import { isLive, useAct, useView } from '@/data';
import { createClient, updateClient, type ClientInput } from '@/data/actions';
import { suggestGstMode } from '@/domain/billing';
import type { Client, Currency, ID } from '@/domain/types';
import { addDays, addMonths, fmtMonth, monthKey, monthName, monthStart } from '@/lib/dates';
import { CURRENCIES } from '@/lib/money';
import { sortBy } from '@/lib/util';
import { Banner, Button, Combobox, DateInput, Dialog, Field, Input, SectionLabel, Segmented, Select, Switch, Textarea, type ComboOption } from '@/ui';
import { STATUS_LABEL } from './filter';

interface Form {
  name: string;
  industryId: string;
  city: string;
  country: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  accountManagerId: ID | null;
  currency: Currency;
  billsWithGst: boolean;
  stateCode: string;
  gstin: string;
  billingAddress: string;
  driveUrl: string;
  status: Client['status'];
  since: string;
  /** Adding only: the dates the work runs between. */
  startOn: string;
  endOn: string;
  /** Adding only: has the last day been typed, or does it still follow the first one. */
  endSet: boolean;
}

/** Where a new client's work begins: the two usual answers, and any other day. */
type Begins = 'this' | 'next' | 'other';


/** The last day of a year of work that begins on `d`: the day before the same month comes round again. */
const yearFrom = (d: string) => addDays(monthStart(addMonths(monthKey(d), 12)), -1);

export interface ClientDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Given: edit this client. Left out: add a new one. */
  client?: Client;
  onSaved?: (client: Client) => void;
}

export function ClientDialog({ open, onOpenChange, client, onSaved }: ClientDialogProps) {
  const v = useView();
  const run = useAct();
  const editing = client != null;
  const money = isLive('/clients/invoices');
  // Handing a client to someone else is for people who can edit every client; a new client can be given to anyone.
  const canSetManager = !editing || v.scope('clients.edit') === 'all';

  const blank = (): Form => ({
    name: client?.name ?? '',
    industryId: client?.industryId ?? '',
    city: client?.city ?? '',
    country: client?.country ?? v.tenant.country,
    contactName: client?.contactName ?? '',
    contactPhone: client?.contactPhone ?? '',
    contactEmail: client?.contactEmail ?? '',
    accountManagerId: client ? client.accountManagerId : v.scope('clients.edit') !== 'none' ? v.me : null,
    currency: client?.currency ?? v.tenant.baseCurrency,
    billsWithGst: client?.billsWithGst ?? true,
    stateCode: client ? (client.stateCode ?? '') : (v.tenant.stateCode ?? ''),
    gstin: client?.gstin ?? '',
    billingAddress: client?.billingAddress ?? '',
    driveUrl: client?.driveUrl ?? '',
    status: client?.status ?? 'onboarding',
    since: client?.since ?? v.today,
    // A year from the start of this month, so the month being set up is owed in full rather than a share of it.
    startOn: monthStart(v.month),
    endOn: yearFrom(monthStart(v.month)),
    endSet: false,
  });
  const [f, setF] = useState<Form>(blank);
  const [tried, setTried] = useState(false);
  const [begins, setBegins] = useState<Begins>('this');
  useEffect(() => {
    if (open) {
      setF(blank());
      setTried(false);
      setBegins('this');
    }
    // The form is rebuilt each time the dialog opens, from the client as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, client?.id]);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setF((cur) => ({ ...cur, [key]: value }));
  // The last day follows the first, a year on, until someone types one.
  const startAt = (d: string) => setF((cur) => ({ ...cur, startOn: d, endOn: cur.endSet || !d ? cur.endOn : yearFrom(d) }));
  const nextMonth = addMonths(v.month, 1);
  const choose = (b: Begins) => {
    setBegins(b);
    if (b === 'this') startAt(monthStart(v.month));
    if (b === 'next') startAt(monthStart(nextMonth));
  };
  const firstMonth = f.startOn ? monthKey(f.startOn) : v.month;

  const country = f.country.trim().toLowerCase() === v.tenant.country.toLowerCase() || !f.country.trim() ? v.tenant.country : f.country.trim();
  const home = country === v.tenant.country;
  const withGst = home && f.billsWithGst;
  const gstMode = suggestGstMode(v.tenant, { country, stateCode: f.stateCode || null }, withGst);
  const gstWords = !home
    ? `A client outside ${v.tenant.country} is invoiced without GST.`
    : !f.billsWithGst
      ? 'Invoices for this client are raised without GST, in the non-GST series.'
      : gstMode === 'cgst_sgst'
        ? `Same state as ${v.tenant.name} (code ${v.tenant.stateCode}): invoices start with CGST and SGST.`
        : f.stateCode
          ? `A different state from ${v.tenant.name} (code ${v.tenant.stateCode ?? 'not set'}): invoices start with IGST.`
          : 'No state code yet: invoices start with IGST until one is entered.';

  const people = useMemo<ComboOption[]>(
    () =>
      sortBy(v.activeMembers, (m) => v.name(m.userId)).map((m) => ({ value: m.userId, label: v.name(m.userId), sub: m.title, tone: v.user(m.userId)?.tone, avatar: true })),
    [v],
  );
  const managerOptions = useMemo(() => {
    const cur = f.accountManagerId;
    if (!cur || people.some((p) => p.value === cur)) return people;
    const p = v.person(cur);
    return p ? [...people, { value: cur, label: p.name, sub: 'No longer here', tone: p.tone, avatar: true }] : people;
  }, [people, f.accountManagerId, v]);
  const industries = v.industries.filter((i) => !i.archivedAt || i.id === f.industryId);

  const errors = {
    name: !f.name.trim() ? 'Enter the client’s name.' : '',
    contactEmail: f.contactEmail.trim() && !/^\S+@\S+\.\S+$/.test(f.contactEmail.trim()) ? 'That does not look like an email address.' : '',
    stateCode: withGst && f.stateCode && !/^\d{2}$/.test(f.stateCode) ? 'A GST state code has two digits.' : '',
    gstin: withGst && f.gstin.trim() && f.gstin.trim().length !== 15 ? 'A GSTIN has 15 characters.' : '',
    driveUrl: f.driveUrl.trim() && !/^https?:\/\//i.test(f.driveUrl.trim()) ? 'Paste the full link, starting with https://' : '',
    startOn: !editing && !f.startOn ? 'Choose the day the work starts.' : '',
    endOn: !editing && !f.endOn ? 'Choose the day the work runs until.' : !editing && f.startOn && f.endOn < f.startOn ? 'This is before the day the work starts.' : '',
  };
  const invalid = Object.values(errors).some(Boolean);
  const err = (key: keyof typeof errors) => (tried && errors[key] ? errors[key] : undefined);

  const submit = async () => {
    setTried(true);
    if (invalid) return;
    const input: ClientInput = {
      name: f.name,
      industryId: f.industryId || null,
      city: f.city,
      country,
      contactName: f.contactName,
      contactPhone: f.contactPhone,
      contactEmail: f.contactEmail,
      currency: f.currency,
      billsWithGst: withGst,
      stateCode: home ? f.stateCode || null : null,
      gstin: withGst ? f.gstin.trim() || null : null,
      billingAddress: f.billingAddress,
      driveUrl: f.driveUrl.trim() || null,
      ...(canSetManager ? { accountManagerId: f.accountManagerId } : {}),
      ...(editing ? { status: f.status, since: f.since || client.since } : { period: { startOn: f.startOn, endOn: f.endOn } }),
    };
    const saved = await run(() => (editing ? updateClient(client.id, input) : createClient(input)), editing ? 'Client saved' : 'Client added');
    if (saved) {
      onOpenChange(false);
      onSaved?.(saved);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={editing ? `Edit ${client.name}` : 'New client'}
      description={editing ? 'Changes are saved to the client’s record. What they pay is on the Retainer tab.' : 'Next you set what is delivered, month by month. Those deliverables become tasks on their boards and show on the calendar by their due dates.'}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            {editing ? 'Save client' : 'Add client'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <section className="flex flex-col gap-3">
          <SectionLabel>Details</SectionLabel>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Client name" required error={err('name')}>
              <Input value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus maxLength={80} />
            </Field>
            {industries.length ? (
              <Field label="Industry">
                <Select value={f.industryId} onChange={(x) => set('industryId', x)} options={[{ value: '', label: 'Not set' }, ...industries.map((i) => ({ value: i.id, label: i.name }))]} />
              </Field>
            ) : null}
            <Field label="City">
              <Input value={f.city} onChange={(e) => set('city', e.target.value)} />
            </Field>
            <Field label="Country">
              <Input value={f.country} onChange={(e) => set('country', e.target.value)} placeholder={v.tenant.country} />
            </Field>
            <Field label="Contact person">
              <Input value={f.contactName} onChange={(e) => set('contactName', e.target.value)} />
            </Field>
            <Field label="Contact phone">
              <Input value={f.contactPhone} onChange={(e) => set('contactPhone', e.target.value)} inputMode="tel" />
            </Field>
            <Field label="Contact email" error={err('contactEmail')}>
              <Input value={f.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} type="email" />
            </Field>
            <Field label="Drive folder" hint="Where this client’s files live." error={err('driveUrl')}>
              <Input value={f.driveUrl} onChange={(e) => set('driveUrl', e.target.value)} placeholder="https://" />
            </Field>
            {editing ? (
              <>
                <Field label="Status" hint="Pausing, renewing or ending the retainer sets this for you.">
                  <Select value={f.status} onChange={(x) => set('status', x)} options={(['onboarding', 'active', 'paused', 'ended'] as const).map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
                </Field>
                <Field label="Client since">
                  <DateInput value={f.since} onChange={(d) => set('since', d)} max={v.today} />
                </Field>
              </>
            ) : null}
          </div>
        </section>

        {editing ? null : (
          <section className="flex flex-col gap-3">
            <SectionLabel>When the work starts</SectionLabel>
            <Segmented<Begins>
              aria-label="When the work starts"
              value={begins}
              onChange={choose}
              className="self-start"
              options={[
                { value: 'this', label: `This month · ${monthName(v.month)}` },
                { value: 'next', label: `Next month · ${monthName(nextMonth)}` },
                { value: 'other', label: 'Another date' },
              ]}
            />
            <div className="grid grid-cols-2 gap-3">
              {begins === 'other' ? (
                <Field label="Work starts" required error={err('startOn')}>
                  <DateInput value={f.startOn} onChange={startAt} />
                </Field>
              ) : null}
              <Field label="Runs until" required hint="It can be renewed, paused or ended later." error={err('endOn')}>
                <DateInput value={f.endOn} onChange={(d) => setF((cur) => ({ ...cur, endOn: d, endSet: true }))} min={f.startOn || undefined} />
              </Field>
            </div>
            <p className="text-sm text-ink2" data-testid="client-first-month">
              Next you set the deliverables, starting with {fmtMonth(firstMonth)}
              {firstMonth > v.month ? `: nothing is owed in ${monthName(v.month)}` : ''}. Any month after it can be given its own. A month only partly inside these dates owes its share. No fee is set here: that is on the client’s Retainer tab.
            </p>
          </section>
        )}

        {/* How a client is billed belongs with invoices, which are not switched on everywhere. */}
        <section className={money ? 'flex flex-col gap-3' : 'hidden'}>
          <SectionLabel>Billing</SectionLabel>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Billed in" hint="Invoices and the retainer are in this currency.">
              <Select value={f.currency} onChange={(x) => set('currency', x)} options={v.tenant.currencies.map((c) => ({ value: c, label: `${CURRENCIES[c].name} (${CURRENCIES[c].symbol.trim()})` }))} />
            </Field>
            <div className="flex items-end pb-2">
              <Switch checked={withGst} onChange={(x) => set('billsWithGst', x)} disabled={!home} label="Bill this client with GST" />
            </div>
            {withGst ? (
              <>
                <Field label="GST state code" hint={`Two digits. ${v.tenant.name} is ${v.tenant.stateCode ?? 'not set'}.`} error={err('stateCode')}>
                  <Input value={f.stateCode} onChange={(e) => set('stateCode', e.target.value.replace(/\D/g, '').slice(0, 2))} inputMode="numeric" placeholder={v.tenant.stateCode ?? ''} />
                </Field>
                <Field label="GSTIN" hint="Leave empty if they are not registered." error={err('gstin')}>
                  <Input
                    value={f.gstin}
                    onChange={(e) => {
                      const gstin = e.target.value.toUpperCase().replace(/\s/g, '').slice(0, 15);
                      // A GSTIN begins with its state's code: fill the code in from it.
                      setF((cur) => ({ ...cur, gstin, stateCode: /^\d{2}/.test(gstin) ? gstin.slice(0, 2) : cur.stateCode }));
                    }}
                  />
                </Field>
              </>
            ) : null}
            <Field label="Billing address" className="col-span-2">
              <Textarea value={f.billingAddress} onChange={(e) => set('billingAddress', e.target.value)} rows={2} />
            </Field>
          </div>
          <Banner tone="info" title="How invoices will be taxed">
            {gstWords} It can still be changed on any one invoice.
          </Banner>
        </section>

        <section className="flex flex-col gap-3">
          <SectionLabel>Account manager</SectionLabel>
          <Field label="Who looks after this client" hint={canSetManager ? 'They see the client, its plan and its approvals, and are told when work comes back.' : 'Only someone who can edit every client can hand a client to another person.'}>
            <Combobox value={f.accountManagerId} onChange={(id) => set('accountManagerId', id)} options={managerOptions} clearable searchable disabled={!canSetManager} placeholder="Nobody yet" />
          </Field>
        </section>
      </div>
    </Dialog>
  );
}
