// @vitest-environment jsdom
/**
 * Leads in the real app: who sees which leads, what the list, the pipeline, the follow-ups
 * page and the drawer do, and the rules that must hold whatever the screen does (one lead
 * per phone number, a reason for every loss, a lead becomes a client once).
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { View } from '@/data';
import { convertLead, saveRole, setLeadOwner } from '@/data/actions';
import type { Lead } from '@/domain/types';
import { dateOfTs } from '@/lib/dates';
import { closeApp, currentView, freshData, installDom, NOW, openApp, SEED, signInAs, tables, TODAY } from '@/test/app';
import { counters, filterFollowUps, filterLeads } from './filter';

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const FOUNDER = SEED.ownerUserId;
const REFORM = SEED.reformTenantId;

const leadNow = (id: string) => tables().leads.find((l) => l.id === id)!;
const stageType = (v: View, l: Lead) => v.leadStage(l.stageId)?.type;
/** Leads whose name no other lead in the view shares, so a test can find one on the page by name. */
function uniquelyNamed(v: View): Lead[] {
  const seen = new Map<string, number>();
  for (const l of v.leads) seen.set(l.name, (seen.get(l.name) ?? 0) + 1);
  return v.leads.filter((l) => seen.get(l.name) === 1 && !l.archivedAt);
}
const leadTable = () => screen.findByRole('table', { name: 'Leads' });
const bodyRows = (table: HTMLElement) => within(table).getAllByRole('row').slice(1);

describe('who sees which leads', () => {
  it('lists every live lead for the founder, with stage tabs that add up to the total', async () => {
    await openApp('/leads', FOUNDER);
    const table = await leadTable();
    const v = currentView();
    const live = v.leads.filter((l) => !l.archivedAt);
    expect(live.length).toBeGreaterThan(25);
    expect(screen.getByText(new RegExp(`^${live.length} leads · \\d+ new this month$`))).toBeInTheDocument();
    const counts = within(screen.getByRole('radiogroup', { name: 'Stage' }))
      .getAllByRole('radio')
      .map((t) => Number(/(\d+)$/.exec(t.textContent ?? '')![1]));
    expect(counts[0]).toBe(live.length);
    expect(counts.slice(1).reduce((a, b) => a + b, 0)).toBe(live.length);
    expect(within(table).getByRole('columnheader', { name: 'Value' })).toBeInTheDocument();
    expect(bodyRows(table)).toHaveLength(25);
  });

  it('shows a sales executive only their own leads and the ones nobody owns yet', async () => {
    await openApp('/leads', 'u_minha');
    await leadTable();
    const v = currentView();
    const everyLead = tables().leads.filter((l) => l.tenantId === REFORM);
    expect(v.leads.length).toBeGreaterThan(0);
    expect(v.leads.length).toBeLessThan(everyLead.length);
    for (const l of v.leads) expect(l.ownerId === 'u_minha' || l.ownerId === null || l.createdBy === 'u_minha', `${l.name} is hers to see`).toBe(true);
    // Follow-ups and history follow the lead: nothing of a lead she cannot see reaches her.
    const mine = new Set(v.leads.map((l) => l.id));
    expect(v.followUps.every((f) => mine.has(f.leadId))).toBe(true);
    expect(v.leadEvents.every((e) => mine.has(e.leadId))).toBe(true);
    const live = v.leads.filter((l) => !l.archivedAt).length;
    expect(screen.getByText(new RegExp(`^${live} leads? · `))).toBeInTheDocument();
    // She cannot assign or archive, so there is nothing to select.
    expect(screen.queryByRole('checkbox', { name: 'Select every lead on this page' })).not.toBeInTheDocument();
  });

  it('says a lead is not available when its link is opened by someone who may not see it', async () => {
    const other = tables().leads.find((l) => l.tenantId === REFORM && l.ownerId === 'u_rahul' && l.createdBy !== 'u_minha')!;
    await openApp(`/leads?lead=${other.id}`, 'u_minha');
    expect(await screen.findByText('This lead is not available to you')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: other.name })).not.toBeInTheDocument();
  });

  it('keeps one workspace’s leads out of another, even by a typed link', async () => {
    const reformLead = tables().leads.find((l) => l.tenantId === REFORM)!;
    await openApp(`/leads?lead=${reformLead.id}`, SEED.secondOwnerUserId, SEED.secondTenantId);
    expect(await screen.findByText('This lead is not available to you')).toBeInTheDocument();
    const v = currentView();
    expect(v.tenant.id).toBe(SEED.secondTenantId);
    expect(v.leads.every((l) => l.tenantId === SEED.secondTenantId)).toBe(true);
    expect(v.leadStages.every((s) => s.tenantId === SEED.secondTenantId)).toBe(true);
  });

  it('refuses the lead pages to a role without leads', async () => {
    await openApp('/leads/pipeline', 'u_anjali');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    expect(currentView().leads).toHaveLength(0);
  });

  it('hides lead values from a role that may not see them: no column, no budget, no numbers in the data', async () => {
    signInAs(FOUNDER);
    const sales = tables().roles.find((r) => r.tenantId === REFORM && r.name === 'Sales')!;
    await saveRole({ id: sales.id, name: sales.name, permissions: { ...sales.permissions, 'leads.value': false } });
    const { user } = await openApp('/leads', 'u_minha');
    const table = await leadTable();
    expect(within(table).queryByRole('columnheader', { name: 'Value' })).not.toBeInTheDocument();
    expect(currentView().leads.every((l) => l.value === 0)).toBe(true);
    await user.click(bodyRows(table)[0]);
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByText('Owner')).toBeInTheDocument();
    expect(within(drawer).queryByText('Budget')).not.toBeInTheDocument();
  });
});

