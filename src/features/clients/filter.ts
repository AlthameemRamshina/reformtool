/**
 * The clients list and the approvals list: their rows, their URL filters and the counters
 * for their favourite views. Pure: it reads a View and a query string, nothing else.
 *
 * Every figure on a row comes from the shared selectors (`clientMonth`, `currentRetainer`),
 * so the list, the client's own page and the dashboard cannot disagree.
 */
import { clientMonth, currentRetainer, type ClientMonth, type RetainerInfo } from '@/data/select';
import type { Person, View } from '@/data/view';
import { canRunApproval } from '@/domain/access';
import type { PaceStatus } from '@/domain/months';
import { waitingDays } from '@/domain/tasks';
import type { Approval, Client, ID, Task } from '@/domain/types';
import { addDays, dateOfTs } from '@/lib/dates';
import { toBase } from '@/lib/money';
import { matches, sortBy } from '@/lib/util';
import type { ViewCounter } from '@/shell/views';

// ---------------------------------------------------------------- clients

/** The four answers the `pace=` filter takes. */
export type PaceBucket = 'ahead' | 'on_track' | 'behind' | 'none';

export const PACE_LABEL: Record<PaceBucket, string> = { ahead: 'Ahead', on_track: 'On pace', behind: 'Behind', none: 'No plan this month' };

/** A month that is all delivered counts as ahead; one that ended short counts as behind. */
export function paceBucket(status: PaceStatus): PaceBucket {
  if (status === 'ahead' || status === 'complete') return 'ahead';
  if (status === 'on_pace') return 'on_track';
  if (status === 'behind' || status === 'short') return 'behind';
  return 'none';
}

export type StatusFilter = Client['status'] | 'archived';
export const STATUS_LABEL: Record<StatusFilter, string> = { onboarding: 'Onboarding', active: 'Active', paused: 'Paused', ended: 'Ended', archived: 'Archived' };
const STATUS_RANK: Record<Client['status'], number> = { active: 0, onboarding: 1, paused: 2, ended: 3 };

export interface ClientRow {
  client: Client;
  industry: string;
  manager: Person | null;
  /** The retainer that matters now, with its state and days to renewal. Null when there is none. */
  retainer: RetainerInfo | null;
  /** This month, from the same selector the client's Deliverables tab uses. */
  month: ClientMonth;
  pace: PaceBucket;
  /** Work of earlier months that is still open today. */
  carriedOpen: number;
  /** Open tasks that are with the client, and how long the oldest has waited. */
  waiting: number;
  oldestWait: number;
  /** The monthly amount in the workspace's own currency, for sorting and the total. Zero without `clients.money`. */
  amountBase: number;
}

/** One row per client this person may see, archived ones included. */
export function clientRows(v: View): ClientRow[] {
  const waiting = new Map<ID, { n: number; oldest: number }>();
  // A count per client, so it reads the ledger: the client's own number, whoever is looking.
  for (const t of v.ledger) {
    if (!t.clientId) continue;
    const days = waitingDays(t, v.kindOf(t.stageId), v.today, v.tz);
    if (days == null) continue;
    const w = waiting.get(t.clientId) ?? { n: 0, oldest: 0 };
    w.n++;
    w.oldest = Math.max(w.oldest, days);
    waiting.set(t.clientId, w);
  }
  const industry = new Map(v.industries.map((i) => [i.id, i.name]));
  const rows: ClientRow[] = [];
  for (const client of v.clients) {
    const month = clientMonth(v, client.id, v.month);
    if (!month) continue;
    const retainer = currentRetainer(v, client.id);
    const live = retainer && retainer.retainer.cycle === 'monthly' && (retainer.state === 'active' || retainer.state === 'paused');
    const w = waiting.get(client.id);
    rows.push({
      client,
      industry: client.industryId ? (industry.get(client.industryId) ?? '') : '',
      manager: v.person(client.accountManagerId),
      retainer,
      month,
      pace: paceBucket(month.pace.status),
      carriedOpen: month.carry.stillOpen,
      waiting: w?.n ?? 0,
      oldestWait: w?.oldest ?? 0,
      amountBase: live && retainer ? toBase(retainer.retainer.amount, retainer.retainer.currency, v.tenant.baseCurrency, v.tenant.fxRates) : 0,
    });
  }
  return sortBy(
    rows,
    (r) => (r.client.archivedAt ? 9 : STATUS_RANK[r.client.status]),
    (r) => r.client.name,
  );
}

