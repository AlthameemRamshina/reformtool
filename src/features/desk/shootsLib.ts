/**
 * Shoots: what a planned slot clashes with, and the words for it.
 *
 * The clash between two shoots is the test `saveShoot` itself applies (same day, times
 * overlap, a crew member on both, cancelled shoots ignored); it is repeated here only so
 * the planner sees it before saving. Leave, holidays and days off come from the View.
 */
import type { View } from '@/data';
import type { HHMM, ID, ISODate, Shoot } from '@/domain/types';
import { fmtTime, minutesOf, weekday, WEEKDAYS } from '@/lib/dates';
import { firstName } from '@/lib/util';
import type { PillTone } from '@/ui';
import { safeUrl, type CsvRow } from './common';

export const SHOOT_STATUSES: Array<Shoot['status']> = ['planned', 'done', 'cancelled'];

export const SHOOT_STATUS: Record<Shoot['status'], { label: string; tone: PillTone }> = {
  planned: { label: 'Planned', tone: 'info' },
  done: { label: 'Done', tone: 'ok' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const isShootStatus = (s: string): s is Shoot['status'] => (SHOOT_STATUSES as string[]).includes(s);

export interface ShootSlot {
  /** The shoot being edited, so it does not clash with itself. */
  id?: ID;
  date: ISODate | '';
  start: HHMM | '';
  end: HHMM | '';
  crewIds: readonly ID[];
}

export type ShootClash =
  | { kind: 'shoot'; userId: ID; shootId: ID; title: string; start: HHMM; end: HHMM }
  | { kind: 'leave'; userId: ID; half: boolean }
  | { kind: 'day_off'; userId: ID }
  | { kind: 'holiday'; name: string };

/** Everything a shoot in this slot would run into. A clash is a warning: the shoot can still be saved. */
export function shootClashes(v: View, slot: ShootSlot): ShootClash[] {
  if (!slot.date) return [];
  const out: ShootClash[] = [];
  const holiday = v.holidays.find((h) => h.date === slot.date);
  if (holiday) out.push({ kind: 'holiday', name: holiday.name });
  for (const userId of slot.crewIds) {
    const away = v.away.get(userId)?.get(slot.date) ?? 0;
    if (away > 0) out.push({ kind: 'leave', userId, half: away < 1 });
    else if (!holiday && v.member(userId) && !v.isWorkingFor(userId)(slot.date)) out.push({ kind: 'day_off', userId });
  }
  if (slot.start && slot.end && slot.end > slot.start) {
    for (const s of v.shoots) {
      if (s.id === slot.id || s.status === 'cancelled' || s.date !== slot.date) continue;
      if (!(s.start < slot.end && slot.start < s.end)) continue;
      for (const userId of s.crewIds) if (slot.crewIds.includes(userId)) out.push({ kind: 'shoot', userId, shootId: s.id, title: s.title, start: s.start, end: s.end });
    }
  }
  return out;
}

export function clashText(v: View, c: ShootClash, date: ISODate): string {
  switch (c.kind) {
    case 'holiday':
      return `That day is a holiday: ${c.name}.`;
    case 'leave':
      return c.half ? `${v.name(c.userId)} is on leave for half of that day.` : `${v.name(c.userId)} is on leave that day.`;
    case 'day_off':
      return `${WEEKDAYS[weekday(date)]} is a day off for ${firstName(v.name(c.userId))}.`;
    case 'shoot':
      return `${v.name(c.userId)} is also on “${c.title}”, ${fmtTime(c.start)} to ${fmtTime(c.end)}.`;
  }
}

/** The clashes that involve one crew member, in a few words, for the line under their name. */
export function crewNote(c: ShootClash): string {
  switch (c.kind) {
    case 'leave':
      return c.half ? 'On leave for half the day' : 'On leave that day';
    case 'day_off':
      return 'Their day off';
    case 'shoot':
      return `Also on “${c.title}”`;
    case 'holiday':
      return 'Holiday';
  }
}

export function shootMinutes(s: Pick<Shoot, 'start' | 'end'>): number {
  return Math.max(0, minutesOf(s.end) - minutesOf(s.start));
}

export function timeRange(s: Pick<Shoot, 'start' | 'end'>): string {
  return `${fmtTime(s.start)} – ${fmtTime(s.end)}`;
}

/** A link that opens the place on a map. A location typed as a link is used as it is. */
export function mapLink(location: string): string | null {
  const text = location.trim();
  if (!text) return null;
  return safeUrl(text) ?? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`;
}

/** Planned, and its day has gone by without anyone marking it. */
export function isUnmarked(s: Shoot, today: ISODate): boolean {
  return s.status === 'planned' && s.date < today;
}

export function shootCsv(v: View, rows: readonly Shoot[]): CsvRow[] {
  return rows.map((s) => ({
    Date: s.date,
    Start: s.start,
    End: s.end,
    Shoot: s.title,
    Client: v.clientLabel(s.clientId)?.name ?? '',
    Location: s.location,
    Crew: s.crewIds.map((id) => v.name(id)).join('; '),
    'On camera': s.talent,
    Equipment: s.kit.join('; '),
    Status: SHOOT_STATUS[s.status].label,
    'Linked tasks': s.taskIds.length,
    Notes: s.notes,
  }));
}
