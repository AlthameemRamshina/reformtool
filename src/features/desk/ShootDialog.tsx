/**
 * Plan a shoot, or change one.
 *
 * The crew list shows each person's day: what they already have booked, whether the shoot
 * still fits, and whether they are away. Clashes (another shoot at that time, leave, a
 * holiday, a day off) are listed before saving. A clash warns; it never blocks.
 */
import { useEffect, useMemo, useState } from 'react';
import { MapPin, Plus, X } from 'lucide-react';
import { useAct, useView } from '@/data';
import { saveShoot } from '@/data/actions';
import { fitOf } from '@/domain/capacity';
import type { HHMM, ID, ISODate, Shoot } from '@/domain/types';
import { fmtDayMonth, fmtDuration, minutesOf, plural } from '@/lib/dates';
import { sortBy } from '@/lib/util';
import { assignees, type Assignee } from '@/widgets/AssigneePicker';
import { Banner, Button, Combobox, DateInput, Dialog, Field, Input, Pill, Tag, Textarea, TimeInput, type ComboOption, type PillTone } from '@/ui';
import { Ext } from './common';
import { clashText, mapLink, shootClashes, shootMinutes } from './shootsLib';

export type ShootDraft = Partial<Pick<Shoot, 'clientId' | 'title' | 'date' | 'start' | 'end' | 'location' | 'crewIds' | 'talent' | 'kit' | 'notes' | 'taskIds'>>;

export interface ShootDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The shoot to change. Leave out to plan a new one. */
  shoot?: Shoot | null;
  /** What a new shoot starts with: a day picked on the calendar, or a cancelled shoot being planned again. */
  draft?: ShootDraft | null;
  onSaved?: (shoot: Shoot) => void;
}

interface Errors {
  title?: string;
  date?: string;
  time?: string;
}

/** What the shoot does to one person's day: away, over, tight, or how much is left after it. */
function crewBadge(a: Assignee, add: number): { text: string; tone: PillTone } {
  if (a.reason === 'leave') return { text: 'On leave', tone: 'warn' };
  if (a.reason === 'holiday') return { text: 'Holiday', tone: 'neutral' };
  if (a.reason === 'off') return { text: 'Day off', tone: 'neutral' };
  if (a.reason === 'not_here') return { text: 'Not here', tone: 'neutral' };
  const half = a.reason === 'half_leave' ? ' · half day leave' : '';
  const left = a.capacity - a.load - add;
  const fit = fitOf(a.load, add, a.capacity);
  if (fit === 'over') return { text: `Over by ${fmtDuration(Math.max(0, -left))}${half}`, tone: 'bad' };
  if (fit === 'tight') return { text: `Tight${half}`, tone: 'warn' };
  return { text: `${fmtDuration(Math.max(0, left))} left${half}`, tone: 'ok' };
}

