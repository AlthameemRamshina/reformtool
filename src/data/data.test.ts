/**
 * The data layer end to end, on the sample data: tenant isolation, the permission wall,
 * and the flows that have to add up (hand-offs, months, approvals, numbering, leave).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { docTotals } from '@/domain/billing';
import { bookOf } from '@/domain/months';
import { PERMISSION_KEYS, scopeOf } from '@/domain/permissions';
import { planFor } from '@/domain/plans';
import { RepoError, type ID, type Member, type Role, type Tables, type Task } from '@/domain/types';
import { addDays, dateOfTs } from '@/lib/dates';
import * as A from './actions';
import { setNowForTests } from './clock';
import { runJobs } from './jobs';
import { agencyMonth, attendanceDays, clientMonth } from './select';
import { buildSeed, SEED } from './seed';
import { resolveSession, setAuth } from './session';
import { emptyTables, initStore, store, TABLE_NAMES } from './store';
import { buildView, type View } from './view';

const NOW = '2026-12-02T06:00:00.000Z'; // 11:30 in Kozhikode
const TODAY = '2026-12-02';
/** The pinned clock still ticks a few milliseconds during a test: compare moments to the second. */
const sec = (ts: string | null | undefined) => (ts ?? '').slice(0, 19);
const REFORM = SEED.reformTenantId;
const OTHER = SEED.secondTenantId;
let pristine: Tables;

async function fresh(): Promise<void> {
  setNowForTests(NOW);
  pristine ??= buildSeed(TODAY, NOW);
  await initStore({ seed: () => ({ tables: structuredClone(pristine), seededFor: TODAY }), persist: false, fresh: true });
}

const t = () => store.getState().tables;
const roleOf = (m: Member): Role => t().roles.find((r) => r.id === m.roleId)!;

/** Sign in as the first active Reform member whose role matches. */
function as(match: (r: Role, m: Member) => boolean, tenantId: ID = REFORM): Member {
  const m = t().members.find((x) => x.tenantId === tenantId && x.status === 'active' && match(roleOf(x), x));
  if (!m) throw new Error('no such member in the sample data');
  setAuth({ userId: m.userId, tenantId, actingAs: null });
  return m;
}
const owner = () => as((r) => r.system === 'owner');
const withRole = (name: RegExp) => as((r) => name.test(r.name));
const creative = () => as((r, m) => /designer/i.test(r.name) && m.boardIds.length > 0);

function view(): View {
  const st = resolveSession(t());
  if (st.kind !== 'ok') throw new Error('not signed in');
  return buildView(t(), st.session, dateOfTs(NOW, st.session.tenant.timezone), store.getState().version);
}

/** The lines a client's month owes by the plan in force for it. */
const planForMonth = (clientId: ID, month: string) => planFor(t().planVersions.filter((p) => p.clientId === clientId), month)!.lines;

async function refused(p: Promise<unknown>, code: RepoError['code']): Promise<RepoError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(RepoError);
    expect((e as RepoError).code).toBe(code);
    return e as RepoError;
  }
  throw new Error(`expected a ${code} refusal, but it went through`);
}

beforeEach(fresh);

describe('tenant isolation', () => {
  it('a view never holds another tenant’s row, for any member of either tenant', () => {
    for (const m of t().members.filter((x) => x.status === 'active')) {
      setAuth({ userId: m.userId, tenantId: m.tenantId, actingAs: null });
      const v = view();
      for (const k of TABLE_NAMES) {
        if (k === 'tenants' || k === 'users') continue;
        const rows = (v as unknown as Record<string, Array<{ tenantId: ID }>>)[k] ?? [];
        for (const r of rows) expect(r.tenantId, `${k} in ${m.userId}'s view`).toBe(m.tenantId);
      }
      // The directory lists only people with a seat in this tenant.
      const seats = new Set(t().members.filter((x) => x.tenantId === m.tenantId).map((x) => x.userId));
      for (const u of v.users) expect(seats.has(u.id)).toBe(true);
    }
  });

  it('an action cannot reach a row of another tenant, even for an owner', async () => {
    owner();
    const foreignTask = t().tasks.find((x) => x.tenantId === OTHER)!;
    const foreignLead = t().leads.find((x) => x.tenantId === OTHER)!;
    const foreignClient = t().clients.find((x) => x.tenantId === OTHER)!;
    const myStage = t().stages.find((x) => x.tenantId === REFORM)!;
    await refused(A.moveTask(foreignTask.id, myStage.id), 'not_found');
    await refused(A.updateLead(foreignLead.id, { note: 'x' }), 'not_found');
    await refused(A.updateClient(foreignClient.id, { city: 'x' }), 'not_found');
    await refused(A.cancelTasks(foreignTask.id, 'x'), 'not_found');
    // A row of my tenant cannot be pointed at another tenant's stage, board or person either.
    const mine = t().tasks.find((x) => x.tenantId === REFORM && !x.completedAt && !x.cancelledAt)!;
    const foreignStage = t().stages.find((x) => x.tenantId === OTHER)!;
    await refused(A.moveTask(mine.id, foreignStage.id), 'not_found');
    const foreignUser = t().members.find((x) => x.tenantId === OTHER && !t().members.some((y) => y.tenantId === REFORM && y.userId === x.userId))!;
    await refused(A.assignTask(mine.id, mine.steps[0].stageId, foreignUser.userId), 'validation');
  });

  it('someone in both tenants sees each one separately', () => {
    const both = SEED.bothTenantsUserId;
    setAuth({ userId: both, tenantId: REFORM, actingAs: null });
    const a = view();
    setAuth({ userId: both, tenantId: OTHER, actingAs: null });
    const b = view();
    expect(a.tenant.id).not.toBe(b.tenant.id);
    const idsA = new Set(a.tasks.map((x) => x.id));
    for (const x of b.tasks) expect(idsA.has(x.id)).toBe(false);
  });

  it('the platform console gives counts, and only to a platform admin', async () => {
    owner();
    if (!t().users.find((u) => u.id === SEED.ownerUserId)?.platformAdmin) expect(() => A.listTenants()).toThrow(RepoError);
    setAuth({ userId: SEED.platformAdminUserId, tenantId: null, actingAs: null });
    const list = A.listTenants();
    expect(list.length).toBe(t().tenants.length);
    await A.setTenantStatus(OTHER, 'suspended');
    setAuth({ userId: t().members.find((m) => m.tenantId === OTHER && m.status === 'active')!.userId, tenantId: OTHER, actingAs: null });
    expect(resolveSession(t()).kind).toBe('suspended');
  });
});

