/**
 * Who may do what.
 *
 * A role is a map from permission to level. Two kinds of permission:
 *   - a flag is on or off;
 *   - a scope says how far it reaches: none → own → team → all.
 *
 *   own   the rows that are mine: I own the lead, I am on the task, I manage the client, it is my record.
 *   team  mine, plus my boards' work and the people who report to me.
 *   all   everything in the workspace.
 *
 * The catalogue below is the whole list. Screens read it to hide what a person cannot do;
 * the data layer reads it to refuse what they should not get. The data layer is the rule:
 * a hidden button is a courtesy, a refused call is the wall.
 */

export type Scope = 'none' | 'own' | 'team' | 'all';
const RANK: Record<Scope, number> = { none: 0, own: 1, team: 2, all: 3 };

export type PermissionGroup = 'Leads' | 'Clients' | 'Projects' | 'People' | 'Money' | 'Dashboards' | 'Workspace';

interface Def {
  group: PermissionGroup;
  label: string;
  help: string;
  /** The levels a scope permission can take. Absent for a flag. */
  scopes?: Scope[];
  /** What each level means for this permission, in the role editor. */
  levels?: Partial<Record<Scope, string>>;
}

export const PERMISSIONS = {
  // ---- Leads
  'leads.view': { group: 'Leads', label: 'See leads', help: 'The lead list, the pipeline and each lead.', scopes: ['none', 'own', 'all'], levels: { own: 'Their own leads and leads nobody owns yet', all: 'Every lead' } },
  'leads.edit': { group: 'Leads', label: 'Work leads', help: 'Add leads, change their stage, log calls and set follow-ups.', scopes: ['none', 'own', 'all'], levels: { own: 'Their own leads, and claiming an unowned one', all: 'Any lead' } },
  'leads.assign': { group: 'Leads', label: 'Assign leads', help: 'Give a lead to someone else.' },
  'leads.delete': { group: 'Leads', label: 'Archive leads', help: 'Take a lead out of the lists. It is kept, not destroyed.' },
  'leads.value': { group: 'Leads', label: 'See lead values', help: 'Budgets and deal values on leads and in the pipeline.' },
  'quotes.view': { group: 'Leads', label: 'See quotations', help: 'Quotations and whether the client has opened them.', scopes: ['none', 'own', 'all'], levels: { own: 'For their own leads and clients', all: 'Every quotation' } },
  'quotes.edit': { group: 'Leads', label: 'Write quotations', help: 'Create, edit and send quotations.', scopes: ['none', 'own', 'all'], levels: { own: 'For their own leads and clients', all: 'For anyone' } },

  // ---- Clients
  'clients.view': { group: 'Clients', label: 'See clients', help: 'The client list and each client’s workspace.', scopes: ['none', 'own', 'team', 'all'], levels: { own: 'Clients they manage', team: 'Clients they manage, and clients with work on their boards', all: 'Every client' } },
  'clients.edit': { group: 'Clients', label: 'Edit clients', help: 'The client record, its notes and its files.', scopes: ['none', 'own', 'all'], levels: { own: 'Clients they manage', all: 'Any client' } },
  'clients.create': { group: 'Clients', label: 'Add clients', help: 'Add a client, or turn a won lead into one.' },
  'clients.money': { group: 'Clients', label: 'See client money', help: 'Retainer amounts, what extras were quoted or billed, and what a client owes.' },
  'plans.edit': { group: 'Clients', label: 'Set deliverables', help: 'Edit a client’s deliverable plan and create a month’s tasks from it.', scopes: ['none', 'own', 'all'], levels: { own: 'For clients they manage', all: 'For any client' } },
  'approvals.manage': { group: 'Clients', label: 'Run client approvals', help: 'Send work to the client and record what they said.', scopes: ['none', 'own', 'all'], levels: { own: 'For clients they manage and work they are on', all: 'For any client' } },

  // ---- Projects
  'tasks.view': { group: 'Projects', label: 'See tasks', help: 'Boards, the calendar and each task.', scopes: ['none', 'own', 'team', 'all'], levels: { own: 'Tasks they are on, and their clients’ tasks', team: 'Those, plus everything on their boards', all: 'Every task' } },
  'tasks.edit': { group: 'Projects', label: 'Work tasks', help: 'Move a task on, edit it, tick its checklist, log time. A review is still passed by its reviewer, and client approval by whoever runs approvals.', scopes: ['none', 'own', 'team', 'all'], levels: { own: 'Tasks they are on, and their clients’ tasks', team: 'Those, plus everything on their boards', all: 'Any task' } },
  'tasks.create': { group: 'Projects', label: 'Add tasks', help: 'Add a task by hand, or an extra a client asked for.' },
  'tasks.assign': { group: 'Projects', label: 'Assign tasks', help: 'Change who owns a stage of a task.', scopes: ['none', 'own', 'team', 'all'], levels: { own: 'On their clients’ tasks', team: 'Those, plus tasks on their boards', all: 'On any task' } },
  'tasks.cancel': { group: 'Projects', label: 'Drop tasks', help: 'Cancel a task with a reason, or bring one back.' },
  'workload.view': { group: 'Projects', label: 'See how booked people are', help: 'Each person’s load against their hours, where the dashboard shows it.', scopes: ['none', 'own', 'team', 'all'], levels: { own: 'Their own days', team: 'The people on their boards', all: 'Everyone' } },
  'workload.balance': { group: 'Projects', label: 'Move other people’s work', help: 'Put a step of someone else’s task on another day, or give it to another person.' },
  'time.view': { group: 'Projects', label: 'See logged time and work reports', help: 'Time logged on tasks, hours used against hours sold, and other people’s daily work reports. Everyone sees their own time and writes their own report whatever this says.', scopes: ['none', 'own', 'team', 'all'], levels: { own: 'Their own time and reports, and their clients’ hours', team: 'Their boards’ time, and the reports of the people on their boards or reporting to them', all: 'Everyone’s time and reports' } },
  'pr.view': { group: 'Projects', label: 'See the PR tracker', help: 'Pitches, publications and the media list.' },
  'pr.edit': { group: 'Projects', label: 'Run the PR tracker', help: 'Record pitches and coverage; keep the media list.' },
  'shoots.view': { group: 'Projects', label: 'See shoots', help: 'The shoot planner.' },
  'shoots.edit': { group: 'Projects', label: 'Plan shoots', help: 'Add and change shoots, crew and kit.' },

  // ---- People
  'attendance.view': { group: 'People', label: 'See attendance', help: 'Check-ins, the daily view and the monthly calendar.', scopes: ['none', 'own', 'team', 'all'], levels: { own: 'Their own', team: 'Their own and their reports’', all: 'Everyone’s' } },
  'attendance.manage': { group: 'People', label: 'Correct attendance', help: 'Fix a missed check-out or a wrong mark, with a reason.' },
  'leave.view': { group: 'People', label: 'See leave', help: 'Requests and balances.', scopes: ['none', 'own', 'team', 'all'], levels: { own: 'Their own', team: 'Their own and their reports’', all: 'Everyone’s' } },
  'leave.approve': { group: 'People', label: 'Approve leave', help: 'Approve or decline a request.', scopes: ['none', 'team', 'all'], levels: { team: 'For people who report to them', all: 'For anyone' } },
  'people.view': { group: 'People', label: 'See people records', help: 'Joining date, documents, contact and emergency details. Names and job titles are open to everyone.', scopes: ['none', 'own', 'team', 'all'], levels: { own: 'Their own record', team: 'Their own and their reports’', all: 'Everyone’s' } },
  'people.manage': { group: 'People', label: 'Manage people', help: 'Add a person, edit their record, deactivate them.' },
  'people.salary': { group: 'People', label: 'See salaries', help: 'Pay on a person’s record.' },
  'hiring.view': { group: 'People', label: 'See hiring', help: 'Open roles and candidates.' },
  'hiring.manage': { group: 'People', label: 'Run hiring', help: 'Open and close roles, move candidates, delete an application.' },
  'expenses.view': { group: 'People', label: 'See expenses', help: 'Expense claims. Anyone who can see their own can also submit one.', scopes: ['none', 'own', 'all'], levels: { own: 'Their own claims', all: 'Every claim' } },
  'expenses.approve': { group: 'People', label: 'Approve expenses', help: 'Approve, reject or mark a claim as paid back.' },

  // ---- Money
  'invoices.view': { group: 'Money', label: 'See invoices', help: 'Invoices, receipts and what is owed.', scopes: ['none', 'own', 'all'], levels: { own: 'For clients they manage', all: 'Every invoice' } },
  'invoices.edit': { group: 'Money', label: 'Draft invoices', help: 'Create and edit invoice drafts.', scopes: ['none', 'own', 'all'], levels: { own: 'For clients they manage', all: 'For any client' } },
  'invoices.approve': { group: 'Money', label: 'Approve invoices', help: 'Approve a draft (it takes its number then), cancel an invoice, skip a retainer month.' },
  'receipts.record': { group: 'Money', label: 'Record receipts', help: 'Record money received and say which invoices it settles.' },

  // ---- Dashboards
  'dash.overview': { group: 'Dashboards', label: 'Overview', help: 'The agency on one screen.' },
  'dash.sales': { group: 'Dashboards', label: 'Sales', help: 'Leads, win rate and the pipeline. Counts only the leads the person may see, and says so.' },
  'dash.delivery': { group: 'Dashboards', label: 'Delivery', help: 'Pace against the month, and where work is sitting.' },
  'dash.team': { group: 'Dashboards', label: 'Team', help: 'Capacity and output by person.' },
  'dash.attendance': { group: 'Dashboards', label: 'Attendance', help: 'Who is in, late marks and leave taken.' },
  'dash.clients': { group: 'Dashboards', label: 'Client health', help: 'A scorecard per client: pace, approvals, hours.' },
  'dash.money': { group: 'Dashboards', label: 'Money figures', help: 'Booked, collected and owed on the dashboards.' },

  // ---- Workspace
  'settings.workspace': { group: 'Workspace', label: 'Workspace settings', help: 'Name, logo and colours, currencies, billing details.' },
  'settings.roles': { group: 'Workspace', label: 'Roles and access', help: 'Create roles, set what each can do, and give people a role.' },
  'settings.boards': { group: 'Workspace', label: 'Boards and stages', help: 'Add, rename, reorder and archive boards and their stages.' },
  'settings.catalogue': { group: 'Workspace', label: 'Catalogue and lists', help: 'Services, packages and plan templates, lead stages, sources and lost reasons.' },
  'settings.hr': { group: 'Workspace', label: 'Attendance and leave rules', help: 'Shifts, the office location, leave types and the holiday calendar.' },
  'audit.view': { group: 'Workspace', label: 'Audit log', help: 'Who changed what, and when.' },
  'data.export': { group: 'Workspace', label: 'Export', help: 'Download any list they can see as a spreadsheet.' },
  'views.share': { group: 'Workspace', label: 'Share views with everyone', help: 'Publish a favourite view to the whole workspace.' },
} as const satisfies Record<string, Def>;

