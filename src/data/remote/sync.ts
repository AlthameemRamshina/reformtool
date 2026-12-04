/**
 * The link between the in-memory store and the database.
 *
 * - `start` loads everything the signed-in person may see and puts it in the store. From
 *   then on screens read the store exactly as they always have.
 * - Every commit is sent on: the rows it added, changed and removed go to `push` as one
 *   set, all or none. The screen shows the change at once; `act` (ctx.ts) waits for the
 *   database before it says the action is done. If the database refuses, the store is put
 *   back to what the database holds and the action fails with the database's reason.
 * - Changes go one at a time, in the order they were made. A change made while an earlier
 *   one is still on its way waits for it; if the earlier one is refused, so is everything
 *   built on it.
 * - Other people's changes arrive by asking again: a light "what changed since" every few
 *   seconds and when the window is looked at again, and everything afresh now and then.
 *   Each row carries a revision, so a change made from a stale copy is refused, not merged.
 */
import { RepoError, type ID, type TableName, type Tables } from '@/domain/types';
import { emptyTables, receive, setSaver, wasTaken } from '../store';
import { SYNCED, isSynced, type Change, type PullResult, type SyncedTable, type Transport } from './types';

type Row = { id: ID; tenantId?: ID };

const OVERLAP_MS = 10_000;
const POLL_MS = 20_000;
const FULL_EVERY_MS = 10 * 60_000;

/** The order changes are sent in: what others point at goes first (a role before the seat that holds it). */
const ORDER: SyncedTable[] = ['tenants', 'users', 'roles', ...SYNCED.filter((t) => t !== 'tenants' && t !== 'users' && t !== 'roles')];

export class OfflineError extends Error {
  constructor(message = 'The workspace could not be reached. Check the connection and try again.') {
    super(message);
    this.name = 'OfflineError';
  }
}

export class SignedOutError extends Error {
  constructor(message = 'Your session has ended. Sign in again.') {
    super(message);
    this.name = 'SignedOutError';
  }
}

export interface SyncStatus {
  /** Changes on their way to the database. */
  saving: number;
  /** False after a request could not reach the database. */
  online: boolean;
}

let transport: Transport | null = null;
/** The person the rows in the store were loaded for. */
let me: ID | null = null;
let revs = new Map<string, number>();
let since: string | null = null;
let lastFull = 0;
let tail: Promise<void> = Promise.resolve();
let inFlight = 0;
let broken: Error | null = null;
let pulling = false;
let online = true;
let timer: ReturnType<typeof setInterval> | null = null;
let onProblem: (message: string) => void = () => {};
let onSignedOut: () => void = () => {};
const listeners = new Set<() => void>();
let status: SyncStatus = { saving: 0, online: true };

const key = (t: TableName, id: ID) => `${t}:${id}`;

function tell(): void {
  if (status.saving === inFlight && status.online === online) return;
  status = { saving: inFlight, online };
  for (const fn of listeners) fn();
}

