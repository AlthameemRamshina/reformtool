/**
 * People: attendance, leave, the holiday calendar, records, hiring and expenses.
 */
import { canDecideLeave, canSeeAttendance, canSeeRecord } from '@/domain/access';
import { distanceM } from '@/domain/attendance';
import { isMonthDay } from '@/domain/calendar';
import { requestProblem } from '@/domain/leave';
import { adminBeyond, can as roleCan, permissionDef, scopeOf } from '@/domain/permissions';
import { isWorkingDay } from '@/domain/plans';
import type { Candidate, CandidateStage, CompanyDay, Currency, Expense, HHMM, ID, ISODate, LeaveRequest, Member, Opening } from '@/domain/types';
import { fmtDate, isISODate, minutesOf, tsOf } from '@/lib/dates';
import { isWebLink, newId, normalizePhone, slugify } from '@/lib/util';
import { act, asSystem, type Ctx, type UserCtx } from '../ctx';
import { currentSession } from '../session';
import { store } from '../store';
import { toneFor } from './clients';

/** "3 Dec 2026" or "3 Dec 2026 to 5 Dec 2026", for the text of a notification or an audit line. */
function spanText(from: ISODate, to: ISODate): string {
  return to !== from ? `${fmtDate(from)} to ${fmtDate(to)}` : fmtDate(from);
}

// ---------------------------------------------------------------- attendance

export const checkIn = (input: { mode: 'office' | 'home'; lat?: number | null; lng?: number | null; note?: string }) =>
  act((c: UserCtx) => {
    const m = c.s.member;
    if (c.today < m.joinedOn) c.invalid('Your joining date has not arrived yet.');
    if (c.all('attendance').some((a) => a.userId === c.me && a.date === c.today)) c.conflict('You have already checked in today.');
    const leave = c.all('leaveRequests').find((r) => r.userId === c.me && r.status === 'approved' && !r.half && r.from <= c.today && r.to >= c.today);
    if (leave) c.invalid('You are on approved leave today. Cancel the leave first if you are working.');
    const office = c.tenant.settings.office;
    const lat = input.lat ?? null;
    const lng = input.lng ?? null;
    const dist = office && lat != null && lng != null ? distanceM({ lat, lng }, office) : null;
    return c.add('attendance', { userId: c.me, date: c.today, mode: input.mode, in: { at: c.now, lat, lng, distanceM: dist }, out: null, note: (input.note ?? '').trim(), regularised: null });
  });

export const checkOut = (input: { lat?: number | null; lng?: number | null } = {}) =>
  act((c: UserCtx) => {
    const rec = c.all('attendance').find((a) => a.userId === c.me && a.date === c.today);
    if (!rec) c.invalid('You have not checked in today.');
    if (rec.out) c.conflict('You have already checked out today.');
    const office = c.tenant.settings.office;
    const lat = input.lat ?? null;
    const lng = input.lng ?? null;
    const dist = office && lat != null && lng != null ? distanceM({ lat, lng }, office) : null;
    return c.set('attendance', rec.id, { out: { at: c.now, lat, lng, distanceM: dist } });
  });

interface DayFix {
  userId: ID;
  date: ISODate;
  mode: 'office' | 'home';
  inTime: HHMM;
  outTime: HHMM | null;
  reason: string;
}

/** What makes a day's times ones that can be written: a real day of the person's time here, and an out after the in. */
function checkDayFix(c: UserCtx, input: DayFix): Member {
  const m = c.memberOf(input.userId);
  if (!m) c.invalid('That person is not in this workspace.');
  if (!isISODate(input.date) || input.date > c.today) c.invalid('Choose a day up to today.');
  if (input.date < m.joinedOn || (m.leftOn && input.date > m.leftOn)) c.invalid('That day is outside the person’s time here.');
  if (!/^\d\d:\d\d$/.test(input.inTime)) c.invalid('Enter the check-in time.');
  if (input.outTime != null && (!/^\d\d:\d\d$/.test(input.outTime) || minutesOf(input.outTime) <= minutesOf(input.inTime))) c.invalid('The check-out must be after the check-in.');
  if (!input.reason.trim()) c.invalid(input.userId === c.me ? 'Say what happened on that day.' : 'Say why the record is being corrected.');
  return m;
}

/** Write a day's times as a correction. The times recorded before are kept on the record, and the person is told. */
function writeDayFix(c: UserCtx, input: DayFix) {
  const inAt = tsOf(input.date, input.inTime, c.tz);
  const outAt = input.outTime ? tsOf(input.date, input.outTime, c.tz) : null;
  const existing = c.all('attendance').find((a) => a.userId === input.userId && a.date === input.date);
  const regularised = { by: c.me, at: c.now, reason: input.reason.trim(), previousIn: existing?.in.at ?? null, previousOut: existing?.out?.at ?? null };
  const row = existing
    ? c.set('attendance', existing.id, { mode: input.mode, in: { ...existing.in, at: inAt }, out: outAt ? { at: outAt, lat: existing.out?.lat ?? null, lng: existing.out?.lng ?? null, distanceM: existing.out?.distanceM ?? null } : null, regularised })
    : c.add('attendance', { userId: input.userId, date: input.date, mode: input.mode, in: { at: inAt, lat: null, lng: null, distanceM: null }, out: outAt ? { at: outAt, lat: null, lng: null, distanceM: null } : null, note: '', regularised });
  c.audit('attendance', row.id, 'regularised', `Corrected ${c.name(input.userId)}’s attendance for ${fmtDate(input.date)}: ${input.reason.trim()}`, existing, row);
  c.notify(input.userId, 'system', `Your attendance for ${fmtDate(input.date)} was corrected`, input.reason.trim(), '/hr/attendance');
  return row;
}

/** HR corrects a day: a missed check-out, a wrong time, or a day nobody marked. The old times are kept. */
export const regulariseAttendance = (input: DayFix) =>
  act((c: UserCtx) => {
    c.need('attendance.manage');
    c.check(canSeeAttendance(c.acc, input.userId));
    if (input.userId === c.me && c.s.role.system !== 'owner') c.forbid('Someone else has to correct your own attendance.');
    checkDayFix(c, input);
    return writeDayFix(c, input);
  });

