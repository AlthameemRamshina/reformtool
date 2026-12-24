/**
 * The database's rules against the app's own.
 *
 * The demo sample (two tenants, every role) is put in a real Postgres with the migrations
 * applied, and each person signs in through the same two calls the app makes. What the
 * database hands a person has to build exactly the View the in-browser store builds for them:
 * the same tasks, the same clients, the same blanks where they may not look.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { setNowForTests } from '@/data/clock';
import { buildSeed, SEED } from '@/data/seed';
import { resolveSession, setAuth } from '@/data/session';
import { emptyTables, store } from '@/data/store';
import { buildView, type View } from '@/data/view';
import type { ID, Tables } from '@/domain/types';
import { as, openDb, seedDb } from '@/test/pg';
import { addTaskComment, assignTask, checkIn, checkOut, createClient, createMonth, createTask, decideCorrection, decideLeave, deleteBoard, invitePerson, logTime, moveTask, pauseTimer, regulariseAttendance, requestCorrection, requestLeave, saveAsset, savePlan, saveReport, setBoardPeople, setPersonAccess, startTimer, stopTimer, updateClient } from '@/data/actions';
import { planFor } from '@/domain/plans';
import { responsibleId } from '@/domain/tasks';
import { RepoError } from '@/domain/types';
import { authIdOf, giveSignIn, setDbClock, stored } from '@/test/pg';
import { derived } from './starting';
import { refresh, settled, start, stop } from './sync';
import { SYNCED, type Change } from './types';

const TODAY = '2026-12-02';
const NOW = '2026-12-02T06:00:00.000Z';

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

/** The sample with only the tables the database holds: what the in-browser store would show of them. */
function held(): Tables {
  const t = emptyTables();
  for (const name of SYNCED) (t as unknown as Record<string, unknown[]>)[name] = sample[name] as unknown[];
  return t;
}

function viewOf(tables: Tables, userId: ID, tenantId: ID): View {
  const st = resolveSession(tables, { userId, tenantId, actingAs: null });
  if (st.kind !== 'ok') throw new Error(`${userId} has no session in ${tenantId}: ${st.kind}`);
  return buildView(tables, st.session, TODAY);
}

const FIELDS = ['users', 'members', 'roles', 'boards', 'stages', 'services', 'packages', 'shifts', 'holidays', 'companyDays', 'clients', 'retainers', 'planVersions', 'fileLinks', 'tasks', 'ledger', 'taskEvents', 'taskComments', 'timeLogs', 'workReports', 'leaveTypes', 'attendance', 'corrections', 'leaveRequests', 'leaveAdjustments', 'assets', 'approvals', 'shoots', 'mediaContacts', 'savedViews', 'notifications', 'audit'] as const;

const plain = (rows: unknown): Array<{ id: string }> => (JSON.parse(JSON.stringify(rows)) as Array<{ id: string }>).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

describe('what each person is handed', () => {
  it('builds the same View as the in-browser store, for every active person in both workspaces', async () => {
    const all = held();
    const seats = sample.members.filter((m) => m.status === 'active');
    expect(seats.length).toBeGreaterThan(20);
    for (const seat of seats) {
      const me = await start(as(db, seat.userId), { watch: false });
      expect(me).toBe(seat.userId);
      const want = viewOf(all, seat.userId, seat.tenantId);
      const got = viewOf(store.getState().tables, seat.userId, seat.tenantId);
      for (const f of FIELDS) expect(plain(got[f]), `${seat.userId} in ${seat.tenantId}: ${f}`).toEqual(plain(want[f]));
      // And what a View works out from rows the person is not shown whole: who is away, the leave under a day of attendance, birthdays.
      expect(derived(got), `${seat.userId} in ${seat.tenantId}: away, leave on attendance, birthdays`).toEqual(derived(want));
      // Nothing of a workspace they hold no seat in.
      const mine = new Set(sample.members.filter((m) => m.userId === seat.userId && m.status === 'active').map((m) => m.tenantId));
      for (const name of SYNCED) {
        if (name === 'tenants' || name === 'users') continue;
        for (const row of store.getState().tables[name] as unknown as Array<{ tenantId: ID }>) expect(mine.has(row.tenantId), `${seat.userId}: a ${name} row of ${row.tenantId}`).toBe(true);
      }
      stop();
    }
  }, 240_000);

  it('hands nothing to someone who has left, or who was never added', async () => {
    const gone = sample.members.find((m) => m.status === 'deactivated')!;
    await start(as(db, gone.userId), { watch: false });
    const t = store.getState().tables;
    expect(t.tasks).toEqual([]);
    expect(t.clients).toEqual([]);
    expect(t.members).toEqual([]);
    expect(SEED.reformTenantId).toBeTruthy();
  });
});

/** Sign in as a person and load what the database hands them, as the app does at start-up. */
async function enter(userId: ID, tenantId: ID = SEED.reformTenantId) {
  const link = as(db, userId);
  await start(link, { watch: false });
  setAuth({ userId, tenantId, actingAs: null });
  return link;
}
const tables = () => store.getState().tables;
const OWNER = SEED.ownerUserId;
const REFORM = SEED.reformTenantId;

