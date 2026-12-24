/**
 * Arriving, signing in and signing out with a database behind the app, and what the
 * database-backed build shows of the navigation.
 *
 * The backend here is the in-process Postgres with a stand-in for the password check;
 * everything after the sign-in (who the person is, what they are handed) is the real thing.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { setNowForTests } from '@/data/clock';
import { buildSeed, SEED } from '@/data/seed';
import { currentSession, getAuth, resolveSession, setAuth, signOut } from '@/data/session';
import { store } from '@/data/store';
import { buildView } from '@/data/view';
import { RepoError, type ID, type Tables } from '@/domain/types';
import { responsibleId } from '@/domain/tasks';
import { canOpen, homeFor, visibleNav } from '@/shell/nav';
import { as, openDb, seedDb, stored } from '@/test/pg';
import { isLive, setRemoteForTests } from './config';
import { connect, disconnect, mayRunMonth, runMonth, signInLive, type Backend } from './live';
import { settled, SignedOutError } from './sync';

const TODAY = '2026-12-02';
const NOW = '2026-12-02T06:00:00.000Z';
const PASSWORD = 'only-for-this-test';

let db: PGlite;
let sample: Tables;

beforeAll(async () => {
  setNowForTests(NOW);
  sample = buildSeed(TODAY, NOW);
  db = await openDb();
  await seedDb(db, sample);
}, 120_000);

afterEach(() => {
  disconnect();
  setRemoteForTests(false);
});

/** The database, with a sign-in that knows one password and whoever `who` says is signed in on this browser. */
function backend(who: ID | null = null, known: Record<string, ID> = {}): Backend & { who: ID | null } {
  const b: Backend & { who: ID | null } = {
    who,
    pull: (since) => (b.who ? as(db, b.who).pull(since) : Promise.reject(new SignedOutError())),
    push: (changes) => (b.who ? as(db, b.who).push(changes) : Promise.reject(new SignedOutError())),
    signIns: (tenant) => (b.who ? as(db, b.who).signIns(tenant) : Promise.reject(new SignedOutError())),
    setSignIn: (tenant, person, password) => (b.who ? as(db, b.who).setSignIn(tenant, person, password) : Promise.reject(new SignedOutError())),
    signedIn: async () => b.who != null,
    async signIn(email, password) {
      const user = sample.users.find((u) => u.email === email.trim().toLowerCase());
      const id = known[email] ?? user?.id;
      if (!id || password !== PASSWORD) throw new RepoError('forbidden', 'That email and password do not match. Check both and try again.');
      b.who = id;
    },
    async signOut() {
      b.who = null;
    },
    async setPassword() {},
    onSignedOut() {},
  };
  return b;
}

const emailOf = (id: ID) => sample.users.find((u) => u.id === id)!.email;
const rows = () => store.getState().tables;

