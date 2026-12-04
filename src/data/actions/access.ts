/**
 * Access: the role a person holds, the permissions set for them alone, and the boards they are on.
 *
 * A role is a preset that everyone in it shares. A person can hold a few permissions of their
 * own on top, higher or lower than the role's; changing their role puts them back to exactly
 * the new role. Being on a board is access too: for someone whose role reaches "team", their
 * boards are what "their team's work" means.
 *
 * The same wall stands everywhere here: nobody hands out access they do not hold themselves,
 * and nobody takes a hand in access that is beyond their own.
 */
import { customOver, PERMISSION_KEYS, permissionDef, reachesBeyond, scopeOf, scopeRank, withCustom, type PermissionMap } from '@/domain/permissions';
import type { Board, ID, Member } from '@/domain/types';
import { act, type UserCtx } from '../ctx';
import { activeOwners } from './hr';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- the role

function giveRole(c: UserCtx, before: Member, roleId: ID): Member {
  if (before.roleId === roleId) return before;
  const to = c.get('roles', roleId, 'role');
  const from = c.find('roles', before.roleId);
  if ((to.system === 'owner' || from?.system === 'owner') && c.s.role.system !== 'owner') c.forbid('Only an owner can give or take away the owner role.');
  // The same wall as editing a role: a stronger role cannot be handed out, to anyone, by someone who does not hold what it holds.
  const over = reachesBeyond(c.s.role, to);
  if (over) c.forbid(`${to.name} can do more than your own role (“${permissionDef(over).label}”), so you cannot give it.`);
  if (from?.system === 'owner' && before.status === 'active' && activeOwners(c).length <= 1) c.invalid('The workspace needs at least one owner. Make someone else an owner first.');
  // A new role is a new start: what was set for this person alone belonged to the old one.
  const cleared = from ? Object.keys(customOver(from, before.custom)).length : 0;
  const { custom: _old, ...rest } = before;
  const row = c.put('members', { ...rest, roleId });
  c.audit('role', before.id, 'role_changed', `${c.name(before.userId)}: ${from?.name ?? 'no role'} → ${to.name}${cleared ? ` (${count(cleared, 'permission')} of their own cleared)` : ''}`);
  c.notify(before.userId, 'system', `Your role is now ${to.name}`, 'What you can see and do has changed.', '/dashboard');
  return row;
}

// ---------------------------------------------------------------- permissions of their own

function setCustom(c: UserCtx, before: Member, wanted: PermissionMap): Member {
  const role = c.get('roles', before.roleId, 'role');
  const name = c.name(before.userId);
  if (role.system === 'owner') {
    if (Object.keys(wanted).length) c.invalid('An owner holds everything. To limit someone, give them a different role.');
    return before;
  }
  const prev = customOver(role, before.custom);
  const next = customOver(role, wanted);
  const was = withCustom(role, prev);
  const will = withCustom(role, next);
  const changed = PERMISSION_KEYS.filter((k) => scopeOf(was, k) !== scopeOf(will, k));
  if (!changed.length) return before;
  if (before.status === 'deactivated') c.invalid(`${name} has left. Reactivate them before changing what they can do.`);
  if (before.userId === c.me) c.forbid('You cannot change your own permissions. Ask someone else who manages roles.');
  // Raising or lowering, the permission has to be within the reach of whoever changes it.
  if (c.s.role.system !== 'owner') {
    for (const k of changed) {
      if (Math.max(scopeRank(scopeOf(was, k)), scopeRank(scopeOf(will, k))) > scopeRank(c.scope(k))) c.forbid(`“${permissionDef(k).label}” is beyond what you hold yourself, so you cannot change it for someone else.`);
    }
  }
  const n = Object.keys(next).length;
  const { custom: _old, ...rest } = before;
  const row = c.put('members', n ? { ...rest, custom: next } : rest);
  c.audit('role', before.id, 'custom_permissions', n ? `${name}: ${count(n, 'permission')} of their own, apart from ${role.name}` : `${name}: back to exactly what ${role.name} allows`, prev, next);
  c.notify(before.userId, 'system', 'What you can see and do has changed', n ? 'Some permissions were set for you alone.' : `You now have exactly what ${role.name} allows.`, '/dashboard');
  return row;
}

// ---------------------------------------------------------------- boards

/**
 * Being on a board shows a person its work, so it is handed out by whoever manages people, or
 * by someone who runs boards and can see that board's work themselves.
 */
function mayPlaceOn(c: UserCtx, boardId: ID): boolean {
  if (c.can('people.manage')) return true;
  return c.can('settings.boards') && (c.scope('tasks.view') === 'all' || c.s.member.boardIds.includes(boardId));
}

