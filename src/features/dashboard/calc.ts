/**
 * What the dashboards add up.
 *
 * Every rule (what a month owes, what is late, what a day of attendance counts as, what a
 * lead period did) lives in `src/domain` and `@/data/select`. This file only groups and
 * ranks what those return, so a dashboard figure and the list it links to can never
 * disagree. All pure: a `View` and a period in, plain data out.
 */
import type { View } from '@/data';
import { agencyMonth, attendanceDays, attendanceMonth, capacityFor, currentRetainer, invoiceInfo, leadInfo, loadMap, taskInfo, type AgencyMonth, type ClientMonth, type LineMonth, type RetainerInfo, type TaskInfo } from '@/data/select';
import { canDecideLeave, canEditClient, canEditInvoice, canEditLead, canSeeAttendance, canSeeWorkload } from '@/domain/access';
import type { AttendanceSummary, DayRecord } from '@/domain/attendance';
import { AGE_BUCKETS, docTotals, outstanding, periodMoney, type AgeBucket, type PeriodMoney } from '@/domain/billing';
import { loadTone, type CapReason, type LoadTone } from '@/domain/capacity';
import { cohortOf, firstReplyMin, fmtWait, followBucket, pipelineFlow, type PipelineFlow } from '@/domain/leads';
import { addBooks, bookOf, carriedInto, completionSeries, emptyBook, evenSeries, isOpen, monthPhase, outcomeOf, paceOf, summarizeCarry, type CarrySummary, type MonthBook, type Pace } from '@/domain/months';
import { responsibleId, waitingDays } from '@/domain/tasks';
import type { Board, Client, ID, Lead, LeaveRequest, Member, StageKind, Task } from '@/domain/types';
import {
  addDays,
  addMonths,
  addMonthsToDate,
  dateOfTs,
  diffDays,
  eachDay,
  eachMonth,
  fmtDate,
  fmtDayMonth,
  fmtMonthShort,
  isISODate,
  isMonthKey,
  minutesOf,
  monthEnd,
  monthKey,
  monthName,
  monthOfTs,
  monthStart,
  parts,
  plural,
  presetRange,
  compareRange,
  type DateRange,
  type ISODate,
  type MonthKey,
  type RangePreset,
  type TS,
} from '@/lib/dates';
import { byCurrency, fmtMoney, toBase, type Currency, type MoneyByCurrency } from '@/lib/money';
import { groupBy, median, sortBy } from '@/lib/util';

// ---------------------------------------------------------------- the period

export const DASH_PRESETS: RangePreset[] = ['this_week', 'this_month', 'last_month', 'last_30', 'this_year'];

export interface RangeChoice extends DateRange {
  preset?: RangePreset;
}

/** The range a dashboard shows, from `range=` (a preset that keeps moving with today) or `from`/`to`. This month when neither is set. */
export function readRange(get: (name: string) => string, today: ISODate): RangeChoice {
  const preset = get('range') as RangePreset;
  if (preset && DASH_PRESETS.includes(preset)) return { ...presetRange(preset, today), preset };
  const from = get('from');
  const to = get('to');
  if (isISODate(from) && isISODate(to) && from <= to) return { from, to };
  return { ...presetRange('this_month', today), preset: 'this_month' };
}

/** How a chosen range is written to the URL. The default (this month) writes nothing. */
export function rangePatch(value: RangeChoice): { range: string | null; from: string | null; to: string | null } {
  if (value.preset) return { range: value.preset === 'this_month' ? null : value.preset, from: null, to: null };
  return { range: null, from: value.from, to: value.to };
}

export function readMonth(raw: string, current: MonthKey): MonthKey {
  return isMonthKey(raw) ? raw : current;
}

export interface Compare {
  /** The range as counted: cut at today while it is still running. */
  current: DateRange;
  previous: DateRange;
  /** "vs the same days last month" */
  label: string;
}

/** What a period is compared with, and the words for it. */
export function comparePeriod(range: DateRange, today: ISODate): Compare {
  const { current, previous } = compareRange(range, today);
  const wholeMonth = current.from === monthStart(monthKey(current.from)) && current.to === monthEnd(monthKey(current.from));
  const sameDays = previous.from === addMonthsToDate(current.from, -1) && previous.to === addMonthsToDate(current.to, -1);
  const days = diffDays(current.to, current.from) + 1;
  const label = wholeMonth ? `vs ${monthName(monthKey(previous.from))}` : sameDays && monthKey(current.from) === monthKey(current.to) ? 'vs the same days last month' : `vs the ${plural(days, 'day')} before`;
  return { current, previous, label };
}

export interface Change {
  value: string;
  dir: 'up' | 'down' | 'flat';
}

/** A change between two counts, or null when there is nothing on either side to compare. */
export function changeOf(now: number, before: number): Change | null {
  if (now === 0 && before === 0) return null;
  if (before === 0) return { value: `+${now}`, dir: 'up' };
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return { value: '0%', dir: 'flat' };
  return { value: `${Math.abs(pct)}%`, dir: pct > 0 ? 'up' : 'down' };
}

/** A change between two rates (0–1), in points. */
export function pointsOf(now: number | null, before: number | null): Change | null {
  if (now == null || before == null) return null;
  const pts = Math.round((now - before) * 100);
  if (pts === 0) return { value: '0 pts', dir: 'flat' };
  return { value: `${Math.abs(pts)} pts`, dir: pts > 0 ? 'up' : 'down' };
}

const inDates = (d: ISODate | null, r: DateRange) => d != null && d >= r.from && d <= r.to;

// ---------------------------------------------------------------- sales

/** Leads that count: archived ones count nowhere. */
export function liveLeads(v: View): Lead[] {
  return v.leads.filter((l) => !l.archivedAt);
}

export interface SalesScope {
  /** The leads the dashboard counts. */
  leads: Lead[];
  /** True when the person sees only their own leads: the dashboard is then about them. */
  own: boolean;
  /** Open leads nobody owns yet, which anyone may pick up. Not in an own-scope person's numbers. */
  unowned: number;
}

/**
 * Whose leads the Sales dashboard counts. Someone who sees every lead gets them all. Someone
 * with only their own gets a dashboard about themself: leads they own, and not the unowned
 * ones they could pick up or the ones they logged for a colleague.
 */
export function salesScope(v: View): SalesScope {
  const live = liveLeads(v);
  const own = v.scope('leads.view') !== 'all';
  const unowned = live.filter((l) => l.ownerId == null && v.leadStage(l.stageId)?.type === 'open').length;
  return { leads: own ? live.filter((l) => l.ownerId === v.me) : live, own, unowned };
}

const baseValue = (v: View) => (l: Lead) => toBase(l.value, l.currency, v.tenant.baseCurrency, v.tenant.fxRates);

export interface SalesSummary {
  compare: Compare;
  flow: PipelineFlow;
  before: PipelineFlow;
  /** What became of the leads created in the period. */
  cohort: { created: number; won: number; lost: number; open: number };
}

export function salesSummary(v: View, range: DateRange, leads: Lead[] = liveLeads(v)): SalesSummary {
  const compare = comparePeriod(range, v.today);
  const base = baseValue(v);
  return {
    compare,
    flow: pipelineFlow(leads, compare.current.from, compare.current.to, v.today, v.tz, base),
    before: pipelineFlow(leads, compare.previous.from, compare.previous.to, v.today, v.tz, base),
    cohort: cohortOf(leads, compare.current.from, compare.current.to, v.tz),
  };
}

export interface SeriesPoint {
  key: string;
  label: string;
  /** Null for a day that has not come yet. */
  value: number | null;
}

/** Leads created across a range: by day, or by month once the range is longer than two months. */
export function leadsCreatedSeries(leads: Lead[], range: DateRange, today: ISODate, tz: string): { unit: 'day' | 'month'; points: SeriesPoint[] } {
  const byDay = new Map<ISODate, number>();
  for (const l of leads) {
    const d = dateOfTs(l.createdAt, tz);
    if (inDates(d, range)) byDay.set(d, (byDay.get(d) ?? 0) + 1);
  }
  if (diffDays(range.to, range.from) < 62) {
    return { unit: 'day', points: eachDay(range.from, range.to).map((d) => ({ key: d, label: fmtDayMonth(d), value: d > today ? null : (byDay.get(d) ?? 0) })) };
  }
  const byMonth = new Map<MonthKey, number>();
  for (const [d, n] of byDay) byMonth.set(monthKey(d), (byMonth.get(monthKey(d)) ?? 0) + n);
  return { unit: 'month', points: eachMonth(monthKey(range.from), monthKey(range.to)).map((m) => ({ key: m, label: fmtMonthShort(m), value: m > monthKey(today) ? null : (byMonth.get(m) ?? 0) })) };
}