/** Everyone who corrects attendance and sees this person's: the people a request for a correction goes to. */
function correctorsOf(c: Ctx, userId: ID): ID[] {
  const subject = c.memberOf(userId);
  return c
    .all('members')
    .filter((x) => x.status === 'active' && x.userId !== userId)
    .filter((x) => {
      const r = c.accessOf(x);
      if (!r || !roleCan(r, 'attendance.manage')) return false;
      const lv = scopeOf(r, 'attendance.view');
      return lv === 'all' || (lv === 'team' && subject?.managerId === x.userId);
    })
    .map((x) => x.userId);
}

/**
 * Ask for a day of one's own attendance to be put right. Nothing about the day changes until
 * someone who corrects attendance approves it. One request waits per day.
 */
export const requestCorrection = (input: Omit<DayFix, 'userId'>) =>
  act((c: UserCtx) => {
    const fix = { ...input, userId: c.me };
    checkDayFix(c, fix);
    if (c.all('corrections').some((r) => r.userId === c.me && r.date === input.date && r.status === 'pending')) c.conflict('You have already asked for this day to be corrected. It is waiting for an answer.');
    const row = c.add('corrections', { userId: c.me, date: input.date, mode: input.mode, inTime: input.inTime, outTime: input.outTime, reason: input.reason.trim(), status: 'pending', decidedBy: null, decidedAt: null, decisionNote: '', createdAt: c.now });
    for (const a of correctorsOf(c, c.me)) c.notify(a, 'system', `${c.name(c.me)} asked for an attendance correction`, `${fmtDate(input.date)}: ${input.reason.trim()}`, '/hr/attendance?view=requests');
    return row;
  });

/** Approve a request, which writes the times asked for onto the day as a correction, or decline it with a reason. */
export const decideCorrection = (id: ID, decision: 'approved' | 'declined', note = '') =>
  act((c: UserCtx) => {
    c.need('attendance.manage');
    const req = c.get('corrections', id, 'correction request');
    c.check(canSeeAttendance(c.acc, req.userId));
    if (req.userId === c.me && c.s.role.system !== 'owner') c.forbid('Someone else has to decide a correction to your own attendance.');
    if (req.status !== 'pending') c.invalid(`This request is already ${req.status}.`);
    if (decision === 'declined' && !note.trim()) c.invalid('Say why it is declined.');
    if (decision === 'approved') {
      const fix: DayFix = { userId: req.userId, date: req.date, mode: req.mode, inTime: req.inTime, outTime: req.outTime, reason: `Asked for by ${c.name(req.userId)}: ${req.reason}` };
      checkDayFix(c, fix);
      writeDayFix(c, fix);
    } else {
      c.notify(req.userId, 'system', `Your correction for ${fmtDate(req.date)} was declined`, note.trim(), '/hr/attendance');
      c.audit('attendance', id, 'correction_declined', `Declined ${c.name(req.userId)}’s correction for ${fmtDate(req.date)}: ${note.trim()}`);
    }
    return c.set('corrections', id, { status: decision, decidedBy: c.me, decidedAt: c.now, decisionNote: note.trim() });
  });

/** Take back a request that nobody has answered yet. */
export const cancelCorrection = (id: ID) =>
  act((c: UserCtx) => {
    const req = c.get('corrections', id, 'correction request');
    c.check(req.userId === c.me, 'Only the person who asked can take a request back.');
    if (req.status !== 'pending') c.invalid(`This request is already ${req.status}.`);
    return c.set('corrections', id, { status: 'cancelled' });
  });

export const removeAttendance = (id: ID, reason: string) =>
  act((c: UserCtx) => {
    c.need('attendance.manage');
    const rec = c.get('attendance', id, 'attendance record');
    if (rec.userId === c.me && c.s.role.system !== 'owner') c.forbid('Someone else has to correct your own attendance.');
    if (!reason.trim()) c.invalid('Say why the record is being removed.');
    c.del('attendance', id);
    c.audit('attendance', id, 'removed', `Removed ${c.name(rec.userId)}’s attendance for ${fmtDate(rec.date)}: ${reason.trim()}`, rec);
  });

// ---------------------------------------------------------------- leave

/** Who is told about a request: the manager, or everyone who approves leave for the whole workspace. */
function approversOf(c: Ctx, userId: ID): ID[] {
  const m = c.memberOf(userId);
  if (m?.managerId && c.memberOf(m.managerId)?.status === 'active') return [m.managerId];
  return c
    .all('members')
    .filter((x) => x.status === 'active' && x.userId !== userId)
    .filter((x) => {
      const r = c.accessOf(x);
      return r != null && scopeOf(r, 'leave.approve') === 'all';
    })
    .map((x) => x.userId);
}

export const requestLeave = (input: { typeId: ID; from: ISODate; to: ISODate; half?: LeaveRequest['half']; reason: string; userId?: ID }) =>
  act((c: UserCtx) => {
    const userId = input.userId ?? c.me;
    if (userId !== c.me) c.need('people.manage', 'You can request leave for yourself.');
    const m = c.memberOf(userId);
    if (!m || m.status === 'deactivated') c.invalid('That person is not active in this workspace.');
    if (!isISODate(input.from) || !isISODate(input.to)) c.invalid('Choose the dates.');
    const cal = c.calFor(userId);
    const req = { userId, from: input.from, to: input.to, half: input.half ?? null };
    const problem = requestProblem(
      req,
      c.find('leaveTypes', input.typeId),
      c.all('leaveRequests'),
      (d) => isWorkingDay(d, cal),
      m.joinedOn,
    );
    if (problem) c.invalid(problem);
    if (!input.reason.trim()) c.invalid('Add a line about why.');
    const row = c.add('leaveRequests', { ...req, typeId: input.typeId, reason: input.reason.trim(), status: 'pending', decidedBy: null, decidedAt: null, decisionNote: '', createdAt: c.now });
    for (const a of approversOf(c, userId)) c.notify(a, 'leave', `${c.name(userId)} asked for leave`, `${spanText(input.from, input.to)}${row.half ? ' (half day)' : ''}`, '/hr/leave?tab=approvals');
    return row;
  });

