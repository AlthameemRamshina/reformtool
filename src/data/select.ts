/**
 * Shared calculations over a `View`. Every screen that shows a client's month, a person's
 * attendance or a leave balance gets it from here, so the dashboard and the page it links
 * to can never show two different numbers for the same thing.
 *
 * All pure: they read the view and return plain data.
 */
import { dayRecord, summarize, type AttendanceSummary, type DayLeave, type DayRecord } from '@/domain/attendance';
import { ageBucket, creditedTo, daysOverdue, docTotals, invoiceState, type AgeBucket, type DocTotals, type InvoiceState } from '@/domain/billing';
import { capacityOn, loadFor, type DayCapacity, type DayLoad } from '@/domain/capacity';
import { nextFollowUp, waiting } from '@/domain/leads';
import { balanceFor, type LeaveBalance } from '@/domain/leave';
import { addBooks, bookOf, carriedInto, emptyBook, monthPhase, paceOf, summarizeCarry, type Carried, type CarrySummary, type MonthBook, type MonthPhase, type Pace } from '@/domain/months';
import { coverage, daysToRenewal, planFor, plannedCount, proposeMonth, retainerState, type Coverage, type MonthProposal, type RetainerState } from '@/domain/plans';
import { dueState, isUnassigned, responsibleId, type DueState } from '@/domain/tasks';
import type { Board, Client, FollowUp, ID, Invoice, ISODate, Lead, LeadStage, Member, MonthKey, PlanLine, PlanVersion, Retainer, Stage, StageKind, Task, TS } from '@/domain/types';
import { eachDay, monthEnd, monthStart } from '@/lib/dates';
import { toBase } from '@/lib/money';
import { newId } from '@/lib/util';
import { retainerFor } from './actions/clients';
import { now as clockNow } from './clock';
import type { Person, View } from './view';

// ---------------------------------------------------------------- a client's month

export interface LineMonth {
  /** Null for tasks whose line is no longer in the plan for this month. */
  line: PlanLine | null;
  name: string;
  planned: number;
  /** The line's count, from every task on it whether or not this person may open it. */
  book: MonthBook;
  /** The line's tasks this person may open. */
  tasks: Task[];
  /** Tasks counted in `book` that are not in `tasks`: on a board this person is not on. */
  hidden: number;
}

export interface ClientMonth {
  client: Client;
  month: MonthKey;
  phase: MonthPhase;
  /** The retainer the month's work is done under, if one covers any of it. */
  retainer: Retainer | null;
  coverage: Coverage | null;
  /** True when the retainer covers only part of the month, so the plan is owed in part. */
  partial: boolean;
  version: PlanVersion | null;
  /** One row per plan line, then a row for work no longer in the plan if there is any. */
  lines: LineMonth[];
  /** The month's own promise: its plan lines. Extras are not in it. */
  book: MonthBook;
  pace: Pace;
  /** Extras and one-off tasks for this client that count toward this month. */
  extras: Task[];
  extrasBook: MonthBook;
  /** Work of earlier months that was still open when this one began, and what became of it. */
  carriedIn: Carried[];
  carry: CarrySummary;
  /** The client's tasks with this work month that this person may open: plan, extra and manual. */
  tasks: Task[];
  /**
   * How many tasks the counts include that this person may not open (this month's, and those carried in).
   * The counts (`book`, `extrasBook`, `carry`, each line's `book`) are the client's own whoever is looking;
   * the lists (`tasks`, `extras`, `carriedIn`, each line's `tasks`) follow task access.
   */
  hidden: number;
}

/**
 * Everything about one client in one month. Works for any month: a past one reads as it
 * ended, the current one as it stands, a future one as the plan promises.
 */
const seenCache = new WeakMap<View, Set<ID>>();
/** The ids of the tasks this person may open. */
function seenTasks(v: View): Set<ID> {
  let s = seenCache.get(v);
  if (!s) seenCache.set(v, (s = new Set(v.tasks.map((t) => t.id))));
  return s;
}