describe('the permission wall', () => {
  it('an owner holds every permission at its widest', () => {
    const m = owner();
    for (const k of PERMISSION_KEYS) expect(scopeOf(roleOf(m), k)).toBe('all');
  });

  it('a creative sees no leads, no money and no salaries, and cannot do what the role lacks', async () => {
    const me = creative();
    const v = view();
    expect(v.leads).toHaveLength(0);
    expect(v.invoices).toHaveLength(0);
    expect(v.receipts).toHaveLength(0);
    expect(v.quotations).toHaveLength(0);
    expect(v.audit).toHaveLength(0);
    expect(v.candidates).toHaveLength(0);
    for (const r of v.retainers) expect(r.amount).toBe(0);
    for (const m of v.members) expect(m.hr.salary).toBeNull();
    for (const m of v.members) if (m.userId !== me.userId) expect(m.hr.phone).toBe('');
    for (const a of v.attendance) expect(a.userId).toBe(me.userId);
    for (const l of v.leaveRequests) expect(l.userId).toBe(me.userId);
    for (const e of v.expenses) expect(e.submittedBy).toBe(me.userId);
    await refused(A.createLead({ name: 'X', phone: '9000012345' }), 'forbidden');
    const draft = t().invoices.find((i) => i.tenantId === REFORM && i.status === 'draft');
    if (draft) await refused(A.approveInvoice(draft.id), 'forbidden');
    await refused(A.updateWorkspace({ name: 'Mine now' }), 'forbidden');
    await refused(A.saveRole({ name: 'Everything', permissions: { 'leads.view': 'all' } }), 'forbidden');
    const someoneElse = t().members.find((m) => m.tenantId === REFORM && m.userId !== me.userId && m.status === 'active')!;
    await refused(A.updatePerson(someoneElse.userId, { title: 'Demoted' }), 'forbidden');
    await refused(A.regulariseAttendance({ userId: someoneElse.userId, date: addDays(TODAY, -1), mode: 'office', inTime: '09:30', outTime: '18:30', reason: 'x' }), 'forbidden');
  });

  it('a creative works their own tasks and not a stranger’s', async () => {
    const me = creative();
    const v = view();
    const mine = v.tasks.find((x) => !x.completedAt && !x.cancelledAt && x.steps.some((s) => s.userId === me.userId && s.stageId === x.stageId));
    expect(mine, 'the sample data gives a creative something in hand').toBeTruthy();
    const next = v.stagesOf(mine!.boardId);
    const to = next[next.findIndex((s) => s.id === mine!.stageId) + 1];
    await A.moveTask(mine!.id, to.id);
    expect(t().tasks.find((x) => x.id === mine!.id)!.stageId).toBe(to.id);
    // A task on a board they are not on, that they have no part in.
    const stranger = t().tasks.find((x) => x.tenantId === REFORM && !x.completedAt && !x.cancelledAt && !me.boardIds.includes(x.boardId) && !x.steps.some((s) => s.userId === me.userId) && !x.helperIds.includes(me.userId) && x.createdBy !== me.userId)!;
    expect(v.tasks.some((x) => x.id === stranger.id)).toBe(false);
    const st = t().stages.filter((s) => s.boardId === stranger.boardId && s.id !== stranger.stageId)[0];
    await refused(A.moveTask(stranger.id, st.id), 'forbidden');
    await refused(A.cancelTasks(mine!.id, 'because'), 'forbidden');
  });

  it('a client’s month adds up to the same numbers whoever is looking; the task rows follow task access', () => {
    owner();
    const full = view();
    const me = creative();
    const v = view();
    // A client the creative sees, with work on boards they are not on.
    const partly = v.clients
      .map((c) => ({ mine: clientMonth(v, c.id, v.month)!, theirs: clientMonth(full, c.id, full.month)! }))
      .filter((x) => x.mine.hidden > 0);
    expect(partly.length, 'the sample data gives a creative a client with work on other boards').toBeGreaterThan(0);
    for (const { mine, theirs } of partly) {
      // Every count is the client's own.
      expect(mine.book).toEqual(theirs.book);
      expect(mine.extrasBook).toEqual(theirs.extrasBook);
      expect(mine.carry).toEqual(theirs.carry);
      expect(mine.pace).toEqual(theirs.pace);
      expect(mine.lines.map((l) => [l.name, l.planned, l.book])).toEqual(theirs.lines.map((l) => [l.name, l.planned, l.book]));
      // The rows are only what this person may open, and the difference is said.
      expect(mine.tasks.length).toBeLessThan(theirs.tasks.length + theirs.carriedIn.length);
      expect(mine.hidden).toBe(theirs.tasks.length - mine.tasks.length + (theirs.carriedIn.length - mine.carriedIn.length));
      for (const t of [...mine.tasks, ...mine.extras, ...mine.carriedIn.map((c) => c.task), ...mine.lines.flatMap((l) => l.tasks)]) expect(v.tasks.some((x) => x.id === t.id)).toBe(true);
      expect(theirs.hidden).toBe(0);
    }
    // A counting row says where a task belongs and how far it got, and nothing of what it is or whose.
    const open = new Set(v.tasks.map((x) => x.id));
    const bare = v.ledger.filter((x) => !open.has(x.id));
    expect(bare.length).toBeGreaterThan(0);
    for (const x of bare) {
      expect([x.title, x.description, x.type, x.cancelReason]).toEqual(['', '', '', '']);
      expect([x.steps, x.helperIds, x.checklist, x.platforms]).toEqual([[], [], [], []]);
      expect([x.extra, x.pr, x.createdBy, x.estimateMin]).toEqual([null, null, null, 0]);
      expect(v.client(x.clientId!)).toBeTruthy();
    }
    // Nothing of a client the person cannot see is in it, and nothing of another workspace.
    expect(v.ledger.every((x) => x.tenantId === REFORM && v.clients.some((c) => c.id === x.clientId))).toBe(true);
    expect(me.userId).not.toBe(SEED.ownerUserId);
  });

  it('working a task is not signing it off: a review is passed by its reviewer, client approval by whoever runs approvals', async () => {
    const me = creative();
    const signIn = (userId: ID) => setAuth({ userId, tenantId: REFORM, actingAs: null });
    const stagesOf = (boardId: ID) =>
      t()
        .stages.filter((x) => x.boardId === boardId && !x.archivedAt)
        .sort((x, y) => x.position - y.position);
    // Work of theirs that is being made, with someone else down to review it and a client to approve it.
    const task = t().tasks.find((x) => {
      if (x.tenantId !== REFORM || x.completedAt || x.cancelledAt || !x.clientId) return false;
      const st = stagesOf(x.boardId);
      const here = st.findIndex((y) => y.id === x.stageId);
      const review = st.findIndex((y) => y.kind === 'review');
      const reviewer = x.steps.find((y) => y.stageId === st[review]?.id)?.userId;
      return st[here]?.kind === 'active' && review > here && st.findIndex((y) => y.kind === 'client') > review && !!reviewer && reviewer !== me.userId && x.steps.some((y) => y.stageId === x.stageId && y.userId === me.userId);
    })!;
    expect(task, 'the sample data gives a creative work in the making that someone else reviews').toBeTruthy();
    const st = stagesOf(task.boardId);
    const review = st.find((x) => x.kind === 'review')!;
    const client = st.find((x) => x.kind === 'client')!;
    const done = st.find((x) => x.kind === 'done')!;
    const reviewer = task.steps.find((x) => x.stageId === review.id)!.userId!;
    const at = () => t().tasks.find((x) => x.id === task.id)!.stageId;

    // Straight to done, or to the client, would jump the review.
    expect((await refused(A.moveTask(task.id, done.id), 'forbidden')).message).toMatch(/reviewer/);
    await refused(A.moveTasks([task.id], client.id), 'forbidden');
    expect(at()).toBe(task.stageId);

    // Sending it to review is theirs to do. Passing the review, or asking for changes in it, is not.
    await A.moveTask(task.id, review.id);
    await refused(A.moveTask(task.id, client.id), 'forbidden');
    await refused(A.moveTask(task.id, task.stageId, { changes: true, note: 'Looks fine to me' }), 'forbidden');
    // They can still pull their own work back, and send it again.
    await A.moveTask(task.id, task.stageId);
    await A.moveTask(task.id, review.id);

    // Nor can they make themselves the reviewer of a review nobody holds.
    owner();
    await A.assignTask(task.id, review.id, null);
    signIn(me.userId);
    await refused(A.assignTask(task.id, review.id, me.userId), 'forbidden');
    owner();
    await A.assignTask(task.id, review.id, reviewer);

    // The reviewer passes it, and it waits on the client.
    signIn(reviewer);
    await A.moveTask(task.id, client.id);
    expect(at()).toBe(client.id);

    // Taking it past the client is for whoever runs this client's approvals.
    signIn(me.userId);
    expect((await refused(A.moveTask(task.id, done.id), 'forbidden')).message).toMatch(/approvals/);
    owner();
    await A.moveTask(task.id, done.id);
    expect(at()).toBe(done.id);
  });

  it('sales sees their own leads and unowned ones, and cannot hand a lead to someone else', async () => {
    const me = withRole(/sales/i);
    const v = view();
    expect(v.leads.length).toBeGreaterThan(0);
    for (const l of v.leads) expect(l.ownerId === me.userId || l.ownerId == null || l.createdBy === me.userId).toBe(true);
    expect(v.tasks).toHaveLength(0);
    const other = t().members.find((m) => m.tenantId === REFORM && m.userId !== me.userId && /sales/i.test(roleOf(m).name) && m.status === 'active')!;
    const mine = v.leads.find((l) => l.ownerId === me.userId)!;
    await refused(A.setLeadOwner(mine.id, other.userId), 'forbidden');
    const theirs = t().leads.find((l) => l.tenantId === REFORM && l.ownerId === other.userId)!;
    await refused(A.updateLead(theirs.id, { note: 'poached' }), 'forbidden');
    // Claiming an unowned lead is allowed.
    const free = v.leads.find((l) => l.ownerId == null && !l.archivedAt);
    if (free) {
      await A.setLeadOwner(free.id, me.userId);
      expect(t().leads.find((l) => l.id === free.id)!.ownerId).toBe(me.userId);
    }
  });

  it('reads approved leave as leave for someone who sees attendance but not leave requests', async () => {
    const hr = withRole(/^hr/i);
    const hrRole = roleOf(hr);
    const req = t().leaveRequests.find((r) => r.tenantId === REFORM && r.status === 'approved' && r.userId !== hr.userId && r.from <= TODAY && r.to >= addDays(TODAY, -1) && !r.half)!;
    expect(req).toBeTruthy();
    const paid = t().leaveTypes.find((x) => x.id === req.typeId)!.paid;
    // A role that sees everyone's attendance and nobody's leave but its own.
    owner();
    await A.saveRole({ id: hrRole.id, name: hrRole.name, permissions: { ...hrRole.permissions, 'attendance.view': 'all', 'leave.view': 'own', 'leave.approve': 'none' } });
    setAuth({ userId: hr.userId, tenantId: REFORM, actingAs: null });
    const v = view();
    expect(v.leaveRequests.some((r) => r.id === req.id)).toBe(false);
    const day = [addDays(TODAY, -1), TODAY].filter((d) => d >= req.from && d <= req.to && v.isWorkingFor(req.userId)(d))[0]!;
    expect(day).toBeTruthy();
    const rec = attendanceDays(v, req.userId, day, day, NOW)[0]!;
    expect(rec.status).toBe('leave');
    // The day says it is leave, and nothing of which leave or why.
    expect(rec.leave?.name).toBe('Leave');
    expect(rec.leave?.paid).toBe(paid);
    expect(v.attendanceLeave.get(req.userId)?.get(day)).toEqual({ half: null, paid });

    // Someone who cannot see that person's attendance is told nothing more than that they are away.
    const designer = creative();
    const dv = view();
    expect(designer.userId).not.toBe(req.userId);
    expect(dv.attendanceLeave.has(req.userId)).toBe(false);
    expect(dv.away.get(req.userId)?.get(day)).toBe(1);
  });

  it('nobody can grant access beyond their own, and the owner role is fixed', async () => {
    owner();
    const hr = t().members.find((m) => m.tenantId === REFORM && /^hr/i.test(roleOf(m).name) && m.status === 'active')!;
    const hrRole = roleOf(hr);
    await A.saveRole({ id: hrRole.id, name: hrRole.name, permissions: { ...hrRole.permissions, 'settings.roles': true } });
    setAuth({ userId: hr.userId, tenantId: REFORM, actingAs: null });
    const e = await refused(A.saveRole({ name: 'Shadow owner', permissions: { 'invoices.view': 'all', 'invoices.approve': true } }), 'forbidden');
    expect(e.message).toMatch(/cannot grant/i);
    const ownerRole = t().roles.find((r) => r.tenantId === REFORM && r.system === 'owner')!;
    await refused(A.saveRole({ id: ownerRole.id, name: 'Founder', permissions: {} }), 'validation');
    await refused(A.setPersonRole(hr.userId, ownerRole.id), 'forbidden');
    // What they do hold, they can pass on.
    const assistant = await A.saveRole({ name: 'HR assistant', permissions: { 'attendance.view': 'all', 'leave.view': 'all' } });

    // Nor can a stronger role that already exists be handed out: not to someone else, not to themselves.
    const accounts = t().roles.find((r) => r.tenantId === REFORM && r.name === 'Accounts')!;
    const sales = t().members.find((m) => m.tenantId === REFORM && roleOf(m).name === 'Sales' && m.status === 'active')!;
    const other = await refused(A.setPersonRole(sales.userId, accounts.id), 'forbidden');
    expect(other.message).toMatch(/more than your own role/);
    await refused(A.setPersonRole(hr.userId, accounts.id), 'forbidden');
    expect(t().members.find((m) => m.id === sales.id)!.roleId).toBe(sales.roleId);
    expect(t().members.find((m) => m.id === hr.id)!.roleId).toBe(hr.roleId);
    // A role that reaches no further than theirs is theirs to give.
    await A.setPersonRole(sales.userId, assistant.id);
    expect(t().members.find((m) => m.id === sales.id)!.roleId).toBe(assistant.id);
  });

  it('adding a person can put them in a working role, never in one that runs more of the workspace than the inviter’s', async () => {
    owner();
    const admin = await A.saveRole({ name: 'Office admin', permissions: { 'settings.workspace': true, 'settings.roles': true, 'audit.view': true } });
    const designerRole = roleOf(creative());
    withRole(/^hr/i);
    const seat = { title: 'Coordinator', joinedOn: '2026-12-07' };

    // HR does none of a designer's or an accountant's work and still adds them: that is the job.
    const added = await A.invitePerson({ ...seat, name: 'Nadia Varkey', email: 'nadia.varkey@reformmedia.example', roleId: designerRole.id });
    expect(added.member).toMatchObject({ roleId: designerRole.id, status: 'invited' });
    const accounts = t().roles.find((r) => r.tenantId === REFORM && r.name === 'Accounts')!;
    await A.invitePerson({ ...seat, name: 'Jibin Paul', email: 'jibin.paul@reformmedia.example', roleId: accounts.id });

    // A second login in a role that hands out access would be a way round every other wall.
    const e = await refused(A.invitePerson({ ...seat, name: 'Second Self', email: 'second.self@reformmedia.example', roleId: admin.id }), 'forbidden');
    expect(e.message).toMatch(/helps run the workspace/);
    expect(t().users.some((u) => u.email === 'second.self@reformmedia.example')).toBe(false);

    // The owner can, and so can anyone whose own role already runs that much.
    owner();
    const ok = await A.invitePerson({ ...seat, name: 'Second Self', email: 'second.self@reformmedia.example', roleId: admin.id });
    expect(ok.member.roleId).toBe(admin.id);
  });

  it('a refused action leaves no trace', async () => {
    creative();
    const before = store.getState().version;
    await refused(A.createLead({ name: 'X', phone: '9000012345' }), 'forbidden');
    expect(store.getState().version).toBe(before);
    expect(store.getState().tables).toBe(store.getState().tables);
  });

  it('the last owner cannot be removed or demoted', async () => {
    const me = owner();
    const owners = t().members.filter((m) => m.tenantId === REFORM && roleOf(m).system === 'owner' && m.status === 'active');
    const other = t().roles.find((r) => r.tenantId === REFORM && r.system !== 'owner')!;
    if (owners.length === 1) await refused(A.setPersonRole(me.userId, other.id), 'validation');
    await refused(A.deactivatePerson(me.userId, { leftOn: TODAY, handOverTo: null }), 'validation');
  });
});

