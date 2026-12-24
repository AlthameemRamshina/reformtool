/**
 * Reform Media's starting rows as they go into the database, and the check that the database
 * hands a person exactly what the app would show them.
 *
 * Used by scripts/workspace.mjs, which runs it in Node through Vite. The app in the browser
 * never loads this file.
 */
import { dateOfTs } from '@/lib/dates';
import type { ID, TableName, Tables } from '@/domain/types';
import { now } from '../clock';
import { runMonthFor } from '../jobs';
import { buildReform, REFORM } from '../reform';
import { resolveSession } from '../session';
import { emptyTables, receive, store } from '../store';
import { buildView, type View } from '../view';
import { merge } from './sync';
import { SYNCED, sqlName, type PullResult, type SyncedTable } from './types';

const TZ = 'Asia/Kolkata';

export interface StartingRows {
  tenant: { id: ID; name: string };
  owner: { id: ID; name: string };
  /** The tables the database holds, in the order they go in, under their names there. */
  tables: Array<{ name: string; rows: unknown[] }>;
}

/**
 * The workspace as the app builds it on a first start: the people, the clients and their
 * plans, the boards, the favourite views, and this month's tasks made from the plans.
 */
export function startingRows(): StartingRows {
  const ts = now();
  const built = buildReform(dateOfTs(ts, TZ), ts);
  // Only the people with a seat go in: the platform's own login is not part of any workspace.
  const seated = new Set(built.members.map((m) => m.userId));
  built.users = built.users.filter((u) => seated.has(u.id)).map(({ sample: _sample, ...u }) => u);
  // This is the real workspace, not a sample of one.
  built.tenants = built.tenants.map(({ sample: _sample, ...t }) => t);
  receive(built);
  for (const t of built.tenants) runMonthFor(t.id);
  const all = store.getState().tables;
  const order: SyncedTable[] = ['tenants', 'users', 'roles', ...SYNCED.filter((t) => t !== 'tenants' && t !== 'users' && t !== 'roles')];
  const tenant = all.tenants.find((t) => t.id === REFORM.tenantId)!;
  const owner = all.users.find((u) => u.id === REFORM.ownerUserId)!;
  return { tenant: { id: tenant.id, name: tenant.name }, owner: { id: owner.id, name: owner.name }, tables: order.map((t) => ({ name: sqlName(t), rows: all[t] as unknown[] })) };
}

/**
 * One statement that puts the starting rows in, so they all go in or none do. Its one
 * parameter is the rows as JSON: `{ tenants: […], users: […], members: […], … }`.
 */
export function seedStatement(tables: StartingRows['tables']): { query: string; doc: Record<string, unknown[]> } {
  const parts = ['d as (select $1::jsonb as j)'];
  for (const t of tables) {
    const cols = t.name === 'tenants' || t.name === 'users' ? `(id, data) select x->>'id', x` : `(tenant_id, id, data) select x->>'tenantId', x->>'id', x`;
    parts.push(`i_${t.name} as (insert into app.${t.name} ${cols} from d, jsonb_array_elements(coalesce(d.j->'${t.name}', '[]'::jsonb)) x returning 1)`);
  }
  const query = `with ${parts.join(',\n')} select ${tables.map((t) => `(select count(*)::int from i_${t.name}) as ${t.name}`).join(', ')}`;
  return { query, doc: Object.fromEntries(tables.map((t) => [t.name, t.rows])) };
}

/**
 * The rules a workspace needs that joined the database after it was seeded: today, the leave
 * types, without which nobody can ask for leave. They are the ones the app starts every
 * workspace with; the owner changes them in Settings.
 */
export function laterRows(): StartingRows['tables'] {
  const ts = now();
  const built = buildReform(dateOfTs(ts, TZ), ts);
  return [{ name: sqlName('leaveTypes'), rows: built.leaveTypes.map(({ sample: _sample, ...t }) => t) }];
}

/** The names of the database's tables, for reading them back whole. */
export const TABLES: Array<{ name: string; table: SyncedTable }> = SYNCED.map((t) => ({ name: sqlName(t), table: t }));