describe('changes', () => {
  it('an action is saved to the database, and the next person to look sees it', async () => {
    await enter(OWNER);
    const task = tables().tasks.find((t) => t.tenantId === REFORM && t.boardId === 'b_posters' && !t.completedAt && !t.cancelledAt)!;
    await addTaskComment(task.id, 'Use the festival palette.');
    const saved = (await stored(db, 'taskComments')).filter((c) => c.taskId === task.id && c.body === 'Use the festival palette.');
    expect(saved).toHaveLength(1);
    expect(saved[0]!.authorId).toBe(OWNER);

    // Anjali is on the posters board, so the task and its new comment are hers to see.
    stop();
    await enter('u_anjali');
    expect(tables().taskComments.some((c) => c.id === saved[0]!.id)).toBe(true);
  });

  it('a new task goes in with its history, and only people who may see it are handed it', async () => {
    await enter(OWNER);
    const made = await createTask({ title: 'Launch film teaser', clientId: null, boardId: 'b_web', dueOn: '2026-12-18' });
    expect((await stored(db, 'tasks')).some((t) => t.id === made.id)).toBe(true);
    expect((await stored(db, 'taskEvents')).some((e) => e.taskId === made.id && e.kind === 'created')).toBe(true);
    stop();
    // Gokul is on the web board; Anjali is not, and the task has no client she works for.
    await enter('u_gokul');
    expect(tables().tasks.some((t) => t.id === made.id)).toBe(true);
    stop();
    await enter('u_anjali');
    expect(tables().tasks.some((t) => t.id === made.id)).toBe(false);
  });

  it('what the database refuses is undone on the screen, with its reason', async () => {
    // Anjali's own copy says she may; the database is asked all the same, and it is the database that decides.
    const link = await enter('u_anjali');
    const hidden = (await stored(db, 'tasks')).find((t) => t.tenantId === REFORM && t.boardId === 'b_web' && !tables().tasks.some((x) => x.id === t.id && x.title !== ''))!;
    const forged: Change = { t: 'tasks', op: 'put', tenant: REFORM, id: hidden.id, data: { ...hidden, title: 'Mine now' }, rev: 1 };
    await expect(link.push([forged])).rejects.toMatchObject({ code: 'forbidden' });
    expect((await stored(db, 'tasks')).find((t) => t.id === hidden.id)!.title).toBe(hidden.title);
  });

  it('refuses a change made from a stale copy, and brings that copy up to date', async () => {
    await enter(OWNER);
    const task = tables().tasks.find((t) => t.tenantId === REFORM && t.boardId === 'b_design' && !t.completedAt && !t.cancelledAt)!;
    // The task is changed somewhere else (another tab, another person) after this screen loaded it.
    const other = as(db, OWNER);
    const theirs = await other.pull(null);
    const row = theirs.tables.tasks!.find((r) => r.id === task.id)!;
    await other.push([{ t: 'tasks', op: 'put', tenant: REFORM, id: task.id, data: { ...row.data, description: 'Liya was here first.' }, rev: row.rev }]);

    const stages = tables().stages.filter((s) => s.boardId === 'b_design' && !s.archivedAt).sort((a, b) => a.position - b.position);
    const next = stages[stages.findIndex((s) => s.id === task.stageId) + 1]!;
    await expect(moveTask(task.id, next.id)).rejects.toMatchObject({ code: 'conflict' });
    await settled();
    // The owner's screen now holds what the database holds: Liya's change, not the move.
    const now = tables().tasks.find((t) => t.id === task.id)!;
    expect(now.description).toBe('Liya was here first.');
    expect(now.stageId).toBe(task.stageId);
  });

  it('other people’s changes arrive on the next look, and a task that stops being theirs goes', async () => {
    await enter('u_gokul');
    const before = tables().tasks.length;
    const owner = as(db, OWNER);
    const all = await owner.pull(null);
    const mine = all.tables.tasks!.find((r) => r.data.tenantId === REFORM && r.data.boardId === 'b_web' && tables().tasks.some((t) => t.id === r.id && t.title !== ''))!;
    // Moved to a board Gokul is not on, with nobody of his on it.
    const stage = all.tables.stages!.find((s) => s.data.boardId === 'b_pr')!;
    await owner.push([{ t: 'tasks', op: 'put', tenant: REFORM, id: mine.id, data: { ...mine.data, boardId: 'b_pr', stageId: stage.id, steps: [], helperIds: [], createdBy: OWNER, clientId: null }, rev: mine.rev }]);
    await refresh();
    expect(tables().tasks.some((t) => t.id === mine.id)).toBe(false);
    expect(tables().tasks.length).toBe(before - 1);
  });
});