describe('tasks and hand-offs', () => {
  function openTaskWithNextOwner(): { task: Task; nextStageId: ID; nextOwner: ID } {
    for (const task of t().tasks) {
      if (task.tenantId !== REFORM || task.completedAt || task.cancelledAt) continue;
      const stages = t()
        .stages.filter((s) => s.boardId === task.boardId && !s.archivedAt)
        .sort((a, b) => a.position - b.position);
      const i = stages.findIndex((s) => s.id === task.stageId);
      const next = stages[i + 1];
      const step = next ? task.steps.find((s) => s.stageId === next.id) : undefined;
      const here = task.steps.find((s) => s.stageId === task.stageId);
      if (next && step?.userId && step.userId !== here?.userId && step.userId !== SEED.ownerUserId && ['active', 'review'].includes(next.kind)) return { task, nextStageId: next.id, nextOwner: step.userId };
    }
    throw new Error('no task with a next owner in the sample data');
  }

  it('moving a task on finishes the step, hands it to the next owner and tells them', async () => {
    owner();
    const { task, nextStageId, nextOwner } = openTaskWithNextOwner();
    const notes = t().notifications.filter((n) => n.userId === nextOwner).length;
    await A.moveTask(task.id, nextStageId);
    const after = t().tasks.find((x) => x.id === task.id)!;
    expect(after.stageId).toBe(nextStageId);
    expect(sec(after.steps.find((s) => s.stageId === task.stageId)?.doneAt ?? NOW)).toBe(sec(NOW));
    expect(sec(after.stageSince)).toBe(sec(NOW));
    expect(t().notifications.filter((n) => n.userId === nextOwner).length).toBe(notes + 1);
    expect(t().taskEvents.some((e) => e.taskId === task.id && e.kind === 'stage' && e.toStageId === nextStageId)).toBe(true);
  });

  it('sending back for changes needs a reason and reopens the work', async () => {
    owner();
    const { task, nextStageId } = openTaskWithNextOwner();
    await A.moveTask(task.id, nextStageId);
    await refused(A.moveTask(task.id, task.stageId, { changes: true }), 'validation');
    await A.moveTask(task.id, task.stageId, { changes: true, note: 'Logo is off-centre' });
    const after = t().tasks.find((x) => x.id === task.id)!;
    expect(after.changesRequested).toBe(true);
    expect(after.steps.find((s) => s.stageId === task.stageId)?.doneAt ?? null).toBeNull();
    expect(t().taskComments.some((c) => c.taskId === task.id && c.body === 'Logo is off-centre')).toBe(true);
  });

  it('a task reaching done is completed, and reopening clears it', async () => {
    owner();
    const { task } = openTaskWithNextOwner();
    const stages = t()
      .stages.filter((s) => s.boardId === task.boardId && !s.archivedAt)
      .sort((a, b) => a.position - b.position);
    const done = stages.find((s) => s.kind === 'done')!;
    await A.moveTask(task.id, done.id);
    expect(sec(t().tasks.find((x) => x.id === task.id)!.completedAt)).toBe(sec(NOW));
    await A.moveTask(task.id, stages[1].id);
    expect(t().tasks.find((x) => x.id === task.id)!.completedAt).toBeNull();
  });

  it('dropping needs a reason, keeps the task in its month’s book, and can be undone', async () => {
    owner();
    const { task } = openTaskWithNextOwner();
    await refused(A.cancelTasks(task.id, '  '), 'validation');
    const kindOf = (id: ID) => t().stages.find((s) => s.id === id)?.kind;
    const same = () => t().tasks.filter((x) => x.tenantId === REFORM && x.clientId === task.clientId && x.workMonth === task.workMonth && x.origin === 'plan');
    const before = bookOf(same(), kindOf, 'Asia/Kolkata');
    await A.cancelTasks(task.id, 'Client paused the campaign');
    const after = bookOf(same(), kindOf, 'Asia/Kolkata');
    if (task.origin === 'plan') {
      expect(after.planned).toBe(before.planned);
      expect(after.dropped).toBe(before.dropped + 1);
    }
    await refused(A.moveTask(task.id, task.steps[0].stageId), 'validation');
    await A.restoreTask(task.id);
    expect(t().tasks.find((x) => x.id === task.id)!.cancelledAt).toBeNull();
  });

  it('client approval: a link, the client’s answer, and the task moves on its own', async () => {
    owner();
    // A client task on a board with a client stage, not yet with the client.
    const boardsWithClient = new Set(t().stages.filter((s) => s.tenantId === REFORM && s.kind === 'client' && !s.archivedAt).map((s) => s.boardId));
    const kindOf = (id: ID) => t().stages.find((s) => s.id === id)?.kind;
    const task = t().tasks.find((x) => x.tenantId === REFORM && x.clientId && boardsWithClient.has(x.boardId) && !x.completedAt && !x.cancelledAt && ['active', 'review'].includes(kindOf(x.stageId) ?? '') && !t().approvals.some((a) => a.taskId === x.id && !a.decidedAt))!;
    const approval = await A.sendForApproval(task.id);
    expect(kindOf(t().tasks.find((x) => x.id === task.id)!.stageId)).toBe('client');
    const page = A.approvalByToken(approval.token)!;
    expect(page.state).toBe('open');
    expect(page.task.title).toBe(task.title);
    expect(JSON.stringify(page)).not.toMatch(/"amount"|salary|"phone"/);
    A.openApprovalLink(approval.token);
    expect(t().approvals.find((a) => a.id === approval.id)!.opens).toBe(1);
    // The client asks for changes: the work goes back, flagged.
    await expect(A.decideApprovalByToken(approval.token, 'changes', { name: 'Client', comment: '' })).rejects.toThrow(/what you would like changed/i);
    await A.decideApprovalByToken(approval.token, 'changes', { name: 'Noor', comment: 'Make the price bigger' });
    let after = t().tasks.find((x) => x.id === task.id)!;
    expect(after.changesRequested).toBe(true);
    expect(kindOf(after.stageId)).toBe('active');
    await expect(A.decideApprovalByToken(approval.token, 'approved', { name: 'Noor' })).rejects.toThrow(/already been answered/i);
    // Round two is a new link; approving moves the task past the client stage.
    const second = await A.sendForApproval(task.id);
    expect(second.round).toBe(approval.round + 1);
    expect(second.token).not.toBe(approval.token);
    await A.decideApprovalByToken(second.token, 'approved', { name: 'Noor' });
    after = t().tasks.find((x) => x.id === task.id)!;
    expect(['scheduled', 'done']).toContain(kindOf(after.stageId));
    expect(after.changesRequested).toBe(false);
    expect(A.approvalByToken('nope')).toBeNull();
  });

  it('an expired link cannot be used', async () => {
    owner();
    const boardsWithClient = new Set(t().stages.filter((s) => s.tenantId === REFORM && s.kind === 'client' && !s.archivedAt).map((s) => s.boardId));
    const task = t().tasks.find((x) => x.tenantId === REFORM && x.clientId && boardsWithClient.has(x.boardId) && !x.completedAt && !x.cancelledAt && !t().approvals.some((a) => a.taskId === x.id && !a.decidedAt))!;
    const approval = await A.sendForApproval(task.id);
    setNowForTests(new Date(Date.parse(approval.expiresAt) + 1000).toISOString());
    expect(A.approvalByToken(approval.token)!.state).toBe('expired');
    await expect(A.decideApprovalByToken(approval.token, 'approved', { name: 'Noor' })).rejects.toThrow(/expired/i);
  });
});

