// @vitest-environment jsdom
/**
 * The Work dashboard: tasks in each stage by person and by role, what is overdue, and each
 * client's deliverables for the month. Every figure is held against the stored tasks.
 */
import { screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { agencyMonth, taskInfo } from '@/data/select';
import { responsibleId } from '@/domain/tasks';
import { monthOfTs } from '@/lib/dates';
import { counters as taskLists } from '@/features/projects/filter';
import { seesWorkDashboard } from '@/shell/nav';
import { closeApp, currentView, freshData, installDom, NOW, openApp, SEED, signInAs } from '@/test/app';
import { holderOf, OPEN_KINDS, workDash } from './workCalc';

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const PATIENT = { timeout: 15_000 };
const FOUNDER = SEED.ownerUserId;
const tiles = () => screen.findByRole('region', { name: 'Work right now' }, PATIENT);
const figure = (row: HTMLElement, label: string | RegExp) => ((within(row).getByText(label).closest('.rounded-card') as HTMLElement).querySelector('.num')?.textContent ?? '').replace(/\s+/g, '');
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

describe('the counting', () => {
  it('every open task is in exactly one stage and on exactly one row, and the rows add up to the total', () => {
    signInAs(FOUNDER);
    const v = currentView();
    const d = workDash(v);
    const open = v.tasks.filter((t) => !t.completedAt && !t.cancelledAt);
    expect(d.open).toBe(open.length);
    expect(sum(OPEN_KINDS.map((k) => d.byKind[k]))).toBe(open.length);
    for (const k of OPEN_KINDS) expect(d.byKind[k], k).toBe(open.filter((t) => v.kindOf(t.stageId) === k).length);
    for (const rows of [d.people, d.roles]) {
      expect(sum(rows.map((r) => r.open))).toBe(d.open);
      expect(sum(rows.map((r) => r.late))).toBe(d.late);
      expect(sum(rows.map((r) => r.done))).toBe(d.done);
      for (const r of rows) expect(sum(OPEN_KINDS.map((k) => r.counts[k])), r.name).toBe(r.open);
      for (const k of OPEN_KINDS) expect(sum(rows.map((r) => r.counts[k])), k).toBe(d.total.counts[k]);
    }
    // A person's row is the work that is their turn now; work nobody is on has a row of its own.
    const somebody = d.people.find((r) => r.userId && r.counts.active > 0)!;
    expect(somebody.counts.active).toBe(open.filter((t) => v.kindOf(t.stageId) === 'active' && responsibleId(t, 'active') === somebody.userId).length);
    const nobody = d.people.find((r) => r.key === '');
    expect(nobody?.open ?? 0).toBe(open.filter((t) => holderOf(v, t) == null).length);
    expect(d.people[d.people.length - 1]!.key).toBe(nobody ? '' : d.people[d.people.length - 1]!.key);
    // A role's row is its people's rows together.
    for (const role of d.roles.filter((r) => r.key)) {
      const theirs = d.people.filter((p) => p.userId && v.member(p.userId)?.roleId === role.key);
      expect(sum(theirs.map((p) => p.open)), role.name).toBe(role.open);
      expect(role.sub).toBe(theirs.length === 1 ? '1 person' : `${theirs.length} people`);
    }
  });

  it('overdue, due soon, unowned and finished are what the task lists say', () => {
    signInAs(FOUNDER);
    const v = currentView();
    const d = workDash(v);
    const infos = v.tasks.filter((t) => !t.completedAt && !t.cancelledAt).map((t) => taskInfo(v, t));
    expect(d.late).toBe(infos.filter((i) => i.late).length);
    expect(d.late).toBeGreaterThan(0);
    expect(d.unassigned).toBe(infos.filter((i) => i.unassigned).length);
    const count = (state: string) => taskLists['/projects']!(v, new URLSearchParams(`state=${state}`), NOW, '/projects');
    expect(d.late).toBe(count('late'));
    expect(d.soon).toBe(count('soon'));
    expect(d.unassigned).toBe(count('unassigned'));
    expect(d.done).toBe(v.tasks.filter((t) => t.completedAt && !t.cancelledAt && monthOfTs(t.completedAt, v.tz) === v.month).length);
    // The longest overdue comes first.
    const lateDays = d.overdue.map((i) => i.task.dueOn);
    expect(lateDays).toEqual([...lateDays].sort());
  });

  it('each client’s month is the client’s own book, the furthest behind first', () => {
    signInAs(FOUNDER);
    const v = currentView();
    const d = workDash(v);
    const am = agencyMonth(v, v.month);
    expect(d.am.book).toEqual(am.book);
    expect(d.clients.map((m) => m.client.id).sort()).toEqual(am.clients.filter((m) => m.book.planned > 0).map((m) => m.client.id).sort());
    const share = d.clients.map((m) => m.book.delivered / m.book.planned);
    expect(share).toEqual([...share].sort((a, b) => a - b));
  });
});

describe('on screen', () => {
  it('the owner sees the tiles, the stages by person and by role, the overdue work and the clients’ months', async () => {
    signInAs(FOUNDER);
    const d = workDash(currentView());
    const { user, url } = await openApp('/dashboard/work');
    const row = await tiles();
    expect(figure(row, 'Open tasks')).toBe(String(d.open));
    expect(figure(row, 'Overdue')).toBe(String(d.late));
    expect(figure(row, 'Due in 7 days')).toBe(String(d.soon));
    expect(figure(row, 'Nobody on it')).toBe(String(d.unassigned));
    expect(figure(row, /^Finished in December$/)).toBe(String(d.done));
    expect(figure(row, 'December’s deliverables')).toBe(`${Math.round((d.am.book.delivered / d.am.book.planned) * 100)}%`);

    const people = screen.getByRole('table', { name: 'Tasks in each stage by person' });
    const rows = within(people).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(d.people.length + 1);
    const cells = (tr: HTMLElement) => within(tr).getAllByRole('cell').map((c) => c.textContent);
    const first = d.people[0]!;
    expect(cells(rows[0]!).slice(1)).toEqual([...OPEN_KINDS.map((k) => String(first.counts[k] || '—')), String(first.open), String(first.late || '—'), String(first.done || '—')]);
    expect(rows[0]).toHaveTextContent(first.name);
    expect(cells(rows[rows.length - 1]!)).toEqual(['All', ...OPEN_KINDS.map((k) => String(d.total.counts[k])), String(d.total.open), String(d.total.late), String(d.total.done)]);

    await user.click(screen.getByRole('radio', { name: 'By role' }));
    expect(url()).toContain('by=role');
    const roles = within(screen.getByRole('table', { name: 'Tasks in each stage by role' })).getAllByRole('row').slice(1);
    expect(roles).toHaveLength(d.roles.length + 1);
    expect(roles.slice(0, -1).map((r) => within(r).getAllByRole('cell')[0]!.textContent)).toEqual(d.roles.map((r) => `${r.name}${r.sub}`));

    const overdue = screen.getByLabelText('Overdue now');
    expect(within(overdue).getAllByRole('listitem')).toHaveLength(Math.min(8, d.late));
    expect(within(overdue).getAllByRole('listitem')[0]).toHaveTextContent(d.overdue[0]!.task.title);
    const clients = within(screen.getByLabelText('Client deliverables')).getAllByRole('listitem');
    expect(clients).toHaveLength(d.clients.length);
    expect(clients[0]).toHaveTextContent(d.clients[0]!.client.name);
    expect(clients[0]).toHaveTextContent(`${d.clients[0]!.book.delivered} of ${d.clients[0]!.book.planned}`);
  });

  it('a lead sees their part of it, told that it is a part; someone with no dashboard about work does not get it', async () => {
    signInAs('u_meera');
    const v = currentView();
    expect(seesWorkDashboard(v)).toBe(true);
    const d = workDash(v);
    await openApp('/dashboard/work');
    expect(figure(await tiles(), 'Open tasks')).toBe(String(d.open));
    expect(screen.getByText(/This counts the work you can open/)).toBeInTheDocument();
    closeApp();

    signInAs('u_anjali');
    expect(seesWorkDashboard(currentView())).toBe(false);
    await openApp('/dashboard/work');
    expect(screen.queryByRole('region', { name: 'Work right now' })).not.toBeInTheDocument();
    expect(await screen.findByText(/do not have access|not have access|Page not found|cannot open/i, {}, PATIENT)).toBeInTheDocument();
  });
});
