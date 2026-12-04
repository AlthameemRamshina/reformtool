/**
 * The lead dialogs: a follow-up (new or moved), finishing one, logging a call, losing a
 * lead, adding a lead, and turning a won lead into a client.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { now, useAct, useView } from '@/data';
import { addFollowUp, completeFollowUp, convertLead, createLead, leadPhoneTaken, logLeadActivity, moveFollowUp, setLeadStage, type ConvertInput } from '@/data/actions';
import { canEditLead } from '@/domain/access';
import { suggestGstMode } from '@/domain/billing';
import type { Currency, FollowUp, FollowUpType, ID, Lead } from '@/domain/types';
import { addDays, addMonthsToDate, dateOfTs, fmtDate, hhmm, minutesOf, timeOfTs, tsOf, type ISODate } from '@/lib/dates';
import { CURRENCIES, fmtMoney } from '@/lib/money';
import { normalizePhone } from '@/lib/util';
import { useOpenLead } from '@/shell/drawers';
import { Banner, Button, Checkbox, Combobox, DateInput, Dialog, Field, Input, LinkButton, MoneyInput, NumberInput, Segmented, Select, Switch, Textarea, TimeInput, type ComboOption } from '@/ui';
import { ownerOptions, SCORE_LABEL, TYPE_LABEL } from './parts';

const TYPES: FollowUpType[] = ['call', 'whatsapp', 'meeting', 'email'];
const typeOptions = TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }));

/** The next sensible time to follow up: the next full hour today if there is one in working hours, else 10:00 tomorrow. */
function defaultWhen(nowTs: string, tz: string, today: ISODate): { date: ISODate; time: string } {
  const mins = minutesOf(timeOfTs(nowTs, tz));
  const next = Math.ceil((mins + 15) / 60) * 60;
  if (next <= 18 * 60) return { date: today, time: hhmm(Math.max(next, 9 * 60 + 30)) };
  return { date: addDays(today, 1), time: '10:00' };
}

function WhenFields({ date, time, onDate, onTime, min, error }: { date: ISODate | ''; time: string; onDate: (d: ISODate | '') => void; onTime: (t: string) => void; min: ISODate; error?: string }) {
  return (
    <div className="grid grid-cols-[1fr_140px] gap-3">
      <Field label="Day" required error={error}>
        <DateInput value={date} onChange={onDate} min={min} />
      </Field>
      <Field label="Time" required>
        <TimeInput value={time} onChange={onTime} />
      </Field>
    </div>
  );
}

// ---------------------------------------------------------------- a follow-up, new or moved

export interface FollowUpDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The lead it is for. Leave out to choose one in the dialog. */
  leadId?: ID | null;
  /** Given: this follow-up is being moved, not a new one added. */
  moving?: FollowUp | null;
}

