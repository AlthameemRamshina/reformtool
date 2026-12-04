/**
 * Reform Media's real starting rows, put in a real Postgres the way scripts/workspace.mjs
 * puts them in the hosted one, and every person signed in against them.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { setNowForTests } from '@/data/clock';
import { REFORM } from '@/data/reform';
import { as, authIdOf, openDb } from '@/test/pg';
import { compare, seedStatement, startingRows, TABLES, type StartingRows } from './starting';

let db: PGlite;
let start: StartingRows;
const rowsOf = (name: string) => start.tables.find((t) => t.name === name)!.rows as Array<Record<string, unknown>>;

beforeAll(async () => {
  setNowForTests('2026-12-05T04:00:00.000Z');
  start = startingRows();
  db = await openDb();
  const { query, doc } = seedStatement(start.tables);
  await db.query(query, [JSON.stringify(doc)]);
  // The sign-ins, made after the people as the script makes them: the database ties each to its person by email.
  for (const u of rowsOf('users')) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [authIdOf(u.id as string), u.email]);
}, 120_000);

describe('the workspace that goes into the database', () => {
  it('is one tenant, Reform Media, owned by Ramshina Mahmood', () => {
    expect(rowsOf('tenants')).toHaveLength(1);
    expect(start.tenant).toEqual({ id: REFORM.tenantId, name: 'Reform Media' });
    expect(start.owner).toEqual({ id: REFORM.ownerUserId, name: 'Ramshina Mahmood' });
    const seat = rowsOf('members').find((m) => m.userId === REFORM.ownerUserId)!;
    const role = rowsOf('roles').find((r) => r.id === seat.roleId)!;
    expect(role.system).toBe('owner');
    // Every row belongs to that one tenant.
    for (const t of start.tables) {
      if (t.name === 'tenants' || t.name === 'users') continue;
      expect((t.rows as Array<{ tenantId: string }>).every((r) => r.tenantId === REFORM.tenantId), t.name).toBe(true);
    }
  });

  it('holds the team, the clients, this month’s tasks and the favourite views, and no platform login', () => {
    // The founder and the 18 people of the job descriptions.
    expect(rowsOf('users')).toHaveLength(19);
    expect(rowsOf('users').some((u) => u.platformAdmin)).toBe(false);
    expect(rowsOf('users').some((u) => 'sample' in u)).toBe(false);
    expect('sample' in rowsOf('tenants')[0]!).toBe(false);
    expect(rowsOf('members')).toHaveLength(19);
    expect(rowsOf('clients')).toHaveLength(9);
    expect(rowsOf('saved_views')).toHaveLength(13);
    const tasks = rowsOf('tasks');
    expect(tasks.length).toBeGreaterThan(100);
    expect(tasks.every((t) => t.origin === 'plan' && t.workMonth === '2026-12')).toBe(true);
    // Each has its "created" line in its history.
    expect(rowsOf('task_events').length).toBe(tasks.length);
  });

  it('went in whole', async () => {
    for (const t of start.tables) {
      const res = await db.query<{ n: number }>(`select count(*)::int as n from app.${t.name}`);
      expect(res.rows[0]!.n, t.name).toBe(t.rows.length);
    }
    const linked = await db.query<{ n: number }>(`select count(*)::int as n from app.users where auth_id is not null`);
    expect(linked.rows[0]!.n).toBe(19);
  });

  it('shows every person exactly what the app’s own rules would', async () => {
    const everything: Record<string, unknown[]> = {};
    for (const { name } of TABLES) everything[name] = (await db.query<{ data: unknown }>(`select data from app.${name} order by seq`)).rows.map((r) => r.data);
    const seen: Record<string, number> = {};
    for (const u of rowsOf('users')) {
      const mine = await as(db, u.id as string).pull(null);
      expect(mine.me).toBe(u.id);
      const res = compare(everything, mine, u.id as string, REFORM.tenantId);
      expect(res.differences, `${u.name as string}`).toEqual([]);
      seen[u.id as string] = res.counts.tasks!;
    }
    // The founder sees all of it; not everybody does.
    expect(seen[REFORM.ownerUserId]).toBe(rowsOf('tasks').length);
    expect(Object.values(seen).some((n) => n < rowsOf('tasks').length)).toBe(true);
  });
});
