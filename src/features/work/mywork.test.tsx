// @vitest-environment jsdom
/**
 * My work in the real app: which section a task lands in, the next-action buttons moving
 * work on and telling the next person, logging time, a day that is over capacity, a day on
 * leave, and what each seat is shown.
 */
import { configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { capacityFor, loadMap } from '@/data/select';
import { canEditTask } from '@/domain/access';
import { responsibleId, stepAt, stepDay } from '@/domain/tasks';
import type { Task } from '@/domain/types';
import { fmtDuration } from '@/lib/dates';
import { closeApp, currentView, freshData, installDom, NOW, openApp, SEED, signInAs, tables, TODAY } from '@/test/app';
import { myWork, nextActions, openRounds, type TaskRow } from './lib';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 60_000 });
beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const PAGE = '/projects/my-work';
const THIS_MONTH = TODAY.slice(0, 7);

const kindOf = (stageId: string) => tables().stages.find((s) => s.id === stageId)?.kind;
const stageName = (stageId: string) => tables().stages.find((s) => s.id === stageId)?.name ?? '';
const nameOf = (userId: string | null | undefined) => tables().users.find((u) => u.id === userId)?.name ?? '';
const task = (id: string): Task => tables().tasks.find((t) => t.id === id)!;
const open = (t: Task) => t.tenantId === SEED.reformTenantId && !t.completedAt && !t.cancelledAt;
/** Open tasks that are this person's turn, worked out from the tables alone. */
const turnOf = (userId: string) => tables().tasks.filter((t) => open(t) && responsibleId(t, kindOf(t.stageId)) === userId);
const linkOf = (id: string) => `/projects?task=${id}`;
const notesFor = (userId: string, taskId: string, type: string) => tables().notifications.filter((n) => n.userId === userId && n.link === linkOf(taskId) && n.type === type);

const section = (name: string) => screen.findByRole('region', { name });
const idsIn = (el: HTMLElement) => [...el.querySelectorAll('[data-task]')].map((r) => r.getAttribute('data-task')!);
const rowIn = (el: HTMLElement, id: string) => el.querySelector(`[data-task="${id}"]`) as HTMLElement;
const strip = () => screen.getByRole('group', { name: 'Today at a glance' });

/** The view a person has. Only call it for the person the app is open as, or before it is opened. */
function viewOf(userId: string) {
  signInAs(userId);
  return currentView();
}

