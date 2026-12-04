/**
 * Workspace settings: who the workspace is, how it looks, what it bills in and the rules
 * that run by themselves. One form, saved once.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, RotateCcw, TriangleAlert } from 'lucide-react';
import { useAct, useView, type View } from '@/data';
import { updateWorkspace, type WorkspacePatch } from '@/data/actions';
import { docNumber, fyOf } from '@/domain/billing';
import type { BrandTheme, Currency, Tenant } from '@/domain/types';
import { plural } from '@/lib/dates';
import { CURRENCIES } from '@/lib/money';
import { applyBrand, Banner, Button, Combobox, contrast, DEFAULT_BRAND, Field, Input, NumberInput, PageHeader, Pill, Progress, readableOn, Select, Switch, Textarea, toast } from '@/ui';
import { ColorInput, confirmDiscard, Explain, HEX6, MONTH_OPTIONS, sameJson, Section, useDraft, useUnsavedGuard } from './common';

// ---------------------------------------------------------------- reference lists

/** GST state codes, as printed on a GSTIN's first two digits. */
export const GST_STATES: Array<{ value: string; label: string }> = [
  ['01', 'Jammu and Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'], ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'],
  ['11', 'Sikkim'], ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'], ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'],
  ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'], ['24', 'Gujarat'], ['26', 'Dadra and Nagar Haveli and Daman and Diu'], ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'], ['31', 'Lakshadweep'], ['32', 'Kerala'],
  ['33', 'Tamil Nadu'], ['34', 'Puducherry'], ['35', 'Andaman and Nicobar Islands'], ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh'],
].map(([value, name]) => ({ value: value!, label: `${value} · ${name}` }));

const COMMON_ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'Asia/Singapore', 'Asia/Riyadh', 'Asia/Qatar', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];

export function timezones(current?: string): string[] {
  let all: string[] = [];
  try {
    all = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    all = [];
  }
  const set = new Set(all.length ? all : COMMON_ZONES);
  if (current) set.add(current);
  return [...set].sort();
}

const BRAND_ROLES: Array<{ key: keyof BrandTheme; label: string; use: string }> = [
  { key: 'action', label: 'Action', use: 'The one primary button on a screen, and anything late or overdue.' },
  { key: 'ink', label: 'Ink', use: 'Text, dark buttons and the selected choice.' },
  { key: 'here', label: 'Here', use: 'Where you are: the page that is open in the sidebar.' },
  { key: 'focus', label: 'Focus', use: 'Today, progress bars and chart ink.' },
  { key: 'soft', label: 'Soft', use: 'Quiet accents and tinted panels.' },
];

const ALL_CURRENCIES = Object.keys(CURRENCIES) as Currency[];

// ---------------------------------------------------------------- the form

interface Form {
  name: string;
  legalName: string;
  word1: string;
  word2: string;
  logoUrl: string;
  brand: BrandTheme;
  timezone: string;
  stateCode: string;
  gstin: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  currencies: Currency[];
  fx: Record<Currency, number | null>;
  quotePrefix: string;
  gstInvoicePrefix: string;
  nonGstInvoicePrefix: string;
  dueDays: number | null;
  validityDays: number | null;
  gstRate: number | null;
  sac: string;
  terms: string;
  notes: string;
  bank: string;
  signatory: string;
  fyStartMonth: number;
  autoCreateMonth: boolean;
  prorateMonth: boolean;
  newLeadSlaMin: number | null;
  renewalReminderDays: number | null;
  approvalLinkDays: number | null;
}

function formOf(t: Tenant): Form {
  const b = t.settings.billing;
  return {
    name: t.name,
    legalName: t.legalName,
    word1: t.wordmark[0] ?? '',
    word2: t.wordmark[1] ?? '',
    logoUrl: t.logoUrl ?? '',
    brand: { ...t.brand },
    timezone: t.timezone,
    stateCode: t.stateCode ?? '',
    gstin: t.gstin ?? '',
    address: t.address,
    phone: t.phone,
    email: t.email,
    website: t.website,
    currencies: ALL_CURRENCIES.filter((c) => t.currencies.includes(c)),
    fx: { INR: t.fxRates.INR ?? null, GBP: t.fxRates.GBP ?? null, AED: t.fxRates.AED ?? null },
    quotePrefix: b.quotePrefix,
    gstInvoicePrefix: b.gstInvoicePrefix,
    nonGstInvoicePrefix: b.nonGstInvoicePrefix,
    dueDays: b.dueDays,
    validityDays: b.validityDays,
    gstRate: b.gstRate,
    sac: b.sac,
    terms: b.terms,
    notes: b.notes,
    bank: b.bank,
    signatory: b.signatory,
    fyStartMonth: t.settings.fyStartMonth,
    autoCreateMonth: t.settings.autoCreateMonth,
    prorateMonth: t.settings.prorateMonth,
    newLeadSlaMin: t.settings.newLeadSlaMin,
    renewalReminderDays: t.settings.renewalReminderDays,
    approvalLinkDays: t.settings.approvalLinkDays,
  };
}