describe('a new client and what is promised to it', () => {
  it('the owner adds a client with its work period and its deliverables, and the month’s tasks are on their boards for the people who do them', async () => {
    await enter(OWNER);
    const before = (await stored(db, 'tasks')).length;
    const client = await createClient({ name: 'Harbour Lane Bakery', accountManagerId: OWNER, period: { startOn: '2026-12-01', endOn: '2027-11-30' } });
    // The client, and a retainer for the dates given with no fee set, are both in the database.
    expect((await stored(db, 'clients')).find((c) => c.id === client.id)).toMatchObject({ name: 'Harbour Lane Bakery', status: 'active', tenantId: REFORM });
    const retainers = (await stored(db, 'retainers')).filter((r) => r.clientId === client.id);
    expect(retainers).toHaveLength(1);
    expect(retainers[0]).toMatchObject({ startOn: '2026-12-01', endOn: '2027-11-30', amount: 0, status: 'active', cycle: 'monthly' });

    // Four posters due by the 20th, on the posters board, and two reels on the video board on the 28th.
    const line = { key: '', description: '', ownerId: null, reviewerId: null, copyId: null, estimateMin: 60, platforms: [], icon: 'file' };
    const saved = await savePlan(client.id, {
      effectiveMonth: '2026-12',
      repeats: true,
      lines: [
        { ...line, name: 'Posters', type: 'Poster', boardId: 'b_posters', count: 4, rhythm: { kind: 'by_day', day: 20 } },
        { ...line, name: 'Reels', type: 'Reel', boardId: 'b_video', count: 2, rhythm: { kind: 'on_day', day: 28 } },
      ],
    });
    expect(saved.created).toBe(6);
    const plans = (await stored(db, 'planVersions')).filter((p) => p.clientId === client.id);
    expect(plans).toHaveLength(1);
    const made = (await stored(db, 'tasks')).filter((t) => t.clientId === client.id);
    expect(made).toHaveLength(6);
    expect((await stored(db, 'tasks')).length).toBe(before + 6);
    // Each is on the board its line names, counted in December, due by the day its line says, and has its history.
    const posters = made.filter((t) => t.boardId === 'b_posters');
    const reels = made.filter((t) => t.boardId === 'b_video');
    expect(posters).toHaveLength(4);
    expect(reels).toHaveLength(2);
    for (const t of made) expect(t).toMatchObject({ origin: 'plan', workMonth: '2026-12' });
    for (const t of posters) expect(t.dueOn <= '2026-12-20' && t.dueOn >= '2026-12-01', t.dueOn).toBe(true);
    for (const t of reels) expect(t.dueOn).toBe('2026-12-28');
    const events = await stored(db, 'taskEvents');
    for (const t of made) expect(events.some((e) => e.taskId === t.id && e.kind === 'created')).toBe(true);

    // Anjali is on the posters board: the posters are hers to see, with the client's name. What else of
    // this client she is handed is exactly what the app's own rules give her from the same rows.
    stop();
    await enter('u_anjali');
    const everything = emptyTables();
    for (const name of SYNCED) (everything as unknown as Record<string, unknown[]>)[name] = await stored(db, name);
    const ofClient = (v: View) => v.tasks.filter((t) => t.clientId === client.id);
    const hers = viewOf(tables(), 'u_anjali', REFORM);
    expect(ofClient(hers).map((t) => t.boardId)).toEqual(Array(4).fill('b_posters'));
    expect(hers.clients.some((c) => c.id === client.id)).toBe(true);
    const byRule = viewOf(everything, 'u_anjali', REFORM);
    expect(ofClient(hers).map((t) => t.id).sort()).toEqual(ofClient(byRule).map((t) => t.id).sort());
    // The reels reach her only as a count for the client's month: a row with nothing in it to read.
    for (const t of tables().tasks.filter((x) => x.clientId === client.id && x.boardId === 'b_video')) expect(t.title).toBe('');
    // Somebody with no work for this client and no sight of it is handed none of it, not even the count.
    const outsider = sample.members.find((m) => m.tenantId === REFORM && m.status === 'active' && viewOf(everything, m.userId, REFORM).ledger.every((t) => t.clientId !== client.id));
    expect(outsider).toBeTruthy();
    stop();
    await enter(outsider!.userId);
    expect(tables().tasks.some((t) => t.clientId === client.id)).toBe(false);
    expect(tables().clients.some((c) => c.id === client.id)).toBe(false);
    // Saving the same plan again makes nothing twice.
    stop();
    await enter(OWNER);
    const again = await savePlan(client.id, { effectiveMonth: '2026-12', repeats: true, lines: tables().planVersions.find((p) => p.clientId === client.id)!.lines });
    expect(again.created).toBe(0);
    expect((await stored(db, 'tasks')).filter((t) => t.clientId === client.id)).toHaveLength(6);
  });

  it('a client who starts next month is planned for next month: a one-time deliverable beside the monthly ones, put on the boards ahead, and gone the month after', async () => {
    await enter(OWNER);
    const client = await createClient({ name: 'Northgate Clinics', accountManagerId: OWNER, period: { startOn: '2027-01-01', endOn: '2027-12-31' } });
    // Not yet active: nothing is owed before the work starts.
    expect((await stored(db, 'clients')).find((c) => c.id === client.id)).toMatchObject({ status: 'onboarding' });
    const line = { key: '', description: '', ownerId: null, reviewerId: null, copyId: null, estimateMin: 60, platforms: [], icon: 'file' };
    const saved = await savePlan(client.id, {
      effectiveMonth: '2027-01',
      lines: [
        { ...line, name: 'Posters', type: 'Poster', boardId: 'b_posters', count: 4, rhythm: { kind: 'by_day', day: 20 } },
        { ...line, name: 'Launch film', type: 'Film', boardId: 'b_video', count: 1, rhythm: { kind: 'on_day', day: 15 }, once: true },
      ],
    });
    // Saving a month to come puts nothing on the boards.
    expect(saved).toMatchObject({ created: 0, onBoards: false, later: [] });
    expect((await stored(db, 'tasks')).some((t) => t.clientId === client.id)).toBe(false);
    // The database keeps which deliverable is one time.
    const plan = (await stored(db, 'planVersions')).find((p) => p.clientId === client.id)!;
    expect(plan).toMatchObject({ effectiveMonth: '2027-01', repeats: true });
    expect(plan.lines.map((l) => [l.name, l.once === true])).toEqual([
      ['Posters', false],
      ['Launch film', true],
    ]);

    // Put on the boards ahead of January: five tasks, dated in January, each on the board its line names.
    expect(await createMonth(client.id, '2027-01')).toBe(5);
    const made = (await stored(db, 'tasks')).filter((t) => t.clientId === client.id);
    expect(made).toHaveLength(5);
    for (const t of made) expect(t).toMatchObject({ origin: 'plan', workMonth: '2027-01' });
    expect(made.filter((t) => t.boardId === 'b_video').map((t) => t.dueOn)).toEqual(['2027-01-15']);
    expect(made.filter((t) => t.boardId === 'b_posters').every((t) => t.dueOn >= '2027-01-01' && t.dueOn <= '2027-01-20')).toBe(true);

    // February owes the posters and not the film, for anyone who reads the plan from the database.
    stop();
    await enter('u_anjali');
    const hers = viewOf(tables(), 'u_anjali', REFORM);
    expect(hers.clients.some((c) => c.id === client.id)).toBe(true);
    const versions = tables().planVersions.filter((p) => p.clientId === client.id);
    expect(planFor(versions, '2027-01')!.lines.map((l) => l.name)).toEqual(['Posters', 'Launch film']);
    expect(planFor(versions, '2027-02')!.lines.map((l) => l.name)).toEqual(['Posters']);
    expect(planFor(versions, '2026-12')).toBeNull();
    // Her January: the four posters are hers to open, dated in January.
    expect(hers.tasks.filter((t) => t.clientId === client.id && t.boardId === 'b_posters')).toHaveLength(4);

    // Raising January again adds only the difference, now that the month is on the boards.
    stop();
    await enter(OWNER);
    const again = await savePlan(client.id, { effectiveMonth: '2027-01', lines: tables().planVersions.find((p) => p.clientId === client.id)!.lines.map((l) => (l.name === 'Posters' ? { ...l, count: 6 } : l)) });
    expect(again).toMatchObject({ created: 2, onBoards: true });
    expect((await stored(db, 'tasks')).filter((t) => t.clientId === client.id)).toHaveLength(7);
    expect((await stored(db, 'planVersions')).filter((p) => p.clientId === client.id)).toHaveLength(1);
  });

  it('somebody who may not add clients or set plans cannot, even straight to the database', async () => {
    const link = await enter('u_anjali');
    await expect(createClient({ name: 'Not hers to add', period: { startOn: '2026-12-01', endOn: '2027-11-30' } })).rejects.toThrow();
    const row = { id: 'c_forged', tenantId: REFORM, name: 'Forged', status: 'active', since: '2026-12-01', accountManagerId: null, archivedAt: null };
    await expect(link.push([{ t: 'clients', op: 'put', tenant: REFORM, id: row.id, data: row, rev: null }])).rejects.toMatchObject({ code: 'forbidden' });
    expect((await stored(db, 'clients')).some((c) => c.id === 'c_forged' || c.name === 'Not hers to add')).toBe(false);
    // A plan for a client she can see is not hers to write either.
    const seen = tables().clients[0]!;
    const plan = { id: 'pv_forged', tenantId: REFORM, clientId: seen.id, effectiveMonth: '2026-12', lines: [], repeats: true, note: '', createdAt: NOW, createdBy: 'u_anjali' };
    await expect(link.push([{ t: 'planVersions', op: 'put', tenant: REFORM, id: plan.id, data: plan, rev: null }])).rejects.toMatchObject({ code: 'forbidden' });
    await expect(updateClient(seen.id, { name: 'Renamed by Anjali' })).rejects.toThrow();
    expect((await stored(db, 'clients')).find((c) => c.id === seen.id)!.name).toBe(seen.name);
  });
});

