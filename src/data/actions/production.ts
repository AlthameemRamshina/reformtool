/**
 * Shoots and the media list.
 */
import { canSeeTask } from '@/domain/access';
import type { HHMM, ID, ISODate, MediaContact, Shoot } from '@/domain/types';
import { isISODate } from '@/lib/dates';
import { act, type Ctx, type UserCtx } from '../ctx';

export interface ShootInput {
  clientId?: ID | null;
  title: string;
  date: ISODate;
  start: HHMM;
  end: HHMM;
  location?: string;
  crewIds?: ID[];
  talent?: string;
  kit?: string[];
  notes?: string;
  taskIds?: ID[];
}

function cleanShoot(c: UserCtx, input: ShootInput): Omit<Shoot, 'id' | 'tenantId' | 'status' | 'createdBy' | 'createdAt'> {
  const title = input.title.trim();
  if (!title) c.invalid('Name the shoot.');
  if (!isISODate(input.date)) c.invalid('Choose the date.');
  if (!/^\d\d:\d\d$/.test(input.start) || !/^\d\d:\d\d$/.test(input.end) || input.end <= input.start) c.invalid('The shoot ends after it starts.');
  if (input.clientId) c.get('clients', input.clientId, 'client');
  for (const u of input.crewIds ?? []) c.needPerson(u, 'crew member');
  for (const t of input.taskIds ?? []) c.check(canSeeTask(c.acc, c.get('tasks', t, 'task')), 'You cannot link a task you cannot see.');
  return { clientId: input.clientId ?? null, title, date: input.date, start: input.start, end: input.end, location: (input.location ?? '').trim(), crewIds: [...new Set(input.crewIds ?? [])], talent: (input.talent ?? '').trim(), kit: (input.kit ?? []).map((k) => k.trim()).filter(Boolean), notes: (input.notes ?? '').trim(), taskIds: [...new Set(input.taskIds ?? [])] };
}

/** Crew who are already on another shoot at that time. A warning for the planner, not a refusal. */
export function crewClashes(c: Ctx, shoot: Pick<Shoot, 'date' | 'start' | 'end' | 'crewIds'>, exceptId?: ID): Array<{ userId: ID; shootId: ID; title: string }> {
  const out: Array<{ userId: ID; shootId: ID; title: string }> = [];
  for (const s of c.all('shoots')) {
    if (s.id === exceptId || s.status === 'cancelled' || s.date !== shoot.date) continue;
    if (!(s.start < shoot.end && shoot.start < s.end)) continue;
    for (const u of s.crewIds) if (shoot.crewIds.includes(u)) out.push({ userId: u, shootId: s.id, title: s.title });
  }
  return out;
}

export const saveShoot = (input: ShootInput & { id?: ID }) =>
  act((c: UserCtx) => {
    c.need('shoots.edit');
    const fields = cleanShoot(c, input);
    const before = input.id ? c.get('shoots', input.id, 'shoot') : null;
    if (before?.status === 'cancelled') c.invalid('This shoot was cancelled. Plan a new one.');
    const row = before ? c.put('shoots', { ...before, ...fields }) : c.add('shoots', { ...fields, status: 'planned', createdBy: c.me, createdAt: c.now });
    const clashes = crewClashes(c, row, row.id);
    c.audit('shoot', row.id, before ? 'edited' : 'planned', `${before ? 'Changed' : 'Planned'} the shoot ${row.title} on ${row.date}`);
    for (const u of row.crewIds) if (!before || !before.crewIds.includes(u) || before.date !== row.date || before.start !== row.start) c.notify(u, 'assigned', `Shoot: ${row.title}`, `${row.date} · ${row.start}–${row.end}${row.location ? ` · ${row.location}` : ''}`, '/projects/shoots');
    return { shoot: row, clashes };
  });

export const setShootStatus = (id: ID, status: Shoot['status']) =>
  act((c: UserCtx) => {
    c.need('shoots.edit');
    const before = c.get('shoots', id, 'shoot');
    if (status === 'done' && before.date > c.today) c.invalid('A shoot that has not happened cannot be marked done.');
    const row = c.set('shoots', id, { status });
    c.audit('shoot', id, status, `Shoot ${row.title}: ${status}`);
    if (status === 'cancelled') for (const u of row.crewIds) c.notify(u, 'assigned', `Shoot cancelled: ${row.title}`, row.date, '/projects/shoots');
    return row;
  });

export const saveMediaContact = (input: Partial<MediaContact> & { outlet: string; name: string }) =>
  act((c: UserCtx) => {
    c.need('pr.edit');
    if (!input.outlet.trim()) c.invalid('Enter the publication.');
    if (!input.name.trim()) c.invalid('Enter the journalist’s name.');
    const fields = { outlet: input.outlet.trim(), name: input.name.trim(), beat: (input.beat ?? '').trim(), email: (input.email ?? '').trim(), phone: (input.phone ?? '').trim(), notes: (input.notes ?? '').trim() };
    return input.id ? c.set('mediaContacts', input.id, fields) : c.add('mediaContacts', { ...fields, archivedAt: null });
  });

export const archiveMediaContact = (id: ID, archived: boolean) =>
  act((c: UserCtx) => {
    c.need('pr.edit');
    return c.set('mediaContacts', id, { archivedAt: archived ? c.now : null });
  });
