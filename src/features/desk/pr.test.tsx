// @vitest-environment jsdom
/**
 * /projects/pr in the real app: who may open it and what each seat is shown, a feature
 * logged as published and counted for its client, the months, and the media list.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateTask } from '@/data/actions';
import { closeApp, currentView, freshData, installDom, openApp, signInAs, tables, TODAY } from '@/test/app';
import { clientFeatures } from './prLib';

// These tests walk whole flows through the real app; several agents' suites may be running at once.
vi.setConfig({ testTimeout: 30_000 });

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const task = (id: string) => tables().tasks.find((t) => t.id === id)!;
const features = () => tables().tasks.filter((t) => t.tenantId === 't_reform' && t.pr);
const contacts = () => tables().mediaContacts.filter((c) => c.tenantId === 't_reform');
const card = (id: string) => document.querySelector<HTMLElement>(`[data-feature="${id}"]`)!;
const column = (name: string) => screen.findByRole('group', { name: new RegExp(`^${name}:`) });
const clientRow = async (name: string) => within(await screen.findByRole('table', { name: 'Features by client' })).getByText(name).closest('tr')!;
/** The account lead who manages the client with two PR features a month. */
const leadOf = (clientId: string) => tables().clients.find((c) => c.id === clientId)!.accountManagerId!;

