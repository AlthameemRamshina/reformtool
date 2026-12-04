// @vitest-environment jsdom
/**
 * Settings → Boards and stages, in the real app: a board made with people on it, who is on a
 * board and what that shows them, and what is checked before a board is archived or deleted.
 */
import { configure, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { archiveBoard, deleteBoard, saveBoard, saveRole, saveService, setBoardPeople } from '@/data/actions';
import { canSeeBoard } from '@/data/select';
import { transact } from '@/data/store';
import { closeApp, currentView, freshData, installDom, openApp, SEED, signInAs, tables } from '@/test/app';

// Each page is fetched the first time it is opened; on a busy machine that can take longer than the default second.
configure({ asyncUtilTimeout: 6000 });
vi.setConfig({ testTimeout: 40_000 });

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const REFORM = SEED.reformTenantId;
const OWNER = SEED.ownerUserId;
const dialog = () => screen.getByRole('dialog');
const audit = (action: string) => tables().audit.filter((a) => a.tenantId === REFORM && a.area === 'settings' && a.action === action);
const member = (userId: string) => tables().members.find((m) => m.tenantId === REFORM && m.userId === userId)!;
const boardNamed = (name: string) => tables().boards.filter((b) => b.tenantId === REFORM && b.name === name);
const tasksOn = (boardId: string) => tables().tasks.filter((t) => t.tenantId === REFORM && t.boardId === boardId);
const openOn = (boardId: string) => tasksOn(boardId).filter((t) => !t.completedAt && !t.cancelledAt).length;

/** A board nobody has worked on yet, made by the founder. */
async function newBoard(name = 'Motion', peopleIds: string[] = []) {
  signInAs(OWNER);
  return saveBoard({ name, color: '#2F6FED', tint: '#E3ECFD', peopleIds });
}

describe('making a board', () => {
  it('a new board is made with the people who start on it', async () => {
    const { user, url } = await openApp('/settings/boards', OWNER);
    await user.click(await screen.findByRole('button', { name: 'New board' }));
    await user.type(within(dialog()).getByLabelText(/^Board name/), 'Motion');
    await user.click(within(dialog()).getByLabelText('People on this board'));
    await user.click(await screen.findByRole('option', { name: /Anjali Nair/ }));
    // Someone invited who has not signed in yet can be put on a board too.
    await user.click(await screen.findByRole('option', { name: /Basil Navas/ }));
    await user.keyboard('{Escape}');
    await user.click(within(dialog()).getByRole('button', { name: 'Add board' }));

    await waitFor(() => expect(boardNamed('Motion')).toHaveLength(1));
    const board = boardNamed('Motion')[0]!;
    expect(member('u_anjali').boardIds).toContain(board.id);
    expect(member('u_basil').boardIds).toContain(board.id);
    expect(tables().members.filter((m) => m.boardIds.includes(board.id))).toHaveLength(2);
    expect(audit('board_created').find((a) => a.entityId === board.id)!.summary).toBe('Created the board Motion with 2 people on it');

    await waitFor(() => expect(url()).toContain(`board=${board.id}`));
    const people = await screen.findByRole('list', { name: 'People on Motion' });
    expect(within(people).getAllByRole('listitem')).toHaveLength(2);
    expect(within(people).getByText('Invited')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Boards' })).getByRole('button', { name: /^Motion.*5 stages · 2 people/ })).toBeInTheDocument();

    // The board is hers now: it is in what she may open.
    signInAs('u_anjali');
    expect(canSeeBoard(currentView(), board)).toBe(true);
  });

  it('a name that is taken or too long is said while it is typed, and nothing is sent', async () => {
    const { user } = await openApp('/settings/boards', OWNER);
    await user.click(await screen.findByRole('button', { name: 'New board' }));
    const name = within(dialog()).getByLabelText(/^Board name/);
    await user.type(name, 'design');
    // Said at once, before the button is pressed.
    expect(await within(dialog()).findByText('A board called design already exists.')).toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: 'Add board' }));
    expect(tables().boards.filter((b) => b.tenantId === REFORM && b.name.toLowerCase() === 'design')).toHaveLength(1);

    // The field stops at the length the action allows.
    await user.clear(name);
    await user.type(name, 'A'.repeat(45));
    expect(name).toHaveValue('A'.repeat(40));
    expect(within(dialog()).getByText('40 of 40')).toBeInTheDocument();
    await expect(saveBoard({ name: 'B'.repeat(41), color: '#2F6FED', tint: '#E3ECFD' })).rejects.toThrow('Keep the board’s name to 40 characters');
    expect(tables().boards.some((b) => b.name.startsWith('BBB'))).toBe(false);
  });
});

