// @vitest-environment jsdom
/**
 * My dashboard on screen: what is in a person's own hands, their team's work, and the two
 * cards that are switched together between "mine" and "my team".
 */
import { configure, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { homeFor } from '@/shell/nav';
import { closeApp, currentView, freshData, installDom, openApp, SEED, signInAs, tables } from '@/test/app';
import { myDash } from './mineCalc';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 60_000 });
beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const LONG = { timeout: 15_000 };
const idsIn = (el: HTMLElement) => [...el.querySelectorAll('[data-task]')].map((r) => r.getAttribute('data-task')!);
const viewOf = (userId: string) => {
  signInAs(userId);
  return currentView();
};

describe('my dashboard', () => {
  it('a designer lands on it: her pending work first, then her team’s, then overdue and deliverables switched together', async () => {
    const d = myDash(viewOf('u_anjali'));
    expect(d.pending.length).toBeGreaterThan(0);
    expect(d.hasTeam).toBe(true);
    const { user, url } = await openApp('/', 'u_anjali');
    await waitFor(() => expect(url()).toBe('/dashboard/me'), LONG);

    const mine = await screen.findByLabelText('My pending work', {}, LONG);
    expect(idsIn(mine)).toEqual(d.pending.slice(0, 8).map((i) => i.task.id));
    // Everything in her hands is hers to time from here.
    const first = d.pending.find((i) => i.responsible?.id === 'u_anjali')!;
    expect(within(mine.querySelector<HTMLElement>(`[data-task="${first.task.id}"]`)!).getByRole('button', { name: `Start timer on ${first.task.title}` })).toBeInTheDocument();
    if (d.pending.length > 8) expect(within(mine).getByRole('link', { name: `See all ${d.pending.length} in My work` })).toHaveAttribute('href', '/projects/my-work');

    const team = screen.getByLabelText('My team’s work');
    expect(idsIn(team)).toEqual(d.team.slice(0, 8).map((i) => i.task.id));
    expect(idsIn(team).some((id) => d.pending.some((i) => i.task.id === id))).toBe(false);

    // The two cards below start on her own.
    const overdue = () => screen.getByLabelText('Overdue now');
    const clients = () => [...screen.getByLabelText('Client deliverables').querySelectorAll('[data-client]')].map((li) => li.getAttribute('data-client'));
    expect(idsIn(overdue())).toEqual(d.overdue.mine.slice(0, 8).map((i) => i.task.id));
    expect(clients()).toEqual(d.clients.mine.map((c) => c.name));

    // One switch turns both to her team's.
    await user.click(within(screen.getByRole('radiogroup', { name: 'Whose overdue work and deliverables' })).getByRole('radio', { name: /^My team/ }));
    await waitFor(() => expect(url()).toBe('/dashboard/me?of=team'));
    expect(idsIn(overdue())).toEqual(d.overdue.team.slice(0, 8).map((i) => i.task.id));
    expect(clients()).toEqual(d.clients.team.map((c) => c.name));
    expect(d.clients.team.length).toBeGreaterThan(0);

    // A row opens its task.
    await user.click(within(mine.querySelector<HTMLElement>(`[data-task="${first.task.id}"]`)!).getAllByRole('button')[0]!);
    await waitFor(() => expect(url()).toContain(`task=${first.task.id}`));
  });

  it('the team’s work can be read one person at a time', async () => {
    const d = myDash(viewOf('u_meera'));
    const someone = d.team.find((i) => i.responsible)!.responsible!;
    const { url } = await openApp(`/dashboard/me?who=${someone.id}`, 'u_meera');
    const team = await screen.findByLabelText('My team’s work', {}, LONG);
    const theirs = d.team.filter((i) => i.responsible?.id === someone.id);
    expect(idsIn(team)).toEqual(theirs.slice(0, 8).map((i) => i.task.id));
    expect(url()).toBe(`/dashboard/me?who=${someone.id}`);
  });

  it('counts mine and my team’s apart, and every open task she may open is in exactly one of them', () => {
    const v = viewOf('u_anjali');
    const d = myDash(v);
    const open = v.tasks.filter((t) => !t.completedAt && !t.cancelledAt);
    expect(d.pending.length + d.team.length).toBe(open.length);
    expect(new Set([...d.pending, ...d.team].map((i) => i.task.id)).size).toBe(open.length);
    for (const i of d.overdue.mine) expect(d.pending).toContain(i);
    for (const i of d.overdue.team) expect(d.team).toContain(i);
    // Her own deliverables are a part of each client's whole month, never more than it.
    for (const c of d.clients.mine) {
      expect(c.delivered + c.open).toBe(c.planned);
      const whole = d.clients.team.find((x) => x.clientId === c.clientId);
      if (whole) expect(c.planned).toBeLessThanOrEqual(whole.planned);
    }
  });

  it('is for the people who do the work: the owner has none, and lands on the dashboards about everyone’s', async () => {
    const owner = viewOf(SEED.ownerUserId);
    expect(homeFor(owner)).toBe('/dashboard');
    // Someone who looks after everybody's work and has none of their own lands on another dashboard too.
    for (const m of tables().members.filter((x) => x.tenantId === SEED.reformTenantId && x.status === 'active')) {
      const v = viewOf(m.userId);
      const home = homeFor(v);
      if (home === '/dashboard/me') expect(v.session.role.system).not.toBe('owner');
      if (v.session.role.system === 'owner') expect(home).not.toBe('/dashboard/me');
    }
    await openApp('/dashboard/me', SEED.ownerUserId);
    expect(await screen.findByText('You do not have access to this page', {}, LONG)).toBeInTheDocument();
  });
});