describe('months and plans', () => {
  it('the monthly run is idempotent', () => {
    const before = t().tasks.length;
    runJobs();
    const once = t().tasks.length;
    runJobs();
    expect(t().tasks.length).toBe(once);
    // The sample data already holds this month, so the first run adds nothing either.
    expect(once).toBe(before);
    const keys = new Set<string>();
    for (const x of t().tasks) {
      if (x.origin !== 'plan') continue;
      const k = `${x.tenantId}:${x.clientId}:${x.planLineKey}:${x.workMonth}:${x.seq}`;
      expect(keys.has(k), `duplicate ${k}`).toBe(false);
      keys.add(k);
    }
  });

  it('every client month adds up: planned = done + late + in progress + not started + dropped', () => {
    owner();
    const v = view();
    for (const month of ['2026-10', '2026-11', '2026-12', '2027-01']) {
      const a = agencyMonth(v, month);
      for (const m of a.clients) {
        const b = m.book;
        expect(b.done + b.doneLate + b.inProgress + b.notStarted + b.dropped, `${m.client.name} ${month}`).toBe(b.planned);
        expect(b.open).toBe(b.inProgress + b.notStarted);
        // Carried-in work belongs to an earlier month: it is never part of this month's promise.
        for (const c of m.carriedIn) expect(c.task.workMonth < month).toBe(true);
      }
      expect(a.book.planned).toBe(a.clients.reduce((n, m) => n + m.book.planned, 0));
    }
  });

  it('what last month left open is carried into this month, and only this month’s view of it changes when it is finished', async () => {
    owner();
    let v = view();
    const nov = agencyMonth(v, '2026-11');
    const dec = agencyMonth(v, '2026-12');
    const stillOpen = dec.carriedIn.filter((c) => c.fate === 'still_open');
    expect(stillOpen.length, 'the sample data leaves November work open').toBeGreaterThan(0);
    const victim = stillOpen[0].task;
    const done = v.stagesOf(victim.boardId).find((s) => s.kind === 'done')!;
    await A.moveTask(victim.id, done.id);
    v = view();
    const nov2 = agencyMonth(v, '2026-11');
    const dec2 = agencyMonth(v, '2026-12');
    // November promised the same; it now shows one more delivered late, one fewer open.
    expect(nov2.book.planned).toBe(nov.book.planned);
    if (victim.workMonth === '2026-11' && victim.origin === 'plan') {
      expect(nov2.book.doneLate).toBe(nov.book.doneLate + 1);
      expect(nov2.book.open).toBe(nov.book.open - 1);
    }
    // December's own promise is untouched; its carried list shows the work as cleared.
    expect(dec2.book).toEqual(dec.book);
    expect(dec2.carry.cleared).toBe(dec.carry.cleared + 1);
    expect(dec2.carry.stillOpen).toBe(dec.carry.stillOpen - 1);
    expect(dec2.carry.total).toBe(dec.carry.total);
  });

  it('raising a plan line mid-month creates only the difference; lowering it lists the surplus', async () => {
    owner();
    const v = view();
    const cm = v.clients.map((c) => clientMonth(v, c.id, '2026-12')).find((m) => m && m.version && m.retainer && !m.partial && m.lines.some((l) => l.line && l.planned >= 4 && l.book.notStarted >= 2));
    expect(cm, 'a client with a full month and a line of 4+').toBeTruthy();
    const target = cm!.lines.find((l) => l.line && l.planned >= 4 && l.book.notStarted >= 2)!;
    const tasksBefore = t().tasks.filter((x) => x.clientId === cm!.client.id && x.workMonth === '2026-12' && x.planLineKey === target.line!.key).length;
    const raised = cm!.version!.lines.map((l) => (l.key === target.line!.key ? { ...l, count: l.count + 3 } : l));
    const up = await A.savePlan(cm!.client.id, { effectiveMonth: '2026-12', lines: raised, repeats: true });
    expect(up.created).toBe(3);
    expect(t().tasks.filter((x) => x.clientId === cm!.client.id && x.workMonth === '2026-12' && x.planLineKey === target.line!.key).length).toBe(tasksBefore + 3);
    // November still shows what November promised.
    const novLine = clientMonth(view(), cm!.client.id, '2026-11')?.lines.find((l) => l.line?.key === target.line!.key);
    if (novLine) expect(novLine.planned).toBeLessThanOrEqual(target.line!.count);
    const lowered = raised.map((l) => (l.key === target.line!.key ? { ...l, count: l.count - 4 } : l));
    const down = await A.savePlan(cm!.client.id, { effectiveMonth: '2026-12', lines: lowered, repeats: true });
    expect(down.created).toBe(0);
    expect(down.surplus.length).toBeGreaterThan(0);
    for (const id of down.surplus) expect(t().tasks.find((x) => x.id === id)!.planLineKey).toBe(target.line!.key);
    await refused(A.savePlan(cm!.client.id, { effectiveMonth: '2026-11', lines: lowered, repeats: true }), 'validation');
  });

  it('a one-time deliverable is its month’s alone; a month planned ahead keeps its own plan and can be put on the boards early', async () => {
    owner();
    const v = view();
    const full = (id: ID, month: string) => {
      const m = clientMonth(v, id, month);
      return !!m && !!m.retainer && !m.partial;
    };
    const cm = v.clients.map((c) => clientMonth(v, c.id, '2026-12')).find((m) => m && m.version && m.version.repeats && m.version.lines.length > 0 && full(m.client.id, '2026-12') && full(m.client.id, '2027-01') && full(m.client.id, '2027-02'));
    expect(cm, 'a client covered in full from December to February').toBeTruthy();
    const id = cm!.client.id;
    const usual = cm!.version!.lines;
    const monthly = usual.reduce((n, l) => n + l.count, 0);
    const mine = (month: string, key?: string) => t().tasks.filter((x) => x.clientId === id && x.workMonth === month && x.origin === 'plan' && (!key || x.planLineKey === key));
    const decBefore = mine('2026-12').length;

    // ---- December gets a brand film, twice over, one time.
    const film = { key: '', name: 'Brand film', description: '', boardId: usual[0]!.boardId, type: 'Film', count: 2, rhythm: { kind: 'anytime' as const }, ownerId: null, reviewerId: null, copyId: null, estimateMin: 120, platforms: [], icon: 'video', once: true };
    const dec = await A.savePlan(id, { effectiveMonth: '2026-12', lines: [...usual, film] });
    expect(dec.onBoards).toBe(true);
    expect(dec.created).toBe(2);
    expect(dec.version.repeats).toBe(true);
    const filmKey = dec.version.lines.find((l) => l.name === 'Brand film')!.key;
    expect(filmKey).not.toBe('');
    expect(dec.version.lines.find((l) => l.key === filmKey)!.once).toBe(true);
    expect(usual.every((l) => !dec.version.lines.find((x) => x.key === l.key)!.once)).toBe(true);
    expect(mine('2026-12', filmKey)).toHaveLength(2);
    expect(mine('2026-12')).toHaveLength(decBefore + 2);
    // January follows December without the film.
    const jan = clientMonth(view(), id, '2027-01')!;
    expect(jan.version!.id).toBe(dec.version.id);
    expect(jan.lines.some((l) => l.line?.key === filmKey)).toBe(false);
    expect(jan.book.planned).toBe(monthly);

    // ---- January is given a plan of its own: two more of the first line. Nothing happens on the boards yet.
    const tasksBefore = t().tasks.length;
    const raised = planForMonth(id, '2027-01').map((l, i) => (i === 0 ? { ...l, count: l.count + 2 } : l));
    const own = await A.savePlan(id, { effectiveMonth: '2027-01', lines: raised, note: 'Two more from January' });
    expect(own.onBoards).toBe(false);
    expect(own.created).toBe(0);
    expect(own.later).toEqual([]);
    expect(t().tasks).toHaveLength(tasksBefore);
    expect(clientMonth(view(), id, '2027-01')!.book.planned).toBe(monthly + 2);
    // February follows January; December reads as it did.
    expect(clientMonth(view(), id, '2027-02')!.book.planned).toBe(monthly + 2);
    expect(clientMonth(view(), id, '2026-12')!.lines.find((l) => l.line?.key === usual[0]!.key)!.planned).toBe(usual[0]!.count);
    // Changing December again does not reach January, and the save says so.
    const again = await A.savePlan(id, { effectiveMonth: '2026-12', lines: dec.version.lines, note: 'No change' });
    expect(again.later).toEqual(['2027-01']);
    expect(again.created).toBe(0);
    expect(clientMonth(view(), id, '2027-01')!.book.planned).toBe(monthly + 2);

    // ---- January is put on the boards ahead of its first day, and then follows its plan at once.
    const made = await A.createMonth(id, '2027-01');
    expect(made).toBe(monthly + 2);
    expect(mine('2027-01')).toHaveLength(monthly + 2);
    expect(mine('2027-01').every((x) => x.dueOn >= '2027-01-01' && x.dueOn <= '2027-01-31')).toBe(true);
    expect(mine('2027-01', filmKey)).toHaveLength(0);
    const more = await A.savePlan(id, { effectiveMonth: '2027-01', lines: own.version.lines.map((l, i) => (i === 0 ? { ...l, count: l.count + 1 } : l)) });
    expect(more.onBoards).toBe(true);
    expect(more.created).toBe(1);
    expect(mine('2027-01')).toHaveLength(monthly + 3);

    // ---- When January comes, the monthly run finds nothing missing for this client and makes no film.
    setNowForTests('2027-01-03T06:00:00.000Z');
    runJobs();
    expect(mine('2027-01')).toHaveLength(monthly + 3);
    expect(mine('2027-01', filmKey)).toHaveLength(0);
    const seqs = new Set(mine('2027-01').map((x) => `${x.planLineKey}:${x.seq}`));
    expect(seqs.size).toBe(monthly + 3);
  });

  it('a lapsed retainer creates nothing until it is renewed', async () => {
    owner();
    const v = view();
    const lapsed = v.retainers.find((r) => r.status === 'active' && r.endOn < TODAY && r.cycle === 'monthly' && v.planVersions.some((p) => p.clientId === r.clientId));
    expect(lapsed, 'the sample data has a lapsed retainer').toBeTruthy();
    const own = () => t().tasks.filter((x) => x.clientId === lapsed!.clientId && x.workMonth === '2026-12' && x.origin === 'plan').length;
    expect(own()).toBe(0);
    const res = await A.renewRetainer(lapsed!.id, { endOn: '2027-05-31' });
    expect(res.created).toBeGreaterThan(0);
    expect(own()).toBe(res.created);
  });
});