export function clientMonth(v: View, clientId: ID, month: MonthKey): ClientMonth | null {
  const client = v.client(clientId);
  if (!client) return null;
  // Counts read the ledger, so they are the client's own numbers whoever is looking.
  // Rows are the tasks this person may open, and `hidden` says how many more were counted.
  const seen = seenTasks(v);
  const rows = (list: Task[]) => list.filter((t) => seen.has(t.id));
  const all = v.ledger.filter((t) => t.clientId === clientId);
  const monthAll = all.filter((t) => t.workMonth === month);
  const version = planFor(
    v.planVersions.filter((p) => p.clientId === clientId),
    month,
  );
  const retainer = retainerFor(
    v.retainers.filter((r) => r.clientId === clientId),
    month,
    v.cal,
  );
  const cov = retainer ? coverage(retainer, month, v.cal) : null;
  const prorate = v.tenant.settings.prorateMonth;
  const planTasks = monthAll.filter((t) => t.origin === 'plan');
  const lines: LineMonth[] = [];
  const claimed = new Set<ID>();
  for (const line of version?.lines ?? []) {
    const mine = planTasks.filter((t) => t.planLineKey === line.key);
    for (const t of mine) claimed.add(t.id);
    const planned = cov ? plannedCount(line, cov, prorate) : 0;
    if (planned === 0 && mine.length === 0) continue;
    const open = rows(mine);
    lines.push({ line, name: line.name, planned, book: bookOf(mine, v.kindOf, v.tz, planned), tasks: open, hidden: mine.length - open.length });
  }
  const orphans = planTasks.filter((t) => !claimed.has(t.id));
  if (orphans.length) {
    const open = rows(orphans);
    lines.push({ line: null, name: 'No longer in the plan', planned: orphans.length, book: bookOf(orphans, v.kindOf, v.tz), tasks: open, hidden: orphans.length - open.length });
  }
  const book = lines.reduce((b, l) => addBooks(b, l.book), emptyBook());
  const extrasAll = monthAll.filter((t) => t.origin !== 'plan');
  const carriedAll = carriedInto(all, month, v.tz, v.today);
  const carriedIn = carriedAll.filter((c) => seen.has(c.task.id));
  const tasks = rows(monthAll);
  return {
    client,
    month,
    phase: monthPhase(month, v.today),
    retainer,
    coverage: cov,
    partial: cov != null && cov.fraction < 1 && cov.days.length > 0,
    version,
    lines,
    book,
    pace: paceOf(book, month, v.today),
    extras: rows(extrasAll),
    extrasBook: bookOf(extrasAll, v.kindOf, v.tz),
    carriedIn,
    carry: summarizeCarry(carriedAll),
    tasks,
    hidden: monthAll.length - tasks.length + (carriedAll.length - carriedIn.length),
  };
}

export interface AgencyMonth {
  month: MonthKey;
  clients: ClientMonth[];
  book: MonthBook;
  pace: Pace;
  extrasBook: MonthBook;
  carriedIn: Carried[];
  carry: CarrySummary;
}

/** Every client the person may see, for one month, and the totals across them. */
export function agencyMonth(v: View, month: MonthKey): AgencyMonth {
  const clients = v.clients
    .filter((c) => !c.archivedAt)
    .map((c) => clientMonth(v, c.id, month))
    .filter((m): m is ClientMonth => m != null && (m.book.planned > 0 || m.extrasBook.planned > 0 || m.carry.total > 0));
  const book = clients.reduce((b, m) => addBooks(b, m.book), emptyBook());
  const carriedIn = clients.flatMap((m) => m.carriedIn);
  // The carry is added from each client's own summary, which counts work this person may not open too.
  const carry = clients.reduce<CarrySummary>((s, m) => ({ total: s.total + m.carry.total, cleared: s.cleared + m.carry.cleared, dropped: s.dropped + m.carry.dropped, stillOpen: s.stillOpen + m.carry.stillOpen }), { total: 0, cleared: 0, dropped: 0, stillOpen: 0 });
  return { month, clients, book, pace: paceOf(book, month, v.today), extrasBook: clients.reduce((b, m) => addBooks(b, m.extrasBook), emptyBook()), carriedIn, carry };
}