describe('a designer’s day', () => {
  it('puts carried-over work under its month, lists what waits on others, and shows today’s load against capacity', async () => {
    const { user } = await openApp(PAGE, 'u_anjali');
    expect(await screen.findByRole('heading', { name: 'My work' })).toBeInTheDocument();

    // Carried over: still hers, promised for a month before this one.
    const carried = turnOf('u_anjali').filter((t) => t.workMonth < THIS_MONTH);
    expect(carried.length).toBeGreaterThan(0);
    const sec = await section('Carried over from earlier months');
    expect(idsIn(sec).sort()).toEqual(carried.map((t) => t.id).sort());
    expect(within(sec).getByRole('group', { name: 'Carried over from November 2026' })).toBeInTheDocument();
    const row = rowIn(sec, carried[0].id);
    expect(within(row).getByText('From November')).toBeInTheDocument();
    expect(row).toHaveTextContent(carried[0].title);
    expect(row).toHaveTextContent(stageName(carried[0].stageId));
    expect(within(row).getByRole('button', { name: 'Send to review' })).toBeInTheDocument();
    // Carried work is not listed a second time as late.
    const late = await section('Late');
    expect(idsIn(late).filter((id) => carried.some((t) => t.id === id))).toEqual([]);

    // Waiting on someone else: work she made that is now with a reviewer or the client.
    const waiting = tables().tasks.filter((t) => {
      const kind = kindOf(t.stageId);
      return open(t) && (kind === 'review' || kind === 'client') && responsibleId(t, kind) !== 'u_anjali' && t.steps.some((s) => s.userId === 'u_anjali' && s.doneAt && kindOf(s.stageId) === 'active');
    });
    expect(waiting.length).toBeGreaterThan(0);
    const wait = await section('Waiting on someone else');
    expect(idsIn(wait).sort()).toEqual(waiting.map((t) => t.id).sort());
    const inReview = waiting.find((t) => kindOf(t.stageId) === 'review')!;
    expect(rowIn(wait, inReview.id)).toHaveTextContent(`with ${nameOf(responsibleId(inReview, 'review'))}`);
    expect(within(rowIn(wait, inReview.id)).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();

    // The strip says the same as the load the rest of the tool uses.
    const v = currentView();
    const load = loadMap(v, 'u_anjali', TODAY, TODAY).get(TODAY)!;
    const cap = capacityFor(v, v.member('u_anjali')!, TODAY);
    expect([load.minutes, cap.minutes]).toEqual([270, 420]);
    const meter = within(strip()).getByRole('meter', { name: 'Today’s load against capacity' });
    expect(meter).toHaveAttribute('aria-valuenow', '270');
    expect(meter).toHaveAttribute('aria-valuemax', '420');
    expect(strip()).toHaveTextContent('4h 30m of 7h');
    expect(strip()).toHaveTextContent('2h 30m free');

    // Nothing of hers falls on today, and the section says what would.
    expect(await section('Today')).toHaveTextContent('Nothing is planned for today.');
    // What she finished today is kept, folded away.
    await user.click(screen.getByRole('button', { name: 'Done today' }));
    const doneToday = [...load.items].filter((i) => i.state === 'done').length;
    expect(doneToday).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getAllByText('Done').length).toBe(doneToday));
  });

  it('shows the week by day and the month by week, with the range kept in the address', async () => {
    const { user, url } = await openApp(PAGE, 'u_anjali');
    await user.click(await screen.findByRole('radio', { name: 'This week' }));
    await waitFor(() => expect(url()).toBe(`${PAGE}?range=week`));
    const thu = await section('Thu 3 Dec');
    expect(thu).toHaveTextContent('Tomorrow · Thu 3 Dec');
    // Each row there is a step of hers that falls on that day.
    expect(idsIn(thu).length).toBeGreaterThan(0);
    for (const id of idsIn(thu)) {
      const mine = task(id).steps.filter((s) => s.userId === 'u_anjali' && !s.doneAt);
      expect(mine.some((s) => stepDay(s, task(id), TODAY) === '2026-12-03')).toBe(true);
    }
    // A day with nothing planned still shows, with its room.
    const fri = await section('Fri 4 Dec');
    expect(fri).toHaveTextContent('Nothing planned yet.');
    expect(within(fri).getByRole('meter', { name: 'Load on Fri 4 Dec' })).toHaveAttribute('aria-valuemax', '420');

    await user.click(screen.getByRole('radio', { name: 'This month' }));
    await waitFor(() => expect(url()).toBe(`${PAGE}?range=month`));
    const rest = await section('Rest of this week');
    expect(idsIn(rest)).toEqual(expect.arrayContaining(idsIn(thu)));
    expect(await section('Week of 7 – 13 Dec')).toBeInTheDocument();
    expect(await section('Week of 28 – 31 Dec')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Today' }));
    await waitFor(() => expect(url()).toBe(PAGE));
    expect(await section('Coming up')).toHaveTextContent('Coming up · Tomorrow');
  });

  it('opens the task when a row is clicked', async () => {
    const { user, url } = await openApp(PAGE, 'u_anjali');
    const sec = await section('Carried over from earlier months');
    const id = idsIn(sec)[0];
    await user.click(within(rowIn(sec, id)).getByText(task(id).title));
    await waitFor(() => expect(url()).toContain(`task=${id}`));
  });
});

