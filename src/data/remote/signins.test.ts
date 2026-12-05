/**
 * Sign-ins looked after from the app: the owner sees who can sign in, sets a person's
 * password, and so makes the sign-in of someone added since. Run against a real Postgres with
 * the migrations applied; the passwords here are this test's own and exist nowhere else.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { invitePerson } from '@/data/actions';
import { setNowForTests } from '@/data/clock';
import { buildSeed, SEED } from '@/data/seed';
import { setAuth } from '@/data/session';
import type { ID, Tables } from '@/domain/types';
import { as, authIdOf, openDb, seedDb, stored, through } from '@/test/pg';
import { start, stop } from './sync';

const TODAY = '2026-12-02';
const NOW = '2026-12-02T06:00:00.000Z';
const OWNER = SEED.ownerUserId;
const REFORM = SEED.reformTenantId;
const SECOND = SEED.secondTenantId;
const PASSWORD = 'a test password';

let db: PGlite;
let sample: Tables;

beforeAll(async () => {
  setNowForTests(NOW);
  sample = buildSeed(TODAY, NOW);
  db = await openDb();
  await seedDb(db, sample);
}, 120_000);

afterEach(() => {
  stop();
  setAuth({ userId: null, tenantId: null, actingAs: null });
});

const one = async <T>(sql: string, params: unknown[] = []): Promise<T> => (await db.query<T>(sql, params)).rows[0]!;
/** Does this password open this person's sign-in? Asked of the stored hash, the way a sign-in is checked. */
const opens = async (userId: ID, password: string): Promise<boolean> =>
  (await one<{ ok: boolean | null }>(`select a.encrypted_password = extensions.crypt($2, a.encrypted_password) as ok from app.users u join auth.users a on a.id = u.auth_id where u.id = $1`, [userId, password]))?.ok === true;
const reformOnly = (userId: ID) => sample.members.filter((m) => m.userId === userId).every((m) => m.tenantId === REFORM);