export interface SourceRow {
  id: ID | null;
  name: string;
  created: number;
  /** Of those, won so far. */
  won: number;
}

/** Leads created in the period by where they came from, most first. */
export function leadsBySource(v: View, leads: Lead[], range: DateRange): SourceRow[] {
  const rows = new Map<string, SourceRow>();
  for (const l of leads) {
    if (!inDates(dateOfTs(l.createdAt, v.tz), range)) continue;
    const key = l.sourceId ?? '';
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { id: l.sourceId, name: v.leadSources.find((s) => s.id === l.sourceId)?.name ?? 'No source', created: 0, won: 0 }));
    row.created++;
    if (l.wonAt) row.won++;
  }
  return sortBy([...rows.values()], { by: (r) => r.created, desc: true }, (r) => r.name);
}

export interface FunnelStep {
  stageId: ID;
  name: string;
  type: 'open' | 'won';
  /** Leads of the period that got at least this far. */
  reached: number;
  /** Share of the stage before that went on to this one. */
  ofPrevious: number | null;
}

/**
 * The funnel through the workspace's own stages, for the leads created in the period.
 * A lead counts at every stage it has been in or passed: a won lead passed them all, a
 * lost one stops at the last stage it reached.
 */
export function stageFunnel(v: View, leads: Lead[], range: DateRange): FunnelStep[] {
  const live = v.leadStages.filter((s) => !s.archivedAt);
  const order = [...live.filter((s) => s.type === 'open'), ...live.filter((s) => s.type === 'won').slice(0, 1)];
  if (!order.length) return [];
  const index = new Map(order.map((s, i) => [s.id, i]));
  const visited = new Map<ID, number>();
  const see = (leadId: ID, stageId: ID | undefined) => {
    const i = stageId ? index.get(stageId) : undefined;
    if (i != null && i > (visited.get(leadId) ?? -1)) visited.set(leadId, i);
  };
  for (const e of v.leadEvents) {
    see(e.leadId, e.fromStageId);
    see(e.leadId, e.toStageId);
  }
  const counts = new Array<number>(order.length).fill(0);
  const wonIndex = order[order.length - 1].type === 'won' ? order.length - 1 : -1;
  const lastOpen = wonIndex >= 0 ? wonIndex - 1 : order.length - 1;
  for (const l of leads) {
    if (!inDates(dateOfTs(l.createdAt, v.tz), range)) continue;
    see(l.id, l.stageId);
    // A lead that is not won now stops at the furthest open stage it reached, even if it was won once and reopened.
    const reached = l.wonAt && wonIndex >= 0 ? wonIndex : Math.min(visited.get(l.id) ?? 0, lastOpen);
    for (let i = 0; i <= reached; i++) counts[i]++;
  }
  return order.map((s, i) => ({ stageId: s.id, name: s.name, type: s.type === 'won' ? 'won' : 'open', reached: counts[i], ofPrevious: i === 0 ? null : counts[i - 1] > 0 ? counts[i] / counts[i - 1] : null }));
}

export interface ReasonRow {
  id: ID | null;
  name: string;
  count: number;
}

/** Leads lost in the period, by the reason given. */
export function lostReasonsIn(v: View, leads: Lead[], range: DateRange): ReasonRow[] {
  const rows = new Map<string, ReasonRow>();
  for (const l of leads) {
    if (!l.lostAt || !inDates(dateOfTs(l.lostAt, v.tz), range)) continue;
    const key = l.lostReasonId ?? '';
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { id: l.lostReasonId, name: v.lostReasons.find((r) => r.id === l.lostReasonId)?.name ?? 'No reason given', count: 0 }));
    row.count++;
  }
  return sortBy([...rows.values()], { by: (r) => r.count, desc: true }, (r) => r.name);
}

export interface ReplyBreach {
  lead: Lead;
  minutes: number;
  /** Still unanswered. */
  waiting: boolean;
}

export interface ReplyStats {
  limitMin: number;
  created: number;
  answered: number;
  withinLimit: number;
  medianMin: number | null;
  /** Answered after the limit, or still unanswered past it. Longest wait first. */
  breached: ReplyBreach[];
  byOwner: Array<{ ownerId: ID | null; count: number }>;
}

/** First answers on the leads created in the period, against the workspace's limit. */
export function replyStats(v: View, leads: Lead[], range: DateRange, now: TS): ReplyStats {
  const limitMin = v.tenant.settings.newLeadSlaMin;
  const follow = groupBy(v.followUps, (f) => f.leadId);
  const s: ReplyStats = { limitMin, created: 0, answered: 0, withinLimit: 0, medianMin: null, breached: [], byOwner: [] };
  const minutes: number[] = [];
  for (const l of leads) {
    if (!inDates(dateOfTs(l.createdAt, v.tz), range)) continue;
    s.created++;
    const r = firstReplyMin(l);
    if (r != null) {
      s.answered++;
      minutes.push(r);
      if (r <= limitMin) s.withinLimit++;
      else s.breached.push({ lead: l, minutes: r, waiting: false });
      continue;
    }
    const w = leadInfo(v, l, now, follow).waiting;
    if (w?.breached) s.breached.push({ lead: l, minutes: w.minutes, waiting: true });
  }
  s.medianMin = median(minutes);
  s.breached = sortBy(s.breached, { by: (b) => b.minutes, desc: true });
  s.byOwner = sortBy(
    [...groupBy(s.breached, (b) => b.lead.ownerId ?? '')].map(([ownerId, list]) => ({ ownerId: ownerId || null, count: list.length })),
    { by: (r) => r.count, desc: true },
  );
  return s;
}

export interface FollowRow {
  ownerId: ID | null;
  overdue: number;
  today: number;
  /** Tomorrow and the rest of the week. */
  week: number;
}

/** Open follow-ups per owner, on leads that are not archived: overdue, due today, and still to come this week. */
export function followUpsByOwner(v: View, onlyOwner?: ID): FollowRow[] {
  const rows = new Map<string, FollowRow>();
  const live = new Set(liveLeads(v).map((l) => l.id));
  for (const f of v.followUps) {
    if (f.doneAt || !live.has(f.leadId) || (onlyOwner != null && f.ownerId !== onlyOwner)) continue;
    const key = f.ownerId ?? '';
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { ownerId: f.ownerId, overdue: 0, today: 0, week: 0 }));
    const b = followBucket(f.dueAt, v.today, v.tz);
    if (b === 'overdue') row.overdue++;
    else if (b === 'today') row.today++;
    else if (b === 'tomorrow' || b === 'week') row.week++;
  }
  return sortBy(
    [...rows.values()].filter((r) => r.overdue + r.today + r.week > 0),
    { by: (r) => r.overdue, desc: true },
    { by: (r) => r.today, desc: true },
    (r) => v.name(r.ownerId),
  );
}

export interface PersonSales {
  ownerId: ID | null;
  flow: PipelineFlow;
  overdueFollowUps: number;
  breaches: number;
}

/** The period per salesperson. A person with their own leads only gets one row: theirs. */
export function salesByPerson(v: View, leads: Lead[], range: DateRange, now: TS): PersonSales[] {
  const compare = comparePeriod(range, v.today);
  const base = baseValue(v);
  const follow = new Map(followUpsByOwner(v).map((r) => [r.ownerId ?? '', r.overdue]));
  const breaches = new Map(replyStats(v, leads, compare.current, now).byOwner.map((r) => [r.ownerId ?? '', r.count]));
  const rows: PersonSales[] = [];
  for (const [owner, list] of groupBy(leads, (l) => l.ownerId ?? '')) {
    const flow = pipelineFlow(list, compare.current.from, compare.current.to, v.today, v.tz, base);
    if (flow.created + flow.won + flow.lost + flow.openAtEnd === 0) continue;
    rows.push({ ownerId: owner || null, flow, overdueFollowUps: follow.get(owner) ?? 0, breaches: breaches.get(owner) ?? 0 });
  }
  return sortBy(rows, { by: (r) => r.flow.won, desc: true }, { by: (r) => r.flow.created, desc: true }, (r) => v.name(r.ownerId));
}

