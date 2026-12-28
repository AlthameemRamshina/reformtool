/**
 * What the Work reports page reads, worked out from the View alone.
 *
 * Address parameters: `who` (`team` or `mine`), `day` (the day being written), `range` (a
 * preset that keeps moving with today) or `from`/`to`, `by` (`day`, `week`, `month`),
 * `role` and `person` (the team list's filters) and `open` (`<userId>~<date>`: the report on show).
 */
import type { View } from '@/data';
import { canSeeReports, mayLogTime } from '@/domain/access';
import { GRAINS, reportDays, type Grain, type ReportDay } from '@/domain/reports';
import { responsibleId } from '@/domain/tasks';
import type { ID, ISODate, Member, Task } from '@/domain/types';
import { addDays, dateOfTs, isISODate, presetRange, type DateRange, type RangePreset, type TS } from '@/lib/dates';
import { sortBy } from '@/lib/util';
import type { ComboOption } from '@/ui';

export const REPORT_PRESETS: RangePreset[] = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'last_3_months', 'last_6_months'];

export interface RangeChoice extends DateRange {
  preset?: RangePreset;
}

/** The period on show: `range=` (a preset), or `from`/`to`, or the default when neither is set. */
export function readRange(get: (name: string) => string, today: ISODate, fallback: RangePreset): RangeChoice {
  const preset = get('range') as RangePreset;
  if (preset && REPORT_PRESETS.includes(preset)) return { ...presetRange(preset, today), preset };
  const from = get('from');
  const to = get('to');
  if (isISODate(from) && isISODate(to) && from <= to) return { from, to };
  return { ...presetRange(fallback, today), preset: fallback };
}

/** How a chosen period is written to the address. The default writes nothing. */
export function rangePatch(value: RangeChoice, fallback: RangePreset): { range: string | null; from: string | null; to: string | null } {
  if (value.preset) return { range: value.preset === fallback ? null : value.preset, from: null, to: null };
  return { range: null, from: value.from, to: value.to };
}

export function readGrain(raw: string): Grain {
  return (GRAINS as string[]).includes(raw) ? (raw as Grain) : 'day';
}

// ---------------------------------------------------------------- who writes, who reads

/** Does this person hand in a daily report? Everyone at work here does, except the owner, who reads them. */
export function filesReports(v: View, m: Member | undefined): boolean {
  return m != null && m.status === 'active' && v.role(m.roleId)?.system !== 'owner';
}

/** The people, other than the viewer, whose handed-in reports the viewer reads. Role order, then name. */
export function readablePeople(v: View): Member[] {
  const list = v.members.filter((m) => m.userId !== v.me && m.status !== 'invited' && v.role(m.roleId)?.system !== 'owner' && canSeeReports(v.access, m));
  return sortBy(list, (m) => v.role(m.roleId)?.position ?? 99, (m) => v.name(m.userId));
}

/** Does every report in the workspace reach this person, or only part of it? */
export function readsEveryone(v: View): boolean {
  return v.scope('time.view') === 'all';
}

/**
 * Of the people whose reports the viewer reads: who was at work on a day and so owes a report
 * for it. A weekly off, a holiday, a full day of approved leave and a day before they joined
 * owe nothing. A day still to come owes nothing either.
 */
export function expectedOn(v: View, people: Member[], date: ISODate): Member[] {
  if (date > v.today) return [];
  return people.filter((m) => m.status === 'active' && m.joinedOn <= date && v.isWorkingFor(m.userId)(date) && (v.away.get(m.userId)?.get(date) ?? 0) < 1);
}

// ---------------------------------------------------------------- the days

/** The days in a range. With `now`, a timer that is running counts up to that moment. */
export function daysFor(v: View, range: DateRange, userIds?: ReadonlySet<ID>, now?: TS): ReportDay[] {
  return reportDays({ reports: v.workReports, logs: v.timeLogs, me: v.me, tz: v.tz, now, range, userIds });
}

/** The key that names one person's one day in the address. */
export const openKey = (userId: ID, date: ISODate): string => `${userId}~${date}`;
export function readOpen(raw: string): { userId: ID; date: ISODate } | null {
  const [userId, date] = raw.split('~');
  return userId && isISODate(date) ? { userId, date } : null;
}

// ---------------------------------------------------------------- the tasks a person can report time on

/**
 * The tasks offered when adding a line: what the person may log time on, theirs first. Open
 * work, and what was finished in the three weeks before the day being written. A task already
 * on the day comes last and says so: picking it again adds another stretch on it, for work
 * done in two sittings.
 */
export function taskChoices(v: View, date: ISODate, taken: ReadonlySet<ID>): ComboOption[] {
  const since = addDays(date, -21);
  const mine = (t: Task) => t.steps.some((s) => s.userId === v.me) || t.helperIds.includes(v.me);
  const list = v.tasks.filter((t) => !t.cancelledAt && mayLogTime(v.access, t) && (taken.has(t.id) || !t.completedAt || dateOfTs(t.completedAt, v.tz) >= since));
  const rank = (t: Task) => (taken.has(t.id) ? 4 : t.completedAt ? 3 : responsibleId(t, v.kindOf(t.stageId)) === v.me ? 0 : mine(t) ? 1 : 2);
  return sortBy(list, rank, (t) => t.dueOn, (t) => t.title).map((t) => taskOption(v, t, rank(t)));
}

const RANK_WORD = ['with you now', 'you are on it', '', 'finished', 'on this day already: adds another stretch'];

export function taskOption(v: View, t: Task, rank = 2): ComboOption {
  const client = v.clientLabel(t.clientId)?.name ?? 'Internal';
  const board = v.board(t.boardId);
  const stage = v.stage(t.stageId)?.name;
  return {
    value: t.id,
    label: t.title,
    sub: [client, board?.name, RANK_WORD[rank] || stage].filter(Boolean).join(' · '),
    dot: board?.color,
    keywords: [client, board?.name ?? '', t.type].join(' '),
  };
}

/** A line's task as words: its title and where it belongs, or that the viewer cannot open it. */
export function taskWords(v: View, taskId: ID): { task: Task | null; title: string; sub: string } {
  const task = v.tasks.find((t) => t.id === taskId) ?? null;
  if (!task) return { task: null, title: 'A task you cannot open', sub: 'It is on a board or a client outside what you can see.' };
  return { task, title: task.title, sub: [v.clientLabel(task.clientId)?.name ?? 'Internal', v.board(task.boardId)?.name].filter(Boolean).join(' · ') };
}