describe('adding a person', () => {
  it('the owner adds someone; once they have a sign-in they arrive, and take their seat', async () => {
    await enter(OWNER);
    const roleId = sample.members.find((m) => m.userId === 'u_anjali')!.roleId;
    const added = await invitePerson({ name: 'Devika Menon', email: 'Devika@Reform.example', roleId, title: 'Graphic designer', boardIds: ['b_posters'], joinedOn: TODAY });
    const seat = (await stored(db, 'members')).find((m) => m.userId === added.user.id)!;
    expect(seat.status).toBe('invited');
    expect((await stored(db, 'users')).find((u) => u.id === added.user.id)!.email).toBe('devika@reform.example');
    stop();

    // Nobody can arrive as her until she has a sign-in.
    await expect(as(db, added.user.id).pull(null)).rejects.toThrow(/not linked to a person/);
    // Somebody asking Supabase for an account with her email does not become her: an account counts only once it is tied to the person.
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [authIdOf('a stranger'), 'devika@reform.example']);
    await expect(as(db, 'a stranger').pull(null)).rejects.toThrow(/not linked to a person/);
    await expect(as(db, 'a stranger').push([])).rejects.toThrow(/not linked to a person/);
    await db.query(`delete from auth.users where id = $1`, [authIdOf('a stranger')]);
    // The sign-in is made and tied to her (scripts/workspace.mjs does this).
    await giveSignIn(db, added.user.id, 'devika@reform.example');

    await enter(added.user.id);
    expect((await stored(db, 'members')).find((m) => m.id === seat.id)!.status).toBe('active');
    expect((await stored(db, 'audit')).some((a) => a.entityId === seat.id && a.action === 'accepted')).toBe(true);
    // She sees the posters board's work, as anyone in that role on that board does.
    expect(tables().tasks.some((t) => t.boardId === 'b_posters' && t.title !== '')).toBe(true);
    expect(tables().members.find((m) => m.userId === added.user.id)!.status).toBe('active');
  });

  it('somebody without the permission cannot add a person, even straight to the database', async () => {
    const link = await enter('u_anjali');
    const me = (await stored(db, 'members')).find((m) => m.userId === 'u_anjali')!;
    const user = { id: 'u_smuggled', email: 'smuggled@reform.example', name: 'Smuggled', tone: 'sky', createdAt: NOW };
    const seat = { ...me, id: 'm_smuggled', userId: 'u_smuggled', status: 'invited' };
    await expect(
      link.push([
        { t: 'users', op: 'put', tenant: null, id: user.id, data: user },
        { t: 'members', op: 'put', tenant: REFORM, id: seat.id, data: seat },
      ]),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect((await stored(db, 'users')).some((u) => u.id === 'u_smuggled')).toBe(false);
  });
});

describe('the walls', () => {
  it('one workspace cannot write into another, or read it', async () => {
    const other = as(db, SEED.secondOwnerUserId);
    const theirs = await other.pull(null);
    expect(theirs.tables.tenants!.map((t) => t.id)).toEqual([SEED.secondTenantId]);
    const board = (await stored(db, 'boards')).find((b) => b.tenantId === REFORM)!;
    await expect(other.push([{ t: 'boards', op: 'put', tenant: REFORM, id: board.id, data: { ...board, name: 'Taken over' }, rev: 1 }])).rejects.toMatchObject({ code: 'forbidden' });
    // Nor by claiming a row of theirs belongs to the other workspace.
    await expect(other.push([{ t: 'boards', op: 'put', tenant: SEED.secondTenantId, id: 'b_smuggled', data: { ...board, id: 'b_smuggled', tenantId: REFORM } }])).rejects.toBeInstanceOf(RepoError);
    expect((await stored(db, 'boards')).find((b) => b.id === board.id)!.name).toBe(board.name);
  });

  it('nobody gives themselves more, whatever their browser sends', async () => {
    const link = await enter('u_anjali');
    const seat = (await stored(db, 'members')).find((m) => m.tenantId === REFORM && m.userId === 'u_anjali')!;
    await expect(link.push([{ t: 'members', op: 'put', tenant: REFORM, id: seat.id, data: { ...seat, custom: { 'invoices.view': 'all' } }, rev: 1 }])).rejects.toMatchObject({ code: 'forbidden' });
    await expect(link.push([{ t: 'members', op: 'put', tenant: REFORM, id: seat.id, data: { ...seat, roleId: 'role_founder' }, rev: 1 }])).rejects.toMatchObject({ code: 'forbidden' });
    const role = (await stored(db, 'roles')).find((r) => r.id === seat.roleId)!;
    await expect(link.push([{ t: 'roles', op: 'put', tenant: REFORM, id: role.id, data: { ...role, permissions: { ...role.permissions, 'settings.roles': true } }, rev: 1 }])).rejects.toMatchObject({ code: 'forbidden' });
    const after = (await stored(db, 'members')).find((m) => m.id === seat.id)!;
    expect(after.custom).toBeUndefined();
    expect(after.roleId).toBe(seat.roleId);
  });

  it('the owner’s changes to access go through, and take effect for that person at once', async () => {
    await enter(OWNER);
    await setPersonAccess('u_anjali', { custom: { 'tasks.view': 'all' } });
    stop();
    await enter('u_anjali');
    const everything = (await stored(db, 'tasks')).filter((t) => t.tenantId === REFORM).length;
    expect(tables().tasks.filter((t) => t.title !== '').length).toBe(everything);
    stop();
    await enter(OWNER);
    await setPersonAccess('u_anjali', { custom: {} });
  });

  it('what someone could not see is still there after they save the row', async () => {
    // Whoever runs boards can put people on them, but does not see their HR record.
    await enter(OWNER);
    await setPersonAccess('u_gokul', { custom: { 'settings.boards': true, 'tasks.view': 'all' } });
    stop();
    const before = (await stored(db, 'members')).find((m) => m.tenantId === REFORM && m.userId === 'u_liya')!;
    expect(before.hr.phone).not.toBe('');
    await enter('u_gokul');
    expect(tables().members.find((m) => m.userId === 'u_liya')!.hr.phone).toBe('');
    await setBoardPeople('b_web', [...tables().members.filter((m) => m.tenantId === REFORM && m.boardIds.includes('b_web') && m.status !== 'deactivated').map((m) => m.userId), 'u_liya']);
    const after = (await stored(db, 'members')).find((m) => m.id === before.id)!;
    expect(after.boardIds).toContain('b_web');
    expect(after.hr).toEqual(before.hr);
    stop();
    await enter(OWNER);
    await setPersonAccess('u_gokul', { custom: {} });
  });

  it('a board that holds work cannot be deleted, even by a browser that thinks it is empty', async () => {
    const link = await enter(OWNER);
    await expect(deleteBoard('b_posters')).rejects.toThrow(/cannot be deleted/);
    // Straight to the database, skipping the app's own check.
    const stages = (await stored(db, 'stages')).filter((s) => s.boardId === 'b_posters');
    const dels: Change[] = [...stages.map((s): Change => ({ t: 'stages', op: 'del', tenant: REFORM, id: s.id })), { t: 'boards', op: 'del', tenant: REFORM, id: 'b_posters' }];
    await expect(link.push(dels)).rejects.toMatchObject({ code: 'conflict' });
    expect((await stored(db, 'boards')).some((b) => b.id === 'b_posters')).toBe(true);
    expect((await stored(db, 'stages')).filter((s) => s.boardId === 'b_posters')).toHaveLength(stages.length);
  });

  it('the same planned task cannot be created twice', async () => {
    const link = await enter(OWNER);
    const planned = tables().tasks.find((t) => t.tenantId === REFORM && t.origin === 'plan' && t.planLineKey && t.seq != null)!;
    const twin = { ...planned, id: 'tk_twin' };
    await expect(link.push([{ t: 'tasks', op: 'put', tenant: REFORM, id: twin.id, data: twin }])).rejects.toMatchObject({ code: 'conflict' });
  });

  it('somebody who has not signed in gets nothing and changes nothing', async () => {
    await expect(as(db, null).pull(null)).rejects.toThrow();
    await expect(as(db, null).push([])).rejects.toThrow();
  });
});

