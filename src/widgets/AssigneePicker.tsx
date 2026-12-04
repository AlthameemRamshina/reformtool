/**
 * The picker that knows: choose a person for a piece of work, with each person's free time
 * on the day it would land, whether they are away, and whether they have worked for the
 * client before. People on the board come first, the freest of them at the top.
 *
 *   <AssigneePicker value={step.userId} onChange={assign} date={step.plannedOn} minutes={step.estimateMin} boardId={task.boardId} clientId={task.clientId} clearable />
 *
 * `assigneeOptions` gives the same list for a custom control.
 */
import { useMemo } from 'react';
import { useView, type View } from '@/data';
import { capacityFor, loadMap } from '@/data/select';
import { fitOf } from '@/domain/capacity';
import { peopleOn } from '@/domain/tasks';
import type { ID, ISODate } from '@/domain/types';
import { fmtDuration } from '@/lib/dates';
import { Combobox, Pill, type ComboOption, type PillTone } from '@/ui';

export interface AssigneeContext {
  /** The day the work would be done. Defaults to today. */
  date?: ISODate;
  /** How long it takes, in minutes. Decides Fits, Tight or Over. */
  minutes?: number;
  /** People on this board are listed first. */
  boardId?: ID | null;
  /** Marks who has worked for this client. */
  clientId?: ID | null;
  /** People to leave out (someone already on the task). */
  exclude?: readonly ID[];
  /** Offer only people on the board. Default false: anyone can be picked, the board's people first. */
  boardOnly?: boolean;
}

export interface Assignee {
  userId: ID;
  name: string;
  title: string;
  onBoard: boolean;
  knowsClient: boolean;
  /** Minutes of capacity that day, and why it is zero when it is. */
  capacity: number;
  reason: 'work' | 'off' | 'holiday' | 'leave' | 'half_leave' | 'not_here';
  /** Minutes already on the day. */
  load: number;
  free: number;
  fit: 'fits' | 'tight' | 'over';
}

/** Everyone who could take the work, best first. */
export function assignees(v: View, ctx: AssigneeContext = {}): Assignee[] {
  const date = ctx.date && ctx.date >= v.today ? ctx.date : v.today;
  const minutes = ctx.minutes ?? 0;
  const known = new Set<ID>();
  if (ctx.clientId) for (const t of v.tasks) if (t.clientId === ctx.clientId) for (const id of peopleOn(t)) known.add(id);
  const out: Assignee[] = [];
  for (const m of v.activeMembers) {
    if (ctx.exclude?.includes(m.userId)) continue;
    const onBoard = !!ctx.boardId && m.boardIds.includes(ctx.boardId);
    if (ctx.boardOnly && !onBoard) continue;
    const cap = capacityFor(v, m, date);
    const load = loadMap(v, m.userId, date, date).get(date)?.minutes ?? 0;
    out.push({ userId: m.userId, name: v.name(m.userId), title: m.title, onBoard, knowsClient: known.has(m.userId), capacity: cap.minutes, reason: cap.reason, load, free: cap.minutes - load, fit: fitOf(load, minutes, cap.minutes) });
  }
  const rank = (a: Assignee) => (a.onBoard ? 0 : 1) * 10 + (a.capacity <= 0 ? 5 : a.fit === 'fits' ? 0 : a.fit === 'tight' ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b) || b.free - a.free || a.name.localeCompare(b.name));
}

const AWAY: Record<Exclude<Assignee['reason'], 'work' | 'half_leave'>, string> = { off: 'Day off', holiday: 'Holiday', leave: 'On leave', not_here: 'Not here' };

function badge(a: Assignee, withTime: boolean): { text: string; tone: PillTone } {
  if (a.reason !== 'work' && a.reason !== 'half_leave') return { text: AWAY[a.reason], tone: 'neutral' };
  const half = a.reason === 'half_leave' ? ' · half day' : '';
  if (a.fit === 'over') return { text: a.free < 0 ? `Over by ${fmtDuration(-a.free)}${half}` : `Over${half}`, tone: 'bad' };
  if (a.fit === 'tight') return { text: `Tight${half}`, tone: 'warn' };
  return { text: withTime ? `${fmtDuration(Math.max(0, a.free))} free${half}` : `Fits${half}`, tone: 'ok' };
}

export function assigneeOptions(v: View, ctx: AssigneeContext = {}): ComboOption[] {
  return assignees(v, ctx).map((a) => {
    const b = badge(a, true);
    return {
      value: a.userId,
      label: a.name,
      sub: [a.title, a.onBoard || !ctx.boardId ? null : 'not on this board', a.knowsClient ? 'has worked for this client' : null].filter(Boolean).join(' · '),
      tone: v.user(a.userId)?.tone,
      avatar: true,
      right: (
        <Pill tone={b.tone} className="flex-none">
          {b.text}
        </Pill>
      ),
      keywords: a.title,
    };
  });
}

export interface AssigneePickerProps extends AssigneeContext {
  value: ID | null | undefined;
  onChange: (userId: ID | null) => void;
  clearable?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  placeholder?: string;
  variant?: 'field' | 'chip';
  label?: string;
  align?: 'start' | 'center' | 'end';
  id?: string;
  className?: string;
}

export function AssigneePicker({ value, onChange, clearable, disabled, invalid, placeholder = 'Unassigned', variant, label, align, id, className, date, minutes, boardId, clientId, exclude, boardOnly }: AssigneePickerProps) {
  const v = useView();
  const key = exclude?.join(',') ?? '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const options = useMemo(() => assigneeOptions(v, { date, minutes, boardId, clientId, exclude, boardOnly }), [v, date, minutes, boardId, clientId, key, boardOnly]);
  // Someone already chosen stays visible even if they have since left or been excluded.
  const withCurrent = useMemo(() => {
    if (!value || options.some((o) => o.value === value)) return options;
    const p = v.person(value);
    return p ? [...options, { value, label: p.name, sub: p.active ? p.title : 'No longer here', tone: p.tone, avatar: true }] : options;
  }, [options, value, v]);
  return <Combobox value={value ?? null} onChange={onChange} options={withCurrent} clearable={clearable} disabled={disabled} invalid={invalid} placeholder={placeholder} variant={variant} label={label} align={align} id={id} className={className} searchable width={360} />;
}
