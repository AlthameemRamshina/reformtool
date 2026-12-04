/**
 * Leads: follow-up buckets, the answer-time clock, and what a period did to the pipeline.
 *
 * A lead is counted by the date that made it count: created in a period, won in a period,
 * lost in a period. A lead created in October and won in November is October's lead and
 * November's win — the two are never mixed, and what was open on the 1st is carried in
 * as its own line so the flow adds up: open at start + new − won − lost = open at end.
 */
import { addDays, dateOfTs, diffDays, endOfWeek, minutesOf, monthEnd, monthKey, startOfWeek, timeOfTs, type ISODate, type TS } from '@/lib/dates';
import { median } from '@/lib/util';
import type { FollowUp, Lead, LeadStage } from './types';

export type FollowBucket = 'overdue' | 'today' | 'tomorrow' | 'week' | 'month' | 'later';

/** Where one open follow-up sits against today. Each belongs to exactly one bucket. */
export function followBucket(dueAt: TS, today: ISODate, tz: string): FollowBucket {
  const d = dateOfTs(dueAt, tz);
  if (d < today) return 'overdue';
  if (d === today) return 'today';
  if (d === addDays(today, 1)) return 'tomorrow';
  if (d <= endOfWeek(today)) return 'week';
  if (d <= monthEnd(monthKey(today))) return 'month';
  return 'later';
}

/**
 * Which follow-ups a tab shows. The tabs widen: This week holds today and tomorrow too,
 * This month holds the week. Overdue is only what was due before today and is still open.
 */
export function inFollowTab(f: FollowUp, tab: 'overdue' | 'today' | 'tomorrow' | 'week' | 'month', today: ISODate, tz: string): boolean {
  const d = dateOfTs(f.dueAt, tz);
  switch (tab) {
    case 'overdue':
      return !f.doneAt && d < today;
    case 'today':
      return d === today;
    case 'tomorrow':
      return d === addDays(today, 1);
    case 'week':
      return d >= startOfWeek(today) && d <= endOfWeek(today);
    case 'month':
      return monthKey(d) === monthKey(today);
  }
}

export function partOfDay(dueAt: TS, tz: string): 'Morning' | 'Afternoon' | 'Evening' {
  const m = minutesOf(timeOfTs(dueAt, tz));
  return m < 12 * 60 ? 'Morning' : m < 17 * 60 ? 'Afternoon' : 'Evening';
}

/** The next thing to do on a lead: its earliest open follow-up. */
export function nextFollowUp(leadId: string, followUps: Iterable<FollowUp>): FollowUp | null {
  let best: FollowUp | null = null;
  for (const f of followUps) {
    if (f.leadId !== leadId || f.doneAt) continue;
    if (!best || f.dueAt < best.dueAt) best = f;
  }
  return best;
}

// ---------- answer time

/** Minutes a lead waited for its first answer, or null if nobody has answered yet. */
export function firstReplyMin(lead: Lead): number | null {
  if (!lead.firstResponseAt) return null;
  return Math.max(0, Math.round((Date.parse(lead.firstResponseAt) - Date.parse(lead.createdAt)) / 60000));
}

/**
 * A lead still waiting for a first answer, and for how long. Null once it has been
 * answered, or once it is closed. `breached` when the wait has passed the workspace's limit.
 */
export function waiting(lead: Lead, stageType: LeadStage['type'] | undefined, now: TS, slaMin: number): { minutes: number; breached: boolean } | null {
  if (lead.firstResponseAt || lead.archivedAt || stageType !== 'open') return null;
  const minutes = Math.max(0, Math.floor((Date.parse(now) - Date.parse(lead.createdAt)) / 60000));
  return { minutes, breached: minutes > slaMin };
}

export function fmtWait(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return minutes % 60 === 0 ? `${minutes / 60}h` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  const d = Math.floor(minutes / 1440);
  return `${d} day${d === 1 ? '' : 's'}`;
}

