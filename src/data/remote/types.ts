/**
 * The shape of the conversation with the database.
 *
 * The app holds the rows it may see in memory (store.ts) and talks to Postgres through two
 * functions (supabase/migrations): `pull` brings rows, `push` saves a set of changes, all or
 * none. A `Transport` is whatever carries those two calls: Supabase in the app, an in-process
 * Postgres in the tests.
 */
import type { ID, TableName } from '@/domain/types';

/** The tables that live in the database today: the Projects area, HR, and what they stand on. */
export const SYNCED = [
  'tenants',
  'users',
  'members',
  'roles',
  'boards',
  'stages',
  'services',
  'packages',
  'shifts',
  'holidays',
  'companyDays',
  'leaveTypes',
  'clients',
  'retainers',
  'planVersions',
  'fileLinks',
  'tasks',
  'taskEvents',
  'taskComments',
  'timeLogs',
  'workReports',
  'attendance',
  'corrections',
  'leaveRequests',
  'leaveAdjustments',
  'assets',
  'approvals',
  'shoots',
  'mediaContacts',
  'savedViews',
  'notifications',
  'audit',
] as const satisfies readonly TableName[];

export type SyncedTable = (typeof SYNCED)[number];
const SYNCED_SET: ReadonlySet<string> = new Set(SYNCED);
export const isSynced = (t: TableName): t is SyncedTable => SYNCED_SET.has(t);

/** The table's name in Postgres: plan_versions for planVersions. */
export const sqlName = (t: TableName): string => t.replace(/[A-Z]/g, (ch) => `_${ch.toLowerCase()}`);

export interface PulledRow {
  id: ID;
  /** The row's revision: sent back with a change so the database can tell if someone else got there first. */
  rev: number;
  data: { id: ID } & Record<string, unknown>;
}

export interface PullResult {
  /** The signed-in person's id in the app. */
  me: ID;
  /** The database's clock when it answered: the next pull asks for what changed since. */
  at: string;
  /** True when this is everything the person may see, not only what changed. */
  full: boolean;
  tables: Partial<Record<SyncedTable, PulledRow[]>>;
  /** Rows that are gone for this person: deleted, or changed into something they may not see. */
  gone: Partial<Record<SyncedTable, ID[]>>;
}

export interface Change {
  t: SyncedTable;
  op: 'put' | 'del';
  /** The tenant the row belongs to. Null for a person's own account and for the workspace itself. */
  tenant: ID | null;
  id: ID;
  data?: unknown;
  /** The revision the change was made from. None for a new row. */
  rev?: number | null;
}

export interface PushResult {
  at: string;
  revs: Array<{ t: SyncedTable; id: ID; rev: number }>;
}

/** One person's way in, as the workspace's owner is shown it. Never the password itself. */
export interface SignIn {
  userId: ID;
  /** There is a sign-in for them. */
  account: boolean;
  /** A password has been set for it, by the owner or by the admin script. */
  password: boolean;
}

export interface Transport {
  pull(since: string | null): Promise<PullResult>;
  push(changes: Change[]): Promise<PushResult>;
  /** Owner only: who in a workspace has a sign-in, and who has had a password set. */
  signIns(tenant: ID): Promise<SignIn[]>;
  /** Owner only: set a person's password, making their sign-in first if they have none. */
  setSignIn(tenant: ID, person: ID, password: string): Promise<{ created: boolean; email: string }>;
}
