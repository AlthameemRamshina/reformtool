// @vitest-environment jsdom
/**
 * Settings → People and access, in the real app: adding and removing people, the role each
 * holds, the permissions set for one person alone, and the boards they are on. Each test
 * checks the screen, the data it leaves, and that the action says no where the screen did.
 */
import { configure, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { invitePerson, saveBoard, saveRole, setPersonAccess } from '@/data/actions';
import { closeApp, currentView, freshData, installDom, openApp, SEED, signInAs, tables, TODAY } from '@/test/app';

configure({ asyncUtilTimeout: 6000 });
vi.setConfig({ testTimeout: 40_000 });

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const REFORM = SEED.reformTenantId;
const OWNER = SEED.ownerUserId;
const seat = (userId: string) => tables().members.find((m) => m.tenantId === REFORM && m.userId === userId)!;
const audit = (action: string) => tables().audit.filter((a) => a.tenantId === REFORM && a.action === action);
const drawer = (name: string) => screen.findByRole('dialog', { name });
const rowsIn = (el: HTMLElement) => el.querySelectorAll('[data-permission]').length;

/** The founder lets a role do more, the way Settings → Roles would. */
async function grant(roleId: string, extra: Record<string, boolean | string>) {
  signInAs(OWNER);
  const r = tables().roles.find((x) => x.id === roleId)!;
  await saveRole({ id: r.id, name: r.name, permissions: { ...r.permissions, ...extra } });
}

describe('the list', () => {
  it('shows each person’s role, what they hold apart from it, and their boards, by seat', async () => {
    signInAs(OWNER);
    await setPersonAccess('u_liya', { custom: { 'tasks.cancel': true, 'invoices.view': 'own' } });
    const { user, url } = await openApp('/settings/people', OWNER);

    const anjali = await screen.findByRole('row', { name: 'Anjali Nair' });
    // No mark means exactly the role: only what stands apart is said.
    expect(within(anjali).queryByText(/of their own/)).not.toBeInTheDocument();
    expect(within(anjali).getByText('Posters')).toBeInTheDocument();
    expect(within(anjali).getByText('Design')).toBeInTheDocument();
    expect(within(anjali).getByRole('combobox', { name: 'Role of Anjali Nair' })).toHaveDisplayValue('Designer, editor, writer');
    expect(within(screen.getByRole('row', { name: 'Liya Joseph' })).getByText('2 of their own')).toBeInTheDocument();
    // The only owner: the role is shown, and why it cannot be changed here.
    const aisha = screen.getByRole('row', { name: 'Aisha Rahman' });
    expect(within(aisha).getByRole('combobox', { name: 'Role of Aisha Rahman' })).toBeDisabled();
    expect(within(aisha).getByText(/needs at least one owner/)).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: 'Basil Navas' })).not.toBeInTheDocument();

    // Only the people set apart from their role.
    await user.click(screen.getByRole('button', { name: /With permissions of their own/ }));
    await waitFor(() => expect(url()).toContain('own=1'));
    expect(screen.getByRole('row', { name: 'Liya Joseph' })).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: 'Anjali Nair' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));

    const seats = screen.getByRole('radiogroup', { name: 'Seat' });
    await user.click(within(seats).getByRole('radio', { name: /^Invited/ }));
    expect(await screen.findByRole('row', { name: 'Basil Navas' })).toBeInTheDocument();
    await user.click(within(seats).getByRole('radio', { name: /^Left/ }));
    const sharon = await screen.findByRole('row', { name: 'Sharon Elias' });
    // Someone who has left keeps their role on record, but it is not offered for changing here.
    expect(within(sharon).queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('the roles page points at the people who are set apart from a role', async () => {
    signInAs(OWNER);
    await setPersonAccess('u_anjali', { custom: { 'invoices.view': 'all' } });
    await openApp('/settings/roles?role=role_creative', OWNER);
    expect(await screen.findByRole('link', { name: 'plus 1 of their own' })).toHaveAttribute('href', '/settings/people?person=u_anjali');
  });
});

