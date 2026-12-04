// @vitest-environment jsdom
/**
 * A client's month in the real app: last month, this month and next month for the client
 * that fell behind; the paused, lapsed and onboarding clients; creating a month's tasks;
 * raising and lowering a plan mid-month; and renewing a lapsed retainer.
 *
 * Every number on the screen is compared with `clientMonth`, the one place a month is
 * worked out, and the six figures of the book must add up to what was planned.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMonth, removePause } from '@/data/actions';
import { clientMonth, type ClientMonth } from '@/data/select';
import { planFor } from '@/domain/plans';
import { closeApp, currentView, freshData, installDom, openApp, signInAs, tables } from '@/test/app';
import { filterClients } from './filter';

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const BOOK_KEYS = ['planned', 'done', 'doneLate', 'inProgress', 'notStarted', 'dropped'] as const;
type Shown = Record<(typeof BOOK_KEYS)[number], number>;
/** The six figures the Deliverables tab shows. */
const shownBook = (): Shown => Object.fromEntries(BOOK_KEYS.map((k) => [k, Number(screen.getByTestId(`book-${k}`).textContent)])) as Shown;
const bookOfMonth = (m: ClientMonth): Shown => Object.fromEntries(BOOK_KEYS.map((k) => [k, m.book[k]])) as Shown;
const monthOf = (clientId: string, month: string) => clientMonth(currentView(), clientId, month)!;
const linesTable = (month: string) => screen.findByRole('table', { name: `Deliverables for ${month}` });
const planTasks = (clientId: string, month: string, lineKey?: string) => tables().tasks.filter((t) => t.clientId === clientId && t.workMonth === month && t.origin === 'plan' && (!lineKey || t.planLineKey === lineKey));
const fates = (list: HTMLElement) => {
  const n = { cleared: 0, dropped: 0, still_open: 0 };
  for (const el of list.querySelectorAll<HTMLElement>('[data-fate]')) n[el.dataset.fate as keyof typeof n]++;
  return n;
};

/** The book on screen is the month's book, and it adds up. */
function expectReconciled(m: ClientMonth): Shown {
  const shown = shownBook();
  expect(shown).toEqual(bookOfMonth(m));
  expect(shown.done + shown.doneLate + shown.inProgress + shown.notStarted + shown.dropped).toBe(shown.planned);
  expect(screen.getByTestId('book-sum')).toHaveTextContent(`${shown.planned} planned = ${shown.done} delivered + ${shown.doneLate} delivered late + ${shown.inProgress} in progress + ${shown.notStarted} not started + ${shown.dropped} dropped`);
  return shown;
}

