// @vitest-environment jsdom
/**
 * Projects in the real app: what a month shows (its own work, what was carried into it, and
 * a book that adds up), who sees and may do what, and each flow end to end — moving work on,
 * sending it back, client approval, dropping and restoring, adding a task.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { View } from '@/data';
import { archiveBoard, saveBoard, setHelpers } from '@/data/actions';
import { runJobs } from '@/data/jobs';
import { buildReform } from '@/data/reform';
import { initStore } from '@/data/store';
import { canEditTask } from '@/domain/access';
import { isWorkingDay, planFor } from '@/domain/plans';
import { isUnassigned, nextStage, stepAt } from '@/domain/tasks';
import type { StageKind, Task } from '@/domain/types';
import { addDays, dateOfTs, eachDay, fmtLong, monthEnd, monthKey, monthStart } from '@/lib/dates';
import { initials } from '@/lib/util';
import { closeApp, currentView, freshData, installDom, NOW, openApp, SEED, signInAs, tables, TODAY, type OpenApp } from '@/test/app';
import { agencyMonth } from '@/data/select';
import { boardCards, counters, emptyWords, KIND_NAME, KIND_ORDER, monthRows, notCreated, parseQuery, QUICK_STATES, SOON_DAYS, stageChoices, STATE_LABEL, visibleBoards } from './filter';
import { csvOf } from './TaskList';

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const FOUNDER = SEED.ownerUserId;
const REFORM = SEED.reformTenantId;
const LONG = { timeout: 8000 };

const taskNow = (id: string) => tables().tasks.find((t) => t.id === id)!;
const reformTasks = () => tables().tasks.filter((t) => t.tenantId === REFORM);
const open = (t: Task) => !t.completedAt && !t.cancelledAt;
const summary = () => screen.findByRole('region', { name: 'Month summary' }, LONG);
const region = (name: string | RegExp) => screen.findByRole('region', { name }, LONG);
const rowsIn = (el: HTMLElement) => within(el).queryAllByRole('row').slice(1);
const row = (id: string) => document.querySelector<HTMLElement>(`tr[data-task="${id}"]`);
const card = (id: string) => document.querySelector<HTMLElement>(`[data-task="${id}"]:not(tr)`);
const column = (stageId: string) => document.querySelector<HTMLElement>(`[data-stage="${stageId}"]`)!;
const drawer = (title: string | RegExp) => screen.findByRole('dialog', { name: typeof title === 'string' ? new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : title }, LONG);

/** A figure of the month summary, read off the page. */
function figure(box: HTMLElement, label: string): number {
  const el = within(box).getByRole('button', { name: new RegExp(`^${label}\\s*\\d+$`) });
  return Number(/(\d+)$/.exec(el.textContent ?? '')![1]);
}

/** The month's book worked out here from the stored tasks alone, to hold the page against. */
function facts(month: string, keep: (t: Task) => boolean = () => true) {
  const tz = tables().tenants.find((t) => t.id === REFORM)!.timezone;
  const day = (ts: string) => dateOfTs(ts, tz);
  const first = monthStart(month);
  const last = monthEnd(month);
  const all = reformTasks().filter(keep);
  const own = all.filter((t) => t.workMonth === month);
  const carried = all.filter((t) => t.workMonth < month && !(t.completedAt && day(t.completedAt) < first) && !(t.cancelledAt && day(t.cancelledAt) < first) && day(t.createdAt) <= last);
  const droppedIn = carried.filter((t) => t.cancelledAt && day(t.cancelledAt) <= last);
  const clearedIn = carried.filter((t) => !droppedIn.includes(t) && t.completedAt && day(t.completedAt) <= last);
  return {
    own,
    carried,
    planned: own.length,
    delivered: own.filter((t) => t.completedAt && !t.cancelledAt).length,
    deliveredLate: own.filter((t) => t.completedAt && !t.cancelledAt && day(t.completedAt) > last).length,
    open: own.filter(open).length,
    dropped: own.filter((t) => t.cancelledAt).length,
    carriedIn: carried.length,
    cleared: clearedIn.length,
    carriedDropped: droppedIn.length,
    stillOpen: carried.length - clearedIn.length - droppedIn.length,
  };
}

describe('a month, reconciled', () => {
  it('this month: its own work and what was carried in are listed apart, and the book adds up to the rows', async () => {
    const { user, url } = await openApp('/projects?view=list', FOUNDER);
    const box = await summary();
    const f = facts('2026-12');
    expect(f.planned).toBeGreaterThan(50);
    expect(f.carriedIn).toBeGreaterThan(5);
    expect(figure(box, 'Planned')).toBe(f.planned);
    expect(figure(box, 'Delivered')).toBe(f.delivered);
    expect(figure(box, 'Open')).toBe(f.open);
    expect(figure(box, 'Dropped')).toBe(f.dropped);
    expect(figure(box, 'Carried in')).toBe(f.carriedIn);
    expect(figure(box, 'Delivered') + figure(box, 'Open') + figure(box, 'Dropped')).toBe(figure(box, 'Planned'));
    expect(within(box).getByText(new RegExp(`Carried in from earlier months: ${f.carriedIn}\\. ${f.cleared} cleared in December, ${f.carriedDropped} dropped, ${f.stillOpen} still open\\.`))).toBeInTheDocument();

    const own = await region('December 2026: its own work');
    expect(within(own).getByText(`${f.planned} tasks`)).toBeInTheDocument();
    expect(rowsIn(own)).toHaveLength(25);
    const carried = await region('Carried in from earlier months');
    expect(within(carried).getByText(new RegExp(`^${f.carriedIn} tasks · open when December 2026 began`))).toBeInTheDocument();
    // Nothing is in both lists.
    expect(f.own.some((t) => f.carried.includes(t))).toBe(false);

    // A figure is a filter: the rows it leaves are the number it showed.
    await user.click(within(box).getByRole('button', { name: /^Dropped/ }));
    await waitFor(() => expect(url()).toBe('/projects?view=list&state=dropped'));
    const droppedRows = await region('Carried in from earlier months');
    await waitFor(() => expect(rowsIn(droppedRows)).toHaveLength(f.carriedDropped));
    for (const r of rowsIn(droppedRows)) expect(within(r).getByText('Dropped in December')).toBeInTheDocument();
    expect(within(await region('December 2026: its own work')).getByText(`${f.dropped} tasks · dropped only`)).toBeInTheDocument();
  });

  it('a past month reads as it ended: delivered, delivered late, dropped, and what it left open', async () => {
    await openApp('/projects?month=2026-11&view=list', FOUNDER);
    const box = await summary();
    const f = facts('2026-11');
    expect(f.deliveredLate).toBeGreaterThan(0);
    expect(f.open).toBeGreaterThan(0);
    expect(f.dropped).toBeGreaterThan(0);
    expect(figure(box, 'Planned')).toBe(f.planned);
    expect(figure(box, 'Delivered')).toBe(f.delivered);
    expect(figure(box, 'Open')).toBe(f.open);
    expect(figure(box, 'Dropped')).toBe(f.dropped);
    expect(f.delivered + f.open + f.dropped).toBe(f.planned);
    expect(within(box).getByText(new RegExp(`November 2026 ended with ${f.planned} planned: ${f.delivered} delivered \\(${f.deliveredLate} of them after the month ended\\), ${f.open} still open today, ${f.dropped} dropped\\.`))).toBeInTheDocument();
    // What November could not finish is December's carried-in work: the same tasks, counted once on each side.
    const dec = facts('2026-12');
    const leftOpen = f.own.filter((t) => dec.carried.includes(t)).length;
    expect(leftOpen).toBeGreaterThan(0);
    expect(within(box).getByText(new RegExp(`${leftOpen} of November’s own were still open when December 2026 began\\.`))).toBeInTheDocument();
    expect(within(box).getByText(new RegExp(`Carried in from earlier months: ${f.carriedIn}\\. ${f.cleared} cleared in November, ${f.carriedDropped} dropped, ${f.stillOpen} still open when it ended\\.`))).toBeInTheDocument();
  });

  it('a past month’s late delivery is shown as late, and its unfinished work says where it is now', async () => {
    await openApp('/projects?month=2026-11&state=done&view=list', FOUNDER);
    const f = facts('2026-11');
    const own = await region('November 2026: its own work');
    expect(within(own).getByText(`${f.delivered} tasks · done only`)).toBeInTheDocument();
    expect(within(own).getAllByText('Done after its month').length).toBeGreaterThan(0);
    closeApp();

    // October's leftovers, seen from November: one was still open when November ended.
    const stuck = facts('2026-11').carried.filter((t) => open(t));
    expect(stuck.length).toBeGreaterThan(0);
    await openApp('/projects?month=2026-11&state=carried&view=list', FOUNDER);
    const carried = await region('Carried in from earlier months');
    await waitFor(() => expect(row(stuck[0].id)).not.toBeNull());
    expect(within(row(stuck[0].id)!).getByText(/^Still open · \d+ days late$/)).toBeInTheDocument();
    expect(within(row(stuck[0].id)!).getByText('From October')).toBeInTheDocument();
    expect(within(carried).getAllByText('Cleared in November').length).toBeGreaterThan(0);
    expect(screen.queryByRole('region', { name: 'November 2026: its own work' })).not.toBeInTheDocument();
  });

  it('a future month shows what the plans promise and what would carry in, and creates nothing', async () => {
    const before = reformTasks().length;
    await openApp('/projects?month=2027-01&view=list', FOUNDER);
    const box = await summary();
    const f = facts('2027-01');
    expect(f.planned).toBe(0);
    const planned = figure(box, 'Planned');
    expect(planned).toBeGreaterThan(0);
    expect(within(box).getByText(new RegExp(`January 2027 has ${planned} planned: 0 delivered, 0 open, 0 dropped, ${planned} not created as tasks yet\\.`))).toBeInTheDocument();
    expect(within(box).getByText('Not created yet:')).toBeInTheDocument();
    const stillOpen = reformTasks().filter(open).length;
    expect(within(box).getByText(new RegExp(`${stillOpen} open tasks from earlier months will carry in unless finished first\\.`))).toBeInTheDocument();
    const carried = await region('Still open from earlier months');
    expect(within(carried).getByText(new RegExp(`^${stillOpen} tasks · these carry into January 2027`))).toBeInTheDocument();
    expect(reformTasks()).toHaveLength(before);
  });

  it('the client that is behind: last month’s unfinished work sits beside this month’s, each with its fate', async () => {
    await openApp('/projects?client=c_02&view=list', FOUNDER);
    const box = await summary();
    const f = facts('2026-12', (t) => t.clientId === 'c_02');
    expect(f.stillOpen).toBeGreaterThanOrEqual(5);
    expect(f.carriedDropped).toBeGreaterThan(0);
    expect(f.cleared).toBeGreaterThan(0);
    expect(figure(box, 'Planned')).toBe(f.planned);
    expect(figure(box, 'Open')).toBe(f.open);
    expect(figure(box, 'Carried in')).toBe(f.carriedIn);
    expect(within(box).getByText(new RegExp(`Carried in from earlier months: ${f.carriedIn}\\. ${f.cleared} cleared in December, ${f.carriedDropped} dropped, ${f.stillOpen} still open\\.`))).toBeInTheDocument();
    const carried = await region('Carried in from earlier months');
    expect(within(carried).getByText(new RegExp(`^${f.carriedIn} tasks`))).toBeInTheDocument();
    // One of them is from two months back, and says so.
    const oldest = f.carried.filter((t) => t.workMonth === '2026-10');
    expect(oldest.length).toBeGreaterThan(0);
    expect(within(carried).getAllByText('From October').length).toBe(oldest.length);
    // Every client row is this client's.
    for (const r of [...rowsIn(await region('December 2026: its own work')), ...rowsIn(carried)]) expect(taskNow(r.dataset.task!).clientId).toBe('c_02');
  });

  it('finishing carried work in December clears it there and leaves it November’s', async () => {
    const f = facts('2026-12', (t) => t.clientId === 'c_02');
    const target = f.carried.find((t) => open(t) && t.workMonth === '2026-11')!;
    const stages = currentViewAs(FOUNDER).stagesOf(target.boardId);
    const last = stages[stages.length - 1];
    const { user } = await openApp(`/projects?view=list&client=c_02&state=carried&q=${encodeURIComponent(target.title)}&board=${target.boardId}`, FOUNDER);
    await waitFor(() => expect(row(target.id)).not.toBeNull(), LONG);
    await user.click(within(row(target.id)!).getByRole('checkbox', { name: `Select ${target.title}` }));
    const bar = await screen.findByRole('region', { name: 'Selected tasks' });
    await user.click(within(bar).getByRole('button', { name: 'Move to stage' }));
    await user.click(await screen.findByRole('menuitem', { name: last.name }));
    await waitFor(() => expect(taskNow(target.id).completedAt).not.toBeNull());
    expect(taskNow(target.id).workMonth).toBe('2026-11');
    await waitFor(() => expect(within(row(target.id)!).getByText('Cleared in December')).toBeInTheDocument());
    const after = facts('2026-12', (t) => t.clientId === 'c_02');
    expect(after.cleared).toBe(f.cleared + 1);
    expect(after.stillOpen).toBe(f.stillOpen - 1);
    // November's own book now has it delivered, late.
    const nov = facts('2026-11', (t) => t.clientId === 'c_02');
    expect(nov.deliveredLate).toBe(facts('2026-11', (t) => t.clientId === 'c_02' && t.id !== target.id).deliveredLate + 1);
  });

  it('counts a saved view the way the page lists it', async () => {
    signInAs(FOUNDER);
    const v = currentView();
    for (const query of ['', 'month=2026-11', 'state=late', 'client=c_02&state=carried', 'owner=none', 'board=posters&state=open', 'origin=extra', 'q=reel']) {
      const params = new URLSearchParams(query);
      const m = monthRows(v, parseQuery(v, params));
      expect(counters['/projects'](v, params, '', '/projects'), query).toBe(m.own.length + m.carried.length);
    }
    const posters = v.activeBoards.find((b) => b.slug === 'posters')!;
    const onBoard = monthRows(v, parseQuery(v, new URLSearchParams(), posters.id));
    expect(counters['/projects/board/*'](v, new URLSearchParams(), '', '/projects/board/posters')).toBe(boardCards(onBoard).length);
    expect(counters['/projects/board/*'](v, new URLSearchParams('view=list'), '', '/projects/board/posters')).toBe(onBoard.own.length + onBoard.carried.length);
    expect(counters['/projects/board/*'](v, new URLSearchParams(), '', '/projects/board/nope')).toBe(0);
    // The spreadsheet holds the same rows, each labelled by which list it is in.
    const all = monthRows(v, parseQuery(v, new URLSearchParams('client=c_02')));
    const lines = csvOf(v, all).split('\r\n');
    expect(lines).toHaveLength(1 + all.own.length + all.carried.length);
    expect(lines.filter((l) => l.includes('Carried in'))).toHaveLength(all.carried.length);
  });
});

function currentViewAs(userId: string) {
  signInAs(userId);
  return currentView();
}