type Problems = Partial<Record<keyof Form | `brand.${keyof BrandTheme}` | `fx.${Currency}`, string>>;

function check(f: Form, base: Currency): Problems {
  const p: Problems = {};
  if (!f.name.trim()) p.name = 'The workspace needs a name.';
  for (const r of BRAND_ROLES) if (!HEX6.test(f.brand[r.key])) p[`brand.${r.key}`] = 'Write the colour as #RRGGBB.';
  if (f.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) p.email = 'This does not look like an email address.';
  if (f.gstin.trim() && f.gstin.trim().length !== 15) p.gstin = 'A GSTIN has 15 characters.';
  for (const c of f.currencies) if (c !== base && !((f.fx[c] ?? 0) > 0)) p[`fx.${c}`] = `Say what one ${c} is worth in ${base}.`;
  if (!f.quotePrefix.trim()) p.quotePrefix = 'A series needs a prefix.';
  if (!f.gstInvoicePrefix.trim()) p.gstInvoicePrefix = 'A series needs a prefix.';
  if (!f.nonGstInvoicePrefix.trim()) p.nonGstInvoicePrefix = 'A series needs a prefix.';
  else if (f.nonGstInvoicePrefix.trim() === f.gstInvoicePrefix.trim()) p.nonGstInvoicePrefix = 'The two invoice series need different prefixes, or their numbers would collide.';
  if (f.dueDays == null || f.dueDays < 0 || f.dueDays > 365) p.dueDays = 'From 0 to 365 days.';
  if (f.validityDays == null || f.validityDays < 0 || f.validityDays > 365) p.validityDays = 'From 0 to 365 days.';
  if (f.gstRate == null || f.gstRate < 0 || f.gstRate > 100) p.gstRate = 'A percentage from 0 to 100.';
  if (f.newLeadSlaMin == null || f.newLeadSlaMin < 1 || f.newLeadSlaMin > 1440) p.newLeadSlaMin = 'From 1 minute to 24 hours (1440 minutes).';
  if (f.renewalReminderDays == null || f.renewalReminderDays < 0 || f.renewalReminderDays > 180) p.renewalReminderDays = 'From 0 to 180 days.';
  if (f.approvalLinkDays == null || f.approvalLinkDays < 1 || f.approvalLinkDays > 60) p.approvalLinkDays = 'From 1 to 60 days.';
  return p;
}

