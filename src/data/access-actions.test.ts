/**
 * Access as the actions keep it, on the sample data: a role is a preset its holders share, a
 * person's own permissions are theirs alone, boards are handed out by people who can see them,
 * and what is deleted leaves nothing pointing at nothing.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { customOver, scopeOf, withCustom } from '@/domain/permissions';
import { RepoError, type ID, type Tables } from '@/domain/types';
import { dateOfTs } from '@/lib/dates';
import * as A from './actions';
import { setNowForTests } from './clock';
import { buildSeed, SEED } from './seed';
import { canSeeBoard } from './select';
import { resolveSession, setAuth } from './session';
import { initStore, store } from './store';
import { buildView, type View } from './view';

const NOW = '2026-12-02T06:00:00.000Z'; // 11:30 in Kozhikode
const TODAY = '2026-12-02';
const REFORM = SEED.reformTenantId;
const OWNER = SEED.ownerUserId;
let pristine: Tables;

async function fresh(): Promise<void> {
  setNowForTests(NOW);
  pristine ??= buildSeed(TODAY, NOW);
  await initStore({ seed: () => ({ tables: structuredClone(pristine), seededFor: TODAY }), persist: false, fresh: true });
}

const t = () => store.getState().tables;
const as = (userId: ID) => setAuth({ userId, tenantId: REFORM, actingAs: null });
const seat = (userId: ID) => t().members.find((m) => m.tenantId === REFORM && m.userId === userId)!;
const role = (id: ID) => t().roles.find((r) => r.id === id)!;
const audit = (action: string) => t().audit.filter((a) => a.tenantId === REFORM && a.action === action);

function view(): View {
  const st = resolveSession(t());
  if (st.kind !== 'ok') throw new Error('not signed in');
  return buildView(t(), st.session, dateOfTs(NOW, st.session.tenant.timezone), store.getState().version);
}

async function refused(p: Promise<unknown>, code: RepoError['code'], says?: string | RegExp): Promise<void> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(RepoError);
    expect((e as RepoError).code).toBe(code);
    if (says) expect((e as RepoError).message).toMatch(says);
    return;
  }
  throw new Error(`expected a ${code} refusal, but it went through`);
}

/** The founder lets a role manage roles (or anything else), the way Settings would. */
async function grant(roleId: ID, extra: Record<string, boolean | string>): Promise<void> {
  as(OWNER);
  const r = role(roleId);
  await A.saveRole({ id: r.id, name: r.name, permissions: { ...r.permissions, ...extra } });
}

beforeEach(fresh);