export interface QuoteStats {
  /** Sent in the period. */
  sent: number;
  /** Accepted in the period, whenever they were sent. */
  accepted: number;
  rejected: number;
  /** Sent in the period and still without an answer. */
  waiting: number;
  sentValue: MoneyByCurrency[];
  acceptedValue: MoneyByCurrency[];
  /** accepted ÷ (accepted + rejected) for the period. */
  acceptRate: number | null;
}

export function quoteStats(v: View, range: DateRange): QuoteStats {
  const s: QuoteStats = { sent: 0, accepted: 0, rejected: 0, waiting: 0, sentValue: [], acceptedValue: [], acceptRate: null };
  const sent: Array<{ amount: number; currency: Currency }> = [];
  const accepted: Array<{ amount: number; currency: Currency }> = [];
  for (const q of v.quotations) {
    const total = docTotals(q).total;
    if (q.sentAt && inDates(dateOfTs(q.sentAt, v.tz), range)) {
      s.sent++;
      sent.push({ amount: total, currency: q.currency });
      if (q.status === 'sent') s.waiting++;
    }
    if (q.decidedAt && inDates(dateOfTs(q.decidedAt, v.tz), range)) {
      if (q.status === 'accepted') {
        s.accepted++;
        accepted.push({ amount: total, currency: q.currency });
      } else if (q.status === 'rejected') s.rejected++;
    }
  }
  s.sentValue = byCurrency(sent);
  s.acceptedValue = byCurrency(accepted);
  s.acceptRate = s.accepted + s.rejected > 0 ? s.accepted / (s.accepted + s.rejected) : null;
  return s;
}

// ---------------------------------------------------------------- delivery

/*
 * How a client's month adds up is the same number whoever is looking. `clientMonth` and
 * `agencyMonth` count from `v.ledger`: every task of the clients this person can see, the
 * ones they may not open cut down to bare counting rows. So everything below that is a
 * count by client, board, plan line, month, stage or date reads those rows, and anything
 * that names a task or a person reads `v.tasks`, the tasks this person may open.
 */

const rowsCache = new WeakMap<View, Task[]>();
const seenCache = new WeakMap<View, Set<ID>>();

/** The ids of the tasks this person may open. */
function seenIds(v: View): Set<ID> {
  let s = seenCache.get(v);
  if (!s) seenCache.set(v, (s = new Set(v.tasks.map((t) => t.id))));
  return s;
}

/**
 * The rows to count with: every task of the clients this person can see, and any other
 * task they may open (internal work has no client, so the ledger does not hold it).
 * For counting only: a row this person may not open has no title, people or money.
 */
export function countRows(v: View): Task[] {
  let rows = rowsCache.get(v);
  if (!rows) {
    const inLedger = new Set(v.ledger.map((t) => t.id));
    rows = [...v.ledger, ...v.tasks.filter((t) => !inLedger.has(t.id))];
    rowsCache.set(v, rows);
  }
  return rows;
}

const onBoard = (boardId: ID | undefined) => (t: Task) => !boardId || t.boardId === boardId;
const noCarry = (): CarrySummary => ({ total: 0, cleared: 0, dropped: 0, stillOpen: 0 });
const addCarry = (a: CarrySummary, b: CarrySummary): CarrySummary => ({ total: a.total + b.total, cleared: a.cleared + b.cleared, dropped: a.dropped + b.dropped, stillOpen: a.stillOpen + b.stillOpen });

function totalsOf(v: View, month: MonthKey, clients: ClientMonth[]): AgencyMonth {
  const book = clients.reduce((b, m) => addBooks(b, m.book), emptyBook());
  return {
    month,
    clients,
    book,
    pace: paceOf(book, month, v.today),
    extrasBook: clients.reduce((b, m) => addBooks(b, m.extrasBook), emptyBook()),
    carriedIn: clients.flatMap((m) => m.carriedIn),
    carry: clients.reduce((s, m) => addCarry(s, m.carry), noCarry()),
  };
}

/** A plan task whose line is no longer in the client's plan for the month. */
const isOrphan = (cm: ClientMonth) => {
  const known = new Set(cm.version?.lines.map((l) => l.key) ?? []);
  return (t: Task) => !(t.planLineKey && known.has(t.planLineKey));
};

/**
 * A month narrowed to one board: the plan lines that belong to it, and the extras and
 * carried-in work that sit on it. Counted from the ledger like the month itself, so the
 * boards' numbers add up to the month's for everyone.
 */
export function monthForBoard(v: View, am: AgencyMonth, boardId: ID): AgencyMonth {
  const ledger = groupBy(v.ledger.filter((t) => t.boardId === boardId), (t) => t.clientId ?? '');
  const clients: ClientMonth[] = [];
  for (const cm of am.clients) {
    const all = ledger.get(cm.client.id) ?? [];
    const own = all.filter((t) => t.workMonth === am.month);
    const orphan = isOrphan(cm);
    const lines: LineMonth[] = [];
    for (const line of cm.lines) {
      if (line.line) {
        if (line.line.boardId === boardId) lines.push(line);
        continue;
      }
      // Work no longer in the plan has no line to say which board it is on: its tasks do.
      const counted = own.filter((t) => t.origin === 'plan' && orphan(t));
      const tasks = line.tasks.filter((t) => t.boardId === boardId);
      if (counted.length) lines.push({ ...line, planned: counted.length, tasks, book: bookOf(counted, v.kindOf, v.tz), hidden: counted.length - tasks.length });
    }
    const book = lines.reduce((b, l) => addBooks(b, l.book), emptyBook());
    const extrasBook = bookOf(own.filter((t) => t.origin !== 'plan'), v.kindOf, v.tz);
    const carriedAll = carriedInto(all, am.month, v.tz, v.today);
    if (book.planned === 0 && extrasBook.planned === 0 && carriedAll.length === 0) continue;
    const tasks = cm.tasks.filter((t) => t.boardId === boardId);
    const carriedIn = cm.carriedIn.filter((c) => c.task.boardId === boardId);
    clients.push({
      ...cm,
      lines,
      book,
      pace: paceOf(book, am.month, v.today),
      extras: cm.extras.filter((t) => t.boardId === boardId),
      extrasBook,
      carriedIn,
      carry: summarizeCarry(carriedAll),
      tasks,
      hidden: own.length - tasks.length + (carriedAll.length - carriedIn.length),
    });
  }
  return totalsOf(v, am.month, clients);
}

/**
 * The month's own promise as counting rows: every plan task behind the lines of `am`.
 * Pass the board when `am` was narrowed to one, so work no longer in the plan is taken
 * from that board only. For counting only; never listed.
 */
export function planRows(v: View, am: AgencyMonth, boardId?: ID): Task[] {
  const byClient = groupBy(v.ledger.filter((t) => t.workMonth === am.month && t.origin === 'plan'), (t) => t.clientId ?? '');
  const out: Task[] = [];
  for (const cm of am.clients) {
    const kept = new Set(cm.lines.flatMap((l) => (l.line ? [l.line.key] : [])));
    const loose = cm.lines.some((l) => !l.line);
    const orphan = isOrphan(cm);
    for (const t of byClient.get(cm.client.id) ?? []) {
      if (t.planLineKey && kept.has(t.planLineKey)) out.push(t);
      else if (loose && orphan(t) && onBoard(boardId)(t)) out.push(t);
    }
  }
  return out;
}

/** The month's own client work as counting rows: plan, extras and one-offs of the clients in `am`. */
export function ownRows(v: View, am: AgencyMonth, boardId?: ID): Task[] {
  const clients = new Set(am.clients.map((c) => c.client.id));
  return v.ledger.filter((t) => t.workMonth === am.month && t.clientId != null && clients.has(t.clientId) && onBoard(boardId)(t));
}

export interface CarryFrom {
  fromMonth: MonthKey;
  total: number;
  cleared: number;
  dropped: number;
  stillOpen: number;
}

