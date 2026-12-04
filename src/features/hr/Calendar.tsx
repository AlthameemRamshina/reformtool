/**
 * /hr/calendar?month=&hide= — the HR calendar.
 *
 * One month on a grid, Monday first: holidays, the dates the company keeps (its birthday,
 * an annual day), people's birthdays, and who is away on leave. Open to everyone in the
 * workspace, because each of those is already open to them (see ./calendarDays.ts for what is
 * held back). Beside the grid: what is coming up, whose birthday is on record, and the
 * company's own days.
 *
 * A company day is added, changed and removed with `settings.hr`, like a holiday. A
 * birthday is a day and a month on a person's record (or the day and month of their date of
 * birth, if HR holds one): `people.manage` fills them in here in one go, and anyone can set
 * their own.
 */
import { useMemo, useState } from 'react';
import { Cake, CalendarHeart, CalendarPlus, PartyPopper, Pencil, Sun, Trash2, TreePalm, type LucideIcon } from 'lucide-react';
import { useAct, useView, type View } from '@/data';
import { removeCompanyDay, saveCompanyDay, updatePerson } from '@/data/actions';
import { canSeeRecord } from '@/domain/access';
import { isMonthDay, monthDay, monthDayOf, nextYearly, ordinal } from '@/domain/calendar';
import { isWorkingDay } from '@/domain/plans';
import type { CompanyDay, ID, ISODate, MonthKey } from '@/domain/types';
import { diffDays, eachDay, endOfWeek, fmtDate, fmtDayMonth, fmtLong, fmtMonth, fmtWeekdayDate, isMonthKey, monthEnd, monthKey, MONTHS, monthStart, parts, plural, startOfWeek, WEEKDAYS_SHORT } from '@/lib/dates';
import { cn } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { Avatar, Button, Card, CardHeader, confirm, DateInput, Dialog, EmptyState, Field, IconButton, Input, LinkButton, MonthPicker, NumberInput, PageHeader, Popover, Segmented, Select, Spacer, Switch, Textarea, Toolbar } from '@/ui';
import { AHEAD_DAYS, byDay, CAL_KINDS, calendarEntries, comingUp, countKinds, entryDetail, entryTitle, entryWords, KIND_LABEL, type CalEntry, type CalKind, sayMonthDay } from './calendarDays';
import { byName } from './common';

/** Monday first on screen. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
/** Entries a day shows before "+n more". */
const SHOWN = 4;
const MONTH_CHOICES = [{ value: '', label: 'Month' }, ...MONTHS.map((label, i) => ({ value: String(i + 1), label }))];

const KIND: Record<CalKind, { icon: LucideIcon; chip: string; swatch: string }> = {
  holiday: { icon: Sun, chip: 'bg-sky text-skyink', swatch: 'bg-skyink' },
  company: { icon: PartyPopper, chip: 'bg-here-tint text-ink', swatch: 'bg-here' },
  birthday: { icon: Cake, chip: 'bg-blush text-action-ink', swatch: 'bg-action' },
  leave: { icon: TreePalm, chip: 'bg-lav1 text-lavink', swatch: 'bg-lav' },
};

const isKind = (s: string): s is CalKind => (CAL_KINDS as string[]).includes(s);

/** "Today", "Tomorrow", "In 12 days". */
function when(d: ISODate, today: ISODate): string {
  const n = diffDays(d, today);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  return `In ${plural(n, 'day')}`;
}

/** The short tail a chip can afford. */
function tail(e: CalEntry): string {
  if (e.kind === 'leave') return e.pending ? 'asked' : e.share < 1 ? '½ day' : '';
  if (e.kind === 'company' && e.day.kind === 'birthday' && e.years) return ordinal(e.years);
  return '';
}