describe('the next action', () => {
  it('sends work to review, tells the reviewer, and “Send back” asks what to change before it moves', async () => {
    const t0 = turnOf('u_anjali').find((t) => t.workMonth < THIS_MONTH && kindOf(t.stageId) === 'active')!;
    const first = await openApp(PAGE, 'u_anjali');
    const sec = await section('Carried over from earlier months');
    await first.user.click(within(rowIn(sec, t0.id)).getByRole('button', { name: 'Send to review' }));
    await waitFor(() => expect(kindOf(task(t0.id).stageId)).toBe('review'));
    const reviewer = responsibleId(task(t0.id), 'review')!;
    expect(reviewer).not.toBe('u_anjali');
    expect(await screen.findByText(`Sent to review · ${nameOf(reviewer)} is next`)).toBeInTheDocument();
    // Her step is finished, and the reviewer has been told.
    expect(stepAt(task(t0.id), t0.stageId)?.doneAt).toBeTruthy();
    const told = notesFor(reviewer, t0.id, 'handoff').filter((n) => n.at >= NOW);
    expect(told.map((n) => n.title)).toEqual([`Your turn: ${t0.title}`]);
    // On her page it is now waiting on someone else.
    const wait = await section('Waiting on someone else');
    await waitFor(() => expect(rowIn(wait, t0.id)).toHaveTextContent(`with ${nameOf(reviewer)} since today`));
    expect(within(rowIn(wait, t0.id)).queryByRole('button', { name: 'Send to review' })).not.toBeInTheDocument();
    closeApp();

    // The reviewer finds it marked as new, and under "Handed to you today".
    const second = await openApp(PAGE, reviewer);
    const theirs = await section('Carried over from earlier months');
    expect(within(rowIn(theirs, t0.id)).getByText('New today')).toBeInTheDocument();
    expect(within(rowIn(theirs, t0.id)).getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    await second.user.click(screen.getByRole('button', { name: /^Handed to you today · \d+$/ }));
    await waitFor(() => expect(second.url()).toBe(`${PAGE}?only=new`));
    const handed = await section('Handed to you today');
    expect(idsIn(handed)).toContain(t0.id);
    for (const id of idsIn(handed)) expect(responsibleId(task(id), kindOf(task(id).stageId))).toBe(reviewer);

    // Send back: no note, no move.
    await second.user.click(within(rowIn(handed, t0.id)).getByRole('button', { name: 'Send back' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send back for changes' });
    await second.user.click(within(dialog).getByRole('button', { name: 'Send back' }));
    expect(await within(dialog).findByText('This cannot be left empty.')).toBeInTheDocument();
    expect(kindOf(task(t0.id).stageId)).toBe('review');
    await second.user.type(within(dialog).getByRole('textbox'), 'The logo is too small');
    await second.user.click(within(dialog).getByRole('button', { name: 'Send back' }));
    await waitFor(() => expect(task(t0.id).stageId).toBe(t0.stageId));
    expect(task(t0.id).changesRequested).toBe(true);
    expect(stepAt(task(t0.id), t0.stageId)?.doneAt).toBeNull();
    expect(notesFor('u_anjali', t0.id, 'review').map((n) => n.title)).toContain(`Changes asked for: ${t0.title}`);
    expect(tables().taskComments.some((c) => c.taskId === t0.id && c.authorId === reviewer && c.body === 'The logo is too small')).toBe(true);
    await waitFor(() => expect(document.querySelector(`[data-task="${t0.id}"]`)).toBeNull());
    closeApp();

    // Back with the designer, saying so.
    await openApp(PAGE, 'u_anjali');
    const again = rowIn(await section('Carried over from earlier months'), t0.id);
    expect(within(again).getByText('Changes asked for')).toBeInTheDocument();
    expect(within(again).getByText('New today')).toBeInTheDocument();
  });

  it('“Approve” hands the work to the account manager, who sends it to the client', async () => {
    const first = await openApp(PAGE, 'u_sneha');
    const review = await section('To review');
    const id = idsIn(review)[0];
    expect(kindOf(task(id).stageId)).toBe('review');
    expect(task(id).clientId).toBeTruthy();
    await first.user.click(within(rowIn(review, id)).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(kindOf(task(id).stageId)).toBe('client'));
    const contact = responsibleId(task(id), 'client')!;
    expect(await screen.findByText(`Approved · ${nameOf(contact)} is next`)).toBeInTheDocument();
    expect(notesFor(contact, id, 'handoff').some((n) => n.at >= NOW && n.title === `Your turn: ${task(id).title}`)).toBe(true);
    await waitFor(() => expect(rowIn(review, id)).toBeNull());
    closeApp();

    // The account manager: nothing has gone to the client until they send it.
    const rounds = () => tables().approvals.filter((a) => a.taskId === id && !a.decidedAt);
    expect(rounds()).toEqual([]);
    const second = await openApp(`${PAGE}?only=new`, contact);
    const handed = await section('Handed to you today');
    await second.user.click(within(rowIn(handed, id)).getByRole('button', { name: 'Send to client' }));
    await waitFor(() => expect(rounds().length).toBe(1));
    expect(rounds()[0].sentBy).toBe(contact);
    expect(await screen.findByText('Sent to the client · the approval link is ready')).toBeInTheDocument();
    await waitFor(() => expect(rowIn(handed, id)).toHaveTextContent('sent, waiting on the client since today'));
    expect(within(rowIn(handed, id)).queryByRole('button', { name: 'Send to client' })).not.toBeInTheDocument();
    // On the whole list it has moved to what waits on someone else.
    await second.user.click(screen.getByRole('button', { name: /^Handed to you today/ }));
    expect(idsIn(await section('Waiting on someone else'))).toContain(id);
  });

  it('“Start” takes queued work into its first stage without telling anyone, since it stays with the same person', async () => {
    const { user } = await openApp(PAGE, 'u_hiba');
    const today = await section('Today');
    const start = within(today).getAllByRole('button', { name: 'Start' })[0];
    const id = (start.closest('[data-task]') as HTMLElement).getAttribute('data-task')!;
    const before = task(id);
    expect(kindOf(before.stageId)).toBe('todo');
    const firstStep = before.steps.find((s) => !s.doneAt)!;
    const notes = tables().notifications.length;
    await user.click(start);
    await waitFor(() => expect(task(id).stageId).toBe(firstStep.stageId));
    expect(kindOf(task(id).stageId)).toBe('active');
    expect(await screen.findByText(`Started · now in ${stageName(firstStep.stageId)}`)).toBeInTheDocument();
    expect(tables().notifications.length).toBe(notes);
    // The same row now offers the step after.
    await waitFor(() => expect(within(rowIn(today, id)).getByRole('button', { name: /^(Move to|Send to review)/ })).toBeInTheDocument());
    expect(within(rowIn(today, id)).queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
  });

  it('says why in a toast when the action refuses, and changes nothing', async () => {
    const { user } = await openApp(PAGE, 'u_anjali');
    const sec = await section('Carried over from earlier months');
    const id = idsIn(sec)[0];
    const stageBefore = task(id).stageId;
    // Someone drops the task while this page is still showing it.
    task(id).cancelledAt = NOW;
    await user.click(within(rowIn(sec, id)).getByRole('button', { name: 'Send to review' }));
    expect(await screen.findByText('This task was dropped. Bring it back before changing it.')).toBeInTheDocument();
    expect(task(id).stageId).toBe(stageBefore);
  });

  it('offers only what the person may do: nothing on a teammate’s task, “Mark done” on a last stage', () => {
    const v = viewOf('u_anjali');
    const rounds = openRounds(v);
    // She sees her board's tasks, but works only her own.
    const teammates = v.tasks.filter((t) => !t.completedAt && !t.cancelledAt && !canEditTask(v.access, t));
    expect(teammates.length).toBeGreaterThan(0);
    for (const t of teammates) expect(nextActions(v, t, rounds)).toEqual([]);
    // A task of hers on a board whose last working stage is hers to finish.
    const hers = v.tasks.find((t) => !t.completedAt && !t.cancelledAt && canEditTask(v.access, t))!;
    const board = v.activeBoards.find((b) => v.stagesOf(b.id).slice(-2)[0]?.kind === 'active')!;
    const mine: Task = { ...hers, boardId: board.id };
    expect(nextActions(v, { ...mine, stageId: v.stagesOf(board.id).slice(-2)[0].id }, rounds).map((a) => a.label)).toEqual(['Mark done']);
    // A review belongs to its reviewer: her own work sitting in review offers her nothing.
    const stages = v.stagesOf(mine.boardId);
    const review = stages.find((s) => s.kind === 'review')!;
    const steps = (reviewer: string | null) => [...mine.steps.filter((s) => s.stageId !== review.id), { stageId: review.id, userId: reviewer, plannedOn: null, estimateMin: 20, doneAt: null }];
    expect(nextActions(v, { ...mine, stageId: review.id, steps: steps('u_meera') }, rounds)).toEqual([]);
    // When the review step is hers there are two answers, and the way back is the stage where the work is made.
    const answers = nextActions(v, { ...mine, stageId: review.id, steps: steps('u_anjali') }, rounds);
    expect(answers.map((a) => a.label)).toEqual(['Approve', 'Send back']);
    expect(answers[1].toStageId).toBe(stages.find((s) => s.main)!.id);
    // She cannot run client approval, so nothing is offered once it is with the client.
    const client = stages.find((s) => s.kind === 'client')!;
    expect(nextActions(v, { ...mine, stageId: client.id }, rounds)).toEqual([]);
    expect(nextActions(v, { ...mine, completedAt: NOW }, rounds)).toEqual([]);
  });
});

describe('logging time', () => {
  it('logs time on a row’s task and adds it to today’s figure', async () => {
    const { user } = await openApp(PAGE, 'u_anjali');
    const sec = await section('Carried over from earlier months');
    const id = idsIn(sec)[0];
    const loggedToday = () => tables().timeLogs.filter((l) => l.userId === 'u_anjali' && l.date === TODAY).reduce((n, l) => n + l.minutes, 0);
    const before = loggedToday();
    const known = new Set(tables().timeLogs.map((l) => l.id));
    expect(strip()).toHaveTextContent(`Logged today${fmtDuration(before)}`);

    await user.click(within(rowIn(sec, id)).getByRole('button', { name: `Log time on ${task(id).title}` }));
    const dialog = await screen.findByRole('dialog', { name: 'Log time' });
    // The time is asked for before anything is saved.
    await user.click(within(dialog).getByRole('button', { name: 'Log time' }));
    expect(await within(dialog).findByText('Enter the time spent, like 1h 30m.')).toBeInTheDocument();
    expect(loggedToday()).toBe(before);
    await user.type(within(dialog).getByLabelText(/Time spent/), '1h 30m');
    await user.type(within(dialog).getByLabelText(/Note/), 'Second layout');
    await user.click(within(dialog).getByRole('button', { name: 'Log time' }));
    expect(await screen.findByText(`Logged 1h 30m on ${task(id).title}`)).toBeInTheDocument();
    const added = tables().timeLogs.filter((l) => !known.has(l.id));
    expect(added.map((l) => [l.taskId, l.userId, l.minutes, l.date, l.note])).toEqual([[id, 'u_anjali', 90, TODAY, 'Second layout']]);
    await waitFor(() => expect(strip()).toHaveTextContent(`Logged today${fmtDuration(before + 90)}`));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Log time' })).not.toBeInTheDocument());
  });

  it('logs time by the clock: from and to, as long as the stretch between them', async () => {
    const { user } = await openApp(PAGE, 'u_anjali');
    const sec = await section('Carried over from earlier months');
    const id = idsIn(sec)[0];
    const known = new Set(tables().timeLogs.map((l) => l.id));
    await user.click(within(rowIn(sec, id)).getByRole('button', { name: `Log time on ${task(id).title}` }));
    const dialog = await screen.findByRole('dialog', { name: 'Log time' });
    // It opens on a length, as it always did; the other way is one click.
    expect(within(dialog).getByRole('radio', { name: 'Time spent' })).toBeChecked();
    await user.click(within(dialog).getByRole('radio', { name: 'From – to' }));
    expect(within(dialog).queryByLabelText(/Time spent/)).not.toBeInTheDocument();
    // Both times are asked for, and the end has to come after the start.
    await user.click(within(dialog).getByRole('button', { name: 'Log time' }));
    expect(await within(dialog).findByText('Enter when you started and when you stopped.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/From/), { target: { value: '10:30' } });
    fireEvent.change(within(dialog).getByLabelText(/^To/), { target: { value: '09:40' } });
    expect(await within(dialog).findByText('The time you stopped is after the time you started.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/From/), { target: { value: '09:40' } });
    fireEvent.change(within(dialog).getByLabelText(/^To/), { target: { value: '11:10' } });
    expect(await within(dialog).findByText('1h 30m in all')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Note/), 'First layout');
    await user.click(within(dialog).getByRole('button', { name: 'Log time' }));
    expect(await screen.findByText(`Logged 1h 30m on ${task(id).title}`)).toBeInTheDocument();
    const added = tables().timeLogs.filter((l) => !known.has(l.id));
    expect(added.map((l) => [l.taskId, l.minutes, l.date, l.note, l.spans])).toEqual([[id, 90, TODAY, 'First layout', [{ from: '09:40', to: '11:10' }]]]);
  });

  it('asks which task when opened from the page’s own button', async () => {
    const logs = tables().timeLogs.length;
    const { user } = await openApp(PAGE, 'u_anjali');
    await user.click(await screen.findByRole('button', { name: 'Log time' }));
    const dialog = await screen.findByRole('dialog', { name: 'Log time' });
    await user.click(within(dialog).getByRole('button', { name: 'Log time' }));
    expect(await within(dialog).findByText('Choose the task.')).toBeInTheDocument();
    expect(tables().timeLogs.length).toBe(logs);
  });
});

describe('capacity', () => {
  it('tells someone over capacity by how much, and moves the one piece that can wait', async () => {
    const s = myWork(viewOf('u_dev'), 'today').suggestion!;
    expect(s).toBeTruthy();
    const { user } = await openApp(PAGE, 'u_dev');
    await screen.findByRole('heading', { name: 'My work' });
    expect(strip()).toHaveTextContent('16h 15m of 7h');
    expect(strip()).toHaveTextContent('Over by 9h 15m');
    const meter = () => within(strip()).getByRole('meter', { name: 'Today’s load against capacity' });
    expect(meter()).toHaveAttribute('aria-valuetext', 'over capacity');
    expect(screen.getByText('You are 9h 15m over today.')).toBeInTheDocument();

    // The piece offered is his own, and is not due until after the day it would move to.
    const t = task(s.taskId);
    expect(stepAt(t, s.stageId)?.userId).toBe('u_dev');
    expect(t.dueOn >= s.toDay).toBe(true);
    expect(s.toDay).toBe('2026-12-03');
    const week = screen.getByRole('list', { name: 'This week, day by day' });
    const thursdayBefore = Number(within(week).getByRole('meter', { name: 'Load on Thu 3 Dec' }).getAttribute('aria-valuenow'));
    await user.click(screen.getByRole('button', { name: 'Move it to Thu 3' }));
    await waitFor(() => expect(stepAt(task(s.taskId), s.stageId)?.plannedOn).toBe('2026-12-03'));
    expect(await screen.findByText('Moved to Thu 3 Dec')).toBeInTheDocument();
    await waitFor(() => expect(meter()).toHaveAttribute('aria-valuenow', String(975 - s.minutes)));
    expect(within(week).getByRole('meter', { name: 'Load on Thu 3 Dec' })).toHaveAttribute('aria-valuenow', String(thursdayBefore + s.minutes));
    // The work kept its owner and its due date: only the day changed.
    expect(stepAt(task(s.taskId), s.stageId)?.userId).toBe('u_dev');
    expect(task(s.taskId).dueOn).toBe(t.dueOn);
  });

  it('measures a part-timer against their own hours', async () => {
    await openApp(PAGE, 'u_amal');
    await screen.findByRole('heading', { name: 'My work' });
    expect(strip()).toHaveTextContent('12h of 5h');
    expect(strip()).toHaveTextContent('Over by 7h');
    expect(screen.getByText('You are 7h over today.')).toBeInTheDocument();
    // The shoot he is on today is part of his day.
    expect(within(await section('Today')).getByText(/^Shoot · /)).toBeInTheDocument();
  });

  it('shows a day of leave as leave, with what is still planned on it', async () => {
    const v = viewOf('u_shaan');
    expect(capacityFor(v, v.member('u_shaan')!, TODAY)).toEqual({ minutes: 0, reason: 'leave' });
    const load = loadMap(v, 'u_shaan', TODAY, TODAY).get(TODAY)!;
    await openApp(PAGE, 'u_shaan');
    await screen.findByRole('heading', { name: 'My work' });
    expect(strip()).toHaveTextContent(`On leave · ${fmtDuration(load.minutes)} on the day`);
    expect(screen.getByText(`On leave today, with ${fmtDuration(load.openMinutes)} still to do.`)).toBeInTheDocument();
    const week = screen.getByRole('list', { name: 'This week, day by day' });
    const today = within(week).getByText(/· today/).closest('li') as HTMLElement;
    expect(today).toHaveTextContent('On leave');
    expect(within(today).getByRole('meter')).toHaveAttribute('aria-valuemax', '0');
  });

  it('halves the day on a half day of leave', async () => {
    const v = viewOf('u_kiran');
    expect(capacityFor(v, v.member('u_kiran')!, '2026-12-05')).toEqual({ minutes: 120, reason: 'half_leave' });
    await openApp(`${PAGE}?range=week`, 'u_kiran');
    const sat = await section('Sat 5 Dec');
    expect(sat).toHaveTextContent('Half day leave');
    expect(within(sat).getByRole('meter', { name: 'Load on Sat 5 Dec' })).toHaveAttribute('aria-valuemax', '120');
  });
});

describe('who sees what', () => {
  it('shows a team lead and an account manager their own work, not their team’s', async () => {
    for (const userId of ['u_meera', 'u_nihal']) {
      const v = viewOf(userId);
      // They can see tasks they have no step on …
      const others = v.tasks.filter((t) => !t.steps.some((s) => s.userId === userId));
      expect(others.length).toBeGreaterThan(0);
      await openApp(`${PAGE}?range=week`, userId);
      await section('Today');
      const shown = idsIn(document.body);
      expect(shown.length).toBeGreaterThan(0);
      // … and none of those is on this page.
      for (const id of shown) expect(task(id).steps.some((s) => s.userId === userId)).toBe(true);
      closeApp();
    }
  });

  it('lists steps planned for today that an earlier step still holds, apart from what can be acted on', async () => {
    await openApp(PAGE, 'u_nihal');
    const queued = await section('Planned for today, waiting on an earlier step');
    expect(idsIn(queued).length).toBeGreaterThan(0);
    for (const id of idsIn(queued)) {
      const t = task(id);
      expect(t.steps.some((s) => s.userId === 'u_nihal' && !s.doneAt)).toBe(true);
      expect(responsibleId(t, kindOf(t.stageId))).not.toBe('u_nihal');
    }
    expect(within(queued).queryByRole('button', { name: /^(Start|Approve|Send|Move|Mark)/ })).not.toBeInTheDocument();
    // What he sent to clients waits on them, with how long.
    const wait = await section('Waiting on someone else');
    expect(wait).toHaveTextContent(/sent, waiting on the client for \d+ days/);
  });

  it('refuses a seat with no project work', async () => {
    await openApp(PAGE, 'u_rahul');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Today' })).not.toBeInTheDocument();
  });

  it('says what “Handed to you today” would show when nothing was', async () => {
    const { user, url } = await openApp(`${PAGE}?only=new`, SEED.ownerUserId);
    expect(await screen.findByText('Nothing was handed to you today')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show all my work' }));
    await waitFor(() => expect(url()).toBe(PAGE));
    expect(await section('Today')).toBeInTheDocument();
  });
});

describe('every seat that can open it', () => {
  it('sorts each open task that is someone’s turn into exactly one section, for every member and range', () => {
    const members = tables().members.filter((m) => m.tenantId === SEED.reformTenantId && m.status === 'active');
    let checked = 0;
    for (const m of members) {
      const v = viewOf(m.userId);
      if (!v.can('tasks.view')) continue;
      for (const range of ['today', 'week', 'month'] as const) {
        const w = myWork(v, range);
        const turn = [...w.late, ...w.carried.flatMap((g) => g.rows), ...w.review, ...w.waiting, ...w.today, ...w.queued, ...w.days.flatMap((d) => d.rows)].filter((r): r is TaskRow => r.kind === 'task' && r.turn);
        const keys = turn.map((r) => r.key);
        expect(new Set(keys).size, `${m.userId} ${range}: no task twice`).toBe(keys.length);
        for (const r of turn) expect(responsibleId(r.info.task, r.info.kind), `${m.userId} ${range}`).toBe(m.userId);
        if (range === 'month') {
          // Everything that is theirs and falls inside the month is somewhere on the page.
          const lastDay = w.days.length ? w.days[w.days.length - 1].date : TODAY;
          const shown = new Set(turn.map((r) => r.info.task.id));
          for (const t of turnOf(m.userId)) {
            const step = kindOf(t.stageId) === 'todo' ? t.steps.find((s) => !s.doneAt) : stepAt(t, t.stageId);
            const day = step ? stepDay(step, t, TODAY) : t.dueOn;
            if (day <= lastDay || t.workMonth < THIS_MONTH || t.dueOn < TODAY) expect(shown.has(t.id), `${m.userId}: ${t.id} is shown`).toBe(true);
          }
        }
        // Today's sections never claim more than the load they are drawn from.
        const cell = w.todayCell;
        if (cell) expect(cell.minutes).toBe(loadMap(v, m.userId, TODAY, TODAY).get(TODAY)?.minutes ?? 0);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(30);
  });

  it('renders for one seat of each role that has project work', async () => {
    for (const userId of [SEED.ownerUserId, 'u_tara', 'u_faris', 'u_gokul', 'u_irene', 'u_neha']) {
      await openApp(`${PAGE}?range=month`, userId);
      expect(await screen.findByRole('heading', { name: 'My work' })).toBeInTheDocument();
      expect(screen.getByRole('group', { name: 'Today at a glance' })).toBeInTheDocument();
      expect(screen.queryByText(/went wrong/i)).not.toBeInTheDocument();
      closeApp();
    }
  });
});