describe('a person’s own permissions', () => {
  it('a permission raised for one person reaches them, and nobody else in the role', async () => {
    const before = structuredClone(role('role_creative'));
    as('u_anjali');
    expect(view().can('invoices.view')).toBe(false);
    expect(view().invoices).toHaveLength(0);

    as(OWNER);
    await A.setPersonAccess('u_anjali', { custom: { 'invoices.view': 'all' } });
    expect(seat('u_anjali').custom).toEqual({ 'invoices.view': 'all' });
    // The role itself is untouched: it is still what everyone else in it holds.
    expect(role('role_creative')).toEqual(before);

    as('u_anjali');
    const st = resolveSession(t());
    expect(st.kind === 'ok' && st.session.role.id).toBe('role_creative');
    expect(st.kind === 'ok' && st.session.role.name).toBe(before.name);
    expect(view().scope('invoices.view')).toBe('all');
    expect(view().invoices).toHaveLength(t().invoices.filter((i) => i.tenantId === REFORM).length);

    as('u_liya');
    expect(view().can('invoices.view')).toBe(false);
    expect(view().invoices).toHaveLength(0);

    expect(audit('custom_permissions')).toHaveLength(1);
    expect(audit('custom_permissions')[0].summary).toContain('Anjali Nair: 1 permission of their own');
    expect(t().notifications.some((n) => n.userId === 'u_anjali' && n.title === 'What you can see and do has changed')).toBe(true);
  });

  it('a permission lowered for one person is taken from them alone', async () => {
    as('u_anjali');
    const sawBefore = view().tasks.length;
    as('u_liya');
    const liyaBefore = view().tasks.length;

    as(OWNER);
    await A.setPersonAccess('u_anjali', { custom: { 'tasks.view': 'own' } });
    as('u_anjali');
    expect(view().scope('tasks.view')).toBe('own');
    expect(view().tasks.length).toBeLessThan(sawBefore);
    as('u_liya');
    expect(view().scope('tasks.view')).toBe('team');
    expect(view().tasks).toHaveLength(liyaBefore);
  });

  it('keeps only what differs from the role, and nothing at all once it is put back', async () => {
    as(OWNER);
    await A.setPersonAccess('u_anjali', { custom: { 'tasks.view': 'team', 'invoices.view': 'own', 'data.export': false } });
    // tasks.view is what the role gives and export is already off: neither is a difference.
    expect(seat('u_anjali').custom).toEqual({ 'invoices.view': 'own' });
    await A.setPersonAccess('u_anjali', { custom: {} });
    expect('custom' in seat('u_anjali')).toBe(false);
    expect(audit('custom_permissions').map((a) => a.summary)).toEqual(expect.arrayContaining([expect.stringContaining('back to exactly what')]));
  });

  it('a level the catalogue does not allow buys nothing', async () => {
    as(OWNER);
    // Invoices reach none, own or all: there is no "team".
    await A.setPersonAccess('u_anjali', { custom: { 'invoices.view': 'team' } });
    expect('custom' in seat('u_anjali')).toBe(false);
  });

  it('changing the role clears them, and new ones can be set on the new role in the same step', async () => {
    as(OWNER);
    await A.setPersonAccess('u_anjali', { custom: { 'invoices.view': 'all', 'tasks.cancel': true } });
    await A.setPersonRole('u_anjali', 'role_team_lead');
    expect(seat('u_anjali').roleId).toBe('role_team_lead');
    expect('custom' in seat('u_anjali')).toBe(false);
    expect(audit('role_changed').some((a) => a.summary.includes('2 permissions of their own cleared'))).toBe(true);
    as('u_anjali');
    expect(view().can('invoices.view')).toBe(false);

    as(OWNER);
    await A.setPersonAccess('u_anjali', { roleId: 'role_creative', custom: { 'dash.delivery': true }, boardIds: ['b_design'] });
    expect(seat('u_anjali')).toMatchObject({ roleId: 'role_creative', custom: { 'dash.delivery': true }, boardIds: ['b_design'] });
  });

  it('one refused part saves none of it', async () => {
    as(OWNER);
    const before = structuredClone(seat('u_anjali'));
    await refused(A.setPersonAccess('u_anjali', { roleId: 'role_team_lead', custom: { 'invoices.view': 'all' }, boardIds: ['b_nowhere'] }), 'not_found');
    expect(seat('u_anjali')).toEqual(before);
  });

  it('an owner holds everything, and nobody sets their own', async () => {
    as(OWNER);
    await refused(A.setPersonAccess(OWNER, { custom: { 'leads.view': 'none' } }), 'validation', /An owner holds everything/);
    await grant('role_hr', { 'settings.roles': true });
    as('u_divya');
    await refused(A.setPersonAccess('u_divya', { custom: { 'data.export': false } }), 'forbidden', /cannot change your own permissions/);
    expect('custom' in seat('u_divya')).toBe(false);
  });

  it('nobody raises or lowers a permission beyond their own reach', async () => {
    await grant('role_hr', { 'settings.roles': true });
    as('u_divya');
    // HR cannot see leads at all: it can neither give Minha more of them nor take away the ones she has.
    await refused(A.setPersonAccess('u_minha', { custom: { 'leads.view': 'all' } }), 'forbidden', /“See leads” is beyond what you hold yourself/);
    await refused(A.setPersonAccess('u_minha', { custom: { 'leads.view': 'none' } }), 'forbidden', /“See leads” is beyond what you hold yourself/);
    expect('custom' in seat('u_minha')).toBe(false);
    // What HR does hold, it can take away from someone or hand to them.
    await A.setPersonAccess('u_minha', { custom: { 'data.export': false, 'hiring.view': true } });
    expect(seat('u_minha').custom).toEqual({ 'hiring.view': true, 'data.export': false });
  });

  it('takes the roles permission, and is not done to someone who has left', async () => {
    as('u_anjali');
    await refused(A.setPersonAccess('u_liya', { custom: { 'tasks.cancel': true } }), 'forbidden');
    await refused(A.setPersonAccess('u_liya', {}), 'forbidden');
    as(OWNER);
    await refused(A.setPersonAccess('u_sharon', { custom: { 'tasks.cancel': true } }), 'validation', /has left/);
  });

  it('whoever holds a permission of their own is told what its holders are told', async () => {
    as(OWNER);
    await A.setPersonAccess('u_anjali', { custom: { 'expenses.approve': true } });
    as('u_liya');
    await A.submitExpense({ spentOn: TODAY, amount: 240, categoryId: null, payee: 'Print shop' });
    expect(t().notifications.some((n) => n.userId === 'u_anjali' && n.type === 'expense')).toBe(true);
    // Liya is in the same role and holds nothing of her own: she is not asked to approve.
    expect(t().notifications.some((n) => n.userId === 'u_liya' && n.type === 'expense')).toBe(false);
  });

  it('customOver and withCustom agree with what is stored', () => {
    const creative = role('role_creative');
    expect(customOver(creative, { 'tasks.view': 'team' })).toEqual({});
    expect(customOver(role('role_founder'), { 'tasks.view': 'none' })).toEqual({});
    expect(withCustom(creative, undefined)).toBe(creative);
    const held = withCustom(creative, { 'tasks.view': 'all' });
    expect(scopeOf(held, 'tasks.view')).toBe('all');
    expect(scopeOf(creative, 'tasks.view')).toBe('team');
    expect(held.id).toBe(creative.id);
  });
});

