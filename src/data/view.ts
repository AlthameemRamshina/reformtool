/**
 * The read side: what one session may see.
 *
 * `buildView` takes every table and returns only this tenant's rows, and of those only the
 * rows this person's role reaches — with the fields they may not read removed. It is the
 * mock's version of row-level security on `select`: a screen cannot show what is not here.
 *
 * Screens derive everything else (counts, pace, balances, ageing) from these rows with the
 * pure functions in `src/domain`. Nothing derived is stored.
 *
 * Two kinds of data are open to every member of a tenant, because work cannot be labelled
 * without them: the directory (names, job titles, boards) and the configuration (boards,
 * stages, lists). Everything else is filtered.
 */
import { buildAccess, canDecideLeave, canSeeAttendance, canSeeClient, canSeeExpense, canSeeInvoice, canSeeLead, canSeeLeave, canSeeQuote, canSeeRecord, canSeeReports, canSeeTask, canSeeTime, type AccessCtx } from '@/domain/access';
import { birthdayOf } from '@/domain/calendar';
import type { CapacityCtx } from '@/domain/capacity';
import { leaveMap } from '@/domain/leave';
import { can, scopeOf, type PermissionKey, type Scope } from '@/domain/permissions';
import { isWorkingDay, type WorkCalendar } from '@/domain/plans';
import type { Allocation, Approval, Asset, Attendance, AuditEntry, Board, Candidate, Client, ClientNote, CompanyDay, Correction, Expense, ExpenseCategory, FileLink, FollowUp, Holiday, ID, Industry, Invoice, ISODate, Lead, LeadEvent, LeadSource, LeadStage, LeaveAdjustment, LeaveRequest, LeaveType, LostReason, MediaContact, Member, MonthKey, Notification, Opening, Package, PlanVersion, Quotation, Receipt, Retainer, Role, SavedView, Service, Session, Shift, Shoot, Stage, StageKind, Tables, Task, TaskComment, TaskEvent, Tenant, TimeLog, Tone, User, WorkReport } from '@/domain/types';
import { eachDay, monthKey } from '@/lib/dates';
import { indexBy } from '@/lib/util';
import { calendarOf, defaultShift, shiftFor, stageIndex } from './derive';

export interface Person {
  id: ID;
  name: string;
  tone: Tone;
  title: string;
  active: boolean;
}

export interface View {
  session: Session;
  tenant: Tenant;
  /** The signed-in person's userId. */
  me: ID;
  access: AccessCtx;
  can: (key: PermissionKey) => boolean;
  scope: (key: PermissionKey) => Scope;
  tz: string;
  today: ISODate;
  month: MonthKey;
  /** Changes whenever the data does. Use it as a memo key. */
  version: number;

  // ---- the directory and the configuration: open to every member
  users: User[];
  /** Every seat in the tenant. HR fields are blank on records this person may not open; salary is null without `people.salary`. */
  members: Member[];
  activeMembers: Member[];
  roles: Role[];
  /** Archived boards included; use `activeBoards` for anything a person picks from. */
  boards: Board[];
  activeBoards: Board[];
  stages: Stage[];
  leadStages: LeadStage[];
  leadSources: LeadSource[];
  lostReasons: LostReason[];
  industries: Industry[];
  expenseCategories: ExpenseCategory[];
  /** Rates are empty for someone who may see neither lead values, quotations nor client money. */
  services: Service[];
  packages: Package[];
  shifts: Shift[];
  leaveTypes: LeaveType[];
  holidays: Holiday[];
  /** Dates the company keeps that are not holidays: its birthday, an annual day. Open to everyone here. */
  companyDays: CompanyDay[];
  /**
   * userId → 'MM-DD', for everyone here whose record holds a birthday or a date of birth. The
   * day is open to the workspace, the way a birthday is in an office; a year of birth stays on
   * the person's record, behind `people.view`, so nothing here says how old anyone is.
   */
  birthdays: Map<ID, string>;