export function syncStatus(): SyncStatus {
  return status;
}
export function subscribeSync(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---------------------------------------------------------------- what came from the database

/** Lay a pull over the tables. Tables nothing changed in keep their identity, so nothing redraws for them. */
export function merge(base: Tables, res: PullResult, known: Map<string, number>): Tables {
  if (res.full) {
    const out = emptyTables();
    known.clear();
    for (const t of SYNCED) {
      const rows = res.tables[t] ?? [];
      (out as Record<TableName, unknown[]>)[t] = rows.map((r) => r.data);
      for (const r of rows) known.set(key(t, r.id), r.rev);
    }
    return out;
  }
  let out = base;
  const writable = (t: SyncedTable): Row[] => {
    if (out === base) out = { ...base };
    if (out[t] === base[t]) (out as Record<TableName, unknown[]>)[t] = [...base[t]];
    return out[t] as unknown as Row[];
  };
  for (const t of SYNCED) {
    const gone = res.gone[t];
    if (gone?.length) {
      const drop = new Set(gone);
      if ((out[t] as unknown as Row[]).some((r) => drop.has(r.id))) {
        if (out === base) out = { ...base };
        (out as Record<TableName, unknown[]>)[t] = (out[t] as unknown as Row[]).filter((r) => !drop.has(r.id));
      }
      for (const id of gone) known.delete(key(t, id));
    }
    const rows = res.tables[t];
    if (!rows?.length) continue;
    const at = new Map((out[t] as unknown as Row[]).map((r, i) => [r.id, i]));
    for (const r of rows) {
      const k = key(t, r.id);
      const i = at.get(r.id);
      if (i != null && known.get(k) === r.rev) continue;
      const arr = writable(t);
      if (i == null) {
        at.set(r.id, arr.length);
        arr.push(r.data as Row);
      } else arr[i] = r.data as Row;
      known.set(k, r.rev);
    }
  }
  return out;
}

// ---------------------------------------------------------------- what goes to the database

interface Draft {
  t: SyncedTable;
  op: 'put' | 'del';
  tenant: ID | null;
  id: ID;
  data?: unknown;
  isNew?: boolean;
}

const tenantOf = (t: SyncedTable, row: Row): ID | null => (t === 'tenants' || t === 'users' ? null : (row.tenantId ?? null));

/** The rows a commit added, changed and removed. Rows are immutable, so a row that is the same object did not change. */
export function diff(before: Tables, after: Tables, changed: TableName[]): Draft[] {
  const touched = new Set(changed);
  const puts: Draft[] = [];
  const dels: Draft[] = [];
  for (const t of ORDER) {
    if (!touched.has(t) || !isSynced(t) || before[t] === after[t]) continue;
    const was = new Map((before[t] as unknown as Row[]).map((r) => [r.id, r]));
    for (const row of after[t] as unknown as Row[]) {
      const old = was.get(row.id);
      was.delete(row.id);
      if (old === row) continue;
      puts.push({ t, op: 'put', tenant: tenantOf(t, row), id: row.id, data: row, isNew: !old });
    }
    for (const [id, old] of was) dels.push({ t, op: 'del', tenant: tenantOf(t, old), id });
  }
  // What points at a row goes before the row it points at.
  return [...puts, ...dels.reverse()];
}

function asError(e: unknown): Error {
  if (e instanceof Error) return e;
  return new Error(String(e));
}

/** After a refusal: what the database holds, or failing that, what the store held before the change. */
async function recover(before: Tables): Promise<void> {
  if (!transport) return;
  try {
    const res = await transport.pull(null);
    if (res.me !== me) return onSignedOut();
    apply(res);
  } catch {
    receive(before);
  }
}

function save(before: Tables, after: Tables, changed: TableName[]): Promise<void> | null {
  const drafts = diff(before, after, changed);
  if (!drafts.length || !transport) return null;
  const link = transport;
  inFlight++;
  tell();
  const job = tail.then(async () => {
    // An earlier change in this run was refused, and this one was made on top of it.
    if (broken) throw broken;
    const changes: Change[] = drafts.map((d) => (d.op === 'put' ? { t: d.t, op: 'put', tenant: d.tenant, id: d.id, data: d.data, rev: d.isNew ? null : (revs.get(key(d.t, d.id)) ?? null) } : { t: d.t, op: 'del', tenant: d.tenant, id: d.id }));
    try {
      const res = await link.push(changes);
      for (const r of res.revs) revs.set(key(r.t, r.id), r.rev);
      for (const d of drafts) if (d.op === 'del') revs.delete(key(d.t, d.id));
      online = true;
    } catch (e) {
      const err = asError(e);
      broken = err;
      if (err instanceof OfflineError) online = false;
      if (err instanceof SignedOutError) onSignedOut();
      else await recover(before);
      throw err;
    }
  });
  tail = job.then(
    () => {},
    () => {},
  ).then(() => {
    inFlight--;
    if (inFlight === 0) broken = null;
    tell();
  });
  // A change nobody is waiting on (the system's own, an invitation accepted at sign-in) still has to say so when it fails.
  job.catch((e: unknown) => {
    if (!wasTaken(job)) onProblem(e instanceof RepoError || e instanceof OfflineError ? e.message : 'A change could not be saved, so it was undone.');
  });
  return job;
}

// ---------------------------------------------------------------- staying up to date

function apply(res: PullResult): void {
  receive((current) => merge(current, res, revs));
  since = new Date(Date.parse(res.at) - OVERLAP_MS).toISOString();
  if (res.full) lastFull = Date.now();
}

/** Ask the database what changed. Skipped while a change of our own is on its way: it would answer with the row as it was. */
export async function refresh(everything = false): Promise<void> {
  if (!transport || inFlight > 0 || pulling) return;
  const link = transport;
  pulling = true;
  try {
    const full = everything || since == null || Date.now() - lastFull > FULL_EVERY_MS;
    const res = await link.pull(full ? null : since);
    if (transport !== link || inFlight > 0) return;
    // Another tab signed in as somebody else: these rows are not theirs to be shown.
    if (res.me !== me) return onSignedOut();
    apply(res);
    online = true;
  } catch (e) {
    if (e instanceof SignedOutError) onSignedOut();
    else if (e instanceof OfflineError) online = false;
  } finally {
    pulling = false;
    tell();
  }
}

export interface StartOptions {
  /** Told about a change that failed with nobody waiting on it. */
  onProblem?: (message: string) => void;
  /** Told when the database says the sign-in is no longer good. */
  onSignedOut?: () => void;
  /** False in tests: no timers, `refresh` is called by hand. */
  watch?: boolean;
}

/** Load what this person may see, and keep the store and the database in step from here on. Returns their id in the app. */
export async function start(link: Transport, opts: StartOptions = {}): Promise<ID> {
  stop();
  transport = link;
  onProblem = opts.onProblem ?? (() => {});
  onSignedOut = opts.onSignedOut ?? (() => {});
  let res: PullResult;
  try {
    res = await link.pull(null);
  } catch (e) {
    transport = null;
    throw e;
  }
  me = res.me;
  apply(res);
  setSaver(save);
  if (opts.watch !== false && typeof window !== 'undefined') {
    timer = setInterval(() => void refresh(), POLL_MS);
    window.addEventListener('focus', onLook);
    document.addEventListener('visibilitychange', onLook);
  }
  return res.me;
}

function onLook(): void {
  if (typeof document === 'undefined' || document.visibilityState === 'visible') void refresh();
}

/** Let go of the database and forget what was loaded. */
export function stop(): void {
  if (timer) clearInterval(timer);
  timer = null;
  if (typeof window !== 'undefined') {
    window.removeEventListener('focus', onLook);
    document.removeEventListener('visibilitychange', onLook);
  }
  setSaver(null);
  transport = null;
  me = null;
  revs = new Map();
  since = null;
  lastFull = 0;
  tail = Promise.resolve();
  inFlight = 0;
  broken = null;
  pulling = false;
  online = true;
  tell();
}

/** Wait until every change made so far has been taken or refused. */
export function settled(): Promise<void> {
  return tail;
}