/** Only what changed goes to the action, so an untouched rule is never re-checked or re-written. */
function patchOf(a: Form, b: Form, base: Currency): WorkspacePatch {
  const p: WorkspacePatch = {};
  if (b.name !== a.name) p.name = b.name;
  if (b.legalName !== a.legalName) p.legalName = b.legalName;
  if (b.word1 !== a.word1 || b.word2 !== a.word2) p.wordmark = [b.word1, b.word2];
  if (b.logoUrl !== a.logoUrl) p.logoUrl = b.logoUrl.trim() || null;
  if (!sameJson(a.brand, b.brand)) p.brand = { ...b.brand };
  if (b.timezone !== a.timezone) p.timezone = b.timezone;
  if (b.stateCode !== a.stateCode) p.stateCode = b.stateCode || null;
  if (b.gstin !== a.gstin) p.gstin = b.gstin.trim() || null;
  if (b.address !== a.address) p.address = b.address;
  if (b.phone !== a.phone) p.phone = b.phone;
  if (b.email !== a.email) p.email = b.email;
  if (b.website !== a.website) p.website = b.website;
  if (!sameJson(a.currencies, b.currencies)) p.currencies = [...b.currencies];
  const fx: Partial<Record<Currency, number>> = {};
  for (const c of b.currencies) {
    const rate = b.fx[c];
    if (c !== base && rate != null && rate !== a.fx[c]) fx[c] = rate;
  }
  if (Object.keys(fx).length) p.fxRates = fx;

  const s: NonNullable<WorkspacePatch['settings']> = {};
  if (b.autoCreateMonth !== a.autoCreateMonth) s.autoCreateMonth = b.autoCreateMonth;
  if (b.prorateMonth !== a.prorateMonth) s.prorateMonth = b.prorateMonth;
  if (b.newLeadSlaMin !== a.newLeadSlaMin && b.newLeadSlaMin != null) s.newLeadSlaMin = b.newLeadSlaMin;
  if (b.renewalReminderDays !== a.renewalReminderDays && b.renewalReminderDays != null) s.renewalReminderDays = b.renewalReminderDays;
  if (b.approvalLinkDays !== a.approvalLinkDays && b.approvalLinkDays != null) s.approvalLinkDays = b.approvalLinkDays;
  if (b.fyStartMonth !== a.fyStartMonth) s.fyStartMonth = b.fyStartMonth;
  const bill: Partial<Tenant['settings']['billing']> = {};
  for (const k of ['quotePrefix', 'gstInvoicePrefix', 'nonGstInvoicePrefix'] as const) if (b[k] !== a[k]) bill[k] = b[k].trim();
  for (const k of ['sac', 'terms', 'notes', 'bank', 'signatory'] as const) if (b[k] !== a[k]) bill[k] = b[k];
  for (const k of ['dueDays', 'validityDays', 'gstRate'] as const) {
    const n = b[k];
    if (n !== a[k] && n != null) bill[k] = n;
  }
  if (Object.keys(bill).length) s.billing = bill;
  if (Object.keys(s).length) p.settings = s;
  return p;
}

// ---------------------------------------------------------------- brand preview

interface Warning {
  role: string;
  text: string;
}

export function brandWarnings(brand: BrandTheme): Warning[] {
  const out: Warning[] = [];
  if (!HEX6.test(brand.ink)) return out;
  const ratio = (n: number) => `${n.toFixed(1)}:1`;
  const inkOnWhite = contrast(brand.ink, '#ffffff');
  if (inkOnWhite < 7) out.push({ role: 'Ink', text: `Ink on a white card has a contrast of ${ratio(inkOnWhite)}. Body text reads comfortably from 7:1.` });
  for (const key of ['action', 'here', 'focus'] as const) {
    const color = brand[key];
    if (!HEX6.test(color)) continue;
    const on = readableOn(color, brand.ink);
    const c = contrast(color, on);
    const label = BRAND_ROLES.find((r) => r.key === key)!.label;
    if (c < 4.5) out.push({ role: label, text: `The best text colour on ${label.toLowerCase()} (${on === '#ffffff' ? 'white' : 'the ink'}) only reaches ${ratio(c)}. Labels need 4.5:1 to read well: go darker or lighter.` });
  }
  if (HEX6.test(brand.action)) {
    const lateText = contrast(brand.action, '#ffffff');
    if (lateText < 3) out.push({ role: 'Action', text: `Late and overdue marks are drawn in the action colour on white, where it reaches ${ratio(lateText)}. Under 3:1 they are easy to miss.` });
  }
  return out;
}