/** What creating a month's tasks for a client would add, without adding anything. */
export function previewMonth(v: View, clientId: ID, month: MonthKey, lines?: PlanLine[]): MonthProposal | null {
  const client = v.client(clientId);
  if (!client) return null;
  const saved = planFor(
    v.planVersions.filter((p) => p.clientId === clientId),
    month,
  );
  const version: PlanVersion | null = lines ? { id: 'preview', tenantId: client.tenantId, clientId, effectiveMonth: month, lines, repeats: true, note: '', createdAt: '', createdBy: null } : saved;
  const retainer = retainerFor(
    v.retainers.filter((r) => r.clientId === clientId),
    month,
    v.cal,
  );
  if (!version || !retainer) return null;
  // The ledger, not `tasks`: a task this person may not open still exists, and must not be proposed again.
  const existing = v.ledger.filter((t) => t.clientId === clientId && t.workMonth === month && t.origin === 'plan');
  return proposeMonth({ client, retainer, version, month, existing, stagesOf: v.stagesOf, cal: v.cal, prorate: v.tenant.settings.prorateMonth, today: v.today, now: clockNow(), tz: v.tz, actorId: v.me, newId: () => newId('preview') });
}

export interface RetainerInfo {
  retainer: Retainer;
  state: RetainerState;
  /** Days until its last day. Negative once it has lapsed, null when it has ended. */
  daysLeft: number | null;
  /** Ending within the workspace's reminder window, or already lapsed. */
  renewalDue: boolean;
}

export function retainerInfo(v: View, r: Retainer): RetainerInfo {
  const state = retainerState(r, v.today);
  const daysLeft = daysToRenewal(r, v.today);
  return { retainer: r, state, daysLeft, renewalDue: r.cycle === 'monthly' && daysLeft != null && daysLeft <= v.tenant.settings.renewalReminderDays && state !== 'upcoming' };
}

/** A client's retainer that matters now: the running one, else the one coming up, else the last. */
export function currentRetainer(v: View, clientId: ID): RetainerInfo | null {
  const list = v.retainers.filter((r) => r.clientId === clientId).map((r) => retainerInfo(v, r));
  const rank: Record<RetainerState, number> = { active: 0, paused: 1, lapsed: 2, upcoming: 3, ended: 4 };
  list.sort((a, b) => rank[a.state] - rank[b.state] || (a.retainer.endOn < b.retainer.endOn ? 1 : -1));
  return list[0] ?? null;
}

// ---------------------------------------------------------------- a task, labelled

export interface TaskInfo {
  task: Task;
  board: Board | undefined;
  stage: Stage | undefined;
  kind: StageKind | undefined;
  client: { id: ID; name: string; tone: Client['tone'] } | null;
  /** Whose turn it is. Null when it is nobody's (scheduled, done, dropped) or nobody is assigned. */
  responsible: Person | null;
  unassigned: boolean;
  due: DueState;
  /** Open, and due before today. */
  late: boolean;
  /** Belongs to a month before this one and is still open. */
  carried: boolean;
}

export function taskInfo(v: View, t: Task): TaskInfo {
  const kind = v.kindOf(t.stageId);
  const open = !t.completedAt && !t.cancelledAt;
  return {
    task: t,
    board: v.board(t.boardId),
    stage: v.stage(t.stageId),
    kind,
    client: v.clientLabel(t.clientId),
    responsible: v.person(responsibleId(t, kind)),
    unassigned: isUnassigned(t, kind),
    due: dueState(t, kind, v.today, v.tz),
    late: open && t.dueOn < v.today && kind !== 'scheduled',
    carried: open && t.workMonth < v.month,
  };
}

// ---------------------------------------------------------------- capacity and load

export function capacityFor(v: View, member: Member, date: ISODate): DayCapacity {
  return capacityOn(member, date, v.capacity);
}

/** One person's load by day. Uses only the tasks and shoots this viewer may see. */
export function loadMap(v: View, userId: ID, from: ISODate, to: ISODate): Map<ISODate, DayLoad> {
  return loadFor(userId, v.tasks, v.shoots, from, to, v.today, v.tz);
}

// ---------------------------------------------------------------- leads

export interface LeadInfo {
  lead: Lead;
  stage: LeadStage | undefined;
  owner: Person | null;
  next: FollowUp | null;
  /** Still waiting for a first answer, and whether that has passed the limit. */
  waiting: { minutes: number; breached: boolean } | null;
  /** Its value in the workspace's own currency. Zero for someone who may not see values. */
  valueBase: number;
}

export function leadInfo(v: View, lead: Lead, now: TS, followUpsByLead?: Map<ID, FollowUp[]>): LeadInfo {
  const stage = v.leadStage(lead.stageId);
  return {
    lead,
    stage,
    owner: v.person(lead.ownerId),
    next: nextFollowUp(lead.id, followUpsByLead?.get(lead.id) ?? v.followUps),
    waiting: waiting(lead, stage?.type, now, v.tenant.settings.newLeadSlaMin),
    valueBase: toBase(lead.value, lead.currency, v.tenant.baseCurrency, v.tenant.fxRates),
  };
}

