/**
 * Reading a client's month: why a month is covered, part covered or not covered at all,
 * and how its book splits by board. Pure helpers over the shared selectors; nothing here
 * decides a count, it only explains the ones `clientMonth` returns.
 */
import type { ClientMonth } from '@/data/select';
import type { View } from '@/data/view';
import { addBooks, bookOf, emptyBook, type MonthBook } from '@/domain/months';
import type { MonthProposal } from '@/domain/plans';
import type { ID, ISODate, MonthKey, Retainer, Task } from '@/domain/types';
import { fmtDate, fmtDayMonth, fmtMonth, monthEnd, monthStart } from '@/lib/dates';
import { groupBy } from '@/lib/util';

export type CoverReason = 'covered' | 'no_retainer' | 'before' | 'lapsed' | 'ended' | 'paused' | 'part';

export interface Cover {
  /** full: the whole month is owed · partial: a share of it · none: nothing is owed. */
  kind: 'full' | 'partial' | 'none';
  reason: CoverReason;
  /** One word for a tag on a row: "Paused", "Lapsed", "Part month". Empty when the month is fully covered. */
  tag: string;
  title: string;
  body: string;
  tone: 'info' | 'warn' | 'bad' | 'neutral';
}

/** The last day a retainer runs or ran. */
export function lastDayOf(r: Retainer): ISODate {
  return r.status === 'ended' && r.endedOn && r.endedOn < r.endOn ? r.endedOn : r.endOn;
}

function pauseWords(p: Retainer['pauses'][number]): string {
  const span = p.to ? `${fmtDayMonth(p.from)} to ${fmtDayMonth(p.to)}` : `from ${fmtDayMonth(p.from)}, with no end date yet`;
  return p.reason ? `paused ${span} (${p.reason})` : `paused ${span}`;
}

/**
 * Why a month owes what it owes. `clientMonth` has already decided the coverage; this puts
 * it into words, so a month before the retainer, inside a pause or after a lapse never
 * reads as a month where nothing got done.
 */
