/**
 * The navigation, and who sees which part of it.
 *
 * One list drives the sidebar, the route guard and the page a person lands on, so a link
 * is never shown to a page that would refuse them.
 */
import { BarChart3, Briefcase, Building2, KanbanSquare, Settings, Users, type LucideIcon } from 'lucide-react';
import { isLive, type View } from '@/data';
import { canSeeBoard } from '@/data/select';
import { canDecideLeave } from '@/domain/access';
import { responsibleId } from '@/domain/tasks';
import { dateOfTs } from '@/lib/dates';

export interface NavCount {
  n: number;
  /** Waiting on this person: drawn in the action colour. */
  hot?: boolean;
}

export interface NavItem {
  to: string;
  label: string;
  /** Match only the exact path (for a section's first page). */
  end?: boolean;
  show: (v: View) => boolean;
  /** A heading drawn above this item ("Boards"). */
  group?: string;
  /** A board's colour, as a small square before the label. */
  dot?: string;
  /** The small number beside the link. Counted from what this person may see. */
  count?: (v: View) => NavCount | null;
}

export interface NavSection {
  key: 'dashboard' | 'leads' | 'projects' | 'clients' | 'hr' | 'settings';
  label: string;
  icon: LucideIcon;
  items: (v: View) => NavItem[];
}

const always = () => true;

const openTask = (t: { completedAt: string | null; cancelledAt: string | null }) => !t.completedAt && !t.cancelledAt;
const some = (n: number, hot = false): NavCount | null => (n > 0 ? { n, hot } : null);

const count = {
  openLeads: (v: View) => some(v.leads.filter((l) => !l.archivedAt && v.leadStage(l.stageId)?.type === 'open').length),
  /** My follow-ups due today or earlier. */
  followUps: (v: View) => some(v.followUps.filter((f) => !f.doneAt && f.ownerId === v.me && dateOfTs(f.dueAt, v.tz) <= v.today).length, true),
  /** What is in my hands and due by today. */
  myWork: (v: View) => some(v.tasks.filter((t) => openTask(t) && t.dueOn <= v.today && responsibleId(t, v.kindOf(t.stageId)) === v.me).length, true),
  openTasks: (v: View) => some(v.tasks.filter(openTask).length),
  board: (boardId: string) => (v: View) => some(v.tasks.filter((t) => t.boardId === boardId && openTask(t)).length),
  clients: (v: View) => some(v.clients.filter((c) => !c.archivedAt && c.status !== 'ended').length),
  approvals: (v: View) => some(v.tasks.filter((t) => openTask(t) && v.kindOf(t.stageId) === 'client').length),
  /** Requests to correct a day of attendance that wait on me. */
  corrections: (v: View) => (v.can('attendance.manage') ? some(v.corrections.filter((r) => r.status === 'pending' && (r.userId !== v.me || v.session.role.system === 'owner')).length, true) : null),
  /** Leave waiting on me to decide. */
  leave: (v: View) => some(v.leaveRequests.filter((r) => r.status === 'pending' && r.userId !== v.me && canDecideLeave(v.access, r.userId)).length, true),
  people: (v: View) => some(v.activeMembers.length),
  expenses: (v: View) => (v.can('expenses.approve') ? some(v.expenses.filter((e) => e.status === 'submitted' && e.submittedBy !== v.me).length, true) : null),
};

/**
 * My dashboard is for the people who do the work: anyone whose role opens tasks, except the
 * owner, who has no work of their own on the boards and reads everyone's on the Work dashboard.
 */
export function seesMyDashboard(v: View): boolean {
  return v.can('tasks.view') && v.session.role.system !== 'owner';
}

/** The Work dashboard is for whoever looks after other people's work: any of the three dashboards about work opens it. */
export function seesWorkDashboard(v: View): boolean {
  return v.can('tasks.view') && (v.can('dash.overview') || v.can('dash.delivery') || v.can('dash.team'));
}

