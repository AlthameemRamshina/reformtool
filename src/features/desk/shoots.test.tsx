// @vitest-environment jsdom
/**
 * /projects/shoots in the real app: who may see and plan, a shoot planned over a clash,
 * its statuses, the calendar, and what hangs off a shoot (tasks, expenses, crew load).
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitOf } from '@/domain/capacity';
import { fmtDate, fmtDayMonth, fmtDuration, fmtLong } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { closeApp, currentView, freshData, installDom, openApp, signInAs, tables, TODAY } from '@/test/app';
import { assignees } from '@/widgets/AssigneePicker';

// These tests walk whole flows through the real app; several agents' suites may be running at once.
vi.setConfig({ testTimeout: 30_000 });

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const shoots = () => tables().shoots.filter((s) => s.tenantId === 't_reform');
const shoot = (id: string) => tables().shoots.find((s) => s.id === id)!;
const december = () => shoots().filter((s) => s.date.startsWith('2026-12'));

describe('who may see and plan', () => {
  it('a designer sees the month’s shoots and can change nothing', async () => {
    const { user } = await openApp('/projects/shoots', 'u_anjali');
    const table = await screen.findByRole('table', { name: 'Shoots' });
    expect(within(table).getAllByRole('row').slice(1)).toHaveLength(december().length);
    expect(screen.queryByRole('button', { name: 'Plan a shoot' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
    await user.click(within(table).getByText('Trainer reels batch'));
    const panel = await screen.findByRole('dialog', { name: 'Trainer reels batch' });
    for (const name of ['Edit', 'Mark done', 'Cancel shoot']) expect(within(panel).queryByRole('button', { name })).not.toBeInTheDocument();
    // The crew member on leave that day is marked, for everyone who can see the shoot.
    expect(within(within(panel).getByRole('list', { name: 'Crew' })).getByText('On leave that day')).toBeInTheDocument();
  });

  it('the PR desk and accounts are refused', async () => {
    for (const seat of ['u_irene', 'u_ramesh']) {
      await openApp('/projects/shoots', seat);
      expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
      expect(screen.queryByText('Trainer reels batch')).not.toBeInTheDocument();
      closeApp();
    }
  });

  it('a team lead plans, and the list flags a planned shoot that already clashes', async () => {
    await openApp('/projects/shoots', 'u_vishnu');
    expect(await screen.findByRole('button', { name: 'Plan a shoot' })).toBeInTheDocument();
    const row = screen.getByText('Trainer reels batch').closest('tr')!;
    expect(within(row).getByText('1 clash')).toBeInTheDocument();
    expect(within(row).getByText('Today')).toBeInTheDocument();
    const cancelled = screen.getByText('Bridal reel').closest('tr')!;
    expect(within(cancelled).getByText('Cancelled')).toBeInTheDocument();
  });
});

describe('planning', () => {
  it('shows a crew member’s leave and other shoot before saving, and saves anyway', async () => {
    const { user } = await openApp('/projects/shoots', 'u_vishnu');
    await user.click(await screen.findByRole('button', { name: 'Plan a shoot' }));
    const form = await screen.findByRole('dialog', { name: 'Plan a shoot' });
    await user.type(within(form).getByLabelText(/^Shoot/), 'Gym walkthrough reel');
    expect(within(form).queryByRole('list', { name: 'Clashes' })).not.toBeInTheDocument();

    await user.click(within(form).getByLabelText('Crew'));
    const option = await screen.findByRole('option', { name: /Shaan/ });
    expect(option).toHaveTextContent('On leave');
    await user.click(option);
    await user.keyboard('{Escape}');

    // Today, 10:00 to 13:00: Shaan is on leave, and on another shoot from 10:30.
    const clashes = await within(form).findByRole('list', { name: 'Clashes' });
    expect(within(clashes).getAllByRole('listitem')).toHaveLength(2);
    expect(clashes).toHaveTextContent('is on leave that day');
    expect(clashes).toHaveTextContent('is also on “Trainer reels batch”');
    expect(within(form).getByText(/A clash is a warning, not a block/)).toBeInTheDocument();

    await user.click(within(form).getByRole('button', { name: 'Plan it anyway' }));
    await waitFor(() => expect(shoots().some((s) => s.title === 'Gym walkthrough reel')).toBe(true));
    const made = shoots().find((s) => s.title === 'Gym walkthrough reel')!;
    expect(made).toMatchObject({ date: TODAY, start: '10:00', end: '13:00', crewIds: ['u_shaan'], status: 'planned', createdBy: 'u_vishnu' });
    expect(await screen.findByText(/with 1 crew clash still to sort out/)).toBeInTheDocument();
    // The crew are told.
    expect(tables().notifications.some((n) => n.userId === 'u_shaan' && n.title === 'Shoot: Gym walkthrough reel')).toBe(true);
    expect(await screen.findByText('Gym walkthrough reel')).toBeInTheDocument();
  });

  it('refuses a shoot with no name or one that ends before it starts, in words', async () => {
    const { user } = await openApp('/projects/shoots', 'u_vishnu');
    const before = shoots().length;
    await user.click(await screen.findByRole('button', { name: 'Plan a shoot' }));
    const form = await screen.findByRole('dialog', { name: 'Plan a shoot' });
    const ends = within(form).getByLabelText(/^Ends/);
    await user.clear(ends);
    await user.type(ends, '09:00');
    await user.tab();
    await user.click(within(form).getByRole('button', { name: /Plan/ }));
    expect(await within(form).findByText('Name the shoot.')).toBeInTheDocument();
    expect(within(form).getByText('The shoot ends after it starts.')).toBeInTheDocument();
    expect(shoots()).toHaveLength(before);
  });

  it('counts a shoot once: the crew already on it are not charged for it again', async () => {
    const { user } = await openApp('/projects/shoots?shoot=sh_0006', 'u_vishnu');
    const s = shoot('sh_0006');
    const minutes = 7 * 60;
    signInAs('u_vishnu');
    const people = assignees(currentView(), { date: s.date });
    const badge = (userId: string, add: number): string => {
      const a = people.find((p) => p.userId === userId)!;
      expect(a.reason).toBe('work');
      const fit = fitOf(a.load, add, a.capacity);
      const left = a.capacity - a.load - add;
      return fit === 'over' ? `Over by ${fmtDuration(Math.max(0, -left))}` : fit === 'tight' ? 'Tight' : `${fmtDuration(left)} left`;
    };
    await user.click(within(await screen.findByRole('dialog', { name: 'Winter lookbook' })).getByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('dialog', { name: 'Change the shoot' });
    await user.click(within(form).getByLabelText('Crew'));
    // Hiba is on this shoot: her day already holds its seven hours.
    const onIt = await screen.findByRole('option', { name: /Hiba/ });
    expect(onIt).toHaveTextContent(badge('u_hiba', 0));
    expect(badge('u_hiba', 0)).not.toBe(badge('u_hiba', minutes));
    // Someone not on it would take the seven hours on top of their day.
    const notOnIt = await screen.findByRole('option', { name: /Gokul/ });
    expect(notOnIt).toHaveTextContent(badge('u_gokul', minutes));
  });

  it('changes a shoot: place, equipment and crew', async () => {
    const { user } = await openApp('/projects/shoots?shoot=sh_0007', 'u_vishnu');
    await user.click(within(await screen.findByRole('dialog', { name: 'Property stills and walkthrough' })).getByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('dialog', { name: 'Change the shoot' });
    const place = within(form).getByLabelText('Location');
    await user.clear(place);
    await user.type(place, 'Beach Road site office');
    expect(within(form).getByRole('link', { name: /Check it on the map/ })).toHaveAttribute('href', `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Beach Road site office')}`);
    await user.type(within(form).getByLabelText('Equipment'), 'Drone{Enter}');
    expect(within(within(form).getByRole('list', { name: 'Equipment list' })).getByText('Drone')).toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Save shoot' }));
    await waitFor(() => expect(shoot('sh_0007').location).toBe('Beach Road site office'));
    expect(shoot('sh_0007').kit).toContain('Drone');
    expect(shoot('sh_0007').status).toBe('planned');
  });
});

describe('statuses', () => {
  it('marks today’s shoot done, takes it back, and cancels it', async () => {
    const { user } = await openApp('/projects/shoots?shoot=sh_0004', 'u_vishnu');
    const panel = () => screen.findByRole('dialog', { name: 'Trainer reels batch' });
    await user.click(within(await panel()).getByRole('button', { name: 'Mark done' }));
    await waitFor(() => expect(shoot('sh_0004').status).toBe('done'));
    await user.click(await within(await panel()).findByRole('button', { name: 'Not done after all' }));
    await waitFor(() => expect(shoot('sh_0004').status).toBe('planned'));

    await user.click(await within(await panel()).findByRole('button', { name: 'Cancel shoot' }));
    await user.click(within(await screen.findByRole('dialog', { name: /^Cancel “Trainer reels batch”/ })).getByRole('button', { name: 'Cancel shoot' }));
    await waitFor(() => expect(shoot('sh_0004').status).toBe('cancelled'));
    const after = await panel();
    expect(await within(after).findByRole('button', { name: 'Plan it again' })).toBeInTheDocument();
    expect(within(after).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(within(after).getByText('This shoot was cancelled')).toBeInTheDocument();
  });

  it('does not offer "done" for a shoot that has not happened', async () => {
    await openApp('/projects/shoots?shoot=sh_0006', 'u_vishnu');
    const panel = await screen.findByRole('dialog', { name: 'Winter lookbook' });
    expect(within(panel).getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Mark done' })).not.toBeInTheDocument();
  });
});

describe('the calendar', () => {
  it('puts each shoot on its day and plans from a day', async () => {
    const { user } = await openApp('/projects/shoots?view=calendar', 'u_vishnu');
    const grid = await screen.findByRole('grid', { name: 'Shoots in December 2026' });
    for (const s of december()) expect(within(within(grid).getByRole('gridcell', { name: fmtLong(s.date) })).getByText(s.title)).toBeInTheDocument();
    await user.click(within(grid).getByRole('button', { name: `Plan a shoot on ${fmtDayMonth('2026-12-09')}` }));
    const form = await screen.findByRole('dialog', { name: 'Plan a shoot' });
    expect(within(form).getByLabelText(/^Date/)).toHaveTextContent(fmtDate('2026-12-09'));
  });

  it('keeps the view and month in the address, and a designer gets no plus buttons', async () => {
    const { user, url } = await openApp('/projects/shoots', 'u_anjali');
    await user.click(await screen.findByRole('radio', { name: /Calendar/ }));
    await waitFor(() => expect(url()).toContain('view=calendar'));
    expect(screen.queryByRole('button', { name: /^Plan a shoot on/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    await waitFor(() => expect(url()).toContain('month=2026-11'));
    expect(await screen.findByRole('grid', { name: 'Shoots in November 2026' })).toBeInTheDocument();
    expect(screen.getByText('Resort walkthrough')).toBeInTheDocument();
  });
});

describe('what hangs off a shoot', () => {
  it('lists its expenses, each currency on its own, with a way to add one', async () => {
    await openApp('/projects/shoots?month=2026-11&shoot=sh_0002', 'u_aisha');
    const panel = await screen.findByRole('dialog', { name: 'Resort walkthrough' });
    const linked = tables().expenses.filter((e) => e.shootId === 'sh_0002');
    expect(linked.length).toBe(2);
    const list = within(panel).getByRole('list', { name: 'Expenses on this shoot' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(linked.length);
    for (const e of linked) expect(within(list).getByText(fmtMoney(e.amount, e.currency))).toBeInTheDocument();
    expect(within(panel).getByText(fmtMoney(linked.reduce((a, e) => a + e.amount, 0), 'INR'))).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Add an expense' })).toHaveAttribute('href', '/hr/expenses?new=1&shootId=sh_0002');
    closeApp();

    // Someone who sees only their own claims sees only their own here too.
    await openApp('/projects/shoots?month=2026-11&shoot=sh_0002', 'u_dev');
    const mine = within(await screen.findByRole('dialog', { name: 'Resort walkthrough' })).getByRole('list', { name: 'Expenses on this shoot' });
    expect(within(mine).getAllByRole('listitem')).toHaveLength(linked.filter((e) => e.submittedBy === 'u_dev').length);
  });

  it('opens a linked task in the task drawer', async () => {
    const { user, url } = await openApp('/projects/shoots?month=2026-11&shoot=sh_0002', 'u_aisha');
    const panel = await screen.findByRole('dialog', { name: 'Resort walkthrough' });
    const first = tables().tasks.find((t) => t.id === shoot('sh_0002').taskIds[0])!;
    await user.click(within(panel).getAllByRole('button', { name: new RegExp(first.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })[0]);
    await waitFor(() => expect(url()).toMatch(/task=tk_/));
    // One drawer at a time: the shoot steps aside while the task is open.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Resort walkthrough' })).not.toBeInTheDocument());
  });
});
