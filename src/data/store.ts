/**
 * The store: the tables the app works from, in memory.
 *
 * On the in-browser build it is the whole database, every tenant's rows, saved to IndexedDB.
 * On the database-backed build it holds only what the signed-in person may see, filled from
 * Postgres, and every commit is handed on to be saved there (`setSaver`, remote/sync.ts).
 * Either way nothing outside `src/data` reads it: screens get a tenant- and role-filtered
 * `View` (view.ts) and change things through actions (actions/*).
 *
 * - Rows are immutable. A change replaces the row, and replaces the table's array.
 * - A change happens inside `transact`. If the function throws, nothing is saved.
 * - Every commit bumps `version`; readers recompute from it.
 * - Tabs share the saved snapshot, so a client approving on a public link in one tab shows
 *   up in the agency's tab.
 */
import type { ID, ISODate, TableName, Tables, TS } from '@/domain/types';

export const SCHEMA = 7;

export function emptyTables(): Tables {
  return {
    tenants: [],
    users: [],
    members: [],
    roles: [],
    boards: [],
    stages: [],
    leadStages: [],
    leadSources: [],
    lostReasons: [],
    industries: [],
    expenseCategories: [],
    services: [],
    packages: [],
    shifts: [],
    leaveTypes: [],
    holidays: [],
    companyDays: [],
    leads: [],
    followUps: [],
    leadEvents: [],
    clients: [],
    retainers: [],
    planVersions: [],
    clientNotes: [],
    fileLinks: [],
    tasks: [],
    taskEvents: [],
    taskComments: [],
    timeLogs: [],
    workReports: [],
    corrections: [],
    assets: [],
    approvals: [],
    shoots: [],
    mediaContacts: [],
    quotations: [],
    invoices: [],
    receipts: [],
    allocations: [],
    expenses: [],
    attendance: [],
    leaveRequests: [],
    leaveAdjustments: [],
    openings: [],
    candidates: [],
    savedViews: [],
    notifications: [],
    audit: [],
  };
}

export const TABLE_NAMES = Object.keys(emptyTables()) as TableName[];

interface State {
  tables: Tables;
  version: number;
  ready: boolean;
  /** The date the starting data was built around. */
  seededFor: ISODate | null;
}

let state: State = { tables: emptyTables(), version: 0, ready: false, seededFor: null };
const listeners = new Set<() => void>();

export const store = {
  getState: (): State => state,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

function emit(): void {
  for (const fn of listeners) fn();
}

type RowOf<K extends TableName> = Tables[K][number];

/** A unit of work over a private copy of the tables. Nothing is visible until it commits. */
export class Tx {
  readonly t: Tables;
  private touched = new Set<TableName>();

  constructor(base: Tables) {
    this.t = { ...base };
  }

  private writable<K extends TableName>(k: K): RowOf<K>[] {
    if (!this.touched.has(k)) {
      (this.t as Record<TableName, unknown[]>)[k] = [...this.t[k]];
      this.touched.add(k);
    }
    return this.t[k] as RowOf<K>[];
  }

  insert<K extends TableName>(k: K, row: RowOf<K>): RowOf<K> {
    this.writable(k).push(row);
    return row;
  }

  insertMany<K extends TableName>(k: K, rows: RowOf<K>[]): void {
    if (rows.length) this.writable(k).push(...rows);
  }

  replace<K extends TableName>(k: K, row: RowOf<K>): RowOf<K> {
    const arr = this.writable(k);
    const i = arr.findIndex((r) => r.id === row.id);
    if (i < 0) throw new Error(`replace: no ${k} row ${row.id}`);
    arr[i] = row;
    return row;
  }

  remove<K extends TableName>(k: K, id: ID): void {
    const arr = this.writable(k);
    const i = arr.findIndex((r) => r.id === id);
    if (i >= 0) arr.splice(i, 1);
  }

  removeWhere<K extends TableName>(k: K, pred: (r: RowOf<K>) => boolean): number {
    const before = this.t[k].length;
    const kept = (this.t[k] as RowOf<K>[]).filter((r) => !pred(r));
    if (kept.length !== before) {
      (this.t as Record<TableName, unknown[]>)[k] = kept;
      this.touched.add(k);
    }
    return before - kept.length;
  }

  get dirty(): boolean {
    return this.touched.size > 0;
  }

  /** The tables this unit of work replaced. */
  get changed(): TableName[] {
    return [...this.touched];
  }
}

/**
 * Where a commit goes when the data lives in a database (remote/sync.ts). It is handed the
 * tables before and after, and answers with a promise that settles when the database has
 * taken the change or refused it.
 */
export type Saver = (before: Tables, after: Tables, changed: TableName[]) => Promise<void> | null;
let saver: Saver | null = null;
let saving: Promise<void> | null = null;

export function setSaver(fn: Saver | null): void {
  saver = fn;
}

const taken = new WeakSet<Promise<void>>();

/** The save the last commit started, once: `act` waits on it before telling the screen it is done. */
export function takeSaving(): Promise<void> | null {
  const p = saving;
  saving = null;
  if (p) taken.add(p);
  return p;
}

/** Is somebody waiting on this save (and so will hear about it failing)? */
export function wasTaken(p: Promise<void>): boolean {
  return taken.has(p);
}

/** Run a change. It commits when `fn` returns, and leaves no trace if `fn` throws. */
export function transact<T>(fn: (tx: Tx) => T): T {
  saving = null;
  const before = state.tables;
  const tx = new Tx(before);
  const out = fn(tx);
  if (tx.dirty) {
    state = { ...state, tables: tx.t, version: state.version + 1 };
    schedulePersist();
    if (saver) saving = saver(before, tx.t, tx.changed);
    emit();
  }
  return out;
}

/** Put rows that came from the database in place. Nothing is sent back: this is what the database already holds. */
export function receive(next: Tables | ((current: Tables) => Tables)): void {
  const tables = typeof next === 'function' ? next(state.tables) : next;
  if (tables === state.tables && state.ready) return;
  state = { ...state, tables, version: state.version + 1, ready: true };
  emit();
}

// ---------------------------------------------------------------- persistence

interface Snapshot {
  schema: number;
  tables: Tables;
  seededFor: ISODate | null;
  savedAt: TS;
}

const DB_NAME = 'workspace-app';
const STORE_NAME = 'kv';
const SNAPSHOT_KEY = 'snapshot';
let persist = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let channel: BroadcastChannel | null = null;
const tabId = Math.random().toString(36).slice(2);

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readSnapshot(): Promise<Snapshot | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(SNAPSHOT_KEY);
      req.onsuccess = () => resolve((req.result as Snapshot | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      db.close();
    }
  });
}

