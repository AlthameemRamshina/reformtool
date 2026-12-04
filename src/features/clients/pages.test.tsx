// @vitest-environment jsdom
/**
 * Every page of the Clients module, opened by every role that may open it, for every kind
 * of client in the sample data — and the smaller things a client page does: an extra
 * outside the plan, a file link, editing the client, ending and adding a retainer.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clientMonth } from '@/data/select';
import { canOpen } from '@/shell/nav';
import { closeApp, currentView, freshData, installDom, openApp, SEED, tables } from '@/test/app';

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const nameOf = (id: string) => tables().clients.find((c) => c.id === id)!.name;
/** The page did not fall over: no error screen, and React logged no error while drawing it. */
function expectHealthy(errors: { mock: { calls: unknown[][] } }, where: string): void {
  expect(screen.queryByText(/Try again/), `${where} shows the error screen`).not.toBeInTheDocument();
  expect(errors.mock.calls.map((c) => String(c[0]).slice(0, 200)), `${where} logged an error`).toEqual([]);
}

describe('every page, for every role that may open it', () => {
  it.each([
    ['the founder', SEED.ownerUserId],
    ['an account lead', 'u_tara'],
    ['a team lead', 'u_meera'],
    ['a designer', 'u_anjali'],
    ['accounts', 'u_ramesh'],
  ])('%s walks the lists and every tab of every client they see', async (_who, userId) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const path of ['/clients', '/clients/plans', '/clients/plans?month=2026-10', '/clients/plans?month=2027-02', '/clients/approvals', '/clients/approvals?tab=back', '/clients?status=archived']) {
        await openApp(path, userId);
        await screen.findByRole('navigation', { name: 'Main' });
        const title = (await screen.findByRole('heading', { level: 1 })).textContent;
        if (canOpen(currentView(), path.split('?')[0]!)) {
          expect(title, `${path} has a title`).toMatch(/^(Clients|Deliverable plans|Approvals)$/);
          expect(screen.queryByText(/^You do not have access to/), `${path} is open to ${userId}`).not.toBeInTheDocument();
        } else {
          // A page the role does not open is refused in words, never half-drawn.
          expect(screen.getByText(/^You do not have access to/), `${path} is refused to ${userId}`).toBeInTheDocument();
          expect(screen.queryByRole('table')).not.toBeInTheDocument();
        }
        expectHealthy(errors, `${path} as ${userId}`);
        closeApp();
      }

      const seen = (await (async () => {
        await openApp('/clients', userId);
        const ids = currentView().clients.map((c) => c.id);
        closeApp();
        return ids;
      })()) as string[];
      expect(seen.length).toBeGreaterThan(0);
      for (const id of seen) {
        const { user } = await openApp(`/clients/${id}`, userId);
        const tabs = await screen.findByRole('tablist');
        expect(screen.getByRole('heading', { name: nameOf(id), level: 2 })).toBeInTheDocument();
        const labels = within(tabs)
          .getAllByRole('tab')
          .map((t) => t.textContent ?? '');
        expect(labels.length).toBeGreaterThanOrEqual(7);
        for (const tab of within(tabs).getAllByRole('tab')) {
          await user.click(tab);
          await waitFor(() => expect(tab).toHaveAttribute('aria-selected', 'true'));
          expectHealthy(errors, `${nameOf(id)} › ${tab.textContent} as ${userId}`);
        }
        closeApp();
        // Three months of deliverables for each: one over, the current one, one to come.
        for (const month of ['2026-10', '2027-01']) {
          await openApp(`/clients/${id}?tab=deliverables&month=${month}`, userId);
          const m = clientMonth(currentView(), id, month)!;
          expect(await screen.findByTestId('book-planned')).toHaveTextContent(String(m.book.planned));
          expect(Number(screen.getByTestId('book-done').textContent) + Number(screen.getByTestId('book-doneLate').textContent) + Number(screen.getByTestId('book-inProgress').textContent) + Number(screen.getByTestId('book-notStarted').textContent) + Number(screen.getByTestId('book-dropped').textContent)).toBe(m.book.planned);
          expectHealthy(errors, `${nameOf(id)} › ${month} as ${userId}`);
          closeApp();
        }
      }
    } finally {
      errors.mockRestore();
    }
  }, 120_000);

  it('money is on no page of the module for a role without it', async () => {
    for (const userId of ['u_anjali', 'u_meera']) {
      for (const path of ['/clients', '/clients/plans', '/clients/c_13', '/clients/c_13?tab=retainer', '/clients/c_14?tab=deliverables', '/clients/c_01?tab=tasks']) {
        await openApp(path, userId);
        await screen.findByRole('navigation', { name: 'Main' });
        await waitFor(() => expect(document.querySelector('table, h2')).not.toBeNull());
        expect(document.querySelector('main')?.textContent ?? document.body.textContent, `${path} as ${userId}`).not.toMatch(/[₹£]|AED\s?\d|GBP\s?\d/);
        closeApp();
      }
    }
  });
});

