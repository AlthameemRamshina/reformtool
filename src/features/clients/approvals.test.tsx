// @vitest-environment jsdom
/**
 * Approvals in the real app: the list of work waiting on clients and what came back, and
 * the page a client opens from a link with no account — approving, asking for changes, and
 * a link that has been used, replaced, expired or mistyped.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decideApprovalByToken, recordApproval, sendForApproval } from '@/data/actions';
import { setNowForTests } from '@/data/clock';
import { setAuth } from '@/data/session';
import type { Approval } from '@/domain/types';
import { closeApp, currentView, freshData, installDom, NOW, openApp, SEED, signInAs, tables } from '@/test/app';
import { counters, filterWaiting } from './filter';

beforeAll(installDom);
beforeEach(() => {
  document.documentElement.style.cssText = '';
  return freshData();
});
afterEach(closeApp);

const REFORM = SEED.reformTenantId;
const approval = (id: string) => tables().approvals.find((a) => a.id === id)!;
const taskOf = (a: Approval) => tables().tasks.find((t) => t.id === a.taskId)!;
const stageKind = (stageId: string) => tables().stages.find((s) => s.id === stageId)!.kind;
const signOut = () => setAuth({ userId: null, tenantId: null, actingAs: null });
/** Rounds still with the client, whose link still works. */
const openRounds = () => tables().approvals.filter((a) => a.tenantId === REFORM && !a.decidedAt && a.expiresAt > NOW);
/** A round with the client whose task title no other waiting task shares, so a row can be found by name. */
function uniqueOpenRound(): Approval {
  const titles = new Map<string, number>();
  const waiting = tables().approvals.filter((a) => a.tenantId === REFORM && !a.decidedAt);
  for (const a of waiting) titles.set(taskOf(a).title, (titles.get(taskOf(a).title) ?? 0) + 1);
  return openRounds().find((a) => titles.get(taskOf(a).title) === 1 && a.openedAt)!;
}
const rowNames = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .map((r) => r.getAttribute('aria-label'))
    .filter((n): n is string => !!n);