describe('boards and the people on them', () => {
  const onVideo = () =>
    t()
      .members.filter((m) => m.tenantId === REFORM && m.status !== 'deactivated' && m.boardIds.includes('b_video'))
      .map((m) => m.userId);
  const videoTasks = () => t().tasks.filter((x) => x.tenantId === REFORM && x.boardId === 'b_video').length;

  it('being put on a board shows a team-level person its work, and coming off hides it again', async () => {
    as('u_gokul');
    const before = view().tasks.filter((x) => x.boardId === 'b_video').length;
    expect(before).toBeLessThan(videoTasks());

    as(OWNER);
    const people = onVideo();
    expect(await A.setBoardPeople('b_video', [...people, 'u_gokul'])).toEqual({ added: ['u_gokul'], removed: [] });
    as('u_gokul');
    expect(view().tasks.filter((x) => x.boardId === 'b_video')).toHaveLength(videoTasks());
    expect(canSeeBoard(view(), { id: 'b_video' })).toBe(true);

    as(OWNER);
    expect(await A.setBoardPeople('b_video', people)).toEqual({ added: [], removed: ['u_gokul'] });
    as('u_gokul');
    expect(view().tasks.filter((x) => x.boardId === 'b_video')).toHaveLength(before);
    expect(audit('board_people').map((a) => a.summary)).toEqual(expect.arrayContaining([expect.stringContaining('added Gokul Raj'), expect.stringContaining('took off Gokul Raj')]));
  });

  it('the list is the whole list, and someone who has left is not touched', async () => {
    as(OWNER);
    expect(seat('u_sharon').boardIds).toContain('b_posters');
    const res = await A.setBoardPeople('b_posters', ['u_anjali']);
    expect(res.added).toEqual([]);
    expect(res.removed).not.toContain('u_anjali');
    expect(res.removed.length).toBeGreaterThan(0);
    expect(t().members.filter((m) => m.tenantId === REFORM && m.status !== 'deactivated' && m.boardIds.includes('b_posters')).map((m) => m.userId)).toEqual(['u_anjali']);
    expect(seat('u_sharon').boardIds).toContain('b_posters');
    await refused(A.setBoardPeople('b_posters', ['u_sharon']), 'validation', /not an active member/);
  });

  it('someone who runs boards changes the people only on boards whose work they can see', async () => {
    await grant('role_sales', { 'settings.boards': true });
    as('u_rahul');
    await refused(A.setBoardPeople('b_video', [...onVideo(), 'u_rahul']), 'forbidden', /only if you can see its work yourself/);
    await refused(A.setPersonAccess('u_rahul', { boardIds: ['b_video'] }), 'forbidden', /only if you can see its work yourself/);
    expect(seat('u_rahul').boardIds).toEqual([]);

    // Once the founder has put him on the board, it is his to staff.
    as(OWNER);
    await A.setPersonAccess('u_rahul', { boardIds: ['b_video'] });
    as('u_rahul');
    await A.setBoardPeople('b_video', [...onVideo(), 'u_minha']);
    expect(seat('u_minha').boardIds).toEqual(['b_video']);
    // And only that one.
    await refused(A.setPersonAccess('u_minha', { boardIds: ['b_video', 'b_design'] }), 'forbidden', /Design/);
  });

  it('without either permission nobody is moved, and an archived board takes nobody', async () => {
    as('u_anjali');
    await refused(A.setBoardPeople('b_video', []), 'forbidden');
    await refused(A.setPersonAccess('u_liya', { boardIds: [] }), 'forbidden');
    as(OWNER);
    const made = await A.saveBoard({ name: 'Motion', color: '#2F6FED', tint: '#E0EAFD' });
    await A.archiveBoard(made.id, true);
    await refused(A.setBoardPeople(made.id, ['u_amal']), 'validation', /archived/);
    await refused(A.setPersonAccess('u_amal', { boardIds: [...seat('u_amal').boardIds, made.id] }), 'validation', /archived/);
  });

  it('a new board can start with people on it', async () => {
    as(OWNER);
    const made = await A.saveBoard({ name: 'Motion', color: '#2F6FED', tint: '#E0EAFD', peopleIds: ['u_amal', 'u_basil'] });
    expect(seat('u_amal').boardIds).toContain(made.id);
    expect(seat('u_basil').boardIds).toContain(made.id);
    expect(audit('board_created').some((a) => a.entityId === made.id && a.summary.includes('2 people'))).toBe(true);
    await refused(A.saveBoard({ name: 'Another', color: '#2F6FED', tint: '#E0EAFD', peopleIds: ['u_sharon'] }), 'validation', /not an active member/);
    expect(t().boards.some((b) => b.name === 'Another')).toBe(false);
    await refused(A.saveBoard({ name: 'A name that runs on well past what a sidebar can hold', color: '#2F6FED', tint: '#E0EAFD' }), 'validation', /40 characters/);
  });
});

