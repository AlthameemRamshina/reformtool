// @vitest-environment jsdom
/**
 * The shell in the real app: who is let in, what each role is shown, and the things every
 * page shares (search, the bell, check-in, favourite views, the demo strips).
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { viewAs } from '@/data/session';
import { closeApp, currentView, freshData, installDom, openApp, SEED, signInAs, tables, TODAY } from '@/test/app';
import { canOpen, homeFor, visibleNav } from './nav';

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const nav = () => screen.getByRole('navigation', { name: 'Main' });

describe('getting in', () => {
  it('sends a signed-out visitor to sign-in, and a click on a person signs them in at their home', async () => {
    const { user, url } = await openApp('/leads');
    expect(await screen.findByRole('heading', { name: 'Sign in to your workspace' })).toBeInTheDocument();
    expect(url()).toBe('/sign-in');
    await user.click(screen.getByRole('button', { name: /Aisha Rahman/ }));
    await waitFor(() => expect(url()).toBe('/dashboard'));
    expect(within(nav()).getByRole('link', { name: /Dashboard/ })).toBeInTheDocument();
  });

  it('refuses an email nobody has, in words', async () => {
    const { user } = await openApp('/sign-in');
    await user.type(await screen.findByLabelText('Work email'), 'nobody@example.com');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('No account uses that email address.')).toBeInTheDocument();
  });

  it('takes a platform admin with no workspace to the platform console, not into a tenant', async () => {
    const { url } = await openApp('/', SEED.platformAdminUserId);
    await waitFor(() => expect(url()).toBe('/platform'));
  });
});

describe('what each role is shown', () => {
  it('the founder sees every section', async () => {
    await openApp('/', SEED.ownerUserId);
    const n = await screen.findByRole('navigation', { name: 'Main' });
    for (const label of ['Dashboard', 'Leads', 'Projects', 'Clients', 'HR']) expect(within(n).getByRole('link', { name: new RegExp(`^${label}`) })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
  });

  it('a designer is shown their own dashboard, their work and HR, and nothing of leads, money or settings', async () => {
    const { url } = await openApp('/', 'u_anjali');
    const n = await screen.findByRole('navigation', { name: 'Main' });
    // She lands on her own dashboard, the only one her role has.
    await waitFor(() => expect(url()).toBe('/dashboard/me'));
    expect(within(n).queryByRole('link', { name: /^Leads/ })).not.toBeInTheDocument();
    expect(within(n).getByRole('link', { name: /^Dashboard/ })).toBeInTheDocument();
    expect(within(n).getByRole('link', { name: /^HR/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
    expect(within(n).getByRole('link', { name: /^Projects/ })).toBeInTheDocument();
  });

  it('a typed address the role does not open is refused, not just hidden', async () => {
    await openApp('/settings/roles', 'u_anjali');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to my home' })).toHaveAttribute('href', '/dashboard/me');
  });

  it('never links to a page it would refuse, for any member', () => {
    for (const m of tables().members.filter((x) => x.status === 'active')) {
      signInAs(m.userId, m.tenantId);
      const v = currentView();
      const links = visibleNav(v).flatMap((s) => s.items);
      expect(links.length, `${m.userId} has somewhere to go`).toBeGreaterThan(0);
      for (const item of links) expect(canOpen(v, item.to), `${m.userId} → ${item.to}`).toBe(true);
      expect(canOpen(v, homeFor(v))).toBe(true);
    }
  });

  it('a person only ever sees boards they have work on or belong to, unless they see every task', () => {
    signInAs('u_gokul'); // web developer: one board
    const v = currentView();
    const boards = visibleNav(v).find((s) => s.key === 'projects')!.items.filter((i) => i.to.startsWith('/projects/board/'));
    const visibleBoardIds = new Set(v.tasks.map((t) => t.boardId));
    for (const b of boards) {
      const board = v.activeBoards.find((x) => `/projects/board/${x.slug}` === b.to)!;
      expect(v.session.member.boardIds.includes(board.id) || visibleBoardIds.has(board.id)).toBe(true);
    }
    expect(boards.length).toBeLessThan(v.activeBoards.length);
  });
});

describe('two workspaces', () => {
  it('someone with a seat in both switches between them and sees only one at a time', async () => {
    const { user } = await openApp('/hr/people', SEED.bothTenantsUserId);
    const first = currentView().tenant;
    expect(first.id).toBe(SEED.reformTenantId);
    await user.click(await screen.findByRole('button', { name: /Amal Dev/ }));
    const other = tables().tenants.find((t) => t.id === SEED.secondTenantId)!;
    await user.click(await screen.findByRole('menuitem', { name: other.name }));
    await waitFor(() => expect(currentView().tenant.id).toBe(SEED.secondTenantId));
    const v = currentView();
    expect(v.clients.every((c) => c.tenantId === SEED.secondTenantId)).toBe(true);
    expect(v.members.every((m) => m.tenantId === SEED.secondTenantId)).toBe(true);
    await waitFor(() => expect(document.title).toContain(other.name));
  });
});

describe('the top bar', () => {
  it('search finds a client the person may see and opens it', async () => {
    const { user, url } = await openApp('/hr/people', SEED.ownerUserId);
    const client = currentView().clients.find((c) => !c.archivedAt)!;
    const box = await screen.findByRole('combobox', { name: 'Search leads, clients and tasks' });
    await user.type(box, client.name.slice(0, 6));
    const list = await screen.findByRole('listbox', { name: 'Search results' });
    await user.click(within(list).getAllByRole('option', { name: new RegExp(client.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })[0]);
    await waitFor(() => expect(url()).toBe(`/clients/${client.id}`));
  });

  it('search never returns what the role cannot see', async () => {
    const { user } = await openApp('/hr/people', 'u_anjali');
    const anyLead = tables().leads.find((l) => l.tenantId === SEED.reformTenantId)!;
    await user.type(await screen.findByRole('combobox', { name: 'Search leads, clients and tasks' }), anyLead.name);
    const list = await screen.findByRole('listbox', { name: 'Search results' });
    expect(within(list).queryByText('Leads')).not.toBeInTheDocument();
  });

  it('checking in from the top bar records today, once', async () => {
    const me = 'u_neha';
    const { user } = await openApp('/hr/people', me);
    const before = tables().attendance.filter((a) => a.userId === me && a.date === TODAY).length;
    if (before === 0) {
      await user.click(await screen.findByRole('button', { name: 'Check in' }));
      await user.click(await screen.findByRole('menuitem', { name: 'At the office' }));
      await waitFor(() => expect(tables().attendance.filter((a) => a.userId === me && a.date === TODAY)).toHaveLength(1), { timeout: 6000 });
    }
    expect(await screen.findByRole('button', { name: /Check out/ }, { timeout: 6000 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check in' })).not.toBeInTheDocument();
  });

  it('the bell lists this person’s notifications and marks them read', async () => {
    const withUnread = tables().notifications.find((n) => n.tenantId === SEED.reformTenantId && !n.readAt);
    expect(withUnread, 'the sample data has an unread notification').toBeTruthy();
    const me = withUnread!.userId;
    const { user } = await openApp('/hr/people', me);
    await user.click(await screen.findByRole('button', { name: /Notifications: \d+ unread/ }));
    await user.click(await screen.findByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(tables().notifications.filter((n) => n.userId === me && n.tenantId === SEED.reformTenantId && !n.readAt)).toHaveLength(0));
  });
});

describe('favourite views', () => {
  it('saves the page’s filters to the sidebar, privately, and removes them again', async () => {
    const { user } = await openApp('/hr/people?team=design', SEED.ownerUserId);
    await user.click(await screen.findByRole('button', { name: 'Save this page as a favourite view' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save as a favourite view' });
    await user.type(within(dialog).getByLabelText(/Name/), 'Design team');
    await user.click(within(dialog).getByRole('button', { name: 'Save view' }));
    const link = await screen.findByRole('link', { name: /Design team/ });
    expect(link).toHaveAttribute('href', '/hr/people?team=design');
    const saved = tables().savedViews.find((s) => s.name === 'Design team')!;
    expect(saved.ownerId).toBe(SEED.ownerUserId);
    expect(saved.visibility).toBe('private');
    // Private means private: nobody else's view holds it.
    signInAs('u_meera');
    expect(currentView().savedViews.some((s) => s.id === saved.id)).toBe(false);
  });

  it('shows a view shared with everyone only to people who can open its page', async () => {
    const shared = tables().savedViews.find((s) => s.tenantId === SEED.reformTenantId && s.visibility === 'everyone' && s.pinned && s.path.startsWith('/leads'))!;
    expect(shared).toBeTruthy();
    await openApp('/dashboard', SEED.ownerUserId);
    expect(await screen.findByRole('link', { name: new RegExp(shared.name) })).toBeInTheDocument();
    closeApp();
    // A designer has no leads: the view is not a way to be shown a page that then refuses them.
    await openApp('/projects/my-work', 'u_anjali');
    await screen.findByRole('navigation', { name: 'Main' });
    expect(canOpen(currentView(), shared.path)).toBe(false);
    expect(screen.queryByRole('link', { name: new RegExp(shared.name) })).toBeNull();
  });
});

describe('demo strips', () => {
  it('viewing as someone shows whose seat it is and narrows the navigation to theirs', async () => {
    await openApp('/hr/people', SEED.ownerUserId);
    await screen.findByRole('navigation', { name: 'Main' });
    viewAs('u_anjali');
    expect(await screen.findByText(/Viewing as/)).toBeInTheDocument();
    await waitFor(() => expect(within(nav()).queryByRole('link', { name: /^Leads/ })).not.toBeInTheDocument());
    expect(currentView().me).toBe('u_anjali');
    (await screen.findByRole('button', { name: 'Back to me' })).click();
    await waitFor(() => expect(within(nav()).getByRole('link', { name: /^Leads/ })).toBeInTheDocument());
  });
});