export function FollowUpDialog({ open, onOpenChange, leadId, moving }: FollowUpDialogProps) {
  const v = useView();
  const run = useAct();
  const [lead, setLead] = useState<ID | null>(leadId ?? null);
  const [date, setDate] = useState<ISODate | ''>('');
  const [time, setTime] = useState('10:00');
  const [type, setType] = useState<FollowUpType>('call');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!open) return;
    // A new one defaults to the next free hour; a moved one keeps its time of day.
    const when = defaultWhen(now(), v.tz, v.today);
    setLead(moving?.leadId ?? leadId ?? null);
    // An overdue one is usually pulled to today; one still ahead is usually pushed a day.
    const due = moving ? dateOfTs(moving.dueAt, v.tz) : null;
    setDate(due ? (due < v.today ? v.today : addDays(due, 1)) : when.date);
    setTime(moving ? timeOfTs(moving.dueAt, v.tz) : when.time);
    setType(moving?.type ?? 'call');
    setNote(moving?.note ?? '');
    setTried(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const leads = useMemo<ComboOption[]>(
    () =>
      v.leads
        .filter((l) => !l.archivedAt && v.leadStage(l.stageId)?.type !== 'lost' && canEditLead(v.access, l))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((l) => ({ value: l.id, label: l.name, sub: [l.company, v.leadStage(l.stageId)?.name].filter(Boolean).join(' · ') })),
    [v],
  );
  const ok = !!lead && !!date && /^\d\d:\d\d$/.test(time);
  const submit = async () => {
    setTried(true);
    if (!ok || !lead || !date) return;
    const dueAt = tsOf(date, time, v.tz);
    const done = moving ? await run(() => moveFollowUp(moving.id, dueAt, note), 'Follow-up moved') : await run(() => addFollowUp(lead, { dueAt, type, note }), 'Follow-up set');
    if (done) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={moving ? 'Move this follow-up' : 'New follow-up'}
      description={moving ? `It was due ${fmtDate(dateOfTs(moving.dueAt, v.tz))}. ${moving.moved ? `It has been moved ${moving.moved} time${moving.moved === 1 ? '' : 's'} already.` : ''}` : undefined}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" loading={run.pending}>
            {moving ? 'Move' : 'Set follow-up'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {!leadId && !moving ? (
          <Field label="Lead" required error={tried && !lead ? 'Choose the lead.' : undefined}>
            <Combobox value={lead} onChange={setLead} options={leads} searchable placeholder="Choose a lead" emptyText="No open lead matches" />
          </Field>
        ) : null}
        <WhenFields date={date} time={time} onDate={setDate} onTime={setTime} min={v.today} error={tried && !date ? 'Choose the day.' : undefined} />
        {moving ? null : (
          <Field label="How">
            <Segmented<FollowUpType> value={type} onChange={setType} options={typeOptions} />
          </Field>
        )}
        <Field label="What to do">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Share the package options" />
        </Field>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- finishing a follow-up

export function CompleteDialog({ followUp, onOpenChange }: { followUp: FollowUp | null; onOpenChange: (open: boolean) => void }) {
  const v = useView();
  const run = useAct();
  const [outcome, setOutcome] = useState('');
  const [again, setAgain] = useState(true);
  const [date, setDate] = useState<ISODate | ''>('');
  const [time, setTime] = useState('10:00');
  const [type, setType] = useState<FollowUpType>('call');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const lead = followUp ? v.leads.find((l) => l.id === followUp.leadId) : undefined;

  useEffect(() => {
    if (!followUp) return;
    setOutcome('');
    setAgain(true);
    setDate(addDays(v.today, 2));
    setTime(timeOfTs(followUp.dueAt, v.tz));
    setType(followUp.type);
    setNote('');
    setTried(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followUp?.id]);

  const submit = async () => {
    setTried(true);
    if (!followUp || !outcome.trim() || (again && !date)) return;
    const next = again && date ? { dueAt: tsOf(date, time, v.tz), type, note } : undefined;
    const done = await run(() => completeFollowUp(followUp.id, outcome, next), next ? 'Done, and the next one is set' : 'Follow-up done');
    if (done) onOpenChange(false);
  };

  return (
    <Dialog
      open={!!followUp}
      onOpenChange={onOpenChange}
      size="sm"
      title="Follow-up done"
      description={lead ? `${TYPE_LABEL[followUp!.type]} with ${lead.name}${followUp!.note ? `: ${followUp!.note}` : ''}` : undefined}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" loading={run.pending}>
            Mark done
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="What happened" required error={tried && !outcome.trim() ? 'Say what happened, in a line.' : undefined}>
          <Textarea rows={2} autoFocus value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="Liked the samples, wants the quote by Friday" />
        </Field>
        <Switch checked={again} onChange={setAgain} label="Set the next follow-up" />
        {again ? (
          <>
            <WhenFields date={date} time={time} onDate={setDate} onTime={setTime} min={v.today} error={tried && !date ? 'Choose the day.' : undefined} />
            <Field label="How">
              <Segmented<FollowUpType> value={type} onChange={setType} options={typeOptions} />
            </Field>
            <Field label="What to do">
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Send the quotation" />
            </Field>
          </>
        ) : (
          <Banner tone="warn">An open lead with no next follow-up is easy to forget.</Banner>
        )}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- logging what happened

export type LogKind = 'call' | 'whatsapp' | 'meeting' | 'email' | 'note';
const LOG_TITLE: Record<LogKind, string> = { call: 'Log a call', whatsapp: 'Log a WhatsApp message', meeting: 'Log a meeting', email: 'Log an email', note: 'Add a note' };

export function LogDialog({ lead, kind, onOpenChange }: { lead: Lead | null; kind: LogKind | null; onOpenChange: (open: boolean) => void }) {
  const run = useAct();
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (kind) {
      setText('');
      setTried(false);
    }
  }, [kind]);
  const submit = async () => {
    setTried(true);
    if (!lead || !kind || !text.trim()) return;
    if (await run(() => logLeadActivity(lead.id, kind, text), 'Added to the lead’s history')) onOpenChange(false);
  };
  return (
    <Dialog
      open={!!lead && !!kind}
      onOpenChange={onOpenChange}
      size="sm"
      title={kind ? LOG_TITLE[kind] : ''}
      description={lead ? `With ${lead.name}. The first thing logged on a new lead also stops its answer clock.` : undefined}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" loading={run.pending}>
            Save
          </Button>
        </>
      }
    >
      <Field label="What happened" required error={tried && !text.trim() ? 'Write what happened.' : undefined}>
        <Textarea rows={3} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Wants the festive poster pack first, reels from January" />
      </Field>
    </Dialog>
  );
}

// ---------------------------------------------------------------- losing a lead

export function LostDialog({ lead, stageId, onOpenChange }: { lead: Lead | null; stageId: ID | null; onOpenChange: (open: boolean) => void }) {
  const v = useView();
  const run = useAct();
  const [reason, setReason] = useState<string>('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const open = !!lead && !!stageId;
  useEffect(() => {
    if (open) {
      setReason('');
      setNote('');
      setTried(false);
    }
  }, [open]);
  const reasons = v.lostReasons.filter((r) => !r.archivedAt).sort((a, b) => a.position - b.position);
  const openFollowUps = lead ? v.followUps.filter((f) => f.leadId === lead.id && !f.doneAt).length : 0;
  const submit = async () => {
    setTried(true);
    if (!lead || !stageId || !reason) return;
    if (await run(() => setLeadStage(lead.id, stageId, { lostReasonId: reason, lostNote: note }), `${lead.name} marked lost`)) onOpenChange(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={lead ? `Why was ${lead.name} lost?` : ''}
      description="Every loss has a reason, so the Sales dashboard can show where leads go."
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="danger" type="submit" loading={run.pending}>
            Mark lost
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Reason" required error={tried && !reason ? 'Choose why the lead was lost.' : undefined}>
          <Select value={reason} onChange={setReason} placeholder="Choose a reason" options={reasons.map((r) => ({ value: r.id, label: r.name }))} />
        </Field>
        <Field label="Anything worth remembering">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Went with a freelancer for half the price" />
        </Field>
        {openFollowUps ? <Banner tone="info">{openFollowUps === 1 ? 'Its open follow-up is closed too.' : `Its ${openFollowUps} open follow-ups are closed too.`} The lead can be reopened later.</Banner> : null}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- a new lead

export function NewLeadDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const v = useView();
  const run = useAct();
  const openLead = useOpenLead();
  const canAssign = v.can('leads.assign');
  const canValue = v.can('leads.value');
  const blank = { name: '', company: '', phone: '', email: '', city: '', sourceId: '', industryId: '', serviceIds: [] as string[], packageId: null as string | null, value: null as number | null, currency: v.tenant.baseCurrency as Currency, billing: 'monthly' as Lead['billing'], ownerId: v.me as string | null, score: 'warm' as Lead['score'], note: '', answered: false };
  const [f, setF] = useState(blank);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (open) {
      setF(blank);
      setTried(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const set = <K extends keyof typeof blank>(key: K, value: (typeof blank)[K]) => setF((x) => ({ ...x, [key]: value }));

  const digits = normalizePhone(f.phone);
  const phoneBad = digits.length < 8 || digits.length > 15;
  // The same check the action makes, shown while typing so nobody fills the form for a lead that exists.
  const taken = useMemo(() => (phoneBad ? null : leadPhoneTaken(f.phone)), [f.phone, phoneBad, v.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const errors = { name: !f.name.trim() ? 'Enter the lead’s name.' : '', phone: !f.phone.trim() ? 'Enter the phone number.' : phoneBad ? 'Enter the phone number with its country or area code.' : '' };

  const sources = v.leadSources.filter((s) => !s.archivedAt).sort((a, b) => a.position - b.position);
  const industries = v.industries.filter((s) => !s.archivedAt).sort((a, b) => a.position - b.position);
  const services = v.services.filter((s) => !s.archivedAt).sort((a, b) => a.position - b.position);
  const packages = v.packages.filter((s) => !s.archivedAt).sort((a, b) => a.position - b.position);

  const submit = async () => {
    setTried(true);
    if (errors.name || errors.phone || taken) return;
    const lead = await run(
      () =>
        createLead({
          name: f.name,
          company: f.company,
          phone: f.phone,
          email: f.email,
          city: f.city,
          sourceId: f.sourceId || null,
          industryId: f.industryId || null,
          serviceIds: f.serviceIds,
          packageId: f.packageId,
          ...(canValue ? { value: f.value ?? 0, currency: f.currency, billing: f.billing } : {}),
          ownerId: canAssign ? f.ownerId : v.me,
          score: f.score,
          note: f.note,
          answered: f.answered,
        }),
      'Lead added',
    );
    if (lead) {
      onOpenChange(false);
      openLead(lead.id);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="New lead"
      description="One list for every enquiry, wherever it came from. The phone number is how duplicates are caught."
      dismissible={!f.name && !f.phone}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" loading={run.pending} disabled={!!taken}>
            Add lead
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-4">
        <Field label="Name" required error={tried ? errors.name : undefined}>
          <Input value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus placeholder="Who got in touch" />
        </Field>
        <Field label="Phone" required error={tried ? errors.phone : undefined} hint="With the country code if it is not an Indian number.">
          <Input value={f.phone} onChange={(e) => set('phone', e.target.value)} inputMode="tel" placeholder="98470 12345" invalid={!!taken} />
        </Field>
        {taken ? (
          <Banner
            tone="bad"
            className="col-span-2"
            title={taken.archived ? `${taken.name} has this number and was archived` : `${taken.name} already has this number`}
            action={
              taken.canOpen ? (
                <Button
                  size="sm"
                  onClick={() => {
                    onOpenChange(false);
                    openLead(taken.id);
                  }}
                >
                  Open that lead
                </Button>
              ) : undefined
            }
          >
            {taken.canOpen ? `Owned by ${taken.ownerName}. Work on the lead that exists instead of adding it twice.` : `It belongs to ${taken.ownerName}. Ask them, or a sales lead, about it.`}
          </Banner>
        ) : null}
        <Field label="Company or brand">
          <Input value={f.company} onChange={(e) => set('company', e.target.value)} />
        </Field>
        <Field label="Email">
          <Input type="email" value={f.email} onChange={(e) => set('email', e.target.value)} />
        </Field>
        <Field label="Source" hint="Where the enquiry came from.">
          <Select value={f.sourceId} onChange={(x) => set('sourceId', x)} placeholder="Not known" options={[{ value: '', label: 'Not known' }, ...sources.map((s) => ({ value: s.id, label: s.name }))]} />
        </Field>
        <Field label="City">
          <Input value={f.city} onChange={(e) => set('city', e.target.value)} />
        </Field>
        <Field label="Interested in" className="col-span-2">
          <Combobox multiple value={f.serviceIds} onChange={(x) => set('serviceIds', x)} options={services.map((s) => ({ value: s.id, label: s.name }))} placeholder="Choose services" />
        </Field>
        <Field label="Industry">
          <Select value={f.industryId} onChange={(x) => set('industryId', x)} placeholder="Not set" options={[{ value: '', label: 'Not set' }, ...industries.map((s) => ({ value: s.id, label: s.name }))]} />
        </Field>
        <Field label="Package they asked about">
          <Combobox value={f.packageId} onChange={(x) => set('packageId', x)} options={packages.map((p) => ({ value: p.id, label: p.name }))} clearable placeholder="None" />
        </Field>
        {canValue ? (
          <>
            <Field label="Budget">
              <MoneyInput value={f.value} onChange={(x) => set('value', x)} currency={f.currency} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Currency">
                <Select<Currency> value={f.currency} onChange={(x) => set('currency', x)} options={v.tenant.currencies.map((c) => ({ value: c, label: `${CURRENCIES[c].symbol} ${c}` }))} />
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
            </div>
          </>
        ) : null}
        <Field label="Owner" hint={canAssign ? undefined : 'Leads you add are yours. A sales lead can give them to someone else.'}>
          <Combobox value={f.ownerId} onChange={(x) => set('ownerId', x)} options={ownerOptions(v)} clearable={canAssign} disabled={!canAssign} placeholder="Unassigned" searchable />
        </Field>
        <Field label="How warm">
          <Segmented<Lead['score']> value={f.score} onChange={(x) => set('score', x)} options={(['hot', 'warm', 'cold'] as const).map((s) => ({ value: s, label: SCORE_LABEL[s] }))} />
        </Field>
        <Field label="Note" className="col-span-2">
          <Textarea rows={2} value={f.note} onChange={(e) => set('note', e.target.value)} placeholder="What they asked for, in their words" />
        </Field>
        <div className="col-span-2">
          <Checkbox checked={f.answered} onChange={(x) => set('answered', x)} label={`Someone has already answered them (otherwise the ${v.tenant.settings.newLeadSlaMin}-minute answer clock starts now)`} />
        </div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- a won lead becomes a client

export function ConvertDialog({ lead, onOpenChange }: { lead: Lead | null; onOpenChange: (open: boolean) => void }) {
  const v = useView();
  const run = useAct();
  const navigate = useNavigate();
  const pkgs = v.packages.filter((p) => !p.archivedAt).sort((a, b) => a.position - b.position);
  const start = () => {
    const pkg = lead?.packageId ? pkgs.find((p) => p.id === lead.packageId) : undefined;
    const currency = lead?.currency ?? v.tenant.baseCurrency;
    const cycle: 'monthly' | 'one_time' = pkg ? pkg.cycle : lead?.billing === 'once' ? 'one_time' : 'monthly';
    return {
      name: lead?.company || lead?.name || '',
      contactName: lead?.name ?? '',
      contactPhone: lead?.phone ?? '',
      contactEmail: lead?.email ?? '',
      city: lead?.city ?? '',
      country: lead?.country || v.tenant.country,
      industryId: lead?.industryId ?? '',
      accountManagerId: null as string | null,
      currency,
      billsWithGst: (lead?.country || v.tenant.country) === v.tenant.country && !!v.tenant.gstin,
      stateCode: v.tenant.stateCode ?? '',
      gstin: '',
      withRetainer: true,
      retainerName: pkg?.name ?? (cycle === 'monthly' ? 'Monthly retainer' : 'Project'),
      packageId: pkg?.id ?? (null as string | null),
      amount: (lead?.value || pkg?.prices[currency] || null) as number | null,
      cycle,
      startOn: v.today,
      months: cycle === 'monthly' ? 12 : 1,
      billingDay: 1 as number | null,
      planFromPackage: !!pkg && pkg.lines.length > 0,
    };
  };
  const [f, setF] = useState(start);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (lead) {
      setF(start());
      setTried(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead?.id]);
  const set = <K extends keyof ReturnType<typeof start>>(key: K, value: ReturnType<typeof start>[K]) => setF((x) => ({ ...x, [key]: value }));

  const pkg = f.packageId ? pkgs.find((p) => p.id === f.packageId) : undefined;
  const endOn = addDays(addMonthsToDate(f.startOn, Math.max(1, f.months)), -1);
  const gstMode = suggestGstMode(v.tenant, { country: f.country, stateCode: f.stateCode || null }, f.billsWithGst);
  const errors = {
    name: !f.name.trim() ? 'Enter the client’s name.' : '',
    amount: f.withRetainer && !(f.amount != null && f.amount >= 0) ? 'Enter what they pay. Zero is allowed for unpaid work.' : '',
    retainerName: f.withRetainer && !f.retainerName.trim() ? 'Name what they have bought.' : '',
  };
  const managers = useMemo(() => ownerOptions(v), [v]);
  const startsLater = f.startOn > v.today;

  const submit = async () => {
    setTried(true);
    if (!lead || errors.name || errors.amount || errors.retainerName) return;
    const input: ConvertInput = {
      client: {
        name: f.name,
        contactName: f.contactName,
        contactPhone: f.contactPhone,
        contactEmail: f.contactEmail,
        city: f.city,
        country: f.country,
        industryId: f.industryId || null,
        accountManagerId: f.accountManagerId,
        currency: f.currency,
        billsWithGst: f.billsWithGst,
        stateCode: f.stateCode || null,
        gstin: f.gstin.trim() || null,
        since: f.startOn < v.today ? f.startOn : v.today,
      },
      retainer: f.withRetainer ? { name: f.retainerName, packageId: f.packageId, amount: f.amount ?? 0, currency: f.currency, cycle: f.cycle, startOn: f.startOn, endOn, billingDay: f.billingDay ?? 1 } : null,
      planFromPackage: f.withRetainer && f.planFromPackage && !!pkg,
    };
    const result = await run(
      () => convertLead(lead.id, input),
      (r) => (r.created ? `${r.client.name} is a client, with ${r.created} task${r.created === 1 ? '' : 's'} created for this month` : `${r.client.name} is a client`),
    );
    if (result) {
      onOpenChange(false);
      navigate(`/clients/${result.client.id}`);
    }
  };

  return (
    <Dialog
      open={!!lead}
      onOpenChange={onOpenChange}
      size="lg"
      title={lead ? `Turn ${lead.name} into a client` : ''}
      description="One step: the client, what they have bought, and their first month of work."
      dismissible={false}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" loading={run.pending}>
            Create client
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <section className="grid grid-cols-2 gap-x-4 gap-y-4">
          <div className="h-sec col-span-2">The client</div>
          <Field label="Client name" required error={tried ? errors.name : undefined}>
            <Input value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus />
          </Field>
          <Field label="Account manager" hint="Who looks after them. Can be set later.">
            <Combobox value={f.accountManagerId} onChange={(x) => set('accountManagerId', x)} options={managers} clearable searchable placeholder="Not set yet" />
          </Field>
          <Field label="Contact person">
            <Input value={f.contactName} onChange={(e) => set('contactName', e.target.value)} />
          </Field>
          <Field label="Contact phone">
            <Input value={f.contactPhone} onChange={(e) => set('contactPhone', e.target.value)} inputMode="tel" />
          </Field>
          <Field label="Billing currency">
            <Select<Currency> value={f.currency} onChange={(x) => set('currency', x)} options={v.tenant.currencies.map((c) => ({ value: c, label: `${CURRENCIES[c].symbol} ${CURRENCIES[c].name}` }))} />
          </Field>
          <Field label="Country">
            <Input value={f.country} onChange={(e) => set('country', e.target.value)} />
          </Field>
          {f.country === v.tenant.country ? (
            <>
              <div className="col-span-2">
                <Switch checked={f.billsWithGst} onChange={(x) => set('billsWithGst', x)} label="Bill this client with GST" />
              </div>
              {f.billsWithGst ? (
                <>
                  <Field label="GST state code" hint={gstMode === 'cgst_sgst' ? 'Same state as you: CGST and SGST.' : gstMode === 'igst' ? 'Another state: IGST.' : undefined}>
                    <Input value={f.stateCode} onChange={(e) => set('stateCode', e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder={v.tenant.stateCode ?? '32'} inputMode="numeric" />
                  </Field>
                  <Field label="Their GSTIN" hint="Leave empty if they are not registered.">
                    <Input value={f.gstin} onChange={(e) => set('gstin', e.target.value.toUpperCase())} maxLength={15} />
                  </Field>
                </>
              ) : null}
            </>
          ) : (
            <p className="col-span-2 text-sm text-ink2">A client outside {v.tenant.country} is invoiced without GST.</p>
          )}
        </section>

        <section className="grid grid-cols-2 gap-x-4 gap-y-4 border-t border-line pt-5">
          <div className="col-span-2 flex items-center justify-between">
            <div className="h-sec">What they have bought</div>
            <Switch checked={f.withRetainer} onChange={(x) => set('withRetainer', x)} label="Add it now" />
          </div>
          {f.withRetainer ? (
            <>
              <Field label="Package">
                <Combobox
                  value={f.packageId}
                  onChange={(id) => {
                    const p = pkgs.find((x) => x.id === id);
                    setF((x) => ({ ...x, packageId: id, retainerName: p ? p.name : x.retainerName, cycle: p ? p.cycle : x.cycle, months: p ? (p.cycle === 'monthly' ? 12 : 1) : x.months, amount: p?.prices[x.currency] ?? x.amount, planFromPackage: !!p && p.lines.length > 0 }));
                  }}
                  options={pkgs.map((p) => ({ value: p.id, label: p.name, sub: p.cycle === 'monthly' ? 'Monthly' : 'One time' }))}
                  clearable
                  placeholder="Custom"
                />
              </Field>
              <Field label="Called" required error={tried ? errors.retainerName : undefined}>
                <Input value={f.retainerName} onChange={(e) => set('retainerName', e.target.value)} />
              </Field>
              <Field label={f.cycle === 'monthly' ? 'Amount each month' : 'Amount'} required error={tried ? errors.amount : undefined}>
                <MoneyInput value={f.amount} onChange={(x) => set('amount', x)} currency={f.currency} />
              </Field>
              <Field label="Billed">
                <Select<'monthly' | 'one_time'>
                  value={f.cycle}
                  onChange={(x) => setF((s) => ({ ...s, cycle: x, months: x === 'monthly' ? Math.max(s.months, 3) : 1 }))}
                  options={[
                    { value: 'monthly', label: 'Every month' },
                    { value: 'one_time', label: 'Once' },
                  ]}
                />
              </Field>
              <Field label="Starts on" hint={startsLater ? 'Until then the client is onboarding and no tasks are created.' : f.startOn < v.today ? 'Already running: this month is covered from that day.' : undefined}>
                <DateInput value={f.startOn} onChange={(d) => set('startOn', d || v.today)} />
              </Field>
              <Field label="Runs for" hint={`Until ${fmtDate(endOn)}. A reminder goes out ${v.tenant.settings.renewalReminderDays} days before.`}>
                <NumberInput value={f.months} onChange={(x) => set('months', Math.max(1, x ?? 1))} min={1} max={60} right={<span className="pr-2.5 text-sm text-ink3">{f.months === 1 ? 'month' : 'months'}</span>} />
              </Field>
              {pkg && pkg.lines.length ? (
                <div className="col-span-2 rounded-[12px] border border-line bg-bg px-3.5 py-3">
                  <Checkbox checked={f.planFromPackage} onChange={(x) => set('planFromPackage', x)} label={<b className="font-semibold">Start the deliverable plan from {pkg.name}</b>} />
                  <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 pl-7 text-sm text-ink2">
                    {pkg.lines.map((l, i) => (
                      <li key={i}>
                        <span className="num font-semibold text-ink">{l.count}</span> {l.type}
                        {l.count === 1 ? '' : 's'} · {v.board(l.boardId)?.name ?? 'No board'}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 pl-7 text-xs text-ink3">
                    {f.planFromPackage ? (startsLater ? 'The plan is saved. Its first tasks are created when the retainer starts.' : v.tenant.settings.autoCreateMonth ? 'This month’s tasks are created now, with nobody assigned yet. A part month gets its share.' : 'The plan is saved. Create the month’s tasks from the client’s page.') : 'No plan yet. Set one on the client’s page.'}
                  </p>
                </div>
              ) : (
                <p className="col-span-2 text-sm text-ink2">No package plan to start from. Set the deliverables on the client’s page after this.</p>
              )}
            </>
          ) : (
            <p className="col-span-2 text-sm text-ink2">The client is created as onboarding with nothing sold yet. Add a retainer from their page when it is agreed.</p>
          )}
        </section>

        {f.withRetainer && f.amount != null ? (
          <p className="text-sm text-ink2">
            {f.name || 'The client'} pays <b className="num font-semibold text-ink">{fmtMoney(f.amount, f.currency)}</b>
            {f.cycle === 'monthly' ? ' a month' : ' once'}, from {fmtDate(f.startOn)} to {fmtDate(endOn)}. <LinkButton tone="muted" onClick={() => set('withRetainer', false)}>Decide this later</LinkButton>
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