describe('leads', () => {
  it('a phone number is one lead, however it is typed', async () => {
    owner();
    const existing = t().leads.find((l) => l.tenantId === REFORM && l.phone.startsWith('91') && !l.archivedAt)!;
    const local = existing.phone.slice(2);
    const e = await refused(A.createLead({ name: 'Same person', phone: `+91 ${local.slice(0, 5)} ${local.slice(5)}` }), 'conflict');
    expect((e.existing as { id: ID }).id).toBe(existing.id);
    expect(A.leadPhoneTaken(`0${local}`)?.id).toBe(existing.id);
    // The same number in another tenant is that tenant's business.
    setAuth({ userId: t().members.find((m) => m.tenantId === OTHER && m.status === 'active' && roleOf(m).system === 'owner')!.userId, tenantId: OTHER, actingAs: null });
    expect(A.leadPhoneTaken(existing.phone)).toBeNull();
  });

  it('losing a lead needs a reason and closes its follow-ups; a won lead becomes a client once', async () => {
    owner();
    const stages = t().leadStages.filter((s) => s.tenantId === REFORM);
    const lost = stages.find((s) => s.type === 'lost')!;
    const open = t().leads.filter((l) => l.tenantId === REFORM && !l.archivedAt && stages.find((s) => s.id === l.stageId)?.type === 'open');
    const withFollowUp = open.find((l) => t().followUps.some((f) => f.leadId === l.id && !f.doneAt))!;
    await refused(A.setLeadStage(withFollowUp.id, lost.id), 'validation');
    await A.setLeadStage(withFollowUp.id, lost.id, { lostReasonId: t().lostReasons.find((r) => r.tenantId === REFORM)!.id });
    expect(t().followUps.some((f) => f.leadId === withFollowUp.id && !f.doneAt)).toBe(false);
    expect(sec(t().leads.find((l) => l.id === withFollowUp.id)!.lostAt)).toBe(sec(NOW));

    const lead = open.find((l) => l.id !== withFollowUp.id)!;
    const pkg = t().packages.find((p) => p.tenantId === REFORM && p.lines.length > 0 && p.cycle === 'monthly')!;
    const res = await A.convertLead(lead.id, { client: { name: 'Converted Test Co' }, retainer: { name: pkg.name, packageId: pkg.id, amount: 30000, cycle: 'monthly', startOn: '2026-12-01', endOn: '2027-05-31' }, planFromPackage: true });
    expect(res.client.leadId).toBe(lead.id);
    const after = t().leads.find((l) => l.id === lead.id)!;
    expect(after.clientId).toBe(res.client.id);
    expect(sec(after.wonAt)).toBe(sec(NOW));
    expect(res.created).toBe(t().tasks.filter((x) => x.clientId === res.client.id).length);
    expect(res.created).toBeGreaterThan(0);
    await refused(A.convertLead(lead.id, { client: { name: 'Again' }, retainer: null, planFromPackage: false }), 'conflict');
    await refused(A.setLeadStage(lead.id, lost.id, { lostReasonId: t().lostReasons.find((r) => r.tenantId === REFORM)!.id }), 'validation');
  });
});