describe('the list', () => {
  it('keeps the stage and the search in the address, and shows the rows that match', async () => {
    const { user, url } = await openApp('/leads', FOUNDER);
    await leadTable();
    const v = currentView();
    const stage = v.leadStages.filter((s) => s.type === 'open').sort((a, b) => a.position - b.position)[1];
    await user.click(within(screen.getByRole('radiogroup', { name: 'Stage' })).getByRole('radio', { name: new RegExp(`^${stage.name}`) }));
    await waitFor(() => expect(url()).toBe(`/leads?stage=${stage.id}`));
    const expected = v.leads.filter((l) => !l.archivedAt && l.stageId === stage.id);
    expect(expected.length).toBeGreaterThan(0);
    expect(bodyRows(await leadTable())).toHaveLength(Math.min(25, expected.length));

    const target = uniquelyNamed(v).find((l) => l.stageId === stage.id)!;
    await user.type(screen.getByLabelText('Search leads'), target.name);
    await waitFor(() => expect(bodyRows(screen.getByRole('table', { name: 'Leads' }))).toHaveLength(1));
    expect(new URLSearchParams(url().split('?')[1]).get('q')).toBe(target.name);
    expect(within(screen.getByRole('table', { name: 'Leads' })).getByText(target.name)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(url()).toBe(`/leads?stage=${stage.id}`));
  });

  it('opens the drawer from a row and closes it again without losing the filters', async () => {
    const { user, url } = await openApp('/leads?score=hot', FOUNDER);
    const table = await leadTable();
    const first = filterLeads(currentView(), new URLSearchParams('score=hot'), NOW)[0].lead;
    await user.click(bodyRows(table)[0]);
    const drawer = await screen.findByRole('dialog', { name: first.name });
    expect(url()).toBe(`/leads?score=hot&lead=${first.id}`);
    await user.click(within(drawer).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(url()).toBe('/leads?score=hot'));
  });

  it('counts a saved view with the same filter the list uses', () => {
    signInAs(FOUNDER);
    const v = currentView();
    const stage = v.leadStages.find((s) => s.type === 'open')!;
    const params = new URLSearchParams({ stage: stage.id, score: 'hot' });
    const expected = v.leads.filter((l) => !l.archivedAt && l.stageId === stage.id && l.score === 'hot').length;
    expect(counters['/leads'](v, params, NOW, '/leads')).toBe(expected);
    // "Me" in a saved view means whoever is looking, not whoever saved it.
    signInAs('u_minha');
    const hers = currentView();
    expect(counters['/leads'](hers, new URLSearchParams('owner=me'), NOW, '/leads')).toBe(hers.leads.filter((l) => !l.archivedAt && l.ownerId === 'u_minha').length);
  });

  it('gives several leads to one person at once', async () => {
    const { user } = await openApp('/leads', FOUNDER);
    const table = await leadTable();
    const picked = filterLeads(currentView(), new URLSearchParams(), NOW)
      .slice(0, 3)
      .map((r) => r.lead);
    for (const row of bodyRows(table).slice(0, 3)) await user.click(within(row).getByRole('checkbox'));
    const bar = await screen.findByRole('region', { name: 'Selected leads' });
    expect(within(bar).getByText('3 leads selected')).toBeInTheDocument();
    await user.click(within(bar).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: /Akhil Ramesh/ }));
    await waitFor(() => expect(picked.map((l) => leadNow(l.id).ownerId)).toEqual(['u_akhil', 'u_akhil', 'u_akhil']));
    // Open follow-ups go with the lead.
    for (const l of picked) expect(tables().followUps.filter((f) => f.leadId === l.id && !f.doneAt).every((f) => f.ownerId === 'u_akhil')).toBe(true);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Selected leads' })).not.toBeInTheDocument());
  });
});