async function writeSnapshot(snap: Snapshot): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(snap, SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  db.close();
}

function schedulePersist(): void {
  if (!persist) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flush(), 200);
}

/** Write the current state now. Called on a timer after each commit and when the tab is hidden. */
export async function flush(): Promise<void> {
  if (!persist) return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const version = state.version;
  await writeSnapshot({ schema: SCHEMA, tables: state.tables, seededFor: state.seededFor, savedAt: new Date().toISOString() });
  channel?.postMessage({ type: 'saved', from: tabId, version });
}

async function reloadFromDisk(): Promise<void> {
  // A tab with its own unsaved change keeps it: it will save in a moment and the other tab reloads.
  if (saveTimer) return;
  const snap = await readSnapshot();
  if (!snap || snap.schema !== SCHEMA) return;
  state = { ...state, tables: snap.tables, seededFor: snap.seededFor, version: state.version + 1 };
  emit();
}

export interface InitOptions {
  /** Build the tables when nothing usable is saved. */
  seed: () => { tables: Tables; seededFor: ISODate };
  /** False keeps everything in memory (tests). */
  persist?: boolean;
  /** Start from the seed even if something is saved. */
  fresh?: boolean;
}

export async function initStore(opts: InitOptions): Promise<{ seeded: boolean }> {
  persist = opts.persist !== false && typeof indexedDB !== 'undefined';
  let seeded = false;
  let snap = persist && !opts.fresh ? await readSnapshot() : null;
  if (snap && snap.schema !== SCHEMA) snap = null;
  if (snap) {
    // A table added since the snapshot was saved starts empty rather than undefined.
    state = { tables: { ...emptyTables(), ...snap.tables }, seededFor: snap.seededFor, version: state.version + 1, ready: true };
  } else {
    const built = opts.seed();
    state = { tables: { ...emptyTables(), ...built.tables }, seededFor: built.seededFor, version: state.version + 1, ready: true };
    seeded = true;
    if (persist) await flush();
  }
  if (persist && typeof BroadcastChannel !== 'undefined' && !channel) {
    channel = new BroadcastChannel(DB_NAME);
    channel.onmessage = (e: MessageEvent<{ type: string; from: string }>) => {
      if (e.data?.type === 'saved' && e.data.from !== tabId) void reloadFromDisk();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => void flush());
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void flush();
      });
    }
  }
  emit();
  return { seeded };
}

/** Replace everything with freshly built tables. */
export async function replaceAll(built: { tables: Tables; seededFor: ISODate }): Promise<void> {
  state = { ...state, tables: { ...emptyTables(), ...built.tables }, seededFor: built.seededFor, version: state.version + 1, ready: true };
  emit();
  await flush();
}
