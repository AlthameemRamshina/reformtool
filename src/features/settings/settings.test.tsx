// @vitest-environment jsdom
/**
 * Settings in the real app: who can open which page, and that each page's changes land in
 * the data, in the audit log, and nowhere they should not.
 */
import { configure, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { signIn } from '@/data';
import { createTenant, saveBoard, saveRole, setPersonRole, updateHrRules, updateWorkspace } from '@/data/actions';
import { attendanceDays } from '@/data/select';
import type { ISODate } from '@/domain/types';
import { visibleNav } from '@/shell/nav';
import { closeApp, currentView, freshData, installDom, NOW, openApp, SEED, signInAs, tables, TODAY } from '@/test/app';

// Each page is fetched the first time it is opened; on a busy machine that can take longer than the default second.
configure({ asyncUtilTimeout: 6000 });
vi.setConfig({ testTimeout: 40_000 });

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const REFORM = SEED.reformTenantId;
const pages = () => screen.getByRole('navigation', { name: 'Settings pages' });
const audit = (area: string, action: string, tenantId: string = REFORM) => tables().audit.filter((a) => a.tenantId === tenantId && a.area === area && a.action === action);
const dialog = () => screen.getByRole('dialog');
const settingsNav = (userId: string) => {
  signInAs(userId);
  return visibleNav(currentView()).find((s) => s.key === 'settings')?.items.map((i) => i.label) ?? [];
};

describe('who can open which settings page', () => {
  it('the founder is shown every page, and /settings opens the first', async () => {
    const { url } = await openApp('/settings', SEED.ownerUserId);
    const nav = await screen.findByRole('navigation', { name: 'Settings pages' });
    await waitFor(() => expect(url()).toBe('/settings/workspace'));
    expect(within(nav).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(['/settings/workspace', '/settings/people', '/settings/roles', '/settings/boards', '/settings/catalogue', '/settings/leads', '/settings/hr', '/settings/audit']);
    expect(await screen.findByLabelText(/^Workspace name/)).toHaveValue('Reform Media');
  });

  it('HR is shown the attendance and leave rules and nothing else', async () => {
    const { url } = await openApp('/settings', 'u_divya');
    await waitFor(() => expect(url()).toBe('/settings/hr'));
    expect(within(pages()).getAllByRole('link').map((l) => l.textContent)).toEqual([expect.stringContaining('Attendance and leave rules')]);
    expect(await screen.findByRole('button', { name: 'Add shift' })).toBeInTheDocument();
    expect(settingsNav('u_divya')).toEqual(['Attendance and leave rules']);
  });

  it('HR typing the address of roles is refused', async () => {
    await openApp('/settings/roles', 'u_divya');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New role/ })).not.toBeInTheDocument();
  });

  it.each([
    ['accounts', 'u_ramesh'],
    ['sales', 'u_rahul'],
    ['a designer', 'u_anjali'],
  ])('%s has no settings page at all', async (_who, userId) => {
    expect(settingsNav(userId)).toEqual([]);
    await openApp('/settings', userId);
    expect(await screen.findByText('You do not have access to settings')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Settings pages' })).not.toBeInTheDocument();
    closeApp();
    await openApp('/settings/workspace', userId);
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
  });
});