describe('daily work reports', () => {
  const DAY = '2026-11-29'; // a Sunday: nobody in the sample has time or a report on it

  it('a person writes their day; the draft is theirs alone, and once handed in it reaches whoever reads their reports', async () => {
    await enter('u_anjali');
    const [a, b] = tables().tasks.filter((t) => t.tenantId === REFORM && !t.cancelledAt && !t.completedAt && t.steps.some((s) => s.userId === 'u_anjali'));
    const draft = await saveReport(DAY, { lines: [{ taskId: a!.id, minutes: 90, note: 'First cut' }, { taskId: b!.id, minutes: 45 }], other: [{ what: 'Client call', minutes: 30 }], remarks: 'Waiting on the fonts.' });
    const kept = (await stored(db, 'workReports')).find((r) => r.id === draft.id)!;
    expect(kept).toMatchObject({ userId: 'u_anjali', date: DAY, submittedAt: null, remarks: 'Waiting on the fonts.' });
    const logs = (await stored(db, 'timeLogs')).filter((l) => l.userId === 'u_anjali' && l.date === DAY);
    expect(logs.map((l) => [l.taskId, l.minutes])).toEqual([[a!.id, 90], [b!.id, 45]]);

    // The founder reads everyone's reports, and is not handed a draft. The time is hers to see as any time is.
    stop();
    await enter(OWNER);
    expect(tables().workReports.some((r) => r.id === draft.id)).toBe(false);
    expect(tables().timeLogs.filter((l) => l.userId === 'u_anjali' && l.date === DAY)).toHaveLength(2);

    stop();
    await enter('u_anjali');
    expect(tables().workReports.some((r) => r.id === draft.id)).toBe(true);
    const sent = await saveReport(DAY, { lines: logs.map((l) => ({ id: l.id, taskId: l.taskId, minutes: l.minutes, note: l.note })), other: draft.other, remarks: draft.remarks }, { submit: true });
    expect(sent.submittedAt).not.toBeNull();
    // Time logged from the task afterwards marks the report, in the same save.
    await logTime(a!.id, { date: DAY, minutes: 15 });
    expect((await stored(db, 'workReports')).find((r) => r.id === draft.id)!.changedAt).not.toBeNull();

    stop();
    await enter(OWNER);
    expect(tables().workReports.find((r) => r.id === draft.id)).toMatchObject({ userId: 'u_anjali', date: DAY, submittedAt: sent.submittedAt });
    // Her lead is on her board, so he reads it; another designer does not.
    const hers = sample.members.find((m) => m.tenantId === REFORM && m.userId === 'u_anjali')!;
    const lead = sample.members.find((m) => m.tenantId === REFORM && m.status === 'active' && m.userId !== 'u_anjali' && m.boardIds.some((x) => hers.boardIds.includes(x)) && viewOf(held(), m.userId, REFORM).scope('time.view') === 'team')!;
    stop();
    await enter(lead.userId);
    expect(tables().workReports.some((r) => r.id === draft.id)).toBe(true);
    stop();
    await enter('u_liya');
    expect(tables().workReports.some((r) => r.id === draft.id)).toBe(false);
    expect(tables().workReports.every((r) => r.userId === 'u_liya')).toBe(true);
  });

  it('nobody writes, changes, takes back or removes another person’s report, whatever their browser sends', async () => {
    const mine = (await stored(db, 'workReports')).find((r) => r.tenantId === REFORM && r.userId === 'u_anjali' && r.submittedAt)!;
    const rev = async (id: string) => (await db.query<{ rev: number }>(`select rev from app.work_reports where id = $1`, [id])).rows[0]!.rev;

    // The founder holds everything, and still cannot write a report in someone else's name or change theirs.
    const owner = await enter(OWNER);
    const forged: Change = { t: 'workReports', op: 'put', tenant: REFORM, id: 'wr_forged', data: { id: 'wr_forged', tenantId: REFORM, userId: 'u_anjali', date: '2026-11-22', other: [], remarks: 'Did nothing.', submittedAt: NOW, changedAt: null, createdAt: NOW } };
    await expect(owner.push([forged])).rejects.toMatchObject({ code: 'forbidden', message: 'A work report is changed only by the person whose day it is.' });
    await expect(owner.push([{ t: 'workReports', op: 'put', tenant: REFORM, id: mine.id, data: { ...mine, remarks: 'Edited by the boss.' }, rev: await rev(mine.id) }])).rejects.toMatchObject({ code: 'forbidden' });
    await expect(owner.push([{ t: 'workReports', op: 'del', tenant: REFORM, id: mine.id }])).rejects.toMatchObject({ code: 'forbidden' });
    // Nor by handing somebody else's report to themselves.
    await expect(owner.push([{ t: 'workReports', op: 'put', tenant: REFORM, id: mine.id, data: { ...mine, userId: OWNER }, rev: await rev(mine.id) }])).rejects.toMatchObject({ code: 'forbidden' });
    stop();

    // Its writer cannot un-hand it in, move it to another day or remove it; a second report for the same day is refused too.
    const hers = await enter('u_anjali');
    await expect(hers.push([{ t: 'workReports', op: 'put', tenant: REFORM, id: mine.id, data: { ...mine, submittedAt: null }, rev: await rev(mine.id) }])).rejects.toMatchObject({ message: 'A report that was handed in stays handed in.' });
    await expect(hers.push([{ t: 'workReports', op: 'put', tenant: REFORM, id: mine.id, data: { ...mine, date: '2026-10-01' }, rev: await rev(mine.id) }])).rejects.toMatchObject({ message: 'A report stays with its day.' });
    await expect(hers.push([{ t: 'workReports', op: 'del', tenant: REFORM, id: mine.id }])).rejects.toMatchObject({ message: 'A report that was handed in is kept.' });
    await expect(hers.push([{ t: 'workReports', op: 'put', tenant: REFORM, id: 'wr_twice', data: { ...mine, id: 'wr_twice' } }])).rejects.toMatchObject({ code: 'conflict' });
    expect((await stored(db, 'workReports')).find((r) => r.id === mine.id)).toEqual(mine);
    expect((await stored(db, 'workReports')).some((r) => r.id === 'wr_forged' || r.id === 'wr_twice')).toBe(false);
  });

  it('a person keeps their own time and report when their role is told it sees no logged time', async () => {
    await enter(OWNER);
    await setPersonAccess('u_liya', { custom: { 'time.view': 'none' } });
    stop();
    await enter('u_liya');
    const all = await stored(db, 'timeLogs');
    const hers = all.filter((l) => l.tenantId === REFORM && l.userId === 'u_liya');
    expect(hers.length).toBeGreaterThan(0);
    expect(tables().timeLogs.map((l) => l.id).sort()).toEqual(hers.map((l) => l.id).sort());
    expect(tables().workReports.length).toBe((await stored(db, 'workReports')).filter((r) => r.userId === 'u_liya').length);
    // The database and the app's own rule still agree for her.
    const want = viewOf({ ...held(), members: await stored(db, 'members'), timeLogs: all, workReports: await stored(db, 'workReports') }, 'u_liya', REFORM);
    const got = viewOf(tables(), 'u_liya', REFORM);
    expect(plain(got.timeLogs)).toEqual(plain(want.timeLogs));
    expect(plain(got.workReports)).toEqual(plain(want.workReports));
    await enter(OWNER);
    await setPersonAccess('u_liya', { custom: {} });
  });
});