function Chip({ v, e, wide, onEdit }: { v: View; e: CalEntry; wide?: boolean; onEdit?: (day: CompanyDay) => void }) {
  const k = KIND[e.kind];
  const Icon = k.icon;
  const words = entryWords(v, e);
  const pending = e.kind === 'leave' && e.pending;
  const cls = cn('flex min-w-0 flex-none items-center gap-1 rounded-[6px] px-1.5 text-left text-xs', wide ? 'h-7' : 'h-[22px]', pending ? 'border border-dashed border-soft-line bg-white text-lavink' : k.chip);
  const inner = (
    <>
      <Icon size={11} aria-hidden="true" className="flex-none" />
      <span className="min-w-0 flex-1 truncate font-medium">{entryTitle(v, e, !wide)}</span>
      {tail(e) ? <span className="flex-none text-2xs opacity-80">{tail(e)}</span> : null}
    </>
  );
  if (e.kind === 'company' && onEdit) {
    return (
      <button type="button" title={words} aria-label={`${words}. Edit`} onClick={() => onEdit(e.day)} className={cn(cls, 'ui-press hover:brightness-95')}>
        {inner}
      </button>
    );
  }
  return (
    <span title={words} aria-label={words} role="img" className={cls}>
      {inner}
    </span>
  );
}

function Day({ v, date, inMonth, entries, onEdit }: { v: View; date: ISODate; inMonth: boolean; entries: CalEntry[]; onEdit?: (day: CompanyDay) => void }) {
  const today = date === v.today;
  const off = !isWorkingDay(date, v.cal);
  const holiday = entries.some((e) => e.kind === 'holiday') || v.holidays.some((h) => h.date === date);
  const over = entries.length > SHOWN;
  const shown = over ? entries.slice(0, SHOWN - 1) : entries;
  return (
    <div role="group" aria-label={`${fmtLong(date)}${today ? ', today' : ''}`} className={cn('flex min-h-[124px] min-w-0 flex-col gap-1 border-t border-l border-line px-1.5 pt-1.5 pb-1.5', off || !inMonth ? 'bg-bg' : 'bg-white', !inMonth && 'opacity-60')}>
      <div className="flex h-[22px] flex-none items-center gap-1.5">
        <span className={cn('num grid size-[22px] flex-none place-items-center rounded-full text-xs font-semibold', today ? 'bg-focus text-on-focus' : inMonth ? 'text-ink' : 'text-ink3')}>{parts(date).d}</span>
        {today ? <span className="text-2xs font-semibold text-ink2">Today</span> : null}
        <span className="flex-1" />
        {off && !holiday && inMonth ? <span className="truncate text-2xs whitespace-nowrap text-ink3">Weekly off</span> : null}
      </div>
      {shown.map((e) => (
        <Chip key={e.key} v={v} e={e} onEdit={onEdit} />
      ))}
      {over ? (
        <Popover
          width={300}
          trigger={
            <button type="button" className="ui-press h-[22px] flex-none rounded-[6px] px-1.5 text-left text-xs font-semibold text-ink2 hover:bg-line2" aria-label={`${entries.length - shown.length} more on ${fmtLong(date)}`}>
              +{entries.length - shown.length} more
            </button>
          }
        >
          <div className="flex flex-col gap-2">
            <div className="text-sm font-semibold">
              {fmtLong(date)} · {entries.length}
            </div>
            <div className="flex max-h-[320px] flex-col gap-1 overflow-y-auto">
              {entries.map((e) => (
                <Chip key={e.key} v={v} e={e} wide />
              ))}
            </div>
          </div>
        </Popover>
      ) : null}
    </div>
  );
}

/** When a company day next comes round, and how it repeats. */
function dayWhen(day: CompanyDay, today: ISODate): { next: ISODate | null; words: string } {
  if (!day.yearly) return { next: day.date >= today ? day.date : null, words: fmtDate(day.date) };
  const next = day.date > today ? day.date : nextYearly(monthDayOf(day.date), today);
  const since = day.kind === 'birthday' ? ` · founded ${parts(day.date).y}` : '';
  return { next, words: `${fmtDayMonth(next)}, every year${since}` };
}