describe('the client that fell behind, month by month', () => {
  it('last month: how it ended, what was late, dropped or still open, and what it had carried in', async () => {
    const { user } = await openApp('/clients/c_02?tab=deliverables&month=2026-11', 'u_nihal');
    const table = await linesTable('November 2026');
    const m = monthOf('c_02', '2026-11');
    expect(m.phase).toBe('past');
    const shown = expectReconciled(m);
    // This is the month the sample data lets slip: every kind of unfinished work is in it.
    expect(shown.doneLate).toBeGreaterThan(0);
    expect(shown.dropped).toBeGreaterThan(0);
    expect(shown.inProgress + shown.notStarted).toBeGreaterThan(0);
    expect(shown.done).toBeLessThan(shown.planned);

    // One row per plan line, and a line's rows are the tasks behind its numbers.
    for (const l of m.lines) expect(within(table).getByRole('button', { name: `Show the tasks of ${l.name}` })).toBeInTheDocument();
    const reels = m.lines.find((l) => l.name === 'Reels')!;
    await user.click(within(table).getByRole('button', { name: 'Show the tasks of Reels' }));
    expect(within(await screen.findByRole('list', { name: 'Tasks of Reels' })).getAllByRole('listitem')).toHaveLength(reels.tasks.length);
    expect(reels.tasks.length).toBe(reels.book.planned);

    // What was not delivered inside the month, and where each piece went.
    const stillOpen = m.book.open - m.book.notCreated;
    expect(screen.getByTestId('unfinished-sum')).toHaveTextContent(`${m.book.doneLate} delivered late · ${stillOpen} still open today · ${m.book.dropped} dropped`);
    const unfinished = screen.getByRole('list', { name: 'Unfinished work of November 2026' });
    expect(within(unfinished).getAllByRole('listitem')).toHaveLength(m.book.doneLate + stillOpen + m.book.dropped);
    expect(within(unfinished).getAllByText(/^Carried into December 2026/).length).toBe(stillOpen);

    // What November itself had inherited, with the fate of each piece.
    expect(m.carry.total).toBe(m.carriedIn.length);
    expect(m.carry.total).toBeGreaterThan(0);
    expect(screen.getByTestId('carry-sum')).toHaveTextContent(`${m.carry.total} still open when November began: ${m.carry.cleared} cleared during the month · ${m.carry.dropped} dropped · ${m.carry.stillOpen} still open when it ended`);
    expect(fates(screen.getByRole('list', { name: 'Carried-in work' }))).toEqual({ cleared: m.carry.cleared, dropped: m.carry.dropped, still_open: m.carry.stillOpen });

    // A month that is over is read, not changed.
    expect(screen.queryByRole('button', { name: 'Create this month’s tasks' })).not.toBeInTheDocument();
    expect(table).toHaveTextContent(m.pace.label);
  });

  it('this month: its own plan, and everything last month left open carried into it', async () => {
    await openApp('/clients/c_02?tab=deliverables', 'u_nihal');
    await linesTable('December 2026');
    const m = monthOf('c_02', '2026-12');
    expect(m.phase).toBe('current');
    const shown = expectReconciled(m);
    expect(shown.planned).toBe(planFor(tables().planVersions.filter((p) => p.clientId === 'c_02'), '2026-12')!.lines.reduce((n, l) => n + l.count, 0));

    // Delivered against the plan, with the marker where the month has got to.
    const bar = screen.getByRole('progressbar', { name: /delivered against the plan/ });
    expect(bar).toHaveAttribute('aria-valuenow', String(m.pace.done));
    expect(bar).toHaveAttribute('aria-valuemax', String(m.pace.planned));
    expect(screen.getByTestId('glance-done')).toHaveTextContent(String(m.pace.done));
    expect(screen.getByTestId('glance-owed')).toHaveTextContent(String(m.pace.planned));
    expect(m.pace.planned).toBe(m.book.planned - m.book.dropped);

    // November's open work has not vanished: each piece is listed here as carried in.
    const november = monthOf('c_02', '2026-11');
    const leftOpen = november.tasks.filter((t) => t.origin === 'plan' && !t.completedAt && !t.cancelledAt);
    expect(leftOpen.length).toBe(november.book.open);
    const carriedIds = new Set(m.carriedIn.map((c) => c.task.id));
    for (const t of leftOpen) expect(carriedIds.has(t.id), `${t.title} of November is carried into December`).toBe(true);
    // And it is not counted twice: carried work is no part of December's own book.
    expect(m.tasks.some((t) => carriedIds.has(t.id))).toBe(false);

    expect(screen.getByTestId('carry-sum')).toHaveTextContent(`${m.carry.total} still open when December began: ${m.carry.cleared} cleared this month · ${m.carry.dropped} dropped · ${m.carry.stillOpen} still open today`);
    const list = screen.getByRole('list', { name: 'Carried-in work' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(m.carriedIn.length);
    expect(fates(list)).toEqual({ cleared: m.carry.cleared, dropped: m.carry.dropped, still_open: m.carry.stillOpen });
    expect(m.carry.cleared + m.carry.dropped + m.carry.stillOpen).toBe(m.carry.total);
    // Carried from more than one month back.
    expect(new Set(m.carriedIn.map((c) => c.fromMonth)).size).toBeGreaterThan(1);

    // Work asked for outside the plan is kept apart from the pace.
    expect(m.extras.length).toBeGreaterThan(0);
    expect(within(screen.getByRole('list', { name: 'Work outside the plan' })).getAllByRole('listitem')).toHaveLength(m.extras.length);
    expect(screen.getByTestId('extras-sum')).toHaveTextContent(`${m.extrasBook.planned} outside the plan`);
    // Everything exists already, so there is nothing to create.
    expect(m.book.notCreated).toBe(0);
    expect(screen.queryByRole('button', { name: 'Create this month’s tasks' })).not.toBeInTheDocument();
  });

  it('next month: read as the plan promises, nothing created, nothing written', async () => {
    const { user, url } = await openApp('/clients/c_02?tab=deliverables', 'u_nihal');
    await linesTable('December 2026');
    const before = tables().tasks.length;
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    await waitFor(() => expect(url()).toBe('/clients/c_02?tab=deliverables&month=2027-01'));
    await linesTable('January 2027');
    const m = monthOf('c_02', '2027-01');
    expect(m.phase).toBe('future');
    const shown = expectReconciled(m);
    expect(shown.planned).toBeGreaterThan(0);
    expect(shown).toEqual({ planned: shown.planned, done: 0, doneLate: 0, inProgress: 0, notStarted: shown.planned, dropped: 0 });
    expect(m.book.notCreated).toBe(shown.planned);

    expect(screen.getByText('Not created: January 2027’s tasks do not exist yet')).toBeInTheDocument();
    const preview = screen.getByRole('list', { name: 'What would be created' });
    const counts = within(preview)
      .getAllByRole('listitem')
      .map((li) => Number(li.querySelector('b')!.textContent));
    expect(counts).toHaveLength(m.lines.length);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(shown.planned);
    expect(screen.queryByRole('button', { name: 'Create this month’s tasks' })).not.toBeInTheDocument();
    expect(tables().tasks).toHaveLength(before);

    // Back to this month drops the month from the address.
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    await waitFor(() => expect(url()).toBe('/clients/c_02?tab=deliverables'));
    await linesTable('December 2026');
  });

  it('the overview and the list tell the same month as the Deliverables tab', async () => {
    await openApp('/clients/c_02', 'u_nihal');
    const m = monthOf('c_02', '2026-12');
    expect(await screen.findByTestId('glance-done')).toHaveTextContent(String(m.pace.done));
    expect(screen.getByTestId('glance-owed')).toHaveTextContent(String(m.pace.planned));
    const row = filterClients(currentView(), new URLSearchParams()).find((r) => r.client.id === 'c_02')!;
    expect(row.month.book).toEqual(m.book);
    expect(row.carriedOpen).toBe(m.carry.stillOpen);
  });
});

describe('months a retainer does not fully cover', () => {
  it('a paused client owes its share of the month, and the page says why', async () => {
    await openApp('/clients/c_06?tab=deliverables', 'u_tara');
    await linesTable('December 2026');
    const m = monthOf('c_06', '2026-12');
    expect(m.partial).toBe(true);
    const shown = expectReconciled(m);
    const full = planFor(tables().planVersions.filter((p) => p.clientId === 'c_06'), '2026-12')!.lines.reduce((n, l) => n + l.count, 0);
    expect(shown.planned).toBeGreaterThan(0);
    expect(shown.planned).toBeLessThan(full);
    expect(screen.getByText(`The retainer covers ${m.coverage!.days.length} of ${m.coverage!.total} working days in December 2026`)).toBeInTheDocument();
    expect(screen.getByText(/paused 1 Dec to 11 Dec \(Store renovation/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the retainer' })).toHaveAttribute('href', '/clients/c_06?tab=retainer');
    // A full month, before the pause, is shown in full.
    expect(monthOf('c_06', '2026-11').book.planned).toBe(full);
  });

  it('a lapsed client owes nothing this month, and its open work is called out', async () => {
    await openApp('/clients/c_07?tab=deliverables', 'u_tara');
    expect(await screen.findByText('The retainer lapsed before December 2026')).toBeInTheDocument();
    const m = monthOf('c_07', '2026-12');
    expect(shownBook()).toEqual({ planned: 0, done: 0, doneLate: 0, inProgress: 0, notStarted: 0, dropped: 0 });
    expect(planTasks('c_07', '2026-12')).toHaveLength(0);
    expect(m.carry.stillOpen).toBeGreaterThan(0);
    expect(screen.getByText(new RegExp(`${m.carry.stillOpen} tasks from earlier months are still open with no retainer behind them`))).toBeInTheDocument();
    expect(screen.getByText('Nothing is owed for December 2026')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the retainer' })).toHaveAttribute('href', '/clients/c_07?tab=retainer');
    expect(screen.queryByRole('button', { name: 'Create this month’s tasks' })).not.toBeInTheDocument();
    // The work it still has open is listed, not hidden with the plan.
    expect(within(screen.getByRole('list', { name: 'Carried-in work' })).getAllByRole('listitem')).toHaveLength(m.carriedIn.length);
  });

  it('an onboarding client is before its retainer now, and owes its plan from the month it starts', async () => {
    const { user } = await openApp('/clients/c_10?tab=deliverables', 'u_tara');
    expect(await screen.findByText('December 2026 is before the retainer')).toBeInTheDocument();
    const now = monthOf('c_10', '2026-12');
    expect(shownBook().planned).toBe(0);
    // Set-up work done before the retainer is outside the plan, and is still shown.
    expect(now.extras.length).toBeGreaterThan(0);
    expect(within(screen.getByRole('list', { name: 'Work outside the plan' })).getAllByRole('listitem')).toHaveLength(now.extras.length);

    await user.click(screen.getByRole('button', { name: 'Next month' }));
    await linesTable('January 2027');
    const next = monthOf('c_10', '2027-01');
    const shown = expectReconciled(next);
    expect(shown.planned).toBe(tables().planVersions.find((p) => p.clientId === 'c_10')!.lines.reduce((n, l) => n + l.count, 0));
    expect(screen.queryByText(/is before the retainer/)).not.toBeInTheDocument();
  });

  it('a month that began part-way owes its share by working days', async () => {
    await openApp('/clients/c_05?tab=deliverables&month=2026-11', 'u_tara');
    await linesTable('November 2026');
    const m = monthOf('c_05', '2026-11');
    expect(m.partial).toBe(true);
    expectReconciled(m);
    expect(screen.getByText(`The retainer covers ${m.coverage!.days.length} of ${m.coverage!.total} working days in November 2026`)).toBeInTheDocument();
    expect(m.book.planned).toBeLessThan(monthOf('c_05', '2026-12').book.planned);
  });
});

describe('creating a month’s tasks', () => {
  it('a month that owes more than its boards hold says “not created”, and one click creates only what is missing', async () => {
    const { user } = await openApp('/clients/c_06?tab=retainer', 'u_tara');
    // Taking the pause off makes December owe the whole plan again.
    const pauses = await screen.findByRole('table', { name: 'Pauses on this retainer' });
    await user.click(within(pauses).getByRole('button', { name: 'Remove' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Remove this pause?' })).getByRole('button', { name: 'Remove the pause' }));
    await waitFor(() => expect(tables().retainers.find((r) => r.id === 'rt_nil')!.pauses).toHaveLength(0));
    expect(tables().clients.find((c) => c.id === 'c_06')!.status).toBe('active');

    await user.click(screen.getByRole('tab', { name: /Deliverables/ }));
    await linesTable('December 2026');
    const before = monthOf('c_06', '2026-12');
    const existing = planTasks('c_06', '2026-12').length;
    const missing = before.book.notCreated;
    expect(missing).toBeGreaterThan(0);
    expect(before.book.planned).toBe(existing + missing);
    expectReconciled(before);
    expect(screen.getByText(`Not created: ${missing} tasks of December 2026 do not exist yet`)).toBeInTheDocument();
    const preview = screen.getByRole('list', { name: 'What would be created' });
    expect(
      within(preview)
        .getAllByRole('listitem')
        .reduce((n, li) => n + Number(li.querySelector('b')!.textContent), 0),
    ).toBe(missing);

    await user.click(screen.getByRole('button', { name: 'Create this month’s tasks' }));
    await waitFor(() => expect(planTasks('c_06', '2026-12')).toHaveLength(existing + missing));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Create this month’s tasks' })).not.toBeInTheDocument());
    const after = monthOf('c_06', '2026-12');
    expect(after.book.notCreated).toBe(0);
    expect(after.book.planned).toBe(before.book.planned);
    expectReconciled(after);
    expect(screen.queryByText(/^Not created:/)).not.toBeInTheDocument();
    // Every new task is one of the plan's, numbered once.
    const seqs = planTasks('c_06', '2026-12').map((t) => `${t.planLineKey}#${t.seq}`);
    expect(new Set(seqs).size).toBe(seqs.length);
    // Running it again creates nothing.
    expect(await createMonth('c_06', '2026-12')).toBe(0);
    expect(planTasks('c_06', '2026-12')).toHaveLength(existing + missing);
  });

  it('someone who cannot create tasks is told who can, and is not offered the button', async () => {
    signInAs('u_tara');
    await removePause('rt_nil', '2026-12-01');
    await openApp('/clients/c_06?tab=deliverables', 'u_anjali');
    await linesTable('December 2026');
    expect(screen.getByText(/^Not created: \d+ tasks of December 2026 do not exist yet$/)).toBeInTheDocument();
    expect(screen.getByText(/The account manager can create them\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create this month’s tasks' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit plan' })).not.toBeInTheDocument();
  });
});

describe('changing a plan mid-month', () => {
  const postersCount = (effectiveMonth: string) => tables().planVersions.find((p) => p.clientId === 'c_03' && p.effectiveMonth === effectiveMonth)?.lines.find((l) => l.key === 'pl_tid_posters')?.count;

  it('raising a count creates the extra tasks now; lowering it leaves the surplus to be dropped; last month is never rewritten', async () => {
    const { user } = await openApp('/clients/c_03?tab=plan', 'u_nihal');
    const editor = (await screen.findByText('Deliverable plan')).closest<HTMLElement>('[aria-label="Plan editor"]')!;
    const november = monthOf('c_03', '2026-11').book;
    const start = monthOf('c_03', '2026-12').book.planned;
    const posters = planTasks('c_03', '2026-12', 'pl_tid_posters').length;
    const versionsBefore = tables().planVersions.filter((p) => p.clientId === 'c_03').length;
    expect(screen.getByTestId('plan-total')).toHaveTextContent(String(start));
    expect(screen.getByRole('button', { name: 'Save plan' })).toBeDisabled();

    // ---- raise by two
    await user.click(within(editor).getByRole('button', { name: 'One more Posters' }));
    await user.click(within(editor).getByRole('button', { name: 'One more Posters' }));
    expect(screen.getByTestId('plan-total')).toHaveTextContent(String(start + 2));
    expect(screen.getByTestId('plan-creates')).toHaveTextContent('Create 2 tasks');
    expect(screen.getByTestId('plan-surplus')).toHaveTextContent('Leave 0 tasks over');
    // Nothing is written until it is saved.
    expect(planTasks('c_03', '2026-12', 'pl_tid_posters')).toHaveLength(posters);

    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByTestId('plan-result')).toHaveTextContent('2 tasks created for December 2026.');
    expect(screen.getByTestId('plan-result')).toHaveTextContent('Past months are never rewritten');
    expect(postersCount('2026-12')).toBe(posters + 2);
    expect(tables().planVersions.filter((p) => p.clientId === 'c_03')).toHaveLength(versionsBefore + 1);
    expect(planTasks('c_03', '2026-12', 'pl_tid_posters')).toHaveLength(posters + 2);
    expect(monthOf('c_03', '2026-12').book.planned).toBe(start + 2);
    // The version November ran under still says what it said, and November reads as it did.
    expect(postersCount('2026-10')).toBe(posters);
    expect(monthOf('c_03', '2026-11').book).toEqual(november);
    expect(monthOf('c_03', '2026-11').version!.effectiveMonth).toBe('2026-10');
    expect(document.querySelector('[aria-label="Plan history"]')).toHaveTextContent(`Posters ${posters} → ${posters + 2}`);

    // ---- lower by three: one below where the month began
    for (let i = 0; i < 3; i++) await user.click(within(editor).getByRole('button', { name: 'One fewer Posters' }));
    expect(screen.getByTestId('plan-creates')).toHaveTextContent('Create 0 tasks');
    const surplus = Number(/Leave (\d+) tasks? over/.exec(screen.getByTestId('plan-surplus').textContent ?? '')![1]);
    // The two just created are untouched, so at least those are over.
    expect(surplus).toBeGreaterThanOrEqual(2);
    expect(surplus).toBeLessThanOrEqual(3);

    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    await waitFor(() => expect(postersCount('2026-12')).toBe(posters - 1));
    // The same month's version is changed, not stacked.
    expect(tables().planVersions.filter((p) => p.clientId === 'c_03')).toHaveLength(versionsBefore + 1);
    // Lowering deletes nothing: the tasks are still there, and still owed until someone drops them.
    expect(planTasks('c_03', '2026-12', 'pl_tid_posters')).toHaveLength(posters + 2);
    expect(planTasks('c_03', '2026-12', 'pl_tid_posters').filter((t) => t.cancelledAt)).toHaveLength(0);
    await waitFor(() => expect(screen.getByTestId('plan-result')).toHaveTextContent(`${surplus} tasks not yet started are now more than the plan asks for.`));
    expect(screen.getByTestId('plan-result')).toHaveTextContent('No new tasks were needed for December 2026.');
    const over = within(screen.getByRole('list', { name: 'Tasks beyond the plan' })).getAllByRole('listitem');
    expect(over).toHaveLength(surplus);

    // ---- drop the surplus
    await user.click(screen.getByRole('button', { name: `Drop these ${surplus} tasks` }));
    await user.click(within(await screen.findByRole('dialog', { name: `Drop ${surplus} tasks?` })).getByRole('button', { name: 'Drop them' }));
    await waitFor(() => expect(planTasks('c_03', '2026-12', 'pl_tid_posters').filter((t) => t.cancelledAt)).toHaveLength(surplus));
    const dropped = planTasks('c_03', '2026-12', 'pl_tid_posters').filter((t) => t.cancelledAt);
    expect(dropped.every((t) => t.cancelReason.includes('The plan was lowered'))).toBe(true);
    // Only work nobody had started was dropped.
    expect(dropped.every((t) => !t.completedAt)).toBe(true);
    const m = monthOf('c_03', '2026-12');
    const line = m.lines.find((l) => l.line?.key === 'pl_tid_posters')!;
    expect(line.book.dropped).toBe(surplus);
    expect(line.book.planned - line.book.dropped).toBe(posters + 2 - surplus);
    expect(m.pace.planned).toBe(m.book.planned - m.book.dropped);
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Tasks beyond the plan' })).not.toBeInTheDocument());

    // The Deliverables tab tells the same story.
    await user.click(screen.getByRole('tab', { name: /Deliverables/ }));
    await linesTable('December 2026');
    expectReconciled(monthOf('c_03', '2026-12'));
  });

  it('a new line is given its key on the first save, so saving again never makes its tasks twice', async () => {
    const { user } = await openApp('/clients/c_11?tab=plan', 'u_nihal');
    const editor = (await screen.findByText('Deliverable plan')).closest<HTMLElement>('[aria-label="Plan editor"]')!;
    const before = planTasks('c_11', '2026-12').length;
    const linesBefore = planFor(tables().planVersions.filter((p) => p.clientId === 'c_11'), '2026-12')!.lines.length;
    await user.click(within(editor).getByRole('button', { name: 'Add deliverable' }));

    // A line with no name cannot be saved, and the page says which.
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByText('The plan cannot be saved yet')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`Line ${linesBefore + 1} needs a name\\.`))).toBeInTheDocument();
    expect(planTasks('c_11', '2026-12')).toHaveLength(before);

    const line = within(editor).getByRole('listitem', { name: `Line ${linesBefore + 1}` });
    await user.type(within(line).getByLabelText('Deliverable'), 'Stories');
    const adds = Number(/Create (\d+) tasks?/.exec(screen.getByTestId('plan-creates').textContent ?? '')![1]);
    expect(adds).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByTestId('plan-result')).toHaveTextContent(`${adds} tasks created for December 2026.`);
    const stories = () => planFor(tables().planVersions.filter((p) => p.clientId === 'c_11'), '2026-12')!.lines.filter((l) => l.name === 'Stories');
    expect(stories()).toHaveLength(1);
    const key = stories()[0]!.key;
    expect(key).not.toBe('');
    expect(planTasks('c_11', '2026-12', key)).toHaveLength(adds);
    expect(planTasks('c_11', '2026-12')).toHaveLength(before + adds);

    // Change it again and save: the same line, one more task, nothing doubled.
    await user.click(within(editor).getByRole('button', { name: 'One more Stories' }));
    expect(screen.getByTestId('plan-creates')).toHaveTextContent('Create 1 task');
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    await waitFor(() => expect(planTasks('c_11', '2026-12', key)).toHaveLength(adds + 1));
    expect(stories()).toHaveLength(1);
    expect(stories()[0]!.key).toBe(key);
    expect(planTasks('c_11', '2026-12')).toHaveLength(before + adds + 1);
    const seqs = planTasks('c_11', '2026-12', key).map((t) => t.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  it('starting from a package replaces the lines on screen and writes nothing until it is saved', async () => {
    const { user } = await openApp('/clients/c_03?tab=plan', 'u_nihal');
    await screen.findByText('Deliverable plan');
    const versions = structuredClone(tables().planVersions.filter((p) => p.clientId === 'c_03'));
    const start = Number(screen.getByTestId('plan-total').textContent);
    const pkg = tables().packages.find((p) => p.tenantId === 't_reform' && !p.archivedAt && p.lines.length > 0 && p.lines.reduce((n, l) => n + l.count, 0) !== start)!;
    await user.click(screen.getByRole('button', { name: 'Start from a package' }));
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(`^${pkg.name}`) }));
    await user.click(within(await screen.findByRole('dialog', { name: `Start again from ${pkg.name}?` })).getByRole('button', { name: 'Replace the lines' }));
    await waitFor(() => expect(screen.getByTestId('plan-total')).toHaveTextContent(String(pkg.lines.reduce((n, l) => n + l.count, 0))));
    expect(tables().planVersions.filter((p) => p.clientId === 'c_03')).toEqual(versions);

    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(screen.getByTestId('plan-total')).toHaveTextContent(String(start)));
    expect(screen.getByRole('button', { name: 'Save plan' })).toBeDisabled();
    expect(tables().planVersions.filter((p) => p.clientId === 'c_03')).toEqual(versions);
  });

  it('a plan set for a later month changes nothing now', async () => {
    const { user } = await openApp('/clients/c_10?tab=plan', 'u_tara');
    const editor = (await screen.findByText('Deliverable plan')).closest<HTMLElement>('[aria-label="Plan editor"]')!;
    const tasksBefore = tables().tasks.length;
    const before = tables().planVersions.find((p) => p.clientId === 'c_10')!;
    const posters = before.lines.find((l) => l.name === 'Posters')!;
    await user.click(within(editor).getByRole('button', { name: 'One more Posters' }));
    expect(screen.getByText(/Change nothing\. The plan starts in January 2027/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByTestId('plan-result')).toHaveTextContent('nothing changed in December 2026');
    const after = tables().planVersions.filter((p) => p.clientId === 'c_10');
    expect(after).toHaveLength(1);
    expect(after[0]!.effectiveMonth).toBe('2027-01');
    expect(after[0]!.lines.find((l) => l.key === posters.key)!.count).toBe(posters.count + 1);
    expect(tables().tasks).toHaveLength(tasksBefore);
    expect(monthOf('c_10', '2027-01').book.planned).toBe(before.lines.reduce((n, l) => n + l.count, 0) + 1);
  });

  it('shows the plan read-only to someone who may not change it', async () => {
    await openApp('/clients/c_03?tab=plan', 'u_ramesh');
    const table = await screen.findByRole('table', { name: 'Plan lines' });
    expect(table).toHaveTextContent('Posters');
    expect(screen.queryByRole('button', { name: 'Save plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'One more Posters' })).not.toBeInTheDocument();
    expect(document.querySelector('[aria-label="Plan history"]')).not.toBeNull();
  });
});

describe('the retainer', () => {
  it('renewing a lapsed retainer brings the month back under cover and creates its tasks', async () => {
    const { user } = await openApp('/clients/c_07?tab=retainer', 'u_tara');
    const card = (await screen.findByRole('button', { name: 'Renew' })).closest<HTMLElement>('[aria-label="Current retainer"]')!;
    expect(card).toHaveTextContent(/Lapsed/);
    const before = tables().retainers.find((r) => r.id === 'rt_map')!;
    expect(before.endOn).toBe('2026-11-30');
    expect(planTasks('c_07', '2026-12')).toHaveLength(0);
    const owed = planFor(tables().planVersions.filter((p) => p.clientId === 'c_07'), '2026-12')!.lines.reduce((n, l) => n + l.count, 0);

    await user.click(within(card).getByRole('button', { name: 'Renew' }));
    const dialog = await screen.findByRole('dialog', { name: `Renew ${before.name}` });
    // It says what renewing will do before it does it.
    expect(within(dialog).getByText(/December 2026 comes back under cover/)).toHaveTextContent(`owes ${owed} deliverables by the plan`);
    await user.click(within(dialog).getByRole('button', { name: 'Renew' }));

    await waitFor(() => expect(tables().retainers.find((r) => r.id === 'rt_map')!.endOn).toBe('2027-11-30'));
    const after = tables().retainers.find((r) => r.id === 'rt_map')!;
    expect(after.renewals).toHaveLength(before.renewals.length + 1);
    expect(after.renewals.at(-1)).toMatchObject({ by: 'u_tara', previousEndOn: '2026-11-30', previousAmount: before.amount });
    expect(after.amount).toBe(before.amount);
    expect(after.status).toBe('active');
    // The month's tasks exist now, and the page says how many were made.
    expect(planTasks('c_07', '2026-12')).toHaveLength(owed);
    expect(await screen.findByTestId('retainer-outcome')).toHaveTextContent(`${owed} tasks were created for December 2026 from the plan.`);
    const m = monthOf('c_07', '2026-12');
    expect(m.book.planned).toBe(owed);
    expect(m.book.notCreated).toBe(0);
    // No longer lapsed anywhere.
    expect(filterClients(currentView(), new URLSearchParams('renewal=lapsed'))).toHaveLength(0);
    await waitFor(() => expect(document.querySelector('[aria-label="Current retainer"]')).not.toHaveTextContent(/Lapsed/));
    // What was open from before is still there, carried in, not swept away.
    expect(m.carry.stillOpen).toBeGreaterThan(0);

    await user.click(screen.getByRole('link', { name: 'Open December 2026' }));
    await linesTable('December 2026');
    expectReconciled(monthOf('c_07', '2026-12'));
    expect(screen.queryByText('The retainer lapsed before December 2026')).not.toBeInTheDocument();
  });

  it('pausing from today lowers what the month owes, and resuming is offered afterwards', async () => {
    const { user } = await openApp('/clients/c_04?tab=retainer', 'u_nihal');
    const before = monthOf('c_04', '2026-12').book.planned;
    await user.click(await screen.findByRole('button', { name: 'Pause' }));
    const r = tables().retainers.find((x) => x.clientId === 'c_04')!;
    const dialog = await screen.findByRole('dialog', { name: `Pause ${r.name}` });
    await user.click(within(dialog).getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(tables().retainers.find((x) => x.id === r.id)!.pauses).toHaveLength(1));
    expect(tables().clients.find((c) => c.id === 'c_04')!.status).toBe('paused');
    const m = monthOf('c_04', '2026-12');
    expect(m.partial).toBe(true);
    // Tasks already on the boards are not removed by a pause; what the month owes by cover drops.
    expect(m.lines.reduce((n, l) => n + l.planned, 0)).toBeLessThan(before);
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Pauses on this retainer' })).toBeInTheDocument();
  });

  it('an account lead changes the retainer of their own client only', async () => {
    await openApp('/clients/c_08?tab=retainer', 'u_tara');
    // In the renewal window: renewing is the main thing to do.
    expect(await screen.findByRole('button', { name: 'Renew' })).toBeInTheDocument();
    expect(document.querySelector('[aria-label="Current retainer"]')).toHaveTextContent(/Ends in \d+ days/);
    closeApp();
    await openApp('/clients/c_08?tab=retainer', 'u_ramesh');
    // Accounts see the amount but do not run the client.
    expect(await screen.findByText('Amount a month')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Renew' })).not.toBeInTheDocument();
    expect(screen.queryByText('Dates only')).not.toBeInTheDocument();
  });
});