export type PermissionKey = keyof typeof PERMISSIONS;
export type PermissionMap = Partial<Record<PermissionKey, Scope | boolean>>;

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];
export const PERMISSION_GROUPS: PermissionGroup[] = ['Leads', 'Clients', 'Projects', 'People', 'Money', 'Dashboards', 'Workspace'];

export function permissionDef(key: PermissionKey): Def {
  return PERMISSIONS[key];
}
export function isScoped(key: PermissionKey): boolean {
  return 'scopes' in PERMISSIONS[key];
}
export function scopesOf(key: PermissionKey): Scope[] {
  const d: Def = PERMISSIONS[key];
  return d.scopes ?? ['none', 'all'];
}

interface RoleLike {
  system: 'owner' | null;
  permissions: PermissionMap;
}

/** How far a role reaches for a permission. A flag reads as `all` or `none`. */
export function scopeOf(role: RoleLike, key: PermissionKey): Scope {
  if (role.system === 'owner') return 'all';
  const v = role.permissions[key];
  if (v === true) return 'all';
  if (v === false || v == null) return 'none';
  // A level the catalogue does not allow for this permission buys nothing.
  return scopesOf(key).includes(v) ? v : 'none';
}

export function can(role: RoleLike, key: PermissionKey): boolean {
  return scopeOf(role, key) !== 'none';
}

