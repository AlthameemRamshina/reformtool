/**
 * Row-level access: which rows a session may see and change.
 *
 * These predicates are the single statement of the rule. The data layer applies them to
 * every read and write (as row-level security will in the database), and screens use the
 * same functions to decide which actions to show. A list, its counts and its export all
 * go through one predicate, so they cannot disagree.
 */
import type { Client, Expense, ID, Invoice, Lead, Member, Quotation, Session, Stage, StageKind, Task } from './types';
import { can, scopeOf, type PermissionKey, type Scope } from './permissions';
import { responsibleId } from './tasks';

export interface AccessCtx {
  s: Session;
  me: ID;
  /** Clients I am the account manager of. */
  managed: Set<ID>;
  /** People who report to me. */
  reports: Set<ID>;
  /** Clients with work on my boards, or work I am on. */
  workClients: Set<ID>;
  myBoards: Set<ID>;
}

export function buildAccess(s: Session, rows: { clients: Client[]; members: Member[]; tasks: Task[] }): AccessCtx {
  const me = s.user.id;
  const myBoards = new Set(s.member.boardIds);
  const managed = new Set<ID>();
  for (const c of rows.clients) if (c.tenantId === s.tenant.id && c.accountManagerId === me) managed.add(c.id);
  const reports = new Set<ID>();
  for (const m of rows.members) if (m.tenantId === s.tenant.id && m.managerId === me) reports.add(m.userId);
  const workClients = new Set<ID>();
  for (const t of rows.tasks) {
    if (t.tenantId !== s.tenant.id || !t.clientId) continue;
    if (myBoards.has(t.boardId) || onTask(t, me)) workClients.add(t.clientId);
  }
  return { s, me, managed, reports, workClients, myBoards };
}

export function level(ctx: AccessCtx, key: PermissionKey): Scope {
  return scopeOf(ctx.s.role, key);
}
export function allowed(ctx: AccessCtx, key: PermissionKey): boolean {
  return can(ctx.s.role, key);
}

// ---------- tasks

/** Is this person on the task: an owner of one of its stages, a helper, or the one who made it. */
export function onTask(t: Task, userId: ID): boolean {
  return t.createdBy === userId || t.helperIds.includes(userId) || t.steps.some((st) => st.userId === userId);
}

function taskIn(ctx: AccessCtx, t: Task, lv: Scope): boolean {
  if (lv === 'all') return true;
  if (lv === 'none') return false;
  const own = onTask(t, ctx.me) || (t.clientId != null && ctx.managed.has(t.clientId));
  if (lv === 'own') return own;
  return own || ctx.myBoards.has(t.boardId);
}

export function canSeeTask(ctx: AccessCtx, t: Task): boolean {
  return taskIn(ctx, t, level(ctx, 'tasks.view'));
}
export function canEditTask(ctx: AccessCtx, t: Task): boolean {
  return canSeeTask(ctx, t) && taskIn(ctx, t, level(ctx, 'tasks.edit'));
}
export function canAssignTask(ctx: AccessCtx, t: Task): boolean {
  if (!canSeeTask(ctx, t)) return false;
  const lv = level(ctx, 'tasks.assign');
  if (lv === 'all') return true;
  if (lv === 'none') return false;
  const own = t.createdBy === ctx.me || (t.clientId != null && ctx.managed.has(t.clientId));
  if (lv === 'own') return own;
  return own || ctx.myBoards.has(t.boardId);
}
/** Sending work to a client and recording the answer. */
export function canRunApproval(ctx: AccessCtx, t: Task): boolean {
  if (!canSeeTask(ctx, t)) return false;
  const lv = level(ctx, 'approvals.manage');
  if (lv === 'all') return true;
  if (lv === 'none') return false;
  return onTask(t, ctx.me) || (t.clientId != null && ctx.managed.has(t.clientId));
}

/**
 * Working a task is not signing it off. Anyone who can work a task may take it forward out of a stage,
 * with two exceptions: an internal review is passed by the person reviewing that step, and client approval
 * by whoever runs approvals for the task. Someone who directs the work (may assign it) can pass a review too.
 * A task with no client has nobody to wait for at the client stage.
 */
