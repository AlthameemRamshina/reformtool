/**
 * The PR tracker's reading of the data.
 *
 * A feature is a task that carries `pr`. Where it stands is read from the task, never kept
 * a second time: dropped when the task is dropped, published when the task is done, pitched
 * and waiting once a pitch date is on it, to pitch until then. The counts per client come
 * from the same month book every other page uses (`clientMonth`), so "published" here is
 * the number the client's plan page shows.
 */
import type { View } from '@/data';
import { clientMonth } from '@/data/select';
import { addBooks, bookOf, carriedInto, emptyBook } from '@/domain/months';
import type { Client, ID, ISODate, MediaContact, MonthKey, Task } from '@/domain/types';
import { monthEnd } from '@/lib/dates';
import { sortBy } from '@/lib/util';
import type { PillTone } from '@/ui';
import type { CsvRow } from './common';

export type Feature = Task & { pr: NonNullable<Task['pr']> };

export const isFeature = (t: Task): t is Feature => t.pr != null;

export type PrPhase = 'to_pitch' | 'pitched' | 'published' | 'dropped';

export const PR_PHASES: PrPhase[] = ['to_pitch', 'pitched', 'published', 'dropped'];

export const PR_PHASE: Record<PrPhase, { label: string; tone: PillTone; color: string }> = {
  to_pitch: { label: 'To pitch', tone: 'neutral', color: 'var(--color-ink3, #9a8f97)' },
  pitched: { label: 'Pitched, waiting', tone: 'info', color: 'var(--brand-focus)' },
  published: { label: 'Published', tone: 'ok', color: 'var(--color-green, #12a594)' },
  dropped: { label: 'Dropped', tone: 'bad', color: 'var(--brand-action)' },
};

/** Where a feature stands today. */
export function prPhase(t: Task): PrPhase {
  if (t.cancelledAt) return 'dropped';
  if (t.completedAt) return 'published';
  return t.pr?.pitchedOn ? 'pitched' : 'to_pitch';
}

/** The boards PR features live on: any board holding one, and a board whose address is "pr". */
export function prBoardIds(v: View): Set<ID> {
  const ids = new Set<ID>();
  for (const t of v.tasks) if (t.pr) ids.add(t.boardId);
  for (const b of v.boards) if (b.slug === 'pr') ids.add(b.id);
  return ids;
}

export interface FeatureRow {
  task: Feature;
  phase: PrPhase;
  /** Set for a feature of an earlier month that was still open when this one began. */
  carriedFrom: MonthKey | null;
  daysLate: number;
}

/**
 * The features on a month's pipeline: the month's own as they stand now, then the ones
 * carried into it, placed by what became of them during that month.
 */
export function monthFeatures(v: View, month: MonthKey, clientId = ''): FeatureRow[] {
  const all = v.tasks.filter(isFeature).filter((t) => !clientId || t.clientId === clientId);
  const last = monthEnd(month);
  const own: FeatureRow[] = all.filter((t) => t.workMonth === month).map((task) => ({ task, phase: prPhase(task), carriedFrom: null, daysLate: 0 }));
  const carried: FeatureRow[] = carriedInto(all, month, v.tz, v.today).map((c) => {
    const task = c.task as Feature;
    const phase: PrPhase = c.fate === 'cleared' ? 'published' : c.fate === 'dropped' ? 'dropped' : task.pr.pitchedOn && task.pr.pitchedOn <= last ? 'pitched' : 'to_pitch';
    return { task, phase, carriedFrom: c.fromMonth, daysLate: c.daysLate };
  });
  return [...own, ...carried];
}

/** Things about a feature that do not agree with each other and want a person's eye. */
export function featureFlags(t: Feature): string[] {
  const out: string[] = [];
  if (t.completedAt && !t.cancelledAt && !t.pr.publishedOn) out.push('Coverage not logged');
  if (!t.completedAt && !t.cancelledAt && t.pr.publishedOn) out.push('Published, card still open');
  return out;
}

export interface ClientFeatures {
  client: Client;
  /** What the plan promised for the month, on the PR board's lines. */
  promised: number;
  published: number;
  pitched: number;
  toPitch: number;
  dropped: number;
  /** Promised but not yet created as tasks. Counted inside `toPitch`. */
  notCreated: number;
  /** Features this month outside the plan, and how many of those are published. */
  outside: number;
  outsidePublished: number;
  carriedIn: number;
  carriedOpen: number;
}