describe('arriving', () => {
  it('with nobody signed in, the app is ready and holds nothing', async () => {
    expect(await connect(backend(), { watch: false })).toBe(false);
    expect(store.getState().ready).toBe(true);
    expect(rows().tasks).toHaveLength(0);
    expect(rows().users).toHaveLength(0);
    expect(resolveSession(rows()).kind).toBe('signed_out');
  });

  it('with a sign-in already on this browser, the person is in their workspace without being asked again', async () => {
    expect(await connect(backend(SEED.ownerUserId), { watch: false })).toBe(true);
    const s = currentSession()!;
    expect(s.user.id).toBe(SEED.ownerUserId);
    expect(s.tenant.id).toBe(SEED.reformTenantId);
    expect(rows().tasks.length).toBeGreaterThan(50);
  });

  it('signs in with the right password, and not with a wrong one', async () => {
    const b = backend();
    await connect(b, { watch: false });
    await expect(signInLive(emailOf('u_anjali'), 'a guess')).rejects.toThrow(/do not match/);
    expect(getAuth().userId).toBeNull();
    await expect(signInLive('', PASSWORD)).rejects.toThrow(/work email/);
    await expect(signInLive(emailOf('u_anjali'), '')).rejects.toThrow(/password/);
    await signInLive(emailOf('u_anjali'), PASSWORD);
    expect(currentSession()!.user.id).toBe('u_anjali');
    // The browser holds what Anjali may see, and no more: nothing of the other workspace, nobody's pay.
    expect(rows().tenants.map((t) => t.id)).toEqual([SEED.reformTenantId]);
    expect(rows().members.filter((m) => m.userId !== 'u_anjali').every((m) => m.hr.salary == null)).toBe(true);
  });

  it('who the person is comes from the database, not from what the browser remembers', async () => {
    // The browser claims to be the owner; the sign-in is Anjali's.
    setAuth({ userId: SEED.ownerUserId, tenantId: SEED.reformTenantId, actingAs: null });
    await connect(backend('u_anjali'), { watch: false });
    expect(currentSession()!.user.id).toBe('u_anjali');
  });

  it('signing out empties the browser of the workspace', async () => {
    const b = backend(SEED.ownerUserId);
    await connect(b, { watch: false });
    expect(rows().clients.length).toBeGreaterThan(0);
    signOut();
    expect(b.who).toBeNull();
    expect(rows().clients).toHaveLength(0);
    expect(rows().users).toHaveLength(0);
    expect(resolveSession(rows()).kind).toBe('signed_out');
  });

  it('a sign-in with no person behind it is turned away, and does not stay signed in', async () => {
    const b = backend(null, { 'stranger@nowhere.example': 'u_nobody_at_all' });
    await connect(b, { watch: false });
    await expect(signInLive('stranger@nowhere.example', PASSWORD)).rejects.toThrow(/not linked to a person/);
    expect(b.who).toBeNull();
    expect(getAuth().userId).toBeNull();
  });

  it('someone in two workspaces gets both, and each one’s rows stay apart', async () => {
    await connect(backend(SEED.bothTenantsUserId), { watch: false });
    expect(rows().tenants.map((t) => t.id).sort()).toEqual([SEED.reformTenantId, SEED.secondTenantId].sort());
    const s = currentSession()!;
    const v = buildView(rows(), s, TODAY);
    expect(v.tasks.every((t) => t.tenantId === s.tenant.id)).toBe(true);
  });
});

describe('the monthly run', () => {
  const planned = async () => (await stored(db, 'tasks')).filter((t) => t.tenantId === SEED.reformTenantId && t.origin === 'plan' && t.workMonth === '2026-12');

  it('is run by someone who plans for the whole agency, and by nobody else', async () => {
    await connect(backend('u_anjali'), { watch: false });
    expect(mayRunMonth(currentSession()!)).toBe(false);
    disconnect();
    await connect(backend(SEED.ownerUserId), { watch: false });
    expect(mayRunMonth(currentSession()!)).toBe(true);
  });

  it('makes what is missing from this month, once, and saves it', async () => {
    const before = await planned();
    expect(before.length).toBeGreaterThan(20);
    // A client's planned work for the month goes missing (as if the run had never reached them).
    const client = before[0]!.clientId!;
    const lost = before.filter((t) => t.clientId === client && !t.completedAt && !t.cancelledAt);
    const untouched = lost.filter((t) => sample.tasks.find((x) => x.id === t.id) && !sample.taskComments.some((c) => c.taskId === t.id) && !sample.timeLogs.some((l) => l.taskId === t.id) && !sample.approvals.some((a) => a.taskId === t.id) && !sample.fileLinks.some((f) => f.taskId === t.id));
    expect(untouched.length).toBeGreaterThan(0);
    await db.query(`delete from app.task_events where task_id = any($1)`, [untouched.map((t) => t.id)]).catch(() => db.query(`delete from app.task_events where data->>'taskId' = any($1)`, [untouched.map((t) => t.id)]));
    await db.query(`delete from app.notifications where data->>'link' like any($1)`, [untouched.map((t) => `%${t.id}%`)]);
    await db.query(`delete from app.tasks where id = any($1)`, [untouched.map((t) => t.id)]);
    expect((await planned()).length).toBe(before.length - untouched.length);

    // A designer arriving changes nothing.
    await connect(backend('u_anjali'), { watch: false });
    await settled();
    expect((await planned()).length).toBe(before.length - untouched.length);
    disconnect();

    // The owner arriving puts the month right.
    await connect(backend(SEED.ownerUserId), { watch: false });
    await settled();
    const after = await planned();
    expect(after.length).toBe(before.length);
    expect(after.filter((t) => t.clientId === client).length).toBe(before.filter((t) => t.clientId === client).length);

    // And arriving again makes nothing more.
    disconnect();
    await connect(backend(SEED.ownerUserId), { watch: false });
    expect(runMonth()).toBe(0);
    await settled();
    expect((await planned()).length).toBe(before.length);
  });
});