export interface CarriedIn {
  summary: CarrySummary;
  /** By the month the work was promised for, oldest first. */
  byMonth: CarryFrom[];
  /** Counted in `summary`, on boards this person is not on: the task list will not show them. */
  hidden: number;
}

/**
 * Everything carried into a month, and what became of it: the work of every client this
 * person can see, and the internal work they may open (which a client's month does not
 * hold). On one board, if one is chosen. For someone who sees every task this is exactly
 * what the task list shows under "Carried in".
 */
export function carriedIn(v: View, month: MonthKey, boardId?: ID): CarriedIn {
  const list = carriedInto(countRows(v).filter(onBoard(boardId)), month, v.tz, v.today);
  const seen = seenIds(v);
  const byMonth = [...groupBy(list, (c) => c.fromMonth)].map(([fromMonth, rows]) => ({ fromMonth, ...summarizeCarry(rows) }));
  return { summary: summarizeCarry(list), byMonth: sortBy(byMonth, (r) => r.fromMonth), hidden: list.filter((c) => !seen.has(c.task.id)).length };
}

export interface BoardMonth {
  board: Board;
  book: MonthBook;
  pace: Pace;
  /** Open and past its due date, as of today. */
  late: number;
}

/** The month per board. The boards' books add up to the month's. */
export function boardsMonth(v: View, am: AgencyMonth, boardId?: ID): BoardMonth[] {
  const books = new Map<ID, MonthBook>();
  const late = new Map<ID, number>();
  const add = (id: ID, book: MonthBook) => books.set(id, addBooks(books.get(id) ?? emptyBook(), book));
  const rowsOf = groupBy(planRows(v, am, boardId), (t) => t.clientId ?? '');
  for (const cm of am.clients) {
    const home = new Map<ID, ID>();
    for (const line of cm.lines) {
      if (!line.line) continue;
      add(line.line.boardId, line.book);
      home.set(line.line.key, line.line.boardId);
    }
    const loose: Task[] = [];
    for (const t of rowsOf.get(cm.client.id) ?? []) {
      const lineBoard = t.planLineKey ? home.get(t.planLineKey) : undefined;
      if (!lineBoard) loose.push(t);
      if (taskInfo(v, t).late) late.set(lineBoard ?? t.boardId, (late.get(lineBoard ?? t.boardId) ?? 0) + 1);
    }
    for (const [id, tasks] of groupBy(loose, (t) => t.boardId)) add(id, bookOf(tasks, v.kindOf, v.tz));
  }
  const rows: BoardMonth[] = [];
  for (const [id, book] of books) {
    const board = v.board(id);
    if (board && book.planned > 0) rows.push({ board, book, pace: paceOf(book, am.month, v.today), late: late.get(id) ?? 0 });
  }
  return sortBy(rows, (r) => r.board.position);
}

export interface Curve {
  /** Delivered inside the month, running total by day. Stops at today; empty for a month to come. */
  done: number[];
  /** An even pace to the plan, one point per day. */
  even: number[];
  planned: number;
  /** Today's place on the axis (0-based), for a month still running. */
  todayIndex: number | null;
}

export function deliveryCurve(v: View, am: AgencyMonth, boardId?: ID): Curve {
  const phase = monthPhase(am.month, v.today);
  return {
    done: completionSeries(planRows(v, am, boardId), am.month, v.tz, v.today),
    even: evenSeries(am.pace.planned, am.month),
    planned: am.pace.planned,
    todayIndex: phase === 'current' ? parts(v.today).d - 1 : null,
  };
}

export interface ClientRow {
  cm: ClientMonth;
  /** Plan tasks of the month that are open and past due today. */
  late: number;
  /** From earlier months, still open. */
  carriedOpen: number;
  /** Open tasks with the client, of this month or carried into it, and the longest any has waited. */
  waiting: number;
  longestWait: number;
}

const PACE_RANK: Record<Pace['status'], number> = { behind: 0, short: 1, on_pace: 2, upcoming: 3, ahead: 4, complete: 5, none: 6 };

/** The month per client, worst first: behind, then short, then by how far the pace trails. */
export function clientRows(v: View, am: AgencyMonth, boardId?: ID): ClientRow[] {
  const lateOf = new Map<ID, number>();
  for (const t of planRows(v, am, boardId)) if (t.clientId && taskInfo(v, t).late) lateOf.set(t.clientId, (lateOf.get(t.clientId) ?? 0) + 1);
  // Open work of an earlier month was carried into this one, so "this month or before" is the month's and what it inherited.
  const upTo = groupBy(v.ledger.filter((t) => t.workMonth <= am.month && onBoard(boardId)(t)), (t) => t.clientId ?? '');
  const rows = am.clients.map((cm): ClientRow => {
    const waits = (upTo.get(cm.client.id) ?? []).map((t) => waitingDays(t, v.kindOf(t.stageId), v.today, v.tz)).filter((d): d is number => d != null);
    return { cm, late: lateOf.get(cm.client.id) ?? 0, carriedOpen: cm.carry.stillOpen, waiting: waits.length, longestWait: waits.length ? Math.max(...waits) : 0 };
  });
  return sortBy(
    rows,
    (r) => PACE_RANK[r.cm.pace.status],
    (r) => r.cm.pace.ratio - r.cm.pace.elapsed,
    { by: (r) => r.carriedOpen, desc: true },
    (r) => r.cm.client.name,
  );
}

export interface WaitingRow {
  task: Task;
  days: number;
}

/** Open work that is with a client and that this person may open, longest wait first. A list, so it reads `v.tasks`. */
export function waitingOnClients(v: View, tasks: Task[] = v.tasks): WaitingRow[] {
  const rows: WaitingRow[] = [];
  for (const t of tasks) {
    const days = waitingDays(t, v.kindOf(t.stageId), v.today, v.tz);
    if (days != null) rows.push({ task: t, days });
  }
  return sortBy(rows, { by: (r) => r.days, desc: true }, (r) => r.task.dueOn);
}

export interface WaitingNow {
  count: number;
  /** Days the longest has waited. */
  longest: number;
  /** Counted, on boards this person is not on. */
  hidden: number;
}

/** How much open work is with clients right now, counted for every client this person can see. */
export function waitingNow(v: View, boardId?: ID): WaitingNow {
  const seen = seenIds(v);
  const w: WaitingNow = { count: 0, longest: 0, hidden: 0 };
  for (const t of countRows(v)) {
    if (!onBoard(boardId)(t)) continue;
    const days = waitingDays(t, v.kindOf(t.stageId), v.today, v.tz);
    if (days == null) continue;
    w.count++;
    w.longest = Math.max(w.longest, days);
    if (!seen.has(t.id)) w.hidden++;
  }
  return w;
}

/** Everything open and past its due date that this person may open, as the task lists show it. */
export function lateTasks(v: View, tasks: Task[] = v.tasks): TaskInfo[] {
  return tasks.map((t) => taskInfo(v, t)).filter((i) => i.late);
}

export interface LateGroup<K> {
  key: K;
  count: number;
  /** Days late of the oldest. */
  oldest: number;
}

function lateGroups<T, K extends string>(v: View, list: T[], task: (x: T) => Task, key: (x: T) => K): Array<LateGroup<K>> {
  const rows = [...groupBy(list, key)].map(([k, items]) => ({ key: k, count: items.length, oldest: Math.max(...items.map((x) => diffDays(v.today, task(x).dueOn))) }));
  return sortBy(rows, { by: (r) => r.count, desc: true }, { by: (r) => r.oldest, desc: true });
}

export interface LateNow {
  count: number;
  /** Counted, on boards this person is not on. */
  hidden: number;
  byBoard: Array<LateGroup<ID>>;
}

/** What is open and past its due date right now, in all and per board, counted for every client this person can see. */
export function lateNow(v: View, boardId?: ID): LateNow {
  const seen = seenIds(v);
  const late = countRows(v).filter((t) => onBoard(boardId)(t) && taskInfo(v, t).late);
  return { count: late.length, hidden: late.filter((t) => !seen.has(t.id)).length, byBoard: lateGroups(v, late, (t) => t, (t) => t.boardId) };
}