describe('permissions for one person alone', () => {
  it('one is raised from their drawer, after a review, and reaches only them', async () => {
    const { user } = await openApp('/settings/people?person=u_anjali', OWNER);
    const d = await drawer('Anjali Nair');
    expect(within(d).getByText(/None: Anjali has exactly what the role allows/)).toBeInTheDocument();
    const invoices = within(d).getByRole('radiogroup', { name: 'See invoices' });
    expect(within(invoices).getByRole('radio', { name: 'None' })).toHaveAttribute('aria-checked', 'true');
    expect(within(d).getByRole('button', { name: 'Save access' })).toBeDisabled();

    await user.click(within(invoices).getByRole('radio', { name: 'All' }));
    expect(within(d).getByText('Their role gives: No access')).toBeInTheDocument();
    expect(within(d).getByText('1 set apart from the role')).toBeInTheDocument();
    expect(within(d).getByText(/^Unsaved: permissions\./)).toBeInTheDocument();
    // Nothing is saved by the click.
    expect('custom' in seat('u_anjali')).toBe(false);

    await user.click(within(d).getByRole('button', { name: 'Save access' }));
    const review = await screen.findByRole('dialog', { name: 'Save Anjali Nair’s access?' });
    expect(review).toHaveTextContent('Anjali gains: See invoices (every invoice)');
    expect(review).toHaveTextContent('Nobody else in Designer, editor, writer is affected.');
    await user.click(within(review).getByRole('button', { name: 'Save access' }));

    await waitFor(() => expect(seat('u_anjali').custom).toEqual({ 'invoices.view': 'all' }));
    expect(audit('custom_permissions')).toHaveLength(1);
    expect(await within(await drawer('Anjali Nair')).findByText('Everything here is saved.')).toBeInTheDocument();
    await user.click(within(await drawer('Anjali Nair')).getByRole('button', { name: 'Done' }));
    expect(within(await screen.findByRole('row', { name: 'Anjali Nair' })).getByText('1 of their own')).toBeInTheDocument();

    signInAs('u_anjali');
    expect(currentView().scope('invoices.view')).toBe('all');
    signInAs('u_liya');
    expect(currentView().can('invoices.view')).toBe(false);
  });

  it('“Back to the role” undoes one, and the list can show only what is their own', async () => {
    signInAs(OWNER);
    await setPersonAccess('u_anjali', { custom: { 'invoices.view': 'all', 'tasks.cancel': true } });
    const { user } = await openApp('/settings/people?person=u_anjali', OWNER);
    const d = await drawer('Anjali Nair');
    const all = rowsIn(d);
    expect(all).toBeGreaterThan(40);
    expect(d.querySelectorAll('[data-apart="true"]')).toHaveLength(2);

    await user.click(within(within(d).getByRole('radiogroup', { name: 'Which permissions to show' })).getByRole('radio', { name: /^Their own/ }));
    expect(rowsIn(d)).toBe(2);
    // Finding one by a word.
    await user.type(within(d).getByRole('searchbox', { name: 'Find a permission' }), 'invoices');
    expect(rowsIn(d)).toBe(1);
    await user.clear(within(d).getByRole('searchbox', { name: 'Find a permission' }));

    await user.click(within(d).getByRole('button', { name: 'Put See invoices back to the role' }));
    expect(rowsIn(d)).toBe(1);
    await user.click(within(d).getByRole('button', { name: 'Save access' }));
    const review = await screen.findByRole('dialog', { name: 'Save Anjali Nair’s access?' });
    expect(review).toHaveTextContent('Anjali loses: See invoices');
    await user.click(within(review).getByRole('button', { name: 'Save access' }));
    await waitFor(() => expect(seat('u_anjali').custom).toEqual({ 'tasks.cancel': true }));
  });

  it('changing the role clears what was set apart, and says so before and at the save', async () => {
    signInAs(OWNER);
    await setPersonAccess('u_anjali', { custom: { 'invoices.view': 'all' } });
    const { user } = await openApp('/settings/people?person=u_anjali', OWNER);
    const d = await drawer('Anjali Nair');
    await user.selectOptions(within(d).getByRole('combobox', { name: 'Role of Anjali Nair' }), 'Team lead');
    expect(within(d).getByText(/Anjali will have exactly what Team lead allows\. The 1 permission set for them alone under Designer, editor, writer is cleared\./)).toBeInTheDocument();
    expect(d.querySelectorAll('[data-apart="true"]')).toHaveLength(0);
    expect(within(d).getByText(/^Unsaved: role\./)).toBeInTheDocument();

    await user.click(within(d).getByRole('button', { name: 'Save access' }));
    const review = await screen.findByRole('dialog', { name: 'Save Anjali Nair’s access?' });
    expect(review).toHaveTextContent('Role: Designer, editor, writer → Team lead.');
    expect(review).toHaveTextContent('Anjali gains:');
    expect(review).toHaveTextContent('Anjali loses: See invoices');
    await user.click(within(review).getByRole('button', { name: 'Save access' }));
    await waitFor(() => expect(seat('u_anjali').roleId).toBe('role_team_lead'));
    expect('custom' in seat('u_anjali')).toBe(false);
    expect(audit('role_changed').some((a) => a.summary.includes('1 permission of their own cleared'))).toBe(true);
  });

  it('the role select in the list says when a change clears them', async () => {
    signInAs(OWNER);
    await setPersonAccess('u_anjali', { custom: { 'invoices.view': 'all' } });
    const { user } = await openApp('/settings/people', OWNER);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Role of Anjali Nair' }), 'Team lead');
    const ask = await screen.findByRole('dialog', { name: 'Make Anjali Nair a Team lead?' });
    expect(ask).toHaveTextContent('The 1 permission set for them alone is cleared.');
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(seat('u_anjali').custom).toEqual({ 'invoices.view': 'all' });
  });

  it('an owner cannot be set apart, and nobody sets their own', async () => {
    await openApp('/settings/people?person=u_aisha', OWNER);
    const own = await drawer('Aisha Rahman');
    expect(within(own).getByText('An owner holds everything')).toBeInTheDocument();
    expect(within(own).queryByRole('radiogroup', { name: 'See leads' })).not.toBeInTheDocument();
    expect(within(own).getByRole('button', { name: 'Deactivate' })).toBeDisabled();
    closeApp();

    await grant('role_hr', { 'settings.roles': true });
    await openApp('/settings/people?person=u_divya', 'u_divya');
    const mine = await drawer('Divya Menon');
    expect(within(mine).getByText('You cannot change your own permissions. Someone else who manages roles can.')).toBeInTheDocument();
    expect(within(mine).getByRole('switch', { name: 'Export' })).toBeDisabled();
    expect(within(mine).getByRole('button', { name: 'Deactivate' })).toBeDisabled();
    expect(within(mine).getByText('You cannot deactivate yourself.')).toBeInTheDocument();
    await expect(setPersonAccess('u_divya', { custom: { 'data.export': false } })).rejects.toThrow('You cannot change your own permissions.');
  });

  it('a permission beyond the viewer’s own reach is locked, and one within it is not', async () => {
    await grant('role_hr', { 'settings.roles': true });
    const { user } = await openApp('/settings/people?person=u_minha', 'u_divya');
    const d = await drawer('Minha Ashraf');
    const leads = within(d).getByRole('radiogroup', { name: 'See leads' });
    for (const r of within(leads).getAllByRole('radio')) expect(r).toBeDisabled();
    expect(within(d).getAllByText('This is beyond what you hold yourself, so you cannot change it for someone else.').length).toBeGreaterThan(0);
    await expect(setPersonAccess('u_minha', { custom: { 'leads.view': 'none' } })).rejects.toThrow('“See leads” is beyond what you hold yourself');

    // Export is something HR holds: it can be taken from Minha alone.
    const exp = within(d).getByRole('switch', { name: 'Export' });
    expect(exp).toBeEnabled();
    expect(exp).toBeChecked();
    await user.click(exp);
    await user.click(within(d).getByRole('button', { name: 'Save access' }));
    const review = await screen.findByRole('dialog', { name: 'Save Minha Ashraf’s access?' });
    expect(review).toHaveTextContent('Minha loses: Export');
    await user.click(within(review).getByRole('button', { name: 'Save access' }));
    await waitFor(() => expect(seat('u_minha').custom).toEqual({ 'data.export': false }));
  });
});

