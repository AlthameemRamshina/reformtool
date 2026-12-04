/**
 * How screens reach the data.
 *
 *   const v = useView();            // everything this person may see, already filtered
 *   const run = useAct();           // run an action with a pending flag and error toast
 *   await run(() => moveTask(id, stageId), 'Moved');
 *
 * `useView` recomputes when the data changes, when the session changes and when the day
 * changes. `useNow` ticks for anything that counts minutes (the lead answer clock).
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { RepoError, type Tables, type TS } from '@/domain/types';
import { dateOfTs } from '@/lib/dates';
import { now, subscribeClock } from './clock';
import { getAuth, resolveSession, subscribeAuth, type Auth, type SessionState } from './session';
import { store } from './store';
import { buildView, type View } from './view';

function useTables(): { tables: Tables; version: number; ready: boolean } {
  const s = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  return s;
}

function useAuth(): Auth {
  return useSyncExternalStore(subscribeAuth, getAuth, getAuth);
}

/** The current moment, refreshed on a timer and whenever the clock is moved. */
export function useNow(everyMs = 30_000): TS {
  const [ts, setTs] = useState(now);
  useEffect(() => {
    const tick = () => setTs(now());
    const id = window.setInterval(tick, everyMs);
    const off = subscribeClock(tick);
    return () => {
      window.clearInterval(id);
      off();
    };
  }, [everyMs]);
  return ts;
}

export function useSessionState(): SessionState & { ready: boolean } {
  const { tables, ready } = useTables();
  const auth = useAuth();
  return useMemo(() => ({ ...resolveSession(tables, auth), ready }), [tables, auth, ready]);
}

let cache: { key: string; tables: Tables; view: View } | null = null;

/** Everything the signed-in person may see. Throws if nobody is signed in: use it under the app shell. */
export function useView(): View {
  const { tables, version } = useTables();
  const auth = useAuth();
  const ts = useNow(60_000);
  const st = useMemo(() => resolveSession(tables, auth), [tables, auth]);
  if (st.kind !== 'ok') throw new Error('useView needs a signed-in session');
  const today = dateOfTs(ts, st.session.tenant.timezone);
  const key = `${st.session.tenant.id}:${st.session.user.id}:${today}`;
  // One view is shared by every component on the page.
  if (!cache || cache.tables !== tables || cache.key !== key) cache = { key, tables, view: buildView(tables, st.session, today, version) };
  return cache.view;
}

export function errorMessage(e: unknown): string {
  if (e instanceof RepoError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong.';
}

type Notifier = { success: (m: string) => void; error: (m: string) => void };
let notifier: Notifier = { success: () => {}, error: () => {} };
/** The shell hands its toast here once, so the data layer does not import the UI kit. */
export function setNotifier(n: Notifier): void {
  notifier = n;
}

/** Tell the person about something that went wrong with nobody waiting on it (a change the database refused in the background). */
export function reportProblem(message: string): void {
  notifier.error(message);
}

/** What a finished action hands back: its result, or `true` for an action that returns nothing. */
export type Ran<T> = [T] extends [void] ? true : T;

export interface Runner {
  /**
   * Run an action. Shows `done` as a toast when it works and the refusal when it does not.
   * Resolves to the action's result (`true` for an action that returns nothing), or
   * `undefined` if it was refused. So `if (await run(…))` means "it went through" for every
   * action except one whose result can itself be 0, '' or null: compare those with `undefined`.
   */
  <T>(fn: () => Promise<T>, done?: string | ((result: T) => string | null)): Promise<Ran<T> | undefined>;
  pending: boolean;
}

export function useAct(): Runner {
  const [pending, setPending] = useState(false);
  const count = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const run = useCallback(async <T,>(fn: () => Promise<T>, done?: string | ((result: T) => string | null)): Promise<Ran<T> | undefined> => {
    count.current++;
    setPending(true);
    try {
      const result = await fn();
      const msg = typeof done === 'function' ? done(result) : done;
      if (msg) notifier.success(msg);
      // A delete or a reorder returns nothing; `true` keeps that apart from a refusal.
      return (result === undefined ? true : result) as Ran<T>;
    } catch (e) {
      notifier.error(errorMessage(e));
      return undefined;
    } finally {
      count.current--;
      if (alive.current && count.current === 0) setPending(false);
    }
  }, []);
  return Object.assign(run, { pending }) as Runner;
}