export function atLeast(role: RoleLike, key: PermissionKey, level: Scope): boolean {
  return RANK[scopeOf(role, key)] >= RANK[level];
}

export function scopeRank(s: Scope): number {
  return RANK[s];
}

/**
 * The first permission in which `wanted` reaches further than `holder`, or null when it
 * reaches no further anywhere. Nobody hands out access they do not hold themselves: not by
 * editing a role, and not by putting someone (or themselves) into a stronger one.
 */
export function reachesBeyond(holder: RoleLike, wanted: RoleLike): PermissionKey | null {
  if (holder.system === 'owner') return null;
  for (const key of PERMISSION_KEYS) if (RANK[scopeOf(wanted, key)] > RANK[scopeOf(holder, key)]) return key;
  return null;
}

/** The permissions that run the workspace itself, as against the work done in it. */
export const ADMIN_KEYS: PermissionKey[] = PERMISSION_KEYS.filter((k) => PERMISSIONS[k].group === 'Workspace' || k === 'people.manage' || k === 'people.salary');

/**
 * Inviting puts a new person in a role, and whoever adds people has to be able to do that for
 * roles whose work they do not do themselves (HR adds a designer, an account lead). What an
 * invite may not hand out is the running of the workspace: this is the first such permission
 * `wanted` holds beyond `holder`, or null. Changing the role of someone already here is the
 * stricter `reachesBeyond`.
 */