describe('who is on a board', () => {
  it('putting someone on a board shows them its work, and taking them off hides it again', async () => {
    // Anjali is a designer: her role reaches her team's work, which is what is on her boards.
    signInAs('u_anjali');
    const hidden = currentView().activeBoards.find((b) => !canSeeBoard(currentView(), b))!;
    expect(hidden, 'the sample has a board Anjali cannot open').toBeTruthy();
    const all = tasksOn(hidden.id).length;
    expect(all).toBeGreaterThan(0);
    expect(currentView().tasks.filter((t) => t.boardId === hidden.id)).toHaveLength(0);

    const first = await openApp(`/settings/boards?board=${hidden.id}`, OWNER);
    await first.user.click(await screen.findByRole('combobox', { name: 'Add people' }));
    await first.user.click(await screen.findByRole('option', { name: /Anjali Nair/ }));
    await first.user.keyboard('{Escape}');
    await first.user.click(screen.getByRole('button', { name: 'Add 1 person' }));
    await waitFor(() => expect(member('u_anjali').boardIds).toContain(hidden.id));
    expect(await screen.findByText(`Anjali Nair added to ${hidden.name}`)).toBeInTheDocument();
    const row = within(screen.getByRole('list', { name: `People on ${hidden.name}` })).getByText('Anjali Nair').closest('li')!;
    expect(within(row).getByText('Sees all of this board’s work')).toBeInTheDocument();
    expect(audit('board_people').some((a) => a.entityId === hidden.id && a.summary === `${hidden.name}: added Anjali Nair`)).toBe(true);

    closeApp();
    signInAs('u_anjali');
    expect(canSeeBoard(currentView(), hidden)).toBe(true);
    expect(currentView().tasks.filter((t) => t.boardId === hidden.id)).toHaveLength(all);

    // Taking her off asks first, and says what she stops seeing.
    const again = await openApp(`/settings/boards?board=${hidden.id}`, OWNER);
    await again.user.click(await screen.findByRole('button', { name: `Take Anjali Nair off ${hidden.name}` }));
    expect(await screen.findByText(`Take Anjali Nair off ${hidden.name}?`)).toBeInTheDocument();
    expect(within(dialog()).getByText(new RegExp(`Anjali Nair stops seeing the rest of ${hidden.name}’s work`))).toBeInTheDocument();
    await again.user.click(within(dialog()).getByRole('button', { name: 'Take off' }));
    await waitFor(() => expect(member('u_anjali').boardIds).not.toContain(hidden.id));
    expect(audit('board_people').some((a) => a.entityId === hidden.id && a.summary === `${hidden.name}: took off Anjali Nair`)).toBe(true);

    signInAs('u_anjali');
    expect(canSeeBoard(currentView(), hidden)).toBe(false);
    expect(currentView().tasks.filter((t) => t.boardId === hidden.id)).toHaveLength(0);
  });

  it('says what being on the board gives each person, and who sees it anyway', async () => {
    await openApp('/settings/boards?board=b_design', OWNER);
    const people = await screen.findByRole('list', { name: 'People on Design' });
    const on = tables().members.filter((m) => m.tenantId === REFORM && m.status !== 'deactivated' && m.boardIds.includes('b_design'));
    // Sharon was on Design and has left: she is not listed.
    expect(tables().members.some((m) => m.userId === 'u_sharon' && m.boardIds.includes('b_design'))).toBe(true);
    expect(within(people).getAllByRole('listitem')).toHaveLength(on.length);
    expect(within(people).queryByText('Sharon Elias')).not.toBeInTheDocument();
    const meera = within(people).getByText('Meera Thomas').closest('li')!;
    expect(within(meera).getByText('Lead')).toBeInTheDocument();
    expect(within(meera).getByText('Team lead')).toBeInTheDocument();
    expect(within(meera).getByText('Sees all of this board’s work')).toBeInTheDocument();
    // The founder is on no board and sees every task.
    expect(screen.getByText(new RegExp(`^${on.length} people are on it · \\d+ more sees? it because they see every task$`))).toBeInTheDocument();
  });

  it('someone who runs boards changes the people only on boards whose work they can see', async () => {
    signInAs(OWNER);
    const lead = tables().roles.find((r) => r.id === 'role_team_lead')!;
    await saveRole({ id: lead.id, name: lead.name, permissions: { ...lead.permissions, 'settings.boards': true } });
    const openAll = openOn('b_design');

    // Faris leads Social media and is not on Design.
    const { user } = await openApp('/settings/boards?board=b_design', 'u_faris');
    const why = 'You can change who is on Design only if you can see its work yourself.';
    expect(await screen.findByText(why)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Add people' })).toBeDisabled();
    expect(screen.getByRole('button', { name: `Anjali Nair cannot be taken off: ${why}` })).toBeDisabled();
    // The count is the whole workspace's, though he cannot see every task on Design.
    expect(currentView().tasks.filter((t) => t.boardId === 'b_design' && !t.completedAt && !t.cancelledAt).length).toBeLessThan(openAll);
    expect(screen.getByText(new RegExp(`Design still has ${openAll} open tasks?\\. Finish or drop them first\\.`))).toBeInTheDocument();
    const before = [...member('u_anjali').boardIds];
    await expect(setBoardPeople('b_design', [])).rejects.toThrow(why);
    expect(member('u_anjali').boardIds).toEqual(before);

    // His own board is his to staff.
    await user.click(within(screen.getByRole('list', { name: 'Boards' })).getByRole('button', { name: /^Social media/ }));
    const add = await screen.findByRole('combobox', { name: 'Add people' });
    await waitFor(() => expect(add).toBeEnabled());
    await user.click(add);
    await user.click(await screen.findByRole('option', { name: /Anjali Nair/ }));
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Add 1 person' }));
    await waitFor(() => expect(member('u_anjali').boardIds).toContain('b_social'));
  });
});

describe('deleting a board', () => {
  it('a board that has held work cannot be deleted, and the dialog says what is in the way', async () => {
    const held = tasksOn('b_design').length;
    const open = openOn('b_design');
    expect(open).toBeGreaterThan(0);
    const { user } = await openApp('/settings/boards?board=b_design', OWNER);
    await user.click(await screen.findByRole('button', { name: 'Delete board' }));

    const checks = within(dialog()).getByRole('list', { name: 'Checks before deleting Design' });
    expect(within(checks).getByText(`${held} tasks have been on this board`)).toBeInTheDocument();
    expect(within(checks).getByText(new RegExp(`^${open} (is|are) still open\\.`))).toBeInTheDocument();
    expect(checks.querySelectorAll('[data-state="stop"]').length).toBeGreaterThanOrEqual(1);
    // What would go with it is not listed for a delete that cannot happen.
    expect(checks.querySelector('[data-state="note"]')).toBeNull();

    // The refusal is in the action's own words, and there is nothing to press but Close.
    const refusal = `Design has held ${held} tasks, so it cannot be deleted. Archive it instead: its history stays whole.`;
    expect(within(dialog()).getByText(new RegExp(`^${refusal.replace(/[.]/g, '\\.')}`))).toBeInTheDocument();
    expect(within(dialog()).queryByRole('button', { name: 'Delete board' })).not.toBeInTheDocument();
    // It has open work, so it cannot be archived either, and the dialog does not offer to.
    expect(within(dialog()).queryByRole('button', { name: 'Archive instead' })).not.toBeInTheDocument();
    expect(within(dialog()).getByText(new RegExp(`It cannot be archived yet either: Design still has ${open} open tasks?\\.`))).toBeInTheDocument();

    await expect(deleteBoard('b_design')).rejects.toThrow(refusal);
    expect(tables().boards.some((b) => b.id === 'b_design')).toBe(true);
    expect(tables().stages.some((s) => s.boardId === 'b_design')).toBe(true);
  });

  it('a board whose work is all finished is offered an archive instead', async () => {
    const board = await newBoard('Motion');
    const done = tables().stages.find((s) => s.boardId === board.id && s.kind === 'done')!;
    const sample = tables().tasks.find((t) => t.tenantId === REFORM && t.completedAt)!;
    // One finished task in its history: enough to keep the board for good.
    transact((tx) => tx.insert('tasks', { ...structuredClone(sample), id: 't_motion_done', boardId: board.id, stageId: done.id }));

    const { user } = await openApp(`/settings/boards?board=${board.id}`, OWNER);
    await user.click(await screen.findByRole('button', { name: 'Delete board' }));
    expect(within(dialog()).getByText('1 task has been on this board')).toBeInTheDocument();
    expect(within(dialog()).getByText(/^All finished or dropped\./)).toBeInTheDocument();
    expect(within(dialog()).queryByRole('button', { name: 'Delete board' })).not.toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: 'Archive instead' }));
    await waitFor(() => expect(tables().boards.find((b) => b.id === board.id)!.archivedAt).not.toBeNull());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(audit('board_archived').some((a) => a.entityId === board.id)).toBe(true);

    // Archived is where it stays: the delete is still refused, and there is nothing more to offer.
    await user.click(await screen.findByRole('button', { name: 'Delete board' }));
    expect(within(dialog()).getByText(/It is already archived/)).toBeInTheDocument();
    expect(within(dialog()).queryByRole('button', { name: 'Archive instead' })).not.toBeInTheDocument();
    expect(within(dialog()).queryByRole('button', { name: 'Delete board' })).not.toBeInTheDocument();
    await expect(deleteBoard(board.id)).rejects.toThrow('Motion has held 1 task, so it cannot be deleted.');
  });

  it('a board that has never held work is deleted with its stages, and its people come off it', async () => {
    const board = await newBoard('Motion', ['u_anjali', 'u_dev']);
    const service = tables().services.find((s) => s.tenantId === REFORM && !s.archivedAt)!;
    await saveService({ ...service, boardId: board.id });
    expect(tables().stages.filter((s) => s.boardId === board.id)).toHaveLength(5);

    const { user, url } = await openApp(`/settings/boards?board=${board.id}`, OWNER);
    await user.click(await screen.findByRole('button', { name: 'Delete board' }));
    const checks = within(dialog()).getByRole('list', { name: 'Checks before deleting Motion' });
    expect(checks.querySelectorAll('[data-state="ok"]')).toHaveLength(3);
    expect(checks.querySelector('[data-state="stop"]')).toBeNull();
    // What goes with it is said before the click.
    expect(within(checks).getByText('Its 5 stages are removed with it')).toBeInTheDocument();
    expect(within(checks).getByText('2 people are taken off it')).toBeInTheDocument();
    expect(within(checks).getByText(`The service ${service.name} will have no board`)).toBeInTheDocument();
    expect(within(dialog()).getByText('Nothing is in the way')).toBeInTheDocument();

    await user.click(within(dialog()).getByRole('button', { name: 'Delete board' }));
    await waitFor(() => expect(tables().boards.some((b) => b.id === board.id)).toBe(false));
    expect(tables().stages.some((s) => s.boardId === board.id)).toBe(false);
    expect(member('u_anjali').boardIds).not.toContain(board.id);
    expect(member('u_dev').boardIds).not.toContain(board.id);
    expect(tables().services.find((s) => s.id === service.id)!.boardId).toBeNull();
    expect(audit('board_deleted').some((a) => a.entityId === board.id && a.summary === 'Deleted the board Motion')).toBe(true);

    expect(await screen.findByText('Motion deleted')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(url()).not.toContain(board.id));
    expect(within(screen.getByRole('list', { name: 'Boards' })).queryByRole('button', { name: /^Motion/ })).not.toBeInTheDocument();
    // The page has moved on to a board that exists.
    expect(await screen.findByRole('list', { name: /^People on / })).toBeInTheDocument();
  });
});