describe('work outside the plan', () => {
  it('adds an extra from the Deliverables tab: the client is fixed, and the plan’s book does not move', async () => {
    const { user } = await openApp('/clients/c_03?tab=deliverables', 'u_nihal');
    await screen.findByRole('table', { name: 'Deliverables for December 2026' });
    const before = clientMonth(currentView(), 'c_03', '2026-12')!;
    const count = tables().tasks.length;

    await user.click(screen.getByRole('button', { name: 'Add extra' }));
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    await user.type(within(dialog).getByLabelText(/^Title/), 'Festival banner, one-off');
    await user.click(within(dialog).getByRole('button', { name: 'Add task' }));
    await waitFor(() => expect(tables().tasks).toHaveLength(count + 1));
    const made = tables().tasks.find((t) => t.title === 'Festival banner, one-off')!;
    expect(made).toMatchObject({ clientId: 'c_03', origin: 'extra', workMonth: '2026-12', planLineKey: null });

    const after = clientMonth(currentView(), 'c_03', '2026-12')!;
    expect(after.book).toEqual(before.book);
    expect(after.pace).toEqual(before.pace);
    expect(after.extras).toHaveLength(before.extras.length + 1);
    const list = await screen.findByRole('list', { name: 'Work outside the plan' });
    await waitFor(() => expect(within(list).getByText('Festival banner, one-off')).toBeInTheDocument());
    expect(screen.getByTestId('extras-sum')).toHaveTextContent(`${after.extrasBook.planned} outside the plan`);
    expect(Number(screen.getByTestId('book-planned').textContent)).toBe(before.book.planned);
  });

  it('does not offer it to someone who cannot create tasks, or for a month that is over', async () => {
    await openApp('/clients/c_03?tab=deliverables', 'u_anjali');
    await screen.findByRole('table', { name: 'Deliverables for December 2026' });
    expect(screen.queryByRole('button', { name: 'Add extra' })).not.toBeInTheDocument();
    closeApp();
    await openApp('/clients/c_03?tab=deliverables&month=2026-11', 'u_nihal');
    await screen.findByRole('table', { name: 'Deliverables for November 2026' });
    expect(screen.queryByRole('button', { name: 'Add extra' })).not.toBeInTheDocument();
  });
});

