// @vitest-environment jsdom
/**
 * The platform console: only for the platform's own admins, counts only, and the two things
 * it can do to a tenant: create one, and suspend or restore one.
 */
import { configure, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { listTenants } from '@/data/actions';
import { ROLE_TEMPLATES } from '@/domain/permissions';
import { closeApp, currentView, freshData, installDom, openApp, SEED, signInAs, tables } from '@/test/app';

// Each page is fetched the first time it is opened; on a busy machine that can take longer than the default second.
configure({ asyncUtilTimeout: 6000 });
vi.setConfig({ testTimeout: 40_000 });

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

const dialog = () => screen.getByRole('dialog');

describe('who gets in', () => {
  it('a workspace owner is refused, with a way back', async () => {
    await openApp('/platform', SEED.ownerUserId);
    expect(await screen.findByText('You do not have access to the platform console')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to my workspace' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('button', { name: 'New workspace' })).not.toBeInTheDocument();
    expect(() => listTenants()).toThrow('Only the platform’s own admins can do that.');
  });

  it('the platform admin sees every workspace by count, and none of its data', async () => {
    await openApp('/platform', SEED.platformAdminUserId);
    const table = await screen.findByRole('table', { name: 'Workspaces' });
    const t = tables();
    for (const tenant of t.tenants) {
      const row = within(table).getByText(tenant.name).closest('tr')!;
      const clients = t.clients.filter((c) => c.tenantId === tenant.id && !c.archivedAt).length;
      const open = t.tasks.filter((x) => x.tenantId === tenant.id && !x.completedAt && !x.cancelledAt).length;
      const cells = within(row).getAllByRole('cell').map((c) => c.textContent);
      expect(cells[4]).toBe(String(clients));
      expect(cells[5]).toBe(String(open));
    }
    // Counts only: no client or lead is named anywhere on the page.
    for (const c of t.clients.slice(0, 12)) expect(screen.queryByText(c.name)).not.toBeInTheDocument();
    for (const l of t.leads.slice(0, 12)) expect(screen.queryByText(l.name)).not.toBeInTheDocument();
  });
});

describe('creating a workspace', () => {
  it('a new workspace starts with its own roles and boards, and nobody else’s data', async () => {
    const before = tables();
    const reformRoles = before.roles.filter((r) => r.tenantId === SEED.reformTenantId).length;
    const { user } = await openApp('/platform', SEED.platformAdminUserId);
    await user.click(await screen.findByRole('button', { name: 'New workspace' }));
    expect(within(dialog()).getByText('What a new workspace starts with')).toBeInTheDocument();
    expect(within(dialog()).getByText(/No leads, clients, tasks or money, and nothing from any other workspace/)).toBeInTheDocument();

    // What is missing is said before anything is sent.
    await user.click(within(dialog()).getByRole('button', { name: 'Create workspace' }));
    expect(await within(dialog()).findByText('Name the workspace.')).toBeInTheDocument();
    expect(tables().tenants).toHaveLength(before.tenants.length);

    await user.type(within(dialog()).getByLabelText(/^Workspace name/), 'Harbour Lane Studio');
    await user.type(within(dialog()).getByLabelText(/^Owner’s name/), 'Sana Kareem');
    await user.type(within(dialog()).getByLabelText(/^Owner’s email/), 'sana@harbourlane.example');
    await user.click(within(dialog()).getByRole('button', { name: 'Create workspace' }));

    await waitFor(() => expect(tables().tenants.some((x) => x.name === 'Harbour Lane Studio')).toBe(true));
    const t = tables();
    const tenant = t.tenants.find((x) => x.name === 'Harbour Lane Studio')!;
    expect(tenant).toMatchObject({ status: 'active', country: 'India', baseCurrency: 'INR', timezone: 'Asia/Kolkata', currencies: ['INR'] });
    expect(tenant.settings.billing.gstInvoicePrefix).toBe('HLS');

    // Its own configuration.
    const roles = t.roles.filter((r) => r.tenantId === tenant.id);
    expect(roles.map((r) => r.name)).toEqual(ROLE_TEMPLATES.map((r) => r.name));
    expect(roles.filter((r) => r.system === 'owner')).toHaveLength(1);
    const boards = t.boards.filter((b) => b.tenantId === tenant.id);
    expect(boards.length).toBeGreaterThan(0);
    for (const b of boards) expect(t.stages.filter((s) => s.boardId === b.id && s.tenantId === tenant.id).some((s) => s.kind === 'done')).toBe(true);
    expect(t.leadStages.filter((s) => s.tenantId === tenant.id).map((s) => s.type).sort()).toContain('won');
    expect(t.shifts.filter((s) => s.tenantId === tenant.id && s.isDefault)).toHaveLength(1);

    // Nobody else's data, and nobody else's rows touched.
    for (const name of ['clients', 'leads', 'tasks', 'invoices', 'quotations', 'retainers', 'attendance', 'expenses'] as const) expect((t[name] as Array<{ tenantId: string }>).filter((r) => r.tenantId === tenant.id)).toHaveLength(0);
    expect(t.roles.filter((r) => r.tenantId === SEED.reformTenantId)).toHaveLength(reformRoles);
    expect(new Set(roles.map((r) => r.id)).size).toBe(roles.length);
    expect(roles.some((r) => before.roles.some((o) => o.id === r.id))).toBe(false);

    // One person: the owner, invited.
    const seats = t.members.filter((m) => m.tenantId === tenant.id);
    expect(seats).toHaveLength(1);
    expect(seats[0]).toMatchObject({ status: 'invited', roleId: roles.find((r) => r.system === 'owner')!.id });
    expect(t.audit.filter((a) => a.tenantId === tenant.id).map((a) => a.action)).toEqual(['workspace_created']);

    // The console says so, and lists it.
    expect(await screen.findByText('Harbour Lane Studio is ready')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Workspaces' })).getByText('Harbour Lane Studio')).toBeInTheDocument();

    // The owner is on the sign-in page, and signing in lands in an empty workspace of their own.
    closeApp();
    const again = await openApp('/sign-in');
    await again.user.click(await screen.findByRole('button', { name: /Sana Kareem/ }));
    await waitFor(() => expect(currentView().tenant.id).toBe(tenant.id));
    const v = currentView();
    expect(v.session.role.system).toBe('owner');
    expect(v.clients).toHaveLength(0);
    expect(v.leads).toHaveLength(0);
    expect(v.tasks).toHaveLength(0);
    expect(v.members).toHaveLength(1);
    expect(v.boards.map((b) => b.id).sort()).toEqual(boards.map((b) => b.id).sort());
    expect(v.audit.every((a) => a.tenantId === tenant.id)).toBe(true);
  });

  it('refuses a name that is already a workspace', async () => {
    const { user } = await openApp('/platform', SEED.platformAdminUserId);
    await user.click(await screen.findByRole('button', { name: 'New workspace' }));
    await user.type(within(dialog()).getByLabelText(/^Workspace name/), 'Saltwater Studio');
    expect(await within(dialog()).findByText('A workspace called Saltwater Studio already exists.')).toBeInTheDocument();
    await user.type(within(dialog()).getByLabelText(/^Owner’s name/), 'Sana Kareem');
    await user.type(within(dialog()).getByLabelText(/^Owner’s email/), 'sana@harbourlane.example');
    await user.click(within(dialog()).getByRole('button', { name: 'Create workspace' }));
    expect(tables().tenants).toHaveLength(2);
  });
});

describe('suspending a workspace', () => {
  it('says what suspension does, then its people land on the paused page until it is restored', async () => {
    const { user } = await openApp('/platform', SEED.platformAdminUserId);
    await user.click(await screen.findByRole('button', { name: 'Suspend Saltwater Studio' }));
    expect(await screen.findByText('Suspend Saltwater Studio?')).toBeInTheDocument();
    expect(screen.getByText(/Nobody in it can sign in while it is suspended/)).toBeInTheDocument();
    expect(screen.getByText(/No data is deleted/)).toBeInTheDocument();
    const rows = { clients: tables().clients.length, tasks: tables().tasks.length };
    await user.click(screen.getByRole('button', { name: 'Suspend workspace' }));
    await waitFor(() => expect(tables().tenants.find((x) => x.id === SEED.secondTenantId)!.status).toBe('suspended'));
    expect(tables().tenants.find((x) => x.id === SEED.reformTenantId)!.status).toBe('active');
    expect({ clients: tables().clients.length, tasks: tables().tasks.length }).toEqual(rows);
    expect(tables().audit.some((a) => a.tenantId === SEED.secondTenantId && a.action === 'workspace_suspended')).toBe(true);
    expect(await screen.findByRole('button', { name: 'Restore Saltwater Studio' })).toBeInTheDocument();

    // Its owner lands on the paused page, whatever address they open.
    closeApp();
    await openApp('/clients', SEED.secondOwnerUserId, SEED.secondTenantId);
    expect(await screen.findByText('Saltwater Studio is paused')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();

    // The other workspace is untouched.
    closeApp();
    await openApp('/settings/workspace', SEED.ownerUserId);
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument();

    // Restored, the owner is back in.
    closeApp();
    const admin = await openApp('/platform', SEED.platformAdminUserId);
    await admin.user.click(await screen.findByRole('button', { name: 'Restore Saltwater Studio' }));
    await admin.user.click(await screen.findByRole('button', { name: 'Restore workspace' }));
    await waitFor(() => expect(tables().tenants.find((x) => x.id === SEED.secondTenantId)!.status).toBe('active'));
    closeApp();
    signInAs(SEED.secondOwnerUserId, SEED.secondTenantId);
    expect(currentView().tenant.name).toBe('Saltwater Studio');
  });
});
