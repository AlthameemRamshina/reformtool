/**
 * The database-backed app's life: arriving, signing in, signing out.
 *
 * A `Backend` is the database's two functions plus sign-in: Supabase in the app
 * (supabase.ts), an in-process Postgres with a stand-in sign-in in the tests. Everything
 * here is the same for both.
 *
 * Who a person is comes from the database, never from this browser: `pull` answers with
 * the person the sign-in belongs to, and the rows it hands over are already only theirs.
 */
import { atLeast } from '@/domain/permissions';
import { RepoError, type Session } from '@/domain/types';
import { runMonthFor } from '../jobs';
import { clearSignOut, currentSession, getAuth, membershipsOf, onSignOut, setAuth } from '../session';
import { emptyTables, receive, store, takeSaving } from '../store';
import { SignedOutError, start, stop } from './sync';
import type { SignIn, Transport } from './types';

export interface Backend extends Transport {
  /** Is somebody signed in on this browser? */
  signedIn(): Promise<boolean>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  /** A new password for whoever is signed in. */
  setPassword(next: string): Promise<void>;
  /** Told when the sign-in ends somewhere else: another tab signs out, or it runs out. */
  onSignedOut(fn: () => void): void;
}

export interface LiveOptions {
  /** Told about a change that failed with nobody waiting on it. */
  onProblem?: (message: string) => void;
  /** False in tests: no timers. */
  watch?: boolean;
}

let backend: Backend | null = null;
let options: LiveOptions = {};

const NOBODY = { userId: null, tenantId: null, actingAs: null };

function lastTenant(userId: string): string | null {
  try {
    return localStorage.getItem(`ws.last.${userId}`);
  } catch {
    return null;
  }
}

/** Forget everything this browser holds: the rows and who was signed in. */
function leave(): void {
  stop();
  receive(emptyTables());
  if (getAuth().userId) setAuth(NOBODY);
}

/** Load the signed-in person's workspace. False when nobody is signed in. */
async function arrive(): Promise<boolean> {
  const link = backend;
  if (!link) throw new Error('The workspace is not connected.');
  if (!(await link.signedIn())) {
    leave();
    return false;
  }
  let me: string;
  try {
    me = await start(link, {
      watch: options.watch,
      onProblem: options.onProblem,
      onSignedOut: () => leave(),
    });
  } catch (e) {
    if (e instanceof SignedOutError) {
      leave();
      return false;
    }
    // A sign-in with nobody behind it (not invited, or removed): it is no use keeping.
    if (e instanceof RepoError && e.code === 'forbidden') {
      await link.signOut();
      leave();
    }
    throw e;
  }
  const seats = membershipsOf(store.getState().tables, me).filter((s) => s.tenant.status === 'active');
  const now = getAuth();
  const keep = now.userId === me ? seats.find((s) => s.tenant.id === now.tenantId) : undefined;
  const pick = keep ?? seats.find((s) => s.tenant.id === lastTenant(me)) ?? seats[0];
  // A person whose only workspace is paused still gets to see that it is paused.
  const fallback = store.getState().tables.tenants[0]?.id ?? null;
  setAuth({ userId: me, tenantId: pick?.tenant.id ?? fallback, actingAs: null });
  runMonth();
  return true;
}

/** Start the database-backed app. Resolves once the store holds what this person may see (or nobody is signed in). */
export async function connect(link: Backend, opts: LiveOptions = {}): Promise<boolean> {
  backend = link;
  options = opts;
  onSignOut(() => {
    void link.signOut();
    stop();
    receive(emptyTables());
  });
  link.onSignedOut(() => {
    if (getAuth().userId) leave();
  });
  return arrive();
}

/** Tests only: let go of the backend. */
export function disconnect(): void {
  backend = null;
  options = {};
  clearSignOut();
  leave();
}

export async function signInLive(email: string, password: string): Promise<void> {
  if (!backend) throw new Error('The workspace is not connected.');
  if (!email.trim()) throw new RepoError('validation', 'Enter your work email.');
  if (!password) throw new RepoError('validation', 'Enter your password.');
  await backend.signIn(email, password);
  await arrive();
}

export async function setPasswordLive(next: string): Promise<void> {
  if (!backend) throw new Error('The workspace is not connected.');
  if (next.length < 10) throw new RepoError('validation', 'Use at least 10 characters.');
  await backend.setPassword(next);
}

/** Owner only: who in this workspace has a sign-in, and who has had a password set. Never the passwords. */
export async function signInsLive(): Promise<SignIn[]> {
  const tenant = currentSession()?.tenant.id;
  if (!backend || !tenant) throw new Error('The workspace is not connected.');
  return backend.signIns(tenant);
}

/**
 * Owner only: set a person's password, making their sign-in first if they have none. The
 * password goes to the database and nowhere else: it is not kept, logged or shown again.
 */
export async function setSignInLive(person: string, password: string): Promise<{ created: boolean; email: string }> {
  const tenant = currentSession()?.tenant.id;
  if (!backend || !tenant) throw new Error('The workspace is not connected.');
  if (password.length < 10) throw new RepoError('validation', 'Use at least 10 characters.');
  if (password.length > 72) throw new RepoError('validation', 'Use 72 characters at most.');
  return backend.setSignIn(tenant, person, password);
}

/**
 * Who may run the month. The run reads every client's plan and every task already made, so
 * it is only right from a browser that holds all of them; anyone else's would see gaps that
 * are not there. The database refuses a second copy of a planned task either way.
 */
export function mayRunMonth(s: Session): boolean {
  if (s.role.system === 'owner') return true;
  return atLeast(s.role, 'plans.edit', 'all') && atLeast(s.role, 'tasks.view', 'all') && atLeast(s.role, 'clients.view', 'all');
}

/**
 * This month's planned tasks, when someone who may plan for the whole agency arrives.
 * The other jobs (invoices, lead reminders) belong to areas that are not in the database yet.
 */
export function runMonth(): number {
  const s = currentSession();
  if (!s || !mayRunMonth(s)) return 0;
  let made = 0;
  try {
    made = runMonthFor(s.tenant.id);
  } catch {
    return 0;
  }
  // Two people arriving in the same minute: the second is refused and reloads what the first made. Nothing to tell anyone.
  takeSaving()?.catch(() => {});
  return made;
}