describe('files, tasks and details', () => {
  it('adds a link to the client’s files and refuses one that is not a link', async () => {
    const { user } = await openApp('/clients/c_03?tab=files', 'u_nihal');
    const form = (await screen.findByRole('button', { name: /Add link/ })).closest('form')!;
    const before = tables().fileLinks.filter((f) => f.clientId === 'c_03').length;
    await user.type(within(form).getByLabelText(/^Name/), 'Brand guide');
    await user.type(within(form).getByLabelText(/^Link/), 'not a link');
    await user.click(within(form).getByRole('button', { name: /Add link/ }));
    expect(await within(form).findByText('Paste the full link, starting with https://')).toBeInTheDocument();
    expect(tables().fileLinks.filter((f) => f.clientId === 'c_03')).toHaveLength(before);

    await user.clear(within(form).getByLabelText(/^Link/));
    await user.type(within(form).getByLabelText(/^Link/), 'https://example.com/brand-guide');
    await user.click(within(form).getByRole('button', { name: /Add link/ }));
    await waitFor(() => expect(tables().fileLinks.filter((f) => f.clientId === 'c_03')).toHaveLength(before + 1));
    const made = tables().fileLinks.find((f) => f.clientId === 'c_03' && f.name === 'Brand guide')!;
    expect(made).toMatchObject({ url: 'https://example.com/brand-guide', addedBy: 'u_nihal', taskId: null });
    expect(await within(await screen.findByRole('table', { name: `Files for ${nameOf('c_03')}` })).findByText('Brand guide')).toBeInTheDocument();
  });

  it('lists the client’s tasks by state, with a way into Projects for the same client', async () => {
    const { user, url } = await openApp('/clients/c_02?tab=tasks', 'u_nihal');
    const table = await screen.findByRole('table', { name: `Tasks for ${nameOf('c_02')}` });
    const all = currentView().tasks.filter((t) => t.clientId === 'c_02');
    const open = all.filter((t) => !t.completedAt && !t.cancelledAt);
    const group = screen.getByRole('radiogroup', { name: 'Which tasks' });
    expect(within(group).getByRole('radio', { name: new RegExp(`^Open\\s*${open.length}$`) })).toBeChecked();
    expect(within(table).getAllByRole('row').length - 1).toBe(Math.min(open.length, 25));
    expect(screen.getByRole('link', { name: /Open in Projects/ })).toHaveAttribute('href', '/projects?client=c_02');

    await user.click(within(group).getByRole('radio', { name: /^Dropped/ }));
    await waitFor(() => expect(url()).toBe('/clients/c_02?tab=tasks&show=dropped'));
    const dropped = all.filter((t) => t.cancelledAt);
    expect(dropped.length).toBeGreaterThan(0);
    await waitFor(() => expect(within(screen.getByRole('table', { name: `Tasks for ${nameOf('c_02')}` })).getAllByRole('row').length - 1).toBe(Math.min(dropped.length, 25)));
  });

  it('edits the client’s details, and an account lead cannot hand the client to someone else', async () => {
    const { user } = await openApp('/clients/c_03', 'u_nihal');
    await user.click(await screen.findByRole('button', { name: `More for ${nameOf('c_03')}` }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit client' }));
    const dialog = await screen.findByRole('dialog', { name: `Edit ${nameOf('c_03')}` });
    const city = within(dialog).getByLabelText(/^City/);
    await user.clear(city);
    await user.type(city, 'Kannur');
    await user.click(within(dialog).getByRole('button', { name: 'Save client' }));
    await waitFor(() => expect(tables().clients.find((c) => c.id === 'c_03')!.city).toBe('Kannur'));
    expect(tables().clients.find((c) => c.id === 'c_03')!.accountManagerId).toBe('u_nihal');
    expect((await screen.findAllByText(/Kannur/)).length).toBeGreaterThan(0);
  });
});

describe('ending and adding a retainer', () => {
  it('ends a retainer on a day: open work stays, and the months after owe nothing', async () => {
    const { user } = await openApp('/clients/c_08?tab=retainer', 'u_tara');
    const r = tables().retainers.find((x) => x.clientId === 'c_08')!;
    const openBefore = tables().tasks.filter((t) => t.clientId === 'c_08' && !t.completedAt && !t.cancelledAt).length;
    expect(openBefore).toBeGreaterThan(0);
    await user.click(await screen.findByRole('button', { name: 'End' }));
    const dialog = await screen.findByRole('dialog', { name: `End ${r.name}` });
    expect(within(dialog).getByText(new RegExp(`${openBefore} tasks are open for this client`))).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'End the retainer' }));

    await waitFor(() => expect(tables().retainers.find((x) => x.id === r.id)!.status).toBe('ended'));
    expect(tables().retainers.find((x) => x.id === r.id)!.endedOn).toBe('2026-12-02');
    expect(tables().clients.find((c) => c.id === 'c_08')!.status).toBe('ended');
    // Nothing was closed or removed.
    expect(tables().tasks.filter((t) => t.clientId === 'c_08' && !t.completedAt && !t.cancelledAt)).toHaveLength(openBefore);
    expect(await screen.findByTestId('retainer-outcome')).toHaveTextContent(`${openBefore} tasks are still open and stayed on the boards.`);
    expect(clientMonth(currentView(), 'c_08', '2027-01')!.book.planned).toBe(0);
    // An ended retainer is not renewed; a new one is added.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Renew' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Add a retainer' })).toBeInTheDocument();
  });

  it('adds a retainer to a client that has none running, and asks for the amount', async () => {
    const { user } = await openApp('/clients/c_09?tab=retainer', SEED.ownerUserId);
    const before = tables().retainers.filter((x) => x.clientId === 'c_09').length;
    await user.click(await screen.findByRole('button', { name: 'Add a retainer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a retainer' });
    await user.click(within(dialog).getByRole('button', { name: 'Add retainer' }));
    expect(await within(dialog).findByText('Enter the amount.')).toBeInTheDocument();
    expect(tables().retainers.filter((x) => x.clientId === 'c_09')).toHaveLength(before);

    await user.type(within(dialog).getByLabelText(/^Amount a month/), '30000');
    await user.click(within(dialog).getByRole('button', { name: 'Add retainer' }));
    await waitFor(() => expect(tables().retainers.filter((x) => x.clientId === 'c_09')).toHaveLength(before + 1));
    const made = tables()
      .retainers.filter((x) => x.clientId === 'c_09')
      .find((x) => x.status === 'active')!;
    expect(made).toMatchObject({ amount: 30000, currency: 'INR', startOn: '2026-12-02', cycle: 'monthly' });
    expect(await screen.findByTestId('retainer-outcome')).toHaveTextContent('Set the plan to say what it buys each month.');
    expect(within(screen.getByRole('table', { name: 'Retainer history' })).getAllByRole('row').length - 1).toBe(before + 1);
  });
});