/** Late work by whose turn it is. '' is nobody's. People are only on the tasks this person may open, so pass those. */
export function lateByPerson(v: View, late: TaskInfo[]): Array<LateGroup<ID>> {
  return lateGroups(v, late, (i) => i.task, (i) => i.responsible?.id ?? '');
}

export const KIND_LABEL: Record<Exclude<StageKind, 'done'>, string> = {
  todo: 'Not started',
  active: 'Being made',
  review: 'In review',
  client: 'With the client',
  scheduled: 'Scheduled',
};

export interface SitRow {
  kind: Exclude<StageKind, 'done'>;
  label: string;
  count: number;
}

/** Where the open work of a set of tasks is sitting, by kind of stage. */
export function sittingByKind(v: View, tasks: Task[]): SitRow[] {
  const counts = new Map<StageKind, number>();
  for (const t of tasks) {
    if (!isOpen(t)) continue;
    const kind = v.kindOf(t.stageId) ?? 'todo';
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return (['todo', 'active', 'review', 'client', 'scheduled'] as const).map((kind) => ({ kind, label: KIND_LABEL[kind], count: counts.get(kind) ?? 0 }));
}

export interface MonthRate {
  month: MonthKey;
  /** What was owed: planned less dropped. */
  owed: number;
  /** Delivered inside the month. */
  done: number;
  doneLate: number;
  rate: number | null;
}

/**
 * On-time delivery for the last `n` finished months, ending with `month` if it is over.
 * A month in which no task was ever made has no record to rate (the workspace was not
 * tracking its work here yet), so it is left out instead of being shown as 0%.
 */
export function onTimeHistory(v: View, month: MonthKey, n = 3): MonthRate[] {
  const last = monthPhase(month, v.today) === 'past' ? month : addMonths(v.month, -1);
  const out: MonthRate[] = [];
  for (const m of eachMonth(addMonths(last, -(n - 1)), last)) {
    const am = agencyMonth(v, m);
    if (am.book.planned - am.book.notCreated === 0) continue;
    out.push({ month: m, owed: am.pace.planned, done: am.book.done, doneLate: am.book.doneLate, rate: am.pace.planned > 0 ? am.book.done / am.pace.planned : null });
  }
  return out;
}

export interface MonthEnd {
  book: MonthBook;
  pace: Pace;
  /** Finished after the month ended, by the month it was finished in. */
  finishedLater: Array<{ month: MonthKey; count: number }>;
  /** Still open today. */
  stillOpen: number;
  dropped: number;
  /** Promised by the plan and never made into tasks. */
  neverCreated: number;
}

/** How a finished month ended, and where the work it did not deliver went. */
export function monthEndResult(v: View, am: AgencyMonth, boardId?: ID): MonthEnd {
  const later = new Map<MonthKey, number>();
  let stillOpen = 0;
  for (const t of planRows(v, am, boardId)) {
    const o = outcomeOf(t, v.kindOf, v.tz);
    if (o === 'done_late' && t.completedAt) later.set(monthOfTs(t.completedAt, v.tz), (later.get(monthOfTs(t.completedAt, v.tz)) ?? 0) + 1);
    else if (o === 'in_progress' || o === 'not_started') stillOpen++;
  }
  return {
    book: am.book,
    pace: am.pace,
    finishedLater: sortBy([...later].map(([month, count]) => ({ month, count })), (r) => r.month),
    stillOpen,
    dropped: am.book.dropped,
    neverCreated: am.book.notCreated,
  };
}

export interface WorkNow {
  dueToday: number;
  late: number;
  waiting: number;
  longestWait: number;
  /** Someone's turn and nobody to do it. About people, so only among the tasks this person may open. */
  unassigned: number;
  /** Of the late and the waiting, how many are on boards this person is not on. */
  hidden: { late: number; waiting: number };
}

/** The live counts: what is due today, late and with clients, and what is nobody's. */
export function workNow(v: View): WorkNow {
  const late = lateNow(v);
  const waiting = waitingNow(v);
  return {
    dueToday: countRows(v).filter((t) => isOpen(t) && t.dueOn === v.today).length,
    late: late.count,
    waiting: waiting.count,
    longestWait: waiting.longest,
    unassigned: unassignedTasks(v).length,
    hidden: { late: late.hidden, waiting: waiting.hidden },
  };
}

// ---------------------------------------------------------------- team

/** The people whose load this person may see, and who do board work. */
export function teamMembers(v: View): Member[] {
  const onWork = new Set<ID>();
  for (const t of v.tasks) if (isOpen(t)) for (const s of t.steps) if (s.userId) onWork.add(s.userId);
  return sortBy(
    v.activeMembers.filter((m) => canSeeWorkload(v.access, m) && (m.boardIds.length > 0 || onWork.has(m.userId))),
    (m) => v.name(m.userId),
  );
}

export interface DayCell {
  date: ISODate;
  /** Everything on the day: done and still to do. */
  load: number;
  capacity: number;
  reason: CapReason;
  tone: LoadTone;
}

export interface PersonWeek {
  member: Member;
  days: DayCell[];
  load: number;
  capacity: number;
  tone: LoadTone;
}

/** Each person's week: load against capacity, day by day and in total. Fullest first. */
export function weekLoad(v: View, members: Member[], weekStart: ISODate): PersonWeek[] {
  const weekEnd = addDays(weekStart, 6);
  const rows = members.map((member): PersonWeek => {
    const load = loadMap(v, member.userId, weekStart, weekEnd);
    const days = eachDay(weekStart, weekEnd).map((date): DayCell => {
      const cap = capacityFor(v, member, date);
      const minutes = load.get(date)?.minutes ?? 0;
      return { date, load: minutes, capacity: cap.minutes, reason: cap.reason, tone: loadTone(minutes, cap.minutes) };
    });
    const total = days.reduce((n, d) => n + d.load, 0);
    const capacity = days.reduce((n, d) => n + d.capacity, 0);
    return { member, days, load: total, capacity, tone: loadTone(total, capacity) };
  });
  const rank: Record<LoadTone, number> = { over: 0, tight: 1, fine: 2, free: 3 };
  return sortBy(rows, (r) => rank[r.tone], { by: (r) => (r.capacity > 0 ? r.load / r.capacity : r.load > 0 ? 99 : 0), desc: true }, (r) => v.name(r.member.userId));
}

/** Who has more on a day than they have hours for. */
export function overOn(week: PersonWeek[], date: ISODate): Array<{ row: PersonWeek; cell: DayCell }> {
  const out: Array<{ row: PersonWeek; cell: DayCell }> = [];
  for (const row of week) {
    const cell = row.days.find((d) => d.date === date);
    if (cell && cell.tone === 'over') out.push({ row, cell });
  }
  return sortBy(out, { by: (o) => o.cell.load - o.cell.capacity, desc: true });
}

/** Who made a deliverable: the owner of its main work stage, else of its first owned step. */
export function makerOf(v: View, t: Task): ID | null {
  return t.steps.find((s) => s.userId && v.stage(s.stageId)?.main)?.userId ?? t.steps.find((s) => s.userId)?.userId ?? null;
}

/**
 * What a month finished: its own deliverables that are done (in the month or after it),
 * and work carried into it that was cleared during it. These are the rows the task list
 * shows for the month under "Done".
 */
export function finishedIn(v: View, month: MonthKey): Task[] {
  const own = v.tasks.filter((t) => t.workMonth === month && t.completedAt != null && !t.cancelledAt);
  const cleared = carriedInto(v.tasks, month, v.tz, v.today).filter((c) => c.fate === 'cleared').map((c) => c.task);
  return [...own, ...cleared];
}

export interface OutputRow {
  userId: ID;
  done: number;
  /** Finished on or before the due date. */
  onTime: number;
  share: number | null;
}

/** What the month finished, per maker, and how much of it by its due date. */
export function outputByPerson(v: View, month: MonthKey, userIds: ReadonlySet<ID>): OutputRow[] {
  const rows = new Map<ID, OutputRow>();
  for (const t of finishedIn(v, month)) {
    const maker = makerOf(v, t);
    if (!maker || !userIds.has(maker) || !t.completedAt) continue;
    let row = rows.get(maker);
    if (!row) rows.set(maker, (row = { userId: maker, done: 0, onTime: 0, share: null }));
    row.done++;
    if (dateOfTs(t.completedAt, v.tz) <= t.dueOn) row.onTime++;
  }
  for (const r of rows.values()) r.share = r.done > 0 ? r.onTime / r.done : null;
  return sortBy([...rows.values()], { by: (r) => r.done, desc: true }, (r) => v.name(r.userId));
}

export interface HoursRow {
  userId: ID;
  estimateMin: number;
  loggedMin: number;
}

/** On the month's work: each person's logged time against the estimates of the steps they own. */
export function hoursAgainstEstimates(v: View, month: MonthKey, userIds: ReadonlySet<ID>): HoursRow[] {
  const rows = new Map<ID, HoursRow>();
  const row = (userId: ID) => {
    let r = rows.get(userId);
    if (!r) rows.set(userId, (r = { userId, estimateMin: 0, loggedMin: 0 }));
    return r;
  };
  const inMonth = new Set<ID>();
  for (const t of v.tasks) {
    if (t.workMonth !== month || t.cancelledAt) continue;
    inMonth.add(t.id);
    for (const s of t.steps) if (s.userId && userIds.has(s.userId)) row(s.userId).estimateMin += s.estimateMin;
  }
  for (const l of v.timeLogs) if (inMonth.has(l.taskId) && userIds.has(l.userId)) row(l.userId).loggedMin += l.minutes;
  return sortBy(
    [...rows.values()].filter((r) => r.estimateMin + r.loggedMin > 0),
    { by: (r) => r.loggedMin, desc: true },
    (r) => v.name(r.userId),
  );
}

/** Open work that is someone's turn and has nobody to do it. */
export function unassignedTasks(v: View): TaskInfo[] {
  return v.tasks.map((t) => taskInfo(v, t)).filter((i) => i.unassigned);
}

export interface ReviewStats {
  /** Reviews finished in the month. */
  reviews: number;
  medianHours: number | null;
  byReviewer: Array<{ userId: ID; reviews: number; medianHours: number | null }>;
  /** In review right now, longest first. */
  waiting: Array<{ task: Task; days: number; reviewerId: ID | null }>;
}

/** How long work sat in review: from the step before it finishing to the review being done. */
export function reviewTurnaround(v: View, month: MonthKey): ReviewStats {
  const hours: number[] = [];
  const mine = new Map<ID, number[]>();
  const waiting: ReviewStats['waiting'] = [];
  for (const t of v.tasks) {
    if (t.cancelledAt) continue;
    t.steps.forEach((s, i) => {
      if (i === 0 || !s.doneAt || v.kindOf(s.stageId) !== 'review' || monthOfTs(s.doneAt, v.tz) !== month) return;
      const before = t.steps[i - 1].doneAt;
      if (!before) return;
      const h = Math.max(0, (Date.parse(s.doneAt) - Date.parse(before)) / 3_600_000);
      hours.push(h);
      if (s.userId) mine.set(s.userId, [...(mine.get(s.userId) ?? []), h]);
    });
    const kind = v.kindOf(t.stageId);
    if (isOpen(t) && kind === 'review') waiting.push({ task: t, days: Math.max(0, diffDays(v.today, dateOfTs(t.stageSince, v.tz))), reviewerId: responsibleId(t, kind) });
  }
  return {
    reviews: hours.length,
    medianHours: median(hours),
    byReviewer: sortBy([...mine].map(([userId, list]) => ({ userId, reviews: list.length, medianHours: median(list) })), { by: (r) => r.medianHours ?? 0, desc: true }),
    waiting: sortBy(waiting, { by: (w) => w.days, desc: true }),
  };
}

export interface AwayRow {
  userId: ID;
  days: Array<{ date: ISODate; share: number }>;
}

/** Who is on approved leave between two dates. */
export function awayBetween(v: View, members: Member[], from: ISODate, to: ISODate): AwayRow[] {
  const rows: AwayRow[] = [];
  for (const m of members) {
    const days = [...(v.away.get(m.userId) ?? [])].filter(([d]) => d >= from && d <= to).map(([date, share]) => ({ date, share }));
    if (days.length) rows.push({ userId: m.userId, days: sortBy(days, (d) => d.date) });
  }
  return sortBy(rows, (r) => r.days[0].date, (r) => v.name(r.userId));
}

// ---------------------------------------------------------------- attendance

/**
 * The people whose attendance this person may see: everyone with a seat, as the HR pages
 * list them. Someone who has left is still here, because the months they worked are theirs;
 * a month they were not employed in at all leaves them out (see `attendanceGrid`).
 */
export function attendancePeople(v: View): Member[] {
  return sortBy(
    v.members.filter((m) => m.status !== 'invited' && canSeeAttendance(v.access, m.userId)),
    (m) => v.name(m.userId),
  );
}

export type DayMark = 'present' | 'late' | 'leave' | 'absent' | 'off' | 'holiday' | 'pending' | 'none';

/** One word for a person's day on a grid. A late arrival is still present; it is shown as late. */
export function markOf(r: DayRecord): DayMark {
  if (r.status === 'na' || r.status === 'upcoming') return 'none';
  if (r.inAt) return r.late ? 'late' : 'present';
  if (r.status === 'leave' || r.status === 'half_leave') return 'leave';
  if (r.status === 'absent') return 'absent';
  if (r.status === 'pending') return r.leave ? 'leave' : 'pending';
  return r.status === 'holiday' ? 'holiday' : 'off';
}

export const MARK_LABEL: Record<DayMark, string> = { present: 'Present', late: 'Late', leave: 'On leave', absent: 'Absent', off: 'Weekly off', holiday: 'Holiday', pending: 'Not in yet', none: '' };

export interface TodayRow {
  userId: ID;
  rec: DayRecord;
}

export interface TodayBoard {
  /** Checked in today. */
  in: TodayRow[];
  /** Of those, after their shift's grace. */
  late: TodayRow[];
  /** Of those, working from home. */
  home: TodayRow[];
  leave: TodayRow[];
  /** Expected today and not checked in yet. */
  notIn: TodayRow[];
  /** Not a working day for them. */
  off: TodayRow[];
}

export function attendanceToday(v: View, members: Member[], now: TS): TodayBoard {
  const b: TodayBoard = { in: [], late: [], home: [], leave: [], notIn: [], off: [] };
  for (const m of members) {
    const rec = attendanceDays(v, m.userId, v.today, v.today, now)[0];
    if (!rec) continue;
    const row = { userId: m.userId, rec };
    const mark = markOf(rec);
    if (rec.inAt) {
      b.in.push(row);
      if (rec.late) b.late.push(row);
      if (rec.mode === 'home') b.home.push(row);
    } else if (mark === 'leave') b.leave.push(row);
    else if (mark === 'pending') b.notIn.push(row);
    else if (mark === 'off' || mark === 'holiday') b.off.push(row);
  }
  return b;
}

export interface PersonMonth {
  member: Member;
  days: DayRecord[];
  summary: AttendanceSummary;
  /** Mean check-in time over the days they checked in, as minutes after midnight. */
  avgInMin: number | null;
}

/** Each person's month, day by day. Someone who was not employed on any day of it (joined later, left earlier) is left out. */
export function attendanceGrid(v: View, members: Member[], month: MonthKey, now: TS): PersonMonth[] {
  const rows: PersonMonth[] = [];
  for (const member of members) {
    const { days, summary } = attendanceMonth(v, member.userId, month, now);
    if (days.every((d) => d.status === 'na')) continue;
    const ins = days.filter((d) => d.inTime && d.date <= v.today).map((d) => minutesOf(d.inTime!));
    rows.push({ member, days, summary, avgInMin: ins.length ? Math.round(ins.reduce((a, b) => a + b, 0) / ins.length) : null });
  }
  return rows;
}

export interface DayTotals {
  date: ISODate;
  present: number;
  late: number;
  leave: number;
  absent: number;
  /** Nobody was due: a weekly off or a holiday for everyone. */
  closed: boolean;
  future: boolean;
}

/** People per day of the month: in on time, in late, on leave, absent. Each person is in one. */
export function dayTotals(rows: PersonMonth[], month: MonthKey, today: ISODate): DayTotals[] {
  return eachDay(monthStart(month), monthEnd(month)).map((date, i) => {
    const t: DayTotals = { date, present: 0, late: 0, leave: 0, absent: 0, closed: true, future: date > today };
    for (const r of rows) {
      const mark = markOf(r.days[i]);
      if (mark !== 'off' && mark !== 'holiday' && mark !== 'none') t.closed = false;
      if (t.future) continue;
      if (mark === 'present') t.present++;
      else if (mark === 'late') t.late++;
      else if (mark === 'leave') t.leave++;
      else if (mark === 'absent') t.absent++;
    }
    return t;
  });
}

/** The team's mean check-in time over the month so far. */
export function averageCheckIn(rows: PersonMonth[], today: ISODate): number | null {
  const ins = rows.flatMap((r) => r.days.filter((d) => d.inTime && d.date <= today).map((d) => minutesOf(d.inTime!)));
  return ins.length ? Math.round(ins.reduce((a, b) => a + b, 0) / ins.length) : null;
}

export interface LeaveTypeRow {
  typeId: ID;
  name: string;
  days: number;
  people: number;
}

/** Leave taken so far in the month, by type, in days. */
export function leaveTakenByType(rows: PersonMonth[], today: ISODate): LeaveTypeRow[] {
  const out = new Map<ID, { name: string; days: number; people: Set<ID> }>();
  for (const r of rows) {
    for (const d of r.days) {
      if (!d.leave || d.date > today || d.leaveDays <= 0) continue;
      let row = out.get(d.leave.typeId);
      if (!row) out.set(d.leave.typeId, (row = { name: d.leave.name, days: 0, people: new Set() }));
      row.days += d.leaveDays;
      row.people.add(r.member.userId);
    }
  }
  return sortBy([...out].map(([typeId, r]) => ({ typeId, name: r.name, days: r.days, people: r.people.size })), { by: (r) => r.days, desc: true }, (r) => r.name);
}

/** Leave requests still waiting for an answer, oldest first, and how many of them this person decides. */
export function leaveWaiting(v: View): { requests: LeaveRequest[]; mine: LeaveRequest[] } {
  const requests = sortBy(v.leaveRequests.filter((r) => r.status === 'pending'), (r) => r.createdAt);
  return { requests, mine: requests.filter((r) => canDecideLeave(v.access, r.userId)) };
}

// ---------------------------------------------------------------- client health

export type Band = 'call' | 'watch' | 'fine';

export const BAND_LABEL: Record<Band, string> = { call: 'Needs a call', watch: 'Watch', fine: 'Fine' };

/** The numbers the bands turn on. Shown on the page beside the rules. */
export const HEALTH = { waitCall: 5, waitWatch: 3, carriedCall: 5, overdueCallDays: 30 };

export interface HealthRow {
  client: Client;
  cm: ClientMonth | null;
  retainer: RetainerInfo | null;
  /** Open tasks with the client, and the longest wait among them. */
  waitingCount: number;
  waitingDays: number;
  carriedOpen: number;
  openWork: number;
  /** The retainer's amount per cycle. Null without `clients.money`. */
  monthly: { amount: number; currency: Currency } | null;
  /** Overdue invoices. Null when this person cannot see invoices or nothing is overdue. */
  overdue: { amount: number; currency: Currency; count: number; days: number } | null;
  band: Band;
  /** Why it is in its band, most serious first. */
  reasons: string[];
}

export interface HealthOptions {
  /** May see retainer values. */
  money: boolean;
  /** May see invoices. */
  invoices: boolean;
}

/**
 * A scorecard per client for one month, sorted into bands by stated rules. Pace, carried
 * and waiting are counts of the client's month, the same for everyone who can see the
 * client. A rule about money applies only for someone who may see invoices, so a band
 * never gives away an overdue invoice to a person who could not open it.
 */
export function clientHealth(v: View, month: MonthKey, opts: HealthOptions): HealthRow[] {
  const am = agencyMonth(v, month);
  const months = new Map(am.clients.map((c) => [c.client.id, c]));
  // Counts per client, so from the ledger: the same for everyone who can see the client.
  const tasksOf = groupBy(v.ledger.filter(isOpen), (t) => t.clientId ?? '');
  const invoicesOf = groupBy(opts.invoices ? v.invoices : [], (i) => i.clientId);
  const rows: HealthRow[] = [];
  for (const client of v.clients) {
    if (client.archivedAt) continue;
    const open = tasksOf.get(client.id) ?? [];
    const waits = open.map((t) => waitingDays(t, v.kindOf(t.stageId), v.today, v.tz)).filter((d): d is number => d != null);
    const cm = months.get(client.id) ?? null;
    const retainer = currentRetainer(v, client.id);
    const unpaid = (invoicesOf.get(client.id) ?? []).map((inv) => invoiceInfo(v, inv)).filter((i) => i.state === 'overdue');
    // A client is billed in one currency, so its overdue invoices add up as they are.
    const overdue: HealthRow['overdue'] = unpaid.length
      ? { amount: Math.round(unpaid.reduce((n, i) => n + i.due, 0) * 100) / 100, currency: unpaid[0].invoice.currency, count: unpaid.length, days: Math.max(...unpaid.map((i) => i.daysOverdue)) }
      : null;
    if (client.status === 'ended' && open.length === 0 && !overdue) continue;
    const row: HealthRow = {
      client,
      cm,
      retainer,
      waitingCount: waits.length,
      waitingDays: waits.length ? Math.max(...waits) : 0,
      carriedOpen: cm?.carry.stillOpen ?? 0,
      openWork: open.length,
      monthly: opts.money && retainer && retainer.retainer.amount > 0 ? { amount: retainer.retainer.amount, currency: retainer.retainer.currency } : null,
      overdue,
      band: 'fine',
      reasons: [],
    };
    const call: string[] = [];
    const watch: string[] = [];
    if (retainer?.state === 'lapsed') call.push(`Retainer lapsed ${plural(-(retainer.daysLeft ?? 0), 'day')} ago`);
    if (cm?.pace.status === 'behind') call.push(`Behind: ${cm.pace.done} of ${cm.pace.planned} done`);
    if (row.waitingDays >= HEALTH.waitCall) call.push(`Waiting on them ${plural(row.waitingDays, 'day')}`);
    else if (row.waitingDays >= HEALTH.waitWatch) watch.push(`Waiting on them ${plural(row.waitingDays, 'day')}`);
    if (row.carriedOpen >= HEALTH.carriedCall) call.push(`${row.carriedOpen} from earlier months still open`);
    else if (row.carriedOpen > 0) watch.push(`${row.carriedOpen} from earlier months still open`);
    const owes = overdue ? (overdue.count > 1 ? `${plural(overdue.count, 'invoice')} overdue, the oldest by ${plural(overdue.days, 'day')}` : `Invoice ${plural(overdue.days, 'day')} overdue`) : '';
    if (overdue && overdue.days > HEALTH.overdueCallDays) call.push(owes);
    else if (overdue) watch.push(owes);
    if (cm?.pace.status === 'short') watch.push(`${cm.pace.short} short in ${monthName(month)}`);
    if (retainer?.state === 'paused') watch.push('Retainer paused');
    else if (retainer?.state === 'active' && retainer.renewalDue) watch.push(retainer.daysLeft === 0 ? 'Retainer ends today' : `Renews in ${plural(retainer.daysLeft ?? 0, 'day')}`);
    row.band = call.length ? 'call' : watch.length ? 'watch' : 'fine';
    row.reasons = [...call, ...watch];
    rows.push(row);
  }
  const rank: Record<Band, number> = { call: 0, watch: 1, fine: 2 };
  return sortBy(rows, (r) => rank[r.band], { by: (r) => r.reasons.length, desc: true }, (r) => r.client.name);
}

export interface RenewalRow {
  client: Client;
  info: RetainerInfo;
}

/** Monthly retainers that end within `days`, and those already lapsed. Soonest first, lapsed before all. */
export function renewalsWithin(v: View, days: number): RenewalRow[] {
  const rows: RenewalRow[] = [];
  for (const client of v.clients) {
    if (client.archivedAt) continue;
    const info = currentRetainer(v, client.id);
    if (!info || info.retainer.cycle !== 'monthly' || info.daysLeft == null) continue;
    if (info.state === 'lapsed' || ((info.state === 'active' || info.state === 'paused') && info.daysLeft <= days)) rows.push({ client, info });
  }
  return sortBy(rows, (r) => r.info.daysLeft ?? 0, (r) => r.client.name);
}

export interface ManagerRow {
  managerId: ID | null;
  clients: number;
  call: number;
  watch: number;
  fine: number;
  /** This month across their clients. */
  owed: number;
  done: number;
}

export function byManager(v: View, rows: HealthRow[]): ManagerRow[] {
  const out = [...groupBy(rows, (r) => r.client.accountManagerId ?? '')].map(([managerId, list]): ManagerRow => ({
    managerId: managerId || null,
    clients: list.length,
    call: list.filter((r) => r.band === 'call').length,
    watch: list.filter((r) => r.band === 'watch').length,
    fine: list.filter((r) => r.band === 'fine').length,
    owed: list.reduce((n, r) => n + (r.cm?.pace.planned ?? 0), 0),
    done: list.reduce((n, r) => n + (r.cm?.pace.done ?? 0), 0),
  }));
  return sortBy(out, { by: (r) => r.call, desc: true }, { by: (r) => r.clients, desc: true }, (r) => v.name(r.managerId));
}

// ---------------------------------------------------------------- money

export interface MoneyPeriod {
  /** Approved invoices dated in the period, each currency apart. */
  billed: MoneyByCurrency[];
  /** Receipts dated in the period, each currency apart. */
  collected: MoneyByCurrency[];
  /** Both converted to the workspace's currency, each document at its own rate. */
  base: PeriodMoney;
  /** More than one currency is involved, so a single total has to be a converted one. */
  mixed: boolean;
}

export function moneyInPeriod(v: View, range: DateRange): MoneyPeriod {
  const billed = byCurrency(v.invoices.filter((i) => i.status === 'approved' && inDates(i.invoiceDate, range)).map((i) => ({ amount: invoiceInfo(v, i).totals.total, currency: i.currency })));
  const collected = byCurrency(v.receipts.filter((r) => inDates(r.receivedOn, range)));
  const base = periodMoney(v.invoices, v.receipts, range.from, range.to);
  const foreign = (rows: MoneyByCurrency[]) => rows.some((r) => r.currency !== v.tenant.baseCurrency);
  return { billed, collected, base, mixed: foreign(billed) || foreign(collected) };
}

export interface AgeRow {
  key: AgeBucket;
  label: string;
  count: number;
  amounts: MoneyByCurrency[];
  /** Converted to the workspace's currency, each invoice at its own rate. */
  base: number;
}

export interface Owed {
  rows: AgeRow[];
  total: MoneyByCurrency[];
  overdue: MoneyByCurrency[];
  base: { owed: number; overdue: number; count: number; overdueCount: number };
  mixed: boolean;
}

/** What is owed today by how long past its due date, each currency apart. */
export function owedByAge(v: View): Owed {
  const infos = v.invoices.map((i) => invoiceInfo(v, i)).filter((i) => i.due > 0);
  const amount = (list: typeof infos) => byCurrency(list.map((i) => ({ amount: i.due, currency: i.invoice.currency })));
  const rows = AGE_BUCKETS.map(({ key, label }): AgeRow => {
    const list = infos.filter((i) => i.age === key);
    return { key, label, count: list.length, amounts: amount(list), base: Math.round(list.reduce((n, i) => n + i.dueBase, 0) * 100) / 100 };
  });
  const total = amount(infos);
  return { rows, total, overdue: amount(infos.filter((i) => i.age !== 'not_due')), base: outstanding(v.invoices, v.allocations, v.today), mixed: total.some((r) => r.currency !== v.tenant.baseCurrency) };
}

// ---------------------------------------------------------------- needs attention

export interface Attention {
  key: string;
  kind: 'retainer' | 'behind' | 'lead' | 'invoice' | 'leave';
  title: string;
  sub: string;
  to: string;
  action: string;
}

/**
 * What needs someone today, in the order it matters: a lapsed retainer with work still
 * running, a client behind, a lead past the answer limit, an invoice long overdue, leave
 * waiting for a decision. Each appears only for a person who can do something about it.
 */
export function needsAttention(v: View, now: TS): Attention[] {
  const out: Attention[] = [];
  const openOf = groupBy(v.ledger.filter(isOpen), (t) => t.clientId ?? '');

  for (const client of sortBy(v.clients, (c) => c.name)) {
    if (client.archivedAt || !canEditClient(v.access, client)) continue;
    const info = currentRetainer(v, client.id);
    const open = openOf.get(client.id)?.length ?? 0;
    if (info?.state !== 'lapsed' || open === 0) continue;
    out.push({
      key: `retainer:${client.id}`,
      kind: 'retainer',
      title: `${client.name}: retainer lapsed, ${plural(open, 'task')} still open`,
      sub: `Ended ${fmtDate(info.retainer.endOn)}, ${plural(-(info.daysLeft ?? 0), 'day')} ago. The work has no cover.`,
      to: `/clients/${client.id}`,
      action: 'Renew or end',
    });
  }

  if (v.scope('tasks.edit') !== 'none') {
    for (const row of clientRows(v, agencyMonth(v, v.month))) {
      if (row.cm.pace.status !== 'behind') continue;
      out.push({
        key: `behind:${row.cm.client.id}`,
        kind: 'behind',
        title: `${row.cm.client.name} is behind this month`,
        sub: `${row.cm.pace.done} of ${row.cm.pace.planned} done. An even pace would be ${Math.round(row.cm.pace.expected)} by today.`,
        to: `/clients/${row.cm.client.id}?tab=deliverables&month=${v.month}`,
        action: 'View plan',
      });
    }
  }

  const follow = groupBy(v.followUps, (f) => f.leadId);
  const waits = liveLeads(v)
    .filter((l) => canEditLead(v.access, l))
    .map((l) => ({ lead: l, wait: leadInfo(v, l, now, follow).waiting }))
    .filter((w) => w.wait?.breached);
  for (const w of sortBy(waits, { by: (x) => x.wait!.minutes, desc: true })) {
    out.push({
      key: `lead:${w.lead.id}`,
      kind: 'lead',
      title: `${w.lead.name} has waited ${fmtWait(w.wait!.minutes)} for a first answer`,
      sub: `The limit is ${fmtWait(v.tenant.settings.newLeadSlaMin)}. ${w.lead.ownerId ? `Owner: ${v.name(w.lead.ownerId)}` : 'Nobody owns it yet'}.`,
      to: `/leads?lead=${w.lead.id}`,
      action: 'Open',
    });
  }

  const overdue = v.invoices
    .filter((i) => v.can('receipts.record') || canEditInvoice(v.access, i))
    .map((i) => invoiceInfo(v, i))
    .filter((i) => i.state === 'overdue' && i.daysOverdue > HEALTH.overdueCallDays);
  for (const i of sortBy(overdue, { by: (x) => x.daysOverdue, desc: true })) {
    out.push({
      key: `invoice:${i.invoice.id}`,
      kind: 'invoice',
      title: `${i.invoice.number ?? 'Invoice'} is ${plural(i.daysOverdue, 'day')} overdue`,
      sub: `${v.clientLabel(i.invoice.clientId)?.name ?? i.invoice.party.company} owes ${fmtMoney(i.due, i.invoice.currency)}. Due ${i.invoice.dueDate ? fmtDate(i.invoice.dueDate) : ''}.`,
      to: `/clients/invoices?state=overdue&client=${i.invoice.clientId}`,
      action: 'Chase',
    });
  }

  const leave = leaveWaiting(v).mine;
  if (leave.length) {
    const names = leave.slice(0, 3).map((r) => v.name(r.userId).split(' ')[0]);
    out.push({
      key: 'leave',
      kind: 'leave',
      title: `${plural(leave.length, 'leave request')} waiting for your decision`,
      sub: `${names.join(', ')}${leave.length > 3 ? ` and ${leave.length - 3} more` : ''}. The earliest starts ${fmtDate(sortBy(leave, (r) => r.from)[0].from)}.`,
      to: '/hr/leave?tab=approvals',
      action: 'Decide',
    });
  }
  return out;
}

/** "9:42 AM" from minutes after midnight. */
export function clockOf(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
