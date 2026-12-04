/**
 * Attendance and leave rules: shifts, leave types, the late rule, the office and how many
 * hours a day can be booked.
 */
import { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Clock, LocateFixed, Lock, Pencil, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAct, useView, type View } from '@/data';
import { archiveLeaveType, archiveShift, saveLeaveType, saveShift, updateHrRules } from '@/data/actions';
import type { ISODate, LeaveType, Shift, TenantSettings, Tone } from '@/domain/types';
import { fmtDuration, fmtTime, MONTHS, plural, WEEKDAYS, WEEKDAYS_SHORT } from '@/lib/dates';
import { Banner, Button, confirm, DateInput, Dialog, Dot, DurationInput, EmptyState, Field, Icon, IconButton, Input, linkClass, NumberInput, PageHeader, Pill, Segmented, Select, Switch, Table, TBody, Td, Th, THead, TimeInput, toast, TONE_NAMES, TONES, Tr } from '@/ui';
import { confirmDiscard, Explain, MONTH_OPTIONS, sameJson, Section, useDraft, useUnsavedGuard } from './common';

/** Monday first on screen; the data keeps Sunday first. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

const peopleOn = (v: View, shift: Shift) => v.members.filter((m) => m.status !== 'deactivated' && (m.shiftId === shift.id || (m.shiftId == null && shift.isDefault))).length;

/** "Mon to Sat, 9:30 am to 6:00 pm" where the days share hours, else each run of days. */
export function shiftHours(days: Shift['days']): string {
  const runs: Array<{ from: number; to: number; start: string; end: string }> = [];
  for (const d of WEEK) {
    const day = days[d];
    if (!day) continue;
    const last = runs[runs.length - 1];
    const prev = last ? WEEK[WEEK.indexOf(last.to) + 1] : undefined;
    if (last && prev === d && last.start === day.start && last.end === day.end) last.to = d;
    else runs.push({ from: d, to: d, start: day.start, end: day.end });
  }
  if (!runs.length) return 'No working days';
  return runs.map((r) => `${r.from === r.to ? WEEKDAYS_SHORT[r.from] : `${WEEKDAYS_SHORT[r.from]} to ${WEEKDAYS_SHORT[r.to]}`}, ${fmtTime(r.start)} to ${fmtTime(r.end)}`).join(' · ');
}

const offDays = (days: Shift['days']) => WEEK.filter((d) => !days[d]).map((d) => WEEKDAYS[d]!);

// ---------------------------------------------------------------- shifts

interface ShiftForm {
  name: string;
  days: Array<{ on: boolean; start: string; end: string }>;
  graceMin: number | null;
  halfDayLateMin: number | null;
  minFullMin: number | null;
  isDefault: boolean;
}