describe('the timer on a task', () => {
  const rev = async (id: string) => (await db.query<{ rev: number }>(`select rev from app.time_logs where id = $1`, [id])).rows[0]!.rev;
  const kept = async (id: string) => (await stored(db, 'timeLogs')).find((l) => l.id === id);
  const later = (minutes: number) => setNowForTests(new Date(Date.parse(NOW) + minutes * 60_000).toISOString());
  /** An open task that is her turn, with none of her time on it today. `only` asks for one she would be off altogether if her one stage were given away. */
  const taskOf = (userId: ID, only = false) =>
    tables().tasks.find(
      (t) =>
        t.tenantId === REFORM &&
        !t.cancelledAt &&
        !t.completedAt &&
        responsibleId(t, tables().stages.find((s) => s.id === t.stageId)?.kind) === userId &&
        !tables().timeLogs.some((l) => l.userId === userId && l.taskId === t.id && l.date === TODAY) &&
        (!only || (t.steps.filter((s) => s.userId === userId).length === 1 && !t.helperIds.includes(userId) && t.createdBy !== userId)),
    )!;
  // The clock was pinned when this file began, and real seconds have passed since: pin it again, so a minute counted is a whole one.
  beforeEach(() => setNowForTests(NOW));
  afterEach(() => setNowForTests(NOW));

  it('start, pause and stop are saved on the person’s own entry, and whoever reads their time is handed it while it runs', async () => {
    await enter('u_anjali');
    const task = taskOf('u_anjali');
    const started = await startTimer(task.id);
    expect(await kept(started.id)).toMatchObject({ userId: 'u_anjali', taskId: task.id, date: TODAY, minutes: 0, timer: { state: 'running' } });

    // The founder reads everyone's time: the entry is there while it is still counting.
    stop();
    await enter(OWNER);
    expect(tables().timeLogs.find((l) => l.id === started.id)?.timer).toMatchObject({ state: 'running' });

    stop();
    await enter('u_anjali');
    later(40);
    await pauseTimer(started.id);
    expect(await kept(started.id)).toMatchObject({ minutes: 40, timer: { state: 'paused' } });
    later(50);
    await startTimer(task.id);
    later(65);
    await stopTimer(started.id);
    expect(await kept(started.id)).toMatchObject({ minutes: 55, timer: null });
    expect((await stored(db, 'taskEvents')).some((e) => e.taskId === task.id && e.kind === 'time' && e.text.endsWith('stopped the timer · 55m today'))).toBe(true);
  });

  it('an entry is changed only by the person whose time it is, whatever their browser sends', async () => {
    const hers = (await stored(db, 'timeLogs')).find((l) => l.tenantId === REFORM && l.userId === 'u_anjali')!;
    // The founder may edit every task, and still cannot take an entry over by writing their own name on it, or change it in hers.
    const owner = await enter(OWNER);
    await expect(owner.push([{ t: 'timeLogs', op: 'put', tenant: REFORM, id: hers.id, data: { ...hers, userId: OWNER }, rev: await rev(hers.id) }])).rejects.toMatchObject({ code: 'forbidden', message: 'A time entry is changed only by the person whose time it is.' });
    await expect(owner.push([{ t: 'timeLogs', op: 'put', tenant: REFORM, id: hers.id, data: { ...hers, minutes: 1 }, rev: await rev(hers.id) }])).rejects.toMatchObject({ code: 'forbidden' });
    expect(await kept(hers.id)).toEqual(hers);
  });

  it('someone taken off a task can still stop the timer they had running on it, and puts no new time there', async () => {
    await enter('u_anjali');
    const task = taskOf('u_anjali', true);
    const started = await startTimer(task.id);
    stop();
    await enter(OWNER);
    await assignTask(task.id, task.steps.find((s) => s.userId === 'u_anjali')!.stageId, 'u_liya');
    stop();

    const link = await enter('u_anjali');
    later(30);
    await stopTimer(started.id);
    const closed = (await kept(started.id))!;
    expect(closed).toMatchObject({ minutes: 30, timer: null });
    // The entry is hers to correct. New time on that task is not hers to add, nor is an entry of hers moved onto it.
    await expect(link.push([{ t: 'timeLogs', op: 'put', tenant: REFORM, id: closed.id, data: { ...closed, minutes: 20 }, rev: await rev(closed.id) }])).resolves.toBeTruthy();
    await expect(link.push([{ t: 'timeLogs', op: 'put', tenant: REFORM, id: 'tl_forged', data: { ...closed, id: 'tl_forged', minutes: 10 } }])).rejects.toMatchObject({ code: 'forbidden', message: 'You can log time on tasks you are on.' });
    const other = (await stored(db, 'timeLogs')).find((l) => l.tenantId === REFORM && l.userId === 'u_anjali' && l.taskId !== task.id)!;
    await expect(link.push([{ t: 'timeLogs', op: 'put', tenant: REFORM, id: other.id, data: { ...other, taskId: task.id }, rev: await rev(other.id) }])).rejects.toMatchObject({ code: 'forbidden', message: 'You can log time on tasks you are on.' });
    expect((await kept(closed.id))!.minutes).toBe(20);
    expect(await kept('tl_forged')).toBeUndefined();
  });
});