export const NAV: NavSection[] = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    icon: BarChart3,
    items: () => [
      // First, so it is where the people who do the work land.
      { to: '/dashboard/me', label: 'My dashboard', show: seesMyDashboard },
      { to: '/dashboard', label: 'Overview', end: true, show: (v) => v.can('dash.overview') },
      { to: '/dashboard/sales', label: 'Sales', show: (v) => v.can('dash.sales') },
      { to: '/dashboard/delivery', label: 'Delivery', show: (v) => v.can('dash.delivery') },
      { to: '/dashboard/team', label: 'Team', show: (v) => v.can('dash.team') },
      { to: '/dashboard/attendance', label: 'Attendance', show: (v) => v.can('dash.attendance') },
      { to: '/dashboard/clients', label: 'Client health', show: (v) => v.can('dash.clients') },
      // Listed last so nobody's home page moves; it is the one dashboard that needs only tasks, clients and plans.
      { to: '/dashboard/work', label: 'Work', show: seesWorkDashboard },
    ],
  },
  {
    key: 'leads',
    label: 'Leads',
    icon: Briefcase,
    items: () => [
      { to: '/leads', label: 'All leads', end: true, show: (v) => v.can('leads.view'), count: count.openLeads },
      { to: '/leads/pipeline', label: 'Pipeline', show: (v) => v.can('leads.view') },
      { to: '/leads/follow-ups', label: 'Follow-ups', show: (v) => v.can('leads.view'), count: count.followUps },
      { to: '/leads/quotations', label: 'Quotations', show: (v) => v.can('quotes.view') },
    ],
  },
  {
    key: 'projects',
    label: 'Projects',
    icon: KanbanSquare,
    items: (v) => [
      { to: '/projects/my-work', label: 'My work', show: (x) => x.can('tasks.view'), count: count.myWork },
      // Everyone writes a report of their day, whether or not their work is on a board.
      { to: '/projects/reports', label: 'Work reports', show: always },
      { to: '/projects', label: 'All boards', end: true, show: (x) => x.can('tasks.view'), count: count.openTasks },
      { to: '/projects/calendar', label: 'Calendar', show: (x) => x.can('tasks.view') },
      { to: '/projects/pr', label: 'PR tracker', show: (x) => x.can('pr.view') },
      { to: '/projects/shoots', label: 'Shoots', show: (x) => x.can('shoots.view') },
      ...v.activeBoards.map(
        (b, i): NavItem => ({
          to: `/projects/board/${b.slug}`,
          label: b.name,
          group: i === 0 ? 'Boards' : undefined,
          dot: b.color,
          show: (x) => canSeeBoard(x, b),
          count: count.board(b.id),
        }),
      ),
    ],
  },
  {
    key: 'clients',
    label: 'Clients',
    icon: Building2,
    items: () => [
      { to: '/clients', label: 'All clients', end: true, show: (v) => v.can('clients.view'), count: count.clients },
      { to: '/clients/plans', label: 'Deliverable plans', show: (v) => v.can('clients.view') },
      { to: '/clients/approvals', label: 'Approvals', show: (v) => v.can('clients.view') && v.can('tasks.view'), count: count.approvals },
      { to: '/clients/invoices', label: 'Invoices', show: (v) => v.can('invoices.view') },
      { to: '/clients/receipts', label: 'Receipts', show: (v) => v.can('invoices.view') },
    ],
  },
  {
    key: 'hr',
    label: 'HR',
    icon: Users,
    items: () => [
      { to: '/hr/attendance', label: 'Attendance', show: (v) => v.can('attendance.view'), count: count.corrections },
      { to: '/hr/leave', label: 'Leave', show: (v) => v.can('leave.view'), count: count.leave },
      // Pay is read by whoever holds salaries and sees everyone's attendance; assets are kept by whoever manages people.
      { to: '/hr/payroll', label: 'Payroll', show: (v) => v.can('people.salary') && v.scope('attendance.view') === 'all' },
      { to: '/hr/people', label: 'People', show: always, count: count.people },
      { to: '/hr/assets', label: 'Assets', show: (v) => v.can('people.manage') },
      { to: '/hr/calendar', label: 'Calendar', show: always },
      { to: '/hr/holidays', label: 'Holidays', show: always },
      { to: '/hr/expenses', label: 'Expenses', show: (v) => v.can('expenses.view'), count: count.expenses },
      { to: '/hr/hiring', label: 'Hiring', show: (v) => v.can('hiring.view') },
    ],
  },
  {
    key: 'settings',
    label: 'Settings',
    icon: Settings,
    items: () => [
      { to: '/settings/workspace', label: 'Workspace', show: (v) => v.can('settings.workspace') },
      { to: '/settings/people', label: 'People and access', show: (v) => v.can('settings.roles') },
      { to: '/settings/roles', label: 'Roles', show: (v) => v.can('settings.roles') },
      { to: '/settings/boards', label: 'Boards and stages', show: (v) => v.can('settings.boards') },
      { to: '/settings/catalogue', label: 'Services and packages', show: (v) => v.can('settings.catalogue') },
      { to: '/settings/leads', label: 'Lead pipeline and lists', show: (v) => v.can('settings.catalogue') },
      { to: '/settings/hr', label: 'Attendance and leave rules', show: (v) => v.can('settings.hr') },
      { to: '/settings/audit', label: 'Audit log', show: (v) => v.can('audit.view') },
    ],
  },
];