export const decideLeave = (id: ID, decision: 'approved' | 'declined', note = '') =>
  act((c: UserCtx) => {
    const req = c.get('leaveRequests', id, 'leave request');
    c.check(canDecideLeave(c.acc, req.userId), req.userId === c.me ? 'Nobody decides their own leave.' : undefined);
    if (req.status !== 'pending') c.invalid(`This request is already ${req.status}.`);
    if (decision === 'declined' && !note.trim()) c.invalid('Say why it is declined.');
    const row = c.set('leaveRequests', id, { status: decision, decidedBy: c.me, decidedAt: c.now, decisionNote: note.trim() });
    c.audit('leave', id, decision, `${decision === 'approved' ? 'Approved' : 'Declined'} ${c.name(req.userId)}’s leave, ${spanText(req.from, req.to)}`);
    c.notify(req.userId, 'leave', `Your leave was ${decision}`, note.trim() || spanText(req.from, req.to), '/hr/leave');
    return row;
  });

export const cancelLeave = (id: ID) =>
  act((c: UserCtx) => {
    const req = c.get('leaveRequests', id, 'leave request');
    if (req.status !== 'pending' && req.status !== 'approved') c.invalid(`This request is already ${req.status}.`);
    const own = req.userId === c.me;
    const approver = canDecideLeave(c.acc, req.userId);
    // You can withdraw your own request until the leave begins; after that it takes an approver.
    if (!(approver || (own && (req.status === 'pending' || req.from > c.today)))) c.forbid(own ? 'This leave has started. Ask whoever approved it to cancel it.' : undefined);
    const row = c.set('leaveRequests', id, { status: 'cancelled', decidedBy: own ? req.decidedBy : c.me, decidedAt: own ? req.decidedAt : c.now });
    c.audit('leave', id, 'cancelled', `Cancelled ${c.name(req.userId)}’s leave, ${spanText(req.from, req.to)}`);
    if (!own) c.notify(req.userId, 'leave', 'Your leave was cancelled', spanText(req.from, req.to), '/hr/leave');
    return row;
  });

export const adjustLeave = (input: { userId: ID; typeId: ID; on: ISODate; days: number; reason: string }) =>
  act((c: UserCtx) => {
    c.need('people.manage');
    if (!c.memberOf(input.userId)) c.invalid('That person is not in this workspace.');
    c.get('leaveTypes', input.typeId, 'leave type');
    if (!isISODate(input.on)) c.invalid('Choose a date inside the leave year.');
    if (!Number.isFinite(input.days) || input.days === 0 || Math.abs(input.days) > 365 || (input.days * 2) % 1 !== 0) c.invalid('Enter days in halves, more or less than zero.');
    if (!input.reason.trim()) c.invalid('Say what the adjustment is for.');
    const row = c.add('leaveAdjustments', { userId: input.userId, typeId: input.typeId, on: input.on, days: input.days, reason: input.reason.trim(), by: c.me, at: c.now });
    c.audit('leave', row.id, 'adjusted', `Adjusted ${c.name(input.userId)}’s leave by ${input.days} day${Math.abs(input.days) === 1 ? '' : 's'}: ${input.reason.trim()}`);
    return row;
  });

export const removeLeaveAdjustment = (id: ID) =>
  act((c: UserCtx) => {
    c.need('people.manage');
    const row = c.get('leaveAdjustments', id, 'adjustment');
    c.del('leaveAdjustments', id);
    c.audit('leave', id, 'adjustment_removed', `Removed a leave adjustment of ${row.days} for ${c.name(row.userId)}`);
  });

// ---------------------------------------------------------------- holidays

export const saveHoliday = (input: { id?: ID; date: ISODate; name: string }) =>
  act((c: UserCtx) => {
    c.need('settings.hr');
    if (!isISODate(input.date)) c.invalid('Choose the date.');
    if (!input.name.trim()) c.invalid('Name the holiday.');
    const clash = c.all('holidays').find((h) => h.date === input.date && h.id !== input.id);
    if (clash) c.conflict(`${clash.name} is already on that date.`);
    const row = input.id ? c.set('holidays', input.id, { date: input.date, name: input.name.trim() }) : c.add('holidays', { date: input.date, name: input.name.trim() });
    c.audit('settings', row.id, input.id ? 'holiday_edited' : 'holiday_added', `Holiday ${row.name} on ${row.date}`);
    return row;
  });

export const removeHoliday = (id: ID) =>
  act((c: UserCtx) => {
    c.need('settings.hr');
    const row = c.get('holidays', id, 'holiday');
    c.del('holidays', id);
    c.audit('settings', id, 'holiday_removed', `Removed holiday ${row.name} on ${row.date}`);
  });

// ---------------------------------------------------------------- company days

export interface CompanyDayInput {
  id?: ID;
  kind: CompanyDay['kind'];
  name: string;
  date: ISODate;
  yearly?: boolean;
  note?: string;
}