function ShiftDialog({ shift, onClose }: { shift: Shift | null; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const [f, setF] = useState<ShiftForm>(() => ({
    name: shift?.name ?? '',
    days: Array.from({ length: 7 }, (_, d) => {
      const day = shift ? shift.days[d] : d === 0 ? null : { start: '09:30', end: '18:00' };
      return { on: !!day, start: day?.start ?? '09:30', end: day?.end ?? '18:00' };
    }),
    graceMin: shift?.graceMin ?? 10,
    halfDayLateMin: shift?.halfDayLateMin ?? 120,
    minFullMin: shift?.minFullMin ?? 420,
    isDefault: shift?.isDefault ?? v.shifts.filter((s) => !s.archivedAt).length === 0,
  }));
  const [tried, setTried] = useState(false);
  const name = f.name.trim();
  const dayError = (d: ShiftForm['days'][number]) => (d.on && !(/^\d\d:\d\d$/.test(d.start) && /^\d\d:\d\d$/.test(d.end) && d.end > d.start) ? 'Ends after it starts.' : undefined);
  const problems = [
    !name ? 'Name the shift.' : null,
    !f.days.some((d) => d.on) ? 'A shift needs at least one working day.' : null,
    f.days.some(dayError) ? 'Each working day ends after it starts.' : null,
    f.graceMin == null || f.halfDayLateMin == null || f.minFullMin == null ? 'Fill in the three times.' : null,
    f.graceMin != null && f.halfDayLateMin != null && f.halfDayLateMin < f.graceMin ? 'The half-day lateness cannot be shorter than the grace time.' : null,
  ].filter((p): p is string => !!p);
  const daysChanged = !!shift && f.days.some((d, i) => d.on !== !!shift.days[i]);
  const setDay = (i: number, patch: Partial<ShiftForm['days'][number]>) => setF((x) => ({ ...x, days: x.days.map((d, j) => (j === i ? { ...d, ...patch } : d)) }));
  const first = WEEK.map((d) => f.days[d]!).find((d) => d.on);

  const save = async () => {
    setTried(true);
    if (problems.length) return;
    const row = await run(
      () => saveShift({ id: shift?.id, name, days: f.days.map((d) => (d.on ? { start: d.start, end: d.end } : null)), graceMin: f.graceMin ?? 0, halfDayLateMin: f.halfDayLateMin ?? 0, minFullMin: f.minFullMin ?? 0, isDefault: f.isDefault }),
      shift ? `${name} saved` : `Shift ${name} added`,
    );
    if (row) onClose();
  };

  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={shift ? `Edit ${shift.name}` : 'New shift'}
      description="A shift says which days a person works and when. Attendance is marked against it, and due dates skip its days off."
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="dark" loading={run.pending}>
            {shift ? 'Save shift' : 'Add shift'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Shift name" required error={tried && !name ? 'Name the shift.' : undefined}>
          <Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Such as Morning" />
        </Field>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-ink2">Working days and hours</span>
            <span className="flex-1" />
            <Button size="xs" variant="ghost" disabled={!first} onClick={() => first && setF((x) => ({ ...x, days: x.days.map((d) => (d.on ? { ...d, start: first.start, end: first.end } : d)) }))}>
              Give every working day the first day’s hours
            </Button>
          </div>
          <ul aria-label="Working days" className="flex flex-col rounded-pop border border-line">
            {WEEK.map((d) => {
              const day = f.days[d]!;
              const problem = tried ? dayError(day) : undefined;
              return (
                <li key={d} className="flex items-center gap-3 border-b border-line2 px-3 py-1.5 last:border-b-0">
                  <Switch checked={day.on} onChange={(on) => setDay(d, { on })} label={WEEKDAYS[d]} className="w-[150px]" />
                  {day.on ? (
                    <>
                      <TimeInput value={day.start} onChange={(start) => setDay(d, { start })} aria-label={`${WEEKDAYS[d]} starts`} className="w-[120px]" />
                      <span className="text-sm text-ink3">to</span>
                      <TimeInput value={day.end} onChange={(end) => setDay(d, { end })} aria-label={`${WEEKDAYS[d]} ends`} className="w-[120px]" invalid={!!problem} />
                      {problem ? <span className="text-xs font-medium text-action-ink">{problem}</span> : null}
                    </>
                  ) : (
                    <span className="text-sm text-ink3">Weekly off</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
        {daysChanged ? (
          <Banner tone="warn" title="Existing tasks keep their dates">
            Changing working days does not move work that is already planned: a task due on a day that becomes an off day stays due then until someone moves it. Dates worked out from now on, and attendance from today, follow the new days.
          </Banner>
        ) : null}
        <div className="grid grid-cols-3 gap-4">
          <Field label="Grace time (minutes)" hint="A check-in this long after the start is still on time. Later than that is a late mark.">
            <NumberInput value={f.graceMin} onChange={(graceMin) => setF({ ...f, graceMin })} min={0} max={240} />
          </Field>
          <Field label="Half day when late by (minutes)" hint="A check-in later than this after the start counts as a half day.">
            <NumberInput value={f.halfDayLateMin} onChange={(halfDayLateMin) => setF({ ...f, halfDayLateMin })} min={0} max={720} />
          </Field>
          <Field label="Shortest full day" hint="Fewer worked hours than this, once checked out, makes it a half day.">
            <DurationInput value={f.minFullMin} onChange={(minFullMin) => setF({ ...f, minFullMin })} max={24 * 60} />
          </Field>
        </div>
        <div className="flex flex-col gap-1">
          <Switch checked={f.isDefault} disabled={!!shift?.isDefault} onChange={(isDefault) => setF({ ...f, isDefault })} label="The default shift" />
          <Explain className="pl-[42px]">
            {shift?.isDefault
              ? 'This is the default. To move it, make another shift the default.'
              : 'Everyone without a shift of their own is on the default, and the workspace’s working days come from it. Switching this on takes it from the current default.'}
          </Explain>
        </div>
        {tried && problems.length ? (
          <p role="alert" className="text-xs font-medium text-action-ink">
            {problems[0]}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

function Shifts() {
  const v = useView();
  const run = useAct();
  const [dialog, setDialog] = useState<Shift | 'new' | null>(null);
  const live = v.shifts.filter((s) => !s.archivedAt).sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
  const archived = v.shifts.filter((s) => s.archivedAt);

  const archive = async (s: Shift) => {
    const ok = await confirm({ title: `Archive the shift ${s.name}?`, body: 'Nobody is on it, so nobody’s days change. Attendance already marked against it stays as it was marked.', confirmLabel: 'Archive shift', danger: true });
    if (ok) await run(() => archiveShift(s.id), `${s.name} archived`);
  };

  return (
    <Section
      title="Shifts"
      sub="Which days people work, and when. Attendance and due dates follow a person’s shift"
      pad={false}
      action={
        <Button size="sm" variant="dark" icon={Plus} onClick={() => setDialog('new')}>
          Add shift
        </Button>
      }
    >
      {live.length ? (
        <ul aria-label="Shifts" className="flex flex-col border-t border-line2">
          {live.map((s) => {
            const n = peopleOn(v, s);
            const block = s.isDefault ? 'Make another shift the default first.' : n ? `${plural(n, 'person is', 'people are')} on this shift. Move them first.` : null;
            const off = offDays(s.days);
            return (
              <li key={s.id} className="flex items-start gap-3 border-b border-line2 px-[18px] py-3 last:border-b-0">
                <Icon icon={Clock} size={16} className="mt-0.5 flex-none text-ink3" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold">{s.name}</span>
                    {s.isDefault ? <Pill tone="ink">Default</Pill> : null}
                    <span className="text-xs text-ink3">{n === 0 ? 'Nobody on it' : plural(n, 'person', 'people')}</span>
                  </div>
                  <div className="text-sm text-ink2">{shiftHours(s.days)}</div>
                  <Explain>
                    {off.length ? `Off: ${off.join(', ')}` : 'No weekly off'} · on time within {s.graceMin} min · half day when {s.halfDayLateMin} min late or under {fmtDuration(s.minFullMin)} worked
                  </Explain>
                  {block ? (
                    <Explain className="mt-0.5 flex items-start gap-1">
                      <Icon icon={Lock} size={11} className="mt-[2px] flex-none" />
                      Cannot be archived: {block}
                    </Explain>
                  ) : null}
                </div>
                <span className="flex flex-none items-center gap-1">
                  <IconButton icon={Pencil} label={`Edit ${s.name}`} variant="ghost" size="sm" onClick={() => setDialog(s)} />
                  <IconButton icon={Archive} label={`Archive ${s.name}`} variant="ghost" size="sm" disabled={!!block} onClick={() => void archive(s)} />
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState compact title="No shifts yet" body="Add one so attendance has hours to be marked against." />
      )}
      <div className="flex flex-col gap-1 border-t border-line2 px-[18px] py-3">
        <Explain>Changing a shift’s working days does not move existing tasks: they keep the dates they have. A person’s shift is set on their record in HR, People.</Explain>
        {archived.length ? <Explain>Archived: {archived.map((s) => s.name).join(', ')}. An archived shift stays on the attendance marked against it.</Explain> : null}
      </div>
      {dialog ? <ShiftDialog shift={dialog === 'new' ? null : dialog} onClose={() => setDialog(null)} /> : null}
    </Section>
  );
}

// ---------------------------------------------------------------- leave types

interface LeaveForm {
  name: string;
  code: string;
  paid: boolean;
  allowance: number | null;
  carryForwardMax: number | null;
  allowHalfDay: boolean;
  prorate: boolean;
  tone: Tone;
}

const toneLabel = (t: Tone) => t.charAt(0).toUpperCase() + t.slice(1);

function LeaveTypeDialog({ type, onClose }: { type: LeaveType | null; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const [f, setF] = useState<LeaveForm>(() => ({ name: type?.name ?? '', code: type?.code ?? '', paid: type?.paid ?? true, allowance: type?.allowance ?? 12, carryForwardMax: type?.carryForwardMax ?? 0, allowHalfDay: type?.allowHalfDay ?? true, prorate: type?.prorate ?? true, tone: type?.tone ?? 'lav' }));
  const [tried, setTried] = useState(false);
  const name = f.name.trim();
  const taken = v.leaveTypes.some((t) => t.id !== type?.id && !t.archivedAt && t.name.toLowerCase() === name.toLowerCase());
  const nameError = !name ? 'Name the leave type.' : taken ? `A leave type called ${name} already exists.` : undefined;
  const allowanceError = f.allowance == null || f.allowance < 0 || f.allowance > 365 ? 'From 0 to 365 days a year.' : undefined;
  const carryError = f.carryForwardMax == null || f.carryForwardMax < 0 || f.carryForwardMax > 365 ? 'From 0 to 365 days.' : undefined;
  const yearStart = MONTHS[v.tenant.settings.leaveYearStartMonth - 1];

  const save = async () => {
    setTried(true);
    if (nameError || allowanceError || carryError) return;
    const row = await run(
      () => saveLeaveType({ id: type?.id, name, code: f.code.trim() || name.slice(0, 2), paid: f.paid, allowance: f.allowance ?? 0, carryForwardMax: f.carryForwardMax ?? 0, allowHalfDay: f.allowHalfDay, prorate: f.prorate, tone: f.tone }),
      type ? `${name} saved` : `Leave type ${name} added`,
    );
    if (row) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={type ? `Edit ${type.name}` : 'New leave type'}
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="dark" loading={run.pending}>
            {type ? 'Save leave type' : 'Add leave type'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-4">
          <Field label="Leave type" required error={tried ? nameError : undefined}>
            <Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Such as Casual leave" />
          </Field>
          <Field label="Short code" hint="On calendars.">
            <Input value={f.code} maxLength={4} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} placeholder={name.slice(0, 2).toUpperCase() || 'CL'} className="num" />
          </Field>
        </div>
        <div className="flex flex-col gap-1">
          <Switch checked={f.paid} onChange={(paid) => setF({ ...f, paid })} label="Paid leave" />
          <Explain className="pl-[42px]">{f.paid ? 'A day of it is a paid day.' : 'A day of it is a day without pay: it counts as loss of pay on the attendance report.'}</Explain>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Days a year" error={tried ? allowanceError : undefined} hint={`The year starts in ${yearStart}. Zero means no allowance: the type can be taken without a balance.`}>
            <NumberInput value={f.allowance} onChange={(allowance) => setF({ ...f, allowance })} min={0} max={365} decimals={1} />
          </Field>
          <Field label="Most days carried forward" error={tried ? carryError : undefined} hint="Unused days above this are lost when the leave year turns.">
            <NumberInput value={f.carryForwardMax} onChange={(carryForwardMax) => setF({ ...f, carryForwardMax })} min={0} max={365} decimals={1} />
          </Field>
        </div>
        <div className="flex flex-col gap-1">
          <Switch checked={f.allowHalfDay} onChange={(allowHalfDay) => setF({ ...f, allowHalfDay })} label="Half days can be taken" />
          <Switch checked={f.prorate} onChange={(prorate) => setF({ ...f, prorate })} label="A joiner part-way through the year gets a share" />
          <Explain className="pl-[42px]">{f.prorate ? 'Someone who joins mid-year gets the allowance for the months that are left.' : 'Someone who joins mid-year gets the full allowance.'}</Explain>
        </div>
        <Field label="Colour on calendars" hint="The type’s name or code is always written with it.">
          <Segmented aria-label="Colour on calendars" size="sm" value={f.tone} onChange={(tone) => setF({ ...f, tone })} options={TONE_NAMES.map((t) => ({ value: t, label: toneLabel(t), dot: TONES[t][1] }))} />
        </Field>
      </div>
    </Dialog>
  );
}

function LeaveTypes() {
  const v = useView();
  const run = useAct();
  const [dialog, setDialog] = useState<LeaveType | 'new' | null>(null);
  const pending = (id: string) => v.leaveRequests.filter((r) => r.typeId === id && r.status === 'pending').length;

  const toggle = async (t: LeaveType) => {
    if (t.archivedAt) return void (await run(() => archiveLeaveType(t.id, false), `${t.name} restored`));
    const ok = await confirm({ title: `Archive ${t.name}?`, body: 'Nobody can ask for it any more. Leave already taken or approved under it stays on record, and balances already earned are kept.', confirmLabel: 'Archive leave type', danger: true });
    if (ok) await run(() => archiveLeaveType(t.id, true), `${t.name} archived`);
  };

  return (
    <Section
      title="Leave types"
      sub={`What people can ask for, and how much. The leave year starts in ${MONTHS[v.tenant.settings.leaveYearStartMonth - 1]}`}
      pad={false}
      action={
        <Button size="sm" variant="dark" icon={Plus} onClick={() => setDialog('new')}>
          Add leave type
        </Button>
      }
    >
      {v.leaveTypes.length ? (
        <Table>
          <THead>
            <tr>
              <Th>Leave type</Th>
              <Th width={90}>Pay</Th>
              <Th width={110} align="right">
                Days a year
              </Th>
              <Th width={130} align="right">
                Carried forward
              </Th>
              <Th width={100}>Half days</Th>
              <Th width={130}>Mid-year joiner</Th>
              <Th width={88} aria-label="Actions" />
            </tr>
          </THead>
          <TBody>
            {v.leaveTypes.map((t) => {
              const waiting = t.archivedAt ? 0 : pending(t.id);
              return (
                <Tr key={t.id}>
                  <Td wrap>
                    <div className="flex flex-wrap items-center gap-2">
                      <Dot color={TONES[t.tone][1]} />
                      <span className={t.archivedAt ? 'text-ink3' : 'font-medium'}>{t.name}</span>
                      <span className="num rounded-tag bg-bg px-1.5 text-2xs font-semibold text-ink2">{t.code}</span>
                      {t.archivedAt ? <Pill>Archived</Pill> : null}
                    </div>
                    {waiting ? <Explain>Cannot be archived: {plural(waiting, 'request is', 'requests are')} waiting for a decision.</Explain> : null}
                  </Td>
                  <Td>{t.paid ? 'Paid' : 'Unpaid'}</Td>
                  <Td num align="right">
                    {t.allowance || <span className="text-ink3">No limit</span>}
                  </Td>
                  <Td num align="right">
                    {t.carryForwardMax ? `Up to ${t.carryForwardMax}` : <span className="text-ink3">None</span>}
                  </Td>
                  <Td>{t.allowHalfDay ? 'Allowed' : 'Full days only'}</Td>
                  <Td>{t.prorate ? 'Gets a share' : 'Gets it all'}</Td>
                  <Td align="right">
                    <span className="inline-flex items-center gap-1">
                      <IconButton icon={Pencil} label={`Edit ${t.name}`} variant="ghost" size="sm" disabled={!!t.archivedAt} onClick={() => setDialog(t)} />
                      <IconButton icon={t.archivedAt ? ArchiveRestore : Archive} label={t.archivedAt ? `Restore ${t.name}` : `Archive ${t.name}`} variant="ghost" size="sm" disabled={waiting > 0} onClick={() => void toggle(t)} />
                    </span>
                  </Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
      ) : (
        <EmptyState compact title="No leave types yet" body="Add one so people have something to ask for." />
      )}
      {dialog ? <LeaveTypeDialog type={dialog === 'new' ? null : dialog} onClose={() => setDialog(null)} /> : null}
    </Section>
  );
}

// ---------------------------------------------------------------- the rules form

interface RulesForm {
  capacity: number[];
  lateOn: boolean;
  every: number | null;
  lopDays: number | null;
  officeOn: boolean;
  label: string;
  lat: number | null;
  lng: number | null;
  radiusM: number | null;
  leaveYearStartMonth: number;
  attendanceFrom: ISODate | '';
}

function rulesOf(s: TenantSettings): RulesForm {
  return {
    capacity: [...s.capacity],
    lateOn: !!s.latePenalty,
    every: s.latePenalty?.every ?? 3,
    lopDays: s.latePenalty?.lopDays ?? 0.5,
    officeOn: !!s.office,
    label: s.office?.label ?? 'Office',
    lat: s.office?.lat ?? null,
    lng: s.office?.lng ?? null,
    radiusM: s.office?.radiusM ?? 150,
    leaveYearStartMonth: s.leaveYearStartMonth,
    attendanceFrom: s.attendanceFrom ?? '',
  };
}

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** The late rule on a month with a few marks left over, so both halves of the rule show. */
export function lateExample(every: number, lopDays: number): string {
  const marks = every * 2 + (every > 1 ? 1 : 0);
  const sets = Math.floor(marks / every);
  const left = marks - sets * every;
  const cost = Math.round(sets * lopDays * 100) / 100;
  return `Someone with ${plural(marks, 'late mark')} in a month has ${plural(sets, 'full set')} of ${every}, so ${sets} × ${lopDays} = ${days(cost)} of pay ${cost === 1 ? 'is' : 'are'} taken off. ${left ? `The ${left === 1 ? 'mark' : `${left} marks`} left over ${left === 1 ? 'costs' : 'cost'} nothing.` : ''} Marks do not carry into the next month.`;
}

function Rules() {
  const v = useView();
  const run = useAct();
  const settings = v.tenant.settings;
  const stored = useMemo(() => rulesOf(settings), [settings]);
  const { draft: f, set, dirty, reset } = useDraft(stored);
  const [tried, setTried] = useState(false);
  const [locating, setLocating] = useState(false);
  useUnsavedGuard(dirty);
  const put = <K extends keyof RulesForm>(key: K, value: RulesForm[K]) => set((d) => ({ ...d, [key]: value }));

  const lateError = f.lateOn && !(f.every != null && f.every >= 1 && f.lopDays != null && f.lopDays > 0) ? 'Both numbers are more than zero.' : undefined;
  const officeError = f.officeOn ? (f.lat == null || f.lng == null ? 'Enter the latitude and longitude, or use your location.' : Math.abs(f.lat) > 90 || Math.abs(f.lng) > 180 ? 'Latitude is from -90 to 90 and longitude from -180 to 180.' : f.radiusM == null || f.radiusM < 20 ? 'The radius is at least 20 metres.' : undefined) : undefined;

  const def = v.shifts.find((s) => s.isDefault && !s.archivedAt);
  const mismatch = def ? WEEK.filter((d) => (def.days[d] ? (f.capacity[d] ?? 0) === 0 : (f.capacity[d] ?? 0) > 0)) : [];

  const save = async () => {
    setTried(true);
    if (lateError || officeError) return;
    const patch: Parameters<typeof updateHrRules>[0] = {};
    if (!sameJson(f.capacity, stored.capacity)) patch.capacity = f.capacity as TenantSettings['capacity'];
    const late = f.lateOn ? { every: f.every!, lopDays: f.lopDays! } : null;
    if (!sameJson(late, settings.latePenalty)) patch.latePenalty = late;
    const office = f.officeOn ? { label: f.label.trim() || 'Office', lat: f.lat!, lng: f.lng!, radiusM: f.radiusM! } : null;
    if (!sameJson(office, settings.office)) patch.office = office;
    if (f.leaveYearStartMonth !== stored.leaveYearStartMonth) patch.leaveYearStartMonth = f.leaveYearStartMonth;
    if (f.attendanceFrom !== stored.attendanceFrom) patch.attendanceFrom = f.attendanceFrom || null;
    const ok = await run(() => updateHrRules(patch), 'Rules saved');
    if (ok) {
      setTried(false);
      reset();
    }
  };

  const locate = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return void toast.error('This browser cannot give a location', { description: 'Type the latitude and longitude instead.' });
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        set((d) => ({ ...d, officeOn: true, lat: Math.round(pos.coords.latitude * 1e6) / 1e6, lng: Math.round(pos.coords.longitude * 1e6) / 1e6 }));
      },
      () => {
        setLocating(false);
        toast.error('The location was not shared', { description: 'Allow it in the browser, or type the latitude and longitude.' });
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  return (
    <Section
      title="Rules"
      sub={dirty ? 'Unsaved changes' : 'The late rule, the office, bookable hours, when attendance starts and the leave year'}
      action={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" disabled={!dirty || run.pending} onClick={async () => (await confirmDiscard()) && reset()}>
            Discard
          </Button>
          <Button size="sm" variant="primary" disabled={!dirty} loading={run.pending} onClick={save}>
            Save rules
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <Switch checked={f.lateOn} onChange={(on) => put('lateOn', on)} label="Late marks cost pay" />
          {f.lateOn ? (
            <>
              <div className="flex flex-wrap items-center gap-2 pl-[42px] text-base">
                Every
                <NumberInput value={f.every} onChange={(n) => put('every', n)} min={1} max={31} className="w-[72px]" aria-label="Late marks in a set" invalid={tried && !!lateError} />
                late marks in a month cost
                <NumberInput value={f.lopDays} onChange={(n) => put('lopDays', n)} min={0} max={31} decimals={2} className="w-[80px]" aria-label="Days of pay a set costs" invalid={tried && !!lateError} />
                days of pay.
              </div>
              {tried && lateError ? (
                <p role="alert" className="pl-[42px] text-xs font-medium text-action-ink">
                  {lateError}
                </p>
              ) : null}
              {!lateError && f.every != null && f.lopDays != null ? <Explain className="pl-[42px]">Worked example: {lateExample(f.every, f.lopDays)} A late mark is a check-in after the shift’s start plus its grace time.</Explain> : null}
            </>
          ) : (
            <Explain className="pl-[42px]">Off: late marks are counted and shown, and cost nothing.</Explain>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-line2 pt-4">
          <div className="flex items-center gap-3">
            <Switch checked={f.officeOn} onChange={(on) => put('officeOn', on)} label="Measure office check-ins against a location" />
            <span className="flex-1" />
            <Button size="sm" icon={LocateFixed} loading={locating} onClick={locate}>
              Use my location
            </Button>
          </div>
          {f.officeOn ? (
            <>
              <div className="grid grid-cols-4 gap-4 pl-[42px]">
                <Field label="Name of the place">
                  <Input value={f.label} onChange={(e) => put('label', e.target.value)} />
                </Field>
                <Field label="Latitude">
                  <NumberInput value={f.lat} onChange={(n) => put('lat', n)} min={-90} max={90} decimals={6} invalid={tried && !!officeError} />
                </Field>
                <Field label="Longitude">
                  <NumberInput value={f.lng} onChange={(n) => put('lng', n)} min={-180} max={180} decimals={6} invalid={tried && !!officeError} />
                </Field>
                <Field label="Radius (metres)">
                  <NumberInput value={f.radiusM} onChange={(n) => put('radiusM', n)} min={20} max={5000} invalid={tried && !!officeError} />
                </Field>
              </div>
              {tried && officeError ? (
                <p role="alert" className="pl-[42px] text-xs font-medium text-action-ink">
                  {officeError}
                </p>
              ) : null}
              <Explain className="pl-[42px]">An office check-in from further than this from the place is still recorded, and marked “away from the office” for whoever reads attendance. Nobody is stopped from checking in. Stand in the office and use “Use my location” to fill the two numbers.</Explain>
            </>
          ) : (
            <Explain className="pl-[42px]">Off: check-ins record where they were made, and none is marked as away.</Explain>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-line2 pt-4">
          <div className="text-base font-semibold">Hours a person can be booked for, each weekday</div>
          <div className="grid grid-cols-7 gap-3">
            {WEEK.map((d) => (
              <Field key={d} label={WEEKDAYS[d]}>
                <DurationInput value={f.capacity[d] ?? 0} onChange={(n) => put('capacity', f.capacity.map((x, i) => (i === d ? (n ?? 0) : x)))} max={24 * 60} placeholder="0m" />
              </Field>
            ))}
          </div>
          <Explain>A person’s load on a day is the time of their tasks compared with this. Write hours as 7h or 7h 30m; 0m means nobody is booked that day. A person can have their own hours on their record.</Explain>
          {mismatch.length ? (
            <Banner tone="warn" title="Hours and the default shift disagree">
              {mismatch.map((d) => `${WEEKDAYS[d]} is ${def!.days[d] ? 'a working day with no bookable hours' : 'a weekly off with bookable hours'}`).join('; ')}. Due dates follow the shift, and load follows these hours, so one of them is probably wrong.
            </Banner>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-4 border-t border-line2 pt-4">
          <Field label="Attendance is counted from" hint="Nobody is marked absent for a day before this. Left empty, each person is counted from the day they joined.">
            <DateInput value={f.attendanceFrom} onChange={(d) => put('attendanceFrom', d)} clearable placeholder="Each person’s joining date" />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-4 border-t border-line2 pt-4">
          <Field label="Leave year starts in" hint="Allowances are counted afresh from this month, and unused days carry forward then.">
            <Select value={String(f.leaveYearStartMonth)} onChange={(m) => put('leaveYearStartMonth', Number(m))} options={MONTH_OPTIONS} />
          </Field>
          <Field label="Financial year starts in" hint={v.can('settings.workspace') ? undefined : 'Changed by whoever looks after workspace settings.'}>
            <Input value={MONTHS[settings.fyStartMonth - 1] ?? ''} readOnly disabled />
          </Field>
          {v.can('settings.workspace') ? (
            <Explain className="col-start-2 -mt-2">
              Invoice numbers restart then.{' '}
              <Link to="/settings/workspace" className={linkClass({ tone: 'muted' })}>
                Change it under Workspace, Billing
              </Link>
            </Explain>
          ) : null}
        </div>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------- the page

export default function HrRules() {
  const v = useView();
  return (
    <>
      <PageHeader title="Attendance and leave rules" sub={`${plural(v.shifts.filter((s) => !s.archivedAt).length, 'shift')} · ${plural(v.leaveTypes.filter((t) => !t.archivedAt).length, 'leave type')}`} />
      <Shifts />
      <LeaveTypes />
      <Rules />
    </>
  );
}
