/**
 * Who is signed in, and into which workspace.
 *
 * On the in-browser build, sign-in (`signIn`) identifies a person by email and checks no
 * password. On the database-backed build the sign-in is Supabase's and the person is whoever
 * the database says it belongs to (remote/live.ts sets it here). Everything after it is the
 * same: the session resolves to one user in one tenant with one role, and every read and
 * write is decided from that. The role in a session is the person's effective one: the role
 * they hold with the permissions set for them alone laid over it (`withCustom`), under the
 * role's own id and name.
 *
 * `actingAs` is the demo's "view as": the signed-in person stays who they are, and the
 * workspace is shown as another member would see it. The database-backed build has none:
 * the browser holds only what the signed-in person may see.
 */
import type { ID, Member, Role, Session, Tables, Tenant, User } from '@/domain/types';
import { withCustom } from '@/domain/permissions';
import { RepoError } from '@/domain/types';
import { store, transact } from './store';
import { now } from './clock';
import { newId } from '@/lib/util';
import { isRemote } from './remote/config';

export interface Auth {
  userId: ID | null;
  tenantId: ID | null;
  actingAs: ID | null;
}

const KEY = 'ws.auth';
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function load(): Auth {
  try {
    const raw = storage()?.getItem(KEY);
    if (raw) {
      const a = JSON.parse(raw) as Partial<Auth>;
      return { userId: a.userId ?? null, tenantId: a.tenantId ?? null, actingAs: a.actingAs ?? null };
    }
  } catch {
    /* fall through */
  }
  return { userId: null, tenantId: null, actingAs: null };
}

let auth: Auth = load();

export function getAuth(): Auth {
  return auth;
}
export function setAuth(next: Auth): void {
  auth = next;
  const s = storage();
  if (s) s.setItem(KEY, JSON.stringify(next));
  for (const fn of listeners) fn();
}
export function subscribeAuth(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export interface Membership {
  tenant: Tenant;
  member: Member;
  role: Role;
}

/** The workspaces a person can open: where they hold an active seat and the tenant is running. */
export function membershipsOf(tables: Tables, userId: ID): Membership[] {
  const out: Membership[] = [];
  for (const m of tables.members) {
    if (m.userId !== userId || m.status !== 'active') continue;
    const tenant = tables.tenants.find((t) => t.id === m.tenantId);
    const role = tables.roles.find((r) => r.id === m.roleId && r.tenantId === m.tenantId);
    if (tenant && role) out.push({ tenant, member: m, role: withCustom(role, m.custom) });
  }
  return out.sort((a, b) => a.tenant.name.localeCompare(b.tenant.name));
}

export type SessionState =
  | { kind: 'signed_out' }
  | { kind: 'no_workspace'; user: User }
  | { kind: 'suspended'; user: User; tenant: Tenant }
  | { kind: 'ok'; session: Session; realUser: User; acting: boolean };

export function resolveSession(tables: Tables, a: Auth = auth): SessionState {
  const realUser = a.userId ? tables.users.find((u) => u.id === a.userId) : undefined;
  if (!realUser) return { kind: 'signed_out' };
  const tenant = a.tenantId ? tables.tenants.find((t) => t.id === a.tenantId) : undefined;
  if (!tenant) return { kind: 'no_workspace', user: realUser };
  if (tenant.status !== 'active') return { kind: 'suspended', user: realUser, tenant };
  // The real person must hold a seat in this tenant before anyone can be viewed in it.
  const ownSeat = tables.members.find((m) => m.tenantId === tenant.id && m.userId === realUser.id && m.status === 'active');
  if (!ownSeat) return { kind: 'no_workspace', user: realUser };
  const userId = a.actingAs ?? realUser.id;
  const user = tables.users.find((u) => u.id === userId);
  const member = tables.members.find((m) => m.tenantId === tenant.id && m.userId === userId && m.status === 'active');
  const role = member ? tables.roles.find((r) => r.id === member.roleId && r.tenantId === tenant.id) : undefined;
  if (!user || !member || !role) {
    // The person being viewed is gone: fall back to the real one.
    const ownRole = tables.roles.find((r) => r.id === ownSeat.roleId && r.tenantId === tenant.id);
    if (!ownRole) return { kind: 'no_workspace', user: realUser };
    return { kind: 'ok', session: { user: realUser, tenant, member: ownSeat, role: withCustom(ownRole, ownSeat.custom) }, realUser, acting: false };
  }
  // The session's role is what the person actually holds: their role, with any permissions of their own laid over it.
  return { kind: 'ok', session: { user, tenant, member, role: withCustom(role, member.custom) }, realUser, acting: userId !== realUser.id };
}

export function currentSession(): Session | null {
  const st = resolveSession(store.getState().tables);
  return st.kind === 'ok' ? st.session : null;
}

/** Sign in by email. An invited person's first sign-in accepts the invitation. */
export function signIn(email: string, tenantId?: ID): void {
  const tables = store.getState().tables;
  const user = tables.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
  if (!user) throw new RepoError('not_found', 'No account uses that email address.');
  const invited = tables.members.filter((m) => m.userId === user.id && m.status === 'invited');
  if (invited.length) {
    transact((tx) => {
      for (const m of invited) {
        tx.replace('members', { ...m, status: 'active' });
        tx.insert('audit', { id: newId('au'), tenantId: m.tenantId, at: now(), actorId: user.id, actorName: user.name, area: 'auth', entityId: m.id, action: 'accepted', summary: `${user.name} accepted the invitation` });
      }
    });
  }
  const seats = membershipsOf(store.getState().tables, user.id);
  const running = seats.filter((s) => s.tenant.status === 'active');
  if (!seats.length && !user.platformAdmin) throw new RepoError('forbidden', 'This account has no active workspace. Ask your admin to add you again.');
  const wanted = tenantId ? running.find((s) => s.tenant.id === tenantId) : undefined;
  const last = running.find((s) => s.tenant.id === storage()?.getItem(`ws.last.${user.id}`));
  const pick = wanted ?? last ?? running[0] ?? seats[0];
  setAuth({ userId: user.id, tenantId: pick?.tenant.id ?? null, actingAs: null });
}

let signingOut: (() => void) | null = null;
/** The database-backed app ends the real sign-in and drops the rows it holds when somebody signs out. */
export function onSignOut(fn: () => void): void {
  signingOut = fn;
}
export function clearSignOut(): void {
  signingOut = null;
}

export function signOut(): void {
  setAuth({ userId: null, tenantId: null, actingAs: null });
  signingOut?.();
}

export function switchTenant(tenantId: ID): void {
  if (!auth.userId) return;
  const seat = membershipsOf(store.getState().tables, auth.userId).find((s) => s.tenant.id === tenantId);
  if (!seat) throw new RepoError('forbidden', 'You are not a member of that workspace.');
  storage()?.setItem(`ws.last.${auth.userId}`, tenantId);
  setAuth({ userId: auth.userId, tenantId, actingAs: null });
}

/** Demo only: show the workspace as another member sees it. Null goes back to yourself. */
export function viewAs(userId: ID | null): void {
  // With a database behind it this browser holds only what the signed-in person may see, so there is nobody else to look as.
  if (!auth.userId || isRemote()) return;
  setAuth({ ...auth, actingAs: userId === auth.userId ? null : userId });
}
