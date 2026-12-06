/**
 * The Work dashboard's counting: where every open task stands and who has it, what is
 * overdue, and how far each client's month has got. Counted from the tasks this person may
 * open, with the same readings the task lists use (`taskInfo`, `responsibleId`), so a figure
 * and the list it opens agree. The clients' months come from `agencyMonth`, as everywhere.
 */
import type { View } from '@/data';
import { agencyMonth, taskInfo, type AgencyMonth, type ClientMonth, type TaskInfo } from '@/data/select';
import { isOpen } from '@/domain/months';
import { responsibleId } from '@/domain/tasks';
import type { ID, MonthKey, StageKind, Task } from '@/domain/types';
import { addDays, diffDays, monthOfTs } from '@/lib/dates';
import { sortBy } from '@/lib/util';

export type OpenKind = Exclude<StageKind, 'done'>;
export const OPEN_KINDS: OpenKind[] = ['todo', 'active', 'review', 'client', 'scheduled'];
/** How far ahead "due soon" looks, today included: the same week the task lists call "Coming up". */
export const SOON_DAYS = 7;

export interface StageRow {
  /** A person's id, a role's id, or '' for work that is nobody's yet. */
  key: string;
  name: string;
  /** A person's role, or how many people a role's row adds up. */
  sub: string;
  userId: ID | null;
  /** Where the row sorts: by role, then by name; nobody last. */
  order: number;
  counts: Record<OpenKind, number>;
  open: number;
  late: number;
  /** Finished during the month. */
  done: number;
}

export interface WorkDash {
  month: MonthKey;
  open: number;
  late: number;
  soon: number;
  unassigned: number;
  done: number;
  byKind: Record<OpenKind, number>;
  people: StageRow[];
  roles: StageRow[];
  total: StageRow;
  /** The overdue work, the longest overdue first. */
  overdue: TaskInfo[];
  am: AgencyMonth;
  /** Each client's month, the one furthest behind first. */
  clients: ClientMonth[];
}

const zero = (): Record<OpenKind, number> => ({ todo: 0, active: 0, review: 0, client: 0, scheduled: 0 });
const blank = (key: string, name: string, sub: string, userId: ID | null, order: number): StageRow => ({ key, name, sub, userId, order, counts: zero(), open: 0, late: 0, done: 0 });

/** Who made a deliverable: the owner of its main work stage, else of its first owned step. */
function makerOf(v: View, t: Task): ID | null {
  return t.steps.find((s) => s.userId && v.stage(s.stageId)?.main)?.userId ?? t.steps.find((s) => s.userId)?.userId ?? null;
}

/**
 * Whose a task is on this dashboard: whoever's turn it is now; for work that is scheduled or
 * finished, where it is nobody's turn, whoever made it. Null when nobody is on it at all.
 */
export function holderOf(v: View, t: Task): ID | null {
  const kind = v.kindOf(t.stageId);
  if (isOpen(t) && kind !== 'scheduled') return responsibleId(t, kind);
  return makerOf(v, t);
}

export function workDash(v: View, month: MonthKey = v.month): WorkDash {
  const people = new Map<string, StageRow>();
  const roles = new Map<string, StageRow>();
  const total = blank('all', 'Everyone', '', null, 0);
  const byKind = zero();
  const rolePeople = new Map<string, Set<string>>();

  const rowsFor = (userId: ID | null): StageRow[] => {
    const m = userId ? v.member(userId) : undefined;
    const role = m ? v.role(m.roleId) : undefined;
    const pKey = m ? m.userId : '';
    let p = people.get(pKey);
    if (!p) people.set(pKey, (p = m ? blank(pKey, v.name(m.userId), role?.name ?? '', m.userId, (role?.position ?? 98) * 1000) : blank('', 'Nobody yet', 'Someone’s turn, and nobody to do it', null, 99_000)));
    const rKey = role?.id ?? '';
    let r = roles.get(rKey);
    if (!r) roles.set(rKey, (r = role ? blank(rKey, role.name, '', null, role.position) : blank('', 'Nobody yet', 'Work with no person on it', null, 99)));
    if (m) {
      const set = rolePeople.get(rKey) ?? new Set<string>();
      set.add(m.userId);
      rolePeople.set(rKey, set);
    }
    return [p, r, total];
  };

  const overdue: TaskInfo[] = [];
  let soon = 0;
  let unassigned = 0;
  const soonEnd = addDays(v.today, SOON_DAYS - 1);
  for (const t of v.tasks) {
    if (t.cancelledAt) continue;
    if (t.completedAt) {
      if (monthOfTs(t.completedAt, v.tz) !== month) continue;
      for (const row of rowsFor(holderOf(v, t))) row.done++;
      continue;
    }
    const info = taskInfo(v, t);
    const kind = (info.kind && info.kind !== 'done' ? info.kind : 'todo') as OpenKind;
    byKind[kind]++;
    if (info.unassigned) unassigned++;
    if (info.late) overdue.push(info);
    else if (kind !== 'scheduled' && t.dueOn >= v.today && t.dueOn <= soonEnd) soon++;
    for (const row of rowsFor(holderOf(v, t))) {
      row.counts[kind]++;
      row.open++;
      if (info.late) row.late++;
    }
  }
  for (const [key, set] of rolePeople) {
    const r = roles.get(key);
    if (r && key) r.sub = set.size === 1 ? '1 person' : `${set.size} people`;
  }

  const am = agencyMonth(v, month);
  const behind = (m: ClientMonth) => (m.book.planned > 0 ? m.book.delivered / m.book.planned : 2);
  return {
    month,
    open: total.open,
    late: overdue.length,
    soon,
    unassigned,
    done: total.done,
    byKind,
    people: sortBy([...people.values()], (r) => r.order, (r) => r.name),
    roles: sortBy([...roles.values()], (r) => r.order, (r) => r.name),
    total,
    overdue: sortBy(overdue, { by: (i) => diffDays(v.today, i.task.dueOn), desc: true }, (i) => i.task.title),
    am,
    clients: sortBy(am.clients.filter((m) => m.book.planned > 0), behind, (m) => m.client.name),
  };
}