/** Is the retainer inside the reminder window and still running: a renewal to chase before it lapses. */
export function renewalInWindow(r: RetainerInfo | null): boolean {
  return r != null && r.renewalDue && r.state !== 'lapsed' && r.state !== 'ended';
}

export interface ClientFilterOptions {
  /** Leave the `status` key out, for the counts beside each status. */
  ignoreStatus?: boolean;
}

/**
 * The rows the URL asks for.
 *   status    onboarding | active | paused | ended | archived (several with commas); none = everything not archived
 *   manager   a userId, `me`, or `none` for clients nobody manages
 *   pace      ahead | on_track | behind | none
 *   renewal   30 = inside the reminder window · lapsed
 *   industry  an industry id
 *   q         name, contact, city, industry or manager
 */
export function applyClientFilters(v: View, rows: ClientRow[], params: URLSearchParams, opts: ClientFilterOptions = {}): ClientRow[] {
  const status = opts.ignoreStatus ? [] : (params.get('status') ?? '').split(',').filter(Boolean);
  const manager = params.get('manager') ?? '';
  const managerId = manager === 'me' ? v.me : manager;
  const pace = params.get('pace') ?? '';
  const renewal = params.get('renewal') ?? '';
  const industry = params.get('industry') ?? '';
  const q = (params.get('q') ?? '').trim();
  return rows.filter((r) => {
    const c = r.client;
    if (opts.ignoreStatus) {
      // Counting statuses: archived clients are counted only under "archived".
    } else if (status.length) {
      const key: StatusFilter = c.archivedAt ? 'archived' : c.status;
      if (!status.includes(key)) return false;
    } else if (c.archivedAt) return false;
    if (manager === 'none' ? c.accountManagerId != null : managerId && c.accountManagerId !== managerId) return false;
    if (pace && r.pace !== pace) return false;
    if (renewal === '30' && !renewalInWindow(r.retainer)) return false;
    if (renewal === 'lapsed' && r.retainer?.state !== 'lapsed') return false;
    if (industry && c.industryId !== industry) return false;
    if (q && !(matches(c.name, q) || matches(c.contactName, q) || matches(c.city, q) || matches(r.industry, q) || matches(r.manager?.name, q))) return false;
    return true;
  });
}

export function filterClients(v: View, params: URLSearchParams): ClientRow[] {
  return applyClientFilters(v, clientRows(v), params);
}

export type ClientSortKey = 'name' | 'status' | 'manager' | 'renewal' | 'delivered' | 'pace' | 'carried' | 'waiting' | 'amount';

const SORTERS: Record<ClientSortKey, (r: ClientRow) => string | number | null> = {
  name: (r) => r.client.name.toLowerCase(),
  status: (r) => (r.client.archivedAt ? 9 : STATUS_RANK[r.client.status]),
  manager: (r) => r.manager?.name.toLowerCase() ?? null,
  // Soonest first; a lapsed retainer is the most urgent of all. Ended ones have no renewal.
  renewal: (r) => r.retainer?.daysLeft ?? null,
  delivered: (r) => (r.month.pace.planned > 0 ? r.month.pace.ratio : null),
  // How far the client is from an even pace: the most behind first.
  pace: (r) => (r.month.pace.planned > 0 && r.month.phase === 'current' ? r.month.pace.ratio - r.month.pace.elapsed : null),
  carried: (r) => r.carriedOpen,
  waiting: (r) => r.waiting,
  amount: (r) => r.amountBase,
};

export function isClientSortKey(key: string): key is ClientSortKey {
  return key in SORTERS;
}

/** Sorted by a column. Blanks stay last whichever way it runs. */
export function sortClients(rows: ClientRow[], key: ClientSortKey, dir: 'asc' | 'desc'): ClientRow[] {
  const by = SORTERS[key];
  const withValue = rows.filter((r) => by(r) != null);
  const blank = rows.filter((r) => by(r) == null);
  return [...sortBy(withValue, { by, desc: dir === 'desc' }, (r) => r.client.name.toLowerCase()), ...blank];
}