  // ---- rows this person may see
  /** `value` is 0 without `leads.value`: check `can('leads.value')` before showing it. */
  leads: Lead[];
  followUps: FollowUp[];
  leadEvents: LeadEvent[];
  quotations: Quotation[];
  clients: Client[];
  /** `amount` is 0 without `clients.money`. */
  retainers: Retainer[];
  planVersions: PlanVersion[];
  clientNotes: ClientNote[];
  fileLinks: FileLink[];
  tasks: Task[];
  /**
   * Every task of the clients the viewer can see, for adding a month up and for nothing else. A task the
   * viewer may open is the task itself; any other is a counting row with its title, people, checklist,
   * notes and money removed. The rule it serves: how a client's month adds up is the same number whoever
   * is looking, while which tasks, whose they are and what they are worth follow task access.
   * Never list these as rows; use `tasks` for that.
   */
  ledger: Task[];
  taskEvents: TaskEvent[];
  taskComments: TaskComment[];
  /**
   * Time logged on tasks. A person's own entries are always here. So is the whole day of anyone
   * whose work reports the viewer may read, which can include time on a task the viewer cannot
   * open: such an entry's task is not in `tasks`, and a screen says so without naming it.
   */
  timeLogs: TimeLog[];
  /** Daily work reports: the viewer's own, drafts included, and the handed-in ones of the people they may read (`canSeeReports`). */
  workReports: WorkReport[];
  approvals: Approval[];
  shoots: Shoot[];
  mediaContacts: MediaContact[];
  invoices: Invoice[];
  receipts: Receipt[];
  allocations: Allocation[];
  expenses: Expense[];
  attendance: Attendance[];
  /** Requests to put a day of attendance right: the viewer's own, and, for someone who corrects attendance, those of the people whose attendance they see. */
  corrections: Correction[];
  /** What the company owns and who has it. Only for whoever manages people. */
  assets: Asset[];
  leaveRequests: LeaveRequest[];
  leaveAdjustments: LeaveAdjustment[];
  openings: Opening[];
  candidates: Candidate[];
  savedViews: SavedView[];
  /** This person's own. */
  notifications: Notification[];
  audit: AuditEntry[];

  // ---- lookups
  user: (id: ID | null | undefined) => User | undefined;
  member: (userId: ID | null | undefined) => Member | undefined;
  /** Name, colour and title of anyone in the tenant. Null for nobody. */
  person: (userId: ID | null | undefined) => Person | null;
  /** A person's name, or "Unassigned". */
  name: (userId: ID | null | undefined) => string;
  role: (id: ID | null | undefined) => Role | undefined;
  /** A client this person may open. */
  client: (id: ID | null | undefined) => Client | undefined;
  /** Name and colour of any client in the tenant, so a visible task can always be labelled. */
  clientLabel: (id: ID | null | undefined) => { id: ID; name: string; tone: Tone } | null;
  board: (id: ID | null | undefined) => Board | undefined;
  stage: (id: ID | null | undefined) => Stage | undefined;
  /** A board's live stages, in order. */
  stagesOf: (boardId: ID) => Stage[];
  kindOf: (stageId: ID) => StageKind | undefined;
  leadStage: (id: ID | null | undefined) => LeadStage | undefined;
  service: (id: ID | null | undefined) => Service | undefined;
  leaveType: (id: ID | null | undefined) => LeaveType | undefined;
  shiftOf: (userId: ID) => Shift | null;

  // ---- calendars and capacity
  /** The workspace's working days. */
  cal: WorkCalendar;
  /** One person's working days, from their shift. */
  calFor: (userId: ID) => WorkCalendar;
  isWorkingFor: (userId: ID) => (d: ISODate) => boolean;
  /** userId → date → share of the day on approved leave. Covers everyone: who is away is not private, why is. */
  away: Map<ID, Map<ISODate, number>>;
  /**
   * userId → date → the approved leave on that day, for the people whose attendance the viewer may see.
   * It says that the day is leave, which half, and whether it is paid: what a month of attendance cannot
   * be added up without. Never the type or the reason, which stay with `leaveRequests`.
   */
  attendanceLeave: Map<ID, Map<ISODate, { half: 'first' | 'second' | null; paid: boolean }>>;
  capacity: CapacityCtx;
}

const BLANK_HR: Member['hr'] = { employeeCode: '', employment: 'full_time', phone: '', dob: null, address: '', emergency: null, documents: [], salary: null };

function mine<T extends { tenantId: ID }>(rows: T[], tenantId: ID): T[] {
  return rows.filter((r) => r.tenantId === tenantId);
}

/** A task as a count sees it: where it belongs and how far it got, and nothing of what it is. */
function countOnly(t: Task): Task {
  return { ...t, title: '', description: '', type: '', steps: [], helperIds: [], dueTime: null, estimateMin: 0, platforms: [], publishAt: null, dependsOnId: null, checklist: [], extra: null, pr: null, createdBy: null, cancelReason: '' };
}