/** A date the company keeps that is not a holiday: its birthday, an annual day, an outing. It changes no working day. */
export const saveCompanyDay = (input: CompanyDayInput) =>
  act((c: UserCtx) => {
    c.need('settings.hr');
    if (input.kind !== 'birthday' && input.kind !== 'event') c.invalid('Say whether this is the company’s birthday or another day.');
    if (!isISODate(input.date)) c.invalid('Choose the date.');
    const name = input.name.trim();
    if (!name) c.invalid('Name the day.');
    if (name.length > 80) c.invalid('Keep the name to 80 characters.');
    // A company is founded once, and its birthday is on that day every year.
    if (input.kind === 'birthday') {
      if (input.date > c.today) c.invalid('The company’s birthday is the day it was founded, so it cannot be in the future.');
      const other = c.all('companyDays').find((d) => d.kind === 'birthday' && d.id !== input.id);
      if (other) c.conflict(`${other.name} is already set as the company’s birthday. Change that one.`);
    }
    const yearly = input.kind === 'birthday' ? true : !!input.yearly;
    const twin = c.all('companyDays').find((d) => d.id !== input.id && d.date === input.date && d.name.toLowerCase() === name.toLowerCase());
    if (twin) c.conflict(`${twin.name} is already on that date.`);
    const fields = { kind: input.kind, name, date: input.date, yearly, note: (input.note ?? '').trim() };
    const row = input.id ? c.set('companyDays', input.id, fields) : c.add('companyDays', { ...fields, createdAt: c.now, createdBy: c.me });
    c.audit('settings', row.id, input.id ? 'company_day_edited' : 'company_day_added', `${row.kind === 'birthday' ? 'Company birthday' : 'Company day'} ${row.name} on ${row.date}${row.yearly ? ', every year' : ''}`);
    return row;
  });

export const removeCompanyDay = (id: ID) =>
  act((c: UserCtx) => {
    c.need('settings.hr');
    const row = c.get('companyDays', id, 'company day');
    c.del('companyDays', id);
    c.audit('settings', id, 'company_day_removed', `Removed company day ${row.name} on ${row.date}`);
  });

// ---------------------------------------------------------------- people

export interface PersonInput {
  name: string;
  email: string;
  roleId: ID;
  title: string;
  boardIds?: ID[];
  desk?: string | null;
  managerId?: ID | null;
  joinedOn: ISODate;
  shiftId?: ID | null;
  employment?: Member['hr']['employment'];
  phone?: string;
  employeeCode?: string;
}

/** The people who hold the owner role and can sign in. A workspace always keeps one. */
export function activeOwners(c: Ctx): Member[] {
  const ownerRoles = new Set(
    c
      .all('roles')
      .filter((r) => r.system === 'owner')
      .map((r) => r.id),
  );
  return c.all('members').filter((m) => m.status === 'active' && ownerRoles.has(m.roleId));
}

function checkPlace(c: UserCtx, input: { roleId?: ID; boardIds?: ID[]; managerId?: ID | null; shiftId?: ID | null }, selfId?: ID): void {
  if (input.roleId) {
    const role = c.get('roles', input.roleId, 'role');
    if (role.system === 'owner' && c.s.role.system !== 'owner') c.forbid('Only an owner can make someone an owner.');
    // Adding people is not handing out the running of the workspace: see adminBeyond.
    const over = adminBeyond(c.s.role, role);
    if (over) c.forbid(`${role.name} helps run the workspace (“${permissionDef(over).label}”) and your own role does not, so you cannot add someone to it.`);
  }
  for (const b of input.boardIds ?? []) if (c.get('boards', b, 'board').archivedAt) c.invalid('One of those boards is archived.');
  if (input.shiftId) c.get('shifts', input.shiftId, 'shift');
  if (input.managerId) {
    c.needPerson(input.managerId, 'manager');
    // Refuse a loop in the reporting line.
    let cur: ID | null | undefined = input.managerId;
    for (let i = 0; i < 30 && cur; i++) {
      if (cur === selfId) c.invalid('That would make someone their own manager, directly or up the line.');
      cur = c.memberOf(cur)?.managerId;
    }
  }
}