function BrandPreview({ brand, word1, word2 }: { brand: BrandTheme; word1: string; word2: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Only this box is re-branded. The rest of the page keeps the saved colours until Save.
    applyBrand(brand, box.current);
  }, [brand]);
  return (
    <div ref={box} data-testid="brand-preview" aria-label="Preview of these colours" className="flex flex-col gap-3 rounded-pop border border-line bg-bg p-3.5 text-ink">
      <div className="flex items-center gap-3">
        <span className="grid h-9 min-w-9 place-items-center rounded-[10px] bg-ink px-2 text-[13px] font-bold text-white">
          {(word1 || 'W').slice(0, 1)}
          <span className="text-here">{(word2 || '.').slice(0, 1)}</span>
        </span>
        <span className="text-md font-semibold tracking-[0.04em]">
          {word1 || 'WORK'} <span className="font-normal text-ink2">{word2 || 'SPACE'}</span>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" tabIndex={-1}>
          Primary action
        </Button>
        <Button variant="dark" size="sm" tabIndex={-1}>
          Dark button
        </Button>
        <span className="inline-flex h-[34px] items-center rounded-btn bg-here px-3 text-base font-semibold text-on-here">Page you are on</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone="bad" icon={TriangleAlert}>
          2 days late
        </Pill>
        <span className="inline-flex h-[22px] items-center rounded-full bg-focus px-2.5 text-xs font-semibold text-on-focus">Today</span>
        <span className="inline-flex h-[22px] items-center rounded-full border border-soft-line bg-soft-tint px-2.5 text-xs font-medium text-ink">Soft accent</span>
      </div>
      <div className="flex items-center gap-3">
        <span className="text-xs text-ink2">Month so far</span>
        <Progress value={14} max={22} tone="focus" label="Example progress" />
        <span className="num text-xs font-semibold text-ink">14 of 22</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- next numbers

function nextNumbers(v: View, f: Form): Array<{ label: string; number: string; exact: boolean }> {
  const fy = fyOf(v.today, f.fyStartMonth);
  const fromNumbers = (numbers: Array<string | null>, prefix: string) => {
    const head = `${prefix}/${fy}/`;
    let max = 0;
    for (const n of numbers) if (n?.startsWith(head)) max = Math.max(max, Number(n.slice(head.length)) || 0);
    return max + 1;
  };
  const seesQuotes = v.scope('quotes.view') === 'all';
  const seesInvoices = v.scope('invoices.view') === 'all';
  const invoiceSeq = (series: 'gst' | 'non_gst') => v.invoices.filter((i) => i.series === series && i.fy === fy && i.seq != null).reduce((n, i) => Math.max(n, i.seq ?? 0), 0) + 1;
  const q = f.quotePrefix.trim() || '?';
  const g = f.gstInvoicePrefix.trim() || '?';
  const x = f.nonGstInvoicePrefix.trim() || '?';
  return [
    { label: 'Next quotation', number: docNumber(q, fy, seesQuotes ? fromNumbers(v.quotations.map((d) => d.number), q) : 1), exact: seesQuotes },
    { label: 'Next GST invoice', number: docNumber(g, fy, seesInvoices ? invoiceSeq('gst') : 1), exact: seesInvoices },
    { label: 'Next invoice without GST', number: docNumber(x, fy, seesInvoices ? invoiceSeq('non_gst') : 1), exact: seesInvoices },
  ];
}

// ---------------------------------------------------------------- the page

function RuleRow({ title, children, control }: { title: string; children: React.ReactNode; control: React.ReactNode }) {
  return (
    <div className="flex items-start gap-4 border-b border-line2 py-3 first:pt-0 last:border-b-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <div className="text-base font-semibold">{title}</div>
        <Explain className="mt-0.5">{children}</Explain>
      </div>
      <div className="flex flex-none items-center gap-2">{control}</div>
    </div>
  );
}

export default function Workspace() {
  const v = useView();
  const run = useAct();
  const t = v.tenant;
  const base = t.baseCurrency;
  const stored = useMemo(() => formOf(t), [t]);
  const { draft: f, set, dirty, reset } = useDraft(stored);
  const [tried, setTried] = useState(false);
  useUnsavedGuard(dirty);

  const problems = useMemo(() => check(f, base), [f, base]);
  const err = (key: keyof Problems) => (tried ? problems[key] : undefined);
  const put = <K extends keyof Form>(key: K, value: Form[K]) => set((d) => ({ ...d, [key]: value }));
  const text = (key: 'name' | 'legalName' | 'word1' | 'word2' | 'logoUrl' | 'gstin' | 'phone' | 'email' | 'website' | 'quotePrefix' | 'gstInvoicePrefix' | 'nonGstInvoicePrefix' | 'sac' | 'signatory') => ({
    value: f[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => put(key, e.target.value),
  });

  const zones = useMemo(() => timezones(t.timezone).map((z) => ({ value: z, label: z.replace(/_/g, ' ') })), [t.timezone]);
  const warnings = useMemo(() => brandWarnings(f.brand), [f.brand]);
  const numbers = nextNumbers(v, f);
  const numbered = v.invoices.some((i) => i.seq != null);
  const billedIn = (c: Currency) => v.clients.filter((x) => x.currency === c && !x.archivedAt).length;

  const save = async () => {
    setTried(true);
    if (Object.keys(problems).length) {
      toast.error('Some fields need another look', { description: Object.values(problems)[0] });
      return;
    }
    const ok = await run(() => updateWorkspace(patchOf(stored, f, base)), 'Workspace settings saved');
    if (ok) {
      setTried(false);
      reset();
    }
  };
  const discard = async () => {
    if (await confirmDiscard()) {
      reset();
      setTried(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Workspace"
        sub={dirty ? 'Unsaved changes' : 'Everything here applies to the whole workspace'}
        actions={
          <>
            <Button variant="ghost" disabled={!dirty || run.pending} onClick={discard}>
              Discard
            </Button>
            <Button variant="primary" disabled={!dirty} loading={run.pending} onClick={save}>
              Save changes
            </Button>
          </>
        }
      />

      <Section title="Identity" sub="What the workspace is called, on screen and on documents">
        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
          <Field label="Workspace name" required error={err('name')} hint="Shown in the sidebar, the browser tab and emails.">
            <Input {...text('name')} />
          </Field>
          <Field label="Legal name" hint="Printed on quotations and invoices. Leave empty to use the workspace name.">
            <Input {...text('legalName')} />
          </Field>
          <Field label="Wordmark, first word" hint="Drawn bold. Saved in capitals.">
            <Input {...text('word1')} maxLength={18} />
          </Field>
          <Field label="Wordmark, second word" hint="Drawn light, after the first.">
            <Input {...text('word2')} maxLength={18} />
          </Field>
          <Field label="Logo address" className="col-span-2" hint="A link to an image. When set, it replaces the typed wordmark in the sidebar and on documents.">
            <Input {...text('logoUrl')} type="url" placeholder="https://" />
          </Field>
        </div>
      </Section>

      <Section
        title="Brand colours"
        sub="Five roles. Every screen reads them, so the whole tool changes at once when you save"
        action={
          <Button size="sm" variant="ghost" icon={RotateCcw} disabled={sameJson(f.brand, DEFAULT_BRAND)} onClick={() => put('brand', { ...DEFAULT_BRAND })}>
            Use the default colours
          </Button>
        }
      >
        <div className="grid grid-cols-[minmax(0,1fr)_360px] gap-5">
          <div className="flex flex-col gap-3">
            {BRAND_ROLES.map((r) => (
              <div key={r.key} className="grid grid-cols-[150px_minmax(0,1fr)] items-start gap-3">
                <Field label={r.label} error={err(`brand.${r.key}`)}>
                  <ColorInput value={f.brand[r.key]} onChange={(value) => put('brand', { ...f.brand, [r.key]: value })} />
                </Field>
                <Explain className="pt-[26px]">{r.use}</Explain>
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-3">
            <BrandPreview brand={f.brand} word1={f.word1} word2={f.word2} />
            <Explain>The preview uses the colours as typed. The rest of the page keeps the saved ones until you save.</Explain>
            {warnings.length ? (
              <Banner tone="warn" title={`${plural(warnings.length, 'colour')} may be hard to read`}>
                <ul className="flex list-disc flex-col gap-1 pl-4">
                  {warnings.map((w) => (
                    <li key={w.role + w.text}>{w.text}</li>
                  ))}
                </ul>
              </Banner>
            ) : (
              <Banner tone="ok">Text on each of these colours is readable.</Banner>
            )}
          </div>
        </div>
      </Section>

      <Section title="Region and tax" sub="Where the workspace keeps time and how it is taxed">
        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
          <Field label="Timezone" hint="Decides what “today” is: attendance, due dates and the month all follow it.">
            <Combobox value={f.timezone} onChange={(z) => z && put('timezone', z)} options={zones} searchable />
          </Field>
          <Field label="Country" hint="Set when the workspace was created. It cannot be changed here.">
            <Input value={t.country} readOnly disabled />
          </Field>
          <Field label="GST state" hint="Your own state. A client in the same state is charged CGST and SGST; any other state, IGST.">
            <Select value={f.stateCode} onChange={(s) => put('stateCode', s)} options={[{ value: '', label: 'Not registered for GST' }, ...GST_STATES]} />
          </Field>
          <Field label="GSTIN" error={err('gstin')} hint="Needed before a GST invoice can be approved. Saved in capitals.">
            <Input {...text('gstin')} maxLength={15} className="num" />
          </Field>
        </div>
      </Section>

      <Section title="Contact" sub="Printed in the header of quotations and invoices">
        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
          <Field label="Address" className="col-span-2">
            <Textarea value={f.address} onChange={(e) => put('address', e.target.value)} rows={2} />
          </Field>
          <Field label="Phone">
            <Input {...text('phone')} type="tel" />
          </Field>
          <Field label="Email" error={err('email')}>
            <Input {...text('email')} type="email" />
          </Field>
          <Field label="Website">
            <Input {...text('website')} />
          </Field>
        </div>
      </Section>

      <Section title="Currencies" sub={`${CURRENCIES[base].name} (${base}) is the workspace’s own currency: totals and dashboards are in it`}>
        <div className="flex flex-col">
          {ALL_CURRENCIES.map((c) => {
            const on = f.currencies.includes(c);
            const isBase = c === base;
            const clients = isBase ? 0 : billedIn(c);
            const locked = isBase || (on && clients > 0);
            return (
              <div key={c} className="flex items-start gap-4 border-b border-line2 py-3 first:pt-0 last:border-b-0 last:pb-0">
                <div className="w-[220px] flex-none">
                  <Switch
                    checked={on}
                    disabled={locked}
                    label={`${c} · ${CURRENCIES[c].name}`}
                    onChange={(next) => put('currencies', ALL_CURRENCIES.filter((x) => (x === c ? next : f.currencies.includes(x))))}
                  />
                  <Explain className="mt-1 pl-[46px]">
                    {isBase ? 'The home currency. It stays on.' : clients > 0 && on ? `${plural(clients, 'client')} ${clients === 1 ? 'is' : 'are'} billed in ${c}. Move ${clients === 1 ? 'that client' : 'them'} to another currency before switching it off.` : on ? 'Offered on leads, quotations, clients and invoices.' : 'Not offered.'}
                  </Explain>
                </div>
                {!isBase && on ? (
                  <Field label={`One ${c} in ${base}`} error={err(`fx.${c}`)} className="w-[200px]">
                    <NumberInput value={f.fx[c]} onChange={(n) => put('fx', { ...f.fx, [c]: n })} min={0} decimals={4} left={<span className="text-xs text-ink3">{CURRENCIES[base].symbol}</span>} />
                  </Field>
                ) : null}
                {!isBase && on ? (
                  <Explain className="min-w-0 flex-1 pt-[26px]">
                    Used to add {c} lead values, invoices and receipts into {base} totals on the pipeline and dashboards. An invoice keeps the rate of the day it was approved, so changing this never rewrites one.
                  </Explain>
                ) : null}
              </div>
            );
          })}
        </div>
      </Section>

      <Section title="Billing" sub="Defaults for every new quotation and invoice. A document already made keeps what it was made with">
        <div className="grid grid-cols-3 gap-x-4 gap-y-3.5">
          <Field label="Quotation prefix" required error={err('quotePrefix')}>
            <Input {...text('quotePrefix')} className="num" />
          </Field>
          <Field label="GST invoice prefix" required error={err('gstInvoicePrefix')}>
            <Input {...text('gstInvoicePrefix')} className="num" />
          </Field>
          <Field label="Prefix for invoices without GST" required error={err('nonGstInvoicePrefix')}>
            <Input {...text('nonGstInvoicePrefix')} className="num" />
          </Field>
          <div className="col-span-3 flex flex-wrap items-center gap-x-6 gap-y-1.5 rounded-pop bg-bg px-3.5 py-2.5">
            {numbers.map((n) => (
              <span key={n.label} className="text-sm text-ink2">
                {n.exact ? n.label : `${n.label}, for example`} <b className="num font-semibold text-ink">{n.number}</b>
              </span>
            ))}
            <span className="text-xs text-ink3">A number is given when a document is approved, and never reused. Each series counts by itself and restarts with the financial year.</span>
          </div>
          <Field label="Financial year starts in" hint={numbered ? 'Locked: invoices have been numbered in this year’s series.' : 'Invoice numbers restart in this month. It locks once an invoice is numbered.'}>
            <Select value={String(f.fyStartMonth)} onChange={(m) => put('fyStartMonth', Number(m))} options={MONTH_OPTIONS} disabled={numbered} />
          </Field>
          <Field label="Days to pay" error={err('dueDays')} hint="An invoice’s due date is its date plus this.">
            <NumberInput value={f.dueDays} onChange={(n) => put('dueDays', n)} min={0} max={365} />
          </Field>
          <Field label="Quotation valid for (days)" error={err('validityDays')} hint="A quotation’s “valid until” is its date plus this.">
            <NumberInput value={f.validityDays} onChange={(n) => put('validityDays', n)} min={0} max={365} />
          </Field>
          <Field label="GST rate (%)" error={err('gstRate')} hint="Applied to new documents that charge GST.">
            <NumberInput value={f.gstRate} onChange={(n) => put('gstRate', n)} min={0} max={100} decimals={2} />
          </Field>
          <Field label="SAC code" hint="The service code printed on each line unless a service has its own.">
            <Input {...text('sac')} className="num" />
          </Field>
          <Field label="Signatory" hint="The name under “Authorised signatory”.">
            <Input {...text('signatory')} />
          </Field>
          <Field label="Terms" className="col-span-3" hint="Printed at the foot of every quotation and invoice.">
            <Textarea value={f.terms} onChange={(e) => put('terms', e.target.value)} rows={3} />
          </Field>
          <Field label="Notes" className="col-span-3" hint="A closing line, such as a thank-you.">
            <Textarea value={f.notes} onChange={(e) => put('notes', e.target.value)} rows={2} />
          </Field>
          <Field label="Bank details" className="col-span-3" hint="Where a client pays. Printed on invoices.">
            <Textarea value={f.bank} onChange={(e) => put('bank', e.target.value)} rows={3} />
          </Field>
        </div>
      </Section>

      <Section title="Automation" sub="Rules that run without anyone asking">
        <div className="flex flex-col">
          <RuleRow title="Create each month’s tasks on the 1st" control={<Switch checked={f.autoCreateMonth} onChange={(on) => put('autoCreateMonth', on)} aria-label="Create each month’s tasks on the 1st" />}>
            {f.autoCreateMonth
              ? 'On: on the 1st, every running retainer’s plan becomes that month’s tasks, and a new or changed plan creates its tasks straight away.'
              : 'Off: nothing is created by itself. Someone opens each client’s plan and creates the month from there.'}
          </RuleRow>
          <RuleRow title="Prorate a part month" control={<Switch checked={f.prorateMonth} onChange={(on) => put('prorateMonth', on)} aria-label="Prorate a part month" />}>
            {f.prorateMonth
              ? 'On: a retainer that starts, ends or is paused part-way through a month owes a share of that month’s deliverables, by working days.'
              : 'Off: a retainer owes the full month’s deliverables however few days of the month it runs.'}
          </RuleRow>
          <RuleRow
            title="Answer a new lead within"
            control={
              <>
                <NumberInput value={f.newLeadSlaMin} onChange={(n) => put('newLeadSlaMin', n)} min={1} max={1440} className="w-[88px]" aria-label="Minutes to answer a new lead" invalid={!!err('newLeadSlaMin')} />
                <span className="text-sm text-ink2">minutes</span>
              </>
            }
          >
            {err('newLeadSlaMin') ?? 'A new lead nobody has contacted for longer than this is flagged as waiting, in the lead list and to its owner.'}
          </RuleRow>
          <RuleRow
            title="Remind about a renewal"
            control={
              <>
                <NumberInput value={f.renewalReminderDays} onChange={(n) => put('renewalReminderDays', n)} min={0} max={180} className="w-[88px]" aria-label="Days before a retainer ends" invalid={!!err('renewalReminderDays')} />
                <span className="text-sm text-ink2">days before it ends</span>
              </>
            }
          >
            {err('renewalReminderDays') ?? 'A monthly retainer ending within this many days shows as a renewal to chase, and its account lead is told.'}
          </RuleRow>
          <RuleRow
            title="A client approval link lasts"
            control={
              <>
                <NumberInput value={f.approvalLinkDays} onChange={(n) => put('approvalLinkDays', n)} min={1} max={60} className="w-[88px]" aria-label="Days an approval link lasts" invalid={!!err('approvalLinkDays')} />
                <span className="text-sm text-ink2">days</span>
              </>
            }
          >
            {err('approvalLinkDays') ?? 'The link a client opens to approve work stops working this many days after it is sent. Links already sent keep the date they were given.'}
          </RuleRow>
        </div>
      </Section>

      {dirty ? (
        <div className="sticky bottom-0 z-10 flex items-center gap-3 rounded-card border border-line bg-white px-[18px] py-3 shadow-fly">
          <span className="text-base font-semibold">You have unsaved changes</span>
          <span className="text-sm text-ink2">Nothing changes for anyone until you save.</span>
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={discard} disabled={run.pending}>
            Discard
          </Button>
          <Button variant="dark" size="sm" iconRight={ArrowRight} loading={run.pending} onClick={save}>
            Save
          </Button>
        </div>
      ) : null}
    </>
  );
}