export function buildView(tables: Tables, session: Session, today: ISODate, version = 0): View {
  const tid = session.tenant.id;
  const me = session.user.id;
  const role = session.role;
  const has = (key: PermissionKey) => can(role, key);
  const scope = (key: PermissionKey) => scopeOf(role, key);

  // ---- everything of this tenant, before any role filter
  const allMembers = mine(tables.members, tid);
  const allClients = mine(tables.clients, tid);
  const allTasks = mine(tables.tasks, tid);
  const allLeads = mine(tables.leads, tid);
  const access = buildAccess(session, { clients: allClients, members: allMembers, tasks: allTasks });

  const memberIds = new Set(allMembers.map((m) => m.userId));
  const users = tables.users.filter((u) => memberIds.has(u.id));
  const userById = indexBy(users, (u) => u.id);
  const seeSalary = has('people.salary');
  const members = allMembers.map((m): Member => {
    if (!canSeeRecord(access, m.userId)) return { ...m, hr: { ...BLANK_HR, employeeCode: m.hr.employeeCode, employment: m.hr.employment } };
    return seeSalary ? m : { ...m, hr: { ...m.hr, salary: null } };
  });
  const memberByUser = indexBy(members, (m) => m.userId);

  const roles = mine(tables.roles, tid).sort((a, b) => a.position - b.position);
  const boards = mine(tables.boards, tid).sort((a, b) => a.position - b.position);
  const stages = mine(tables.stages, tid);
  const leadStages = mine(tables.leadStages, tid).sort((a, b) => a.position - b.position);
  const byPos = <T extends { position: number }>(rows: T[]) => rows.sort((a, b) => a.position - b.position);
  const seePrices = has('leads.value') || has('quotes.view') || has('clients.money') || has('invoices.view') || has('settings.catalogue');
  const services = byPos(mine(tables.services, tid)).map((s) => (seePrices ? s : { ...s, rates: {} }));
  const packages = byPos(mine(tables.packages, tid)).map((p) => (seePrices ? p : { ...p, prices: {} }));
  const shifts = mine(tables.shifts, tid);
  const leaveTypes = byPos(mine(tables.leaveTypes, tid));
  const holidays = mine(tables.holidays, tid).sort((a, b) => (a.date < b.date ? -1 : 1));
  const companyDays = mine(tables.companyDays, tid).sort((a, b) => (a.date < b.date ? -1 : 1));
  const birthdays = new Map<ID, string>();
  for (const m of allMembers) {
    const md = m.status === 'deactivated' ? null : birthdayOf(m.hr);
    if (md) birthdays.set(m.userId, md);
  }

  // ---- leads
  const seeValue = has('leads.value');
  const leads = allLeads.filter((l) => canSeeLead(access, l)).map((l) => (seeValue ? l : { ...l, value: 0 }));
  const leadIds = new Set(leads.map((l) => l.id));
  const followUps = mine(tables.followUps, tid).filter((f) => leadIds.has(f.leadId));
  const leadEvents = mine(tables.leadEvents, tid).filter((e) => leadIds.has(e.leadId));
  const leadOwner = new Map(allLeads.map((l) => [l.id, l.ownerId]));
  const quotations = mine(tables.quotations, tid).filter((q) => canSeeQuote(access, { clientId: q.clientId, createdBy: q.createdBy, leadOwnerId: q.leadId ? leadOwner.get(q.leadId) : null }));

  // ---- clients
  const seeMoney = has('clients.money');
  const clients = allClients.filter((c) => canSeeClient(access, c));
  const clientIds = new Set(clients.map((c) => c.id));
  const clientById = indexBy(clients, (c) => c.id);
  const anyClient = indexBy(allClients, (c) => c.id);
  const retainers = mine(tables.retainers, tid)
    .filter((r) => clientIds.has(r.clientId))
    .map((r) => (seeMoney ? r : { ...r, amount: 0, renewals: r.renewals.map((x) => ({ ...x, previousAmount: 0 })) }));
  const planVersions = mine(tables.planVersions, tid).filter((p) => clientIds.has(p.clientId));
  const clientNotes = mine(tables.clientNotes, tid).filter((n) => clientIds.has(n.clientId));

  // ---- tasks
  const tasks = allTasks.filter((t) => canSeeTask(access, t)).map((t) => (seeMoney || !t.extra ? t : { ...t, extra: { ...t.extra, amount: 0 } }));
  const taskById = indexBy(tasks, (t) => t.id);
  // Counting rows: every task of a client the viewer can see. One they may not open is cut down to what a
  // count reads (client, board, plan line, month, stage, dates); what it is, who has it and what it is worth are gone.
  const ledger = allTasks.filter((t) => t.clientId != null && clientIds.has(t.clientId)).map((t) => taskById.get(t.id) ?? countOnly(t));
  const taskEvents = mine(tables.taskEvents, tid).filter((e) => taskById.has(e.taskId));
  const taskComments = mine(tables.taskComments, tid).filter((c) => taskById.has(c.taskId));
  // Whose daily reports the viewer reads. A report is read whole, so that person's time comes with it.
  const readable = new Map<ID, boolean>();
  const readsReportsOf = (userId: ID): boolean => {
    let ok = readable.get(userId);
    if (ok == null) {
      const m = allMembers.find((x) => x.userId === userId);
      readable.set(userId, (ok = m != null && canSeeReports(access, m)));
    }
    return ok;
  };
  const timeLogs = mine(tables.timeLogs, tid).filter((l) => {
    const t = taskById.get(l.taskId) ?? null;
    if ((t != null || l.userId === me) && canSeeTime(access, l.userId, t)) return true;
    return readsReportsOf(l.userId);
  });
  const workReports = mine(tables.workReports, tid).filter((r) => r.userId === me || (r.submittedAt != null && readsReportsOf(r.userId)));
  const approvals = mine(tables.approvals, tid).filter((a) => taskById.has(a.taskId));
  const fileLinks = mine(tables.fileLinks, tid).filter((f) => (f.taskId != null && taskById.has(f.taskId)) || (f.clientId != null && clientIds.has(f.clientId)));
  const shoots = mine(tables.shoots, tid).filter((s) => has('shoots.view') || s.crewIds.includes(me));
  // Seeing the media list is not holding a journalist's number: the working details come with `pr.edit`.
  const mediaContacts = !has('pr.view') ? [] : has('pr.edit') ? mine(tables.mediaContacts, tid) : mine(tables.mediaContacts, tid).map((m) => ({ ...m, email: '', phone: '', notes: '' }));

  // ---- money
  const invoices = mine(tables.invoices, tid).filter((i) => canSeeInvoice(access, i));
  const invoiceIds = new Set(invoices.map((i) => i.id));
  const invLevel = scope('invoices.view');
  const receipts = mine(tables.receipts, tid).filter((r) => invLevel === 'all' || (invLevel === 'own' && access.managed.has(r.clientId)));
  const receiptIds = new Set(receipts.map((r) => r.id));
  const allocations = mine(tables.allocations, tid).filter((a) => invoiceIds.has(a.invoiceId) && receiptIds.has(a.receiptId));
  const expenses = mine(tables.expenses, tid).filter((e) => canSeeExpense(access, e));

  // ---- people
  const attendance = mine(tables.attendance, tid).filter((a) => canSeeAttendance(access, a.userId));
  const corrects = has('attendance.manage');
  const corrections = mine(tables.corrections, tid).filter((r) => r.userId === me || (corrects && canSeeAttendance(access, r.userId)));
  const assets = has('people.manage') ? mine(tables.assets, tid) : [];
  const allLeave = mine(tables.leaveRequests, tid);
  const leaveRequests = allLeave.filter((r) => canSeeLeave(access, r.userId) || canDecideLeave(access, r.userId));
  // Whoever sees a person's requests sees the adjustments too: a balance read without them is the wrong number to decide on.
  const leaveAdjustments = mine(tables.leaveAdjustments, tid).filter((a) => canSeeLeave(access, a.userId) || canDecideLeave(access, a.userId));
  const openings = has('hiring.view') ? mine(tables.openings, tid) : [];
  const candidates = has('hiring.view') ? mine(tables.candidates, tid) : [];

  // ---- across
  const myMember = session.member;
  const sharesTeam = (ownerId: ID) => {
    const o = allMembers.find((m) => m.userId === ownerId);
    if (!o) return false;
    return (o.desk != null && o.desk === myMember.desk) || o.boardIds.some((b) => myMember.boardIds.includes(b));
  };
  const savedViews = mine(tables.savedViews, tid)
    .filter((v) => v.ownerId === me || v.visibility === 'everyone' || (v.visibility === 'team' && sharesTeam(v.ownerId)))
    .sort((a, b) => a.position - b.position);
  const notifications = mine(tables.notifications, tid)
    .filter((n) => n.userId === me)
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  const audit = has('audit.view') ? mine(tables.audit, tid).sort((a, b) => (a.at < b.at ? 1 : -1)) : [];

  // ---- lookups
  const idx = stageIndex(stages);
  const boardById = indexBy(boards, (b) => b.id);
  const roleById = indexBy(roles, (r) => r.id);
  const leadStageById = indexBy(leadStages, (s) => s.id);
  const serviceById = indexBy(services, (s) => s.id);
  const leaveTypeById = indexBy(leaveTypes, (t) => t.id);
  const person = (userId: ID | null | undefined): Person | null => {
    if (!userId) return null;
    const u = userById.get(userId);
    const m = memberByUser.get(userId);
    if (!u || !m) return null;
    return { id: u.id, name: u.name, tone: u.tone, title: m.title, active: m.status === 'active' };
  };

  // ---- calendars
  const cal = calendarOf(defaultShift(shifts), holidays);
  const calCache = new Map<ID, WorkCalendar>();
  const calFor = (userId: ID): WorkCalendar => {
    let c = calCache.get(userId);
    if (!c) calCache.set(userId, (c = calendarOf(shiftFor(memberByUser.get(userId), shifts), holidays)));
    return c;
  };
  const isWorkingFor = (userId: ID) => {
    const c = calFor(userId);
    return (d: ISODate) => isWorkingDay(d, c);
  };
  const away = leaveMap(allLeave, isWorkingFor, ['approved']);
  const paidType = new Map(mine(tables.leaveTypes, tid).map((t) => [t.id, t.paid]));
  const attendanceLeave: View['attendanceLeave'] = new Map();
  for (const r of allLeave) {
    if (r.status !== 'approved' || !canSeeAttendance(access, r.userId)) continue;
    let days = attendanceLeave.get(r.userId);
    if (!days) attendanceLeave.set(r.userId, (days = new Map()));
    for (const d of eachDay(r.from, r.to)) days.set(d, { half: r.half, paid: paidType.get(r.typeId) ?? true });
  }
  const capacity: CapacityCtx = { defaults: session.tenant.settings.capacity, holidays: cal.holidays, leave: away };

  return {
    session,
    tenant: session.tenant,
    me,
    access,
    can: has,
    scope,
    tz: session.tenant.timezone,
    today,
    month: monthKey(today),
    version,
    users,
    members,
    activeMembers: members.filter((m) => m.status === 'active'),
    roles,
    boards,
    activeBoards: boards.filter((b) => !b.archivedAt),
    stages,
    leadStages,
    leadSources: byPos(mine(tables.leadSources, tid)),
    lostReasons: byPos(mine(tables.lostReasons, tid)),
    industries: byPos(mine(tables.industries, tid)),
    expenseCategories: byPos(mine(tables.expenseCategories, tid)),
    services,
    packages,
    shifts,
    leaveTypes,
    holidays,
    companyDays,
    birthdays,
    leads,
    followUps,
    leadEvents,
    quotations,
    clients,
    retainers,
    planVersions,
    clientNotes,
    fileLinks,
    tasks,
    ledger,
    taskEvents,
    taskComments,
    timeLogs,
    workReports,
    approvals,
    shoots,
    mediaContacts,
    invoices,
    receipts,
    allocations,
    expenses,
    attendance,
    corrections,
    assets,
    leaveRequests,
    leaveAdjustments,
    openings,
    candidates,
    savedViews,
    notifications,
    audit,
    user: (id) => (id ? userById.get(id) : undefined),
    member: (id) => (id ? memberByUser.get(id) : undefined),
    person,
    name: (id) => person(id)?.name ?? 'Unassigned',
    role: (id) => (id ? roleById.get(id) : undefined),
    client: (id) => (id ? clientById.get(id) : undefined),
    clientLabel: (id) => {
      const c = id ? anyClient.get(id) : undefined;
      return c ? { id: c.id, name: c.name, tone: c.tone } : null;
    },
    board: (id) => (id ? boardById.get(id) : undefined),
    stage: (id) => (id ? idx.byId.get(id) : undefined),
    stagesOf: idx.stagesOf,
    kindOf: idx.kindOf,
    leadStage: (id) => (id ? leadStageById.get(id) : undefined),
    service: (id) => (id ? serviceById.get(id) : undefined),
    leaveType: (id) => (id ? leaveTypeById.get(id) : undefined),
    shiftOf: (userId) => shiftFor(memberByUser.get(userId), shifts),
    cal,
    calFor,
    isWorkingFor,
    away,
    attendanceLeave,
    capacity,
  };
}