function needPlaceOn(c: UserCtx, board: Board): void {
  if (!c.can('people.manage') && !c.can('settings.boards')) c.forbid();
  if (!mayPlaceOn(c, board.id)) c.forbid(`You can change who is on ${board.name} only if you can see its work yourself.`);
}

function setBoards(c: UserCtx, before: Member, boardIds: ID[]): Member {
  const next = [...new Set(boardIds)];
  const added = next.filter((b) => !before.boardIds.includes(b));
  const removed = before.boardIds.filter((b) => !next.includes(b));
  if (!added.length && !removed.length) return before;
  const name = c.name(before.userId);
  if (before.status === 'deactivated') c.invalid(`${name} has left. Reactivate them before changing their boards.`);
  const names = (ids: ID[]) => ids.map((id) => c.find('boards', id)?.name ?? 'a board').join(', ');
  for (const id of added) {
    const board = c.get('boards', id, 'board');
    needPlaceOn(c, board);
    if (board.archivedAt) c.invalid(`${board.name} is archived. Restore it before putting people on it.`);
  }
  // A board that has since been deleted can always be taken off.
  for (const id of removed) {
    const board = c.find('boards', id);
    if (board) needPlaceOn(c, board);
    else if (!c.can('people.manage') && !c.can('settings.boards')) c.forbid();
  }
  const row = c.put('members', { ...before, boardIds: next });
  const parts = [added.length ? `added to ${names(added)}` : '', removed.length ? `taken off ${names(removed)}` : ''].filter((x) => x !== '');
  c.audit('people', before.id, 'boards_changed', `${name}: ${parts.join('; ')}`, before.boardIds, next);
  return row;
}

// ---------------------------------------------------------------- the actions

export interface AccessPatch {
  /** The role to hold. Changing it clears the person's own permissions. */
  roleId?: ID;
  /** The whole set of permissions for this person alone. Anything not named goes back to the role's. */
  custom?: PermissionMap;
  /** The boards they are on, all of them. */
  boardIds?: ID[];
}

/**
 * Change what one person can see and do, in one step: either all of it is saved or none.
 * The role and the person's own permissions take `settings.roles`; their boards take
 * `people.manage`, or `settings.boards` on boards whose work the actor can see.
 */
export const setPersonAccess = (userId: ID, patch: AccessPatch) =>
  act((c: UserCtx) => {
    let m = c.memberOf(userId);
    if (!m) c.invalid('That person is not in this workspace.');
    if (patch.roleId !== undefined || patch.custom !== undefined) c.need('settings.roles');
    if (patch.roleId === undefined && patch.custom === undefined && patch.boardIds === undefined) c.need('settings.roles');
    if (patch.roleId !== undefined) m = giveRole(c, m, patch.roleId);
    if (patch.custom !== undefined) m = setCustom(c, m, patch.custom);
    if (patch.boardIds !== undefined) m = setBoards(c, m, patch.boardIds);
    return m;
  });

export const setPersonRole = (userId: ID, roleId: ID) =>
  act((c: UserCtx) => {
    c.need('settings.roles');
    const before = c.memberOf(userId);
    if (!before) c.invalid('That person is not in this workspace.');
    return giveRole(c, before, roleId);
  });

/** Say who is on a board: the whole list. People not named come off it; people who have left are not touched. */
export const setBoardPeople = (boardId: ID, userIds: ID[]) =>
  act((c: UserCtx) => {
    const board = c.get('boards', boardId, 'board');
    needPlaceOn(c, board);
    if (board.archivedAt) c.invalid(`${board.name} is archived. Restore it before changing who is on it.`);
    const want = new Set(userIds);
    for (const id of want) {
      const m = c.memberOf(id);
      if (!m || m.status === 'deactivated') c.invalid('One of those people is not an active member of this workspace.');
    }
    const added: ID[] = [];
    const removed: ID[] = [];
    for (const m of c.all('members')) {
      if (m.status === 'deactivated') continue;
      const on = m.boardIds.includes(boardId);
      if (want.has(m.userId) && !on) {
        c.put('members', { ...m, boardIds: [...m.boardIds, boardId] });
        added.push(m.userId);
      } else if (!want.has(m.userId) && on) {
        c.put('members', { ...m, boardIds: m.boardIds.filter((b) => b !== boardId) });
        removed.push(m.userId);
      }
    }
    if (added.length || removed.length) {
      const names = (ids: ID[]) => ids.map((id) => c.name(id)).join(', ');
      const parts = [added.length ? `added ${names(added)}` : '', removed.length ? `took off ${names(removed)}` : ''].filter((x) => x !== '');
      c.audit('settings', boardId, 'board_people', `${board.name}: ${parts.join('; ')}`);
    }
    return { added, removed };
  });