describe('what the database-backed build shows', () => {
  it('lists only the pages that work from the database, and opens no others', async () => {
    await connect(backend(SEED.ownerUserId), { watch: false });
    const s = currentSession()!;
    const v = buildView(rows(), s, TODAY);
    // On the in-browser build the owner sees every section.
    expect(visibleNav(v).map((x) => x.key)).toEqual(['dashboard', 'leads', 'projects', 'clients', 'hr', 'settings']);
    setRemoteForTests(true);
    const nav = visibleNav(v);
    expect(nav.map((x) => x.key)).toEqual(['dashboard', 'projects', 'clients', 'hr', 'settings']);
    // Of the owner's dashboards one is live: Work, which reads only tasks, clients and plans. (My dashboard is for the people who do the work.)
    expect(nav.find((x) => x.key === 'dashboard')!.items.map((i) => i.to)).toEqual(['/dashboard/work']);
    // HR is in the database: attendance, leave, payroll, people, assets and the two calendars. Expenses and hiring wait.
    expect(nav.find((x) => x.key === 'hr')!.items.map((i) => i.to)).toEqual(['/hr/attendance', '/hr/leave', '/hr/payroll', '/hr/people', '/hr/assets', '/hr/calendar', '/hr/holidays']);
    // Everyone's daily report is a Projects page.
    expect(nav.find((x) => x.key === 'projects')!.items.map((i) => i.to)).toContain('/projects/reports');
    // Of the clients' pages: the list and the plans. Approvals, invoices and receipts wait for their tables.
    expect(nav.find((x) => x.key === 'clients')!.items.map((i) => i.to)).toEqual(['/clients', '/clients/plans']);
    expect(nav.find((x) => x.key === 'settings')!.items.map((i) => i.to)).toEqual(['/settings/workspace', '/settings/people', '/settings/roles', '/settings/boards', '/settings/hr', '/settings/audit']);
    // The founder lands on the one dashboard there is.
    expect(homeFor(v)).toBe('/dashboard/work');
    for (const path of ['/leads', '/clients/invoices', '/clients/invoices/new', '/clients/receipts', '/clients/approvals', '/hr/expenses', '/hr/hiring', '/dashboard', '/dashboard/attendance', '/settings/catalogue']) {
      expect(isLive(path), path).toBe(false);
      expect(canOpen(v, path), path).toBe(false);
    }
    for (const path of ['/', '/dashboard/work', '/projects', '/projects/reports', '/projects/board/posters', '/projects/calendar', '/clients', '/clients/c_01', '/clients/plans', '/hr/attendance', '/hr/leave', '/hr/payroll', '/hr/people', '/hr/people/u_anjali', '/hr/assets', '/settings/boards', '/settings/hr']) expect(canOpen(v, path), path).toBe(true);
  });

  it('still keeps a person out of a live page their role does not open', async () => {
    await connect(backend('u_anjali'), { watch: false });
    const v = buildView(rows(), currentSession()!, TODAY);
    setRemoteForTests(true);
    expect(canOpen(v, '/settings/people')).toBe(false);
    expect(canOpen(v, '/projects/my-work')).toBe(true);
    // A designer's home is her own dashboard.
    expect(homeFor(v)).toBe('/dashboard/me');
    expect(canOpen(v, '/dashboard/work')).toBe(false);
    // HR is hers as far as her own attendance and leave go; pay and the assets are not.
    expect(canOpen(v, '/hr/attendance')).toBe(true);
    expect(canOpen(v, '/hr/payroll')).toBe(false);
    expect(canOpen(v, '/hr/assets')).toBe(false);
    // Her role sees the clients she works for, so their pages are hers to open; adding one is not.
    expect(visibleNav(v).map((x) => x.key)).toEqual(v.can('clients.view') ? ['dashboard', 'projects', 'clients', 'hr'] : ['dashboard', 'projects', 'hr']);
    expect(v.can('clients.create')).toBe(false);
  });
});