export function canPassStage(ctx: AccessCtx, t: Task, stage: Pick<Stage, 'id' | 'kind'>): boolean {
  if (!canEditTask(ctx, t)) return false;
  if (stage.kind === 'review') return t.steps.some((s) => s.stageId === stage.id && s.userId === ctx.me) || canAssignTask(ctx, t);
  if (stage.kind === 'client') return t.clientId == null || canRunApproval(ctx, t);
  return true;
}

/**
 * The stage that stops this person moving a task to `to`, if one does. Forward, every stage from the task's
 * own up to the new one has to be passable. Back is open to anyone who can work the task, unless it is
 * a reviewer's "changes asked for", which only someone who could have passed the review may say.
 * `boardStages` in board order.
 */
export function moveBlockedBy<S extends Pick<Stage, 'id' | 'kind'>>(ctx: AccessCtx, t: Task, to: Pick<Stage, 'id'>, boardStages: S[], opts: { changes?: boolean } = {}): S | null {
  const from = boardStages.findIndex((s) => s.id === t.stageId);
  const dest = boardStages.findIndex((s) => s.id === to.id);
  if (from < 0 || dest < 0 || from === dest) return null;
  if (dest > from) return boardStages.slice(from, dest).find((s) => !canPassStage(ctx, t, s)) ?? null;
  const here = boardStages[from]!;
  return opts.changes && here.kind === 'review' && !canPassStage(ctx, t, here) ? here : null;
}

// ---------- leads

function leadIn(ctx: AccessCtx, l: Lead, lv: Scope): boolean {
  if (lv === 'all') return true;
  if (lv === 'none') return false;
  // A lead nobody owns is everyone's to pick up.
  return l.ownerId === ctx.me || l.ownerId == null || l.createdBy === ctx.me;
}
export function canSeeLead(ctx: AccessCtx, l: Lead): boolean {
  return leadIn(ctx, l, level(ctx, 'leads.view'));
}
export function canEditLead(ctx: AccessCtx, l: Lead): boolean {
  return canSeeLead(ctx, l) && leadIn(ctx, l, level(ctx, 'leads.edit'));
}
/** Who a person may make the owner of a lead: anyone if they can assign, otherwise only themselves. */
export function canSetLeadOwner(ctx: AccessCtx, l: Lead, ownerId: ID | null): boolean {
  if (!canEditLead(ctx, l)) return false;
  if (allowed(ctx, 'leads.assign')) return true;
  return ownerId === ctx.me && (l.ownerId == null || l.ownerId === ctx.me);
}

// ---------- clients

function clientIn(ctx: AccessCtx, c: Client, lv: Scope): boolean {
  if (lv === 'all') return true;
  if (lv === 'none') return false;
  const own = ctx.managed.has(c.id);
  if (lv === 'own') return own;
  return own || ctx.workClients.has(c.id);
}
export function canSeeClient(ctx: AccessCtx, c: Client): boolean {
  return clientIn(ctx, c, level(ctx, 'clients.view'));
}
export function canEditClient(ctx: AccessCtx, c: Client): boolean {
  return canSeeClient(ctx, c) && clientIn(ctx, c, level(ctx, 'clients.edit'));
}
export function canEditPlan(ctx: AccessCtx, c: Client): boolean {
  return canSeeClient(ctx, c) && clientIn(ctx, c, level(ctx, 'plans.edit'));
}
export function canSeeClientMoney(ctx: AccessCtx): boolean {
  return allowed(ctx, 'clients.money');
}

// ---------- people

function personIn(ctx: AccessCtx, userId: ID, lv: Scope): boolean {
  if (lv === 'all') return true;
  if (lv === 'none') return false;
  if (userId === ctx.me) return true;
  return lv === 'team' && ctx.reports.has(userId);
}
export function canSeeRecord(ctx: AccessCtx, userId: ID): boolean {
  return personIn(ctx, userId, level(ctx, 'people.view'));
}
export function canSeeAttendance(ctx: AccessCtx, userId: ID): boolean {
  return personIn(ctx, userId, level(ctx, 'attendance.view'));
}
export function canSeeLeave(ctx: AccessCtx, userId: ID): boolean {
  return personIn(ctx, userId, level(ctx, 'leave.view'));
}
/** Nobody decides their own leave. */
export function canDecideLeave(ctx: AccessCtx, userId: ID): boolean {
  if (userId === ctx.me) return false;
  const lv = level(ctx, 'leave.approve');
  if (lv === 'all') return true;
  return lv === 'team' && ctx.reports.has(userId);
}
export function canSeeWorkload(ctx: AccessCtx, m: Member): boolean {
  const lv = level(ctx, 'workload.view');
  if (lv === 'all') return true;
  if (lv === 'none') return false;
  if (m.userId === ctx.me) return true;
  return lv === 'team' && (ctx.reports.has(m.userId) || m.boardIds.some((b) => ctx.myBoards.has(b)));
}
/** Time goes on a task from someone who works it, owns one of its stages or helps on it. */
export function mayLogTime(ctx: AccessCtx, t: Task): boolean {
  return canEditTask(ctx, t) || t.steps.some((s) => s.userId === ctx.me) || t.helperIds.includes(ctx.me);
}

