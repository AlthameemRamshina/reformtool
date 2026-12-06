// @vitest-environment jsdom
/**
 * Clients in the real app: who sees which clients and which numbers, what the list's filters
 * do, adding a client, the client page for someone who may not see it, and every plan side
 * by side for a month.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { removePause } from '@/data/actions';
import { clientMonth } from '@/data/select';
import { closeApp, currentView, freshData, installDom, NOW, openApp, SEED, signInAs, tables } from '@/test/app';
import { counters, filterClients, sortClients } from './filter';

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const REFORM = SEED.reformTenantId;
const clientTable = () => screen.findByRole('table', { name: 'Clients' });
/** The clients a table lists, by name, in the order shown. A totals row has no name and is left out. */
const rowNames = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .map((r) => r.getAttribute('aria-label'))
    .filter((n): n is string => !!n);
const nameOf = (id: string) => tables().clients.find((c) => c.id === id)!.name;
const count = (query: string) => counters['/clients']!(currentView(), new URLSearchParams(query), NOW, '/clients');

describe('who sees which clients', () => {
  it('lists every client for the founder, with what each one pays', async () => {
    await openApp('/clients', SEED.ownerUserId);
    const table = await clientTable();
    const v = currentView();
    const live = v.clients.filter((c) => !c.archivedAt);
    expect(live).toHaveLength(tables().clients.filter((c) => c.tenantId === REFORM && !c.archivedAt).length);
    expect(rowNames(table).sort()).toEqual(live.map((c) => c.name).sort());
    expect(count('')).toBe(live.length);
    expect(within(table).getByRole('columnheader', { name: /Retainer \/ mo/ })).toBeInTheDocument();
    expect(screen.getByText('Monthly retainers')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New client' })).toBeInTheDocument();

    // A row is that client's month, the same one its own page shows.
    for (const id of ['c_02', 'c_03', 'c_06']) {
      const m = clientMonth(v, id, v.month)!;
      const row = within(table).getByRole('row', { name: nameOf(id) });
      expect(within(row).getByRole('img', { name: `${nameOf(id)}, December 2026: ${m.book.delivered} delivered, ${m.book.inProgress} in progress, ${m.book.notStarted} not started` })).toBeInTheDocument();
      expect(row).toHaveTextContent(m.pace.label);
    }
    // Each amount in the client's own currency.
    expect(within(table).getByRole('row', { name: nameOf('c_01') })).toHaveTextContent(/₹\s?45,000/);
    expect(within(table).getByRole('row', { name: nameOf('c_13') })).toHaveTextContent(/£\s?1,400/);
  });

  it('shows an account lead only the clients they manage, and nothing of the rest in their data', async () => {
    await openApp('/clients', 'u_nihal');
    const table = await clientTable();
    const mine = tables().clients.filter((c) => c.tenantId === REFORM && c.accountManagerId === 'u_nihal');
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.length).toBeLessThan(tables().clients.filter((c) => c.tenantId === REFORM).length);
    expect(rowNames(table).sort()).toEqual(mine.map((c) => c.name).sort());
    expect(count('')).toBe(mine.length);

    const ids = new Set(mine.map((c) => c.id));
    const v = currentView();
    expect(v.retainers.every((r) => ids.has(r.clientId))).toBe(true);
    expect(v.planVersions.every((p) => ids.has(p.clientId))).toBe(true);
    expect(v.clientNotes.every((n) => ids.has(n.clientId))).toBe(true);
    // They manage clients but do not sign new ones.
    expect(screen.queryByRole('button', { name: 'New client' })).not.toBeInTheDocument();
    // They do see what their own clients pay.
    expect(within(table).getByRole('columnheader', { name: /Retainer \/ mo/ })).toBeInTheDocument();
  });

  it('says a client is not available when its address is typed by someone who may not see it', async () => {
    await openApp('/clients/c_05?tab=retainer', 'u_nihal');
    expect(await screen.findByText('This client is not available to you')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: nameOf('c_05') })).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All clients' })).toHaveAttribute('href', '/clients');
  });

  it('says the same for a client that does not exist, and for another workspace’s client', async () => {
    await openApp('/clients/c_nobody', SEED.ownerUserId);
    expect(await screen.findByText('This client is not available to you')).toBeInTheDocument();
    closeApp();
    await openApp('/clients/c_01', SEED.secondOwnerUserId, SEED.secondTenantId);
    expect(await screen.findByText('This client is not available to you')).toBeInTheDocument();
    expect(currentView().clients.every((c) => c.tenantId === SEED.secondTenantId)).toBe(true);
  });

  it('never shows a designer what a client pays: not in the list, the client page or the retainer', async () => {
    const { user, url } = await openApp('/clients', 'u_anjali');
    const table = await clientTable();
    const v = currentView();
    expect(v.can('clients.money')).toBe(false);
    // The amounts never reach the designer's data at all.
    expect(v.retainers.length).toBeGreaterThan(0);
    expect(v.retainers.every((r) => r.amount === 0)).toBe(true);
    expect(v.tasks.every((t) => !t.extra || t.extra.amount === 0)).toBe(true);

    expect(within(table).queryByRole('columnheader', { name: /Retainer \/ mo/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Monthly retainers')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New client' })).not.toBeInTheDocument();
    expect(table.textContent).not.toMatch(/[₹£]|AED/);

    await user.click(within(table).getByRole('row', { name: nameOf('c_01') }));
    await waitFor(() => expect(url()).toBe('/clients/c_01'));
    const tabs = await screen.findByRole('tablist');
    const header = document.querySelector<HTMLElement>('[aria-label="Client"]')!;
    expect(header).toHaveTextContent(nameOf('c_01'));
    expect(header.textContent).not.toMatch(/[₹£]|45,000/);
    expect(within(tabs).queryByRole('tab', { name: /Billing/ })).not.toBeInTheDocument();
    // No way to change the client or its plan.
    expect(screen.queryByRole('button', { name: `More for ${nameOf('c_01')}` })).not.toBeInTheDocument();

    await user.click(within(tabs).getByRole('tab', { name: /Retainer/ }));
    expect(await screen.findByText('Dates only')).toBeInTheDocument();
    const card = document.querySelector<HTMLElement>('[aria-label="Current retainer"]')!;
    expect(card.textContent).not.toMatch(/[₹£]|45,000|Amount a month/);
    for (const name of ['Renew', 'Pause', 'End']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();

    await user.click(within(tabs).getByRole('tab', { name: /Plan/ }));
    expect(await screen.findByRole('table', { name: 'Plan lines' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save plan' })).not.toBeInTheDocument();
  });

  it('refuses the billing tab by its address to someone who does not see invoices', async () => {
    await openApp('/clients/c_01?tab=billing', 'u_anjali');
    expect(await screen.findByText('You do not have access to this client’s invoices')).toBeInTheDocument();
    expect(screen.queryByTestId('billing-outstanding')).not.toBeInTheDocument();
  });

  it('shows billing, with what is owed, to the people who handle invoices', async () => {
    await openApp('/clients/c_02?tab=billing', 'u_ramesh');
    expect(await screen.findByTestId('billing-outstanding')).toBeInTheDocument();
    // Accounts read every client but change none: no plan to edit, no client menu.
    expect(screen.queryByRole('button', { name: `More for ${nameOf('c_02')}` })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Billing/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('refuses the whole section to a role with no clients', async () => {
    await openApp('/clients', 'u_divya');
    expect(await screen.findByText(/^You do not have access to/)).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Clients' })).not.toBeInTheDocument();
    signInAs('u_divya');
    expect(currentView().clients).toHaveLength(0);
  });
});

describe('the list’s filters live in the address', () => {
  it.each([
    ['manager=u_tara', (id: string) => tables().clients.find((c) => c.id === id)!.accountManagerId === 'u_tara'],
    ['renewal=lapsed', (id: string) => id === 'c_07'],
    ['renewal=30', (id: string) => id === 'c_08'],
    ['status=paused', (id: string) => id === 'c_06'],
    ['status=onboarding', (id: string) => id === 'c_10'],
    ['status=ended', (id: string) => id === 'c_09'],
  ])('?%s shows exactly the clients it names', async (query, belongs) => {
    await openApp(`/clients?${query}`, SEED.ownerUserId);
    const table = await clientTable();
    const expected = tables()
      .clients.filter((c) => c.tenantId === REFORM && !c.archivedAt && belongs(c.id))
      .map((c) => c.name)
      .sort();
    expect(expected.length).toBeGreaterThan(0);
    expect(rowNames(table).sort()).toEqual(expected);
    expect(count(query)).toBe(expected.length);
  });

  it('?pace= matches the pace each row shows, and the buckets cover every client once', async () => {
    await openApp('/clients?pace=ahead', SEED.ownerUserId);
    const table = await clientTable();
    const v = currentView();
    const ahead = v.clients.filter((c) => ['ahead', 'complete'].includes(clientMonth(v, c.id, v.month)!.pace.status));
    expect(ahead.length).toBeGreaterThan(0);
    expect(rowNames(table).sort()).toEqual(ahead.map((c) => c.name).sort());
    const all = count('');
    expect(count('pace=ahead') + count('pace=on_track') + count('pace=behind') + count('pace=none')).toBe(all);
  });

  it('?manager=me is the signed-in person, and a click on a status writes it to the address', async () => {
    const { user, url } = await openApp('/clients?manager=me', 'u_tara');
    const table = await clientTable();
    const mine = currentView().clients.filter((c) => c.accountManagerId === 'u_tara');
    expect(rowNames(table).sort()).toEqual(mine.map((c) => c.name).sort());

    await user.click(within(screen.getByRole('radiogroup', { name: 'Status' })).getByRole('radio', { name: /^Paused/ }));
    await waitFor(() => expect(url()).toContain('status=paused'));
    expect(url()).toContain('manager=me');
    await waitFor(() => expect(rowNames(screen.getByRole('table', { name: 'Clients' }))).toEqual([nameOf('c_06')]));
  });

  it('says so when nothing matches, and clears back to everything', async () => {
    const { user, url } = await openApp('/clients?q=zzzz-nobody', SEED.ownerUserId);
    expect(await screen.findByText('No clients match these filters')).toBeInTheDocument();
    expect(count('q=zzzz-nobody')).toBe(0);
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(url()).toBe('/clients'));
    expect(rowNames(await clientTable())).toHaveLength(count(''));
  });

  it('sorts by a column and keeps the order in the address', async () => {
    const { user, url } = await openApp('/clients', SEED.ownerUserId);
    const table = await clientTable();
    await user.click(within(table).getByRole('button', { name: /Carried over/ }));
    await waitFor(() => expect(url()).toBe('/clients?sort=carried'));
    const v = currentView();
    const names = (dir: 'asc' | 'desc') => sortClients(filterClients(v, new URLSearchParams()), 'carried', dir).map((r) => r.client.name);
    expect(rowNames(screen.getByRole('table', { name: 'Clients' }))).toEqual(names('asc'));

    // A second click turns it round: the most carried-over work first, which is the behind client's.
    await user.click(within(screen.getByRole('table', { name: 'Clients' })).getByRole('button', { name: /Carried over/ }));
    await waitFor(() => expect(url()).toContain('dir=desc'));
    const shown = rowNames(screen.getByRole('table', { name: 'Clients' }));
    expect(shown).toEqual(names('desc'));
    const most = [...filterClients(v, new URLSearchParams())].sort((a, b) => b.carriedOpen - a.carriedOpen)[0]!;
    expect(most.client.id).toBe('c_02');
    expect(shown[0]).toBe(most.client.name);
  });
});

describe('adding and changing a client', () => {
  it('adds a client from the dialog, opens it, and every tab says what is missing', async () => {
    const { user, url } = await openApp('/clients', SEED.ownerUserId);
    await clientTable();
    const before = tables().clients.length;
    await user.click(screen.getByRole('button', { name: 'New client' }));
    const dialog = await screen.findByRole('dialog', { name: 'New client' });
    expect(within(dialog).getByText('How invoices will be taxed')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Add client' }));
    expect(await within(dialog).findByText('Enter the client’s name.')).toBeInTheDocument();
    expect(tables().clients).toHaveLength(before);

    await user.type(within(dialog).getByLabelText(/Client name/), 'Test Orchard Foods');
    await user.click(within(dialog).getByRole('button', { name: 'Add client' }));
    await waitFor(() => expect(tables().clients).toHaveLength(before + 1));
    const made = tables().clients.find((c) => c.name === 'Test Orchard Foods')!;
    expect(made.tenantId).toBe(REFORM);
    expect(made.archivedAt).toBeNull();
    // The next thing to do is say what is delivered: the page opens on the plan.
    await waitFor(() => expect(url()).toBe(`/clients/${made.id}?tab=plan`));
    // The work period given in the dialog came with it: a year from the start of this month, with no fee set.
    expect(made.status).toBe('active');
    const retainers = tables().retainers.filter((r) => r.clientId === made.id);
    expect(retainers).toHaveLength(1);
    expect(retainers[0]).toMatchObject({ startOn: '2026-12-01', endOn: '2027-11-30', amount: 0, status: 'active', cycle: 'monthly' });

    // A client with no plan and no work yet: each tab says so in words.
    const tabs = await screen.findByRole('tablist', { name: 'Test Orchard Foods: sections' });
    expect(screen.getByRole('heading', { name: 'Test Orchard Foods', level: 2 })).toBeInTheDocument();
    expect(await screen.findByText('No deliverables for December 2026 yet')).toBeInTheDocument();
    // The plan opens on the month the work starts: this one.
    expect(within(screen.getByRole('tablist', { name: 'Month being planned' })).getByRole('tab', { name: /^December 2026/ })).toHaveAttribute('aria-selected', 'true');
    await user.click(within(tabs).getByRole('tab', { name: /Deliverables/ }));
    expect(await screen.findByTestId('book-planned')).toHaveTextContent('0');
    await user.click(within(tabs).getByRole('tab', { name: /Retainer/ }));
    expect((await screen.findAllByText('Monthly retainer')).length).toBeGreaterThan(0);
    await user.click(within(tabs).getByRole('tab', { name: /Tasks/ }));
    expect(await screen.findByText('No tasks for Test Orchard Foods yet')).toBeInTheDocument();
    await user.click(within(tabs).getByRole('tab', { name: /Files/ }));
    expect(await screen.findByText('No links yet')).toBeInTheDocument();
    await user.click(within(tabs).getByRole('tab', { name: /Notes/ }));
    expect(await screen.findByText('No notes yet')).toBeInTheDocument();
    await user.click(within(tabs).getByRole('tab', { name: /Billing/ }));
    expect(await screen.findByText('No invoices for this client yet')).toBeInTheDocument();
  });

  it('a client who starts next month is planned from next month, and its tasks can be put on the boards ahead', async () => {
    const { user, url } = await openApp('/clients', SEED.ownerUserId);
    await clientTable();
    await user.click(screen.getByRole('button', { name: 'New client' }));
    const dialog = await screen.findByRole('dialog', { name: 'New client' });
    await user.type(within(dialog).getByLabelText(/Client name/), 'Test January Mills');
    const begins = within(dialog).getByRole('radiogroup', { name: 'When the work starts' });
    expect(within(begins).getByRole('radio', { name: /^This month · December/ })).toBeChecked();
    expect(within(dialog).getByTestId('client-first-month')).toHaveTextContent('starting with December 2026.');
    await user.click(within(begins).getByRole('radio', { name: /^Next month · January/ }));
    expect(within(dialog).getByTestId('client-first-month')).toHaveTextContent('starting with January 2027: nothing is owed in December.');
    await user.click(within(dialog).getByRole('button', { name: 'Add client' }));
    await waitFor(() => expect(tables().clients.some((c) => c.name === 'Test January Mills')).toBe(true));
    const made = tables().clients.find((c) => c.name === 'Test January Mills')!;
    await waitFor(() => expect(url()).toBe(`/clients/${made.id}?tab=plan`));
    // A year from the first of next month, and not yet active: nothing is owed before it starts.
    expect(tables().retainers.filter((r) => r.clientId === made.id)).toMatchObject([{ startOn: '2027-01-01', endOn: '2027-12-31', amount: 0 }]);
    expect(made.status).toBe('onboarding');

    // The plan opens on January, the first month that owes anything.
    const strip = await screen.findByRole('tablist', { name: 'Month being planned' });
    expect(within(strip).getByRole('tab', { name: /^January 2027/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('No deliverables for January 2027 yet')).toBeInTheDocument();
    const editor = document.querySelector<HTMLElement>('[aria-label="Plan editor"]')!;
    await user.click(within(editor).getByRole('button', { name: 'Add deliverable' }));
    const line = within(editor).getByRole('listitem', { name: 'Line 1' });
    await user.type(within(line).getByLabelText('Deliverable'), 'Launch posters');
    expect(screen.getByTestId('plan-later')).toHaveTextContent('Saving changes nothing on the boards yet. 4 tasks are created on 1 Jan 2027');
    const tasksBefore = tables().tasks.length;
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByTestId('plan-result')).toHaveTextContent('Its tasks are created on 1 Jan 2027; nothing changed in December 2026.');
    expect(tables().planVersions.filter((p) => p.clientId === made.id)).toMatchObject([{ effectiveMonth: '2027-01', repeats: true }]);
    expect(tables().tasks).toHaveLength(tasksBefore);
    expect(clientMonth(currentView(), made.id, '2026-12')!.book.planned).toBe(0);
    expect(clientMonth(currentView(), made.id, '2027-01')!.book.planned).toBe(4);

    // Planning ahead: January's tasks, on their board and dated in January, before January begins.
    await user.click(screen.getByRole('button', { name: 'Create January’s tasks now' }));
    await waitFor(() => expect(tables().tasks).toHaveLength(tasksBefore + 4));
    const tasks = tables().tasks.filter((t) => t.clientId === made.id);
    expect(tasks.every((t) => t.workMonth === '2027-01' && t.origin === 'plan' && t.dueOn >= '2027-01-01' && t.dueOn <= '2027-01-31')).toBe(true);
    expect(new Set(tasks.map((t) => t.boardId)).size).toBe(1);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Create January’s tasks now' })).not.toBeInTheDocument());
    expect(clientMonth(currentView(), made.id, '2027-01')!.book.notCreated).toBe(0);
  });

  it('keeps a note on the client, written by the person who added it', async () => {
    const { user } = await openApp('/clients/c_03?tab=notes', 'u_nihal');
    const before = tables().clientNotes.filter((n) => n.clientId === 'c_03').length;
    await user.type(await screen.findByLabelText(/New note/), 'Prefers calls after four.');
    await user.click(screen.getByRole('button', { name: /Add note/ }));
    await waitFor(() => expect(tables().clientNotes.filter((n) => n.clientId === 'c_03')).toHaveLength(before + 1));
    const note = tables().clientNotes.find((n) => n.clientId === 'c_03' && n.body === 'Prefers calls after four.')!;
    expect(note.authorId).toBe('u_nihal');
    expect(within(screen.getByRole('list', { name: 'Notes' })).getByText('Prefers calls after four.')).toBeInTheDocument();
  });

  it('will not archive a client that still has open work, and says why', async () => {
    const { user } = await openApp('/clients/c_02', SEED.ownerUserId);
    await user.click(await screen.findByRole('button', { name: `More for ${nameOf('c_02')}` }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archive client' }));
    const sure = await screen.findByRole('dialog', { name: `Archive ${nameOf('c_02')}?` });
    await user.click(within(sure).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: `Archive ${nameOf('c_02')}?` })).not.toBeInTheDocument());
    expect(tables().clients.find((c) => c.id === 'c_02')!.archivedAt).toBeNull();
    expect(await screen.findByText(/open/i, { selector: '[data-sonner-toast] *' })).toBeInTheDocument();
  });

  it('archives a client with nothing open, and restores it', async () => {
    const { user } = await openApp('/clients/c_09', SEED.ownerUserId);
    expect(tables().tasks.some((t) => t.clientId === 'c_09' && !t.completedAt && !t.cancelledAt)).toBe(false);
    await user.click(await screen.findByRole('button', { name: `More for ${nameOf('c_09')}` }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archive client' }));
    await user.click(within(await screen.findByRole('dialog', { name: `Archive ${nameOf('c_09')}?` })).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(tables().clients.find((c) => c.id === 'c_09')!.archivedAt).not.toBeNull());
    expect(await screen.findByText(/^Archived on /)).toBeInTheDocument();
    // Out of the default list, still reachable under Archived.
    expect(count('')).toBe(currentView().clients.filter((c) => !c.archivedAt).length);
    expect(count('status=archived')).toBe(1);

    await user.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(tables().clients.find((c) => c.id === 'c_09')!.archivedAt).toBeNull());
  });

  it('an account lead cannot archive: the menu does not offer it', async () => {
    const { user } = await openApp('/clients/c_03', 'u_nihal');
    await user.click(await screen.findByRole('button', { name: `More for ${nameOf('c_03')}` }));
    expect(await screen.findByRole('menuitem', { name: 'Edit client' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Archive client' })).not.toBeInTheDocument();
  });
});

describe('/clients/plans: every plan side by side', () => {
  const plansTable = (month: string) => screen.findByRole('table', { name: `Plans for ${month}` });

  it('adds up to the clients’ own months, and marks the months that are not ordinary', async () => {
    const { user, url } = await openApp('/clients/plans', SEED.ownerUserId);
    const table = await plansTable('December 2026');
    const v = currentView();
    const names = rowNames(table);
    const months = names.map((n) => clientMonth(v, v.clients.find((c) => c.name === n)!.id, v.month)!);
    const sum = (pick: (m: (typeof months)[number]) => number) => months.reduce((n, m) => n + pick(m), 0);
    expect(names.length).toBeGreaterThan(8);
    expect(Number(screen.getByTestId('plans-planned').textContent)).toBe(sum((m) => m.book.planned));
    expect(Number(screen.getByTestId('plans-delivered').textContent)).toBe(sum((m) => m.book.delivered));
    expect(screen.getByTestId('plans-total')).toHaveTextContent(`${sum((m) => m.book.delivered)} / ${sum((m) => m.book.planned - m.book.dropped)}`);

    expect(within(within(table).getByRole('row', { name: nameOf('c_07') })).getByText('Lapsed')).toBeInTheDocument();
    expect(within(within(table).getByRole('row', { name: nameOf('c_06') })).getByText(/^Paused/)).toBeInTheDocument();
    expect(within(within(table).getByRole('row', { name: nameOf('c_10') })).getByText(/^Onboarding/)).toBeInTheDocument();
    // An ended client with nothing in the month is not a plan to look at.
    expect(names).not.toContain(nameOf('c_09'));
    // Nothing is missing this month, so there is nothing to create.
    expect(screen.queryByRole('button', { name: /^Create \d+ missing tasks?$/ })).not.toBeInTheDocument();

    await user.click(within(table).getByRole('row', { name: nameOf('c_02') }));
    await waitFor(() => expect(url()).toBe('/clients/c_02?tab=deliverables'));
    expect(await screen.findByRole('table', { name: 'Deliverables for December 2026' })).toBeInTheDocument();
  });

  it('shows another month from the address, and a row opens the client on that month', async () => {
    const { user, url } = await openApp('/clients/plans?month=2026-11', SEED.ownerUserId);
    const table = await plansTable('November 2026');
    const v = currentView();
    const m = clientMonth(v, 'c_02', '2026-11')!;
    const row = within(table).getByRole('row', { name: nameOf('c_02') });
    expect(row).toHaveTextContent(`${m.book.delivered} / ${m.book.planned - m.book.dropped}`);
    expect(row).toHaveTextContent(m.pace.label);
    // A month that began part-way is marked, not read as a thin month.
    expect(within(within(table).getByRole('row', { name: nameOf('c_05') })).getByText('Part month')).toBeInTheDocument();

    await user.click(row);
    await waitFor(() => expect(url()).toBe('/clients/c_02?tab=deliverables&month=2026-11'));
    expect(await screen.findByRole('table', { name: 'Deliverables for November 2026' })).toBeInTheDocument();
    expect(Number(screen.getByTestId('book-planned').textContent)).toBe(m.book.planned);
  });

  it('shows an account lead only their own clients’ plans', async () => {
    await openApp('/clients/plans', 'u_kiran');
    const table = await plansTable('December 2026');
    const mine = new Set(tables().clients.filter((c) => c.accountManagerId === 'u_kiran').map((c) => c.name));
    const names = rowNames(table);
    expect(names.length).toBeGreaterThan(0);
    expect(names.every((n) => mine.has(n))).toBe(true);
  });

  it('creates what every plan is missing in one go, once', async () => {
    // A pause taken off leaves the month owing more than its boards hold.
    signInAs('u_tara');
    await removePause('rt_nil', '2026-12-01');
    const missing = clientMonth(currentView(), 'c_06', '2026-12')!.book.notCreated;
    expect(missing).toBeGreaterThan(0);
    const before = tables().tasks.length;

    const { user } = await openApp('/clients/plans', SEED.ownerUserId);
    await plansTable('December 2026');
    await user.click(screen.getByRole('button', { name: `Create ${missing} missing tasks` }));
    await waitFor(() => expect(tables().tasks).toHaveLength(before + missing));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Create \d+ missing tasks?$/ })).not.toBeInTheDocument());
    expect(clientMonth(currentView(), 'c_06', '2026-12')!.book.notCreated).toBe(0);
  });
});