export const invitePerson = (input: PersonInput) =>
  act((c: UserCtx) => {
    c.need('people.manage');
    const name = input.name.trim();
    const email = input.email.trim().toLowerCase();
    if (!name) c.invalid('Enter the person’s name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) c.invalid('Enter a valid email address.');
    if (!isISODate(input.joinedOn)) c.invalid('Choose the joining date.');
    if (!input.title.trim()) c.invalid('Enter the job title.');
    checkPlace(c, input);
    const user = c.ensureUser(email, name, toneFor(name));
    const seat = c.memberOf(user.id);
    if (seat) c.conflict(seat.status === 'deactivated' ? `${user.name} was here before. Reactivate them instead.` : `${user.name} is already in this workspace.`, { userId: user.id });
    const count = c.all('members').length + 1;
    const row = c.add('members', {
      userId: user.id,
      roleId: input.roleId,
      status: 'invited',
      title: input.title.trim(),
      boardIds: input.boardIds ?? [],
      desk: input.desk?.trim() || null,
      managerId: input.managerId ?? null,
      joinedOn: input.joinedOn,
      leftOn: null,
      shiftId: input.shiftId ?? null,
      capacity: null,
      hr: { employeeCode: input.employeeCode?.trim() || `E${String(count).padStart(3, '0')}`, employment: input.employment ?? 'full_time', phone: input.phone ? normalizePhone(input.phone) : '', dob: null, address: '', emergency: null, documents: [], salary: null },
    });
    c.audit('people', row.id, 'invited', `Invited ${name} as ${c.find('roles', input.roleId)?.name}`);
    return { member: row, user };
  });

export interface PersonPatch {
  name?: string;
  title?: string;
  boardIds?: ID[];
  desk?: string | null;
  managerId?: ID | null;
  joinedOn?: ISODate;
  shiftId?: ID | null;
  capacity?: Member['capacity'];
  hr?: Partial<Omit<Member['hr'], 'documents'>>;
}

export const updatePerson = (userId: ID, patch: PersonPatch) =>
  act((c: UserCtx) => {
    const before = c.memberOf(userId);
    if (!before) c.invalid('That person is not in this workspace.');
    const manage = c.can('people.manage');
    const own = userId === c.me;
    c.check(manage || own);
    c.check(canSeeRecord(c.acc, userId));
    // On your own record you keep your contact details up to date; the rest is HR's.
    const ownKeys = new Set(['phone', 'address', 'emergency', 'dob', 'birthday']);
    if (!manage) {
      if (patch.name !== undefined || patch.title !== undefined || patch.boardIds !== undefined || patch.desk !== undefined || patch.managerId !== undefined || patch.joinedOn !== undefined || patch.shiftId !== undefined || patch.capacity !== undefined) c.forbid('Ask HR to change that part of your record.');
      for (const k of Object.keys(patch.hr ?? {})) if (!ownKeys.has(k)) c.forbid('Ask HR to change that part of your record.');
    }
    if (patch.hr?.salary !== undefined) c.need('people.salary', 'You cannot see or change salaries.');
    checkPlace(c, patch, userId);
    if (patch.joinedOn !== undefined && !isISODate(patch.joinedOn)) c.invalid('Choose the joining date.');
    if (patch.hr?.birthday != null && !isMonthDay(patch.hr.birthday)) c.invalid('A birthday is a day and a month that exist.');
    if (patch.title !== undefined && !patch.title.trim()) c.invalid('Enter the job title.');
    if (patch.capacity && (patch.capacity.length !== 7 || patch.capacity.some((n) => !(n >= 0) || n > 24 * 60))) c.invalid('Capacity is minutes for each of the seven weekdays.');
    if (patch.name !== undefined) {
      if (!patch.name.trim()) c.invalid('Enter the person’s name.');
      c.renameUser(userId, patch.name.trim());
    }
    const hr = { ...before.hr, ...(patch.hr ?? {}) };
    if (patch.hr?.phone !== undefined) hr.phone = patch.hr.phone ? normalizePhone(patch.hr.phone) : '';
    const row = c.put('members', {
      ...before,
      title: patch.title?.trim() ?? before.title,
      boardIds: patch.boardIds ?? before.boardIds,
      desk: patch.desk === undefined ? before.desk : patch.desk?.trim() || null,
      managerId: patch.managerId === undefined ? before.managerId : patch.managerId,
      joinedOn: patch.joinedOn ?? before.joinedOn,
      shiftId: patch.shiftId === undefined ? before.shiftId : patch.shiftId,
      capacity: patch.capacity === undefined ? before.capacity : patch.capacity,
      hr,
    });
    c.audit('people', before.id, 'edited', `Edited ${c.name(userId)}’s record`);
    return row;
  });

/** What deactivating a person would leave without an owner. Shown before it is done. */
export interface OpenWork {
  steps: number;
  leads: number;
  followUps: number;
  clients: number;
  reports: number;
}

function openWorkOf(c: Ctx, userId: ID): OpenWork {
  const openLeadStages = new Set(
    c
      .all('leadStages')
      .filter((s) => s.type === 'open')
      .map((s) => s.id),
  );
  return {
    steps: c.all('tasks').reduce((n, t) => n + (t.cancelledAt || t.completedAt ? 0 : t.steps.filter((s) => s.userId === userId && !s.doneAt).length), 0),
    leads: c.all('leads').filter((l) => l.ownerId === userId && !l.archivedAt && openLeadStages.has(l.stageId)).length,
    followUps: c.all('followUps').filter((f) => f.ownerId === userId && !f.doneAt).length,
    clients: c.all('clients').filter((x) => x.accountManagerId === userId && !x.archivedAt && x.status !== 'ended').length,
    reports: c.all('members').filter((m) => m.managerId === userId && m.status !== 'deactivated').length,
  };
}

/** Read-only: what a person still holds. For the confirmation before deactivating them. */
export function openWorkFor(userId: ID): OpenWork | null {
  const s = currentSession();
  if (!s || !roleCan(s.role, 'people.manage')) return null;
  // A read through the tenant-bound context: nothing is written, so nothing is committed.
  return asSystem(s.tenant.id, (c: Ctx) => (c.memberOf(userId) ? openWorkOf(c, userId) : null));
}

export const deactivatePerson = (userId: ID, input: { leftOn: ISODate; handOverTo: ID | null }) =>
  act((c: UserCtx) => {
    c.need('people.manage');
    const before = c.memberOf(userId);
    if (!before) c.invalid('That person is not in this workspace.');
    if (userId === c.me) c.invalid('You cannot deactivate yourself.');
    if (before.status === 'deactivated') return { member: before, moved: openWorkOf(c, userId) };
    if (!isISODate(input.leftOn) || input.leftOn < before.joinedOn) c.invalid('The last day cannot be before the joining date.');
    const role = c.find('roles', before.roleId);
    if (role?.system === 'owner' && before.status === 'active' && activeOwners(c).length <= 1) c.invalid('The workspace needs at least one owner. Make someone else an owner first.');
    if (input.handOverTo === userId) c.invalid('Choose someone else to take over the work.');
    c.needPerson(input.handOverTo, 'person taking over');
    const to = input.handOverTo;
    const moved = openWorkOf(c, userId);

    // Nothing is left sitting with someone who has gone: it moves to the person named, or to Unassigned.
    for (const t of c.all('tasks')) {
      if (t.cancelledAt || t.completedAt) continue;
      if (!t.steps.some((s) => s.userId === userId && !s.doneAt) && !t.helperIds.includes(userId)) continue;
      c.put('tasks', { ...t, steps: t.steps.map((s) => (s.userId === userId && !s.doneAt ? { ...s, userId: to } : s)), helperIds: t.helperIds.filter((h) => h !== userId) });
      c.add('taskEvents', { taskId: t.id, at: c.now, actorId: c.me, kind: 'assign', text: `${c.name(userId)} left: work moved to ${to ? c.name(to) : 'Unassigned'}`, fromUserId: userId, toUserId: to });
    }
    const openStages = new Set(
      c
        .all('leadStages')
        .filter((s) => s.type === 'open')
        .map((s) => s.id),
    );
    for (const l of c.all('leads')) if (l.ownerId === userId && !l.archivedAt && openStages.has(l.stageId)) c.set('leads', l.id, { ownerId: to });
    for (const f of c.all('followUps')) if (f.ownerId === userId && !f.doneAt) c.set('followUps', f.id, { ownerId: to });
    for (const x of c.all('clients')) if (x.accountManagerId === userId && !x.archivedAt) c.set('clients', x.id, { accountManagerId: to });
    for (const m of c.all('members')) if (m.managerId === userId) c.put('members', { ...m, managerId: before.managerId });
    for (const b of c.all('boards')) if (b.leadId === userId) c.set('boards', b.id, { leadId: null });
    for (const r of c.all('leaveRequests')) if (r.userId === userId && r.status === 'pending') c.set('leaveRequests', r.id, { status: 'cancelled' });
    for (const pv of c.all('planVersions')) {
      // Plans stop naming them, so next month's tasks are not created for someone who has left.
      if (!pv.lines.some((l) => l.ownerId === userId || l.reviewerId === userId || l.copyId === userId)) continue;
      c.put('planVersions', { ...pv, lines: pv.lines.map((l) => ({ ...l, ownerId: l.ownerId === userId ? to : l.ownerId, reviewerId: l.reviewerId === userId ? to : l.reviewerId, copyId: l.copyId === userId ? to : l.copyId })) });
    }
    const row = c.put('members', { ...c.memberOf(userId)!, status: 'deactivated', leftOn: input.leftOn });
    c.audit('people', before.id, 'deactivated', `Deactivated ${c.name(userId)}; open work moved to ${to ? c.name(to) : 'Unassigned'}`, undefined, moved);
    if (to) c.notify(to, 'assigned', `You have taken over ${c.name(userId)}’s work`, `${moved.steps} task step${moved.steps === 1 ? '' : 's'}, ${moved.leads} lead${moved.leads === 1 ? '' : 's'}, ${moved.clients} client${moved.clients === 1 ? '' : 's'}`, '/projects/my-work');
    return { member: row, moved };
  });

/** Everything that already names a person, in the words a refusal uses. Empty when nothing does. */
function namedIn(c: Ctx, userId: ID): string[] {
  const n = (count: number, one: string, many: string) => (count > 0 ? `${count} ${count === 1 ? one : many}` : '');
  const tasks = c.all('tasks').filter((t) => t.steps.some((s) => s.userId === userId) || t.helperIds.includes(userId)).length;
  const records =
    c.all('attendance').filter((a) => a.userId === userId).length +
    c.all('leaveRequests').filter((r) => r.userId === userId).length +
    c.all('timeLogs').filter((l) => l.userId === userId).length +
    c.all('workReports').filter((r) => r.userId === userId).length +
    c.all('corrections').filter((r) => r.userId === userId).length +
    c.all('assets').filter((a) => a.holderId === userId).length +
    c.all('expenses').filter((e) => e.submittedBy === userId).length;
  return [
    n(tasks, 'task', 'tasks'),
    n(c.all('leads').filter((l) => l.ownerId === userId).length, 'lead', 'leads'),
    n(c.all('followUps').filter((f) => f.ownerId === userId).length, 'follow-up', 'follow-ups'),
    n(c.all('clients').filter((x) => x.accountManagerId === userId).length, 'client', 'clients'),
    n(c.all('planVersions').filter((p) => p.lines.some((l) => l.ownerId === userId || l.reviewerId === userId || l.copyId === userId)).length, 'client plan', 'client plans'),
    n(c.all('shoots').filter((s) => s.crewIds.includes(userId)).length, 'shoot', 'shoots'),
    n(c.all('members').filter((m) => m.managerId === userId).length, 'person who reports to them', 'people who report to them'),
    n(c.all('boards').filter((b) => b.leadId === userId).length, 'board they lead', 'boards they lead'),
    n(records, 'attendance, leave, time or expense record', 'attendance, leave, time or expense records'),
  ].filter((x) => x !== '');
}

/** Read-only: what already names a person, for the screen that offers to withdraw their invitation. Null when the viewer may not ask. */
export function invitationHolds(userId: ID): string[] | null {
  const s = currentSession();
  if (!s || !roleCan(s.role, 'people.manage')) return null;
  return asSystem(s.tenant.id, (c: Ctx) => (c.memberOf(userId) ? namedIn(c, userId) : null));
}

/**
 * Take back an invitation nobody has used: the seat is removed, as if it had not been sent.
 * Only for someone who has never signed in and whom nothing names yet. Anyone else is
 * deactivated instead, which hands their work over and keeps their record.
 */
export const withdrawInvite = (userId: ID) =>
  act((c: UserCtx) => {
    c.need('people.manage');
    const before = c.memberOf(userId);
    if (!before) c.invalid('That person is not in this workspace.');
    const name = c.name(userId);
    if (before.status !== 'invited') c.invalid(`${name} has already signed in, so there is no invitation to withdraw. Deactivate them instead: their record and history are kept.`);
    const named = namedIn(c, userId);
    if (named.length) c.invalid(`${name} is already named on ${named.join(', ')}. Deactivate them instead: that hands the work over and keeps the record.`);
    c.delWhere('notifications', (x) => x.userId === userId);
    c.del('members', before.id);
    c.forgetUser(userId);
    c.audit('people', before.id, 'invite_withdrawn', `Withdrew the invitation of ${name}`);
    return { name };
  });

export const reactivatePerson = (userId: ID) =>
  act((c: UserCtx) => {
    c.need('people.manage');
    const before = c.memberOf(userId);
    if (!before) c.invalid('That person is not in this workspace.');
    const row = c.put('members', { ...before, status: 'active', leftOn: null });
    c.audit('people', before.id, 'reactivated', `Reactivated ${c.name(userId)}`);
    return row;
  });

/**
 * Put it on record that an owner set someone's password. The password itself is set by the
 * database (see remote/live.ts) and is never part of any row: this is only the note that it
 * happened, and whether the sign-in was made at the same time.
 */
export const notePasswordSet = (userId: ID, created: boolean) =>
  act((c: UserCtx) => {
    const seat = c.memberOf(userId);
    if (!seat) c.invalid('That person is not in this workspace.');
    c.audit('people', seat.id, 'password_set', userId === c.me ? 'Set their own password' : `${created ? 'Made a sign-in for' : 'Set a new password for'} ${c.name(userId)}`);
  });

export const addPersonDocument = (userId: ID, input: { name: string; kind: string; url: string }) =>
  act((c: UserCtx) => {
    const before = c.memberOf(userId);
    if (!before) c.invalid('That person is not in this workspace.');
    c.check(c.can('people.manage') || userId === c.me);
    if (!input.name.trim()) c.invalid('Name the document.');
    if (!/^https?:\/\//i.test(input.url.trim())) c.invalid('Paste the full link, starting with https://');
    return c.put('members', { ...before, hr: { ...before.hr, documents: [...before.hr.documents, { id: newId('doc'), name: input.name.trim(), kind: input.kind.trim() || 'Other', url: input.url.trim(), addedOn: c.today }] } });
  });

export const removePersonDocument = (userId: ID, docId: ID) =>
  act((c: UserCtx) => {
    c.need('people.manage');
    const before = c.memberOf(userId);
    if (!before) c.invalid('That person is not in this workspace.');
    return c.put('members', { ...before, hr: { ...before.hr, documents: before.hr.documents.filter((d) => d.id !== docId) } });
  });

// ---------------------------------------------------------------- hiring

export const saveOpening = (input: { id?: ID; title: string; boardId?: ID | null; desk?: string | null; description?: string }) =>
  act((c: UserCtx) => {
    c.need('hiring.manage');
    const title = input.title.trim();
    if (!title) c.invalid('Name the role.');
    if (input.boardId) c.get('boards', input.boardId, 'board');
    if (input.id) {
      return c.set('openings', input.id, { title, boardId: input.boardId ?? null, desk: input.desk?.trim() || null, description: (input.description ?? '').trim() });
    }
    let slug = slugify(title) || 'role';
    const taken = new Set(c.all('openings').map((o) => o.slug));
    for (let i = 2; taken.has(slug); i++) slug = `${slugify(title) || 'role'}-${i}`;
    const row = c.add('openings', { title, boardId: input.boardId ?? null, desk: input.desk?.trim() || null, description: (input.description ?? '').trim(), slug, openedOn: c.today, status: 'open', closedOn: null });
    c.audit('hiring', row.id, 'opened', `Opened the role ${title}`);
    return row;
  });

export const setOpeningStatus = (id: ID, status: Opening['status']) =>
  act((c: UserCtx) => {
    c.need('hiring.manage');
    const row = c.set('openings', id, { status, closedOn: status === 'closed' ? c.today : null });
    c.audit('hiring', id, status, `${status === 'closed' ? 'Closed' : 'Reopened'} the role ${row.title}`);
    return row;
  });

export interface CandidateInput {
  openingId: ID;
  name: string;
  phone: string;
  email?: string;
  city?: string;
  experience?: string;
  portfolioUrl?: string;
  resumeUrl?: string;
  source?: Candidate['source'];
  notes?: string;
}

function insertCandidate(c: Ctx, input: CandidateInput, source: Candidate['source']): Candidate {
  const opening = c.get('openings', input.openingId, 'role');
  if (opening.status !== 'open') c.invalid('This role is closed.');
  const name = input.name.trim();
  if (!name) c.invalid('Enter your name.');
  const phone = normalizePhone(input.phone);
  if (phone.length < 8) c.invalid('Enter a phone number with its country or area code.');
  if (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) c.invalid('Enter a valid email address.');
  for (const url of [input.portfolioUrl, input.resumeUrl]) if (url?.trim() && !/^https?:\/\//i.test(url.trim())) c.invalid('Links start with https://');
  if (c.all('candidates').some((x) => x.openingId === opening.id && x.phone === phone)) c.conflict('An application with this phone number is already in for this role.');
  return c.add('candidates', { openingId: opening.id, name, phone, email: (input.email ?? '').trim(), city: (input.city ?? '').trim(), experience: (input.experience ?? '').trim(), portfolioUrl: (input.portfolioUrl ?? '').trim(), resumeUrl: (input.resumeUrl ?? '').trim(), source, stage: 'applied', rating: null, notes: (input.notes ?? '').trim(), appliedAt: c.now, stageSince: c.now });
}

export const addCandidate = (input: CandidateInput) =>
  act((c: UserCtx) => {
    c.need('hiring.manage');
    return insertCandidate(c, input, input.source ?? 'manual');
  });

export const updateCandidate = (id: ID, patch: Partial<Pick<Candidate, 'stage' | 'rating' | 'notes' | 'name' | 'email' | 'city' | 'experience' | 'portfolioUrl' | 'resumeUrl'>>) =>
  act((c: UserCtx) => {
    c.need('hiring.manage');
    const before = c.get('candidates', id, 'candidate');
    if (patch.rating != null && (patch.rating < 1 || patch.rating > 5)) c.invalid('A rating is from 1 to 5.');
    for (const url of [patch.portfolioUrl, patch.resumeUrl]) if (url?.trim() && !isWebLink(url)) c.invalid('Links start with https://');
    const stage: CandidateStage = patch.stage ?? before.stage;
    const row = c.set('candidates', id, { ...patch, stageSince: stage !== before.stage ? c.now : before.stageSince });
    if (stage !== before.stage) c.audit('hiring', id, 'stage', `${row.name}: ${before.stage} → ${stage}`);
    return row;
  });

export const deleteCandidate = (id: ID) =>
  act((c: UserCtx) => {
    c.need('hiring.manage');
    const row = c.get('candidates', id, 'candidate');
    c.del('candidates', id);
    c.audit('hiring', id, 'deleted', `Deleted ${row.name}’s application`);
  });

// ---- the public application page

export interface PublicOpening {
  workspace: { name: string; wordmark: [string, string]; logoUrl: string | null; brand: { action: string; ink: string; here: string; focus: string; soft: string } };
  title: string;
  description: string;
  open: boolean;
}

function findOpening(tenantSlug: string, slug: string): { tenantId: ID; opening: Opening } | null {
  const t = store.getState().tables;
  const tenant = t.tenants.find((x) => x.slug === tenantSlug && x.status === 'active');
  const opening = tenant ? t.openings.find((o) => o.tenantId === tenant.id && o.slug === slug) : undefined;
  return tenant && opening ? { tenantId: tenant.id, opening } : null;
}

export function openingBySlug(tenantSlug: string, slug: string): PublicOpening | null {
  const hit = findOpening(tenantSlug, slug);
  if (!hit) return null;
  const tenant = store.getState().tables.tenants.find((x) => x.id === hit.tenantId)!;
  return { workspace: { name: tenant.name, wordmark: tenant.wordmark, logoUrl: tenant.logoUrl, brand: tenant.brand }, title: hit.opening.title, description: hit.opening.description, open: hit.opening.status === 'open' };
}

export function applyToOpening(tenantSlug: string, slug: string, input: Omit<CandidateInput, 'openingId' | 'source' | 'notes'>): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const hit = findOpening(tenantSlug, slug);
      if (!hit) throw new Error('This role is no longer listed.');
      asSystem(
        hit.tenantId,
        (c: Ctx) => {
          const row = insertCandidate(c, { ...input, openingId: hit.opening.id }, 'link');
          for (const m of c.all('members')) {
            const r = c.accessOf(m);
            if (m.status === 'active' && r && roleCan(r, 'hiring.manage')) c.notify(m.userId, 'system', `New application: ${row.name}`, hit.opening.title, '/hr/hiring');
          }
        },
        'Applicant',
      );
      resolve();
    } catch (e) {
      reject(e);
    }
  });
}

