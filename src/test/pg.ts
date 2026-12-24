/**
 * A real Postgres, in process, for the tests: the migrations in supabase/migrations applied to
 * PGlite, with the two things Supabase provides stood in for (the roles, and `auth.uid()`).
 *
 *   const db = await openDb();
 *   await seedDb(db, tables);
 *   const anjali = as(db, 'u_anjali');      // a Transport: the same two calls the app makes
 *   const { tables } = await anjali.pull(null);
 *
 * Every call runs as the `authenticated` role with that person's sign-in, exactly as a request
 * through the API does, so what a test sees is what the database would let that person see.
 */
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { RepoError, type ID, type TableName, type Tables } from '@/domain/types';
import { SYNCED, sqlName, type Change, type PullResult, type PushResult, type SignIn, type Transport } from '@/data/remote/types';

const SHIM = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin;
  create schema auth;
  -- The columns of Supabase's own tables that the migrations read or write, with its types and defaults.
  create table auth.users (
    id uuid primary key, instance_id uuid, aud varchar, role varchar, email varchar unique,
    encrypted_password varchar, email_confirmed_at timestamptz,
    confirmation_token varchar, recovery_token varchar, email_change_token_new varchar, email_change varchar,
    raw_app_meta_data jsonb, raw_user_meta_data jsonb, created_at timestamptz, updated_at timestamptz,
    is_sso_user boolean not null default false, is_anonymous boolean not null default false);
  create table auth.identities (
    id uuid primary key default gen_random_uuid(), provider_id text not null,
    user_id uuid not null references auth.users (id) on delete cascade,
    identity_data jsonb not null, provider text not null, created_at timestamptz, updated_at timestamptz,
    unique (provider_id, provider));
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade);
  -- Supabase keeps the hashing functions in a schema of their own.
  create schema extensions;
  create extension pgcrypto with schema extensions;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub', '')::uuid
  $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  grant usage on schema public to anon, authenticated;
`;

/** The migrations as they are on disk, in order: the same files `supabase db push` sends. */
const MIGRATIONS = import.meta.glob<string>('../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true });

export async function openDb(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(SHIM);
  for (const file of Object.keys(MIGRATIONS).sort()) await db.exec(MIGRATIONS[file]!);
  return db;
}

/** A stable sign-in id for a sample person. */
export function authIdOf(userId: ID): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < userId.length; i++) {
    h1 = Math.imul(h1 ^ userId.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 + userId.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  const hex = (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).repeat(2);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Put the app's tables in the database as they are, and give every person a sign-in. */
export async function seedDb(db: PGlite, tables: Tables): Promise<void> {
  // One transaction: the links between rows (a seat to its role, a task to its board) are checked at the end.
  await db.transaction(async (tx) => {
    await tx.query(`insert into app.tenants (id, data) select d->>'id', d from jsonb_array_elements($1::jsonb) d`, [JSON.stringify(tables.tenants)]);
    await tx.query(`insert into app.users (id, data) select d->>'id', d from jsonb_array_elements($1::jsonb) d`, [JSON.stringify(tables.users)]);
    for (const t of SYNCED) {
      if (t === 'tenants' || t === 'users') continue;
      const rows = tables[t] as unknown[];
      if (!rows.length) continue;
      await tx.query(`insert into app.${sqlName(t)} (tenant_id, id, data) select d->>'tenantId', d->>'id', d from jsonb_array_elements($1::jsonb) d`, [JSON.stringify(rows)]);
    }
    // The sign-ins come last, each tied to its person by hand, as the admin script ties them.
    await tx.query(`insert into auth.users (id, email) select (d->>'id')::uuid, d->>'email' from jsonb_array_elements($1::jsonb) d`, [JSON.stringify(tables.users.map((u) => ({ id: authIdOf(u.id), email: u.email })))]);
    await tx.query(`update app.users u set auth_id = (d->>'auth')::uuid from jsonb_array_elements($1::jsonb) d where u.id = d->>'id'`, [JSON.stringify(tables.users.map((u) => ({ id: u.id, auth: authIdOf(u.id) })))]);
  });
}

/**
 * Tell the database what time it is. The tests run on a pinned date, and a check-in is held to
 * the database's clock: this is the one row the clock reads before it reads the real one.
 */
export async function setDbClock(db: PGlite, ts: string | null): Promise<void> {
  await db.query(`delete from app.clock_override`);
  if (ts) await db.query(`insert into app.clock_override (at) values ($1)`, [ts]);
}

/** Make a sign-in for one person and tie it to them: what scripts/workspace.mjs does for someone added later. */
export async function giveSignIn(db: PGlite, userId: ID, email: string): Promise<void> {
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [authIdOf(userId), email]);
  await db.query(`update app.users set auth_id = $1 where id = $2 and auth_id is null`, [authIdOf(userId), userId]);
}

interface PgError {
  code?: string;
  message?: string;
  detail?: string;
}

function refusal(e: unknown): Error {
  const pg = e as PgError;
  if (pg && pg.code === 'P0001') {
    const kind = pg.detail === 'conflict' || pg.detail === 'not_found' || pg.detail === 'validation' ? pg.detail : 'forbidden';
    return new RepoError(kind, pg.message ?? 'That was refused.');
  }
  return e instanceof Error ? e : new Error(String(e));
}

async function call<T>(db: PGlite, authId: string | null, sql: string, params: unknown[]): Promise<T> {
  try {
    return await db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(authId ? { sub: authId, role: 'authenticated' } : {})]);
      await tx.exec(`set local role ${authId ? 'authenticated' : 'anon'}`);
      const res = await tx.query<{ out: T }>(sql, params);
      return res.rows[0]!.out;
    });
  } catch (e) {
    throw refusal(e);
  }
}

/** The calls the app makes, made as one person. `null` is somebody who has not signed in. */
export function as(db: PGlite, userId: ID | null): Transport {
  return through(db, userId ? authIdOf(userId) : null);
}

/** The same calls made under a sign-in's own id: for a sign-in the database made itself. */
export function through(db: PGlite, authId: string | null): Transport {
  return {
    pull: (since: string | null) => call<PullResult>(db, authId, `select public.pull($1::timestamptz) as out`, [since]),
    push: (changes: Change[]) => call<PushResult>(db, authId, `select public.push($1::jsonb) as out`, [JSON.stringify(changes)]),
    signIns: (tenant: ID) => call<SignIn[]>(db, authId, `select public.sign_ins($1) as out`, [tenant]),
    setSignIn: (tenant: ID, person: ID, password: string) => call<{ created: boolean; email: string }>(db, authId, `select public.set_sign_in($1, $2, $3) as out`, [tenant, person, password]),
  };
}

/** Read a table straight from the database, past every rule: what is really stored. */
export async function stored<K extends TableName>(db: PGlite, table: K): Promise<Tables[K]> {
  const res = await db.query<{ data: Tables[K][number] }>(`select data from app.${sqlName(table)} order by seq`);
  return res.rows.map((r) => r.data) as Tables[K];
}