describe('billing', () => {
  it('a draft has no number; approval numbers it next in its series; a cancelled number is never reused', async () => {
    withRole(/accounts/i);
    const client = t().clients.find((c) => c.tenantId === REFORM && c.billsWithGst && c.stateCode === t().tenants.find((x) => x.id === REFORM)!.stateCode && !c.archivedAt)!;
    const draft = await A.createInvoice({ clientId: client.id, items: [{ serviceId: null, description: 'Brand film', quantity: 1, rate: 50000, kind: 'service', sac: null }] });
    expect(draft.number).toBeNull();
    expect(draft.invoiceDate).toBeNull();
    const maxSeq = (series: string, fy: string) => t().invoices.filter((i) => i.tenantId === REFORM && i.series === series && i.fy === fy).reduce((n, i) => Math.max(n, i.seq ?? 0), 0);
    // The tenant's GSTIN is a placeholder in the sample data; an owner sets one if it is missing.
    if (!t().tenants.find((x) => x.id === REFORM)!.gstin) {
      owner();
      await A.updateWorkspace({ gstin: '32ABCDE1234F1Z5' });
      withRole(/accounts/i);
    }
    const before = maxSeq('gst', '26-27');
    const approved = await A.approveInvoice(draft.id);
    expect(approved.seq).toBe(before + 1);
    expect(approved.number).toMatch(/\/26-27\/\d{3}$/);
    expect(approved.invoiceDate).toBe(TODAY);
    const totals = docTotals(approved);
    expect(totals.cgst).toBe(4500);
    expect(totals.sgst).toBe(4500);
    expect(totals.total).toBe(59000);
    await refused(A.updateInvoice(approved.id, { notes: 'x' }), 'validation');
    await A.cancelInvoice(approved.id, 'Raised twice');
    const next = await A.createInvoice({ clientId: client.id, items: [{ serviceId: null, description: 'Brand film', quantity: 1, rate: 50000, kind: 'service', sac: null }] });
    expect((await A.approveInvoice(next.id)).seq).toBe(before + 2);
  });

  it('a receipt cannot settle more than it holds or more than an invoice owes', async () => {
    withRole(/accounts/i);
    const v = view();
    const unpaid = v.invoices.find((i) => i.status === 'approved' && !v.allocations.some((a) => a.invoiceId === i.id))!;
    const total = docTotals(unpaid).total;
    await refused(A.recordReceipt({ clientId: unpaid.clientId, receivedOn: TODAY, amount: 100, currency: unpaid.currency, method: 'bank', allocations: [{ invoiceId: unpaid.id, amount: 200, tds: 0 }] }), 'validation');
    await refused(A.recordReceipt({ clientId: unpaid.clientId, receivedOn: TODAY, amount: total + 500, currency: unpaid.currency, method: 'bank', allocations: [{ invoiceId: unpaid.id, amount: total + 1, tds: 0 }] }), 'validation');
    const tds = Math.round(total * 0.02);
    const r = await A.recordReceipt({ clientId: unpaid.clientId, receivedOn: TODAY, amount: total - tds, currency: unpaid.currency, method: 'bank', allocations: [{ invoiceId: unpaid.id, amount: total - tds, tds }] });
    expect(r.amount).toBe(total - tds);
    await refused(A.cancelInvoice(unpaid.id, 'Entered wrongly'), 'validation');
  });

  it('retainer months are drafted once', async () => {
    owner();
    const first = await A.draftRetainerInvoices();
    expect(first).toBe(0);
    const pairs = new Set<string>();
    for (const i of t().invoices) {
      if (!i.retainerId || !i.period) continue;
      const k = `${i.retainerId}:${i.period}`;
      expect(pairs.has(k), `two invoices for ${k}`).toBe(false);
      pairs.add(k);
    }
  });
});