describe('boards from a person', () => {
  it('a board is added in the drawer and saved with no review, since no permission changed', async () => {
    const { user } = await openApp('/settings/people?person=u_gokul', OWNER);
    const d = await drawer('Gokul Raj');
    expect(within(d).getByText('They see everything on these boards, and only their own tasks on the others.')).toBeInTheDocument();
    await user.click(within(d).getByLabelText('Boards they are on'));
    await user.click(await screen.findByRole('option', { name: /Video/ }));
    await user.keyboard('{Escape}');
    expect(within(d).getByText(/^Unsaved: boards\./)).toBeInTheDocument();
    await user.click(within(d).getByRole('button', { name: 'Save access' }));
    // Kept in sidebar order whatever order they were ticked in.
    await waitFor(() => expect(seat('u_gokul').boardIds).toEqual(['b_video', 'b_web']));
    expect(audit('boards_changed').some((a) => a.summary === 'Gokul Raj: added to Video')).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Save Gokul Raj’s access?' })).not.toBeInTheDocument();
  });
});

describe('adding and removing people', () => {
  it('a person added from Settings lands in their access drawer, invited', async () => {
    const { user, url } = await openApp('/settings/people', OWNER);
    await user.click(await screen.findByRole('button', { name: 'Add person' }));
    const add = await screen.findByRole('dialog', { name: 'Add a person' });

    // Someone already here is caught as the address is typed.
    const taken = tables().users.find((u) => u.id === 'u_anjali')!.email;
    await user.type(within(add).getByLabelText(/^Work email/), taken);
    expect(await within(add).findByText('Anjali Nair is already in this workspace.')).toBeInTheDocument();
    await user.clear(within(add).getByLabelText(/^Work email/));

    await user.type(within(add).getByLabelText(/^Full name/), 'Sana Kareem');
    await user.type(within(add).getByLabelText(/^Work email/), 'sana@reform.example');
    await user.selectOptions(within(add).getByLabelText(/^Role/), 'Sales');
    await user.type(within(add).getByLabelText(/^Job title/), 'Sales executive');
    await user.click(within(add).getByRole('button', { name: 'Send invitation' }));

    await waitFor(() => expect(tables().users.some((u) => u.email === 'sana@reform.example')).toBe(true));
    const made = tables().users.find((u) => u.email === 'sana@reform.example')!;
    expect(seat(made.id)).toMatchObject({ status: 'invited', roleId: 'role_sales', title: 'Sales executive' });
    await waitFor(() => expect(url()).toContain(`person=${made.id}`));
    expect(url()).toContain('status=invited');
    const d = await drawer('Sana Kareem');
    expect(within(d).getByText(/The seat becomes active the first time Sana signs in\./)).toBeInTheDocument();
    expect(within(d).getByRole('button', { name: 'Withdraw invitation' })).toBeEnabled();
  });

  it('an invitation nothing names is withdrawn; one that is named is offered a deactivation instead', async () => {
    signInAs(OWNER);
    const { user: made } = await invitePerson({ name: 'Sana K', email: 'sana@reform.example', roleId: 'role_creative', title: 'Designer', joinedOn: TODAY });
    const board = tables().boards.find((b) => b.id === 'b_design')!;
    await saveBoard({ id: board.id, name: board.name, color: board.color, tint: board.tint, leadId: made.id });

    const { user } = await openApp(`/settings/people?status=invited&person=${made.id}`, OWNER);
    await user.click(within(await drawer('Sana K')).getByRole('button', { name: 'Withdraw invitation' }));
    const stopped = await screen.findByRole('dialog', { name: 'Withdraw Sana K’s invitation?' });
    expect(within(stopped).getByRole('list', { name: 'Checked before withdrawing' })).toHaveTextContent('Already named on 1 board they lead');
    expect(within(stopped).queryByRole('button', { name: 'Withdraw invitation' })).not.toBeInTheDocument();
    expect(within(stopped).getByRole('button', { name: 'Deactivate instead' })).toBeInTheDocument();
    await user.click(within(stopped).getByRole('button', { name: 'Cancel' }));
    expect(tables().members.some((m) => m.userId === made.id)).toBe(true);

    // Once nothing names them, it goes through and the seat is gone.
    await saveBoard({ id: board.id, name: board.name, color: board.color, tint: board.tint, leadId: null });
    await user.click(within(await drawer('Sana K')).getByRole('button', { name: 'Withdraw invitation' }));
    const clear = await screen.findByRole('dialog', { name: 'Withdraw Sana K’s invitation?' });
    expect(within(clear).getByRole('list', { name: 'Checked before withdrawing' })).toHaveTextContent('Nothing names them yet');
    await user.click(within(clear).getByRole('button', { name: 'Withdraw invitation' }));
    await waitFor(() => expect(tables().members.some((m) => m.userId === made.id)).toBe(false));
    expect(tables().users.some((u) => u.id === made.id)).toBe(false);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(audit('invite_withdrawn')).toHaveLength(1);
  });

  it('someone is deactivated with a hand-over from their drawer, and someone who left is brought back', async () => {
    const { user } = await openApp('/settings/people?person=u_liya', OWNER);
    await user.click(within(await drawer('Liya Joseph')).getByRole('button', { name: 'Deactivate' }));
    const ask = await screen.findByRole('dialog', { name: 'Deactivate Liya Joseph' });
    await user.click(within(ask).getByRole('button', { name: 'Deactivate' }));
    const done = await screen.findByRole('dialog', { name: 'Liya Joseph is deactivated' });
    await waitFor(() => expect(seat('u_liya').status).toBe('deactivated'));
    await user.click(within(done).getByRole('button', { name: 'Done' }));
    // The drawer now shows the seat as it stands.
    expect(await within(await drawer('Liya Joseph')).findByRole('button', { name: 'Reactivate' })).toBeEnabled();
    closeApp();

    const back = await openApp('/settings/people?status=left&person=u_sharon', OWNER);
    await back.user.click(within(await drawer('Sharon Elias')).getByRole('button', { name: 'Reactivate' }));
    const sure = await screen.findByRole('dialog', { name: 'Reactivate Sharon Elias?' });
    await back.user.click(within(sure).getByRole('button', { name: 'Reactivate' }));
    await waitFor(() => expect(seat('u_sharon').status).toBe('active'));
    expect(audit('reactivated')).toHaveLength(1);
  });

  it('without “Manage people” the page still sets access, and says what adding and removing take', async () => {
    await grant('role_sales', { 'settings.roles': true });
    await openApp('/settings/people?person=u_minha', 'u_rahul');
    const d = await drawer('Minha Ashraf');
    expect(within(d).getByRole('button', { name: 'Deactivate' })).toBeDisabled();
    expect(within(d).getByText('Adding and removing people takes “Manage people”, which you do not hold.')).toBeInTheDocument();
    expect(within(d).getByText('Putting someone on a board takes “Manage people” or “Boards and stages”, and you hold neither.')).toBeInTheDocument();
    // What Rahul's own role holds, he can still take from Minha alone.
    expect(within(d).getByRole('switch', { name: 'Export' })).toBeEnabled();
    closeApp();

    await openApp('/settings/people', 'u_rahul');
    expect(await screen.findByRole('button', { name: 'Add person' })).toBeDisabled();
    expect(screen.getByText('Adding and removing people takes “Manage people”, which you do not hold.')).toBeInTheDocument();
    await expect(invitePerson({ name: 'X', email: 'x@reform.example', roleId: 'role_sales', title: 'Sales', joinedOn: TODAY })).rejects.toThrow();
  });
});
