/**
 * What the HR pages share: how a team, a seat and a day are put into words, the people a
 * viewer may pick from, and the export.
 *
 * Nothing here decides anything. A day's status comes from `attendanceDays`, a balance from
 * `leaveBalances`, and who may see what from `@/domain/access`; this file only words them.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { View } from '@/data';
import { attendanceDays } from '@/data/select';
import { canSeeAttendance } from '@/domain/access';
import { STATUS_LABEL, type DayRecord } from '@/domain/attendance';
import type { ID, ISODate, Member, Shift, TS } from '@/domain/types';
import { fmtDate, fmtDuration, fmtTime, WEEKDAYS, WEEKDAYS_SHORT } from '@/lib/dates';
import { downloadCSV, sortBy, toCSV } from '@/lib/util';
import { fmtClock } from '@/lib/when';
import { Pill, toast, Who, type ComboOption, type PillTone } from '@/ui';

// ---------------------------------------------------------------- a seat

export type Employment = Member['hr']['employment'];

export const EMPLOYMENT: Record<Employment, string> = { full_time: 'Full time', part_time: 'Part time', contract: 'Contract', intern: 'Intern' };
export const EMPLOYMENT_OPTIONS = (Object.keys(EMPLOYMENT) as Employment[]).map((value) => ({ value, label: EMPLOYMENT[value] }));

export const SEAT: Record<Member['status'], { label: string; tone: PillTone }> = {
  active: { label: 'Active', tone: 'ok' },
  invited: { label: 'Invited', tone: 'warn' },
  deactivated: { label: 'Left', tone: 'neutral' },
};

/** "Posters, Design" or "Sales": the boards a person works on, then their desk. */
export function teamOf(v: View, m: Member): string {
  const names = m.boardIds.map((id) => v.board(id)?.name ?? '').filter((n) => n !== '');
  if (m.desk) names.push(m.desk);
  return names.join(', ');
}

/** A `team` filter is a board (by id or by its slug) or a desk's name. Returns the value the picker uses. */
export function resolveTeam(v: View, team: string): string {
  if (!team) return '';
  const t = team.toLowerCase();
  const board = v.boards.find((b) => b.id === team || b.slug === t);
  if (board) return board.id;
  const desk = v.members.find((m) => m.desk != null && m.desk.toLowerCase() === t)?.desk;
  return desk ?? team;
}

export function inTeam(m: Member, team: string): boolean {
  if (!team) return true;
  return m.boardIds.includes(team) || (m.desk != null && m.desk.toLowerCase() === team.toLowerCase());
}

export function teamOptions(v: View): ComboOption[] {
  const desks = new Set<string>();
  for (const m of v.members) if (m.desk) desks.add(m.desk);
  return [...v.activeBoards.map((b): ComboOption => ({ value: b.id, label: b.name, dot: b.color })), ...[...desks].sort().map((d): ComboOption => ({ value: d, label: d, sub: 'Desk' }))];
}

/** Two people are on the same team when they share a board, a desk or a manager. */
export function sameTeam(a: Member, b: Member): boolean {
  if (a.userId === b.userId) return false;
  if (a.desk != null && a.desk === b.desk) return true;
  if (a.managerId != null && (a.managerId === b.managerId || a.managerId === b.userId)) return true;
  if (b.managerId != null && b.managerId === a.userId) return true;
  return a.boardIds.some((id) => b.boardIds.includes(id));
}

/** Active people as picker options, by name. */
export function peopleOptions(v: View, members: Member[] = v.activeMembers): ComboOption[] {
  return sortBy(members, (m) => v.name(m.userId)).map((m) => ({ value: m.userId, label: v.name(m.userId), sub: m.title, tone: v.user(m.userId)?.tone, avatar: true }));
}

export function byName(v: View, members: Member[]): Member[] {
  return sortBy(members, (m) => v.name(m.userId));
}

/** A person's name and title, as a link to their page. */
export function PersonLink({ v, userId, sub }: { v: View; userId: ID; sub?: ReactNode }) {
  const p = v.person(userId);
  if (!p) return <Who name={null} empty="Nobody" />;
  return (
    <Link to={`/hr/people/${userId}`} className="block min-w-0 rounded-[8px] hover:opacity-80" aria-label={p.name}>
      <Who name={p.name} tone={p.tone} sub={sub === undefined ? p.title : sub} />
    </Link>
  );
}