// ---------------------------------------------------------------- invoices

export interface InvoiceInfo {
  invoice: Invoice;
  totals: DocTotals;
  credited: number;
  due: number;
  state: InvoiceState;
  age: AgeBucket;
  daysOverdue: number;
  /** What is still due, in the workspace's own currency at the invoice's rate. */
  dueBase: number;
}

export function invoiceInfo(v: View, inv: Invoice): InvoiceInfo {
  const totals = docTotals(inv);
  const credited = creditedTo(inv.id, v.allocations);
  const due = inv.status === 'approved' ? Math.max(0, Math.round((totals.total - credited) * 100) / 100) : 0;
  return { invoice: inv, totals, credited, due, state: invoiceState(inv, v.allocations, v.today), age: ageBucket(inv, v.today), daysOverdue: due > 0 ? daysOverdue(inv, v.today) : 0, dueBase: due * inv.fxRate };
}

// ---------------------------------------------------------------- boards

/**
 * May this person open this board: they see every task, they belong to the board, or they have work on it.
 * Someone who only sees their own work is not shown boards they have nothing on. The sidebar, the route
 * and the board pages all ask here.
 */
export function canSeeBoard(v: View, board: Pick<Board, 'id'>): boolean {
  if (!v.can('tasks.view')) return false;
  return v.scope('tasks.view') === 'all' || v.session.member.boardIds.includes(board.id) || v.tasks.some((t) => t.boardId === board.id);
}

// ---------------------------------------------------------------- attendance and leave

/** One person's days between two dates, each decided from their check-in, shift, holidays and approved leave. */
export function attendanceDays(v: View, userId: ID, from: ISODate, to: ISODate, now: TS): DayRecord[] {
  const member = v.member(userId);
  if (!member) return [];
  const shift = v.shiftOf(userId);
  const holidayName = new Map(v.holidays.map((h) => [h.date, h.name]));
  const records = new Map(v.attendance.filter((a) => a.userId === userId).map((a) => [a.date, a]));
  const leave = v.leaveRequests.filter((r) => r.userId === userId && r.status === 'approved');
  const office = v.tenant.settings.office?.radiusM ?? null;
  // Attendance is counted from the later of the day the person joined and the day the workspace began keeping it.
  const since = v.tenant.settings.attendanceFrom;
  const counted = since && since > member.joinedOn ? { ...member, joinedOn: since } : member;
  return eachDay(from, to).map((date) => {
    const req = leave.find((r) => r.from <= date && r.to >= date);
    const type = req ? v.leaveType(req.typeId) : undefined;
    // Someone who sees a person's attendance but not their leave requests still has to read the day as leave, not as absent.
    const bare = req ? undefined : v.attendanceLeave.get(userId)?.get(date);
    const dayLeave: DayLeave | null = req ? { typeId: req.typeId, name: type?.name ?? 'Leave', paid: type?.paid ?? true, half: req.half } : bare ? { typeId: '', name: 'Leave', paid: bare.paid, half: bare.half } : null;
    return dayRecord({ date, today: v.today, now, tz: v.tz, member: counted, shift, record: records.get(date) ?? null, leave: dayLeave, holiday: holidayName.get(date) ?? null, officeRadiusM: office });
  });
}

export function attendanceMonth(v: View, userId: ID, month: MonthKey, now: TS): { days: DayRecord[]; summary: AttendanceSummary } {
  const days = attendanceDays(v, userId, monthStart(month), monthEnd(month), now);
  // Days still to come are shown on the calendar but are not counted: nobody has worked or missed them yet.
  return { days, summary: summarize(days.filter((d) => d.date <= v.today), v.tenant.settings) };
}

/** A person's balance of every live leave type, for the leave year that holds `on`. */
export function leaveBalances(v: View, userId: ID, on: ISODate = v.today): LeaveBalance[] {
  const member = v.member(userId);
  if (!member) return [];
  const isWorking = v.isWorkingFor(userId);
  return v.leaveTypes
    .filter((t) => !t.archivedAt)
    .map((type) => balanceFor({ type, userId, joinedOn: member.joinedOn, on, startMonth: v.tenant.settings.leaveYearStartMonth, requests: v.leaveRequests, adjustments: v.leaveAdjustments, isWorking }));
}