export function adminBeyond(holder: RoleLike, wanted: RoleLike): PermissionKey | null {
  if (holder.system === 'owner') return null;
  for (const key of ADMIN_KEYS) if (RANK[scopeOf(wanted, key)] > RANK[scopeOf(holder, key)]) return key;
  return null;
}

// ---------- one person's own permissions

/**
 * A role is a preset: everyone in it shares its permissions. A person can also hold a few of
 * their own, set apart from the role, higher or lower. This is that set cleaned: only the
 * permissions that really differ from the role, each at a level the catalogue allows. An owner
 * holds everything, so there is nothing to set apart.
 */
export function customOver(role: RoleLike, custom: PermissionMap | null | undefined): PermissionMap {
  const out: PermissionMap = {};
  if (role.system === 'owner' || !custom) return out;
  for (const key of PERMISSION_KEYS) {
    const v = custom[key];
    if (v == null) continue;
    const level = scopeOf({ system: null, permissions: { [key]: v } }, key);
    if (level !== scopeOf(role, key)) out[key] = isScoped(key) ? level : level !== 'none';
  }
  return out;
}

/**
 * What a person actually holds: their role with their own permissions laid over it. Every check
 * is made against this, never against the stored role alone. Someone with none gets the role itself.
 */
export function withCustom<R extends RoleLike>(role: R, custom: PermissionMap | null | undefined): R {
  const own = customOver(role, custom);
  return Object.keys(own).length ? { ...role, permissions: { ...role.permissions, ...own } } : role;
}

/** A map with every permission written out, so a stored role never has a hole in it. */
export function normalizePermissions(map: PermissionMap): Required<PermissionMap> {
  const out = {} as Record<PermissionKey, Scope | boolean>;
  for (const key of PERMISSION_KEYS) {
    const v = map[key];
    if (isScoped(key)) out[key] = typeof v === 'string' && scopesOf(key).includes(v) ? v : 'none';
    else out[key] = v === true;
  }
  return out as Required<PermissionMap>;
}

export function everything(): Required<PermissionMap> {
  const out = {} as Record<PermissionKey, Scope | boolean>;
  for (const key of PERMISSION_KEYS) out[key] = isScoped(key) ? 'all' : true;
  return out as Required<PermissionMap>;
}

// ---------- the roles a new workspace starts with

export interface RoleTemplate {
  key: string;
  name: string;
  description: string;
  system: 'owner' | null;
  permissions: PermissionMap;
}