export function ShootDialog({ open, onOpenChange, shoot, draft, onSaved }: ShootDialogProps) {
  const v = useView();
  const run = useAct();
  const [title, setTitle] = useState('');
  const [clientId, setClientId] = useState<ID | null>(null);
  const [date, setDate] = useState<ISODate | ''>(v.today);
  const [start, setStart] = useState<HHMM | ''>('10:00');
  const [end, setEnd] = useState<HHMM | ''>('13:00');
  const [location, setLocation] = useState('');
  const [talent, setTalent] = useState('');
  const [crewIds, setCrewIds] = useState<ID[]>([]);
  const [kit, setKit] = useState<string[]>([]);
  const [kitDraft, setKitDraft] = useState('');
  const [notes, setNotes] = useState('');
  const [taskIds, setTaskIds] = useState<ID[]>([]);
  const [errors, setErrors] = useState<Errors>({});

  const editId = shoot?.id ?? null;
  useEffect(() => {
    if (!open) return;
    const from: ShootDraft = shoot ?? draft ?? {};
    setTitle(from.title ?? '');
    setClientId(from.clientId ?? null);
    setDate(from.date ?? v.today);
    setStart(from.start ?? '10:00');
    setEnd(from.end ?? '13:00');
    setLocation(from.location ?? '');
    setTalent(from.talent ?? '');
    setCrewIds([...(from.crewIds ?? [])]);
    setKit([...(from.kit ?? [])]);
    setKitDraft('');
    setNotes(from.notes ?? '');
    setTaskIds([...(from.taskIds ?? [])]);
    setErrors({});
    // Filled once each time the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editId]);

  const timed = !!start && !!end && end > start;
  const minutes = timed ? minutesOf(end) - minutesOf(start) : 0;

  const clients = useMemo<ComboOption[]>(
    () => sortBy(v.clients.filter((c) => !c.archivedAt || c.id === clientId), (c) => c.name).map((c) => ({ value: c.id, label: c.name, tone: c.tone, avatar: true })),
    [v.clients, clientId],
  );

  const crewKey = crewIds.join(',');
  const crewOptions = useMemo<ComboOption[]>(() => {
    // Loads are worked out for today onward; a day already gone shows names only.
    const live = !!date && date >= v.today;
    const list = assignees(v, { date: date || v.today, clientId });
    const options: ComboOption[] = list.map((a) => {
      // This shoot is already part of the load of people who are on it: add only the change.
      const counted = shoot && shoot.status !== 'cancelled' && shoot.date === date && shoot.crewIds.includes(a.userId) ? shootMinutes(shoot) : 0;
      const badge = live ? crewBadge(a, minutes - counted) : null;
      return {
        value: a.userId,
        label: a.name,
        sub: [a.title, live ? `${fmtDuration(a.load)} booked` : null, a.knowsClient ? 'has worked for this client' : null].filter(Boolean).join(' · '),
        tone: v.user(a.userId)?.tone,
        avatar: true,
        keywords: a.title,
        right: badge ? (
          <Pill tone={badge.tone} className="flex-none">
            {badge.text}
          </Pill>
        ) : undefined,
      };
    });
    // Someone on the crew who has since left stays listed, so the crew is shown whole.
    for (const id of crewIds) {
      if (options.some((o) => o.value === id)) continue;
      const p = v.person(id);
      if (p) options.push({ value: id, label: p.name, sub: 'No longer here', tone: p.tone, avatar: true });
    }
    return options;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, date, minutes, clientId, editId, crewKey]);

  const taskKey = taskIds.join(',');
  const taskOptions = useMemo<ComboOption[]>(
    () =>
      sortBy(
        v.tasks.filter((t) => taskIds.includes(t.id) || (!t.cancelledAt && !t.completedAt && (!clientId || t.clientId === clientId))),
        (t) => t.dueOn,
      ).map((t) => ({
        value: t.id,
        label: t.title,
        sub: [v.clientLabel(t.clientId)?.name, v.board(t.boardId)?.name, `due ${fmtDayMonth(t.dueOn)}`].filter(Boolean).join(' · '),
        dot: v.board(t.boardId)?.color,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [v, clientId, taskKey],
  );

  const clashes = useMemo(() => shootClashes(v, { id: shoot?.id, date, start, end, crewIds }), [v, shoot?.id, date, start, end, crewKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const map = mapLink(location);

  const addKit = () => {
    const items = kitDraft
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x && !kit.includes(x));
    if (items.length) setKit([...kit, ...items]);
    setKitDraft('');
  };

  const save = async () => {
    const next: Errors = {};
    if (!title.trim()) next.title = 'Name the shoot.';
    if (!date) next.date = 'Choose the date.';
    if (!timed) next.time = 'The shoot ends after it starts.';
    setErrors(next);
    if (Object.keys(next).length || !date) return;
    const pending = kitDraft
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x && !kit.includes(x));
    const result = await run(
      () => saveShoot({ id: shoot?.id, clientId, title, date, start, end, location, crewIds, talent, kit: [...kit, ...pending], notes, taskIds }),
      (r) => {
        const done = shoot ? 'Shoot saved' : 'Shoot planned';
        return r.clashes.length ? `${done}, with ${plural(r.clashes.length, 'crew clash', 'crew clashes')} still to sort out` : done;
      },
    );
    if (!result) return;
    onOpenChange(false);
    onSaved?.(result.shoot);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={shoot ? 'Change the shoot' : 'Plan a shoot'}
      description="The crew are told the day, the time and the place."
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            {shoot ? 'Save shoot' : clashes.length ? 'Plan it anyway' : 'Plan shoot'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-6 gap-x-4 gap-y-3.5">
        <Field label="Shoot" required error={errors.title} className="col-span-4">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What is being shot" autoFocus />
        </Field>
        <Field label="Client" className="col-span-2">
          <Combobox value={clientId} onChange={setClientId} options={clients} clearable searchable placeholder="No client" />
        </Field>

        <Field label="Date" required error={errors.date} className="col-span-2">
          <DateInput value={date} onChange={setDate} />
        </Field>
        <Field label="Starts" required error={errors.time} className="col-span-2">
          <TimeInput value={start} onChange={setStart} />
        </Field>
        <Field label="Ends" required hint={timed ? fmtDuration(minutes) : undefined} className="col-span-2">
          <TimeInput value={end} onChange={setEnd} />
        </Field>

        <Field
          label="Location"
          className="col-span-4"
          hint={
            map ? (
              <Ext href={map} className="text-xs">
                Check it on the map
              </Ext>
            ) : (
              'An address, a place name, or a map link.'
            )
          }
        >
          <Input value={location} onChange={(e) => setLocation(e.target.value)} left={<MapPin size={15} className="text-ink3" />} />
        </Field>
        <Field label="On camera" className="col-span-2">
          <Input value={talent} onChange={(e) => setTalent(e.target.value)} placeholder="Who is being filmed" />
        </Field>

        <Field label="Crew" className="col-span-6" hint="Each person’s line shows what they already have that day and what is left after this shoot.">
          <Combobox multiple value={crewIds} onChange={setCrewIds} options={crewOptions} searchable placeholder="Nobody yet" width={460} />
        </Field>

        {clashes.length ? (
          <Banner tone="warn" title={`${plural(clashes.length, 'clash', 'clashes')} to know about`} className="col-span-6">
            <ul aria-label="Clashes" className="list-disc pl-4">
              {clashes.map((c, i) => (
                <li key={i}>{clashText(v, c, date || v.today)}</li>
              ))}
            </ul>
            <p className="mt-1">A clash is a warning, not a block: you can still save the shoot.</p>
          </Banner>
        ) : null}

        <div className="col-span-6">
          <Field label="Equipment" hint="Press Enter after each item, or separate several with commas.">
            <Input
              value={kitDraft}
              onChange={(e) => setKitDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addKit();
                }
              }}
              placeholder="Camera body, 35mm lens, lights"
              right={
                <button type="button" onClick={addKit} aria-label="Add equipment" className="ui-press grid size-6 place-items-center rounded-[6px] text-ink2 hover:bg-line2 hover:text-ink">
                  <Plus size={14} />
                </button>
              }
            />
          </Field>
          {kit.length ? (
            <ul aria-label="Equipment list" className="mt-2 flex flex-wrap gap-1.5">
              {kit.map((item) => (
                <li key={item}>
                  <Tag className="gap-1 pr-1">
                    {item}
                    <button type="button" aria-label={`Remove ${item}`} onClick={() => setKit(kit.filter((x) => x !== item))} className="grid size-4 place-items-center rounded-[4px] hover:bg-line hover:text-ink">
                      <X size={11} />
                    </button>
                  </Tag>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <Field label="Linked tasks" className="col-span-6" hint={clientId ? 'Open tasks for this client.' : 'Open tasks. Choose a client to narrow the list.'}>
          <Combobox multiple value={taskIds} onChange={setTaskIds} options={taskOptions} searchable placeholder="None" emptyText="No open tasks" width={460} />
        </Field>

        <Field label="Notes" className="col-span-6">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Call time, parking, what to bring" />
        </Field>
      </div>
    </Dialog>
  );
}
