/**
 * My dashboard's counting: what is in a person's own hands, what the rest of their team has,
 * what is overdue, and how far the clients' deliverables have got, each read two ways: the
 * person's own, and their team's. "Team" is everything else this person may open, which is
 * what their boards and their role already decide; nothing here widens it.
 */
import type { View } from '@/data';
import { agencyMonth, taskInfo, type TaskInfo } from '@/data/select';
import { isOpen, monthElapsed } from '@/domain/months';
import { leftWith, peopleOn, responsibleId } from '@/domain/tasks';
import type { ID, MonthKey, Task } from '@/domain/types';
import { diffDays } from '@/lib/dates';
import { sortBy } from '@/lib/util';

export type Of = 'mine' | 'team';

export interface ClientLine {
  clientId: ID;
  name: string;
  planned: number;
  delivered: number;
  /** Planned, not delivered and not dropped. */
  open: number;
}

export interface MyDash {
  month: MonthKey;
  /** Share of the month gone, 0 to 1: where an even pace would be. */
  elapsed: number;
  /** Open work that is this person's turn, that they help on, or that waits in a stage nobody is on after they did their part. Late first, then by due date. */
  pending: TaskInfo[];
  /** Every other open task they may open. */
  team: TaskInfo[];
  /** Does this person see anybody's work but their own? */
  hasTeam: boolean;
  overdue: Record<Of, TaskInfo[]>;
  /** The month's deliverables by client: the ones this person is on, and each client's whole month. */
  clients: Record<Of, ClientLine[]>;
}

const byUrgency = (v: View) => [{ by: (i: TaskInfo) => diffDays(v.today, i.task.dueOn), desc: true as const }, (i: TaskInfo) => i.task.title] as const;

/** Is this open task in the person's hands: their turn now, one they help on, or one they moved on to a stage nobody is on yet. */
export function inMyHands(v: View, t: Task): boolean {
  const kind = v.kindOf(t.stageId);
  return responsibleId(t, kind) === v.me || t.helperIds.includes(v.me) || leftWith(t, kind) === v.me;
}

/** Who an open task is with: whoever's turn it is, or whoever moved it on to a stage nobody is on yet. Null when nobody has worked on it. */
export function withWhom(i: TaskInfo): ID | null {
  return i.responsible?.id ?? leftWith(i.task, i.kind);
}

export function myDash(v: View, month: MonthKey = v.month): MyDash {
  const pending: TaskInfo[] = [];
  const team: TaskInfo[] = [];
  const mineByClient = new Map<ID, ClientLine>();
  for (const t of v.tasks) {
    // The month's deliverables this person is on, finished or not.
    if (t.clientId && t.workMonth === month && t.origin === 'plan' && !t.cancelledAt && peopleOn(t).includes(v.me)) {
      let line = mineByClient.get(t.clientId);
      if (!line) mineByClient.set(t.clientId, (line = { clientId: t.clientId, name: v.clientLabel(t.clientId)?.name ?? 'A client', planned: 0, delivered: 0, open: 0 }));
      line.planned++;
      if (t.completedAt) line.delivered++;
      else line.open++;
    }
    if (!isOpen(t)) continue;
    (inMyHands(v, t) ? pending : team).push(taskInfo(v, t));
  }
  const [late, title] = byUrgency(v);
  const sorted = (list: TaskInfo[]) => sortBy(list, late, title);
  const behind = (c: ClientLine) => (c.planned > 0 ? c.delivered / c.planned : 2);
  const whole = agencyMonth(v, month)
    .clients.filter((m) => m.book.planned > 0)
    .map((m): ClientLine => ({ clientId: m.client.id, name: m.client.name, planned: m.book.planned, delivered: m.book.delivered, open: m.book.inProgress + m.book.notStarted }));
  return {
    month,
    elapsed: monthElapsed(month, v.today),
    pending: sorted(pending),
    team: sorted(team),
    hasTeam: v.scope('tasks.view') !== 'own' && v.scope('tasks.view') !== 'none',
    overdue: { mine: sorted(pending.filter((i) => i.late)), team: sorted(team.filter((i) => i.late)) },
    clients: { mine: sortBy([...mineByClient.values()], behind, (c) => c.name), team: sortBy(whole, behind, (c) => c.name) },
  };
}