const FIELDS = ['users', 'members', 'roles', 'boards', 'stages', 'services', 'packages', 'shifts', 'holidays', 'companyDays', 'clients', 'retainers', 'planVersions', 'fileLinks', 'tasks', 'ledger', 'taskEvents', 'taskComments', 'timeLogs', 'workReports', 'leaveTypes', 'attendance', 'corrections', 'leaveRequests', 'leaveAdjustments', 'assets', 'approvals', 'shoots', 'mediaContacts', 'savedViews', 'notifications', 'audit'] as const;

const plain = (rows: unknown): Array<{ id: string }> => (JSON.parse(JSON.stringify(rows)) as Array<{ id: string }>).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * What a View works out from rows the person is not shown whole: who is away on which day, the
 * leave that a day of attendance has to be read with, and whose birthday falls when. Flattened
 * and sorted, so two Views can be compared.
 */
export function derived(v: View): Record<'away' | 'attendanceLeave' | 'birthdays', string[]> {
  const away: string[] = [];
  for (const [userId, days] of v.away) for (const [date, share] of days) away.push(`${userId} ${date} ${share}`);
  const leave: string[] = [];
  for (const [userId, days] of v.attendanceLeave) for (const [date, x] of days) leave.push(`${userId} ${date} ${x.half ?? 'whole'} ${x.paid ? 'paid' : 'unpaid'}`);
  const birthdays = [...v.birthdays].map(([userId, md]) => `${userId} ${md}`);
  return { away: away.sort(), attendanceLeave: leave.sort(), birthdays: birthdays.sort() };
}

export interface Compared {
  /** What the person sees, by part of the workspace. */
  counts: Record<string, number>;
  /** Where the database and the app disagree. Empty is the answer wanted. */
  differences: string[];
}

/**
 * Does what the database handed this person build the same workspace the app's own rules
 * would show them? `everything` is every row the database holds, read past its rules.
 */
export function compare(everything: Record<string, unknown[]>, mine: PullResult, userId: ID, tenantId: ID): Compared {
  const whole = emptyTables();
  for (const { name, table } of TABLES) (whole as unknown as Record<TableName, unknown[]>)[table] = everything[name] ?? [];
  const theirs = merge(emptyTables(), mine, new Map());
  const today = dateOfTs(now(), TZ);
  const view = (tables: Tables) => {
    const st = resolveSession(tables, { userId, tenantId, actingAs: null });
    if (st.kind !== 'ok') throw new Error(`no session for ${userId}: ${st.kind}`);
    return buildView(tables, st.session, today);
  };
  const want = view(whole);
  const got = view(theirs);
  const counts: Record<string, number> = {};
  const differences: string[] = [];
  for (const f of FIELDS) {
    const a = plain(got[f]);
    const b = plain(want[f]);
    counts[f] = a.length;
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    const ids = new Set(b.map((r) => r.id));
    const extra = a.filter((r) => !ids.has(r.id)).length;
    const have = new Set(a.map((r) => r.id));
    const missing = b.filter((r) => !have.has(r.id)).length;
    differences.push(`${f}: the database gave ${a.length}, the app would show ${b.length}${extra ? `, ${extra} too many` : ''}${missing ? `, ${missing} missing` : ''}${!extra && !missing ? ', same rows but a field differs' : ''}`);
  }
  const a = derived(got);
  const b = derived(want);
  for (const k of ['away', 'attendanceLeave', 'birthdays'] as const) {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) differences.push(`${k}: the database's rows give ${a[k].length} entries, the app would work out ${b[k].length}`);
  }
  // Nothing of another workspace, in any table.
  for (const { table } of TABLES) {
    if (table === 'tenants' || table === 'users') continue;
    const stray = (theirs[table] as unknown as Array<{ tenantId: ID }>).filter((r) => r.tenantId !== tenantId).length;
    if (stray) differences.push(`${table}: ${stray} row${stray === 1 ? '' : 's'} of another workspace`);
  }
  return { counts, differences };
}