describe('/clients/approvals', () => {
  it('lists everything waiting on a client, oldest first, with the state of each link', async () => {
    await openApp('/clients/approvals', SEED.ownerUserId);
    const table = await screen.findByRole('table', { name: 'Waiting on clients' });
    const v = currentView();
    const rows = filterWaiting(v, new URLSearchParams());
    const waiting = tables().approvals.filter((a) => a.tenantId === REFORM && !a.decidedAt);
    expect(rows.length).toBe(waiting.length);
    expect(rowNames(table)).toEqual(rows.map((r) => r.task.title));
    expect(counters['/clients/approvals']!(v, new URLSearchParams(), NOW, '/clients/approvals')).toBe(rows.length);
    // Longest wait first.
    expect(rows.map((r) => r.days)).toEqual([...rows.map((r) => r.days)].sort((a, b) => b - a));
    // A link past its date says so, and one nobody opened says that.
    expect(waiting.some((a) => a.expiresAt <= NOW)).toBe(true);
    expect(within(table).getAllByText(/^Expired /).length).toBe(waiting.filter((a) => a.expiresAt <= NOW).length);
    expect(within(table).getAllByText('Not opened').length).toBe(waiting.filter((a) => !a.openedAt).length);
  });

  it('shows an account lead only their own clients’ approvals', async () => {
    await openApp('/clients/approvals', 'u_tara');
    const table = await screen.findByRole('table', { name: 'Waiting on clients' });
    const mine = new Set(tables().clients.filter((c) => c.accountManagerId === 'u_tara').map((c) => c.id));
    const expected = tables().approvals.filter((a) => a.tenantId === REFORM && !a.decidedAt && mine.has(a.clientId));
    expect(expected.length).toBeGreaterThan(0);
    expect(rowNames(table).sort()).toEqual(expected.map((a) => taskOf(a).title).sort());
    expect(currentView().approvals.every((a) => mine.has(a.clientId))).toBe(true);
  });

  it('filters by client and by how long it has waited, from the address', async () => {
    await openApp('/clients/approvals?client=c_02&age=3', SEED.ownerUserId);
    const table = await screen.findByRole('table', { name: 'Waiting on clients' });
    const rows = filterWaiting(currentView(), new URLSearchParams('client=c_02&age=3'));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.clientId === 'c_02' && r.days >= 3)).toBe(true);
    expect(rowNames(table)).toHaveLength(rows.length);
  });

  it('records an answer given on a call: changes need a comment, and the work goes back', async () => {
    const a = uniqueOpenRound();
    const task = taskOf(a);
    const manager = tables().clients.find((c) => c.id === a.clientId)!.accountManagerId!;
    const { user } = await openApp('/clients/approvals', manager);
    const table = await screen.findByRole('table', { name: 'Waiting on clients' });
    await user.click(within(table).getByRole('button', { name: `Actions for ${task.title}` }));
    await user.click(await screen.findByRole('menuitem', { name: 'Record the client’s answer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record the client’s answer' });

    await user.click(within(dialog).getByRole('radio', { name: 'Asked for changes' }));
    await user.click(within(dialog).getByRole('button', { name: 'Record answer' }));
    expect(await within(dialog).findByText('Write down what the client wants changed.')).toBeInTheDocument();
    expect(approval(a.id).decidedAt).toBeNull();

    await user.type(within(dialog).getByLabelText(/What they want changed/), 'Use the winter offer price.');
    await user.click(within(dialog).getByRole('button', { name: 'Record answer' }));
    await waitFor(() => expect(approval(a.id).decision).toBe('changes'));
    const after = approval(a.id);
    expect(after.recordedBy).toBe(manager);
    expect(after.comment).toBe('Use the winter offer price.');
    expect(after.decidedByName).not.toBe('');
    // The task has left the client stage and is back with the team.
    expect(stageKind(taskOf(a).stageId)).not.toBe('client');
    expect(taskOf(a).completedAt).toBeNull();
    // It is no longer waiting, and shows under what came back.
    await waitFor(() => expect(within(screen.getByRole('table', { name: 'Waiting on clients' })).queryByRole('row', { name: task.title })).not.toBeInTheDocument());
    await user.click(screen.getByRole('tab', { name: /Came back/ }));
    const back = await screen.findByRole('table', { name: 'What came back' });
    const row = within(back).getAllByRole('row', { name: task.title })[0]!;
    expect(row).toHaveTextContent('Changes asked for');
    expect(row).toHaveTextContent('Use the winter offer price.');
    expect(row).toHaveTextContent(/recorded by/);
  });

  it('sends an expired link again: the same round, the same link, a new date', async () => {
    const expired = tables().approvals.find((a) => a.tenantId === REFORM && !a.decidedAt && a.expiresAt <= NOW)!;
    const task = taskOf(expired);
    const rounds = tables().approvals.filter((x) => x.taskId === expired.taskId).length;
    const { user } = await openApp(`/clients/approvals?client=${expired.clientId}&age=7`, SEED.ownerUserId);
    const table = await screen.findByRole('table', { name: 'Waiting on clients' });
    const row = within(table).getAllByRole('row', { name: task.title })[0]!;
    expect(row).toHaveTextContent(/Expired/);
    await user.click(within(row).getByRole('button', { name: `Actions for ${task.title}` }));
    // An expired link is not offered for copying.
    expect(screen.queryByRole('menuitem', { name: 'Copy the link' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('menuitem', { name: 'Send again with a new expiry' }));
    await waitFor(() => expect(approval(expired.id).expiresAt > NOW).toBe(true));
    const after = approval(expired.id);
    expect(after.token).toBe(expired.token);
    expect(after.round).toBe(expired.round);
    expect(after.sentBy).toBe(SEED.ownerUserId);
    expect(tables().approvals.filter((x) => x.taskId === expired.taskId)).toHaveLength(rounds);
    // Choosing from the row's menu does not also open the task.
    expect(new URLSearchParams(window.location.search).has('task')).toBe(false);
    await waitFor(() => expect(within(screen.getByRole('table', { name: 'Waiting on clients' })).getAllByRole('row', { name: task.title })[0]).toHaveTextContent(/Works until/));
  });

  it('copies the link a client opens, for a round that still works', async () => {
    const a = uniqueOpenRound();
    const task = taskOf(a);
    const { user } = await openApp('/clients/approvals', SEED.ownerUserId);
    const table = await screen.findByRole('table', { name: 'Waiting on clients' });
    await user.click(within(table).getByRole('button', { name: `Actions for ${task.title}` }));
    await user.click(await screen.findByRole('menuitem', { name: 'Copy the link' }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/a/${a.token}`));
    // Copying sends nothing and changes nothing.
    expect(approval(a.id)).toEqual(a);
  });

  it('lets someone who cannot run approvals look, and offers them no actions', async () => {
    await openApp('/clients/approvals', 'u_anjali');
    const table = await screen.findByRole('table', { name: 'Waiting on clients' });
    expect(rowNames(table).length).toBeGreaterThan(0);
    expect(within(table).queryByRole('button', { name: /^Actions for / })).not.toBeInTheDocument();
  });
});

describe('/a/:token — the page a client opens, with no account', () => {
  const open = async (token: string) => {
    signOut();
    return openApp(`/a/${token}`);
  };

  it('shows the one piece of work, in the agency’s colours, and nothing else of the workspace', async () => {
    const a = openRounds().find((x) => !x.openedAt)!;
    const task = taskOf(a);
    const client = tables().clients.find((c) => c.id === a.clientId)!;
    const tenant = tables().tenants.find((t) => t.id === REFORM)!;
    const { url } = await open(a.token);
    expect(await screen.findByRole('heading', { name: task.title, level: 1 })).toBeInTheDocument();
    expect(url()).toBe(`/a/${a.token}`);
    // No sign-in, no shell.
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sign in to your workspace' })).not.toBeInTheDocument();
    expect(screen.getByText(`for ${client.name}`)).toBeInTheDocument();
    expect(screen.getByText(`Round ${a.round}`)).toBeInTheDocument();

    // The brand is written on this page's own element, not on the document.
    const root = screen.getByRole('main').parentElement!;
    expect(root.style.getPropertyValue('--brand-action')).toBe(tenant.brand.action);
    expect(document.documentElement.style.getPropertyValue('--brand-action')).toBe('');
    // Laid out for a phone: it is not inside the desk-width shell.
    expect(root.closest('.desk')).toBeNull();

    // The first look is counted, once.
    await waitFor(() => expect(approval(a.id).opens).toBe(1));
    expect(approval(a.id).openedAt).not.toBeNull();

    // Nobody from the team is named, no money, no internal notes.
    const text = document.body.textContent ?? '';
    const team = tables().members.filter((m) => m.tenantId === REFORM).map((m) => tables().users.find((u) => u.id === m.userId)!.name);
    expect(team.length).toBeGreaterThan(10);
    for (const name of team) expect(text.includes(name), `${name} is not named on the client’s page`).toBe(false);
    expect(text).not.toMatch(/[₹£]|AED|INR/);
    for (const c of tables().taskComments.filter((x) => x.taskId === task.id && x.authorId)) expect(text.includes(c.body)).toBe(false);
    for (const n of tables().clientNotes.filter((x) => x.clientId === client.id)) expect(text.includes(n.body)).toBe(false);
  });

  it('approves: a name is asked for, the round is closed and the work moves on', async () => {
    const a = openRounds().find((x) => x.openedAt)!;
    const before = a.opens;
    const { user } = await open(a.token);
    await screen.findByRole('heading', { name: taskOf(a).title, level: 1 });
    await waitFor(() => expect(approval(a.id).opens).toBe(before + 1));

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Please enter your name.')).toBeInTheDocument();
    expect(approval(a.id).decidedAt).toBeNull();

    await user.type(screen.getByLabelText(/Your name/), 'Priya Test');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Thank you. It is approved.')).toBeInTheDocument();
    const after = approval(a.id);
    expect(after.decision).toBe('approved');
    expect(after.decidedByName).toBe('Priya Test');
    expect(after.recordedBy).toBeNull();
    expect(after.decidedAt!.slice(0, 16)).toBe(NOW.slice(0, 16));
    expect(stageKind(taskOf(a).stageId)).not.toBe('client');
    // Nothing more to press.
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask for changes' })).not.toBeInTheDocument();
    // The agency sees it under what came back.
    signInAs(SEED.ownerUserId);
    expect(currentView().approvals.find((x) => x.id === a.id)!.decision).toBe('approved');
  });

  it('asks for changes: the comment is required, and it reaches the task', async () => {
    const a = openRounds().find((x) => x.openedAt)!;
    const comments = tables().taskComments.filter((c) => c.taskId === a.taskId).length;
    const { user } = await open(a.token);
    await screen.findByRole('heading', { name: taskOf(a).title, level: 1 });
    await user.type(screen.getByLabelText(/Your name/), 'Priya Test');
    await user.click(screen.getByRole('button', { name: 'Ask for changes' }));
    expect(await screen.findByText('Please say what you would like changed.')).toBeInTheDocument();
    expect(approval(a.id).decidedAt).toBeNull();

    await user.type(screen.getByLabelText(/Comment/), 'The date on the banner is wrong.');
    await user.click(screen.getByRole('button', { name: 'Ask for changes' }));
    expect(await screen.findByText('Thank you. Your changes have been sent.')).toBeInTheDocument();
    const after = approval(a.id);
    expect(after.decision).toBe('changes');
    expect(after.comment).toBe('The date on the banner is wrong.');
    // Back with the team, not done, with the client's words on the task.
    expect(stageKind(taskOf(a).stageId)).not.toBe('client');
    expect(taskOf(a).completedAt).toBeNull();
    const added = tables().taskComments.filter((c) => c.taskId === a.taskId);
    expect(added).toHaveLength(comments + 1);
    expect(added.at(-1)).toMatchObject({ authorId: null, body: 'The date on the banner is wrong.' });
  });

  it('refuses a link that has been answered already', async () => {
    const used = tables().approvals.find((a) => a.tenantId === REFORM && a.decision === 'approved')!;
    const snapshot = structuredClone(used);
    await open(used.token);
    expect(await screen.findByText('This round has already been answered')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: taskOf(used).title, level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Your name/)).not.toBeInTheDocument();
    // Looking at an answered link changes nothing, not even the count of looks.
    expect(approval(used.id)).toEqual(snapshot);
    await expect(decideApprovalByToken(used.token, 'changes', { name: 'Someone', comment: 'Again' })).rejects.toThrow('This has already been answered. Thank you.');
    expect(approval(used.id)).toEqual(snapshot);
  });

  it('refuses a link that has expired, and says how to get one that works', async () => {
    const expired = tables().approvals.find((a) => a.tenantId === REFORM && !a.decidedAt && a.expiresAt <= NOW)!;
    const snapshot = structuredClone(expired);
    await open(expired.token);
    expect(await screen.findByText('This link has expired')).toBeInTheDocument();
    expect(screen.getByText(/Ask Reform Media to send it again/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(approval(expired.id)).toEqual(snapshot);
    await expect(decideApprovalByToken(expired.token, 'approved', { name: 'Someone' })).rejects.toThrow('This link has expired. Ask the agency to send it again.');
    expect(approval(expired.id).decidedAt).toBeNull();
  });

  it('refuses when the link expires or is answered elsewhere while the page is open', async () => {
    const [first, second] = openRounds().filter((x) => x.openedAt);
    // Answered in another window.
    const one = await open(first!.token);
    await screen.findByRole('heading', { name: taskOf(first!).title, level: 1 });
    await decideApprovalByToken(first!.token, 'approved', { name: 'Someone Else' });
    await one.user.type(screen.getByLabelText(/Your name/), 'Priya Test');
    await one.user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('This has already been answered. Thank you.')).toBeInTheDocument();
    expect(screen.getByText('This round has already been answered')).toBeInTheDocument();
    expect(approval(first!.id).decidedByName).toBe('Someone Else');
    closeApp();

    // Left open past its date.
    const two = await open(second!.token);
    await screen.findByRole('heading', { name: taskOf(second!).title, level: 1 });
    await two.user.type(screen.getByLabelText(/Your name/), 'Priya Test');
    setNowForTests(new Date(Date.parse(second!.expiresAt) + 60_000).toISOString());
    await two.user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('This link has expired. Ask the agency to send it again.')).toBeInTheDocument();
    expect(screen.getByText('This link has expired')).toBeInTheDocument();
    expect(approval(second!.id).decidedAt).toBeNull();
  });

  it('a second round shows what was asked for before, and the first round’s link no longer takes an answer', async () => {
    const a = uniqueOpenRound();
    const manager = tables().clients.find((c) => c.id === a.clientId)!.accountManagerId!;
    signInAs(manager);
    await recordApproval(a.taskId, 'changes', { byName: 'Priya Test', comment: 'Make the logo larger.' });
    const next = await sendForApproval(a.taskId);
    expect(next.round).toBe(a.round + 1);
    expect(next.token).not.toBe(a.token);

    const { user } = await open(next.token);
    await screen.findByRole('heading', { name: taskOf(a).title, level: 1 });
    expect(screen.getByText(`Round ${next.round}`)).toBeInTheDocument();
    const earlier = document.querySelector<HTMLElement>('[aria-label="Earlier rounds"]')!;
    expect(earlier).toHaveTextContent(`Round ${a.round}`);
    expect(earlier).toHaveTextContent('Changes asked for');
    expect(earlier).toHaveTextContent('Make the logo larger.');
    // The person who recorded it for the client is not named.
    expect(earlier.textContent).not.toContain(tables().users.find((u) => u.id === manager)!.name);

    await user.type(screen.getByLabelText(/Your name/), 'Priya Test');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Thank you. It is approved.')).toBeInTheDocument();
    expect(approval(next.id).decision).toBe('approved');
    closeApp();

    // The old link reads as answered and points to the newer one.
    await open(a.token);
    expect(await screen.findByText('This round has already been answered')).toBeInTheDocument();
    expect(screen.getByText(/has sent a newer version since/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('says a link that matches nothing opens nothing, and gives nothing away', async () => {
    await open('not-a-real-token');
    expect(await screen.findByText('This link does not open anything')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Reform Media');
    await expect(decideApprovalByToken('not-a-real-token', 'approved', { name: 'Someone' })).rejects.toThrow('This link is not valid.');
  });
});