describe('what the actions refuse', () => {
  it('deleting needs the boards permission; staffing a board needs it or the people one', async () => {
    // HR manages people and does not run boards.
    signInAs('u_divya');
    await expect(deleteBoard('b_strategy')).rejects.toThrow('You do not have access to do that.');
    const onStrategy = tables()
      .members.filter((m) => m.tenantId === REFORM && m.status !== 'deactivated' && m.boardIds.includes('b_strategy'))
      .map((m) => m.userId);
    await setBoardPeople('b_strategy', [...onStrategy, 'u_neha']);
    expect(member('u_neha').boardIds).toContain('b_strategy');

    // A designer does neither.
    signInAs('u_anjali');
    await expect(setBoardPeople('b_design', [])).rejects.toThrow('You do not have access to do that.');
    await expect(deleteBoard('b_design')).rejects.toThrow('You do not have access to do that.');

    signInAs(OWNER);
    await expect(setBoardPeople('b_design', ['u_sharon'])).rejects.toThrow('One of those people is not an active member of this workspace.');
    await expect(setBoardPeople('b_design', ['u_nobody'])).rejects.toThrow('One of those people is not an active member of this workspace.');
    // Emptying a board leaves the record of someone who has left alone.
    await setBoardPeople('b_posters', []);
    expect(member('u_anjali').boardIds).not.toContain('b_posters');
    expect(member('u_sharon').boardIds).toContain('b_posters');

    const board = await newBoard('Motion', ['u_anjali']);
    await archiveBoard(board.id, true);
    await expect(setBoardPeople(board.id, [])).rejects.toThrow('Motion is archived. Restore it before changing who is on it.');
    expect(member('u_anjali').boardIds).toContain(board.id);
  });

  it('an archived board whose name has been taken again is not restored until one is renamed', async () => {
    const first = await newBoard('Motion');
    await archiveBoard(first.id, true);
    await newBoard('Motion');
    const why = 'Another board is called Motion now. Rename that one before restoring this.';
    await expect(archiveBoard(first.id, false)).rejects.toThrow(why);

    // Said on the page before either Restore is pressed.
    await openApp(`/settings/boards?board=${first.id}`, OWNER);
    expect(await screen.findByRole('button', { name: 'Restore board' })).toBeDisabled();
    expect(within(screen.getByRole('list', { name: 'Archived boards' })).getByRole('button', { name: 'Restore' })).toBeDisabled();
    expect(screen.getByText(why)).toBeInTheDocument();
    expect(screen.getByText(`Cannot be restored yet: ${why}`)).toBeInTheDocument();
    expect(tables().boards.find((b) => b.id === first.id)!.archivedAt).not.toBeNull();
    // An archived board is read-only: nobody is added to it from here.
    expect(screen.getByRole('combobox', { name: 'Add people' })).toBeDisabled();
    expect(screen.getByText('Motion is archived. Restore it before changing who is on it.')).toBeInTheDocument();
  });
});