describe('attendance and leave', () => {
  it('one check-in a day, and check-out only after it', async () => {
    const me = t().members.find((m) => m.tenantId === REFORM && m.status === 'active' && !t().attendance.some((a) => a.userId === m.userId && a.date === TODAY) && !t().leaveRequests.some((r) => r.userId === m.userId && r.status === 'approved' && r.from <= TODAY && r.to >= TODAY))!;
    setAuth({ userId: me.userId, tenantId: REFORM, actingAs: null });
    await refused(A.checkOut(), 'validation');
    const rec = await A.checkIn({ mode: 'office', lat: null, lng: null });
    expect(rec.date).toBe(TODAY);
    await refused(A.checkIn({ mode: 'home' }), 'conflict');
    await A.checkOut();
    await refused(A.checkOut(), 'conflict');
  });

  it('nobody decides their own leave, and overlapping requests are refused', async () => {
    const hr = withRole(/^hr/i);
    const type = t().leaveTypes.find((x) => x.tenantId === REFORM && x.paid && x.allowance > 0 && !x.archivedAt)!;
    // A working stretch well ahead, clear of the sample data.
    const from = '2027-02-09';
    const req = await A.requestLeave({ typeId: type.id, from, to: '2027-02-10', reason: 'Family function' });
    await refused(A.decideLeave(req.id, 'approved'), 'forbidden');
    await refused(A.requestLeave({ typeId: type.id, from: '2027-02-10', to: '2027-02-11', reason: 'Again' }), 'validation');
    owner();
    await refused(A.decideLeave(req.id, 'declined'), 'validation');
    await A.decideLeave(req.id, 'approved');
    await refused(A.decideLeave(req.id, 'approved'), 'validation');
    expect(view().away.get(hr.userId)?.get(from)).toBe(1);
  });

  it('deactivating a person leaves none of their open work with them', async () => {
    owner();
    const busy = t()
      .members.filter((m) => m.tenantId === REFORM && m.status === 'active' && m.userId !== SEED.ownerUserId)
      .map((m) => ({ m, n: t().tasks.filter((x) => x.tenantId === REFORM && !x.completedAt && !x.cancelledAt && x.steps.some((s) => s.userId === m.userId && !s.doneAt)).length }))
      .sort((a, b) => b.n - a.n)[0];
    expect(busy.n).toBeGreaterThan(0);
    const heir = t().members.find((m) => m.tenantId === REFORM && m.status === 'active' && m.userId !== busy.m.userId && m.userId !== SEED.ownerUserId)!;
    const res = await A.deactivatePerson(busy.m.userId, { leftOn: TODAY, handOverTo: heir.userId });
    expect(res.moved.steps).toBeGreaterThan(0);
    for (const x of t().tasks) if (x.tenantId === REFORM && !x.completedAt && !x.cancelledAt) for (const s of x.steps) if (!s.doneAt) expect(s.userId).not.toBe(busy.m.userId);
    for (const l of t().leads) if (l.tenantId === REFORM && !l.wonAt && !l.lostAt && !l.archivedAt) expect(l.ownerId).not.toBe(busy.m.userId);
    for (const c of t().clients) if (c.tenantId === REFORM && !c.archivedAt) expect(c.accountManagerId).not.toBe(busy.m.userId);
    setAuth({ userId: busy.m.userId, tenantId: REFORM, actingAs: null });
    expect(resolveSession(t()).kind).not.toBe('ok');
  });
});