// ---------------------------------------------------------------- expenses

export interface ExpenseInput {
  spentOn: ISODate;
  amount: number;
  currency?: Currency;
  categoryId: ID | null;
  clientId?: ID | null;
  shootId?: ID | null;
  payee?: string;
  note?: string;
  billUrl?: string | null;
}

function cleanExpense(c: Ctx, input: ExpenseInput): Pick<Expense, 'spentOn' | 'amount' | 'currency' | 'categoryId' | 'clientId' | 'shootId' | 'payee' | 'note' | 'billUrl'> {
  if (!isISODate(input.spentOn) || input.spentOn > c.today) c.invalid('Choose the day the money was spent, up to today.');
  if (!(input.amount > 0)) c.invalid('Enter the amount.');
  const currency = input.currency ?? c.tenant.baseCurrency;
  if (!c.tenant.currencies.includes(currency)) c.invalid(`${currency} is not switched on for this workspace.`);
  if (input.categoryId) c.get('expenseCategories', input.categoryId, 'category');
  if (input.clientId) c.get('clients', input.clientId, 'client');
  if (input.shootId) c.get('shoots', input.shootId, 'shoot');
  const billUrl = input.billUrl?.trim() || null;
  if (billUrl && !/^https?:\/\//i.test(billUrl)) c.invalid('The bill link starts with https://');
  return { spentOn: input.spentOn, amount: Math.round(input.amount * 100) / 100, currency, categoryId: input.categoryId ?? null, clientId: input.clientId ?? null, shootId: input.shootId ?? null, payee: (input.payee ?? '').trim(), note: (input.note ?? '').trim(), billUrl };
}

export const submitExpense = (input: ExpenseInput) =>
  act((c: UserCtx) => {
    c.need('expenses.view', 'Expense claims are switched off for your role.');
    const row = c.add('expenses', { ...cleanExpense(c, input), submittedBy: c.me, status: 'submitted', decidedBy: null, decidedAt: null, decisionNote: '', at: c.now });
    for (const m of c.all('members')) {
      const r = c.accessOf(m);
      if (m.status === 'active' && r && roleCan(r, 'expenses.approve')) c.notify(m.userId, 'expense', `${c.name(c.me)} claimed an expense`, row.note || row.payee, '/hr/expenses');
    }
    return row;
  });

export const updateExpense = (id: ID, input: ExpenseInput) =>
  act((c: UserCtx) => {
    const before = c.get('expenses', id, 'expense');
    c.check(before.submittedBy === c.me, 'Only the person who claimed it can edit an expense.');
    if (before.status !== 'submitted') c.invalid('This claim has been decided and can no longer be edited.');
    return c.set('expenses', id, cleanExpense(c, input));
  });

export const deleteExpense = (id: ID) =>
  act((c: UserCtx) => {
    const before = c.get('expenses', id, 'expense');
    c.check(before.submittedBy === c.me, 'Only the person who claimed it can withdraw an expense.');
    if (before.status !== 'submitted') c.invalid('This claim has been decided and can no longer be withdrawn.');
    c.del('expenses', id);
  });

export const decideExpense = (id: ID, decision: 'approved' | 'rejected', note = '') =>
  act((c: UserCtx) => {
    c.need('expenses.approve');
    const before = c.get('expenses', id, 'expense');
    if (before.submittedBy === c.me && c.s.role.system !== 'owner') c.forbid('Someone else has to decide your own claim.');
    if (before.status !== 'submitted') c.invalid(`This claim is already ${before.status}.`);
    if (decision === 'rejected' && !note.trim()) c.invalid('Say why it is rejected.');
    const row = c.set('expenses', id, { status: decision, decidedBy: c.me, decidedAt: c.now, decisionNote: note.trim() });
    c.audit('expense', id, decision, `${decision === 'approved' ? 'Approved' : 'Rejected'} ${c.name(before.submittedBy)}’s claim of ${before.amount} ${before.currency}`);
    c.notify(before.submittedBy, 'expense', `Your expense claim was ${decision}`, note.trim() || before.note, '/hr/expenses');
    return row;
  });

export const reimburseExpense = (id: ID) =>
  act((c: UserCtx) => {
    c.need('expenses.approve');
    const before = c.get('expenses', id, 'expense');
    if (before.status !== 'approved') c.invalid('Only an approved claim can be marked as paid back.');
    const row = c.set('expenses', id, { status: 'reimbursed' });
    c.audit('expense', id, 'reimbursed', `Paid back ${c.name(before.submittedBy)}’s claim of ${before.amount} ${before.currency}`);
    c.notify(before.submittedBy, 'expense', 'Your expense claim was paid back', before.note, '/hr/expenses');
    return row;
  });