// ---------------------------------------------------------------- waiting on clients

export interface WaitingRow {
  task: Task;
  clientId: ID | null;
  clientName: string;
  managerId: ID | null;
  /** The round that is out with the client. Null when the work was moved to the client stage without a link. */
  approval: Approval | null;
  /** Days since it went to the client. */
  days: number;
  /** May this person send it again or record the client's answer. */
  canRun: boolean;
}

/** Every open task that is with a client, longest wait first. */
export function waitingRows(v: View): WaitingRow[] {
  const open = new Map<ID, Approval>();
  for (const a of v.approvals) {
    if (a.decidedAt) continue;
    const cur = open.get(a.taskId);
    if (!cur || a.round > cur.round) open.set(a.taskId, a);
  }
  const rows: WaitingRow[] = [];
  for (const task of v.tasks) {
    const days = waitingDays(task, v.kindOf(task.stageId), v.today, v.tz);
    if (days == null) continue;
    rows.push({
      task,
      clientId: task.clientId,
      clientName: v.clientLabel(task.clientId)?.name ?? 'No client',
      managerId: v.client(task.clientId)?.accountManagerId ?? null,
      approval: open.get(task.id) ?? null,
      days,
      canRun: canRunApproval(v.access, task),
    });
  }
  return sortBy(rows, { by: (r) => r.days, desc: true }, (r) => r.task.title.toLowerCase());
}

interface ApprovalFilter {
  client: string;
  managerId: string;
  age: number;
}

function approvalFilter(v: View, params: URLSearchParams): ApprovalFilter {
  const manager = params.get('manager') ?? '';
  const age = Number(params.get('age') ?? '');
  return { client: params.get('client') ?? '', managerId: manager === 'me' ? v.me : manager, age: Number.isFinite(age) && age > 0 ? Math.floor(age) : 0 };
}

/**
 * The waiting rows the URL asks for.
 *   client    a client id
 *   manager   a userId or `me`
 *   age       a number of days: waiting at least that long
 */
export function applyWaitingFilters(v: View, rows: WaitingRow[], params: URLSearchParams): WaitingRow[] {
  const f = approvalFilter(v, params);
  return rows.filter((r) => (!f.client || r.clientId === f.client) && (!f.managerId || r.managerId === f.managerId) && (!f.age || r.days >= f.age));
}

export function filterWaiting(v: View, params: URLSearchParams): WaitingRow[] {
  return applyWaitingFilters(v, waitingRows(v), params);
}

export interface DecidedRow {
  approval: Approval;
  task: Task | undefined;
  clientName: string;
  managerId: ID | null;
}

/** How far back "came back recently" looks. */
export const RECENT_DAYS = 30;

/** Rounds the clients have answered in the last thirty days, newest first. `age` does not apply to them. */
export function decidedRows(v: View, params: URLSearchParams): DecidedRow[] {
  const f = approvalFilter(v, params);
  const since = addDays(v.today, -RECENT_DAYS);
  const tasks = new Map(v.tasks.map((t) => [t.id, t]));
  const rows: DecidedRow[] = [];
  for (const approval of v.approvals) {
    if (!approval.decidedAt || dateOfTs(approval.decidedAt, v.tz) < since) continue;
    const managerId = v.client(approval.clientId)?.accountManagerId ?? null;
    if (f.client && approval.clientId !== f.client) continue;
    if (f.managerId && managerId !== f.managerId) continue;
    rows.push({ approval, task: tasks.get(approval.taskId), clientName: v.clientLabel(approval.clientId)?.name ?? 'No client', managerId });
  }
  return sortBy(rows, { by: (r) => r.approval.decidedAt ?? '', desc: true });
}

// ---------------------------------------------------------------- counters

export const counters: Record<string, ViewCounter> = {
  '/clients': (v, params) => filterClients(v, params).length,
  '/clients/approvals': (v, params) => (params.get('tab') === 'back' ? decidedRows(v, params).length : filterWaiting(v, params).length),
};