/** What every member can do for themselves, whatever their role. */
const SELF: PermissionMap = {
  'attendance.view': 'own',
  'leave.view': 'own',
  'people.view': 'own',
  'expenses.view': 'own',
};

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    key: 'founder',
    name: 'Founder',
    description: 'Everything: sales, projects, attendance, approvals, money and the audit log.',
    system: 'owner',
    permissions: everything(),
  },
  {
    key: 'account_lead',
    name: 'Account lead',
    description: 'Their clients: plans, boards, the calendar, approvals and client hours. No salaries, no company-wide money.',
    system: null,
    permissions: {
      ...SELF,
      'clients.view': 'own',
      'clients.edit': 'own',
      'clients.money': true,
      'plans.edit': 'own',
      'approvals.manage': 'own',
      'tasks.view': 'team',
      'tasks.edit': 'own',
      'tasks.create': true,
      'tasks.assign': 'own',
      'tasks.cancel': true,
      'workload.view': 'all',
      'time.view': 'own',
      'pr.view': true,
      'shoots.view': true,
      'shoots.edit': true,
      'quotes.view': 'own',
      'invoices.view': 'own',
      'dash.delivery': true,
      'dash.clients': true,
      'data.export': true,
    },
  },
  {
    key: 'team_lead',
    name: 'Team lead',
    description: 'Runs a board: sees its work and its people’s load, assigns, reviews and approves their leave.',
    system: null,
    permissions: {
      ...SELF,
      'clients.view': 'team',
      'approvals.manage': 'own',
      'tasks.view': 'team',
      'tasks.edit': 'team',
      'tasks.create': true,
      'tasks.assign': 'team',
      'tasks.cancel': true,
      'workload.view': 'team',
      'workload.balance': true,
      'time.view': 'team',
      'shoots.view': true,
      'shoots.edit': true,
      'attendance.view': 'team',
      'leave.view': 'team',
      'leave.approve': 'team',
      'people.view': 'team',
      'dash.delivery': true,
      'dash.team': true,
    },
  },
  {
    key: 'creative',
    name: 'Designer, editor, writer',
    description: 'Their cards, their boards, the calendar and files; their own attendance and leave. No client money, no one else’s records.',
    system: null,
    permissions: {
      ...SELF,
      'clients.view': 'team',
      'tasks.view': 'team',
      'tasks.edit': 'own',
      'workload.view': 'own',
      'time.view': 'own',
      'shoots.view': true,
    },
  },
  {
    key: 'pr',
    name: 'PR executive',
    description: 'The PR tracker and the media list, their cards and their own attendance. No salaries.',
    system: null,
    permissions: {
      ...SELF,
      'clients.view': 'team',
      'approvals.manage': 'own',
      'tasks.view': 'team',
      'tasks.edit': 'own',
      'tasks.create': true,
      'workload.view': 'own',
      'time.view': 'own',
      'pr.view': true,
      'pr.edit': true,
    },
  },
  {
    key: 'sales',
    name: 'Sales',
    description: 'Leads, quotations and their own pipeline. No delivery margins, no salaries.',
    system: null,
    permissions: {
      ...SELF,
      'leads.view': 'own',
      'leads.edit': 'own',
      'leads.value': true,
      'quotes.view': 'own',
      'quotes.edit': 'own',
      'clients.create': true,
      'dash.sales': true,
      'data.export': true,
    },
  },
  {
    key: 'hr',
    name: 'HR and admin',
    description: 'Attendance, leave, people records and hiring. No client money.',
    system: null,
    permissions: {
      ...SELF,
      'attendance.view': 'all',
      'attendance.manage': true,
      'leave.view': 'all',
      'leave.approve': 'all',
      'people.view': 'all',
      'people.manage': true,
      'hiring.view': true,
      'hiring.manage': true,
      'settings.hr': true,
      'dash.attendance': true,
      'data.export': true,
    },
  },
  {
    key: 'accounts',
    name: 'Accounts',
    description: 'Invoices, receipts, expenses and the attendance report for payroll. No hiring notes.',
    system: null,
    permissions: {
      ...SELF,
      'clients.view': 'all',
      'clients.money': true,
      'quotes.view': 'all',
      'invoices.view': 'all',
      'invoices.edit': 'all',
      'invoices.approve': true,
      'receipts.record': true,
      'expenses.view': 'all',
      'expenses.approve': true,
      'attendance.view': 'all',
      'leave.view': 'all',
      'dash.money': true,
      'dash.clients': true,
      'dash.attendance': true,
      'data.export': true,
    },
  },
];