/** "Hot" answered within the hour, "warm" within a day. A manual score always wins; this is the default. */
export function scoreFromReply(minutes: number | null): Lead['score'] {
  if (minutes == null) return 'warm';
  return minutes <= 60 ? 'hot' : minutes <= 24 * 60 ? 'warm' : 'cold';
}

// ---------- period figures

/** Decided leads that were won: won ÷ (won + lost). Null when nothing was decided. */
export function winRate(won: number, lost: number): number | null {
  return won + lost > 0 ? won / (won + lost) : null;
}

/** Was the lead open at the end of `date`: created by then, not yet won or lost by then. */
export function leadOpenOn(lead: Lead, date: ISODate, tz: string): boolean {
  if (dateOfTs(lead.createdAt, tz) > date) return false;
  if (lead.wonAt && dateOfTs(lead.wonAt, tz) <= date) return false;
  if (lead.lostAt && dateOfTs(lead.lostAt, tz) <= date) return false;
  return true;
}

export interface PipelineFlow {
  /** Open on the day before the period began: carried in. */
  openAtStart: number;
  /** Created inside the period. */
  created: number;
  /** Won inside the period, whenever they were created. */
  won: number;
  lost: number;
  /** Open at the end of the period, or today for a period still running. */
  openAtEnd: number;
  winRate: number | null;
  /** Median minutes to first answer, over leads created in the period that have been answered. */
  firstReplyMedian: number | null;
  /** Mean value of the leads won in the period, in the base currency. */
  avgDeal: number | null;
  wonValue: number;
  /** Mean days from created to won, over leads won in the period. */
  daysToClose: number | null;
}

/**
 * What a period did to the pipeline. Archived leads count nowhere.
 * openAtStart + created − won − lost = openAtEnd always holds, because a lead is decided once.
 */
export function pipelineFlow(leads: Iterable<Lead>, from: ISODate, to: ISODate, today: ISODate, tz: string, toBase: (l: Lead) => number): PipelineFlow {
  const end = to > today ? today : to;
  const dayBefore = addDays(from, -1);
  const f: PipelineFlow = { openAtStart: 0, created: 0, won: 0, lost: 0, openAtEnd: 0, winRate: null, firstReplyMedian: null, avgDeal: null, wonValue: 0, daysToClose: null };
  const replies: number[] = [];
  let closeDays = 0;
  for (const l of leads) {
    if (l.archivedAt) continue;
    const created = dateOfTs(l.createdAt, tz);
    const won = l.wonAt ? dateOfTs(l.wonAt, tz) : null;
    const lost = l.lostAt ? dateOfTs(l.lostAt, tz) : null;
    if (leadOpenOn(l, dayBefore, tz)) f.openAtStart++;
    if (created >= from && created <= end) {
      f.created++;
      const r = firstReplyMin(l);
      if (r != null) replies.push(r);
    }
    if (won && won >= from && won <= end) {
      f.won++;
      f.wonValue += toBase(l);
      closeDays += Math.max(0, diffDays(won, created));
    }
    if (lost && lost >= from && lost <= end) f.lost++;
    if (leadOpenOn(l, end, tz)) f.openAtEnd++;
  }
  f.winRate = winRate(f.won, f.lost);
  f.firstReplyMedian = median(replies);
  f.avgDeal = f.won ? f.wonValue / f.won : null;
  f.daysToClose = f.won ? closeDays / f.won : null;
  return f;
}

/** What became of the leads created in a period: the cohort view. */
export function cohortOf(leads: Iterable<Lead>, from: ISODate, to: ISODate, tz: string): { created: number; won: number; lost: number; open: number } {
  const c = { created: 0, won: 0, lost: 0, open: 0 };
  for (const l of leads) {
    if (l.archivedAt) continue;
    const created = dateOfTs(l.createdAt, tz);
    if (created < from || created > to) continue;
    c.created++;
    if (l.wonAt) c.won++;
    else if (l.lostAt) c.lost++;
    else c.open++;
  }
  return c;
}