describe('a new lead', () => {
  it('catches a phone number that is already a lead while it is typed, then adds a new one as hers', async () => {
    const { user, url } = await openApp('/leads', 'u_minha');
    await leadTable();
    const mine = currentView().leads.find((l) => l.ownerId === 'u_minha' && l.phone.startsWith('91') && l.phone.length === 12)!;
    const notMine = tables().leads.find((l) => l.tenantId === REFORM && l.ownerId === 'u_rahul' && l.createdBy !== 'u_minha' && l.phone.startsWith('91') && l.phone.length === 12)!;
    const before = tables().leads.length;

    await user.click(screen.getByRole('button', { name: 'New lead' }));
    const dialog = await screen.findByRole('dialog', { name: 'New lead' });
    const phone = within(dialog).getByLabelText(/^Phone/);
    await user.type(within(dialog).getByLabelText(/^Name/), 'Zara Test');

    await user.type(phone, mine.phone.slice(2));
    expect(await within(dialog).findByText(`${mine.name} already has this number`)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Open that lead' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Add lead' })).toBeDisabled();

    // A lead she cannot see is still a duplicate, but she is not offered a way into it.
    await user.clear(phone);
    await user.type(phone, notMine.phone.slice(2));
    expect(await within(dialog).findByText(`${notMine.name} already has this number`)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Open that lead' })).not.toBeInTheDocument();
    expect(tables().leads).toHaveLength(before);

    await user.clear(phone);
    await user.type(phone, '90000 12345');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Add lead' })).toBeEnabled());
    await user.click(within(dialog).getByRole('button', { name: 'Add lead' }));
    await waitFor(() => expect(tables().leads).toHaveLength(before + 1));
    const added = tables().leads.find((l) => l.phone === '919000012345')!;
    expect(added).toMatchObject({ name: 'Zara Test', ownerId: 'u_minha', tenantId: REFORM, createdBy: 'u_minha', firstResponseAt: null });
    await waitFor(() => expect(url()).toBe(`/leads?lead=${added.id}`));
    // The answer clock is running on it.
    expect(await within(await screen.findByRole('dialog', { name: 'Zara Test' })).findByText(/^Waiting .* for a first answer$/)).toBeInTheDocument();
  });

  it('needs a name and a usable phone number before anything is saved', async () => {
    const { user } = await openApp('/leads', FOUNDER);
    await leadTable();
    const before = tables().leads.length;
    await user.click(screen.getByRole('button', { name: 'New lead' }));
    const dialog = await screen.findByRole('dialog', { name: 'New lead' });
    await user.type(within(dialog).getByLabelText(/^Phone/), '123');
    await user.click(within(dialog).getByRole('button', { name: 'Add lead' }));
    expect(await within(dialog).findByText('Enter the lead’s name.')).toBeInTheDocument();
    expect(within(dialog).getByText('Enter the phone number with its country or area code.')).toBeInTheDocument();
    expect(tables().leads).toHaveLength(before);
  });
});