describe('who may open the PR tracker', () => {
  it('a designer and HR are refused', async () => {
    for (const seat of ['u_anjali', 'u_divya']) {
      await openApp('/projects/pr', seat);
      expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
      expect(screen.queryByText('Coverage log')).not.toBeInTheDocument();
      closeApp();
    }
  });

  it('a PR executive sees the desk’s features, edits only the ones they are on, and cannot export', async () => {
    await openApp('/projects/pr', 'u_irene');
    const toPitch = await column('To pitch');
    // December's own three, and two still open from November.
    expect(within(toPitch).getAllByRole('article')).toHaveLength(5);
    expect(within(toPitch).getAllByText('Carried from November 2026')).toHaveLength(2);
    expect(within(await clientRow('Northgate Builders')).getByText('0 of 1')).toBeInTheDocument();
    expect(within(await clientRow('Verve Motors')).getByText('0 of 2')).toBeInTheDocument();
    // tasks.edit is "their own": a button only on the two cards Irene is on.
    expect(screen.getAllByRole('button', { name: 'Log the pitch' })).toHaveLength(2);
    expect(within(card('tk_000287')).getByRole('button', { name: 'Log the pitch' })).toBeInTheDocument();
    expect(within(card('tk_000573')).queryByRole('button', { name: 'Log the pitch' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a feature' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
  });

  it('an account lead reads their client’s features and the log, and changes nothing', async () => {
    const lead = leadOf('c_12');
    const { user } = await openApp('/projects/pr', lead);
    expect(within(await clientRow('Verve Motors')).getByText('0 of 2')).toBeInTheDocument();
    expect(screen.queryByText('Northgate Builders')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log the pitch' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a feature' })).not.toBeInTheDocument();
    const log = await screen.findByRole('table', { name: 'Coverage log' });
    const published = features().filter((t) => t.clientId === 'c_12' && t.pr!.publishedOn && !t.cancelledAt);
    expect(within(log).getAllByRole('row').slice(1)).toHaveLength(published.length);
    expect(within(log).queryByRole('button', { name: /^Edit coverage/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();

    // The media list: who writes where, without the desk's contact details.
    await user.click(screen.getByRole('tab', { name: /Media list/ }));
    const list = await screen.findByRole('table', { name: 'Media list' });
    expect(within(list).getAllByRole('row').slice(1)).toHaveLength(contacts().length);
    expect(within(list).queryByRole('columnheader', { name: 'Email' })).not.toBeInTheDocument();
    expect(within(list).queryByRole('columnheader', { name: 'Phone' })).not.toBeInTheDocument();
    expect(screen.queryByText(contacts()[0].email)).not.toBeInTheDocument();
    expect(screen.getByText('Emails and phone numbers are kept by the PR desk.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add contact' })).not.toBeInTheDocument();
  });
});

describe('a feature, from pitch to published', () => {
  it('logging the pitch moves the card to "pitched, waiting" and keeps it marked as carried', async () => {
    const { user } = await openApp('/projects/pr', 'u_irene');
    await user.click(within((await column('To pitch')).querySelector<HTMLElement>('[data-feature="tk_000268"]')!).getByRole('button', { name: 'Log the pitch' }));
    const form = await screen.findByRole('dialog', { name: 'Pitch and coverage' });
    await user.click(within(form).getByLabelText('Pitched on'));
    await user.click(await screen.findByLabelText('Wednesday 2 December 2026, today'));
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(task('tk_000268').pr!.pitchedOn).toBe(TODAY));
    expect(task('tk_000268').completedAt).toBeNull();
    const waiting = await column('Pitched, waiting');
    await waitFor(() => expect(waiting.querySelector('[data-feature="tk_000268"]')).not.toBeNull());
    expect(within(card('tk_000268')).getByText('Carried from November 2026')).toBeInTheDocument();
    expect(within(card('tk_000268')).getByRole('button', { name: 'Log coverage' })).toBeInTheDocument();
  });

  it('logging it as published completes the card, adds it to the log and to the client’s count', async () => {
    const { user } = await openApp('/projects/pr', 'u_irene');
    expect(within(await clientRow('Northgate Builders')).getByText('0 of 1')).toBeInTheDocument();
    const logBefore = features().filter((t) => t.pr!.publishedOn).length;

    await user.click(within(card('tk_000287')).getByRole('button', { name: 'Log the pitch' }));
    const form = await screen.findByRole('dialog', { name: 'Pitch and coverage' });
    expect(within(form).getByLabelText('Publication')).toHaveValue(task('tk_000287').pr!.publication);
    await user.click(within(form).getByLabelText('Published on'));
    await user.click(await screen.findByLabelText('Wednesday 2 December 2026, today'));
    await user.type(within(form).getByLabelText('Link to the feature'), 'https://news.example.com/northgate-towers');
    await user.type(within(form).getByLabelText('Screenshot link'), 'https://files.example.com/press/northgate.png');
    expect(within(form).getByText(/moves the card to “Published”/)).toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(task('tk_000287').completedAt).not.toBeNull());
    expect(task('tk_000287').pr).toMatchObject({ publishedOn: TODAY, url: 'https://news.example.com/northgate-towers', screenshotUrl: 'https://files.example.com/press/northgate.png' });
    expect(task('tk_000287').stageId).toBe('st_pr_published');

    // The pipeline, the client's count and the log all agree.
    await waitFor(async () => expect((await column('Published')).querySelector('[data-feature="tk_000287"]')).not.toBeNull());
    expect(within(await clientRow('Northgate Builders')).getByText('1 of 1')).toBeInTheDocument();
    const log = await screen.findByRole('table', { name: 'Coverage log' });
    expect(within(log).getAllByRole('row').slice(1)).toHaveLength(logBefore + 1);
    const link = within(log).getAllByRole('link', { name: 'Read' }).find((a) => a.getAttribute('href') === 'https://news.example.com/northgate-towers')!;
    expect(link).toBeTruthy();
    const row = link.closest('tr')!;
    expect(within(row).getByRole('link', { name: 'Open' })).toHaveAttribute('href', 'https://files.example.com/press/northgate.png');
    expect(row).toHaveTextContent(task('tk_000287').pr!.publication);
    expect(row).toHaveTextContent('Northgate Builders');
    // The same number every other page reads for this client's month.
    signInAs('u_irene');
    expect(clientFeatures(currentView(), '2026-12').find((c) => c.client.id === 'c_05')).toMatchObject({ promised: 1, published: 1, toPitch: 0 });
  });

  it('refuses a published date with no publication, and a link that is not a web address', async () => {
    const { user } = await openApp('/projects/pr', 'u_irene');
    await user.click(within(await screen.findByRole('group', { name: /^To pitch:/ })).getAllByRole('button', { name: 'Log the pitch' })[0]);
    const form = await screen.findByRole('dialog', { name: 'Pitch and coverage' });
    await user.clear(within(form).getByLabelText('Publication'));
    await user.click(within(form).getByLabelText('Published on'));
    await user.click(await screen.findByLabelText('Wednesday 2 December 2026, today'));
    await user.type(within(form).getByLabelText('Link to the feature'), 'javascript:alert(1)');
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    expect(await within(form).findByText('Enter the publication it ran in.')).toBeInTheDocument();
    expect(within(form).getByText('Links start with https://')).toBeInTheDocument();
    expect(features().filter((t) => t.pr!.publishedOn === TODAY)).toHaveLength(0);
  });

  it('adds a feature outside the plan, for this month, owned by whoever adds it', async () => {
    const { user } = await openApp('/projects/pr', 'u_irene');
    await user.click(await screen.findByRole('button', { name: 'Add a feature' }));
    const form = await screen.findByRole('dialog', { name: 'Add a feature' });
    await user.click(within(form).getByLabelText(/^Client/));
    await user.click(await screen.findByRole('option', { name: /Verve Motors/ }));
    await user.type(within(form).getByLabelText(/^Feature/), 'Founder profile');
    await user.type(within(form).getByLabelText('Publication'), 'Harbour Business Journal');
    await user.click(within(form).getByRole('button', { name: 'Add feature' }));
    await waitFor(() => expect(features().some((t) => t.title === 'Founder profile')).toBe(true));
    const made = features().find((t) => t.title === 'Founder profile')!;
    expect(made).toMatchObject({ clientId: 'c_12', workMonth: '2026-12', origin: 'manual', createdBy: 'u_irene', boardId: 'b_pr' });
    expect(made.pr).toMatchObject({ publication: 'Harbour Business Journal', pitchedOn: null, publishedOn: null });
    expect(made.steps.some((s) => s.userId === 'u_irene')).toBe(true);
    await waitFor(async () => expect((await column('To pitch')).querySelector(`[data-feature="${made.id}"]`)).not.toBeNull());
    // Outside the plan: the promise stays two, and the row says there is one more.
    const row = await clientRow('Verve Motors');
    expect(within(row).getByText('0 of 2')).toBeInTheDocument();
    expect(within(row).getByText('1 outside the plan')).toBeInTheDocument();
  });
});

describe('months and the log', () => {
  it('a feature still open from November is November’s own there, and carried in December', async () => {
    await openApp('/projects/pr?month=2026-11', 'u_aisha');
    expect(within(await clientRow('Verve Motors')).getByText('1 of 2')).toBeInTheDocument();
    await waitFor(() => expect(card('tk_000545')).not.toBeNull());
    expect(within(card('tk_000545')).queryByText(/Carried from/)).not.toBeInTheDocument();
    expect((await column('Published')).querySelector('[data-feature="tk_000544"]')).not.toBeNull();
    closeApp();

    await openApp('/projects/pr', 'u_aisha');
    await waitFor(() => expect(card('tk_000545')).not.toBeNull());
    expect(within(card('tk_000545')).getByText('Carried from November 2026')).toBeInTheDocument();
    // November's published feature is not on December's pipeline, and still in the log.
    expect(card('tk_000544')).toBeNull();
    expect(within(await screen.findByRole('table', { name: 'Coverage log' })).getAllByRole('row').slice(1)).toHaveLength(features().filter((t) => t.pr!.publishedOn).length);
  });

  it('the log filters by client, publication and dates from the address', async () => {
    const published = features().filter((t) => t.pr!.publishedOn && !t.cancelledAt);
    const one = published[0];
    await openApp(`/projects/pr?publication=${encodeURIComponent(one.pr!.publication)}`, 'u_aisha');
    let log = await screen.findByRole('table', { name: 'Coverage log' });
    expect(within(log).getAllByRole('row').slice(1)).toHaveLength(published.filter((t) => t.pr!.publication === one.pr!.publication).length);
    closeApp();

    const latest = published.map((t) => t.pr!.publishedOn!).sort().at(-1)!;
    await openApp(`/projects/pr?client=${one.clientId}&from=${latest}&to=${latest}`, 'u_aisha');
    log = await screen.findByRole('table', { name: 'Coverage log' });
    expect(within(log).getAllByRole('row').slice(1)).toHaveLength(published.filter((t) => t.clientId === one.clientId && t.pr!.publishedOn === latest).length);
    closeApp();

    await openApp('/projects/pr?from=2030-01-01', 'u_aisha');
    expect(await screen.findByText('No coverage matches these filters')).toBeInTheDocument();
  });
});

describe('the media list', () => {
  it('a contact is added, archived and brought back by the PR desk', async () => {
    const { user } = await openApp('/projects/pr?tab=media', 'u_irene');
    const list = await screen.findByRole('table', { name: 'Media list' });
    expect(within(list).getByRole('columnheader', { name: 'Email' })).toBeInTheDocument();
    expect(within(list).getByText(contacts()[0].email)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add contact' }));
    const form = await screen.findByRole('dialog', { name: 'Add a media contact' });
    await user.click(within(form).getByRole('button', { name: 'Add contact' }));
    expect(await within(form).findByText('Enter the publication.')).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Publication/), 'Harbour Business Journal');
    await user.type(within(form).getByLabelText(/^Journalist/), 'Tessa Mathew');
    await user.type(within(form).getByLabelText('Beat'), 'Real estate');
    await user.type(within(form).getByLabelText('Email'), 'tessa.mathew@press.example');
    await user.click(within(form).getByRole('button', { name: 'Add contact' }));
    await waitFor(() => expect(contacts().some((c) => c.name === 'Tessa Mathew')).toBe(true));
    const made = () => contacts().find((c) => c.name === 'Tessa Mathew')!;
    expect(made()).toMatchObject({ outlet: 'Harbour Business Journal', beat: 'Real estate', email: 'tessa.mathew@press.example', archivedAt: null });
    const row = (await screen.findByText('Tessa Mathew')).closest('tr')!;
    expect(within(row).getByText('Never')).toBeInTheDocument();

    await user.click(within(row).getByRole('button', { name: 'More for Tessa Mathew' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    await waitFor(() => expect(made().archivedAt).not.toBeNull());
    await waitFor(() => expect(screen.queryByText('Tessa Mathew')).not.toBeInTheDocument());

    await user.click(screen.getByRole('radio', { name: /Archived/ }));
    const archived = (await screen.findByText('Tessa Mathew')).closest('tr')!;
    await user.click(within(archived).getByRole('button', { name: 'More for Tessa Mathew' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Bring back' }));
    await waitFor(() => expect(made().archivedAt).toBeNull());
    expect(await screen.findByText('Nobody is archived')).toBeInTheDocument();
  });

  it('shows when each journalist was last pitched, from the features that name them', async () => {
    const mine = task('tk_000268');
    const contact = contacts().find((c) => c.outlet === mine.pr!.publication && c.name === mine.pr!.journalist)!;
    expect(contact).toBeTruthy();
    signInAs('u_irene');
    await updateTask(mine.id, { pr: { ...mine.pr!, pitchedOn: TODAY } });
    const { url, user } = await openApp('/projects/pr?tab=media', 'u_irene');
    const row = (await screen.findByText(contact.name)).closest('tr')!;
    expect(within(row).getByText('Today')).toBeInTheDocument();
    // Nobody named on a feature has never been pitched; the filter finds exactly them.
    await user.click(screen.getByRole('combobox', { name: 'Last pitched' }));
    await user.click(await screen.findByRole('option', { name: 'Never' }));
    await waitFor(() => expect(url()).toContain('pitched=never'));
    const pitchedKeys = new Set(features().filter((t) => t.pr!.pitchedOn).map((t) => `${t.pr!.publication}|${t.pr!.journalist}`));
    const never = contacts().filter((c) => !pitchedKeys.has(`${c.outlet}|${c.name}`));
    expect(within(screen.getByRole('table', { name: 'Media list' })).getAllByRole('row').slice(1)).toHaveLength(never.length);
    expect(screen.queryByText(contact.name)).not.toBeInTheDocument();
  });
});
