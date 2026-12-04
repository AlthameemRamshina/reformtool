/** Changing a lead's details. The phone number is checked against every other lead while it is typed. */
import { useEffect, useMemo, useState } from 'react';
import { useAct, useView } from '@/data';
import { leadPhoneTaken, updateLead } from '@/data/actions';
import type { Currency, Lead } from '@/domain/types';
import { CURRENCIES } from '@/lib/money';
import { fmtPhone, normalizePhone } from '@/lib/util';
import { Banner, Button, Combobox, Dialog, Field, Input, MoneyInput, Select, Textarea } from '@/ui';

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

export function EditLeadDialog({ lead, open, onOpenChange }: { lead: Lead | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  const v = useView();
  const run = useAct();
  const canValue = v.can('leads.value');
  const start = () => ({
    name: lead?.name ?? '',
    company: lead?.company ?? '',
    phone: lead ? fmtPhone(lead.phone) : '',
    email: lead?.email ?? '',
    city: lead?.city ?? '',
    country: lead?.country ?? '',
    sourceId: lead?.sourceId ?? '',
    industryId: lead?.industryId ?? '',
    serviceIds: lead?.serviceIds ?? [],
    packageId: lead?.packageId ?? null,
    value: (lead?.value || null) as number | null,
    currency: (lead?.currency ?? v.tenant.baseCurrency) as Currency,
    billing: (lead?.billing ?? 'monthly') as Lead['billing'],
    note: lead?.note ?? '',
  });
  const [f, setF] = useState(start);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (open) {
      setF(start());
      setTried(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lead?.id]);
  const set = <K extends keyof ReturnType<typeof start>>(key: K, value: ReturnType<typeof start>[K]) => setF((x) => ({ ...x, [key]: value }));

  const digits = normalizePhone(f.phone);
  const phoneBad = digits.length < 8 || digits.length > 15;
  const taken = useMemo(() => (phoneBad || !lead ? null : leadPhoneTaken(f.phone, lead.id)), [f.phone, phoneBad, lead, v.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const errors = { name: !f.name.trim() ? 'Enter the lead’s name.' : '', phone: phoneBad ? 'Enter the phone number with its country or area code.' : '' };

  // An archived option the lead already uses stays in its list, so saving does not silently drop it.
  const sources = v.leadSources.filter((s) => !s.archivedAt || s.id === lead?.sourceId).sort(byPosition);
  const industries = v.industries.filter((s) => !s.archivedAt || s.id === lead?.industryId).sort(byPosition);
  const services = v.services.filter((s) => !s.archivedAt || lead?.serviceIds.includes(s.id)).sort(byPosition);
  const packages = v.packages.filter((s) => !s.archivedAt || s.id === lead?.packageId).sort(byPosition);

  const submit = async () => {
    setTried(true);
    if (!lead || errors.name || errors.phone || taken) return;
    const saved = await run(
      () =>
        updateLead(lead.id, {
          name: f.name,
          company: f.company,
          // Sent only when it changed, so an untouched number is never re-checked or re-written.
          ...(digits !== lead.phone ? { phone: f.phone } : {}),
          email: f.email,
          city: f.city,
          country: f.country,
          sourceId: f.sourceId || null,
          industryId: f.industryId || null,
          serviceIds: f.serviceIds,
          packageId: f.packageId,
          billing: f.billing,
          note: f.note,
          ...(canValue ? { value: f.value ?? 0, currency: f.currency } : {}),
        }),
      'Lead saved',
    );
    if (saved) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={lead ? `Edit ${lead.name}` : 'Edit lead'}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" loading={run.pending} disabled={!!taken}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-4">
        <Field label="Name" required error={tried ? errors.name : undefined}>
          <Input value={f.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="Phone" required error={tried ? errors.phone : undefined}>
          <Input value={f.phone} onChange={(e) => set('phone', e.target.value)} inputMode="tel" invalid={!!taken} />
        </Field>
        {taken ? (
          <Banner tone="bad" className="col-span-2" title={`${taken.name} already has this number`}>
            Two leads cannot share a phone number. It belongs to {taken.ownerName}.
          </Banner>
        ) : null}
        <Field label="Company or brand">
          <Input value={f.company} onChange={(e) => set('company', e.target.value)} />
        </Field>
        <Field label="Email">
          <Input type="email" value={f.email} onChange={(e) => set('email', e.target.value)} />
        </Field>
        <Field label="City">
          <Input value={f.city} onChange={(e) => set('city', e.target.value)} />
        </Field>
        <Field label="Country">
          <Input value={f.country} onChange={(e) => set('country', e.target.value)} />
        </Field>
        <Field label="Source">
          <Select value={f.sourceId} onChange={(x) => set('sourceId', x)} options={[{ value: '', label: 'Not known' }, ...sources.map((s) => ({ value: s.id, label: s.name }))]} />
        </Field>
        <Field label="Industry">
          <Select value={f.industryId} onChange={(x) => set('industryId', x)} options={[{ value: '', label: 'Not set' }, ...industries.map((s) => ({ value: s.id, label: s.name }))]} />
        </Field>
        <Field label="Interested in" className="col-span-2">
          <Combobox multiple value={f.serviceIds} onChange={(x) => set('serviceIds', x)} options={services.map((s) => ({ value: s.id, label: s.name }))} placeholder="Choose services" />
        </Field>
        <Field label="Package they asked about">
          <Combobox value={f.packageId} onChange={(x) => set('packageId', x)} options={packages.map((p) => ({ value: p.id, label: p.name }))} clearable placeholder="None" />
        </Field>
        <Field label="Billed">
          <Select<Lead['billing']>
            value={f.billing}
            onChange={(x) => set('billing', x)}
            options={[
              { value: 'monthly', label: 'Every month' },
              { value: 'once', label: 'Once' },
            ]}
          />
        </Field>
        {canValue ? (
          <>
            <Field label="Budget">
              <MoneyInput value={f.value} onChange={(x) => set('value', x)} currency={f.currency} />
            </Field>
            <Field label="Currency">
              <Select<Currency> value={f.currency} onChange={(x) => set('currency', x)} options={v.tenant.currencies.map((c) => ({ value: c, label: `${CURRENCIES[c].symbol} ${c}` }))} />
            </Field>
          </>
        ) : null}
        <Field label="Note" className="col-span-2">
          <Textarea rows={3} value={f.note} onChange={(e) => set('note', e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