describe('the lead drawer', () => {
  it('asks why before a lead is marked lost, and closes its open follow-ups', async () => {
    signInAs(FOUNDER);
    const v0 = currentView();
    const lost = v0.leadStages.find((s) => s.type === 'lost')!;
    const withOpen = new Set(v0.followUps.filter((f) => !f.doneAt).map((f) => f.leadId));
    const lead = uniquelyNamed(v0).find((l) => stageType(v0, l) === 'open' && withOpen.has(l.id) && !l.clientId)!;
    const reason = v0.lostReasons.find((r) => !r.archivedAt)!;

    const { user } = await openApp(`/leads?lead=${lead.id}`, FOUNDER);
    const drawer = await screen.findByRole('dialog', { name: lead.name });
    await user.click(within(drawer).getByRole('button', { name: /^Stage:/ }));
    await user.click(await screen.findByRole('menuitem', { name: lost.name }));
    const dialog = await screen.findByRole('dialog', { name: `Why was ${lead.name} lost?` });
    await user.click(within(dialog).getByRole('button', { name: 'Mark lost' }));
    expect(await within(dialog).findByText('Choose why the lead was lost.')).toBeInTheDocument();
    expect(leadNow(lead.id).stageId).toBe(lead.stageId);

    await user.selectOptions(within(dialog).getByLabelText(/^Reason/), reason.id);
    await user.click(within(dialog).getByRole('button', { name: 'Mark lost' }));
    await waitFor(() => expect(leadNow(lead.id).stageId).toBe(lost.id));
    expect(leadNow(lead.id)).toMatchObject({ lostReasonId: reason.id, wonAt: null });
    expect(leadNow(lead.id).lostAt).not.toBeNull();
    expect(tables().followUps.filter((f) => f.leadId === lead.id && !f.doneAt)).toHaveLength(0);
    expect(await screen.findByText(new RegExp(`^Lost on .*: ${reason.name}$`))).toBeInTheDocument();
  });

  it('lets a sales executive take a lead nobody owns, but not give a lead away', async () => {
    signInAs('u_minha');
    const v0 = currentView();
    const free = uniquelyNamed(v0).find((l) => !l.ownerId && stageType(v0, l) === 'open')!;
    const { user } = await openApp(`/leads?lead=${free.id}`, 'u_minha');
    const drawer = await screen.findByRole('dialog', { name: free.name });
    // No owner picker for her: only the offer to take it.
    expect(within(drawer).queryByRole('combobox')).not.toBeInTheDocument();
    await user.click(within(drawer).getByRole('button', { name: 'Take it' }));
    await waitFor(() => expect(leadNow(free.id).ownerId).toBe('u_minha'));
    await waitFor(() => expect(within(drawer).queryByRole('button', { name: 'Take it' })).not.toBeInTheDocument());
    await expect(setLeadOwner(free.id, 'u_rahul')).rejects.toMatchObject({ code: 'forbidden' });
    expect(leadNow(free.id).ownerId).toBe('u_minha');
  });

  it('logs a call, which goes on the history and stops the answer clock', async () => {
    signInAs(FOUNDER);
    const v0 = currentView();
    const waiting = uniquelyNamed(v0).find((l) => !l.firstResponseAt && stageType(v0, l) === 'open')!;
    const { user } = await openApp(`/leads?lead=${waiting.id}`, FOUNDER);
    const drawer = await screen.findByRole('dialog', { name: waiting.name });
    expect(within(drawer).getByText(/^Waiting .* for a first answer$/)).toBeInTheDocument();
    await user.click(within(drawer).getByRole('button', { name: 'Call' }));
    const dialog = await screen.findByRole('dialog', { name: 'Log a call' });
    await user.type(within(dialog).getByLabelText(/^What happened/), 'Wants reels from January');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(leadNow(waiting.id).firstResponseAt).not.toBeNull());
    expect(tables().leadEvents.some((e) => e.leadId === waiting.id && e.kind === 'call' && e.text === 'Wants reels from January' && e.actorId === FOUNDER)).toBe(true);
    await waitFor(() => expect(screen.queryByText(/^Waiting .* for a first answer$/)).not.toBeInTheDocument());
    // The drawer is reachable again once the dialog over it has closed.
    expect(await within(await screen.findByRole('region', { name: 'Activity' })).findByText('Wants reels from January')).toBeInTheDocument();
  });

  it('turns a lead into a client once: the client, the lead and the address all agree', async () => {
    signInAs(FOUNDER);
    const v0 = currentView();
    const lead = uniquelyNamed(v0).find((l) => stageType(v0, l) === 'open' && !l.clientId && l.value > 0)!;
    const clientsBefore = tables().clients.length;
    const { user, url } = await openApp(`/leads?lead=${lead.id}`, FOUNDER);
    const drawer = await screen.findByRole('dialog', { name: lead.name });
    await user.click(within(drawer).getByRole('button', { name: 'Convert to client' }));
    const dialog = await screen.findByRole('dialog', { name: `Turn ${lead.name} into a client` });
    expect(within(dialog).getByLabelText(/^Client name/)).toHaveValue(lead.company || lead.name);
    await user.click(within(dialog).getByRole('button', { name: 'Create client' }));
    await waitFor(() => expect(leadNow(lead.id).clientId).not.toBeNull());

    const after = leadNow(lead.id);
    const client = tables().clients.find((c) => c.id === after.clientId)!;
    expect(tables().clients).toHaveLength(clientsBefore + 1);
    expect(client).toMatchObject({ tenantId: REFORM, name: lead.company || lead.name, currency: lead.currency });
    expect(tables().leadStages.find((s) => s.id === after.stageId)!.type).toBe('won');
    expect(after.wonAt).not.toBeNull();
    const retainer = tables().retainers.find((r) => r.clientId === client.id)!;
    expect(retainer).toMatchObject({ amount: lead.value, startOn: TODAY });
    await waitFor(() => expect(url()).toBe(`/clients/${client.id}`));

    // A second attempt is refused and makes nothing.
    await expect(convertLead(lead.id, { client: { name: 'Again' }, retainer: null, planFromPackage: false })).rejects.toMatchObject({ code: 'conflict' });
    expect(tables().clients).toHaveLength(clientsBefore + 1);
  });
});