/** The boards across the top of both board pages: all of them together first, then each board this person sees. */
const tabLinks = () => within(screen.getByRole('navigation', { name: 'Boards' })).getAllByRole('link');
const tabIds = (): string[] => tabLinks().map((a) => a.dataset.board!);
const tab = (id: string) => tabLinks().find((a) => a.dataset.board === id)!;
/** The names of the boards the tabs offer, apart from all of them together. */
const everyBoardOnTabs = (): string[] =>
  tabIds()
    .filter((id) => id !== 'all')
    .map((id) => tables().boards.find((b) => b.id === id)!.name)
    .sort();

describe('who sees what', () => {
  it('a designer sees her boards’ work, may move only her own, and is offered no assigning, dropping or adding', async () => {
    const { user } = await openApp('/projects?view=list', 'u_anjali');
    const box = await summary();
    const v = currentView();
    expect(v.tasks.length).toBeLessThan(reformTasks().length);
    expect(figure(box, 'Planned')).toBe(v.tasks.filter((t) => t.workMonth === '2026-12').length);
    expect(screen.queryByRole('button', { name: 'New task' })).not.toBeInTheDocument();
    expect(everyBoardOnTabs()).toEqual(['Design', 'Posters']);
    // Only her own rows can be picked, and the bar offers moving and nothing else.
    const own = await region('December 2026: its own work');
    const shown = rowsIn(own).map((r) => taskNow(r.dataset.task!));
    expect(shown.length).toBeGreaterThan(0);
    for (const t of shown) expect(!!within(row(t.id)!).queryByRole('checkbox'), t.title).toBe(open(t) && canEditTask(v.access, t));
    const mine = shown.find((t) => open(t) && canEditTask(v.access, t))!;
    await user.click(within(row(mine.id)!).getByRole('checkbox'));
    const bar = await screen.findByRole('region', { name: 'Selected tasks' });
    expect(within(bar).getByRole('button', { name: 'Move to stage' })).toBeInTheDocument();
    expect(within(bar).queryByRole('button', { name: 'Reassign' })).not.toBeInTheDocument();
    expect(within(bar).queryByRole('button', { name: 'Drop' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export these tasks as a spreadsheet' })).not.toBeInTheDocument();
  });

  it('the founder is offered all of it', async () => {
    const { user } = await openApp('/projects?view=list', FOUNDER);
    const own = await region('December 2026: its own work');
    expect(screen.getByRole('button', { name: 'New task' })).toBeInTheDocument();
    expect(everyBoardOnTabs()).toEqual(currentView().activeBoards.map((b) => b.name).sort());
    const first = rowsIn(own).find((r) => within(r).queryByRole('checkbox'))!;
    await user.click(within(first).getByRole('checkbox'));
    const bar = await screen.findByRole('region', { name: 'Selected tasks' });
    for (const name of ['Move to stage', 'Reassign', 'Drop']) expect(within(bar).getByRole('button', { name })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export these tasks as a spreadsheet' })).toBeInTheDocument();
  });

  it('refuses the pages to a role without tasks', async () => {
    await openApp('/projects', 'u_rahul');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    closeApp();
    await openApp('/projects/calendar', 'u_divya');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
  });

  it('refuses a board the person has no work on, and says so for a board that is gone or archived', async () => {
    await openApp('/projects/board/video', 'u_gokul');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    expect(document.querySelector('[data-task]')).toBeNull();
    closeApp();

    await openApp('/projects/board/no-such-board', 'u_gokul');
    expect(await screen.findByText('There is no board at this address')).toBeInTheDocument();
    closeApp();

    signInAs(FOUNDER);
    const made = await saveBoard({ name: 'Print room', color: '#3B82C4', tint: '#E3EEF8', template: 'basic' });
    await archiveBoard(made.id, true);
    await openApp(`/projects/board/${made.slug}`, FOUNDER);
    expect(await screen.findByText('Print room was archived')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to all boards' })).toHaveAttribute('href', '/projects');
  });

  it('a task outside a person’s view says only that it is not available', async () => {
    signInAs('u_gokul');
    const mine = new Set(currentView().tasks.map((t) => t.id));
    const hidden = reformTasks().find((t) => !mine.has(t.id) && /Festival|Landing|Menu|Brand/.test(t.title)) ?? reformTasks().find((t) => !mine.has(t.id))!;
    await openApp(`/projects?task=${hidden.id}`, 'u_gokul');
    expect(await screen.findByText('This task is not available to you', undefined, LONG)).toBeInTheDocument();
    const panel = screen.getByRole('dialog', { name: 'Task' });
    expect(within(panel).queryByText(hidden.title)).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /Move to/ })).not.toBeInTheDocument();
    // Another workspace's person gets the same answer.
    closeApp();
    await openApp(`/projects?task=${hidden.id}`, SEED.secondOwnerUserId, SEED.secondTenantId);
    expect(await screen.findByText('This task is not available to you', undefined, LONG)).toBeInTheDocument();
  });
});


// ---------------------------------------------------------------- flows

/** Sign in as someone and pick a task from what they see. */
function pick(userId: string, want: (v: View, t: Task) => boolean): { v: View; task: Task } {
  const v = currentViewAs(userId);
  const task = v.tasks.find((t) => want(v, t));
  if (!task) throw new Error(`the sample data has no such task for ${userId}`);
  return { v, task };
}
const inDecember = (t: Task) => t.workMonth === '2026-12' && open(t);
const noticesFor = (userId: string, taskId: string) => tables().notifications.filter((n) => n.userId === userId && n.link === `/projects?task=${taskId}`);
const eventsOf = (taskId: string) => tables().taskEvents.filter((e) => e.taskId === taskId);

/** Give the board's columns and one card a place on the page, which jsdom does not. */
function layOut(stageIds: string[], cardEl: HTMLElement, cardStageId: string): void {
  const place = (el: Element, left: number, top: number, width: number, height: number) => {
    el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  };
  stageIds.forEach((id, i) => place(column(id), i * 300, 0, 280, 600));
  place(cardEl, stageIds.indexOf(cardStageId) * 300 + 10, 60, 260, 90);
}

/** A pointer drag of a card onto a column, as @dnd-kit sees one. */
function drag(cardEl: HTMLElement, to: HTMLElement): void {
  const a = cardEl.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const base = { isPrimary: true, button: 0, pointerId: 1, pointerType: 'mouse' };
  const from = { clientX: a.left + 20, clientY: a.top + 20 };
  const over = { clientX: b.left + b.width / 2, clientY: b.top + 120 };
  fireEvent.pointerDown(cardEl, { ...base, ...from });
  fireEvent.pointerMove(document, { ...base, clientX: from.clientX + 12, clientY: from.clientY });
  fireEvent.pointerMove(document, { ...base, ...over });
  fireEvent.pointerMove(document, { ...base, clientX: over.clientX + 2, clientY: over.clientY });
  fireEvent.pointerUp(document, { ...base, ...over });
}

describe('moving work on', () => {
  it('“Move to” in the drawer hands the task to the next stage’s owner and tells them', async () => {
    const { v, task } = pick('u_anjali', (x, t) => t.boardId === 'b_posters' && inDecember(t) && x.kindOf(t.stageId) === 'active' && stepAt(t, t.stageId)?.userId === 'u_anjali');
    const next = nextStage(task, v.stagesOf(task.boardId))!;
    const reviewer = stepAt(task, next.id)!.userId!;
    expect(reviewer).not.toBe('u_anjali');
    const movesTo = (stageId: string) => eventsOf(task.id).filter((e) => e.kind === 'stage' && e.toStageId === stageId && e.actorId === 'u_anjali').length;
    const movedBefore = movesTo(next.id);
    const { user, url } = await openApp('/projects/board/posters', 'u_anjali');
    await waitFor(() => expect(card(task.id)).not.toBeNull(), LONG);
    expect(column(task.stageId).contains(card(task.id))).toBe(true);
    await user.click(card(task.id)!);
    await waitFor(() => expect(url()).toContain(`task=${task.id}`));
    const panel = await drawer(task.title);
    expect(within(panel).getByRole('listitem', { current: 'step' })).toHaveTextContent(v.stage(task.stageId)!.name);
    await user.click(within(panel).getByRole('button', { name: `Move to ${next.name}` }));
    await waitFor(() => expect(taskNow(task.id).stageId).toBe(next.id));
    const after = taskNow(task.id);
    expect(stepAt(after, task.stageId)!.doneAt).not.toBeNull();
    expect(after.workMonth).toBe(task.workMonth);
    const told = noticesFor(reviewer, task.id).filter((n) => n.type === 'handoff');
    expect(told).toHaveLength(1);
    expect(told[0].title).toBe(`Your turn: ${task.title}`);
    expect(noticesFor('u_anjali', task.id).filter((n) => n.type === 'handoff')).toHaveLength(0);
    await waitFor(() => expect(column(next.id).contains(card(task.id))).toBe(true));
    await waitFor(() => expect(within(panel).getByRole('listitem', { current: 'step' })).toHaveTextContent(next.name));
    // The finished step is marked done in the stepper, and the history says who moved it.
    await user.click(within(panel).getByRole('tab', { name: 'History' }));
    expect(movesTo(next.id)).toBe(movedBefore + 1);
    expect(await within(panel).findAllByText(new RegExp(`→ ${next.name}`))).not.toHaveLength(0);
  });

  it('moving back from review asks whether changes are needed, and will not go without saying what', async () => {
    const { v, task } = pick('u_sneha', (x, t) => t.boardId === 'b_posters' && inDecember(t) && x.kindOf(t.stageId) === 'review' && stepAt(t, t.stageId)?.userId === 'u_sneha');
    const stages = v.stagesOf(task.boardId);
    const making = stages.find((s) => s.main)!;
    const maker = stepAt(task, making.id)!.userId!;
    const { user } = await openApp('/projects/board/posters', 'u_sneha');
    await waitFor(() => expect(card(task.id)).not.toBeNull(), LONG);
    await user.click(within(card(task.id)!).getByRole('button', { name: 'Move to another stage' }));
    await user.click(await screen.findByRole('menuitem', { name: making.name }));
    const ask = await screen.findByRole('dialog', { name: 'Send this back?' });
    await user.click(within(ask).getByRole('button', { name: 'Send back' }));
    expect(await within(ask).findByText('Say what needs to change.')).toBeInTheDocument();
    expect(taskNow(task.id).stageId).toBe(task.stageId);
    await user.type(within(ask).getByLabelText(/What needs to change/), 'The offer price is wrong');
    await user.click(within(ask).getByRole('button', { name: 'Send back' }));
    await waitFor(() => expect(taskNow(task.id).stageId).toBe(making.id));
    const after = taskNow(task.id);
    expect(after.changesRequested).toBe(true);
    expect(stepAt(after, making.id)!.doneAt).toBeNull();
    const asked = eventsOf(task.id).filter((e) => e.kind === 'review');
    expect(asked).toHaveLength(1);
    expect(asked[0].text).toContain('The offer price is wrong');
    const told = noticesFor(maker, task.id).filter((n) => n.type === 'review');
    expect(told.map((n) => n.title)).toEqual([`Changes asked for: ${task.title}`]);
    expect(tables().taskComments.some((c) => c.taskId === task.id && c.body === 'The offer price is wrong')).toBe(true);
    await waitFor(() => expect(within(card(task.id)!).getByText('Changes asked for')).toBeInTheDocument());
    expect(column(making.id).contains(card(task.id))).toBe(true);
  });

  it('a dragged card moves when the person may move it, and comes back with the refusal when they may not', async () => {
    const { v, task: mine } = pick('u_anjali', (x, t) => t.boardId === 'b_posters' && inDecember(t) && x.kindOf(t.stageId) === 'active' && stepAt(t, t.stageId)?.userId === 'u_anjali');
    const theirs = v.tasks.find((t) => t.boardId === 'b_posters' && inDecember(t) && v.kindOf(t.stageId) === 'active' && !canEditTask(v.access, t))!;
    expect(theirs).toBeTruthy();
    const stages = v.stagesOf('b_posters');
    const review = stages.find((s) => s.kind === 'review')!;
    await openApp('/projects/board/posters', 'u_anjali');
    await waitFor(() => expect(card(theirs.id)).not.toBeNull(), LONG);
    // Someone else's card has no move menu, and a drag of it is refused by the action.
    expect(within(card(theirs.id)!).queryByRole('button', { name: 'Move to another stage' })).not.toBeInTheDocument();
    layOut(stages.map((s) => s.id), card(theirs.id)!, theirs.stageId);
    drag(card(theirs.id)!, column(review.id));
    expect(await screen.findByText('You do not have access to do that.')).toBeInTheDocument();
    expect(taskNow(theirs.id).stageId).toBe(theirs.stageId);
    expect(column(theirs.stageId).contains(card(theirs.id))).toBe(true);
    expect(eventsOf(theirs.id).filter((e) => e.kind === 'stage' && e.toStageId === review.id)).toHaveLength(0);

    // Her own card goes where it is dropped.
    layOut(stages.map((s) => s.id), card(mine.id)!, mine.stageId);
    drag(card(mine.id)!, column(review.id));
    await waitFor(() => expect(taskNow(mine.id).stageId).toBe(review.id));
    await waitFor(() => expect(column(review.id).contains(card(mine.id))).toBe(true));
  });

  it('a lead reassigns a stage from the drawer, keeps the old owner as a helper, and both are told', async () => {
    const { v, task } = pick('u_meera', (x, t) => t.boardId === 'b_posters' && inDecember(t) && x.kindOf(t.stageId) === 'todo' && !!t.steps[0]?.userId && t.helperIds.length === 0);
    const stage = v.stage(task.steps[0].stageId)!;
    const was = task.steps[0].userId!;
    const to = v.activeMembers.find((m) => m.boardIds.includes('b_posters') && m.userId !== was && m.userId !== 'u_meera' && !task.steps.some((s) => s.userId === m.userId))!;
    const { user } = await openApp(`/projects?task=${task.id}`, 'u_meera');
    const panel = await drawer(task.title);
    await user.click(within(panel).getByRole('checkbox', { name: 'Keep whoever is replaced as a helper' }));
    await user.click(within(panel).getByRole('combobox', { name: `Who does ${stage.name}` }));
    await user.click(await screen.findByRole('option', { name: new RegExp(v.name(to.userId)) }));
    await waitFor(() => expect(stepAt(taskNow(task.id), stage.id)!.userId).toBe(to.userId));
    expect(taskNow(task.id).helperIds).toEqual([was]);
    expect(noticesFor(to.userId, task.id).map((n) => n.title)).toContain(`Assigned to you: ${task.title}`);
    expect(noticesFor(was, task.id).map((n) => n.title)).toContain(`Taken off your list: ${task.title}`);
    // A designer on the same task is shown names, not pickers.
    closeApp();
    await openApp(`/projects?task=${task.id}`, to.userId);
    const theirs = await drawer(task.title);
    expect(within(theirs).queryByRole('combobox', { name: `Who does ${stage.name}` })).not.toBeInTheDocument();
    expect(within(theirs).queryByRole('checkbox', { name: 'Keep whoever is replaced as a helper' })).not.toBeInTheDocument();
    expect(within(theirs).getByRole('button', { name: /^Move to/ })).toBeInTheDocument();
  });
});

describe('client approval', () => {
  it('moving a card to the client stage offers to send it; the answer is recorded and sends it back with what they said', async () => {
    const { v, task } = pick('u_nihal', (x, t) => t.boardId === 'b_posters' && inDecember(t) && x.kindOf(t.stageId) === 'review' && !!t.clientId && x.access.managed.has(t.clientId));
    const stages = v.stagesOf(task.boardId);
    const clientStage = stages.find((s) => s.kind === 'client')!;
    const making = stages.find((s) => s.main)!;
    const maker = stepAt(task, making.id)!.userId!;
    const before = tables().approvals.filter((a) => a.taskId === task.id).length;
    const { user } = await openApp('/projects/board/posters', 'u_nihal');
    await waitFor(() => expect(card(task.id)).not.toBeNull(), LONG);
    await user.click(within(card(task.id)!).getByRole('button', { name: 'Move to another stage' }));
    await user.click(await screen.findByRole('menuitem', { name: clientStage.name }));
    const ask = await screen.findByRole('dialog', { name: 'Send it to the client for approval?' });
    expect(taskNow(task.id).stageId).toBe(task.stageId);
    await user.click(within(ask).getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(taskNow(task.id).stageId).toBe(clientStage.id));
    const rounds = () => tables().approvals.filter((a) => a.taskId === task.id);
    expect(rounds()).toHaveLength(before + 1);
    const sent = rounds().find((a) => !a.decidedAt)!;
    expect(sent.sentBy).toBe('u_nihal');
    expect(sent.round).toBe(before + 1);

    await user.click(card(task.id)!);
    const panel = await drawer(task.title);
    await user.click(within(panel).getByRole('tab', { name: /Approval/ }));
    expect(await within(panel).findByText(new RegExp(`^Round ${sent.round} is with `))).toBeInTheDocument();
    expect(within(panel).getByLabelText('The client’s link')).toHaveValue(`${window.location.origin}/a/${sent.token}`);
    // Changes need a name and what is wanted.
    await user.click(within(panel).getByRole('button', { name: 'They want changes' }));
    expect(await within(panel).findByText('Say who at the client decided.')).toBeInTheDocument();
    await user.type(within(panel).getByLabelText(/Who at the client/), 'Their marketing head');
    await user.click(within(panel).getByRole('button', { name: 'They want changes' }));
    expect(await within(panel).findByText('Write down what the client wants changed.')).toBeInTheDocument();
    expect(rounds().find((a) => a.id === sent.id)!.decidedAt).toBeNull();
    await user.type(within(panel).getByLabelText('What they said'), 'Make the logo larger');
    await user.click(within(panel).getByRole('button', { name: 'They want changes' }));
    await waitFor(() => expect(rounds().find((a) => a.id === sent.id)!.decision).toBe('changes'));
    const decided = rounds().find((a) => a.id === sent.id)!;
    expect(decided.recordedBy).toBe('u_nihal');
    expect(decided.decidedByName).toBe('Their marketing head');
    expect(taskNow(task.id).stageId).toBe(making.id);
    expect(taskNow(task.id).changesRequested).toBe(true);
    expect(noticesFor(maker, task.id).some((n) => n.type === 'review' && n.title === `Changes asked for: ${task.title}`)).toBe(true);
    expect((await within(panel).findAllByText('Changes asked for')).length).toBeGreaterThan(0);
  });

  it('an approval recorded on the client’s word finishes the round and moves the work on', async () => {
    const { v, task } = pick('u_nihal', (x, t) => inDecember(t) && x.kindOf(t.stageId) === 'client' && !!t.clientId && x.access.managed.has(t.clientId) && x.approvals.some((a) => a.taskId === t.id && !a.decidedAt));
    const next = nextStage(task, v.stagesOf(task.boardId))!;
    const openRound = v.approvals.find((a) => a.taskId === task.id && !a.decidedAt)!;
    const { user } = await openApp(`/projects?task=${task.id}`, 'u_nihal');
    const panel = await drawer(task.title);
    await user.click(within(panel).getByRole('tab', { name: /Approval/ }));
    await user.type(await within(panel).findByLabelText(/Who at the client/), 'The owner');
    await user.click(within(panel).getByRole('button', { name: 'They approved it' }));
    await waitFor(() => expect(tables().approvals.find((a) => a.id === openRound.id)!.decision).toBe('approved'));
    expect(tables().approvals.find((a) => a.id === openRound.id)!.recordedBy).toBe('u_nihal');
    expect(taskNow(task.id).stageId).toBe(next.id);
    expect(await within(panel).findByText('Approved')).toBeInTheDocument();
  });

  it('someone who may not run approvals sees the rounds and none of the controls', async () => {
    const { task } = pick('u_anjali', (x, t) => !!t.clientId && x.approvals.some((a) => a.taskId === t.id) && t.steps.some((s) => s.userId === 'u_anjali') && open(t));
    const { user } = await openApp(`/projects?task=${task.id}`, 'u_anjali');
    const panel = await drawer(task.title);
    await user.click(within(panel).getByRole('tab', { name: /Approval/ }));
    expect(await within(panel).findByText('Rounds')).toBeInTheDocument();
    expect(within(panel).queryByLabelText('The client’s link')).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /^Send (for approval|again|another round)$/ })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'They approved it' })).not.toBeInTheDocument();
  });
});