export interface VisibleSection {
  key: NavSection['key'];
  label: string;
  icon: LucideIcon;
  items: NavItem[];
}

/** The sections and pages this person can open. A section with no pages is left out. */
export function visibleNav(v: View): VisibleSection[] {
  // With a database behind the app, a page whose tables are not in it yet stays out of the list.
  return NAV.map((s) => ({ key: s.key, label: s.label, icon: s.icon, items: s.items(v).filter((i) => i.show(v) && isLive(i.to)) })).filter((s) => s.items.length > 0);
}

/** Where a person lands: their dashboard if they have one, otherwise their own work. */
export function homeFor(v: View): string {
  const nav = visibleNav(v);
  const dash = nav.find((s) => s.key === 'dashboard');
  if (dash) {
    // My dashboard is home for whoever does work on a board or leads a team that does. Someone with
    // another dashboard and no work of their own in hand (who looks after everybody's, or whose desk
    // is not on a board) lands on that one instead.
    const other = dash.items.find((i) => i.to !== '/dashboard/me');
    const mine = dash.items.length > 0 && dash.items[0].to === '/dashboard/me';
    if (mine && other && v.scope('tasks.view') !== 'team' && !v.tasks.some((t) => !t.completedAt && !t.cancelledAt && (responsibleId(t, v.kindOf(t.stageId)) === v.me || t.helperIds.includes(v.me)))) return other.to;
    return dash.items[0].to;
  }
  const work = nav.find((s) => s.key === 'projects');
  if (work) {
    // Someone who looks after everybody's work and has no dashboard to land on starts at the boards, not at an empty "my work".
    const boards = work.items.find((i) => i.to === '/projects');
    if (boards && v.scope('tasks.view') === 'all' && !v.tasks.some((t) => !t.completedAt && !t.cancelledAt && responsibleId(t, v.kindOf(t.stageId)) === v.me)) return boards.to;
    return work.items[0].to;
  }
  return nav[0]?.items[0].to ?? (isLive('/hr/people') ? '/hr/people' : '/projects');
}

/** May this person open this path? Used by the route guard. Paths outside the list (drawers, detail pages) follow their section. */
export function canOpen(v: View, pathname: string): boolean {
  if (!isLive(pathname)) return false;
  const items = NAV.flatMap((s) => s.items(v));
  // Longest matching prefix wins, so /clients/invoices/123 follows Invoices, not All clients.
  const hit = items.filter((i) => pathname === i.to || pathname.startsWith(`${i.to}/`)).sort((a, b) => b.to.length - a.to.length)[0];
  if (hit) return hit.show(v);
  return true;
}