describe('roles', () => {
  it('a role made from a template, with one permission lowered, changes what its holder is shown', async () => {
    signInAs('u_minha');
    expect(visibleNav(currentView()).map((s) => s.key)).toContain('dashboard');

    const { user, url } = await openApp('/settings/roles', SEED.ownerUserId);
    await user.click(await screen.findByRole('button', { name: /New role/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sales' }));
    await waitFor(() => expect(url()).toContain('role=new'));

    // The template arrives switched on; lower one permission before creating it.
    const dash = await screen.findByRole('switch', { name: 'Sales' });
    expect(dash).toBeChecked();
    await user.click(dash);
    expect(dash).not.toBeChecked();
    // The preview follows the unsaved change: no dashboard for this role any more.
    expect(within(screen.getByLabelText('Pages this role opens')).queryByText('Dashboard')).not.toBeInTheDocument();
    expect(within(screen.getByLabelText('Pages this role opens')).getByText('All leads')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/^Role name/), 'Junior sales');
    await user.click(screen.getByRole('button', { name: 'Create role' }));
    await waitFor(() => expect(tables().roles.some((r) => r.name === 'Junior sales')).toBe(true));
    const role = tables().roles.find((r) => r.name === 'Junior sales')!;
    expect(role.tenantId).toBe(REFORM);
    expect(role.permissions['dash.sales']).toBe(false);
    expect(role.permissions['leads.view']).toBe('own');
    expect(audit('role', 'created').some((a) => a.entityId === role.id)).toBe(true);
    await waitFor(() => expect(url()).toContain(`role=${role.id}`));

    // Give it to a person, from the people list.
    await user.click(within(pages()).getByRole('link', { name: /People and access/ }));
    await waitFor(() => expect(url()).toBe('/settings/people'));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Role of Minha Ashraf' }), 'Junior sales');
    expect(await screen.findByText('Make Minha Ashraf a Junior sales?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change role' }));
    await waitFor(() => expect(tables().members.find((m) => m.userId === 'u_minha' && m.tenantId === REFORM)!.roleId).toBe(role.id));
    expect(audit('role', 'role_changed').some((a) => a.summary.includes('Minha Ashraf') && a.summary.includes('Junior sales'))).toBe(true);

    // Her navigation is now what the role says.
    signInAs('u_minha');
    const nav = visibleNav(currentView());
    expect(nav.map((s) => s.key)).not.toContain('dashboard');
    expect(nav.find((s) => s.key === 'leads')?.items.map((i) => i.label)).toContain('All leads');
  });

  it('someone who holds roles but is not an owner cannot hand out more than they have', async () => {
    // The founder lets HR manage roles.
    signInAs(SEED.ownerUserId);
    const hr = tables().roles.find((r) => r.id === 'role_hr')!;
    await saveRole({ id: hr.id, name: hr.name, permissions: { ...hr.permissions, 'settings.roles': true } });
    const before = structuredClone(tables().roles.find((r) => r.id === 'role_sales')!);

    const { user } = await openApp('/settings/roles?role=role_sales', 'u_divya');
    expect(await screen.findByText(/This role holds \d+ permissions beyond your own/)).toBeInTheDocument();
    // Shown before the click: the level above her own is not offered, with the reason beside it.
    const leads = screen.getByRole('radiogroup', { name: 'See leads' });
    expect(within(leads).getByRole('radio', { name: 'All' })).toBeDisabled();
    expect(within(leads).getByRole('radio', { name: 'Own' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getAllByText('Your own role does not have this, so you cannot give it.').length).toBeGreaterThan(0);
    expect(screen.getByRole('switch', { name: 'Assign leads' })).toBeDisabled();

    // And enforced: saving the role as it stands is refused, and the refusal is shown.
    await user.type(screen.getByLabelText('What this role is for'), ' Edited.');
    await user.click(screen.getByRole('button', { name: 'Save role' }));
    expect(await screen.findByText('You cannot grant “See leads” beyond what your own role has.')).toBeInTheDocument();
    expect(tables().roles.find((r) => r.id === 'role_sales')).toEqual(before);
  });

  it('a non-owner sees why the owner role and bigger roles cannot be given', async () => {
    signInAs(SEED.ownerUserId);
    const hr = tables().roles.find((r) => r.id === 'role_hr')!;
    await saveRole({ id: hr.id, name: hr.name, permissions: { ...hr.permissions, 'settings.roles': true } });

    await openApp('/settings/people', 'u_divya');
    const founder = await screen.findByRole('combobox', { name: 'Role of Aisha Rahman' });
    expect(founder).toBeDisabled();
    expect(screen.getByText('Only an owner can give or take away the owner role.')).toBeInTheDocument();
    const minha = screen.getByRole('combobox', { name: 'Role of Minha Ashraf' });
    expect(minha).toBeEnabled();
    expect(within(minha).getByRole('option', { name: 'Founder' })).toBeDisabled();
    expect(within(minha).getByRole('option', { name: 'Accounts' })).toBeDisabled();
    expect(within(minha).getByRole('option', { name: 'HR and admin' })).toBeEnabled();
    await expect(setPersonRole('u_minha', 'role_founder')).rejects.toThrow('Only an owner can give or take away the owner role.');
  });

  it('a template starts lowered to what its maker holds', async () => {
    signInAs(SEED.ownerUserId);
    const hr = tables().roles.find((r) => r.id === 'role_hr')!;
    await saveRole({ id: hr.id, name: hr.name, permissions: { ...hr.permissions, 'settings.roles': true } });

    const { user } = await openApp('/settings/roles?role=new&from=sales', 'u_divya');
    expect(await screen.findByText(/permissions from this template start lower/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'See lead values' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'See lead values' })).toBeDisabled();
    await user.type(screen.getByLabelText(/^Role name/), 'Front desk');
    await user.click(screen.getByRole('button', { name: 'Create role' }));
    await waitFor(() => expect(tables().roles.some((r) => r.name === 'Front desk')).toBe(true));
    const made = tables().roles.find((r) => r.name === 'Front desk')!;
    expect(made.permissions['leads.value']).toBe(false);
    expect(made.permissions['leads.view']).toBe('none');
    expect(made.permissions['data.export']).toBe(true);
  });

  it('the owner role is locked, on screen and in the action', async () => {
    await openApp('/settings/roles?role=role_founder', SEED.ownerUserId);
    expect(await screen.findByText('The owner role holds everything and cannot be changed.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Role name/)).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Assign leads' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Assign leads' })).toBeDisabled();
    expect(within(screen.getByRole('radiogroup', { name: 'See leads' })).getByRole('radio', { name: 'None' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete role' })).toBeDisabled();
    expect(screen.getByText('The owner role cannot be removed.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save role' })).not.toBeInTheDocument();
    const founder = tables().roles.find((r) => r.id === 'role_founder')!;
    await expect(saveRole({ id: founder.id, name: 'Boss', permissions: {} })).rejects.toThrow('The owner role holds everything and cannot be changed.');
    expect(tables().roles.find((r) => r.id === 'role_founder')!.name).toBe(founder.name);
  });

  it('the last owner cannot be demoted, and a role people hold cannot be deleted', async () => {
    // The people list used to be a tab of the roles page: the old address still lands on it.
    const { user, url } = await openApp('/settings/roles?tab=people', SEED.ownerUserId);
    await waitFor(() => expect(url()).toBe('/settings/people'));
    const own = await screen.findByRole('combobox', { name: 'Role of Aisha Rahman' });
    expect(own).toBeDisabled();
    expect(screen.getByText('The workspace needs at least one owner. Make someone else an owner first.')).toBeInTheDocument();
    await expect(setPersonRole('u_aisha', 'role_sales')).rejects.toThrow('The workspace needs at least one owner.');
    expect(tables().members.find((m) => m.userId === 'u_aisha' && m.tenantId === REFORM)!.roleId).toBe('role_founder');

    await user.click(within(pages()).getByRole('link', { name: /^Roles/ }));
    await user.click(await screen.findByRole('button', { name: /^Sales/ }));
    expect(await screen.findByText('3 people hold this role. Give them another role first.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete role' })).toBeDisabled();
    expect(tables().roles.some((r) => r.id === 'role_sales')).toBe(true);
  });
});

describe('boards and stages', () => {
  it('a new board starts from its template and joins the sidebar', async () => {
    const { user, url } = await openApp('/settings/boards', SEED.ownerUserId);
    await user.click(await screen.findByRole('button', { name: 'New board' }));
    await user.type(within(dialog()).getByLabelText(/^Board name/), 'Motion');
    await user.selectOptions(within(dialog()).getByLabelText('Stages to start with'), 'publishing');
    expect(within(within(dialog()).getByRole('list', { name: 'Stages this board starts with' })).getAllByRole('listitem')).toHaveLength(7);
    await user.click(within(dialog()).getByRole('button', { name: 'Add board' }));

    await waitFor(() => expect(tables().boards.some((b) => b.name === 'Motion')).toBe(true));
    const board = tables().boards.find((b) => b.name === 'Motion')!;
    expect(board.tenantId).toBe(REFORM);
    const stages = tables().stages.filter((s) => s.boardId === board.id).sort((a, b) => a.position - b.position);
    expect(stages.map((s) => s.name)).toEqual(['Planned', 'Copy', 'Design', 'Internal review', 'Client approval', 'Scheduled', 'Published']);
    expect(audit('settings', 'board_created').some((a) => a.entityId === board.id)).toBe(true);
    await waitFor(() => expect(url()).toContain(`board=${board.id}`));
    expect(within(await screen.findByRole('list', { name: 'Stages of Motion' })).getAllByRole('listitem')).toHaveLength(7);

    // The sidebar is drawn from this list: the founder now has a link to the board.
    const projects = visibleNav(currentView()).find((s) => s.key === 'projects')!;
    expect(projects.items.map((i) => i.to)).toContain(`/projects/board/${board.slug}`);
    expect(within(screen.getByRole('list', { name: 'Boards' })).getByRole('button', { name: /^Motion/ })).toBeInTheDocument();
    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: /^Projects/ }));
    expect(await within(screen.getByRole('navigation', { name: 'Main' })).findByRole('link', { name: /Motion/ })).toHaveAttribute('href', `/projects/board/${board.slug}`);
  });

  it('stages are reordered with the arrows, and the done stage keeps its place', async () => {
    const { user } = await openApp('/settings/boards?board=b_design', SEED.ownerUserId);
    const list = await screen.findByRole('list', { name: 'Stages of Design' });
    expect(within(list).queryByRole('button', { name: 'Move Done up' })).not.toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Move Final files up' }));
    await waitFor(() => {
      const order = tables().stages.filter((s) => s.boardId === 'b_design' && !s.archivedAt).sort((a, b) => a.position - b.position).map((s) => s.name);
      expect(order).toEqual(['Brief', 'Designing', 'Internal review', 'Final files', 'Client approval', 'Done']);
    });
    expect(audit('settings', 'stages_reordered').some((a) => a.entityId === 'b_design')).toBe(true);
  });

  it('a stage with tasks in it is removed only once they are given another stage of the same kind', async () => {
    const t = tables();
    const live = t.stages.filter((s) => s.tenantId === REFORM && !s.archivedAt);
    const inStage = (id: string) => t.tasks.filter((x) => x.stageId === id && !x.cancelledAt);
    const stage = live.find((s) => s.kind === 'active' && inStage(s.id).length > 0 && live.some((o) => o.id !== s.id && o.boardId === s.boardId && o.kind === s.kind))!;
    expect(stage, 'the sample data has a working stage with tasks and a sibling of its kind').toBeTruthy();
    const target = live.find((o) => o.id !== stage.id && o.boardId === stage.boardId && o.kind === stage.kind)!;
    const moved = inStage(stage.id).map((x) => x.id);

    const { user } = await openApp(`/settings/boards?board=${stage.boardId}`, SEED.ownerUserId);
    await user.click(await screen.findByRole('button', { name: `Remove ${stage.name}` }));
    const choose = within(dialog()).getByLabelText(new RegExp(`^Move its ${moved.length} tasks? to`));
    // Only stages of the same kind are offered.
    const offered = within(choose).getAllByRole('option').map((o) => o.textContent);
    expect(offered).toContain(target.name);
    expect(offered).not.toContain('Done');

    // Without a choice nothing happens.
    await user.click(within(dialog()).getByRole('button', { name: 'Remove stage' }));
    expect(await within(dialog()).findByText('Choose where its tasks go.')).toBeInTheDocument();
    expect(tables().stages.find((s) => s.id === stage.id)!.archivedAt).toBeNull();

    await user.selectOptions(choose, target.id);
    await user.click(within(dialog()).getByRole('button', { name: 'Remove stage' }));
    await waitFor(() => expect(tables().stages.find((s) => s.id === stage.id)!.archivedAt).not.toBeNull());
    for (const id of moved) expect(tables().tasks.find((x) => x.id === id)!.stageId).toBe(target.id);
    expect(tables().tasks.some((x) => x.steps.some((s) => s.stageId === stage.id) && moved.includes(x.id))).toBe(false);
    expect(audit('settings', 'stage_archived').some((a) => a.entityId === stage.id)).toBe(true);
    expect(screen.queryByRole('button', { name: `Remove ${stage.name}` })).not.toBeInTheDocument();
  });

  it('says before the click what cannot be done to a board', async () => {
    await openApp('/settings/boards?board=b_design', SEED.ownerUserId);
    expect(await screen.findByRole('button', { name: 'Done cannot be removed: A board needs a stage where work is done.' })).toBeDisabled();
    const open = tables().tasks.filter((x) => x.boardId === 'b_design' && !x.completedAt && !x.cancelledAt).length;
    expect(open).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Archive board' })).toBeDisabled();
    expect(screen.getByText(new RegExp(`Design still has ${open} open tasks?\\. Finish or drop them first\\.`))).toBeInTheDocument();
  });
});

describe('the lead pipeline and lists', () => {
  it('adds an open stage before Won and Lost, and a lost reason', async () => {
    const { user } = await openApp('/settings/leads', SEED.ownerUserId);
    await user.click(await screen.findByRole('button', { name: 'New lead stage' }));
    expect(within(dialog()).getByText(/a new stage is always an open one/)).toBeInTheDocument();
    await user.type(within(dialog()).getByLabelText(/^Stage name/), 'Site visit');
    await user.click(within(dialog()).getByRole('button', { name: 'Add stage' }));
    await waitFor(() => expect(tables().leadStages.some((s) => s.name === 'Site visit')).toBe(true));
    const order = tables().leadStages.filter((s) => s.tenantId === REFORM && !s.archivedAt).sort((a, b) => a.position - b.position);
    expect(order.map((s) => s.name)).toEqual(['New', 'Discovery call', 'Proposal sent', 'Negotiation', 'Site visit', 'Won', 'Lost']);
    expect(order.find((s) => s.name === 'Site visit')!.type).toBe('open');
    expect(audit('settings', 'lead_stage').some((a) => a.summary.includes('Site visit'))).toBe(true);

    // Won and Lost stay: there is exactly one of each.
    expect(screen.getByRole('button', { name: 'Won cannot be removed: The pipeline has exactly one Won stage.' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Lost cannot be removed: The pipeline has exactly one Lost stage.' })).toBeDisabled();

    await user.type(screen.getByRole('textbox', { name: 'New lost reason' }), 'Went quiet after the quote');
    await user.click(screen.getByRole('button', { name: 'Add lost reason' }));
    await waitFor(() => expect(tables().lostReasons.some((r) => r.name === 'Went quiet after the quote' && r.tenantId === REFORM)).toBe(true));
    expect(within(screen.getByRole('list', { name: 'Lost reasons' })).getByText('Went quiet after the quote')).toBeInTheDocument();
    expect(audit('settings', 'list').some((a) => a.summary.includes('Went quiet after the quote'))).toBe(true);

    // A name already on the list is caught before it is sent.
    await user.type(screen.getByRole('textbox', { name: 'New lost reason' }), 'budget');
    await user.click(screen.getByRole('button', { name: 'Add lost reason' }));
    expect(await screen.findByText('budget is already on the list.')).toBeInTheDocument();
    expect(tables().lostReasons.filter((r) => r.tenantId === REFORM && r.name.toLowerCase() === 'budget')).toHaveLength(1);
  });

  it('a stage with leads in it asks which open stage takes them', async () => {
    const leads = tables().leads.filter((l) => l.stageId === 'ls_negotiation').map((l) => l.id);
    expect(leads.length).toBeGreaterThan(0);
    const { user } = await openApp('/settings/leads', SEED.ownerUserId);
    await user.click(await screen.findByRole('button', { name: 'Remove Negotiation' }));
    const choose = within(dialog()).getByLabelText(/^Move its \d+ leads? to/);
    expect(within(choose).getAllByRole('option').map((o) => o.textContent)).not.toContain('Won');
    await user.selectOptions(choose, 'ls_proposal');
    await user.click(within(dialog()).getByRole('button', { name: 'Remove stage' }));
    await waitFor(() => expect(tables().leadStages.find((s) => s.id === 'ls_negotiation')!.archivedAt).not.toBeNull());
    for (const id of leads) expect(tables().leads.find((l) => l.id === id)!.stageId).toBe('ls_proposal');
    expect(audit('settings', 'lead_stage_archived')).toHaveLength(1);
  });
});

describe('attendance and leave rules', () => {
  it('HR adds a shift and a leave type, and changes the late rule', async () => {
    const { user } = await openApp('/settings/hr', 'u_divya');
    await user.click(await screen.findByRole('button', { name: 'Add shift' }));
    await user.type(within(dialog()).getByLabelText(/^Shift name/), 'Evening');
    await user.click(within(dialog()).getByRole('switch', { name: 'Saturday' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Add shift' }));
    await waitFor(() => expect(tables().shifts.some((s) => s.name === 'Evening')).toBe(true));
    const shift = tables().shifts.find((s) => s.name === 'Evening')!;
    expect(shift.tenantId).toBe(REFORM);
    expect(shift.days[0]).toBeNull();
    expect(shift.days[6]).toBeNull();
    expect(shift.days[1]).toEqual({ start: '09:30', end: '18:00' });
    expect(shift.isDefault).toBe(false);
    expect(audit('settings', 'shift').some((a) => a.entityId === shift.id)).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Add leave type' }));
    await user.type(within(dialog()).getByLabelText(/^Leave type/), 'Study leave');
    await user.click(within(dialog()).getByRole('switch', { name: 'Paid leave' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Add leave type' }));
    await waitFor(() => expect(tables().leaveTypes.some((t) => t.name === 'Study leave')).toBe(true));
    const type = tables().leaveTypes.find((t) => t.name === 'Study leave')!;
    expect(type).toMatchObject({ tenantId: REFORM, paid: false, allowance: 12, code: 'ST' });
    expect(audit('settings', 'leave_type').some((a) => a.entityId === type.id)).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // The rules form saves only when something changed.
    const save = screen.getByRole('button', { name: 'Save rules' });
    expect(save).toBeDisabled();
    const every = screen.getByRole('textbox', { name: 'Late marks in a set' });
    await user.clear(every);
    await user.type(every, '4');
    await user.tab();
    expect(await screen.findByText(/Someone with 9 late marks in a month has 2 full sets of 4/)).toBeInTheDocument();
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => expect(tables().tenants.find((x) => x.id === REFORM)!.settings.latePenalty).toEqual({ every: 4, lopDays: 0.5 }));
    expect(audit('settings', 'hr_rules')).toHaveLength(1);
    expect(tables().tenants.find((x) => x.id === SEED.secondTenantId)!.settings.latePenalty).not.toEqual({ every: 4, lopDays: 0.5 });
  });

  it('counts attendance from the day HR sets, and from each joining date again when it is cleared', async () => {
    signInAs('u_divya');
    const someone = 'u_anjali';
    const lastMonth = () => attendanceDays(currentView(), someone, '2026-11-01', '2026-11-30', NOW).map((d) => d.status);
    const before = lastMonth();
    expect(before.filter((s) => s !== 'na').length, 'she was at work last month').toBeGreaterThan(15);
    // People were at work before the workspace existed: none of those days is an absence.
    await updateHrRules({ attendanceFrom: TODAY });
    expect(new Set(lastMonth())).toEqual(new Set(['na']));
    expect(audit('settings', 'hr_rules')).toHaveLength(1);
    await updateHrRules({ attendanceFrom: null });
    expect(lastMonth()).toEqual(before);
    await expect(updateHrRules({ attendanceFrom: 'soon' as ISODate })).rejects.toThrow(/Attendance is counted from a date/);
    // A date before someone joined changes nothing for them: nobody is counted before they joined.
    await updateHrRules({ attendanceFrom: '2020-01-01' });
    expect(lastMonth()).toEqual(before);
    signInAs('u_anjali');
    await expect(updateHrRules({ attendanceFrom: TODAY })).rejects.toThrow();
  });

  it('HR picks that day on the rules form', async () => {
    const { user } = await openApp('/settings/hr', 'u_divya');
    const trigger = await screen.findByLabelText(/^Attendance is counted from/);
    expect(trigger.textContent).toContain('Each person’s joining date');
    expect(screen.getByText(/Nobody is marked absent for a day before this/)).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save rules' });
    expect(save).toBeDisabled();
    await user.click(trigger);
    await user.click(await screen.findByRole('button', { name: 'Tuesday 1 December 2026' }));
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => expect(tables().tenants.find((x) => x.id === REFORM)!.settings.attendanceFrom).toBe('2026-12-01'));
    expect(tables().tenants.find((x) => x.id === SEED.secondTenantId)!.settings.attendanceFrom ?? null).toBeNull();
  });

  it('shows why the default shift cannot be archived', async () => {
    await openApp('/settings/hr', 'u_divya');
    const def = tables().shifts.find((s) => s.tenantId === REFORM && s.isDefault)!;
    expect(await screen.findByRole('button', { name: `Archive ${def.name}` })).toBeDisabled();
    expect(screen.getByText(/Cannot be archived: Make another shift the default first\./)).toBeInTheDocument();
  });
});

describe('workspace', () => {
  it('brand colours are tried in the preview, then change this workspace and no other', async () => {
    const root = document.documentElement;
    const old = tables().tenants.find((x) => x.id === REFORM)!.brand.action;
    const other = structuredClone(tables().tenants.find((x) => x.id === SEED.secondTenantId)!.brand);
    const { user } = await openApp('/settings/workspace', SEED.ownerUserId);
    const save = await screen.findByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();
    await waitFor(() => expect(root.style.getPropertyValue('--brand-action')).toBe(old));

    const action = screen.getByLabelText('Action');
    await user.clear(action);
    await user.type(action, '#0055AA');
    // Only the preview box takes the typed colour.
    const preview = screen.getByTestId('brand-preview');
    await waitFor(() => expect(preview.style.getPropertyValue('--brand-action')).toBe('#0055AA'));
    expect(root.style.getPropertyValue('--brand-action')).toBe(old);
    expect(tables().tenants.find((x) => x.id === REFORM)!.brand.action).toBe(old);

    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => expect(tables().tenants.find((x) => x.id === REFORM)!.brand.action).toBe('#0055AA'));
    await waitFor(() => expect(root.style.getPropertyValue('--brand-action')).toBe('#0055AA'));
    await waitFor(() => expect(save).toBeDisabled());
    expect(tables().tenants.find((x) => x.id === SEED.secondTenantId)!.brand).toEqual(other);
    const entry = audit('settings', 'workspace');
    expect(entry).toHaveLength(1);
    expect((entry[0]!.after as { brand: { action: string } }).brand.action).toBe('#0055AA');

    // The other workspace still wears its own colours.
    closeApp();
    await openApp('/settings/workspace', SEED.secondOwnerUserId, SEED.secondTenantId);
    await screen.findByRole('button', { name: 'Save changes' });
    await waitFor(() => expect(root.style.getPropertyValue('--brand-action')).toBe(other.action));
    expect(root.style.getPropertyValue('--brand-action')).not.toBe('#0055AA');
  });

  it('warns when a colour would be hard to read, and catches a bad value before sending it', async () => {
    const { user } = await openApp('/settings/workspace', SEED.ownerUserId);
    const here = await screen.findByLabelText('Here');
    await user.clear(here);
    await user.type(here, '#7B7B7B');
    expect(await screen.findByText(/The best text colour on here/)).toBeInTheDocument();
    await user.clear(here);
    await user.type(here, 'yellow');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect((await screen.findAllByText('Write the colour as #RRGGBB.')).length).toBeGreaterThan(0);
    expect(here).toHaveAttribute('aria-invalid', 'true');
    expect(audit('settings', 'workspace')).toHaveLength(0);
  });

  it('shows the next number of each series', async () => {
    await openApp('/settings/workspace', SEED.ownerUserId);
    const t = tables();
    const tenant = t.tenants.find((x) => x.id === REFORM)!;
    const seqs = t.invoices.filter((i) => i.tenantId === REFORM && i.series === 'gst' && i.seq != null);
    const fy = seqs.map((i) => i.fy).sort().at(-1)!;
    const next = Math.max(0, ...seqs.filter((i) => i.fy === fy).map((i) => i.seq!)) + 1;
    expect(await screen.findByText(`${tenant.settings.billing.gstInvoicePrefix}/${fy}/${String(next).padStart(3, '0')}`)).toBeInTheDocument();
    // Invoices have been numbered, so the financial year is locked, with the reason.
    expect(screen.getByLabelText('Financial year starts in')).toBeDisabled();
    expect(screen.getByText(/Locked: invoices have been numbered/)).toBeInTheDocument();
  });
});

describe('the audit log', () => {
  it('lists what was done, newest first, and shows before and after', async () => {
    signInAs(SEED.ownerUserId);
    await updateWorkspace({ phone: '0495 000 0000' });
    const { user, url } = await openApp('/settings/audit', SEED.ownerUserId);
    const table = await screen.findByRole('table', { name: 'Audit log' });
    const first = within(table).getAllByRole('row')[1]!;
    expect(within(first).getByText('Changed workspace settings')).toBeInTheDocument();
    expect(within(first).getByText('Aisha Rahman')).toBeInTheDocument();
    expect(within(first).getByText('Before and after')).toBeInTheDocument();

    await user.click(within(first).getByText('Changed workspace settings'));
    await waitFor(() => expect(url()).toContain('entry='));
    const changes = within(await screen.findByRole('table', { name: 'What changed' }));
    expect(changes.getByText('Phone')).toBeInTheDocument();
    expect(changes.getByText('0495 000 0000')).toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(url()).not.toContain('entry='));
  });

  it('keeps its filters in the address', async () => {
    const { user, url } = await openApp('/settings/audit?area=leave', SEED.ownerUserId);
    const all = tables().audit.filter((a) => a.tenantId === REFORM);
    const leave = all.filter((a) => a.area === 'leave');
    expect(leave.length).toBeGreaterThan(0);
    expect(leave.length).toBeLessThan(all.length);
    const table = await screen.findByRole('table', { name: 'Audit log' });
    expect(within(table).getAllByRole('row')).toHaveLength(Math.min(50, leave.length) + 1);
    expect(screen.getByText(`${leave.length} ${leave.length === 1 ? 'entry' : 'entries'} of ${all.length}`)).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'Search the audit log' }), 'zzzz-no-such-thing');
    await waitFor(() => expect(url()).toContain('q=zzzz-no-such-thing'));
    expect(url()).toContain('area=leave');
    expect(await screen.findByText('Nothing in the log matches these filters')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(url()).toBe('/settings/audit'));
    expect(await screen.findByRole('button', { name: 'Export CSV' })).toBeEnabled();
  });

  it('is closed to someone without the permission, even by address', async () => {
    await openApp('/settings/audit', 'u_divya');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    signInAs('u_divya');
    expect(currentView().audit).toEqual([]);
  });
});

describe('services and packages', () => {
  it('adds a service with a rate, and shows packages as plan templates', async () => {
    const { user, url } = await openApp('/settings/catalogue', SEED.ownerUserId);
    await user.click(await screen.findByRole('button', { name: 'New service' }));
    await user.type(within(dialog()).getByLabelText(/^Service name/), 'Podcast editing');
    await user.type(within(dialog()).getByLabelText('Rate in INR'), '12000');
    await user.click(within(dialog()).getByRole('button', { name: 'Add service' }));
    await waitFor(() => expect(tables().services.some((s) => s.name === 'Podcast editing')).toBe(true));
    const made = tables().services.find((s) => s.name === 'Podcast editing')!;
    expect(made).toMatchObject({ tenantId: REFORM, unit: 'month', rates: { INR: 12000 } });
    expect(audit('settings', 'service').some((a) => a.entityId === made.id)).toBe(true);

    await user.click(screen.getByRole('tab', { name: /Packages/ }));
    await waitFor(() => expect(url()).toContain('tab=packages'));
    const pack = tables().packages.find((p) => p.tenantId === REFORM && !p.archivedAt)!;
    const card = await screen.findByRole('group', { name: pack.name });
    expect(within(card).getAllByRole('listitem')).toHaveLength(Math.max(1, pack.lines.length));
    expect(screen.getByRole('button', { name: 'New package' })).toBeInTheDocument();
  });
});

describe('unsaved changes', () => {
  it('asks before a half-edited form is walked away from', async () => {
    const { user, url } = await openApp('/settings/workspace', SEED.ownerUserId);
    const name = await screen.findByLabelText(/^Workspace name/);
    await user.type(name, ' Group');
    expect(screen.getByText('You have unsaved changes')).toBeInTheDocument();

    await user.click(within(pages()).getByRole('link', { name: /^Roles/ }));
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stay' }));
    expect(url()).toBe('/settings/workspace');
    expect(name).toHaveValue('Reform Media Group');

    await user.click(within(pages()).getByRole('link', { name: /^Roles/ }));
    await user.click(await screen.findByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(url()).toBe('/settings/roles'));
    expect(tables().tenants.find((x) => x.id === REFORM)!.name).toBe('Reform Media');
    expect(audit('settings', 'workspace')).toHaveLength(0);
  });
});

describe('other workspaces', () => {
  it('the second workspace’s owner sees only its own roles and boards', async () => {
    await openApp('/settings/roles', SEED.secondOwnerUserId, SEED.secondTenantId);
    const mine = tables().roles.filter((r) => r.tenantId === SEED.secondTenantId);
    const list = await screen.findByRole('list', { name: 'Roles' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(mine.length);
    const shown = within(list).getAllByRole('listitem').map((li) => li.textContent ?? '');
    for (const r of mine) expect(shown.some((text) => text.startsWith(r.name))).toBe(true);
    expect(shown.some((text) => text.startsWith('HR and admin'))).toBe(mine.some((r) => r.name === 'HR and admin'));
    closeApp();
    await openApp('/settings/boards', SEED.secondOwnerUserId, SEED.secondTenantId);
    const boards = tables().boards.filter((b) => b.tenantId === SEED.secondTenantId && !b.archivedAt);
    expect(within(await screen.findByRole('list', { name: 'Boards' })).getAllByRole('listitem')).toHaveLength(boards.length);
    expect(screen.queryByRole('button', { name: /^Posters/ })).not.toBeInTheDocument();
  });

  it('every settings page renders in a workspace that has nothing in it yet', async () => {
    signInAs(SEED.platformAdminUserId);
    const tenant = await createTenant({ name: 'Harbour Lane Studio', ownerName: 'Sana Kareem', ownerEmail: 'sana@harbourlane.example', timezone: 'Asia/Kolkata', country: 'India', baseCurrency: 'INR' });
    const open = async (path: string) => {
      closeApp();
      signIn('sana@harbourlane.example');
      await openApp(path);
      expect(currentView().tenant.id).toBe(tenant.id);
    };

    await open('/settings/workspace');
    expect(await screen.findByLabelText(/^Workspace name/)).toHaveValue('Harbour Lane Studio');
    expect(screen.getByText(/Next GST invoice/)).toBeInTheDocument();

    await open('/settings/roles');
    expect(within(await screen.findByRole('list', { name: 'Roles' })).getAllByRole('listitem')).toHaveLength(tables().roles.filter((r) => r.tenantId === tenant.id).length);

    await open('/settings/people');
    expect(await screen.findByRole('combobox', { name: 'Role of Sana Kareem' })).toBeDisabled();

    await open('/settings/boards');
    expect(within(await screen.findByRole('list', { name: 'Boards' })).getAllByRole('listitem')).toHaveLength(tables().boards.filter((b) => b.tenantId === tenant.id).length);

    await open('/settings/catalogue');
    expect(await screen.findByText('No services yet')).toBeInTheDocument();
    await open('/settings/catalogue?tab=packages');
    expect(await screen.findByText('No packages yet')).toBeInTheDocument();

    await open('/settings/leads');
    expect(within(await screen.findByRole('list', { name: 'Lead stages' })).getAllByRole('listitem')).toHaveLength(tables().leadStages.filter((x) => x.tenantId === tenant.id).length);
    expect(screen.getAllByText('Not used yet').length).toBeGreaterThan(0);

    await open('/settings/hr');
    expect(await screen.findByRole('button', { name: 'Save rules' })).toBeDisabled();
    expect(within(screen.getByRole('list', { name: 'Shifts' })).getAllByRole('listitem')).toHaveLength(1);

    await open('/settings/audit');
    expect(within(await screen.findByRole('table', { name: 'Audit log' })).getByText('Workspace created for Sana Kareem')).toBeInTheDocument();
    expect(tables().audit.filter((a) => a.tenantId === REFORM).some((a) => a.summary.includes('Sana Kareem'))).toBe(false);
  });
});

describe('reordering, archiving and restoring', () => {
  it('boards are reordered, and a board with no open work is archived and restored', async () => {
    signInAs(SEED.ownerUserId);
    const made = await saveBoard({ name: 'Motion', color: '#2F6FED', tint: '#E2EBFD', template: 'basic' });
    const { user } = await openApp(`/settings/boards?board=${made.id}`, SEED.ownerUserId);
    const order = () => tables().boards.filter((b) => b.tenantId === REFORM && !b.archivedAt).sort((a, b) => a.position - b.position).map((b) => b.name);
    const before = order();
    expect(before.at(-1)).toBe('Motion');
    await user.click(within(await screen.findByRole('list', { name: 'Boards' })).getByRole('button', { name: 'Move Motion up' }));
    await waitFor(() => expect(order().at(-2)).toBe('Motion'));
    expect(order().at(-1)).toBe(before.at(-2));

    await user.click(screen.getByRole('button', { name: 'Archive board' }));
    expect(await screen.findByText('Archive Motion?')).toBeInTheDocument();
    expect(screen.getByText(/Nothing is deleted, and it can be restored from this page/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Archive board' }));
    await waitFor(() => expect(tables().boards.find((b) => b.id === made.id)!.archivedAt).not.toBeNull());
    expect(audit('settings', 'board_archived').some((a) => a.entityId === made.id)).toBe(true);
    signInAs(SEED.ownerUserId);
    expect(visibleNav(currentView()).find((s) => s.key === 'projects')!.items.map((i) => i.to)).not.toContain(`/projects/board/${made.slug}`);

    const archived = await screen.findByRole('list', { name: 'Archived boards' });
    await user.click(within(archived).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(tables().boards.find((b) => b.id === made.id)!.archivedAt).toBeNull());
    expect(audit('settings', 'board_restored').some((a) => a.entityId === made.id)).toBe(true);
  });

  it('a list entry is archived out of the pickers and restored', async () => {
    const { user } = await openApp('/settings/leads', SEED.ownerUserId);
    const source = () => tables().leadSources.find((r) => r.tenantId === REFORM && r.name === 'Event')!;
    await user.click(await screen.findByRole('button', { name: 'Archive Event' }));
    await waitFor(() => expect(source().archivedAt).not.toBeNull());
    expect(within(await screen.findByRole('list', { name: 'Archived lead sources' })).getByText('Event')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Lead sources' })).queryByText('Event')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restore Event' }));
    await waitFor(() => expect(source().archivedAt).toBeNull());

    // Moving an entry up changes the order everyone picks from.
    await user.click(within(screen.getByRole('list', { name: 'Lead sources' })).getByRole('button', { name: 'Move Website up' }));
    await waitFor(() => expect(tables().leadSources.filter((r) => r.tenantId === REFORM).sort((a, b) => a.position - b.position)[0]!.name).toBe('Website'));
  });

  it('a package is written as a plan template, line by line', async () => {
    const { user } = await openApp('/settings/catalogue?tab=packages', SEED.ownerUserId);
    await user.click(await screen.findByRole('button', { name: 'New package' }));
    await user.type(within(dialog()).getByLabelText(/^Package name/), 'Festival pack');
    await user.type(within(dialog()).getByLabelText('Price in INR'), '45000');
    await user.click(within(dialog()).getByRole('button', { name: 'Add a line' }));
    // A line with no name is caught before anything is sent.
    await user.click(within(dialog()).getByRole('button', { name: 'Add package' }));
    expect(await within(dialog()).findByText('Name this line.')).toBeInTheDocument();
    expect(tables().packages.some((p) => p.name === 'Festival pack')).toBe(false);

    await user.type(within(dialog()).getByLabelText('Line 1'), 'Festival posters');
    await user.click(within(dialog()).getByRole('button', { name: 'Add package' }));
    await waitFor(() => expect(tables().packages.some((p) => p.name === 'Festival pack')).toBe(true));
    const pack = tables().packages.find((p) => p.name === 'Festival pack')!;
    const firstBoard = tables().boards.filter((b) => b.tenantId === REFORM && !b.archivedAt).sort((a, b) => a.position - b.position)[0]!;
    expect(pack).toMatchObject({ tenantId: REFORM, cycle: 'monthly', prices: { INR: 45000 } });
    expect(pack.lines).toEqual([expect.objectContaining({ name: 'Festival posters', type: 'Festival posters', boardId: firstBoard.id, count: 4, rhythm: { kind: 'weekly' }, estimateMin: 60 })]);
    expect(audit('settings', 'package').some((a) => a.entityId === pack.id)).toBe(true);
    expect(await screen.findByRole('group', { name: 'Festival pack' })).toBeInTheDocument();
  });
});