// ---------------------------------------------------------------- numbers of days

/** 1 → "1", 2.5 → "2.5". */
export function num(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** "1 day", "2.5 days", "Half a day". */
export function daysWord(n: number): string {
  if (n === 0.5) return 'half a day';
  return `${num(n)} ${n === 1 ? 'day' : 'days'}`;
}

/** "9 Dec 2026" or "9 Dec 2026 to 11 Dec 2026", with the half named. */
export function spanWords(r: { from: ISODate; to: ISODate; half?: 'first' | 'second' | null }): string {
  if (r.half) return `${fmtDate(r.from)}, ${r.half === 'first' ? 'first half' : 'second half'}`;
  return r.from === r.to ? fmtDate(r.from) : `${fmtDate(r.from)} to ${fmtDate(r.to)}`;
}

// ---------------------------------------------------------------- a shift

/** "Day shift · Mon to Fri 9:30 AM – 6:30 PM, Sat 9:30 AM – 2:00 PM". */
export function shiftWords(shift: Shift | null): string {
  if (!shift) return 'No shift set';
  const groups: Array<{ from: number; to: number; text: string }> = [];
  // Monday first, so a week reads the way it is worked.
  for (const wd of [1, 2, 3, 4, 5, 6, 0]) {
    const d = shift.days[wd];
    if (!d) continue;
    const text = `${fmtTime(d.start)} – ${fmtTime(d.end)}`;
    const last = groups[groups.length - 1];
    if (last && last.text === text && (last.to + 1) % 7 === wd) last.to = wd;
    else groups.push({ from: wd, to: wd, text });
  }
  if (groups.length === 0) return `${shift.name} · no working days`;
  return `${shift.name} · ${groups.map((g) => `${g.from === g.to ? WEEKDAYS_SHORT[g.from] : `${WEEKDAYS_SHORT[g.from]} to ${WEEKDAYS_SHORT[g.to]}`} ${g.text}`).join(', ')}`;
}

export function weeklyOffWords(shift: Shift | null): string {
  if (!shift) return '';
  const offs = [1, 2, 3, 4, 5, 6, 0].filter((wd) => !shift.days[wd]).map((wd) => WEEKDAYS[wd]);
  return offs.length ? offs.join(' and ') : 'none';
}

// ---------------------------------------------------------------- a day

export interface DayWords {
  /** The status in a word or two. Empty for a working day that has not come yet. */
  label: string;
  tone: PillTone;
  /** What else is true of the day: late by how much, no check-out, where from. */
  notes: string[];
}

/** How far outside the office a check-in was, in words. */
export function distanceWords(m: number): string {
  return m >= 1000 ? `${num(Math.round(m / 100) / 10)} km from the office` : `${Math.round(m)} m from the office`;
}

/** A day's status and its flags, in words. The record decides; this only says it. */
export function dayWords(d: DayRecord, m: Pick<Member, 'joinedOn' | 'leftOn'>): DayWords {
  const notes: string[] = [];
  if (d.status === 'na') {
    if (d.date < m.joinedOn) return { label: 'Before joining', tone: 'neutral', notes };
    if (m.leftOn && d.date > m.leftOn) return { label: 'After the last day', tone: 'neutral', notes };
    // Employed, and still not a day that counts: it is before the workspace began counting attendance.
    return { label: 'Not counted', tone: 'neutral', notes: ['Before attendance was counted here'] };
  }
  if (d.late) notes.push(`Late by ${fmtDuration(d.lateMin)}`);
  if (d.missedOut) notes.push('No check-out');
  if (d.away) notes.push('Outside the office');
  if (d.mode === 'home') notes.push('From home');
  if (d.regularised) notes.push('Corrected');
  if (d.extraDay) return { label: d.holiday ? 'Worked on a holiday' : 'Worked on a weekly off', tone: 'pur', notes };
  switch (d.status) {
    case 'present':
      return { label: STATUS_LABEL.present, tone: d.late || d.missedOut ? 'warn' : 'ok', notes };
    case 'half_day':
      return { label: STATUS_LABEL.half_day, tone: 'warn', notes };
    case 'absent':
      return { label: STATUS_LABEL.absent, tone: 'bad', notes };
    case 'leave':
      return { label: STATUS_LABEL.leave, tone: 'info', notes: d.leave ? [d.leave.name, ...notes] : notes };
    case 'half_leave':
      return { label: STATUS_LABEL.half_leave, tone: 'info', notes: [...(d.leave ? [`${d.leave.name}, ${d.leave.half === 'first' ? 'first half' : 'second half'}`] : []), ...(d.absentDays > 0 ? ['Other half absent'] : []), ...notes] };
    case 'holiday':
      return { label: STATUS_LABEL.holiday, tone: 'pur', notes: d.holiday ? [d.holiday] : notes };
    case 'off':
      return { label: STATUS_LABEL.off, tone: 'neutral', notes };
    case 'pending':
      return { label: STATUS_LABEL.pending, tone: 'neutral', notes: d.leave ? [`Half-day leave, ${d.leave.half === 'first' ? 'first half' : 'second half'}`] : notes };
    default:
      return { label: d.leave ? 'Half-day leave booked' : '', tone: 'info', notes };
  }
}

export function DayPill({ day, member }: { day: DayRecord; member: Pick<Member, 'joinedOn' | 'leftOn'> }) {
  const w = dayWords(day, member);
  if (!w.label) return null;
  return <Pill tone={w.tone}>{w.label}</Pill>;
}

export interface TodayWords {
  label: string;
  tone: PillTone;
  /** For sorting and counting: is the person at work, away, or neither known. */
  kind: 'in' | 'out' | 'not_in' | 'away' | 'off' | 'unknown';
}

/**
 * Where a person is today. Who is on leave is open to everyone; whether someone has checked
 * in is said only to a viewer who may see that person's attendance.
 */
export function todayWords(v: View, m: Member, now: TS): TodayWords | null {
  if (m.status !== 'active') return null;
  if (m.joinedOn > v.today) return { label: `Joins ${fmtDate(m.joinedOn)}`, tone: 'neutral', kind: 'unknown' };
  const share = v.away.get(m.userId)?.get(v.today) ?? 0;
  if (!canSeeAttendance(v.access, m.userId)) {
    if (share >= 1) return { label: 'On leave', tone: 'info', kind: 'away' };
    if (share > 0) return { label: 'Half-day leave', tone: 'info', kind: 'away' };
    return null;
  }
  const d = attendanceDays(v, m.userId, v.today, v.today, now)[0];
  if (!d) return null;
  if (d.inAt) {
    const home = d.mode === 'home' ? ', from home' : '';
    if (d.outAt) return { label: `Checked out ${fmtClock(d.outAt, v.tz)}`, tone: 'neutral', kind: 'out' };
    return { label: `In since ${fmtClock(d.inAt, v.tz)}${home}${d.late ? `, late by ${fmtDuration(d.lateMin)}` : ''}`, tone: d.late ? 'warn' : 'ok', kind: 'in' };
  }
  if (d.status === 'leave' || share >= 1) return { label: 'On leave', tone: 'info', kind: 'away' };
  if (d.status === 'holiday') return { label: 'Holiday', tone: 'pur', kind: 'off' };
  if (d.status === 'off') return { label: 'Weekly off', tone: 'neutral', kind: 'off' };
  if (d.leave || share > 0) return { label: 'Half-day leave, not in yet', tone: 'info', kind: 'away' };
  return { label: 'Not in yet', tone: 'neutral', kind: 'not_in' };
}

// ---------------------------------------------------------------- export

export type CsvRow = Record<string, string | number | null | undefined>;

/** Save rows as a CSV file and say so. The caller has already checked `data.export`. */
export function exportCsv(filename: string, rows: CsvRow[], columns: string[]): void {
  downloadCSV(filename, toCSV(rows, columns));
  toast.success(`Exported ${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`);
}

/** Where a browser has no position to give, or the person says no, the mark simply has no place on it. */
export function whereAmI(): Promise<{ lat: number | null; lng: number | null }> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve({ lat: null, lng: null });
    const timer = window.setTimeout(() => resolve({ lat: null, lng: null }), 4000);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        window.clearTimeout(timer);
        resolve({ lat: p.coords.latitude, lng: p.coords.longitude });
      },
      () => {
        window.clearTimeout(timer);
        resolve({ lat: null, lng: null });
      },
      { timeout: 3500, maximumAge: 60_000 },
    );
  });
}
