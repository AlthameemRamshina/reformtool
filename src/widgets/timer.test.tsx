// @vitest-environment jsdom
/**
 * The timer on screen: started, paused and stopped on a kanban card, on a row of My work, from
 * the top bar and on a line of today's report; what other people see of it; and what becomes of
 * a timer nobody stopped.
 */
import { act, configure, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startTimer } from '@/data/actions';
import { setNowForTests } from '@/data/clock';
import { responsibleId } from '@/domain/tasks';
import type { Task } from '@/domain/types';
import { fmtDuration, fmtLong } from '@/lib/dates';
import { closeApp, freshData, installDom, NOW, openApp, SEED, signInAs, tables, TODAY } from '@/test/app';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 60_000 });
beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const ME = 'u_anjali';
const LONG = { timeout: 15_000 };
/** Put the clock so many minutes after the test's own start. Screens that count time follow it. */
const later = (minutes: number) => act(() => setNowForTests(new Date(Date.parse(NOW) + minutes * 60_000).toISOString()));

const kindOf = (stageId: string) => tables().stages.find((s) => s.id === stageId)?.kind;
const open = (t: Task) => t.tenantId === SEED.reformTenantId && !t.completedAt && !t.cancelledAt;
const mineToday = () => tables().timeLogs.filter((l) => l.userId === ME && l.date === TODAY);
/** Open work that is her turn and has none of her time on it today. */
const hers = (month?: string) => tables().tasks.filter((t) => open(t) && (!month || t.workMonth === month) && responsibleId(t, kindOf(t.stageId)) === ME && !mineToday().some((l) => l.taskId === t.id));
const slugOf = (t: Task) => tables().boards.find((b) => b.id === t.boardId)!.slug;
const entryOn = (taskId: string) => tables().timeLogs.find((l) => l.userId === ME && l.taskId === taskId && l.date === TODAY);
const card = (id: string) => document.querySelector<HTMLElement>(`[data-task="${id}"]`);
const firstName = (userId: string) => tables().users.find((u) => u.id === userId)!.name.split(' ')[0]!;

describe('on a kanban card', () => {
  it('the person the task is given to starts it, sees it count, pauses, picks it up and stops; the card itself never opens', async () => {
    const task = hers('2026-12')[0]!;
    const { user, url } = await openApp(`/projects/board/${slugOf(task)}`, ME);
    await waitFor(() => expect(card(task.id)).toBeTruthy(), LONG);
    const timer = () => within(card(task.id)!).getByRole('group', { name: `Timer on ${task.title}` });
    expect(timer()).toHaveAttribute('data-timer', 'idle');
    expect(screen.queryByRole('group', { name: 'Timer running' })).not.toBeInTheDocument();

    later(0);
    await user.click(within(timer()).getByRole('button', { name: `Start timer on ${task.title}` }));
    await waitFor(() => expect(timer()).toHaveAttribute('data-timer', 'running'));
    expect(entryOn(task.id)).toMatchObject({ minutes: 0, timer: { state: 'running' } });
    // A press on the timer is not a press on the card.
    expect(url()).toBe(`/projects/board/${slugOf(task)}`);
    expect(within(timer()).queryByRole('button', { name: `Start timer on ${task.title}` })).not.toBeInTheDocument();

    later(5);
    await waitFor(() => expect(within(timer()).getByRole('timer')).toHaveTextContent(/^0:0[45]:\d\d$/));
    // It is in the top bar too, with what it is on.
    expect(screen.getByRole('group', { name: 'Timer running' })).toHaveTextContent(task.title);

    await user.click(within(timer()).getByRole('button', { name: `Pause timer on ${task.title}` }));
    await waitFor(() => expect(timer()).toHaveAttribute('data-timer', 'paused'));
    expect(timer()).toHaveTextContent('Paused · 5m');
    expect(entryOn(task.id)).toMatchObject({ minutes: 5, timer: { state: 'paused' } });
    expect(screen.queryByRole('group', { name: 'Timer running' })).not.toBeInTheDocument();

    // The break is not counted.
    later(20);
    await user.click(within(timer()).getByRole('button', { name: `Resume timer on ${task.title}` }));
    await waitFor(() => expect(timer()).toHaveAttribute('data-timer', 'running'));
    later(28);
    await user.click(within(timer()).getByRole('button', { name: `Stop timer on ${task.title}` }));
    expect(await screen.findByText(`13m on “${task.title}” today`)).toBeInTheDocument();
    await waitFor(() => expect(timer()).toHaveAttribute('data-timer', 'idle'));
    expect(timer()).toHaveTextContent('13m today');
    expect(mineToday().filter((l) => l.taskId === task.id)).toHaveLength(1);
    expect(entryOn(task.id)).toMatchObject({ minutes: 13, timer: null });

    // A card that is not hers has no timer to press.
    const other = tables().tasks.find((t) => open(t) && t.boardId === task.boardId && !t.steps.some((s) => s.userId === ME) && !t.helperIds.includes(ME) && card(t.id) != null);
    if (other) expect(within(card(other.id)!).queryByRole('group', { name: /^Timer on/ })).not.toBeInTheDocument();
  });

  it('whoever reads her time sees on the card that it is being timed, and has no timer of their own there', async () => {
    signInAs(ME);
    const task = hers('2026-12')[0]!;
    later(0);
    await startTimer(task.id);
    await openApp(`/projects/board/${slugOf(task)}`, SEED.ownerUserId);
    await waitFor(() => expect(card(task.id)).toBeTruthy(), LONG);
    const pill = () => card(task.id)!.querySelector<HTMLElement>('[data-working]')!;
    expect(pill()).toHaveTextContent(`${firstName(ME)} · 0m`);
    later(45);
    await waitFor(() => expect(pill()).toHaveTextContent(`${firstName(ME)} · 45m`));
    expect(pill().getAttribute('aria-label')).toBe(`${tables().users.find((u) => u.id === ME)!.name} is timing this now: 45m today`);
    expect(within(card(task.id)!).queryByRole('group', { name: /^Timer on/ })).not.toBeInTheDocument();
  });
});