/** Per client: features promised, published and on the way, for the PR board's plan lines. */
export function clientFeatures(v: View, month: MonthKey, clientId = ''): ClientFeatures[] {
  const boards = prBoardIds(v);
  const out: ClientFeatures[] = [];
  for (const client of sortBy(v.clients, (c) => c.name)) {
    if (clientId && client.id !== clientId) continue;
    const cm = clientMonth(v, client.id, month);
    if (!cm) continue;
    let book = emptyBook();
    const tasks: Task[] = [];
    for (const l of cm.lines) {
      if (l.line) {
        if (!boards.has(l.line.boardId)) continue;
        book = addBooks(book, l.book);
        tasks.push(...l.tasks);
      } else {
        // Work no longer in the plan: only the PR part of that row belongs here.
        const mine = l.tasks.filter(isFeature);
        if (!mine.length) continue;
        book = addBooks(book, bookOf(mine, v.kindOf, v.tz));
        tasks.push(...mine);
      }
    }
    const extras = cm.extras.filter(isFeature);
    const carried = cm.carriedIn.filter((c) => isFeature(c.task));
    if (book.planned === 0 && extras.length === 0 && carried.length === 0) continue;
    const pitched = tasks.filter((t) => prPhase(t) === 'pitched').length;
    out.push({
      client,
      promised: book.planned,
      published: book.delivered,
      pitched,
      toPitch: book.open - pitched,
      dropped: book.dropped,
      notCreated: book.notCreated,
      outside: extras.length,
      outsidePublished: bookOf(extras, v.kindOf, v.tz).delivered,
      carriedIn: carried.length,
      carriedOpen: carried.filter((c) => c.fate === 'still_open').length,
    });
  }
  return out;
}

export interface CoverageFilters {
  client: string;
  publication: string;
  from: ISODate | '';
  to: ISODate | '';
}

/** Every published feature this person can see, newest first. Dropped tasks are left out. */
export function coverageLog(v: View, f: CoverageFilters): Feature[] {
  const rows = v.tasks.filter(isFeature).filter((t) => {
    const on = t.pr.publishedOn;
    if (!on || t.cancelledAt) return false;
    if (f.client && t.clientId !== f.client) return false;
    if (f.publication && outletKey(t.pr.publication) !== outletKey(f.publication)) return false;
    if (f.from && on < f.from) return false;
    if (f.to && on > f.to) return false;
    return true;
  });
  return sortBy(rows, { by: (t) => t.pr.publishedOn, desc: true }, (t) => t.title);
}

export function coverageCsv(v: View, rows: readonly Feature[]): CsvRow[] {
  return rows.map((t) => ({
    Published: t.pr.publishedOn ?? '',
    Client: v.clientLabel(t.clientId)?.name ?? '',
    Feature: t.title,
    Publication: t.pr.publication,
    Journalist: t.pr.journalist,
    Link: t.pr.url,
    Screenshot: t.pr.screenshotUrl,
    'Counts toward': t.workMonth,
  }));
}

export const outletKey = (s: string): string => s.trim().toLowerCase();
const contactKey = (outlet: string, name: string): string => `${outletKey(outlet)}|${outletKey(name)}`;

/** contact id → the last day a feature naming that journalist at that publication was pitched. */
export function lastPitched(v: View): Map<ID, ISODate> {
  const byKey = new Map<string, ISODate>();
  for (const t of v.tasks) {
    if (!t.pr?.pitchedOn || !t.pr.journalist.trim()) continue;
    const k = contactKey(t.pr.publication, t.pr.journalist);
    const had = byKey.get(k);
    if (!had || t.pr.pitchedOn > had) byKey.set(k, t.pr.pitchedOn);
  }
  const out = new Map<ID, ISODate>();
  for (const c of v.mediaContacts) {
    const on = byKey.get(contactKey(c.outlet, c.name));
    if (on) out.set(c.id, on);
  }
  return out;
}

export function mediaCsv(v: View, rows: readonly MediaContact[], pitched: Map<ID, ISODate>, withDetails: boolean): CsvRow[] {
  return rows.map((c) => ({
    Publication: c.outlet,
    Journalist: c.name,
    Beat: c.beat,
    ...(withDetails ? { Email: c.email, Phone: c.phone, Notes: c.notes } : {}),
    'Last pitched': pitched.get(c.id) ?? '',
    Archived: c.archivedAt ? 'yes' : '',
  }));
}
