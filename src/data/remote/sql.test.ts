import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { PERMISSION_KEYS, scopesOf } from '@/domain/permissions';
import { buildSeed, SEED } from '@/data/seed';
import { as, openDb, seedDb } from '@/test/pg';

let db: PGlite;
const TODAY = '2026-12-02';
const NOW = '2026-12-02T06:00:00.000Z';

beforeAll(async () => {
  db = await openDb();
  await seedDb(db, buildSeed(TODAY, NOW));
}, 120_000);

describe('the database', () => {
  it('knows the same permissions, with the same levels, as the app', async () => {
    const res = await db.query<{ key: string; scopes: string[] }>('select key, scopes from app.permission_keys');
    const inDb = Object.fromEntries(res.rows.map((r) => [r.key, r.scopes]));
    expect(Object.keys(inDb).sort()).toEqual([...PERMISSION_KEYS].sort());
    for (const k of PERMISSION_KEYS) expect(inDb[k], k).toEqual(scopesOf(k));
  });

  it('answers the owner with their own workspace and nobody else’s', async () => {
    const got = await as(db, SEED.ownerUserId).pull(null);
    expect(got.me).toBe(SEED.ownerUserId);
    expect(got.full).toBe(true);
    expect(got.tables.tenants!.map((t) => t.id)).toEqual([SEED.reformTenantId]);
    expect(got.tables.tasks!.length).toBeGreaterThan(50);
    for (const row of got.tables.tasks!) expect(row.data.tenantId).toBe(SEED.reformTenantId);
  });

  it('refuses somebody who has not signed in', async () => {
    await expect(as(db, null).pull(null)).rejects.toThrow();
  });
});