describe('deleting a board', () => {
  it('a board that has held work is refused, with the count, and its usage is counted across the workspace', async () => {
    as(OWNER);
    const tasks = t().tasks.filter((x) => x.tenantId === REFORM && x.boardId === 'b_design');
    const usage = A.boardUsageFor('b_design')!;
    expect(usage.tasks).toBe(tasks.length);
    expect(usage.openTasks).toBe(tasks.filter((x) => !x.completedAt && !x.cancelledAt).length);
    expect(usage.people).toBe(t().members.filter((m) => m.tenantId === REFORM && m.status !== 'deactivated' && m.boardIds.includes('b_design')).length);
    await refused(A.deleteBoard('b_design'), 'validation', new RegExp(`Design has held ${tasks.length} tasks, so it cannot be deleted\\. Archive it instead`));
    expect(t().boards.some((b) => b.id === 'b_design')).toBe(true);

    // The figures are for whoever runs boards, and nobody else.
    as('u_anjali');
    expect(A.boardUsageFor('b_design')).toBeNull();
    await refused(A.deleteBoard('b_design'), 'forbidden');
  });

  it('an empty board goes with its stages, and what only pointed at it is let go', async () => {
    as(OWNER);
    const made = await A.saveBoard({ name: 'Motion', color: '#2F6FED', tint: '#E0EAFD', leadId: 'u_amal', peopleIds: ['u_amal', 'u_basil'] });
    const service = t().services.find((s) => s.tenantId === REFORM && !s.archivedAt)!;
    await A.saveService({ ...service, boardId: made.id });
    expect(t().stages.filter((s) => s.boardId === made.id).length).toBeGreaterThan(0);
    expect(A.boardUsageFor(made.id)).toMatchObject({ tasks: 0, planClients: 0, packages: [], services: [service.name], people: 2 });

    const res = await A.deleteBoard(made.id);
    expect(res.name).toBe('Motion');
    expect(t().boards.some((b) => b.id === made.id)).toBe(false);
    expect(t().stages.some((s) => s.boardId === made.id)).toBe(false);
    expect(t().members.some((m) => m.boardIds.includes(made.id))).toBe(false);
    expect(t().services.find((s) => s.id === service.id)!.boardId).toBeNull();
    expect(audit('board_deleted').some((a) => a.entityId === made.id && a.summary === 'Deleted the board Motion')).toBe(true);
    expect(A.boardUsageFor(made.id)).toBeNull();
  });

  it('a board a package creates work on is refused until the lines are moved', async () => {
    as(OWNER);
    const made = await A.saveBoard({ name: 'Motion', color: '#2F6FED', tint: '#E0EAFD' });
    await A.savePackage({ name: 'Motion pack', lines: [{ name: 'Animated logo', description: '', boardId: made.id, type: 'Animation', count: 1, rhythm: { kind: 'anytime' }, estimateMin: 120, platforms: [], icon: 'film' }] });
    await refused(A.deleteBoard(made.id), 'validation', /The package Motion pack has lines on Motion/);
    expect(t().boards.some((b) => b.id === made.id)).toBe(true);
  });

  it('an archived board whose name was taken again is not restored over it', async () => {
    as(OWNER);
    const first = await A.saveBoard({ name: 'Motion', color: '#2F6FED', tint: '#E0EAFD' });
    await A.archiveBoard(first.id, true);
    await A.saveBoard({ name: 'motion', color: '#0E9F6E', tint: '#DDF3EB' });
    await refused(A.archiveBoard(first.id, false), 'conflict', /Another board is called Motion now/);
    expect(t().boards.find((b) => b.id === first.id)!.archivedAt).not.toBeNull();
  });
});