/**
 * The timer on a task is for the people its card shows: whoever has it now, and whoever helps
 * on it, while the task is open. `kind` is the kind of the stage it is in. Someone whose stage
 * is over, or still to come, types their time in like anyone else who may log it.
 */
export function mayRunTimer(ctx: AccessCtx, t: Task, kind: StageKind | undefined): boolean {
  if (t.cancelledAt || t.completedAt) return false;
  return responsibleId(t, kind) === ctx.me || t.helperIds.includes(ctx.me);
}

/** A person's own time is always theirs to see: it is what their day's report is made of. */
export function canSeeTime(ctx: AccessCtx, userId: ID, task: Task | null): boolean {
  if (userId === ctx.me) return true;
  const lv = level(ctx, 'time.view');
  if (lv === 'all') return true;
  if (lv === 'none') return false;
  if (task?.clientId && ctx.managed.has(task.clientId)) return true;
  return lv === 'team' && task != null && ctx.myBoards.has(task.boardId);
}

/**
 * Whose daily work reports a person may read: their own always; everyone's with the whole of
 * `time.view`; and at "team" the people who report to them or sit on one of their boards. A
 * report is read whole, so the time of a day comes with it (`view.ts`), also where it was
 * spent on a task the reader cannot open. A draft is its writer's alone: that is the View's rule.
 */
export function canSeeReports(ctx: AccessCtx, who: Pick<Member, 'userId' | 'boardIds'>): boolean {
  if (who.userId === ctx.me) return true;
  const lv = level(ctx, 'time.view');
  if (lv === 'all') return true;
  return lv === 'team' && (ctx.reports.has(who.userId) || who.boardIds.some((b) => ctx.myBoards.has(b)));
}

// ---------- money

export function canSeeInvoice(ctx: AccessCtx, inv: Invoice): boolean {
  const lv = level(ctx, 'invoices.view');
  if (lv === 'all') return true;
  if (lv === 'none') return false;
  return ctx.managed.has(inv.clientId);
}
export function canEditInvoice(ctx: AccessCtx, inv: Pick<Invoice, 'clientId'>): boolean {
  const lv = level(ctx, 'invoices.edit');
  if (lv === 'all') return true;
  if (lv === 'none') return false;
  return ctx.managed.has(inv.clientId);
}

function quoteIn(ctx: AccessCtx, q: Pick<Quotation, 'clientId' | 'createdBy'> & { leadOwnerId?: ID | null }, lv: Scope): boolean {
  if (lv === 'all') return true;
  if (lv === 'none') return false;
  return q.createdBy === ctx.me || q.leadOwnerId === ctx.me || (q.clientId != null && ctx.managed.has(q.clientId));
}
export function canSeeQuote(ctx: AccessCtx, q: Pick<Quotation, 'clientId' | 'createdBy'> & { leadOwnerId?: ID | null }): boolean {
  return quoteIn(ctx, q, level(ctx, 'quotes.view'));
}
export function canEditQuote(ctx: AccessCtx, q: Pick<Quotation, 'clientId' | 'createdBy'> & { leadOwnerId?: ID | null }): boolean {
  return canSeeQuote(ctx, q) && quoteIn(ctx, q, level(ctx, 'quotes.edit'));
}

export function canSeeExpense(ctx: AccessCtx, e: Expense): boolean {
  const lv = level(ctx, 'expenses.view');
  if (lv === 'all') return true;
  if (lv === 'none') return false;
  return e.submittedBy === ctx.me;
}