describe('HR in the database', () => {
  const HR = 'u_divya';
  const revOf = async (table: string, id: string) => (await db.query<{ rev: number }>(`select rev from app.${table} where id = $1`, [id])).rows[0]!.rev;
  const markOf = async (userId: ID, date: string) => (await stored(db, 'attendance')).find((a) => a.userId === userId && a.date === date);
  const ago = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();
  /** Active people of the workspace who have no mark today and are not on leave: someone who can still check in. */
  const notInYet = async (): Promise<ID[]> => {
    const marks = await stored(db, 'attendance');
    const leave = await stored(db, 'leaveRequests');
    return sample.members
      .filter((m) => m.tenantId === REFORM && m.status === 'active' && m.joinedOn <= TODAY && m.userId !== OWNER && m.userId !== HR)
      .filter((m) => !marks.some((a) => a.userId === m.userId && a.date === TODAY) && !leave.some((r) => r.userId === m.userId && r.status === 'approved' && r.from <= TODAY && r.to >= TODAY))
      .map((m) => m.userId);
  };
  // A check-in is held to the database's clock, and the tests run on a pinned day: both clocks say the same moment.
  beforeEach(async () => {
    setNowForTests(NOW);
    await setDbClock(db, NOW);
  });
  afterEach(async () => {
    await setDbClock(db, null);
  });

  it('a person checks themselves in and out, at the moment it happens, and changes nothing else about the day', async () => {
    const [me, other] = await notInYet();
    expect(other).toBeTruthy();
    const link = await enter(me!);
    const mark = await checkIn({ mode: 'office' });
    expect(await markOf(me!, TODAY)).toMatchObject({ id: mark.id, userId: me, date: TODAY, mode: 'office', out: null, regularised: null });

    // The time is the database's, not whatever the browser says: a check-in dated three hours ago, or for yesterday, is refused.
    const forged = { ...mark, id: 'at_forged', userId: me!, in: { ...mark.in, at: ago(180) } };
    stop();
    const theirs = await enter(other!);
    await expect(theirs.push([{ t: 'attendance', op: 'put', tenant: REFORM, id: 'at_forged', data: { ...forged, userId: other } }])).rejects.toMatchObject({ code: 'forbidden', message: expect.stringContaining('clock is more than ten minutes off') });
    await expect(theirs.push([{ t: 'attendance', op: 'put', tenant: REFORM, id: 'at_forged', data: { ...mark, id: 'at_forged', userId: other, date: '2026-12-01' } }])).rejects.toMatchObject({ message: 'A check-in is for today.' });
    // Nor in somebody else's name.
    await expect(theirs.push([{ t: 'attendance', op: 'put', tenant: REFORM, id: 'at_forged', data: { ...mark, id: 'at_forged' } }])).rejects.toMatchObject({ code: 'forbidden' });
    await expect(theirs.push([{ t: 'attendance', op: 'put', tenant: REFORM, id: mark.id, data: { ...mark, mode: 'home' }, rev: await revOf('attendance', mark.id) }])).rejects.toMatchObject({ code: 'forbidden' });
    stop();

    // Its own person cannot move the check-in, correct the day themselves, remove it, or check in twice.
    await enter(me!);
    const rev = await revOf('attendance', mark.id);
    await expect(link.push([{ t: 'attendance', op: 'put', tenant: REFORM, id: mark.id, data: { ...mark, in: { ...mark.in, at: ago(120) } }, rev }])).rejects.toMatchObject({ message: 'Only the check-out can be added to a check-in.' });
    await expect(link.push([{ t: 'attendance', op: 'put', tenant: REFORM, id: mark.id, data: { ...mark, regularised: { by: me, at: NOW, reason: 'I was early', previousIn: null, previousOut: null } }, rev }])).rejects.toMatchObject({ message: 'Someone else has to correct your own attendance.' });
    await expect(link.push([{ t: 'attendance', op: 'del', tenant: REFORM, id: mark.id }])).rejects.toMatchObject({ message: 'Someone else has to correct your own attendance.' });
    await expect(link.push([{ t: 'attendance', op: 'put', tenant: REFORM, id: 'at_twice', data: { ...mark, id: 'at_twice' } }])).rejects.toMatchObject({ code: 'conflict' });

    const left = await checkOut();
    expect((await markOf(me!, TODAY))!.out).toMatchObject({ at: left.out!.at });
    await expect(link.push([{ t: 'attendance', op: 'put', tenant: REFORM, id: mark.id, data: { ...left, out: { ...left.out!, at: NOW } }, rev: await revOf('attendance', mark.id) }])).rejects.toMatchObject({ message: 'Today is already recorded. Ask for a correction if it is wrong.' });
    expect((await stored(db, 'attendance')).some((a) => a.id === 'at_forged' || a.id === 'at_twice')).toBe(false);
  });

  it('a day is put right by someone else who corrects attendance, or by a request to them, never by its own person', async () => {
    const [me] = await notInYet();
    const day = (await stored(db, 'attendance')).filter((a) => a.userId === me && a.date < TODAY).sort((a, b) => (a.date < b.date ? 1 : -1))[0]!;
    const link = await enter(me!);
    const asked = await requestCorrection({ date: day.date, mode: 'office', inTime: '09:45', outTime: '19:00', reason: 'Stayed for the shoot' });
    const kept = async () => (await stored(db, 'corrections')).find((r) => r.id === asked.id)!;
    expect(await kept()).toMatchObject({ userId: me, date: day.date, status: 'pending' });
    // Approving her own, straight to the database.
    await expect(link.push([{ t: 'corrections', op: 'put', tenant: REFORM, id: asked.id, data: { ...asked, status: 'approved', decidedBy: me, decidedAt: NOW }, rev: await revOf('corrections', asked.id) }])).rejects.toMatchObject({ message: 'A correction is answered by someone else who looks after attendance.' });
    stop();

    // Another designer is not handed it; her lead sees her attendance and does not correct it.
    await enter('u_liya');
    expect(tables().corrections.some((r) => r.id === asked.id)).toBe(me === 'u_liya');
    stop();

    const hr = await enter(HR);
    expect(tables().corrections.some((r) => r.id === asked.id)).toBe(true);
    // What was asked for cannot be rewritten by whoever answers it.
    await expect(hr.push([{ t: 'corrections', op: 'put', tenant: REFORM, id: asked.id, data: { ...asked, inTime: '08:00', status: 'approved', decidedBy: HR, decidedAt: NOW }, rev: await revOf('corrections', asked.id) }])).rejects.toMatchObject({ message: 'What was asked for cannot be changed once it is sent.' });
    await decideCorrection(asked.id, 'approved');
    expect(await kept()).toMatchObject({ status: 'approved', decidedBy: HR });
    expect((await markOf(me!, day.date))!.regularised).toMatchObject({ by: HR, previousIn: day.in.at });
    // HR corrects a day outright as well.
    await regulariseAttendance({ userId: me!, date: day.date, mode: 'home', inTime: '10:00', outTime: '18:00', reason: 'Lead confirmed' });
    expect(await markOf(me!, day.date)).toMatchObject({ mode: 'home' });
  });

  it('leave is asked for by its person and decided by someone else; that they are away reaches everyone, why does not', async () => {
    const who = 'u_anjali';
    await enter(who);
    const type = tables().leaveTypes.find((x) => x.tenantId === REFORM && x.paid && x.allowance > 0 && !x.archivedAt)!;
    expect(type).toBeTruthy();
    let asked = null as Awaited<ReturnType<typeof requestLeave>> | null;
    let day = TODAY;
    for (let i = 9; i < 40 && !asked; i++) {
      day = new Date(Date.parse(`${TODAY}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
      asked = await requestLeave({ typeId: type.id, from: day, to: day, reason: 'A family function in Kannur' }).catch(() => null);
    }
    expect(asked).toBeTruthy();
    const link = as(db, who);
    await expect(link.push([{ t: 'leaveRequests', op: 'put', tenant: REFORM, id: asked!.id, data: { ...asked!, status: 'approved', decidedBy: who, decidedAt: NOW }, rev: await revOf('leave_requests', asked!.id) }])).rejects.toMatchObject({ message: 'Nobody decides their own leave.' });
    stop();

    // While it waits, nobody else on the floor is handed it.
    await enter('u_liya');
    expect(tables().leaveRequests.some((r) => r.id === asked!.id)).toBe(false);
    stop();

    await enter(HR);
    await decideLeave(asked!.id, 'approved');
    expect((await stored(db, 'leaveRequests')).find((r) => r.id === asked!.id)).toMatchObject({ status: 'approved', decidedBy: HR, reason: 'A family function in Kannur' });
    stop();

    // Approved, it reaches another designer as the dates alone: she is away that day, and that is all it says.
    await enter('u_liya');
    expect(tables().leaveRequests.find((r) => r.id === asked!.id)).toMatchObject({ userId: who, from: day, to: day, status: 'approved', reason: '', typeId: '', decidedBy: null, decisionNote: '' });
    const hers = viewOf(tables(), 'u_liya', REFORM);
    expect(hers.leaveRequests.some((r) => r.id === asked!.id)).toBe(false);
    expect(hers.away.get(who)?.get(day)).toBe(1);
    // And she cannot write to it.
    await expect(as(db, 'u_liya').push([{ t: 'leaveRequests', op: 'put', tenant: REFORM, id: asked!.id, data: { ...asked!, status: 'cancelled' }, rev: await revOf('leave_requests', asked!.id) }])).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('the assets are kept by whoever manages people, and handed to nobody else', async () => {
    await enter(HR);
    const made = await saveAsset({ name: 'MacBook Air 13', category: 'Laptop', holderId: 'u_anjali', amount: 94900, billUrl: 'https://drive.example/bill.pdf' });
    expect((await stored(db, 'assets')).find((a) => a.id === made.id)).toMatchObject({ name: 'MacBook Air 13', holderId: 'u_anjali', amount: 94900 });
    stop();
    const hers = await enter('u_anjali');
    expect(tables().assets).toEqual([]);
    await expect(hers.push([{ t: 'assets', op: 'put', tenant: REFORM, id: made.id, data: { ...made, holderId: null }, rev: await revOf('assets', made.id) }])).rejects.toMatchObject({ code: 'forbidden' });
    await expect(hers.push([{ t: 'assets', op: 'put', tenant: REFORM, id: 'as_forged', data: { ...made, id: 'as_forged' } }])).rejects.toMatchObject({ code: 'forbidden' });
    stop();
    await enter(OWNER);
    expect(tables().assets.map((a) => a.id)).toEqual([made.id]);
  });
});