export function HrCalendar() {
  const v = useView();
  const q = useQuery();
  const run = useAct();
  const [editing, setEditing] = useState<CompanyDay | 'new' | null>(null);
  const [birthdaysFor, setBirthdaysFor] = useState<'everyone' | 'me' | null>(null);
  const rawMonth = q.get('month');
  const month: MonthKey = isMonthKey(rawMonth) ? rawMonth : v.month;
  const hideList = q.list('hide').filter(isKind);
  const hidden = useMemo(() => new Set<CalKind>(hideList), [hideList.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const manageDays = v.can('settings.hr');
  const managePeople = v.can('people.manage');

  const first = startOfWeek(monthStart(month));
  const last = endOfWeek(monthEnd(month));
  const days = useMemo(() => eachDay(first, last), [first, last]);
  const all = useMemo(() => calendarEntries(v, first, last), [v, first, last]);
  const counts = useMemo(() => countKinds(all.filter((e) => monthKey(e.date) === month)), [all, month]);
  const shown = useMemo(() => byDay(all.filter((e) => !hidden.has(e.kind))), [all, hidden]);
  const upcoming = useMemo(() => comingUp(v), [v]);

  // Birthdays on record, among the people who are here now: someone invited and yet to sign in counts, someone who has left does not.
  const staff = useMemo(() => v.members.filter((m) => m.status !== 'deactivated'), [v]);
  const withBirthday = staff.filter((m) => v.birthdays.has(m.userId)).length;
  // The records this person keeps: the ones they may open, when they manage people.
  const kept = useMemo(() => byName(v, staff.filter((m) => canSeeRecord(v.access, m.userId))), [v, staff]);
  const keptMissing = kept.filter((m) => !v.birthdays.has(m.userId)).length;
  const mine = v.birthdays.get(v.me) ?? null;
  const mineFromDob = !!v.member(v.me)?.hr.dob;

  const toggle = (kind: CalKind) => {
    const next = new Set(hidden);
    if (next.has(kind)) next.delete(kind);
    else next.add(kind);
    q.set({ hide: CAL_KINDS.filter((k) => next.has(k)) });
  };
  const remove = async (day: CompanyDay) => {
    if (!(await confirm({ title: `Remove ${day.name}?`, body: 'It comes off the calendar for everyone. Nothing else changes: it was never a holiday.', confirmLabel: 'Remove', danger: true }))) return;
    await run(() => removeCompanyDay(day.id), 'Company day removed');
  };

  const said = [
    counts.holiday ? plural(counts.holiday, 'holiday') : '',
    counts.company ? plural(counts.company, 'company day') : '',
    counts.birthday ? plural(counts.birthday, 'birthday') : '',
    counts.leave ? `${plural(counts.leave, 'person', 'people')} away` : '',
  ].filter(Boolean);

  const companyDays = useMemo(() => [...v.companyDays].map((day) => ({ day, ...dayWhen(day, v.today) })).sort((a, b) => ((a.next ?? '9999') < (b.next ?? '9999') ? -1 : (a.next ?? '9999') > (b.next ?? '9999') ? 1 : a.day.name.localeCompare(b.day.name))), [v]);

  return (
    <>
      <PageHeader
        title="Calendar"
        sub={`${fmtMonth(month)} · ${said.length ? said.join(', ') : 'nothing marked yet'}`}
        actions={
          manageDays ? (
            <Button variant="primary" icon={CalendarPlus} onClick={() => setEditing('new')}>
              Add a company day
            </Button>
          ) : null
        }
      />
      <Toolbar>
        <MonthPicker value={month} onChange={(m) => q.set({ month: m === v.month ? null : m })} />
        <Spacer />
        <div role="group" aria-label="What the calendar shows" className="flex flex-wrap items-center gap-1.5">
          {CAL_KINDS.map((kind) => {
            const on = !hidden.has(kind);
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(kind)}
                title={on ? `Hide ${KIND_LABEL[kind].toLowerCase()}` : `Show ${KIND_LABEL[kind].toLowerCase()}`}
                className={cn('ui-press flex h-[34px] items-center gap-2 rounded-ctl border px-3 text-sm transition-colors', on ? 'border-line bg-white font-semibold text-ink' : 'border-dashed border-line bg-transparent text-ink3 line-through')}
              >
                <span aria-hidden="true" className={cn('size-2 flex-none rounded-full', on ? KIND[kind].swatch : 'bg-line')} />
                {KIND_LABEL[kind]}
                <span className="num text-xs font-medium text-ink3 no-underline">{counts[kind]}</span>
              </button>
            );
          })}
        </div>
      </Toolbar>

      <div className="grid grid-cols-1 items-start gap-4 min-[1400px]:grid-cols-[minmax(0,1fr)_330px]">
        <Card pad={false} className="overflow-hidden">
          <div role="grid" aria-label={`${fmtMonth(month)}: holidays, company days, birthdays and leave`}>
            <div role="row" className="grid grid-cols-7 border-b border-line bg-white">
              {WEEK.map((d) => (
                <div key={d} role="columnheader" className="px-2.5 py-2 text-2xs font-semibold tracking-[0.06em] text-ink3 uppercase">
                  {WEEKDAYS_SHORT[d]}
                </div>
              ))}
            </div>
            <div className="-mt-px -ml-px grid grid-cols-7">
              {days.map((date) => (
                <Day key={date} v={v} date={date} inMonth={monthKey(date) === month} entries={shown.get(date) ?? []} onEdit={manageDays ? setEditing : undefined} />
              ))}
            </div>
          </div>
        </Card>

        <div className="grid min-w-0 grid-cols-3 items-start gap-4 min-[1400px]:flex min-[1400px]:flex-col">
          <Card pad={false}>
            <CardHeader className="px-[18px] pt-[18px]" title="Coming up" sub={`Birthdays, company days and holidays in the next ${AHEAD_DAYS} days`} />
            {upcoming.length === 0 ? (
              <EmptyState compact icon={CalendarHeart} title="Nothing in the next two months" body="Birthdays, company days and holidays show here as they come near." />
            ) : (
              <ul aria-label="Coming up" className="mt-2 flex flex-col pb-2">
                {upcoming.map((e) => {
                  const Icon = KIND[e.kind].icon;
                  return (
                    <li key={e.key} className="flex items-center gap-3 px-[18px] py-2">
                      <span className={cn('grid size-8 flex-none place-items-center rounded-[9px]', KIND[e.kind].chip)}>
                        <Icon size={15} aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-semibold">{entryTitle(v, e)}</span>
                        <span className="block truncate text-xs text-ink3">
                          {entryDetail(e)} · {fmtWeekdayDate(e.date)}
                        </span>
                      </span>
                      <span className={cn('flex-none text-xs', e.date === v.today ? 'font-semibold text-action-ink' : 'text-ink2')}>{when(e.date, v.today)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Birthdays on record"
              sub={staff.length ? `${withBirthday} of ${plural(staff.length, 'person', 'people')}` : 'Nobody is here yet'}
              action={
                managePeople && kept.length > 0 ? (
                  <Button size="sm" icon={Cake} onClick={() => setBirthdaysFor('everyone')}>
                    {keptMissing > 0 ? 'Add birthdays' : 'Edit birthdays'}
                  </Button>
                ) : null
              }
            />
            <p className="mt-2 text-sm text-ink2">
              A birthday is a day and a month, shown to everyone in the workspace. Nobody’s year of birth is shown here.
              {withBirthday < staff.length && !managePeople ? ' Whoever keeps people’s records adds the ones that are missing.' : ''}
            </p>
            <p className="mt-2 text-sm">
              {mine ? (
                <>
                  <span className="text-ink2">Yours: </span>
                  <span className="font-semibold">{sayMonthDay(mine)}</span>
                  {mineFromDob ? null : (
                    <>
                      {' · '}
                      <LinkButton onClick={() => setBirthdaysFor('me')}>Change</LinkButton>
                    </>
                  )}
                </>
              ) : (
                <LinkButton onClick={() => setBirthdaysFor('me')}>Add your birthday</LinkButton>
              )}
            </p>
          </Card>

          <Card pad={false}>
            <CardHeader className="px-[18px] pt-[18px]" title="Company days" sub="Dates the company keeps. They stay working days." />
            {companyDays.length === 0 ? (
              <EmptyState
                compact
                icon={PartyPopper}
                title="No company days yet"
                body={manageDays ? 'Add the company’s birthday, an annual day or a team outing.' : 'Whoever manages attendance adds the company’s birthday and its other dates here.'}
                action={
                  manageDays ? (
                    <Button variant="outline" size="sm" icon={CalendarPlus} onClick={() => setEditing('new')}>
                      Add a company day
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <ul aria-label="Company days" className="mt-2 flex flex-col pb-2">
                {companyDays.map(({ day, next, words }) => (
                  <li key={day.id} className="flex items-center gap-3 px-[18px] py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-semibold">{day.name}</span>
                      <span className="block truncate text-xs text-ink3">
                        {words}
                        {next ? '' : ' · past'}
                      </span>
                    </span>
                    {manageDays ? (
                      <span className="inline-flex flex-none gap-1">
                        <IconButton icon={Pencil} label={`Edit ${day.name}`} variant="ghost" size="sm" onClick={() => setEditing(day)} />
                        <IconButton icon={Trash2} label={`Remove ${day.name}`} variant="ghost" size="sm" onClick={() => remove(day)} disabled={run.pending} />
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {editing ? <CompanyDayDialog day={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      {birthdaysFor ? <BirthdaysDialog people={birthdaysFor === 'me' ? [v.me] : kept.map((m) => m.userId)} own={birthdaysFor === 'me'} onClose={() => setBirthdaysFor(null)} /> : null}
    </>
  );
}

function CompanyDayDialog({ day, onClose }: { day: CompanyDay | null; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const birthdaySet = v.companyDays.find((d) => d.kind === 'birthday' && d.id !== day?.id);
  const birthdayName = `${v.tenant.name}’s birthday`;
  const [kind, setKind] = useState<CompanyDay['kind']>(day?.kind ?? 'event');
  const [name, setName] = useState(day?.name ?? '');
  const [date, setDate] = useState<ISODate | ''>(day?.date ?? '');
  const [yearly, setYearly] = useState(day?.yearly ?? false);
  const [note, setNote] = useState(day?.note ?? '');
  const [tried, setTried] = useState(false);
  const isBirthday = kind === 'birthday';

  const pick = (k: CompanyDay['kind']) => {
    setKind(k);
    // The name follows the kind until someone types their own.
    if (k === 'birthday' && !name.trim()) setName(birthdayName);
    if (k === 'event' && name === birthdayName) setName('');
  };

  const future = isBirthday && date !== '' && date > v.today;
  const submit = async () => {
    setTried(true);
    if (!date || !name.trim() || future) return;
    if (await run(() => saveCompanyDay({ id: day?.id, kind, name, date, yearly, note }), day ? 'Company day saved' : 'Company day added')) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={day ? `Edit ${day.name}` : 'Add a company day'}
      description="Everyone in the workspace sees it on the calendar. It stays a working day: attendance, leave and due dates do not change."
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            {day ? 'Save' : 'Add company day'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Segmented
          aria-label="What kind of day"
          value={kind}
          onChange={pick}
          options={[
            { value: 'event', label: 'A company day' },
            { value: 'birthday', label: 'The company’s birthday', disabled: !!birthdaySet },
          ]}
        />
        {birthdaySet ? <p className="-mt-2 text-xs text-ink3">The company’s birthday is already set: {birthdaySet.name}, {fmtDate(birthdaySet.date)}. Edit that one to change it.</p> : null}
        <Field label="Name" required error={tried && !name.trim() ? 'Name the day.' : undefined}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={isBirthday ? birthdayName : 'Annual day, team outing…'} maxLength={80} autoFocus />
        </Field>
        <Field
          label={isBirthday ? 'Founded on' : 'Date'}
          required
          error={tried && !date ? 'Choose the date.' : future ? 'The day the company was founded cannot be in the future.' : undefined}
          hint={isBirthday ? 'The calendar counts the years from this date, and marks the day every year.' : undefined}
        >
          <DateInput value={date} onChange={setDate} max={isBirthday ? v.today : undefined} />
        </Field>
        {isBirthday ? null : <Switch checked={yearly} onChange={setYearly} label="Comes round on this day every year" />}
        <Field label="Note" hint="Optional. Shown when someone points at the day.">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={200} />
        </Field>
      </div>
    </Dialog>
  );
}

interface DayMonth {
  month: string;
  day: number | null;
}

const blank: DayMonth = { month: '', day: null };
const toMonthDay = (x: DayMonth): string | null => (x.month && x.day != null ? monthDay(Number(x.month), x.day) : null);
const fromMonthDay = (md: string | null | undefined): DayMonth => (isMonthDay(md) ? { month: String(Number(md.slice(0, 2))), day: Number(md.slice(3)) } : blank);

/**
 * Birthdays, as a day and a month: for everyone whose record the viewer keeps, or for the
 * viewer alone. No year is asked for, because HR's birthday list rarely has one and the
 * calendar never shows one. Where a date of birth is on record, the birthday follows it and
 * is changed there.
 */
function BirthdaysDialog({ people, own, onClose }: { people: ID[]; own: boolean; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  // The list is fixed when the dialog opens, so a row does not move under the cursor as it is saved.
  const [rows] = useState(() =>
    people.map((id) => {
      const m = v.member(id);
      return { id, dob: m?.hr.dob ?? null, was: isMonthDay(m?.hr.birthday) ? m!.hr.birthday! : null };
    }),
  );
  const [typed, setTyped] = useState<Record<ID, DayMonth>>(() => Object.fromEntries(rows.map((r) => [r.id, fromMonthDay(r.was)])));
  const [tried, setTried] = useState(false);
  const put = (id: ID, patch: Partial<DayMonth>) => setTyped((all) => ({ ...all, [id]: { ...(all[id] ?? blank), ...patch } }));

  const state = rows.map((r) => {
    const x = typed[r.id] ?? blank;
    const md = toMonthDay(x);
    const half = (x.month !== '') !== (x.day != null);
    const noSuchDay = md != null && !isMonthDay(md);
    return { ...r, x, md, error: half ? 'Give both the day and the month, or neither.' : noSuchDay ? `${MONTHS[Number(x.month) - 1]} has no ${ordinal(x.day!)}.` : '', changed: !r.dob && (half || md !== r.was) };
  });
  const changed = state.filter((r) => r.changed);
  const wrong = state.some((r) => !r.dob && r.error);

  const submit = async () => {
    setTried(true);
    if (wrong) return;
    if (changed.length === 0) return onClose();
    const ok = await run(async () => {
      for (const r of changed) await updatePerson(r.id, { hr: { birthday: r.md } });
      return changed.length;
    }, (n) => (own ? 'Birthday saved' : `${plural(n, 'birthday')} saved`));
    if (ok) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={own ? 'Your birthday' : 'Birthdays'}
      size={own ? 'sm' : 'xl'}
      description="Only the day and the month. Everyone in the workspace sees them on the calendar; nobody is asked for a year."
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending} disabled={changed.length === 0}>
            {own || changed.length === 0 ? 'Save' : `Save ${plural(changed.length, 'birthday')}`}
          </Button>
        </>
      }
    >
      <ul aria-label={own ? 'Your birthday' : 'Birthdays, person by person'} className={cn('grid gap-x-8 gap-y-3', own ? 'grid-cols-1' : 'grid-cols-2')}>
        {state.map((r) => {
          const person = v.person(r.id);
          const name = person?.name ?? 'This person';
          return (
            <li key={r.id} className="min-w-0">
              <div className="flex min-w-0 items-center gap-2.5">
                <Avatar name={person?.name} tone={person?.tone} size="sm" title="" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold">{name}</span>
                  <span className="block truncate text-xs text-ink3">{person?.title}</span>
                </span>
                {r.dob ? (
                  <span className="flex-none text-right text-sm text-ink2">
                    {sayMonthDay(monthDayOf(r.dob))}
                    <span className="block text-xs text-ink3">from the date of birth on record</span>
                  </span>
                ) : (
                  <>
                    <Select className="w-[132px] flex-none" aria-label={`Month of ${name}’s birthday`} value={r.x.month} onChange={(m) => put(r.id, { month: m })} options={MONTH_CHOICES} invalid={tried && !!r.error} />
                    <NumberInput className="w-[64px] flex-none" aria-label={`Day of ${name}’s birthday`} value={r.x.day} onChange={(d) => put(r.id, { day: d })} min={1} max={31} placeholder="Day" invalid={tried && !!r.error} />
                  </>
                )}
              </div>
              {tried && r.error && !r.dob ? (
                <p role="alert" className="mt-1 pl-[34px] text-xs font-medium text-action-ink">
                  {r.error}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