describe('follow-ups', () => {
  it('finishes a follow-up with what happened and sets the next one', async () => {
    signInAs(FOUNDER);
    const v0 = currentView();
    const names = new Set(uniquelyNamed(v0).map((l) => l.id));
    const f = filterFollowUps(v0, 'today', [], []).find((x) => !x.doneAt && names.has(x.leadId))!;
    const lead = v0.leads.find((l) => l.id === f.leadId)!;
    const { user } = await openApp('/leads/follow-ups', FOUNDER);
    const list = await screen.findByRole('list', { name: 'Today follow-ups' });
    await user.click(within(list).getAllByRole('checkbox', { name: `Mark the follow-up with ${lead.name} done` })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Follow-up done' });
    await user.click(within(dialog).getByRole('button', { name: 'Mark done' }));
    expect(await within(dialog).findByText('Say what happened, in a line.')).toBeInTheDocument();
    expect(tables().followUps.find((x) => x.id === f.id)!.doneAt).toBeNull();

    await user.type(within(dialog).getByLabelText(/^What happened/), 'Wants the quote by Friday');
    await user.click(within(dialog).getByRole('button', { name: 'Mark done' }));
    await waitFor(() => expect(tables().followUps.find((x) => x.id === f.id)!.doneAt).not.toBeNull());
    expect(tables().followUps.find((x) => x.id === f.id)).toMatchObject({ outcome: 'Wants the quote by Friday', doneBy: FOUNDER });
    const next = tables().followUps.filter((x) => x.leadId === lead.id && !x.doneAt && x.createdBy === FOUNDER && dateOfTs(x.dueAt, v0.tz) === '2026-12-04');
    expect(next).toHaveLength(1);
    expect(next[0].type).toBe(f.type);
  });

  it('moves a follow-up by a day and counts the move', async () => {
    signInAs(FOUNDER);
    const v0 = currentView();
    const names = new Set(uniquelyNamed(v0).map((l) => l.id));
    const f = filterFollowUps(v0, 'today', [], []).find((x) => !x.doneAt && names.has(x.leadId))!;
    const lead = v0.leads.find((l) => l.id === f.leadId)!;
    const { user } = await openApp('/leads/follow-ups/today', FOUNDER);
    const list = await screen.findByRole('list', { name: 'Today follow-ups' });
    await user.click(within(list).getAllByRole('button', { name: `Move the follow-up with ${lead.name}` })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Move this follow-up' });
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(tables().followUps.find((x) => x.id === f.id)!.moved).toBe(f.moved + 1));
    expect(dateOfTs(tables().followUps.find((x) => x.id === f.id)!.dueAt, v0.tz)).toBe('2026-12-03');
  });

  it('moves every overdue follow-up to today in one go', async () => {
    signInAs(FOUNDER);
    const overdue = filterFollowUps(currentView(), 'overdue', [], []);
    expect(overdue.length).toBeGreaterThan(0);
    const { user } = await openApp('/leads/follow-ups/overdue', FOUNDER);
    await screen.findByRole('list', { name: 'Overdue follow-ups' });
    await user.click(screen.getByRole('button', { name: 'Move all to today' }));
    await user.click(await screen.findByRole('button', { name: 'Move to today' }));
    await waitFor(() => expect(filterFollowUps(currentView(), 'overdue', [], [])).toHaveLength(0));
    expect(await screen.findByText('Nothing is overdue')).toBeInTheDocument();
    for (const f of overdue) {
      const now = tables().followUps.find((x) => x.id === f.id)!;
      expect(dateOfTs(now.dueAt, currentView().tz)).toBe(TODAY);
      expect(now.moved).toBe(f.moved + 1);
    }
  });

  it('gives each tab its own address and a count that matches its rows', async () => {
    const { user, url } = await openApp('/leads/follow-ups', FOUNDER);
    await screen.findByRole('radiogroup', { name: 'When' });
    const v = currentView();
    for (const [tab, label] of [
      ['tomorrow', 'Tomorrow'],
      ['week', 'This week'],
      ['month', 'This month'],
    ] as const) {
      const n = filterFollowUps(v, tab, [], []).length;
      await user.click(within(screen.getByRole('radiogroup', { name: 'When' })).getByRole('radio', { name: new RegExp(`^${label}`) }));
      await waitFor(() => expect(url()).toBe(`/leads/follow-ups/${tab}`));
      expect(within(screen.getByRole('radiogroup', { name: 'When' })).getByRole('radio', { name: new RegExp(`^${label}`) })).toHaveTextContent(new RegExp(`${n}$`));
      if (n) expect(within(screen.getByRole('list', { name: `${label} follow-ups` })).getAllByRole('listitem')).toHaveLength(n);
    }
    // The week holds today and tomorrow; the month holds the week.
    expect(filterFollowUps(v, 'week', [], []).length).toBeGreaterThanOrEqual(filterFollowUps(v, 'today', [], []).length + filterFollowUps(v, 'tomorrow', [], []).length);
  });
});

describe('the pipeline', () => {
  it('moves a lead between stages from its card, and asks for a reason on the way to lost', async () => {
    signInAs(FOUNDER);
    const v0 = currentView();
    const open = v0.leadStages.filter((s) => s.type === 'open' && !s.archivedAt).sort((a, b) => a.position - b.position);
    const lost = v0.leadStages.find((s) => s.type === 'lost')!;
    const lead = uniquelyNamed(v0).find((l) => l.stageId === open[0].id && !l.clientId)!;
    const { user, url } = await openApp('/leads/pipeline', FOUNDER);

    await user.click(await screen.findByRole('button', { name: `Move ${lead.name} to another stage` }));
    await user.click(await screen.findByRole('menuitem', { name: open[1].name }));
    await waitFor(() => expect(leadNow(lead.id).stageId).toBe(open[1].id));
    // Moving a lead means someone has dealt with it.
    expect(leadNow(lead.id).firstResponseAt).not.toBeNull();
    expect(url()).toBe('/leads/pipeline');

    await user.click(await screen.findByRole('button', { name: `Move ${lead.name} to another stage` }));
    await user.click(await screen.findByRole('menuitem', { name: lost.name }));
    expect(await screen.findByRole('dialog', { name: `Why was ${lead.name} lost?` })).toBeInTheDocument();
    expect(leadNow(lead.id).stageId).toBe(open[1].id);
  });

  it('has one column per stage, and the open columns hold exactly the open leads', async () => {
    await openApp('/leads/pipeline', FOUNDER);
    const v = currentView();
    const stages = v.leadStages.filter((s) => !s.archivedAt);
    for (const s of stages.filter((x) => x.type === 'open')) {
      const n = v.leads.filter((l) => !l.archivedAt && l.stageId === s.id).length;
      expect(await screen.findByRole('group', { name: `${s.name}: ${n} ${n === 1 ? 'lead' : 'leads'}` })).toBeInTheDocument();
    }
    expect(screen.getAllByRole('group', { name: /: \d+ leads?$/ })).toHaveLength(stages.length);
  });
});