describe('who can sign in, as the owner is told it', () => {
  it('lists every person of the workspace, with nobody’s password set at first, and tells nobody but the owner', async () => {
    const list = await as(db, OWNER).signIns(REFORM);
    expect(list.map((s) => s.userId).sort()).toEqual(sample.members.filter((m) => m.tenantId === REFORM).map((m) => m.userId).sort());
    for (const s of list) expect(s).toMatchObject({ account: true, password: false });
    // Not somebody who manages people without being an owner, not another workspace's owner, not a stranger.
    const manager = sample.members.find((m) => m.tenantId === REFORM && m.status === 'active' && m.userId !== OWNER && sample.roles.find((r) => r.id === m.roleId)?.system !== 'owner')!;
    await expect(as(db, manager.userId).signIns(REFORM)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(as(db, SEED.secondOwnerUserId).signIns(REFORM)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(as(db, null).signIns(REFORM)).rejects.toThrow();
    // An owner is told about their own workspace only.
    const theirs = await as(db, SEED.secondOwnerUserId).signIns(SECOND);
    expect(theirs.every((s) => sample.members.some((m) => m.tenantId === SECOND && m.userId === s.userId))).toBe(true);
  });
});

describe('the owner sets a password', () => {
  it('for someone who has a sign-in: that password opens it, the old one stops, and whoever was signed in is signed out', async () => {
    const person = sample.members.find((m) => m.tenantId === REFORM && m.status === 'active' && m.userId !== OWNER && reformOnly(m.userId))!.userId;
    const account = authIdOf(person);
    await db.query(`insert into auth.sessions (user_id) values ($1), ($1)`, [account]);
    const before = await one<{ email: string }>(`select email from auth.users where id = $1`, [account]);

    const first = await as(db, OWNER).setSignIn(REFORM, person, PASSWORD);
    expect(first).toEqual({ created: false, email: before.email });
    expect(await opens(person, PASSWORD)).toBe(true);
    expect(await opens(person, 'something else')).toBe(false);
    // Stored the way Supabase stores one, never as typed.
    const row = await one<{ hash: string; app: { password_set_at?: string }; confirmed: string | null; sessions: number }>(
      `select a.encrypted_password as hash, a.raw_app_meta_data as app, a.email_confirmed_at as confirmed, (select count(*)::int from auth.sessions s where s.user_id = a.id) as sessions from auth.users a where a.id = $1`,
      [account],
    );
    expect(row.hash).toMatch(/^\$2a\$10\$.{53}$/);
    expect(row.hash).not.toContain(PASSWORD);
    expect(row.app.password_set_at).toBeTruthy();
    expect(row.confirmed).toBeTruthy();
    expect(row.sessions).toBe(0);
    // Still the same person, and still able to arrive.
    expect((await one<{ auth_id: string }>(`select auth_id from app.users where id = $1`, [person])).auth_id).toBe(account);
    expect(await start(as(db, person), { watch: false })).toBe(person);
    stop();
    expect((await as(db, OWNER).signIns(REFORM)).find((s) => s.userId === person)).toMatchObject({ account: true, password: true });

    // A second password replaces the first.
    await as(db, OWNER).setSignIn(REFORM, person, 'another test password');
    expect(await opens(person, 'another test password')).toBe(true);
    expect(await opens(person, PASSWORD)).toBe(false);
    // The password is in no row of the app's own.
    for (const t of ['users', 'members', 'audit', 'notifications'] as const) expect(JSON.stringify(await stored(db, t))).not.toContain(PASSWORD);
  });

  it('for their own account, and stays signed in', async () => {
    const account = authIdOf(OWNER);
    await db.query(`insert into auth.sessions (user_id) values ($1)`, [account]);
    expect(await as(db, OWNER).setSignIn(REFORM, OWNER, PASSWORD)).toMatchObject({ created: false });
    expect(await opens(OWNER, PASSWORD)).toBe(true);
    expect((await one<{ n: number }>(`select count(*)::int as n from auth.sessions where user_id = $1`, [account])).n).toBe(1);
  });

  it('for someone added since, which makes their sign-in the way Supabase writes one, and they arrive through it', async () => {
    await start(as(db, OWNER), { watch: false });
    setAuth({ userId: OWNER, tenantId: REFORM, actingAs: null });
    const roleId = sample.members.find((m) => m.userId === 'u_anjali')!.roleId;
    const added = await invitePerson({ name: 'Meera Thomas', email: 'Meera@Reform.example', roleId, title: 'Designer', boardIds: ['b_posters'], joinedOn: TODAY });
    stop();
    const person = added.user.id;
    expect((await as(db, OWNER).signIns(REFORM)).find((s) => s.userId === person)).toMatchObject({ account: false, password: false });
    // A stranger asked Supabase for an account on her address first. It is tied to nobody, so it goes.
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [authIdOf('a stranger'), 'meera@reform.example']);

    expect(await as(db, OWNER).setSignIn(REFORM, person, PASSWORD)).toEqual({ created: true, email: 'meera@reform.example' });
    expect((await db.query(`select 1 from auth.users where id = $1`, [authIdOf('a stranger')])).rows).toHaveLength(0);
    const { auth_id: account } = await one<{ auth_id: string }>(`select auth_id from app.users where id = $1`, [person]);
    expect(account).toMatch(/^[0-9a-f-]{36}$/);
    const made = await one<Record<string, unknown>>(`select * from auth.users where id = $1`, [account]);
    expect(made).toMatchObject({
      instance_id: '00000000-0000-0000-0000-000000000000',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'meera@reform.example',
      confirmation_token: '',
      recovery_token: '',
      email_change_token_new: '',
      email_change: '',
      raw_user_meta_data: { email_verified: true },
      is_sso_user: false,
      is_anonymous: false,
    });
    expect(made.email_confirmed_at).toBeTruthy();
    expect(made.raw_app_meta_data).toMatchObject({ provider: 'email', providers: ['email'] });
    const identity = await one<{ provider: string; provider_id: string; identity_data: Record<string, unknown> }>(`select provider, provider_id, identity_data from auth.identities where user_id = $1`, [account]);
    expect(identity).toEqual({ provider: 'email', provider_id: account, identity_data: { sub: account, email: 'meera@reform.example', email_verified: false, phone_verified: false } });
    expect(await opens(person, PASSWORD)).toBe(true);
    expect((await as(db, OWNER).signIns(REFORM)).find((s) => s.userId === person)).toMatchObject({ account: true, password: true });

    // She arrives through the sign-in the database made, and takes her seat.
    expect(await start(through(db, account), { watch: false })).toBe(person);
    setAuth({ userId: person, tenantId: REFORM, actingAs: null });
    stop();
    // Asking again changes the password and makes nothing new.
    expect(await as(db, OWNER).setSignIn(REFORM, person, 'another test password')).toEqual({ created: false, email: 'meera@reform.example' });
    expect((await one<{ n: number }>(`select count(*)::int as n from auth.users where email = 'meera@reform.example'`)).n).toBe(1);
  });
});

describe('who it is refused to', () => {
  it('anybody but the owner, an owner of another workspace, and passwords too short or too long', async () => {
    const person = sample.members.find((m) => m.tenantId === REFORM && m.status === 'active' && m.userId !== OWNER && m.userId !== 'u_anjali' && reformOnly(m.userId))!.userId;
    const hashBefore = await one<{ h: string | null }>(`select encrypted_password as h from auth.users where id = $1`, [authIdOf(person)]);
    // Everyone else in the workspace, whatever their role, their own account included.
    for (const m of sample.members.filter((x) => x.tenantId === REFORM && x.status === 'active' && sample.roles.find((r) => r.id === x.roleId)?.system !== 'owner')) {
      await expect(as(db, m.userId).setSignIn(REFORM, person, PASSWORD), m.userId).rejects.toMatchObject({ code: 'forbidden' });
      await expect(as(db, m.userId).setSignIn(REFORM, m.userId, PASSWORD), m.userId).rejects.toMatchObject({ code: 'forbidden' });
    }
    // Another workspace's owner cannot reach in, by this workspace's name or their own.
    await expect(as(db, SEED.secondOwnerUserId).setSignIn(REFORM, person, PASSWORD)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(as(db, SEED.secondOwnerUserId).setSignIn(SECOND, person, PASSWORD)).rejects.toMatchObject({ code: 'not_found' });
    await expect(as(db, null).setSignIn(REFORM, person, PASSWORD)).rejects.toThrow();
    await expect(as(db, OWNER).setSignIn(REFORM, person, 'too short')).rejects.toMatchObject({ code: 'validation', message: 'Use at least 10 characters.' });
    await expect(as(db, OWNER).setSignIn(REFORM, person, 'x'.repeat(73))).rejects.toMatchObject({ code: 'validation' });
    await expect(as(db, OWNER).setSignIn(REFORM, 'u_nobody', PASSWORD)).rejects.toMatchObject({ code: 'not_found' });
    expect(await one<{ h: string | null }>(`select encrypted_password as h from auth.users where id = $1`, [authIdOf(person)])).toEqual(hashBefore);
  });

  it('someone who has left, and someone who also sits in another workspace', async () => {
    const gone = sample.members.find((m) => m.tenantId === REFORM && m.status === 'deactivated')!;
    await expect(as(db, OWNER).setSignIn(REFORM, gone.userId, PASSWORD)).rejects.toMatchObject({ code: 'validation' });
    // Give a person of this workspace a seat in the other one: their password is no longer one owner's to set.
    const shared = sample.members.find((m) => m.tenantId === REFORM && m.status === 'active' && m.userId !== OWNER && reformOnly(m.userId))!;
    const role = sample.roles.find((r) => r.tenantId === SECOND && r.system !== 'owner')!;
    const seat = { ...shared, id: 'm_shared_seat', tenantId: SECOND, roleId: role.id, boardIds: [], managerId: null };
    await db.query(`insert into app.members (tenant_id, id, data) values ($1, $2, $3::jsonb)`, [SECOND, seat.id, JSON.stringify(seat)]);
    await expect(as(db, OWNER).setSignIn(REFORM, shared.userId, PASSWORD)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(as(db, SEED.secondOwnerUserId).setSignIn(SECOND, shared.userId, PASSWORD)).rejects.toMatchObject({ code: 'forbidden' });
    await db.query(`delete from app.members where tenant_id = $1 and id = $2`, [SECOND, seat.id]);
  });

  it('an address somebody else already signs in with', async () => {
    const [a, b] = sample.members.filter((m) => m.tenantId === REFORM && m.status === 'active' && m.userId !== OWNER && reformOnly(m.userId)).map((m) => m.userId) as [ID, ID];
    // B's sign-in was made on an address that A's record has since been given: A's password is not set over it.
    const emailA = sample.users.find((u) => u.id === a)!.email;
    await db.query(`update auth.users set email = $2 where id = $1`, [authIdOf(a), 'old-address@reform.example']);
    await db.query(`update auth.users set email = $2 where id = $1`, [authIdOf(b), emailA]);
    await expect(as(db, OWNER).setSignIn(REFORM, a, PASSWORD)).rejects.toMatchObject({ code: 'conflict' });
    // Put right, A's sign-in takes the address on A's record along with the password.
    await db.query(`update auth.users set email = $2 where id = $1`, [authIdOf(b), sample.users.find((u) => u.id === b)!.email]);
    expect(await as(db, OWNER).setSignIn(REFORM, a, PASSWORD)).toEqual({ created: false, email: emailA });
    expect((await one<{ email: string }>(`select email from auth.users where id = $1`, [authIdOf(a)])).email).toBe(emailA);
  });
});