export function coverOf(v: View, clientId: ID, month: MonthKey, m: ClientMonth): Cover {
  const first = monthStart(month);
  const last = monthEnd(month);
  const name = fmtMonth(month);
  const mine = v.retainers.filter((r) => r.clientId === clientId);

  if (m.retainer && m.coverage && m.coverage.days.length > 0) {
    if (!m.partial) return { kind: 'full', reason: 'covered', tag: '', title: '', body: '', tone: 'info' };
    const r = m.retainer;
    const why: string[] = [];
    if (r.startOn > first) why.push(`started on ${fmtDate(r.startOn)}`);
    const end = lastDayOf(r);
    if (end < last) why.push(r.status === 'ended' ? `ended on ${fmtDate(end)}` : end < v.today ? `lapsed on ${fmtDate(end)} and has not been renewed` : `ends on ${fmtDate(end)}`);
    const pauses = r.pauses.filter((p) => p.from <= last && (p.to == null || p.to >= first));
    for (const p of pauses) why.push(pauseWords(p));
    const share = v.tenant.settings.prorateMonth ? 'So the plan is owed in part: each line owes its share of the month, by working days.' : 'Proration is switched off for this workspace, so the plan is still owed in full.';
    return {
      kind: 'partial',
      reason: pauses.length ? 'paused' : 'part',
      tag: pauses.length ? 'Paused part of the month' : 'Part month',
      title: `The retainer covers ${m.coverage.days.length} of ${m.coverage.total} working days in ${name}`,
      body: `${why.length ? `It ${why.join(', and ')}. ` : ''}${share}`,
      tone: pauses.length ? 'warn' : 'info',
    };
  }

  if (mine.length === 0) return { kind: 'none', reason: 'no_retainer', tag: 'No retainer', title: `No retainer covers ${name}`, body: 'This client has no retainer yet, so nothing is owed.', tone: 'neutral' };

  // A retainer whose dates take in the month but which runs on none of its working days: paused throughout.
  const spanning = mine.find((r) => r.startOn <= last && lastDayOf(r) >= first);
  if (spanning) {
    const pauses = spanning.pauses.filter((p) => p.from <= last && (p.to == null || p.to >= first));
    if (pauses.length) {
      return { kind: 'none', reason: 'paused', tag: 'Paused', title: `The retainer is paused for all of ${name}`, body: `It is ${pauses.map(pauseWords).join(', and ')}. Nothing is owed for a month that is paused throughout.`, tone: 'warn' };
    }
    return { kind: 'none', reason: 'part', tag: 'No working days', title: `The retainer covers no working day in ${name}`, body: `It runs from ${fmtDate(spanning.startOn)} to ${fmtDate(lastDayOf(spanning))}, and none of those days in ${name} is a working day.`, tone: 'neutral' };
  }

  const later = mine.filter((r) => r.startOn > last).sort((a, b) => (a.startOn < b.startOn ? -1 : 1))[0];
  const earlier = mine.filter((r) => lastDayOf(r) < first).sort((a, b) => (lastDayOf(a) < lastDayOf(b) ? 1 : -1))[0];
  if (!earlier && later) {
    return { kind: 'none', reason: 'before', tag: 'Before the retainer', title: `${name} is before the retainer`, body: `The retainer starts on ${fmtDate(later.startOn)}. Nothing is owed for ${name}.`, tone: 'info' };
  }
  if (earlier) {
    const end = lastDayOf(earlier);
    if (earlier.status === 'ended') {
      return { kind: 'none', reason: 'ended', tag: 'Ended', title: `The retainer ended before ${name}`, body: `It ended on ${fmtDate(end)}${later ? `, and the next one starts on ${fmtDate(later.startOn)}` : ''}. Nothing is owed for ${name}.`, tone: 'neutral' };
    }
    if (end < v.today) {
      return { kind: 'none', reason: 'lapsed', tag: 'Lapsed', title: `The retainer lapsed before ${name}`, body: `Its last day was ${fmtDate(end)} and it has not been renewed, so nothing is owed for ${name} and no tasks are created. Renew it to bring the month back under cover.`, tone: 'bad' };
    }
    return { kind: 'none', reason: 'lapsed', tag: 'Past the end date', title: `${name} is after the retainer’s last day`, body: `The retainer runs to ${fmtDate(end)}. ${name} is owed nothing unless it is renewed before then.`, tone: 'warn' };
  }
  return { kind: 'none', reason: 'no_retainer', tag: 'No retainer', title: `No retainer covers ${name}`, body: 'Nothing is owed for this month.', tone: 'neutral' };
}

/** A month's plan work split by board. The books add up to `m.book`. */
export function boardBooks(v: View, m: ClientMonth): Map<ID, MonthBook> {
  const out = new Map<ID, MonthBook>();
  const add = (boardId: ID, book: MonthBook) => out.set(boardId, addBooks(out.get(boardId) ?? emptyBook(), book));
  for (const l of m.lines) {
    if (l.line) add(l.line.boardId, l.book);
    else for (const [boardId, tasks] of groupBy(l.tasks, (t) => t.boardId)) add(boardId, bookOf(tasks, v.kindOf, v.tz));
  }
  return out;
}

/**
 * Tasks a plan would leave behind this month: created from the plan, still not started,
 * and now beyond what their line asks for (or their line is gone). The counts come from the
 * same proposal that says what would be created; `savePlan` reports the same tasks back.
 */
export function previewSurplus(v: View, clientId: ID, proposal: MonthProposal): Task[] {
  const planned = new Map(proposal.lines.map((l) => [l.line.key, l.planned]));
  return v.tasks.filter((t) => {
    if (t.clientId !== clientId || t.workMonth !== proposal.month || t.origin !== 'plan') return false;
    if (t.cancelledAt || t.completedAt || v.kindOf(t.stageId) !== 'todo') return false;
    const owed = t.planLineKey ? planned.get(t.planLineKey) : undefined;
    return owed === undefined || (t.seq ?? 0) > owed;
  });
}