describe('on My work and in the top bar', () => {
  it('a row starts it, the day’s figure counts it, and it is stopped from the bar above any page', async () => {
    const before = mineToday().reduce((n, l) => n + l.minutes, 0);
    const { user } = await openApp('/projects/my-work', ME);
    const strip = () => screen.getByRole('group', { name: 'Today at a glance' });
    await waitFor(() => expect(document.querySelector('[data-task]')).toBeTruthy(), LONG);
    const mine = new Set(hers().map((t) => t.id));
    const row = [...document.querySelectorAll<HTMLElement>('[data-task]')].find((r) => mine.has(r.getAttribute('data-task')!) && within(r).queryByRole('button', { name: /^Start timer on/ }))!;
    const id = row.getAttribute('data-task')!;
    const title = tables().tasks.find((t) => t.id === id)!.title;

    later(0);
    await user.click(within(row).getByRole('button', { name: `Start timer on ${title}` }));
    const bar = await screen.findByRole('group', { name: 'Timer running' });
    expect(bar).toHaveTextContent(title);
    expect(strip()).toHaveTextContent('with the timer that is running');
    later(12);
    await waitFor(() => expect(strip()).toHaveTextContent(`Logged today${fmtDuration(before + 12)}`));

    await user.click(within(bar).getByRole('button', { name: `Stop timer on ${title}` }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Timer running' })).not.toBeInTheDocument());
    expect(entryOn(id)).toMatchObject({ minutes: 12, timer: null });
    expect(strip()).toHaveTextContent(`Logged today${fmtDuration(before + 12)}`);
  });
});

describe('on today’s work report', () => {
  it('the timer’s line is there as it counts; paused, its time is typed over; and the day is handed in once nothing is counting', async () => {
    signInAs(ME);
    const task = hers('2026-12')[0]!;
    const before = mineToday().reduce((n, l) => n + l.minutes, 0);
    later(0);
    await startTimer(task.id);
    later(30);
    const { user } = await openApp('/projects/reports', ME);
    const box = await screen.findByLabelText(`Report for ${fmtLong(TODAY)}`, {}, LONG);
    const line = () => within(within(box).getByRole('list', { name: 'Tasks worked on' })).getByRole('listitem', { name: task.title });

    // Started on the task, it is on the report with nothing typed: counting, and not yet a number to edit.
    expect(line()).toHaveAttribute('data-timer', 'running');
    expect(within(line()).getByRole('timer')).toHaveTextContent(/^0:(29|30):\d\d$/);
    expect(line()).toHaveTextContent('Timer running since 11:30 AM');
    expect(within(line()).queryByLabelText(`Time spent on ${task.title}`)).not.toBeInTheDocument();
    expect(screen.getByTestId('report-total')).toHaveTextContent(fmtDuration(before + 30));

    // A day is not handed in while a timer on it is still counting.
    await user.click(within(box).getByRole('button', { name: 'Submit report' }));
    expect(await screen.findByText(`The timer is still running on “${task.title}”. Pause or stop it, then hand the report in.`)).toBeInTheDocument();
    expect(tables().workReports.some((r) => r.userId === ME && r.date === TODAY && r.submittedAt)).toBe(false);

    // Paused from its line, the time is hers to correct.
    await user.click(within(line()).getByRole('button', { name: `Pause timer on ${task.title}` }));
    await waitFor(() => expect(line()).toHaveAttribute('data-timer', 'paused'));
    const time = within(line()).getByLabelText(`Time spent on ${task.title}`);
    expect(time).toHaveValue('30m');
    await user.clear(time);
    await user.type(time, '25m');
    await user.tab();
    await user.type(within(line()).getByLabelText(`Remark on ${task.title}`), 'Layout');
    expect(screen.getByTestId('report-total')).toHaveTextContent(fmtDuration(before + 25));
    await user.click(within(box).getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(entryOn(task.id)).toMatchObject({ minutes: 25, note: 'Layout', timer: { state: 'paused' } }));

    // Picked up again from the same line, and stopped there.
    later(40);
    await user.click(within(line()).getByRole('button', { name: `Resume timer on ${task.title}` }));
    await waitFor(() => expect(line()).toHaveAttribute('data-timer', 'running'));
    later(50);
    await user.click(within(line()).getByRole('button', { name: `Stop timer on ${task.title}` }));
    await waitFor(() => expect(line()).not.toHaveAttribute('data-timer'));
    expect(within(line()).getByLabelText(`Time spent on ${task.title}`)).toHaveValue('35m');
    expect(entryOn(task.id)).toMatchObject({ minutes: 35, timer: null });

    await user.click(within(box).getByRole('button', { name: 'Submit report' }));
    await waitFor(() => expect(screen.getByTestId('report-state')).toHaveTextContent(/Handed in/));
    expect(tables().timeLogs.filter((l) => l.userId === ME && l.date === TODAY && l.taskId === task.id).map((l) => [l.minutes, l.note])).toEqual([[35, 'Layout']]);
  });
});

describe('a timer nobody stopped', () => {
  it('is said the next day, with the way to that day’s report, where saving the real time closes it', async () => {
    signInAs(ME);
    const task = hers('2026-12')[0]!;
    later(0);
    await startTimer(task.id);
    // Nine the next morning. From 11:30 to midnight is twelve and a half hours.
    act(() => setNowForTests('2026-12-03T03:30:00.000Z'));
    const { user, url } = await openApp('/projects/reports', ME);
    expect(await screen.findByText(`A timer was left running on ${fmtLong(TODAY)}`, {}, LONG)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`“${task.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}” counted until midnight: 12h 30m`))).toBeInTheDocument();
    // Nothing is running today: the top bar has no timer.
    expect(screen.queryByRole('group', { name: 'Timer running' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Open that day' }));
    await waitFor(() => expect(url()).toBe(`/projects/reports?day=${TODAY}`));
    const box = await screen.findByLabelText(`Report for ${fmtLong(TODAY)}`, {}, LONG);
    const line = () => within(within(box).getByRole('list', { name: 'Tasks worked on' })).getByRole('listitem', { name: task.title });
    expect(line()).toHaveAttribute('data-timer', 'left');
    expect(within(box).getByText('A timer was left running on this day')).toBeInTheDocument();
    const time = within(line()).getByLabelText(`Time spent on ${task.title}`);
    expect(time).toHaveValue('12h 30m');
    // A day that is over has no timer to press.
    expect(within(line()).queryByRole('button', { name: /timer on/ })).not.toBeInTheDocument();

    await user.clear(time);
    await user.type(time, '1h 30m');
    await user.tab();
    await user.click(within(box).getByRole('button', { name: /^Save (draft|changes)$/ }));
    await waitFor(() => expect(tables().timeLogs.find((l) => l.userId === ME && l.taskId === task.id && l.date === TODAY)).toMatchObject({ minutes: 90, timer: null }));
    await waitFor(() => expect(line()).not.toHaveAttribute('data-timer'));
    expect(screen.queryByText(/A timer was left running/)).not.toBeInTheDocument();
  });
});