describe('settings', () => {
  it('a board keeps a done stage last, and a stage with tasks in it cannot simply vanish', async () => {
    owner();
    const board = t().boards.find((b) => b.tenantId === REFORM && !b.archivedAt)!;
    const stages = t()
      .stages.filter((s) => s.boardId === board.id && !s.archivedAt)
      .sort((a, b) => a.position - b.position);
    const done = stages[stages.length - 1];
    await refused(A.archiveStage(done.id), 'validation');
    const busy = stages.find((s) => t().tasks.some((x) => x.stageId === s.id && !x.cancelledAt) && s.kind !== 'done');
    if (busy) await refused(A.archiveStage(busy.id), 'validation');
    const added = await A.saveStage({ boardId: board.id, name: 'Proofread', kind: 'review' });
    const order = t()
      .stages.filter((s) => s.boardId === board.id && !s.archivedAt)
      .sort((a, b) => a.position - b.position);
    expect(order[order.length - 1].id).toBe(done.id);
    expect(order[order.length - 2].id).toBe(added.id);
    await refused(A.archiveBoard(board.id, true), 'validation');
  });

  it('a new tenant starts with its own roles, boards and lists, and nothing of anyone else’s', async () => {
    setAuth({ userId: SEED.platformAdminUserId, tenantId: null, actingAs: null });
    const before = Object.fromEntries(TABLE_NAMES.map((k) => [k, t()[k].length]));
    const tenant = await A.createTenant({ name: 'Northlight Studio', ownerName: 'Test Owner', ownerEmail: 'owner@northlight.test', timezone: 'Asia/Kolkata', country: 'India', baseCurrency: 'INR' });
    expect(t().roles.filter((r) => r.tenantId === tenant.id).length).toBeGreaterThan(3);
    expect(t().boards.filter((b) => b.tenantId === tenant.id).length).toBeGreaterThan(0);
    expect(t().tasks.filter((x) => x.tenantId === tenant.id)).toHaveLength(0);
    expect(t().clients.filter((x) => x.tenantId === tenant.id)).toHaveLength(0);
    for (const k of ['tasks', 'leads', 'clients', 'invoices'] as const) expect(t()[k].length).toBe(before[k]);
    await refused(A.createTenant({ name: 'Northlight Studio', ownerName: 'X', ownerEmail: 'x@y.test', timezone: 'Asia/Kolkata', country: 'India', baseCurrency: 'INR' }), 'conflict');
  });
});

it('the empty table set names every table', () => {
  expect(Object.keys(emptyTables()).sort()).toEqual([...TABLE_NAMES].sort());
});
