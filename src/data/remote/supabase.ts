/**
 * Supabase, as the app uses it: sign-in by email and password, and the two database
 * functions (`pull`, `push`) the rows travel through.
 *
 * This module is the only place that imports the Supabase library, and it is loaded only by
 * the database-backed build (boot.ts), so the in-browser build carries none of it.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { RepoError } from '@/domain/types';
import type { Backend } from './live';
import { OfflineError, SignedOutError } from './sync';
import type { Change, PullResult, PushResult, SignIn } from './types';

let client: SupabaseClient | null = null;

function supabase(): SupabaseClient {
  if (client) return client;
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (!url || !key) throw new Error('This build was made without the workspace’s address. Fill in VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local and build again.');
  client = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'ws.signin' } });
  return client;
}

interface Refusal {
  message?: string;
  code?: string;
  details?: string | null;
  status?: number;
  name?: string;
}

const KINDS = new Set(['forbidden', 'not_found', 'conflict', 'validation']);
const unreachable = (e: Refusal): boolean => e.status === 0 || /failed to fetch|networkerror|load failed|fetch failed|network request failed/i.test(e.message ?? '') || e.name === 'AuthRetryableFetchError';

/** A refusal from the database, in the app's own terms. */
function fromDatabase(e: Refusal, status: number): Error {
  // Raised by the database's own rules, with the sentence meant for the person.
  if (e.code === 'P0001') return new RepoError(KINDS.has(e.details ?? '') ? (e.details as RepoError['code']) : 'forbidden', e.message ?? 'That was refused.');
  // Nobody is signed in, or the sign-in ran out: the functions answer signed-in people only.
  if (status === 401 || e.code === '42501' || (e.code ?? '').startsWith('PGRST30')) return new SignedOutError();
  if (unreachable({ ...e, status })) return new OfflineError();
  return new Error('The workspace could not do that just now. Try again in a moment.');
}

async function call<T>(fn: 'pull' | 'push' | 'sign_ins' | 'set_sign_in', args: Record<string, unknown>): Promise<T> {
  let res: { data: unknown; error: Refusal | null; status: number };
  try {
    res = await supabase().rpc(fn, args);
  } catch (e) {
    throw unreachable(e as Refusal) ? new OfflineError() : e;
  }
  if (res.error) throw fromDatabase(res.error, res.status);
  return res.data as T;
}

function fromSignIn(e: Refusal): Error {
  if (unreachable(e)) return new OfflineError();
  if (e.code === 'invalid_credentials' || /invalid login credentials/i.test(e.message ?? '')) return new RepoError('forbidden', 'That email and password do not match. Check both and try again.');
  if (e.code === 'email_not_confirmed') return new RepoError('forbidden', 'This email address has not been confirmed yet. Ask your admin.');
  if (e.code === 'user_banned') return new RepoError('forbidden', 'This account has been switched off. Ask your admin.');
  if (e.status === 429) return new RepoError('forbidden', 'Too many tries. Wait a minute, then try again.');
  if (e.code === 'weak_password' || e.code === 'same_password') return new RepoError('validation', e.code === 'same_password' ? 'That is the password you already have.' : 'That password is too easy to guess. Use a longer one.');
  return new Error('Sign-in did not work just now. Try again in a moment.');
}

export function supabaseBackend(): Backend {
  // The sign-in this tab is working under. Tabs share one sign-in, so another tab can end it or change it.
  let mine: string | null = null;
  return {
    pull: (since) => call<PullResult>('pull', { since }),
    push: (changes: Change[]) => call<PushResult>('push', { changes }),
    signIns: (tenant) => call<SignIn[]>('sign_ins', { t: tenant }),
    setSignIn: (tenant, person, password) => call<{ created: boolean; email: string }>('set_sign_in', { t: tenant, person, new_password: password }),
    async signedIn() {
      const { data } = await supabase().auth.getSession();
      mine = data.session?.user.id ?? null;
      return mine != null;
    },
    async signIn(email, password) {
      mine = null;
      const { data, error } = await supabase().auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
      if (error) throw fromSignIn(error);
      mine = data.user?.id ?? null;
    },
    async signOut() {
      mine = null;
      // This browser forgets the sign-in even when the server cannot be told.
      await supabase().auth.signOut({ scope: 'local' }).catch(() => {});
    },
    async setPassword(next) {
      const { error } = await supabase().auth.updateUser({ password: next });
      if (error) throw fromSignIn(error);
    },
    onSignedOut(fn) {
      supabase().auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT' || (mine != null && session != null && session.user.id !== mine)) fn();
      });
    },
  };
}