describe('withdrawing an invitation', () => {
  const invite = (email = 'sana@reform.example', name = 'Sana K') => A.invitePerson({ name, email, roleId: 'role_creative', title: 'Designer', joinedOn: TODAY });

  it('removes the seat and the account, so the person can be invited again properly', async () => {
    as(OWNER);
    const { user } = await invite();
    expect(A.invitationHolds(user.id)).toEqual([]);
    await A.withdrawInvite(user.id);
    expect(t().members.some((m) => m.userId === user.id)).toBe(false);
    expect(t().users.some((u) => u.id === user.id)).toBe(false);
    expect(audit('invite_withdrawn').some((a) => a.summary === 'Withdrew the invitation of Sana K')).toBe(true);

    // The name typed the second time is the one that is kept.
    const again = await invite('sana@reform.example', 'Sana Kareem');
    expect(again.user.name).toBe('Sana Kareem');
    expect(seat(again.user.id).status).toBe('invited');
  });

  it('is refused once something names them, and for anyone who has signed in', async () => {
    as(OWNER);
    const { user } = await invite();
    const board = t().boards.find((b) => b.id === 'b_design')!;
    await A.saveBoard({ id: board.id, name: board.name, color: board.color, tint: board.tint, leadId: user.id });
    expect(A.invitationHolds(user.id)).toEqual(['1 board they lead']);
    await refused(A.withdrawInvite(user.id), 'validation', /already named on 1 board they lead\. Deactivate them instead/);
    expect(t().members.some((m) => m.userId === user.id)).toBe(true);

    await refused(A.withdrawInvite('u_anjali'), 'validation', /has already signed in/);
    expect(seat('u_anjali').status).toBe('active');
  });

  it('takes the people permission', async () => {
    as(OWNER);
    const { user } = await invite();
    as('u_anjali');
    expect(A.invitationHolds(user.id)).toBeNull();
    await refused(A.withdrawInvite(user.id), 'forbidden');
    expect(t().members.some((m) => m.userId === user.id)).toBe(true);
  });

  it('an account another workspace also uses is left alone', async () => {
    as(OWNER);
    // Someone with a seat in the second workspace is invited here, then un-invited.
    const other = t().members.find((m) => m.tenantId === SEED.secondTenantId && !t().members.some((x) => x.tenantId === REFORM && x.userId === m.userId))!;
    const email = t().users.find((u) => u.id === other.userId)!.email;
    const { user } = await invite(email, 'Whoever');
    expect(user.id).toBe(other.userId);
    await A.withdrawInvite(user.id);
    expect(t().members.some((m) => m.tenantId === REFORM && m.userId === user.id)).toBe(false);
    expect(t().users.some((u) => u.id === user.id)).toBe(true);
    expect(t().members.some((m) => m.tenantId === SEED.secondTenantId && m.userId === user.id)).toBe(true);
  });
});