describe('the task drawer', () => {
  it('drops a task with a reason and brings it back, for someone who may; a designer is not offered it', async () => {
    const { task } = pick(FOUNDER, (_x, t) => inDecember(t) && t.origin === 'plan');
    const { user } = await openApp(`/projects?task=${task.id}`, FOUNDER);
    const panel = await drawer(task.title);
    await user.click(within(panel).getByRole('button', { name: 'More for this task' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Drop this task' }));
    const why = await screen.findByRole('dialog', { name: 'Drop this task?' });
    await user.click(within(why).getByRole('button', { name: 'Drop task' }));
    expect(taskNow(task.id).cancelledAt).toBeNull();
    await user.type(within(why).getByLabelText(/Why/), 'The client cancelled the campaign');
    await user.click(within(why).getByRole('button', { name: 'Drop task' }));
    await waitFor(() => expect(taskNow(task.id).cancelledAt).not.toBeNull());
    expect(taskNow(task.id).cancelReason).toBe('The client cancelled the campaign');
    expect(taskNow(task.id).workMonth).toBe(task.workMonth);
    expect(await within(panel).findByText('The client cancelled the campaign')).toBeInTheDocument();
    // Dropped work cannot be moved or edited until it is back.
    expect(within(panel).queryByRole('button', { name: /^Move to/ })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();
    // It stays in its month's book, as dropped.
    expect(facts('2026-12').dropped).toBeGreaterThan(0);
    await user.click(within(panel).getByRole('button', { name: 'Bring it back' }));
    await waitFor(() => expect(taskNow(task.id).cancelledAt).toBeNull());
    expect(eventsOf(task.id).map((e) => e.kind).slice(-2)).toEqual(['cancelled', 'restored']);
    expect(await within(panel).findByRole('button', { name: /^Move to/ })).toBeInTheDocument();
    closeApp();

    const own = pick('u_anjali', (x, t) => inDecember(t) && canEditTask(x.access, t)).task;
    const second = await openApp(`/projects?task=${own.id}`, 'u_anjali');
    const hers = await drawer(own.title);
    await second.user.click(within(hers).getByRole('button', { name: 'More for this task' }));
    expect(await screen.findByRole('menuitem', { name: 'Copy a link to this task' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Drop this task' })).not.toBeInTheDocument();
  });

  it('a designer works her own task: renames it, ticks a checklist, comments, logs time; a planned date is not hers to move', async () => {
    const { task } = pick('u_anjali', (x, t) => t.boardId === 'b_posters' && inDecember(t) && t.origin === 'plan' && x.kindOf(t.stageId) === 'active' && stepAt(t, t.stageId)?.userId === 'u_anjali');
    const others = task.steps.map((s) => s.userId).filter((id): id is string => !!id && id !== 'u_anjali');
    const { user } = await openApp(`/projects?task=${task.id}`, 'u_anjali');
    const panel = await drawer(task.title);
    expect(within(panel).getByLabelText('Due date')).toBeDisabled();
    expect(within(panel).getByText(/a lead or the account manager moves a planned date/)).toBeInTheDocument();
    expect(within(panel).getByLabelText('Counts toward')).toHaveValue('December 2026');

    await user.click(within(panel).getByRole('button', { name: 'Rename' }));
    const box = within(panel).getByRole('textbox', { name: 'Task title' });
    await user.clear(box);
    await user.type(box, 'Poster for the weekend offer{Enter}');
    await waitFor(() => expect(taskNow(task.id).title).toBe('Poster for the weekend offer'));

    await user.type(within(panel).getByRole('textbox', { name: 'Add a checklist item' }), 'Check the price{Enter}');
    await waitFor(() => expect(taskNow(task.id).checklist.map((c) => c.text)).toContain('Check the price'));
    await user.click(await within(panel).findByRole('checkbox', { name: 'Check the price' }));
    await waitFor(() => expect(taskNow(task.id).checklist.find((c) => c.text === 'Check the price')!.done).toBe(true));
    expect(within(panel).getByText(/Checklist · \d+ of \d+ done/)).toBeInTheDocument();

    await user.click(within(panel).getByRole('tab', { name: /Comments/ }));
    await user.type(within(panel).getByRole('textbox', { name: 'Write a comment' }), 'First draft is in the folder');
    await user.click(within(panel).getByRole('button', { name: 'Comment' }));
    await waitFor(() => expect(tables().taskComments.some((c) => c.taskId === task.id && c.authorId === 'u_anjali' && c.body === 'First draft is in the folder')).toBe(true));
    for (const id of others) expect(noticesFor(id, task.id).some((n) => n.type === 'mention'), id).toBe(true);
    expect(await within(panel).findByText('First draft is in the folder')).toBeInTheDocument();

    await user.click(within(panel).getByRole('tab', { name: 'Time' }));
    await user.type(within(panel).getByLabelText('Time spent'), '45m{Enter}');
    await user.click(within(panel).getByRole('button', { name: 'Log time' }));
    await waitFor(() => expect(tables().timeLogs.filter((l) => l.taskId === task.id && l.userId === 'u_anjali' && l.minutes === 45)).toHaveLength(1));
    await user.click(await within(panel).findByRole('button', { name: 'Remove your 45m entry' }));
    await waitFor(() => expect(tables().timeLogs.filter((l) => l.taskId === task.id && l.userId === 'u_anjali' && l.minutes === 45)).toHaveLength(0));

    await user.click(within(panel).getByRole('tab', { name: 'History' }));
    expect(await within(panel).findByText('Details edited')).toBeInTheDocument();
  });

  it('a lead moves a due date: it is counted, the reason is kept, and the work month stays', async () => {
    const { task } = pick(FOUNDER, (x, t) => inDecember(t) && t.origin === 'plan' && t.dueOn < '2026-12-20' && t.dueOn > '2026-12-03' && x.kindOf(t.stageId) === 'todo');
    const { user } = await openApp(`/projects?task=${task.id}`, FOUNDER);
    const panel = await drawer(task.title);
    expect(within(panel).getByText('Never moved')).toBeInTheDocument();
    await user.click(within(panel).getByLabelText('Due date'));
    await user.click(await waitFor(() => document.querySelector<HTMLElement>('button[data-date="2026-12-30"]')!));
    const why = await screen.findByRole('dialog', { name: 'Move the due date to 30 Dec 2026?' });
    await user.type(within(why).getByLabelText(/Why/), 'Client asked for more time');
    await user.click(within(why).getByRole('button', { name: 'Move the date' }));
    await waitFor(() => expect(taskNow(task.id).dueOn).toBe('2026-12-30'));
    expect(taskNow(task.id).dueMoves).toBe(1);
    expect(taskNow(task.id).workMonth).toBe('2026-12');
    expect(await within(panel).findByText('Moved 1 time')).toBeInTheDocument();
    await user.click(within(panel).getByRole('tab', { name: 'History' }));
    expect(await within(panel).findByText(/Due date .+ → 30 Dec 2026 · Client asked for more time/)).toBeInTheDocument();
  });

  it('shows what an extra is worth only to someone who may see client money', async () => {
    const extra = reformTasks().find((t) => t.origin === 'extra' && t.steps.some((s) => s.userId === 'u_anjali'))!;
    expect(extra.extra!.amount).toBeGreaterThan(0);
    await openApp(`/projects?task=${extra.id}`, 'u_anjali');
    const hers = await drawer(extra.title);
    expect(within(hers).getAllByText('Extra').length).toBeGreaterThan(0);
    expect(within(hers).queryByRole('region', { name: 'Extra' })).not.toBeInTheDocument();
    expect(within(hers).queryByLabelText('Worth')).not.toBeInTheDocument();
    closeApp();
    await openApp(`/projects?task=${extra.id}`, FOUNDER);
    const theirs = await drawer(extra.title);
    expect(within(theirs).getByLabelText('Worth')).toBeInTheDocument();
  });
});

describe('the rest of the drawer', () => {
  it('a lead plans the day for a stage and adds a helper, who is told', async () => {
    const { v, task } = pick('u_meera', (x, t) => t.boardId === 'b_posters' && inDecember(t) && x.kindOf(t.stageId) === 'todo' && t.helperIds.length === 0 && !!t.steps[0]?.plannedOn?.startsWith('2026-12') && !t.steps[0].doneAt);
    const day = eachDay('2026-12-03', '2026-12-31').find((d) => isWorkingDay(d, v.cal) && d !== task.steps[0].plannedOn)!;
    const helper = v.activeMembers.find((m) => m.userId !== 'u_meera' && !task.steps.some((st) => st.userId === m.userId))!;
    const { user } = await openApp(`/projects?task=${task.id}`, 'u_meera');
    const panel = await drawer(task.title);
    const stagesBox = within(panel).getByRole('region', { name: 'Stages' });
    await user.click(within(stagesBox).getAllByRole('button', { name: /^Day/ })[0]);
    await user.click(
      await waitFor(() => {
        const el = document.querySelector<HTMLElement>(`button[data-date="${day}"]`);
        if (!el) throw new Error('the day is not on the calendar yet');
        return el;
      }),
    );
    await waitFor(() => expect(taskNow(task.id).steps[0].plannedOn).toBe(day));
    expect(taskNow(task.id).dueOn).toBe(task.dueOn);
    expect(taskNow(task.id).workMonth).toBe(task.workMonth);

    await user.click(within(panel).getByLabelText('Helpers'));
    await user.click(await screen.findByRole('option', { name: new RegExp(v.name(helper.userId)) }));
    await waitFor(() => expect(taskNow(task.id).helperIds).toEqual([helper.userId]));
    expect(noticesFor(helper.userId, task.id).map((n) => n.title)).toContain(`You are helping on: ${task.title}`);
  });

  it('a PR executive records where a story ran and links the clipping', async () => {
    const { task } = pick('u_irene', (x, t) => t.boardId === 'b_pr' && open(t) && !!t.pr && canEditTask(x.access, t));
    const { user } = await openApp(`/projects?task=${task.id}`, 'u_irene');
    const panel = await drawer(task.title);
    const pr = within(panel).getByRole('region', { name: 'PR' });
    const paper = within(pr).getByLabelText('Publication');
    await user.clear(paper);
    await user.type(paper, 'A weekly business paper{Enter}');
    await waitFor(() => expect(taskNow(task.id).pr!.publication).toBe('A weekly business paper'));
    expect(taskNow(task.id).pr!.journalist).toBe(task.pr!.journalist);

    await user.click(within(panel).getByRole('tab', { name: /Files/ }));
    const before = tables().fileLinks.filter((f) => f.taskId === task.id).length;
    await user.click(await within(panel).findByRole('button', { name: 'Add link' }));
    expect(await within(panel).findByText('Give the file a name.')).toBeInTheDocument();
    expect(tables().fileLinks.filter((f) => f.taskId === task.id)).toHaveLength(before);
    await user.type(within(panel).getByLabelText('Name'), 'Clipping');
    await user.type(within(panel).getByLabelText('Link'), 'https://example.com/clipping.pdf');
    await user.click(within(panel).getByRole('button', { name: 'Add link' }));
    await waitFor(() => expect(tables().fileLinks.filter((f) => f.taskId === task.id && f.name === 'Clipping' && f.addedBy === 'u_irene')).toHaveLength(1));
    await user.click(await within(panel).findByRole('button', { name: 'Remove the link to Clipping' }));
    await waitFor(() => expect(tables().fileLinks.filter((f) => f.taskId === task.id && f.name === 'Clipping')).toHaveLength(0));
  });

  it('shows the PR fields as words to someone who may not edit them', async () => {
    const { task } = pick(FOUNDER, (_x, t) => t.boardId === 'b_pr' && open(t) && !!t.pr);
    // Whoever in the workspace sees this task without the PR permission.
    const viewer = tables()
      .members.filter((m) => m.tenantId === REFORM && m.status === 'active')
      .map((m) => m.userId)
      .find((id) => {
        const v = currentViewAs(id);
        return v.tasks.some((t) => t.id === task.id) && !v.can('pr.edit');
      });
    expect(viewer, 'the sample data has someone who sees PR work without running the tracker').toBeTruthy();
    await openApp(`/projects?task=${task.id}`, viewer!);
    const panel = await drawer(task.title);
    const pr = within(panel).getByRole('region', { name: 'PR' });
    expect(within(pr).queryByLabelText('Publication')).not.toBeInTheDocument();
    expect(within(pr).getByText('Publication')).toBeInTheDocument();
  });
});

describe('adding a task', () => {
  it('a new task for a client starts with the people who do that client’s work, and tells them', async () => {
    const v = currentViewAs(FOUNDER);
    const client = v.clients.find((c) => {
      const line = planFor(v.planVersions.filter((p) => p.clientId === c.id), '2026-12')?.lines.find((l) => l.boardId === 'b_posters');
      return !c.archivedAt && c.status === 'active' && !!line?.ownerId && !!line.reviewerId;
    })!;
    const line = planFor(v.planVersions.filter((p) => p.clientId === client.id), '2026-12')!.lines.find((l) => l.boardId === 'b_posters')!;
    const before = reformTasks().length;
    const { user, url } = await openApp('/projects/board/posters', FOUNDER);
    await user.click(await screen.findByRole('button', { name: 'New task' }, LONG));
    const form = await screen.findByRole('dialog', { name: 'New task' });
    await user.click(within(form).getByRole('button', { name: 'Add task' }));
    expect(await within(form).findByText('Give the task a title.')).toBeInTheDocument();
    expect(reformTasks()).toHaveLength(before);
    await user.type(within(form).getByLabelText(/^Title/), 'Banner for the new branch');
    await user.click(within(form).getByLabelText('Client'));
    await user.click(await screen.findByRole('option', { name: new RegExp(`^${client.name}`) }));
    expect(await within(form).findByText(new RegExp(`Filled in from ${client.name}’s plan`))).toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Add task' }));
    await waitFor(() => expect(reformTasks()).toHaveLength(before + 1));
    const made = reformTasks().find((t) => t.title === 'Banner for the new branch')!;
    expect(made.boardId).toBe('b_posters');
    expect(made.clientId).toBe(client.id);
    expect(made.origin).toBe('manual');
    expect(made.workMonth).toBe(monthKey(made.dueOn));
    expect(made.createdBy).toBe(FOUNDER);
    const stages = v.stagesOf('b_posters');
    expect(made.stageId).toBe(stages[0].id);
    expect(stepAt(made, stages.find((s) => s.main)!.id)!.userId).toBe(line.ownerId);
    expect(stepAt(made, stages.find((s) => s.kind === 'review')!.id)!.userId).toBe(line.reviewerId);
    expect(stepAt(made, stages.find((s) => s.kind === 'client')!.id)!.userId).toBe(client.accountManagerId);
    expect(noticesFor(line.ownerId!, made.id).map((n) => n.title)).toContain('New task: Banner for the new branch');
    // The new task opens, and it is on the board.
    await waitFor(() => expect(url()).toContain(`task=${made.id}`));
    expect(await drawer('Banner for the new branch')).toBeInTheDocument();
    await waitFor(() => expect(card(made.id)).not.toBeNull());
  });

  it('someone who may add but not assign puts only their own name on it, and never sees what an extra is worth', async () => {
    const before = reformTasks().length;
    const { user } = await openApp('/projects/board/pr', 'u_irene');
    await user.click(await screen.findByRole('button', { name: 'New task' }, LONG));
    const form = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(form).getByText('You can put your own name on a stage. Assigning other people needs a lead.')).toBeInTheDocument();
    expect(within(form).queryByRole('combobox', { name: /Pitch/ })).not.toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Title/), 'Feature on the new showroom');
    await user.click(within(form).getByRole('radio', { name: 'An extra the client asked for' }));
    expect(within(form).queryByLabelText('What the extra is worth')).not.toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Add task' }));
    expect(await within(form).findByText('An extra is for a client. Choose which one.')).toBeInTheDocument();
    expect(reformTasks()).toHaveLength(before);
    const client = currentView().clients.find((c) => !c.archivedAt)!;
    await user.click(within(form).getByLabelText('Client'));
    await user.click(await screen.findByRole('option', { name: new RegExp(`^${client.name}`) }));
    await user.click(within(form).getByRole('checkbox', { name: /^I will do/ }));
    await user.click(within(form).getByRole('button', { name: 'Add task' }));
    await waitFor(() => expect(reformTasks()).toHaveLength(before + 1));
    const made = reformTasks().find((t) => t.title === 'Feature on the new showroom')!;
    expect(made.origin).toBe('extra');
    expect(made.extra).toMatchObject({ amount: 0, state: 'quoted' });
    expect(made.boardId).toBe('b_pr');
    expect(made.steps.length).toBeGreaterThan(0);
    expect(made.steps.every((s) => s.userId === 'u_irene')).toBe(true);
  });
});

describe('the board', () => {
  it('a card shows whoever has the task and the people helping as initials, and names them all when pointed at', async () => {
    signInAs(FOUNDER);
    const v = currentView();
    const stage = v.stagesOf('b_posters').find((s) => s.kind === 'active')!;
    const task = v.tasks.find((t) => t.boardId === 'b_posters' && t.stageId === stage.id && t.workMonth === '2026-12' && open(t) && !!stepAt(t, stage.id)?.userId && t.helperIds.length === 0)!;
    const holder = stepAt(task, stage.id)!.userId!;
    const [one, two] = v.activeMembers.filter((m) => m.userId !== holder && !task.steps.some((s) => s.userId === m.userId)).map((m) => m.userId);
    await setHelpers(task.id, [one!, two!]);
    const name = (id: string) => currentView().name(id);

    const { user } = await openApp('/projects/board/posters');
    await waitFor(() => expect(card(task.id)).toBeTruthy(), LONG);
    const people = card(task.id)!.querySelector<HTMLElement>('[data-people]')!;
    // Whoever has it first, then each helper: one letter for one name, two for a first and last name.
    expect(people.textContent).toBe([holder, one!, two!].map((id) => initials(name(id))).join(''));
    // The people on its other stages (a reviewer, the client's contact) are named after them, and not drawn.
    const others = [...new Set(task.steps.map((s) => s.userId).filter((id): id is string => !!id && id !== holder))].map(name);
    expect(people).toHaveAccessibleName(`${name(holder)} has it now. Helping: ${name(one!)}, ${name(two!)}${others.length ? `. Also on it: ${others.join(', ')}` : ''}`);
    await user.hover(people);
    const tip = await screen.findByRole('tooltip', {}, LONG);
    expect(tip).toHaveTextContent(`${name(holder)} has it now`);
    expect(tip).toHaveTextContent(`Helping: ${name(one!)}, ${name(two!)}`);

    // A card with nobody helping still shows whose turn it is, and nothing else.
    const alone = currentView().tasks.find((t) => t.boardId === 'b_posters' && t.stageId === stage.id && t.workMonth === '2026-12' && open(t) && !!stepAt(t, stage.id)?.userId && t.helperIds.length === 0 && t.id !== task.id);
    if (alone) expect(card(alone.id)!.querySelector('[data-people]')!.textContent).toBe(initials(name(stepAt(alone, stage.id)!.userId!)));
  });

  it('lists the cards of the month by stage, flags what was carried in, and reads the same as a list', async () => {
    const { user, url } = await openApp('/projects/board/posters', FOUNDER);
    const v = currentView();
    const board = v.activeBoards.find((b) => b.slug === 'posters')!;
    const m = monthRows(v, parseQuery(v, new URLSearchParams(), board.id));
    const cards = boardCards(m);
    await waitFor(() => expect(document.querySelectorAll('[data-stage]').length).toBe(v.stagesOf(board.id).length), LONG);
    for (const s of v.stagesOf(board.id)) {
      const n = cards.filter((c) => c.task.stageId === s.id).length;
      expect(screen.getByRole('group', { name: `${s.name}: ${n === 1 ? '1 card' : `${n} cards`}` })).toBeInTheDocument();
    }
    expect(cards.every((c) => !c.task.cancelledAt)).toBe(true);
    const carriedCard = cards.find((c) => c.section === 'carried' && open(c.task))!;
    expect(within(card(carriedCard.task.id)!).getByText('From November')).toBeInTheDocument();
    expect(screen.getByLabelText('Month summary')).toHaveTextContent(`${m.book.planned} planned · ${m.book.delivered} delivered · ${m.book.open} open`);
    expect(screen.getByLabelText('Month summary')).toHaveTextContent(`${m.carry.total} carried in (${m.carry.cleared} cleared in December, ${m.carry.dropped} dropped, ${m.carry.stillOpen} still open)`);

    await user.click(screen.getByRole('radio', { name: 'List' }));
    await waitFor(() => expect(url()).toBe('/projects/board/posters?view=list'));
    const own = await region('December 2026: its own work');
    expect(within(own).getByText(`${m.own.length} tasks`)).toBeInTheDocument();
    expect(within(own).queryByRole('columnheader', { name: 'Board' })).not.toBeInTheDocument();
    expect(document.querySelector('[data-stage]')).toBeNull();
  });

  it('assigns unassigned work from the tray without opening it', async () => {
    const { v, task } = pick(FOUNDER, (x, t) => t.boardId === 'b_posters' && inDecember(t) && x.kindOf(t.stageId) !== 'done' && !t.steps.find((s) => !s.doneAt)?.userId && t.steps.length > 0);
    const to = v.activeMembers.find((mm) => mm.boardIds.includes('b_posters'))!;
    const { user } = await openApp('/projects/board/posters', FOUNDER);
    // The tray opens on asking, as on All boards, so the columns keep the page.
    expect(await screen.findByRole('button', { name: /^Assign \d+ unassigned$/ }, LONG)).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: 'Unassigned' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Assign \d+ unassigned$/ }));
    const tray = await region('Unassigned');
    const item = within(tray).getByRole('button', { name: task.title }).closest('li')!;
    await user.click(within(item).getByRole('combobox', { name: 'Assign' }));
    await user.click(await screen.findByRole('option', { name: new RegExp(v.name(to.userId)) }));
    await waitFor(() => expect(taskNow(task.id).steps.find((s) => !s.doneAt)!.userId).toBe(to.userId));
    await waitFor(() => expect(within(tray).queryByRole('button', { name: task.title })).not.toBeInTheDocument());
    expect(noticesFor(to.userId, task.id).map((n) => n.title)).toContain(`Assigned to you: ${task.title}`);
  });
});

// ---------------------------------------------------------------- all boards, and the filters over every list

/** Give the columns of All boards and one card a place on the page, which jsdom does not. */
function layOutKinds(cardEl: HTMLElement): void {
  const place = (el: Element, left: number, top: number, width: number, height: number) => {
    el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  };
  const columns = [...document.querySelectorAll<HTMLElement>('[data-kind]')];
  columns.forEach((el, i) => place(el, i * 300, 0, 280, 600));
  place(cardEl, columns.findIndex((el) => el.contains(cardEl)) * 300 + 10, 60, 260, 90);
}
const kindColumn = (kind: StageKind) => document.querySelector<HTMLElement>(`[data-kind="${kind}"]`)!;
const kindsOnPage = () => [...document.querySelectorAll<HTMLElement>('[data-kind]')].map((el) => el.dataset.kind);
const kindCards = () => [...document.querySelectorAll<HTMLElement>('[data-kind] [data-task]')];
const cardsWord = (n: number) => (n === 1 ? '1 card' : `${n} cards`);
const tasksWord = (n: number) => (n === 1 ? '1 task' : `${n} tasks`);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** How many rows All boards, or one board's page, lists for a query. */
function matching(v: View, query: string, boardId?: string): number {
  const m = monthRows(v, parseQuery(v, new URLSearchParams(query), boardId));
  return m.own.length + m.carried.length;
}

/** A column shows its first cards and offers the rest: ask for more until the card is on the page. */
async function reveal(user: OpenApp['user'], id: string): Promise<HTMLElement> {
  for (let i = 0; i < 12 && !card(id); i++) {
    const more = screen.queryAllByRole('button', { name: /^Show \d+ more of \d+$/ });
    if (!more.length) break;
    for (const b of more) await user.click(b);
  }
  expect(card(id)).not.toBeNull();
  return card(id)!;
}

/** The quick filters over a list of tasks, and one of them by its words. */
const chips = () => screen.getByRole('group', { name: 'Quick filters' });
const chip = (label: string) => within(chips()).getByRole('button', { name: new RegExp(`^${esc(label)}\\s*\\d+$`) });
const chipCount = (label: string) => Number(/(\d+)$/.exec(chip(label).textContent ?? '')![1]);

/** Start the app from Reform Media's own set-up instead of the sample. */
async function loadReform(): Promise<void> {
  await initStore({ seed: () => ({ tables: buildReform(TODAY, NOW), seededFor: TODAY }), persist: false, fresh: true });
  runJobs();
}

describe('all boards as one kanban', () => {
  it('puts the boards across the top and every board’s cards under the kinds of stage, each card saying its board and its stage', async () => {
    const { user, url } = await openApp('/projects', FOUNDER);
    const v = currentView();
    const m = monthRows(v, parseQuery(v, new URLSearchParams()));
    const cards = boardCards(m);
    const boards = visibleBoards(v);
    expect(await screen.findByRole('radio', { name: 'Kanban' }, LONG)).toBeChecked();
    expect(screen.getByRole('radio', { name: 'List' })).not.toBeChecked();

    // The boards run across the top: all of them first, then each in the sidebar's order, every one a link.
    expect(boards.length).toBeGreaterThan(4);
    await waitFor(() => expect(tabIds()).toEqual(['all', ...boards.map((b) => b.id)]), LONG);
    expect(tab('all')).toHaveAttribute('href', '/projects');
    expect(tab('all')).toHaveAttribute('aria-current', 'page');
    expect(tab('all')).toHaveTextContent(new RegExp(`^All boards${matching(v, 'state=open')} still not done${matching(v, 'state=late')} late$`));
    for (const b of boards) {
      const el = tab(b.id);
      expect(el).toHaveAttribute('href', `/projects/board/${b.slug}`);
      expect(el).not.toHaveAttribute('aria-current');
      // Its figures are what "Still not done" and "Overdue" leave on that board; its words are the board's month.
      const left = matching(v, 'state=open', b.id);
      const late = matching(v, 'state=late', b.id);
      expect(el).toHaveTextContent(new RegExp(`^${esc(b.name)}${left ? `${left} still not done` : ''}${late ? `${late} late` : ''}$`));
      const own = monthRows(v, parseQuery(v, new URLSearchParams(), b.id));
      if (own.book.planned === 0 && own.carry.total === 0) expect(el.title).toBe(`${b.name}: nothing in December`);
      else {
        expect(el.title).toContain(`${b.name}: ${own.book.delivered} of ${own.book.planned - own.book.dropped} done`);
        expect(el.title).toContain(own.carry.total ? `${own.carry.total} carried in, ${own.carry.stillOpen} still open` : 'nothing carried in');
      }
    }

    // One row of columns, not a lane for each board: a column for every kind of stage a board has, in the order work passes through them.
    expect(screen.queryAllByRole('region', { name: / lane$/ })).toHaveLength(0);
    expect(document.querySelector('[data-stage]')).toBeNull();
    const kinds = KIND_ORDER.filter((k) => boards.some((b) => v.stagesOf(b.id).some((s) => s.kind === k)));
    expect(kinds).toEqual(['todo', 'active', 'review', 'client', 'scheduled', 'done']);
    expect(kindsOnPage()).toEqual(kinds);
    const frame = screen.getByRole('group', { name: 'All boards, by kind of stage' });
    for (const k of kinds) expect(within(frame).getByRole('group', { name: `${KIND_NAME[k]}: ${cardsWord(cards.filter((c) => c.info.kind === k).length)}` })).toBeInTheDocument();
    expect(kinds.map((k) => KIND_NAME[k])).toEqual(['To do', 'Being made', 'Internal review', 'Client approval', 'Scheduled', 'Done']);

    // A card stands under the kind of its own stage, and says which board it is on and what that board calls the stage.
    const shown = kindCards();
    expect(shown.length).toBeGreaterThan(30);
    const boardsSeen = new Set<string>();
    const namesInActive = new Set<string>();
    for (const el of shown) {
      const t = taskNow(el.dataset.task!);
      const stage = v.stage(t.stageId)!;
      expect(el.closest<HTMLElement>('[data-kind]')!.dataset.kind).toBe(stage.kind);
      const place = el.querySelector<HTMLElement>('[data-place]')!;
      expect(place).toHaveTextContent(v.board(t.boardId)!.name);
      expect(within(place).getByTitle(`Stage: ${stage.name}`)).toHaveTextContent(stage.name);
      boardsSeen.add(t.boardId);
      if (stage.kind === 'active') namesInActive.add(stage.name);
    }
    expect(boardsSeen.size).toBeGreaterThan(2);
    // Stages that boards name differently share a column, which is why the card carries the name.
    expect(namesInActive.size).toBeGreaterThan(1);

    // The heading counts the tasks the filters match, the same number the list shows; what is not a card is said.
    const total = m.own.length + m.carried.length;
    expect(screen.getByText(`December 2026 · ${total} tasks`)).toBeInTheDocument();
    expect(screen.getByLabelText('Month summary')).toHaveTextContent(`${m.book.planned} planned · ${m.book.delivered} delivered · ${m.book.open} open`);
    const off = total - cards.length;
    expect(off).toBeGreaterThan(0);
    expect(screen.getByRole('note')).toHaveTextContent(`${off} dropped tasks match these filters and are not on the board`);
    // Work carried in is flagged with the month it belongs to.
    const carriedCard = cards.find((c) => c.section === 'carried' && open(c.task))!;
    expect(within(await reveal(user, carriedCard.task.id)).getByText(/^From (November|October)$/)).toBeInTheDocument();

    // The switch is the address: List adds view=list, Kanban takes it off again. The tabs stay, and carry it.
    await user.click(screen.getByRole('radio', { name: 'List' }));
    await waitFor(() => expect(url()).toBe('/projects?view=list'));
    const own = await region('December 2026: its own work');
    expect(within(own).getByText(`${m.own.length} tasks`)).toBeInTheDocument();
    // In the list a row names its board and its stage in columns of their own.
    const headers = within(own).getAllByRole('columnheader').map((th) => th.textContent ?? '');
    expect(headers).toContain('Board');
    expect(headers).toContain('Stage');
    expect(kindsOnPage()).toEqual([]);
    expect(screen.getByText(`December 2026 · ${total} tasks`)).toBeInTheDocument();
    expect(tabIds()).toEqual(['all', ...boards.map((b) => b.id)]);
    expect(tab('b_posters')).toHaveAttribute('href', '/projects/board/posters?view=list');
    await user.click(screen.getByRole('radio', { name: 'Kanban' }));
    await waitFor(() => expect(url()).toBe('/projects'));
    await waitFor(() => expect(kindsOnPage()).toEqual(kinds));
  });

  it('one board is that board’s own page: an address that narrows All boards to a board leads there, with its other filters', async () => {
    const first = await openApp('/projects?board=posters&view=list&state=open', FOUNDER);
    await waitFor(() => expect(first.url()).toBe('/projects/board/posters?view=list&state=open'), LONG);
    expect(await screen.findByRole('heading', { level: 1, name: 'Posters' }, LONG)).toBeInTheDocument();
    expect(await region('December 2026: its own work')).toBeInTheDocument();
    expect(chip('Still not done')).toHaveAttribute('aria-pressed', 'true');
    closeApp();

    // By its id too, and as the board's own stages, not the kinds.
    const second = await openApp('/projects?board=b_posters', FOUNDER);
    const v = currentView();
    await waitFor(() => expect(second.url()).toBe('/projects/board/posters'), LONG);
    await waitFor(() => expect(document.querySelectorAll('[data-stage]').length).toBe(v.stagesOf('b_posters').length), LONG);
    expect(kindsOnPage()).toEqual([]);
    expect(tab('b_posters')).toHaveAttribute('aria-current', 'page');
    expect(tab('all')).not.toHaveAttribute('aria-current');
    // A board's own cards do not repeat the board or the stage: the column says it.
    expect(document.querySelector('[data-place]')).toBeNull();
    closeApp();

    // A board that is not there stays a filter that shows nothing, and comes off with the rest.
    const third = await openApp('/projects?board=no-such-board', FOUNDER);
    expect(await screen.findByText('No cards match these filters', undefined, LONG)).toBeInTheDocument();
    await third.user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(third.url()).toBe('/projects'));
  });

  it('a tab keeps the filters, so one question is read board by board', async () => {
    const { user, url } = await openApp('/projects?client=c_02&state=open&view=list', FOUNDER);
    await summary();
    const v = currentView();
    // Each tab counts what the other filters leave on its board.
    const here = matching(v, 'client=c_02&state=open', 'b_posters');
    expect(here).toBeGreaterThan(0);
    expect(tab('b_posters')).toHaveTextContent(new RegExp(`^Posters${here} still not done`));
    expect(tab('all')).toHaveTextContent(new RegExp(`^All boards${matching(v, 'client=c_02&state=open')} still not done`));
    expect(tab('b_posters')).toHaveAttribute('href', '/projects/board/posters?client=c_02&state=open&view=list');
    await user.click(tab('b_posters'));
    await waitFor(() => expect(url()).toBe('/projects/board/posters?client=c_02&state=open&view=list'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Posters' }, LONG)).toBeInTheDocument();
    expect(tab('b_posters')).toHaveAttribute('aria-current', 'page');
    expect(chip('Still not done')).toHaveAttribute('aria-pressed', 'true');
    const own = await region('December 2026: its own work');
    expect(rowsIn(own).length).toBeGreaterThan(0);
    for (const r of rowsIn(own)) {
      const t = taskNow(r.dataset.task!);
      expect(t.boardId === 'b_posters' && t.clientId === 'c_02' && open(t), t.title).toBe(true);
    }
    // And back to all of them, with the same filters.
    expect(tab('all')).toHaveAttribute('href', '/projects?client=c_02&state=open&view=list');
    await user.click(tab('all'));
    await waitFor(() => expect(url()).toBe('/projects?client=c_02&state=open&view=list'));
    expect(await screen.findByRole('heading', { level: 1, name: 'All boards' }, LONG)).toBeInTheDocument();
  });

  it('a card dropped on a column goes to its own board’s first stage of that kind; the same kind is nothing, and someone else’s card is refused by the action', async () => {
    const { v, task: mine } = pick('u_anjali', (x, t) => t.boardId === 'b_posters' && inDecember(t) && x.kindOf(t.stageId) === 'active' && stepAt(t, t.stageId)?.userId === 'u_anjali');
    const theirs = v.tasks.find((t) => t.boardId === 'b_posters' && inDecember(t) && v.kindOf(t.stageId) === 'active' && !canEditTask(v.access, t))!;
    expect(theirs).toBeTruthy();
    const review = v.stagesOf('b_posters').find((s) => s.kind === 'review')!;
    const { user } = await openApp('/projects', 'u_anjali');
    await waitFor(() => expect(kindCards().length).toBeGreaterThan(0), LONG);
    await reveal(user, mine.id);
    await reveal(user, theirs.id);
    const moves = (id: string) => eventsOf(id).filter((e) => e.kind === 'stage').length;
    const before = moves(mine.id);

    // Let go on the column it is already in: nothing moves, and nothing is asked or said.
    layOutKinds(card(mine.id)!);
    drag(card(mine.id)!, kindColumn('active'));
    await new Promise((done) => setTimeout(done, 60));
    expect(taskNow(mine.id).stageId).toBe(mine.stageId);
    expect(moves(mine.id)).toBe(before);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(kindColumn('active').contains(card(mine.id))).toBe(true);

    // Someone else's card has no move menu, and dragging it is refused by the action.
    expect(within(card(theirs.id)!).queryByRole('button', { name: 'Move to another stage' })).not.toBeInTheDocument();
    layOutKinds(card(theirs.id)!);
    drag(card(theirs.id)!, kindColumn('review'));
    expect(await screen.findByText('You do not have access to do that.')).toBeInTheDocument();
    expect(taskNow(theirs.id).stageId).toBe(theirs.stageId);
    expect(kindColumn('active').contains(card(theirs.id))).toBe(true);

    // Her own card, dropped under "Internal review", goes to the Posters board's review stage, and the reviewer is told as from the board's own page.
    layOutKinds(card(mine.id)!);
    drag(card(mine.id)!, kindColumn('review'));
    await waitFor(() => expect(taskNow(mine.id).stageId).toBe(review.id));
    await waitFor(() => expect(kindColumn('review').contains(card(mine.id))).toBe(true));
    expect(within(card(mine.id)!).getByTitle(`Stage: ${review.name}`)).toBeInTheDocument();
    expect(taskNow(mine.id).boardId).toBe('b_posters');
    expect(taskNow(mine.id).workMonth).toBe(mine.workMonth);
    expect(moves(mine.id)).toBe(before + 1);
    expect(noticesFor(stepAt(mine, review.id)!.userId!, mine.id).filter((n) => n.type === 'handoff')).toHaveLength(1);
  });

  it('refuses in words a column the card’s own board has no stage for, and the card’s menu lists only its own board’s stages', async () => {
    // A board that never sends work to the client: it has no stage of that kind to drop a card into.
    const { v, task } = pick(FOUNDER, (x, t) => inDecember(t) && !x.stagesOf(t.boardId).some((s) => s.kind === 'client') && !!nextStage(t, x.stagesOf(t.boardId)));
    const board = v.board(task.boardId)!;
    const stages = v.stagesOf(board.id);
    const from = v.stage(task.stageId)!;
    const { user } = await openApp('/projects', FOUNDER);
    await waitFor(() => expect(kindCards().length).toBeGreaterThan(0), LONG);
    await reveal(user, task.id);
    const before = eventsOf(task.id).length;

    layOutKinds(card(task.id)!);
    drag(card(task.id)!, kindColumn('client'));
    expect(await screen.findByText(`${board.name} has no “Client approval” stage`)).toBeInTheDocument();
    expect(screen.getByText(`“${task.title}” stays in ${from.name}.`)).toBeInTheDocument();
    expect(taskNow(task.id).stageId).toBe(task.stageId);
    expect(eventsOf(task.id)).toHaveLength(before);
    expect(kindColumn(from.kind).contains(card(task.id))).toBe(true);

    // The menu on the card names the board, and offers that board's stages by their own names.
    const next = nextStage(task, stages)!;
    await user.click(within(card(task.id)!).getByRole('button', { name: 'Move to another stage' }));
    expect(await screen.findByText(`Move to, on ${board.name}`)).toBeInTheDocument();
    const offered = screen.getAllByRole('menuitem').map((el) => el.textContent ?? '');
    for (const st of stages.filter((x) => x.id !== task.stageId)) expect(offered.some((x) => x.includes(st.name)), st.name).toBe(true);
    expect(offered.some((x) => x.includes('Client approval'))).toBe(false);
    await user.click(screen.getByRole('menuitem', { name: next.name }));
    await waitFor(() => expect(taskNow(task.id).stageId).toBe(next.id));
    await waitFor(() => expect(within(card(task.id)!).getByTitle(`Stage: ${next.name}`)).toBeInTheDocument());
    expect(kindColumn(next.kind).contains(card(task.id))).toBe(true);
  });

  it('a designer is shown only her boards as tabs and their cards, and a move menu only on her own', async () => {
    await openApp('/projects', 'u_anjali');
    const v = currentView();
    await waitFor(() => expect(tabIds()).toEqual(['all', 'b_design', 'b_posters']), LONG);
    // Her boards have no "Scheduled" stage, so there is no such column.
    expect(kindsOnPage()).toEqual(['todo', 'active', 'review', 'client', 'done']);
    const shown = kindCards();
    expect(shown.length).toBeGreaterThan(10);
    const seen = new Set(v.tasks.map((t) => t.id));
    for (const el of shown) {
      const t = taskNow(el.dataset.task!);
      expect(seen.has(t.id)).toBe(true);
      expect(['b_design', 'b_posters']).toContain(t.boardId);
      expect(!!within(el).queryByRole('button', { name: 'Move to another stage' }), t.title).toBe(canEditTask(v.access, t));
    }
    expect(shown.some((el) => within(el).queryByRole('button', { name: 'Move to another stage' }))).toBe(true);
    expect(screen.queryByRole('button', { name: 'New task' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export these tasks as a spreadsheet' })).not.toBeInTheDocument();
    // She cannot hand work out, so the page offers to show what is unassigned, not to assign it.
    expect(screen.queryByRole('button', { name: /^Assign \d+ unassigned$/ })).not.toBeInTheDocument();
  });

  it('assigns unassigned work from one tray for every board, opened from the line above the columns', async () => {
    const { v, task } = pick(FOUNDER, (x, t) => t.boardId === 'b_posters' && inDecember(t) && x.kindOf(t.stageId) !== 'done' && !t.steps.find((s) => !s.doneAt)?.userId && t.steps.length > 0);
    const to = v.activeMembers.find((mm) => mm.boardIds.includes('b_posters'))!;
    const n = boardCards(monthRows(v, parseQuery(v, new URLSearchParams()))).filter((r) => r.info.unassigned).length;
    expect(n).toBeGreaterThan(1);
    const { user } = await openApp('/projects', FOUNDER);
    const button = await screen.findByRole('button', { name: `Assign ${n} unassigned` }, LONG);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: 'Unassigned' })).not.toBeInTheDocument();
    await user.click(button);
    const tray = await region('Unassigned');
    const all = within(tray).queryByRole('button', { name: `Show all ${n}` });
    if (all) await user.click(all);
    const item = within(tray).getByRole('button', { name: task.title }).closest('li')!;
    await user.click(within(item).getByRole('combobox', { name: 'Assign' }));
    await user.click(await screen.findByRole('option', { name: new RegExp(esc(v.name(to.userId))) }));
    await waitFor(() => expect(taskNow(task.id).steps.find((s) => !s.doneAt)!.userId).toBe(to.userId));
    expect(noticesFor(to.userId, task.id).map((x) => x.title)).toContain(`Assigned to you: ${task.title}`);
    // One fewer to hand out, and the same button puts the tray away.
    await user.click(await screen.findByRole('button', { name: `Hide ${n - 1} unassigned` }));
    expect(screen.queryByRole('region', { name: 'Unassigned' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Assign ${n - 1} unassigned` })).toHaveAttribute('aria-expanded', 'false');
  });

  it('says where dropped work is, since a board has no stage for it, and hands over to the list', async () => {
    const { user, url } = await openApp('/projects?state=dropped', FOUNDER);
    const v = currentView();
    const m = monthRows(v, parseQuery(v, new URLSearchParams('state=dropped')));
    const n = m.own.length + m.carried.length;
    expect(n).toBeGreaterThan(1);
    expect(await screen.findByText('Dropped work is not on a board', undefined, LONG)).toBeInTheDocument();
    expect(screen.getByText(`${n} dropped tasks match these filters. A board has no stage for dropped work, so they are in the list.`)).toBeInTheDocument();
    expect(screen.getByText(`December 2026 · ${n} tasks match`)).toBeInTheDocument();
    expect(counters['/projects'](v, new URLSearchParams('state=dropped'), '', '/projects')).toBe(n);
    await user.click(screen.getByRole('button', { name: 'Show as a list' }));
    await waitFor(() => expect(url()).toBe('/projects?state=dropped&view=list'));
    expect(within(await region('December 2026: its own work')).getByText(`${m.own.length} tasks · dropped only`)).toBeInTheDocument();
    closeApp();

    // Carried-in work: what is still on a board is shown, and what was dropped is counted beside it.
    await openApp('/projects?state=carried', FOUNDER);
    const c = monthRows(v, parseQuery(v, new URLSearchParams('state=carried')));
    const offCards = c.carried.length - boardCards(c).length;
    expect(offCards).toBeGreaterThan(0);
    expect(await screen.findByRole('note', undefined, LONG)).toHaveTextContent(`${offCards} dropped tasks match these filters and are not on the board`);
    expect(screen.getByText(`December 2026 · ${c.carried.length} tasks match`)).toBeInTheDocument();
    expect(kindCards().length).toBeGreaterThan(0);
    for (const el of kindCards()) expect(taskNow(el.dataset.task!).workMonth < '2026-12').toBe(true);
    // "Carried in" is one of the rarer states, so it shows as chosen under "More".
    expect(within(chips()).getByRole('combobox', { name: 'More: Carried in' })).toBeInTheDocument();
  });

  it('Reform Media’s own month: every board a tab, the month under the kinds of stage, and one place to hand out what has no owner', async () => {
    await loadReform();
    await openApp('/projects', 'u_fasna');
    const v = currentView();
    const boards = visibleBoards(v);
    await waitFor(() => expect(tabIds()).toEqual(['all', ...boards.map((b) => b.id)]), LONG);
    expect(everyBoardOnTabs()).toEqual(['Design', 'PR', 'Posters', 'Social media', 'Strategy', 'Video', 'Web & SEO']);
    expect(screen.getByText('December 2026 · 160 tasks')).toBeInTheDocument();
    expect(screen.getByLabelText('Month summary')).toHaveTextContent('December 2026: 160 planned · 0 delivered · 160 open · 0 late · 0 dropped · nothing carried in');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    // A tab says how much is still to do on its board. A board with nothing this month is still a tab, and says so.
    const byName = (name: string) => boards.find((b) => b.name === name)!;
    expect(tab('all')).toHaveTextContent(/^All boards160 still not done$/);
    expect(tab(byName('Video').id)).toHaveTextContent(/^Video68 still not done$/);
    expect(tab(byName('Video').id).title).toContain('Video: 0 of 68 done · 68 open · 0 late · 0 with the client');
    expect(tab(byName('Video').id).title).toContain('nothing carried in');
    expect(tab(byName('Design').id)).toHaveTextContent(/^Design$/);
    expect(tab(byName('Design').id).title).toBe('Design: nothing in December');

    // The month has just been set up: all 160 stand under "To do", whatever each board calls its first stage.
    const cards = boardCards(monthRows(v, parseQuery(v, new URLSearchParams())));
    expect(cards.filter((c) => c.info.kind === 'todo')).toHaveLength(160);
    expect(screen.getByRole('group', { name: 'To do: 160 cards' })).toBeInTheDocument();
    expect(within(kindColumn('todo')).getByRole('button', { name: 'Show 30 more of 130' })).toBeInTheDocument();
    for (const el of kindCards()) {
      const t = taskNow(el.dataset.task!);
      const place = el.querySelector<HTMLElement>('[data-place]')!;
      expect(place).toHaveTextContent(v.board(t.boardId)!.name);
      expect(within(place).getByTitle(`Stage: ${v.stage(t.stageId)!.name}`)).toBeInTheDocument();
    }
    // Nobody has been given anything yet: one button for all of it, and the quick filters count the same month.
    expect(screen.getByRole('button', { name: 'Assign 160 unassigned' })).toBeInTheDocument();
    expect(chipCount('Still not done')).toBe(160);
    expect(chipCount('Overdue')).toBe(0);
    expect(chipCount('Pending from last month')).toBe(0);
    expect(chipCount('Unassigned')).toBe(160);
    closeApp();

    // The list of the same month: the figures, and no sentence repeating them.
    const { user, url } = await openApp('/projects?view=list', 'u_fasna');
    const box = await summary();
    expect(figure(box, 'Planned')).toBe(160);
    expect(figure(box, 'Unassigned')).toBe(160);
    expect(figure(box, 'Carried in')).toBe(0);
    expect(box.querySelector('p')).toBeNull();
    // Rows read client by client, each line in its own count.
    const firstRows = rowsIn(await region('December 2026: its own work')).map((r) => taskNow(r.dataset.task!));
    const names = firstRows.map((t) => tables().clients.find((c) => c.id === t.clientId)!.name);
    expect(names).toEqual([...names].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
    expect(new Set(names).size).toBeLessThan(4);
    // The same tabs stand over the list, and an empty board's tab opens that board, still as a list.
    expect(tabIds()).toEqual(['all', ...boards.map((b) => b.id)]);
    const design = byName('Design');
    await user.click(tab(design.id));
    await waitFor(() => expect(url()).toBe(`/projects/board/${design.slug}?view=list`));
    expect(await screen.findByRole('heading', { level: 1, name: 'Design' }, LONG)).toBeInTheDocument();
    expect(tab(design.id)).toHaveAttribute('aria-current', 'page');
    closeApp();

    await openApp('/projects', 'u_shifana');
    await waitFor(() => expect(everyBoardOnTabs()).toEqual(['Video']), LONG);
    expect(screen.getByText('December 2026 · 68 tasks')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign 68 unassigned' })).toBeInTheDocument();
    closeApp();

    await openApp('/projects', 'u_vipin');
    await waitFor(() => expect(everyBoardOnTabs()).toEqual(['Design', 'Posters']), LONG);
    // Nothing is his yet: no card offers a move, and the unassigned work is shown, not his to hand out.
    expect(screen.queryByRole('button', { name: 'Move to another stage' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show 58 unassigned' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New task' })).not.toBeInTheDocument();
  });

  it('Reform Media starts with favourite views of the work and of each client, counted for whoever is looking', async () => {
    await loadReform();
    const { user, url } = await openApp('/projects', 'u_fasna');
    const v = currentView();
    await waitFor(() => expect(tabIds().length).toBeGreaterThan(1), LONG);
    const favourite = (name: string) => screen.getByRole('link', { name: new RegExp(`^${esc(name)}\\s*\\d+$`) });
    const work: Array<[string, string]> = [
      ['Overdue', 'state=late'],
      ['Coming up', 'state=soon'],
      ['Still not done', 'state=open'],
      ['Pending from last month', 'state=pending'],
    ];
    for (const [name, query] of work) {
      expect(favourite(name)).toHaveAttribute('href', `/projects?${query}`);
      expect(favourite(name)).toHaveTextContent(new RegExp(`${esc(name)}${matching(v, query)}$`));
    }
    expect(favourite('Still not done')).toHaveTextContent(/160$/);
    const clients = tables().clients.filter((c) => c.tenantId === v.tenant.id);
    expect(clients).toHaveLength(9);
    for (const c of clients) {
      expect(favourite(c.name)).toHaveAttribute('href', `/projects?client=${c.id}`);
      expect(favourite(c.name)).toHaveTextContent(new RegExp(`${matching(v, `client=${c.id}`)}$`));
    }
    // A favourite is the page with its filter on: the same chip is pressed, and the same number matches.
    await user.click(favourite('Coming up'));
    await waitFor(() => expect(url()).toBe('/projects?state=soon'));
    expect(chip('Coming up')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(`December 2026 · ${tasksWord(matching(v, 'state=soon'))} match`)).toBeInTheDocument();
    closeApp();

    // The same views for someone who sees less: each counts what is theirs to see.
    await openApp('/projects', 'u_vipin');
    const his = currentView();
    await waitFor(() => expect(tabIds().length).toBeGreaterThan(1), LONG);
    expect(matching(his, 'state=open')).toBeLessThan(160);
    expect(favourite('Still not done')).toHaveTextContent(new RegExp(`Still not done${matching(his, 'state=open')}$`));
  });
});

describe('quick filters', () => {
  it('each is a click on and a click off, kept in the address, and leaves the rows its number promised', async () => {
    const { user, url } = await openApp('/projects?view=list', FOUNDER);
    await summary();
    const v = currentView();
    const f = facts('2026-12');
    const until = addDays(TODAY, SOON_DAYS);
    const kind = (t: Task) => v.kindOf(t.stageId);
    // What each should count, worked out here from the stored tasks alone: the month's own work and what was carried into it.
    const live = [...f.own, ...f.carried].filter(open);
    const want: Record<string, Task[]> = {
      open: live,
      late: live.filter((t) => t.dueOn < TODAY && kind(t) !== 'scheduled'),
      soon: live.filter((t) => t.dueOn >= TODAY && t.dueOn <= until && kind(t) !== 'scheduled'),
      pending: f.carried.filter(open),
      unassigned: live.filter((t) => isUnassigned(t, kind(t))),
    };
    for (const state of ['late', 'soon', 'pending', 'unassigned']) expect(want[state].length, state).toBeGreaterThan(0);
    expect(want.soon.length).toBeLessThan(want.open.length);
    expect(QUICK_STATES.map((x) => STATE_LABEL[x.state])).toEqual(['Still not done', 'Overdue', 'Coming up', 'Pending from last month', 'Unassigned']);
    expect(within(chips()).getAllByRole('button').map((b) => (b.textContent ?? '').replace(/\d+$/, ''))).toEqual(['Still not done', 'Overdue', 'Coming up', 'Pending from last month', 'Unassigned']);

    for (const { state } of QUICK_STATES) {
      const label = STATE_LABEL[state];
      const n = want[state].length;
      const ids = new Set(want[state].map((t) => t.id));
      expect(chipCount(label), label).toBe(n);
      expect(chip(label)).toHaveAttribute('aria-pressed', 'false');
      await user.click(chip(label));
      await waitFor(() => expect(url()).toBe(`/projects?view=list&state=${state}`));
      expect(chip(label)).toHaveAttribute('aria-pressed', 'true');
      // Only one is on at a time, the number on it does not move, and the page lists that many.
      expect(within(chips()).getAllByRole('button', { pressed: true })).toHaveLength(1);
      expect(chipCount(label), label).toBe(n);
      expect(await screen.findByText(`December 2026 · ${tasksWord(n)} match`)).toBeInTheDocument();
      expect(matching(v, `state=${state}`), label).toBe(n);
      const rows = [...document.querySelectorAll<HTMLElement>('tr[data-task]')];
      expect(rows.length, label).toBeGreaterThan(0);
      for (const r of rows) expect(ids.has(r.dataset.task!), `${label}: ${taskNow(r.dataset.task!).title}`).toBe(true);
      await user.click(chip(label));
      await waitFor(() => expect(url()).toBe('/projects?view=list'));
      expect(chip(label)).toHaveAttribute('aria-pressed', 'false');
    }
  }, 60_000);

  it('“Coming up” is what falls due in the next week, on All boards and on a board, and says so when nothing does', async () => {
    const until = addDays(TODAY, SOON_DAYS);
    const { user, url } = await openApp('/projects?state=soon', FOUNDER);
    const v = currentView();
    const n = matching(v, 'state=soon');
    expect(await screen.findByText(`December 2026 · ${tasksWord(n)} match`, undefined, LONG)).toBeInTheDocument();
    expect(chip('Coming up')).toHaveAttribute('aria-pressed', 'true');
    expect(chipCount('Coming up')).toBe(n);
    await waitFor(() => expect(kindCards().length).toBeGreaterThan(0));
    for (const el of kindCards()) {
      const t = taskNow(el.dataset.task!);
      expect(open(t) && t.dueOn >= TODAY && t.dueOn <= until, `${t.title} due ${t.dueOn}`).toBe(true);
    }
    // Finished work is not coming up, and neither is work that only waits for its publish time.
    expect(kindColumn('done').querySelector('[data-task]')).toBeNull();
    expect(kindColumn('scheduled').querySelector('[data-task]')).toBeNull();
    // Work an earlier month left open counts when it falls due this week.
    const carriedSoon = monthRows(v, parseQuery(v, new URLSearchParams('state=soon'))).carried;
    for (const r of carriedSoon) expect(r.task.workMonth < '2026-12' && open(r.task) && r.task.dueOn >= TODAY).toBe(true);

    // The filter follows to a board through its tab.
    const onBoard = matching(v, 'state=soon', 'b_posters');
    expect(onBoard).toBeGreaterThan(0);
    await user.click(tab('b_posters'));
    await waitFor(() => expect(url()).toBe('/projects/board/posters?state=soon'));
    expect(await screen.findByText(`December 2026 · ${cardsWord(onBoard)} match`, undefined, LONG)).toBeInTheDocument();
    expect(chip('Coming up')).toHaveAttribute('aria-pressed', 'true');
    const onPage = [...document.querySelectorAll<HTMLElement>('[data-stage] [data-task]')];
    expect(onPage.length).toBeGreaterThan(0);
    expect(onPage.length).toBeLessThanOrEqual(onBoard);
    for (const el of onPage) {
      const t = taskNow(el.dataset.task!);
      expect(t.boardId === 'b_posters' && open(t) && t.dueOn >= TODAY && t.dueOn <= until, t.title).toBe(true);
    }
    closeApp();

    // A month with nothing falling due says that, not just that nothing matches.
    await openApp('/projects?state=soon&month=2025-01', FOUNDER);
    expect(await screen.findByText('Nothing is due in the next 7 days', undefined, LONG)).toBeInTheDocument();
    expect(screen.getByText(/^No open task of January 2025 falls due between today and /)).toBeInTheDocument();
    closeApp();
    await openApp('/projects?state=soon&month=2025-01&view=list', FOUNDER);
    expect(await screen.findByText('Nothing is due in the next 7 days', undefined, LONG)).toBeInTheDocument();
  });

  it('“Pending from last month” is what earlier months left undone and nothing else, and says so when there is none', async () => {
    const f = facts('2026-12');
    const still = f.carried.filter(open);
    expect(still.length).toBeGreaterThan(2);
    expect(still.length).toBeLessThan(f.carriedIn);
    await openApp('/projects?view=list&state=pending', FOUNDER);
    const carried = await region('Carried in from earlier months');
    expect(within(carried).getByText(new RegExp(`^${still.length} tasks · still not done · open when December 2026 began`))).toBeInTheDocument();
    // December's own work is not pending from anywhere, so its list is not there at all.
    expect(screen.queryByRole('region', { name: 'December 2026: its own work' })).not.toBeInTheDocument();
    expect(screen.getByText(`December 2026 · ${still.length} tasks match`)).toBeInTheDocument();
    expect(rowsIn(carried).length).toBeGreaterThan(0);
    for (const r of rowsIn(carried)) {
      const t = taskNow(r.dataset.task!);
      expect(t.workMonth < '2026-12' && open(t), t.title).toBe(true);
    }
    closeApp();

    // As cards: each flagged with the month it came from, and nothing dropped to speak of.
    await openApp('/projects?state=pending', FOUNDER);
    await waitFor(() => expect(kindCards()).toHaveLength(still.length), LONG);
    for (const el of kindCards()) expect(within(el).getByText(/^From (November|October)$/)).toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    closeApp();

    // With another filter on, the words say the answer is for that filter.
    await openApp('/projects?state=pending&q=zzqqxx', FOUNDER);
    expect(await screen.findByText('Nothing was carried in from November', undefined, LONG)).toBeInTheDocument();
    expect(screen.getByText(/That is with the other filters on: take one off to look wider\.$/)).toBeInTheDocument();
    closeApp();

    // Reform's first month has nothing behind it, and nothing overdue yet.
    await loadReform();
    await openApp('/projects?state=pending', 'u_fasna');
    expect(await screen.findByText('Nothing was carried in from November', undefined, LONG)).toBeInTheDocument();
    expect(screen.getByText('No task of an earlier month was still open when December began.')).toBeInTheDocument();
    closeApp();
    await openApp('/projects?view=list&state=late', 'u_fasna');
    expect(await screen.findByText('Nothing is overdue', undefined, LONG)).toBeInTheDocument();
    expect(screen.getByText('No open task of December 2026 is past its due date.')).toBeInTheDocument();
  });

  it('says why a state shows nothing in words of its own, and says nothing when no state is chosen', () => {
    signInAs(FOUNDER);
    const v = currentView();
    const at = (query: string) => monthRows(v, parseQuery(v, new URLSearchParams(query)));
    expect(emptyWords(at(''), TODAY)).toBeNull();
    expect(emptyWords(at('q=zzqqxx'), TODAY)).toBeNull();
    // Work was carried in, and none of it is left: the words say what became of it.
    const pending = at('state=pending');
    expect(emptyWords({ ...pending, carry: { ...pending.carry, total: 5, cleared: 3, dropped: 2, stillOpen: 0 } }, TODAY)).toEqual({ title: 'Nothing from earlier months is still pending', body: '5 carried in: 3 finished in December, 2 dropped.' });
    expect(emptyWords(at('state=open'), TODAY)?.title).toBe('Nothing is left to do for December 2026');
    expect(emptyWords(at('state=unassigned'), TODAY)).toEqual({ title: 'Every task has someone on it', body: 'Nothing is waiting for an owner.' });
    expect(emptyWords(at('state=waiting&client=c_02'), TODAY)).toEqual({ title: 'Nothing is with the client', body: 'No task of December 2026 is waiting on a client’s answer. That is with the other filters on: take one off to look wider.' });
    expect(emptyWords(at('state=done&month=2026-11'), TODAY)?.title).toBe('Nothing is finished yet for November 2026');
    expect(emptyWords(at('state=dropped'), TODAY)?.title).toBe('Nothing was dropped');
    expect(emptyWords(at('state=carried'), TODAY)?.title).toBe('Nothing was carried in from November');
  });

  it('keeps the rarer states under “More”, and a figure of the month sets the same filter the chips show', async () => {
    const { user, url } = await openApp('/projects?view=list&state=late', FOUNDER);
    await summary();
    expect(chip('Overdue')).toHaveAttribute('aria-pressed', 'true');
    // The old State dropdown is gone: there is one place a state is chosen.
    expect(screen.queryByRole('combobox', { name: /^State/ })).not.toBeInTheDocument();
    await user.click(within(chips()).getByRole('combobox', { name: 'More' }));
    for (const name of ['Waiting on client', 'Done', 'Dropped', 'Carried in']) expect(await screen.findByRole('option', { name })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'Done' }));
    await waitFor(() => expect(url()).toBe('/projects?view=list&state=done'));
    expect(chip('Overdue')).toHaveAttribute('aria-pressed', 'false');
    expect(within(chips()).queryAllByRole('button', { pressed: true })).toHaveLength(0);
    expect(within(chips()).getByRole('combobox', { name: 'More: Done' })).toBeInTheDocument();
    await user.click(within(await summary()).getByRole('button', { name: /^Open/ }));
    await waitFor(() => expect(url()).toBe('/projects?view=list&state=open'));
    expect(chip('Still not done')).toHaveAttribute('aria-pressed', 'true');
    expect(within(chips()).getByRole('combobox', { name: 'More' })).toBeInTheDocument();
    // The chips stand over a board's own page too, counting that board.
    closeApp();
    await openApp('/projects/board/posters', FOUNDER);
    const v = currentView();
    await waitFor(() => expect(document.querySelector('[data-stage]')).not.toBeNull(), LONG);
    for (const { state } of QUICK_STATES) expect(chipCount(STATE_LABEL[state]), state).toBe(matching(v, `state=${state}`, 'b_posters'));
  });
});

describe('many at once', () => {
  it('drops the picked tasks with one reason, and reassigns whose turn it is', async () => {
    const { user } = await openApp('/projects/board/posters?view=list&state=open', FOUNDER);
    const own = await region('December 2026: its own work');
    const ids = rowsIn(own)
      .slice(0, 3)
      .map((r) => r.dataset.task!);
    for (const id of ids.slice(0, 2)) await user.click(within(row(id)!).getByRole('checkbox'));
    const bar = await screen.findByRole('region', { name: 'Selected tasks' });
    expect(within(bar).getByText('2 selected')).toBeInTheDocument();
    await user.click(within(bar).getByRole('button', { name: 'Drop' }));
    const why = await screen.findByRole('dialog', { name: 'Drop 2 tasks?' });
    await user.type(within(why).getByLabelText(/Why/), 'Campaign paused');
    await user.click(within(why).getByRole('button', { name: 'Drop tasks' }));
    await waitFor(() => expect(ids.slice(0, 2).every((id) => taskNow(id).cancelledAt && taskNow(id).cancelReason === 'Campaign paused')).toBe(true));
    await waitFor(() => expect(row(ids[0])).toBeNull());
    expect(screen.queryByRole('region', { name: 'Selected tasks' })).not.toBeInTheDocument();

    const third = taskNow(ids[2]);
    const v = currentView();
    const turn = v.kindOf(third.stageId) === 'todo' ? third.steps.find((s) => !s.doneAt)! : stepAt(third, third.stageId)!;
    const to = v.activeMembers.find((mm) => mm.boardIds.includes('b_posters') && mm.userId !== turn.userId)!;
    await user.click(within(row(third.id)!).getByRole('checkbox'));
    await user.click(within(await screen.findByRole('region', { name: 'Selected tasks' })).getByRole('button', { name: 'Reassign' }));
    await user.click(await screen.findByRole('combobox', { name: 'New owner' }));
    await user.click(await screen.findByRole('option', { name: new RegExp(v.name(to.userId)) }));
    await user.click(await screen.findByRole('button', { name: 'Reassign 1 task' }));
    await waitFor(() => expect(stepAt(taskNow(third.id), turn.stageId)!.userId).toBe(to.userId));
  });

  it('moves the picked tasks of one board to a stage together, and will not offer it across boards', async () => {
    const stages = currentViewAs(FOUNDER).stagesOf('b_posters');
    const { user } = await openApp('/projects/board/posters?view=list&state=open', FOUNDER);
    const own = await region('December 2026: its own work');
    const shown = rowsIn(own).map((r) => taskNow(r.dataset.task!));
    const from = stages.slice(0, 2).find((st) => shown.filter((t) => t.stageId === st.id).length >= 2)!;
    expect(from).toBeTruthy();
    const to = stages[stages.indexOf(from) + 1];
    const ids = shown.filter((t) => t.stageId === from.id).slice(0, 2).map((t) => t.id);
    for (const id of ids) await user.click(within(row(id)!).getByRole('checkbox'));
    const bar = await screen.findByRole('region', { name: 'Selected tasks' });
    await user.click(within(bar).getByRole('button', { name: 'Move to stage' }));
    await user.click(await screen.findByRole('menuitem', { name: to.name }));
    await waitFor(() => expect(ids.every((id) => taskNow(id).stageId === to.id)).toBe(true));
    expect(await screen.findByText(`Moved 2 tasks to ${to.name}`)).toBeInTheDocument();
    for (const id of ids) expect(eventsOf(id).filter((e) => e.kind === 'stage' && e.toStageId === to.id && e.actorId === FOUNDER).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Selected tasks' })).not.toBeInTheDocument());
    closeApp();

    const second = await openApp('/projects?view=list&state=open', FOUNDER);
    const all = rowsIn(await region('December 2026: its own work')).map((r) => taskNow(r.dataset.task!));
    const other = all.find((t) => t.boardId !== all[0].boardId)!;
    expect(other).toBeTruthy();
    await second.user.click(within(row(all[0].id)!).getByRole('checkbox'));
    await second.user.click(within(row(other.id)!).getByRole('checkbox'));
    expect(within(await screen.findByRole('region', { name: 'Selected tasks' })).getByRole('button', { name: 'Move to stage' })).toBeDisabled();
  });

  it('keeps the filters in the address, and saves them as a favourite view with the right count', async () => {
    const { user, url } = await openApp('/projects?view=list&owner=me&state=open', 'u_nihal');
    const v = currentView();
    const m = monthRows(v, parseQuery(v, new URLSearchParams('owner=me&state=open')));
    const own = await region('December 2026: its own work');
    expect(within(own).getByText(`${m.own.length} tasks · still not done only`)).toBeInTheDocument();
    for (const r of rowsIn(own)) {
      const t = taskNow(r.dataset.task!);
      expect(open(t) && (t.steps.some((s) => s.userId === 'u_nihal') || t.helperIds.includes('u_nihal'))).toBe(true);
    }
    expect(screen.getByRole('combobox', { name: 'Person: Me' })).toBeInTheDocument();
    expect(chip('Still not done')).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Save view' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save as a favourite view' });
    await user.clear(within(dialog).getByLabelText(/Name/));
    await user.type(within(dialog).getByLabelText(/Name/), 'Mine, still open');
    await user.click(within(dialog).getByRole('button', { name: 'Save view' }));
    const link = await screen.findByRole('link', { name: /Mine, still open/ });
    // A saved view keeps the way it was being read, with its filters.
    expect(link).toHaveAttribute('href', '/projects?owner=me&state=open&view=list');
    expect(link).toHaveTextContent(String(m.own.length + m.carried.length));
    const saved = tables().savedViews.find((s) => s.name === 'Mine, still open')!;
    expect(saved.path).toBe('/projects');
    // Clearing the filters keeps the way the page is being read.
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(url()).toBe('/projects?view=list'));
  });
});

describe('the calendar', () => {
  it('puts due work on its day in the board’s colour, marks holidays and who is away, and opens a task from the overflow', async () => {
    const { user, url } = await openApp('/projects/calendar', FOUNDER);
    const v = currentView();
    const grid = await screen.findByRole('group', { name: 'Calendar for December 2026' }, LONG);
    expect(within(grid).getAllByRole('group')).toHaveLength(35);
    const holiday = v.holidays.find((h) => h.date.startsWith('2026-12'))!;
    expect(within(within(grid).getByRole('group', { name: fmtLong(holiday.date) })).getByText(`Holiday · ${holiday.name}`)).toBeInTheDocument();
    expect(within(grid).getByRole('group', { name: `${fmtLong(v.today)}, today` })).toBeInTheDocument();

    // Who is away is shown on the day, by name and nothing more.
    const awayDay = [...v.away.entries()].flatMap(([userId, days]) => [...days.keys()].filter((d) => d > v.today && d.startsWith('2026-12')).map((d) => ({ userId, d })))[0];
    const awayThatDay = v.activeMembers.filter((mm) => (v.away.get(mm.userId)?.get(awayDay.d) ?? 0) > 0);
    const cell = within(grid).getByRole('group', { name: fmtLong(awayDay.d) });
    await user.click(within(cell).getByRole('button', { name: new RegExp(`^${awayThatDay.length} (person|people) away`) }));
    expect(await screen.findByText(`Away on ${fmtLong(awayDay.d)}`)).toBeInTheDocument();
    expect(screen.getByText(v.name(awayDay.userId))).toBeInTheDocument();
    await user.keyboard('{Escape}');

    // The busiest day shows a few and counts the rest.
    const perDay = new Map<string, Task[]>();
    for (const t of v.tasks) if (!t.cancelledAt && t.dueOn.startsWith('2026-12')) perDay.set(t.dueOn, [...(perDay.get(t.dueOn) ?? []), t]);
    const [busy, due] = [...perDay.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    expect(due.length).toBeGreaterThan(3);
    const busyCell = within(grid).getByRole('group', { name: fmtLong(busy) });
    const more = within(busyCell).getByRole('button', { name: new RegExp(`^\\d+ more on ${fmtLong(busy)}$`) });
    const shownInCell = within(busyCell).getAllByRole('button').length - 1 - (within(busyCell).queryByRole('button', { name: /away on/ }) ? 1 : 0);
    expect(shownInCell + Number(/^(\d+)/.exec(more.getAttribute('aria-label')!)![1])).toBeGreaterThanOrEqual(due.length);
    await user.click(more);
    const first = await screen.findAllByRole('button', { name: new RegExp(` · (Due|Due and goes out)`) });
    await user.click(first[first.length - 1]);
    await waitFor(() => expect(url()).toMatch(/\/projects\/calendar\?task=tk_/));
    expect(await screen.findByRole('dialog', undefined, LONG)).toBeInTheDocument();
  });

  it('filters by board, and leaves dropped work off', async () => {
    await openApp('/projects/calendar?board=pr', FOUNDER);
    const v = currentView();
    const grid = await screen.findByRole('group', { name: 'Calendar for December 2026' }, LONG);
    const chips = within(grid).getAllByRole('button', { name: / · PR · / });
    const first = '2026-11-30';
    const last = '2027-01-03';
    const expected = v.tasks.filter((t) => t.boardId === 'b_pr' && !t.cancelledAt && t.dueOn >= first && t.dueOn <= last);
    expect(chips.length).toBeGreaterThanOrEqual(Math.min(expected.length, 1));
    for (const c of within(grid).getAllByRole('button').filter((b) => / · (Due|Goes out)/.test(b.getAttribute('aria-label') ?? ''))) expect(c.getAttribute('aria-label')).toContain(' · PR · ');
    expect(screen.getByRole('combobox', { name: 'Board: PR' })).toBeInTheDocument();
  });
});

describe('every page, for everyone who may open it', () => {
  it.each([FOUNDER, 'u_meera', 'u_nihal', 'u_anjali', 'u_gokul', 'u_irene', 'u_sneha'])(
    '%s: all boards, each of their boards as a board and as a list, and the calendar',
    async (seat) => {
      const v = currentViewAs(seat);
      const boards = visibleBoards(v);
      expect(boards.length).toBeGreaterThan(0);
      // All boards opens as a kanban: a tab for each of their boards, and the month's cards under the kinds of stage.
      const all = monthRows(v, parseQuery(v, new URLSearchParams()));
      await openApp('/projects', seat);
      expect(await screen.findByRole('heading', { level: 1, name: 'All boards' }, LONG)).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Kanban' })).toBeChecked();
      await waitFor(() => expect(tabIds()).toEqual(['all', ...boards.map((b) => b.id)]), LONG);
      expect(kindCards().length).toBeGreaterThan(0);
      for (const el of kindCards()) expect(boards.some((b) => b.id === taskNow(el.dataset.task!).boardId)).toBe(true);
      expect(document.querySelector('[data-stage]')).toBeNull();
      expect(screen.getByLabelText('Month summary')).toHaveTextContent(`${all.book.planned} planned · ${all.book.delivered} delivered · ${all.book.open} open`);
      closeApp();
      await openApp('/projects?view=list', seat);
      expect(figure(await summary(), 'Planned')).toBe(v.tasks.filter((t) => t.workMonth === '2026-12').length);
      expect(everyBoardOnTabs()).toEqual(boards.map((b) => b.name).sort());
      closeApp();
      for (const b of boards) {
        const m = monthRows(v, parseQuery(v, new URLSearchParams(), b.id));
        await openApp(`/projects/board/${b.slug}`, seat);
        expect(await screen.findByRole('heading', { level: 1, name: b.name }, LONG)).toBeInTheDocument();
        if (boardCards(m).length) expect(document.querySelectorAll('[data-stage] [data-task]').length).toBeGreaterThan(0);
        else expect(screen.getByText(`Nothing on ${b.name} for December 2026`)).toBeInTheDocument();
        expect(!!screen.queryByRole('button', { name: 'New task' })).toBe(v.can('tasks.create'));
        closeApp();
        await openApp(`/projects/board/${b.slug}?view=list`, seat);
        expect(figure(await summary(), 'Planned')).toBe(m.book.planned);
        closeApp();
      }
      await openApp('/projects/calendar', seat);
      expect(await screen.findByRole('group', { name: 'Calendar for December 2026' }, LONG)).toBeInTheDocument();
      expect(within(screen.getByRole('list', { name: 'Board colours' })).getAllByRole('listitem')).toHaveLength(boards.length + 1);
    },
    90_000,
  );

  it('says so in words when there is nothing to show', async () => {
    await openApp('/projects?month=2025-01', FOUNDER);
    expect(await screen.findByText('Nothing counts toward January 2025 yet', undefined, LONG)).toBeInTheDocument();
    expect(screen.getByText('No task was promised for this month, and nothing was carried into it.')).toBeInTheDocument();
    closeApp();
    await openApp('/projects?q=zzqqxx', FOUNDER);
    expect(await screen.findByText('No cards match these filters', undefined, LONG)).toBeInTheDocument();
    closeApp();
    await openApp('/projects?view=list&q=zzqqxx', FOUNDER);
    expect(await screen.findByText('No tasks match these filters', undefined, LONG)).toBeInTheDocument();
    closeApp();
    await openApp('/projects/board/posters?q=zzqqxx', FOUNDER);
    expect(await screen.findByText('No cards match these filters', undefined, LONG)).toBeInTheDocument();
    closeApp();
    await openApp('/projects/board/posters?month=2025-01', FOUNDER);
    expect(await screen.findByText('Nothing on Posters for January 2025', undefined, LONG)).toBeInTheDocument();
    closeApp();
    await openApp('/projects/calendar?month=2025-01', FOUNDER);
    expect(await screen.findByText('Nothing is due or going out in January 2025 for these filters.', undefined, LONG)).toBeInTheDocument();
    closeApp();
    await openApp('/projects/nowhere', FOUNDER);
    expect(await screen.findByText('There is nothing at this address', undefined, LONG)).toBeInTheDocument();
  });

  it('another workspace sees its own work and none of this one’s', async () => {
    const SECOND = SEED.secondTenantId;
    await openApp('/projects', SEED.secondOwnerUserId, SECOND);
    expect(await screen.findByRole('heading', { level: 1, name: 'All boards' }, LONG)).toBeInTheDocument();
    for (const c of document.querySelectorAll<HTMLElement>('[data-task]')) expect(taskNow(c.dataset.task!).tenantId).toBe(SECOND);
    for (const id of tabIds().filter((x) => x !== 'all')) expect(tables().boards.find((b) => b.id === id)!.tenantId).toBe(SECOND);
    closeApp();
    await openApp('/projects?view=list', SEED.secondOwnerUserId, SECOND);
    await summary();
    const v = currentView();
    expect(v.tasks.every((t) => t.tenantId === SECOND)).toBe(true);
    expect(v.tasks).toHaveLength(tables().tasks.filter((t) => t.tenantId === SECOND).length);
    for (const r of document.querySelectorAll<HTMLElement>('tr[data-task]')) expect(taskNow(r.dataset.task!).tenantId).toBe(SECOND);
    const theirs = new Set(tables().boards.filter((b) => b.tenantId === SECOND).map((b) => b.slug));
    const ours = tables().boards.filter((b) => b.tenantId === REFORM && !b.archivedAt);
    expect(everyBoardOnTabs()).toEqual(v.activeBoards.map((b) => b.name).sort());
    closeApp();
    const onlyOurs = ours.find((b) => !theirs.has(b.slug));
    if (onlyOurs) {
      await openApp(`/projects/board/${onlyOurs.slug}`, SEED.secondOwnerUserId, SECOND);
      expect(await screen.findByText('There is no board at this address', undefined, LONG)).toBeInTheDocument();
    }
  });
});

describe('narrowing by the kind of stage', () => {
  it('shows only the work in stages of that kind, on every board, and each kind’s count is what choosing it shows', async () => {
    await openApp('/projects?view=list', FOUNDER);
    await summary();
    const v = currentView();
    const none = parseQuery(v, new URLSearchParams());
    const all = monthRows(v, none);
    const everything = [...all.own, ...all.carried];
    const choices = stageChoices(v, none);
    // In the order work passes through them, and between them every row that is in a stage at all.
    expect(choices.map((c) => c.kind)).toEqual(KIND_ORDER.filter((k) => choices.some((c) => c.kind === k)));
    expect(choices.map((c) => c.name)).toEqual(choices.map((c) => KIND_NAME[c.kind]));
    expect(choices.reduce((n, c) => n + c.count, 0)).toBe(everything.filter((r) => r.info.kind).length);
    expect(choices.filter((c) => c.count > 0).length).toBeGreaterThan(1);
    for (const c of choices) {
      const m = monthRows(v, parseQuery(v, new URLSearchParams(`stage=${c.kind}`)));
      const rows = [...m.own, ...m.carried];
      expect(rows, c.kind).toHaveLength(c.count);
      for (const r of rows) expect(r.info.kind).toBe(c.kind);
      // The month's figures are counted from the same rows, so they still add up.
      expect(m.book.planned).toBe(m.book.done + m.book.doneLate + m.book.open + m.book.dropped);
      // Every board at once: no board's own stage names to give.
      expect(c.stages).toEqual([]);
    }
    // The count follows the other filters, a state among them.
    const late = parseQuery(v, new URLSearchParams('state=late'));
    const lateRows = monthRows(v, late);
    expect(stageChoices(v, late).reduce((n, c) => n + c.count, 0)).toBe([...lateRows.own, ...lateRows.carried].filter((r) => r.info.kind).length);
    // A word that is not a kind of stage is no filter, and work that is not a task yet is in no stage.
    expect(parseQuery(v, new URLSearchParams('stage=nonsense')).stage).toBe('');
    expect(notCreated(v, parseQuery(v, new URLSearchParams('stage=todo')), agencyMonth(v, v.month))).toEqual([]);
  });

  it('is picked beside the other filters, travels with the board tabs, and comes off with the rest', async () => {
    const { user, url } = await openApp('/projects?view=list', FOUNDER);
    await summary();
    const v = currentView();
    const choices = stageChoices(v, parseQuery(v, new URLSearchParams()));
    const pick = choices.find((c) => c.count > 0 && c.kind !== 'todo') ?? choices.find((c) => c.count > 0)!;
    await user.click(screen.getByRole('combobox', { name: 'Stage' }));
    for (const c of choices) expect(await screen.findByRole('option', { name: new RegExp(`^${esc(c.name)}\\s*${c.count}$`) })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: new RegExp(`^${esc(pick.name)}\\s*${pick.count}$`) }));
    await waitFor(() => expect(url()).toBe(`/projects?view=list&stage=${pick.kind}`));
    expect(screen.getByRole('combobox', { name: `Stage: ${pick.name}` })).toBeInTheDocument();
    await waitFor(() => {
      const shown = [...document.querySelectorAll<HTMLElement>('tr[data-task]')];
      expect(shown.length).toBeGreaterThan(0);
      for (const r of shown) expect(v.kindOf(taskNow(r.dataset.task!).stageId)).toBe(pick.kind);
    });
    // The quick filters count within it, and every board's tab keeps it.
    const within_ = monthRows(v, parseQuery(v, new URLSearchParams(`stage=${pick.kind}`)));
    expect(chipCount('Still not done')).toBe([...within_.own, ...within_.carried].filter((r) => open(r.task)).length);
    for (const a of tabLinks()) expect(a.getAttribute('href')).toContain(`stage=${pick.kind}`);
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(url()).toBe('/projects?view=list'));
    expect(screen.getByRole('combobox', { name: 'Stage' })).toBeInTheDocument();
  });

  it('on one board, says which of that board’s own stages each kind takes in, and narrows its cards', async () => {
    await openApp('/projects', FOUNDER);
    const v = currentView();
    // A board with two stages of one kind, so a kind is more than a column.
    const board = visibleBoards(v).find((b) => KIND_ORDER.some((k) => v.stagesOf(b.id).filter((s) => s.kind === k).length > 1)) ?? visibleBoards(v)[0]!;
    closeApp();
    const { user, url } = await openApp(`/projects/board/${board.slug}`, FOUNDER);
    const x = currentView();
    const own = parseQuery(x, new URLSearchParams(), board.id);
    const choices = stageChoices(x, own);
    for (const c of choices) expect(c.stages).toEqual(x.stagesOf(board.id).filter((s) => s.kind === c.kind).map((s) => s.name));
    const pick = choices.find((c) => c.count > 0)!;
    await user.click(await screen.findByRole('combobox', { name: 'Stage' }, LONG));
    const many = choices.find((c) => c.stages.length > 1);
    if (many) expect(await screen.findByRole('option', { name: new RegExp(`^${esc(many.name)}\\s*${esc(many.stages.join(', '))}\\s*${many.count}$`) })).toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: new RegExp(`^${esc(pick.name)}`) }));
    await waitFor(() => expect(url()).toBe(`/projects/board/${board.slug}?stage=${pick.kind}`));
    await waitFor(() => {
      const cards = [...document.querySelectorAll<HTMLElement>('[data-task]:not(tr)')];
      expect(cards.length).toBeGreaterThan(0);
      for (const c of cards) expect(x.kindOf(taskNow(c.dataset.task!).stageId)).toBe(pick.kind);
    });
  });

  it('the list’s Stage column sorts by the kind of stage, whatever each board calls its stages', async () => {
    const { user } = await openApp('/projects?view=list&state=open', FOUNDER);
    await summary();
    const v = currentView();
    const own = await region(/its own work/);
    await user.click(within(own).getByRole('button', { name: /Stage/ }));
    const order = rowsIn(own).map((r) => v.kindOf(taskNow(r.dataset.task!).stageId));
    expect(order.length).toBeGreaterThan(1);
    const at = order.map((k) => KIND_ORDER.indexOf(k as StageKind));
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});
