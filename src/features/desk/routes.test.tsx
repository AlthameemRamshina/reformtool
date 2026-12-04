// @vitest-environment jsdom
/**
 * Every desk page, opened from one seat of every role in every workspace: it either draws
 * (empty states included) or is refused in words. It never breaks, and it never shows
 * another workspace's rows.
 */
import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { canOpen } from '@/shell/nav';
import { closeApp, currentView, freshData, installDom, openApp, SEED, signInAs, tables } from '@/test/app';

vi.setConfig({ testTimeout: 180_000 });

beforeAll(installDom);
beforeEach(freshData);
afterEach(closeApp);

/** A page, and something only that page draws once it is through its access check. */
const PAGES: Array<{ path: string; drawn: () => HTMLElement | null }> = [
  { path: '/projects/pr', drawn: () => screen.queryByRole('tab', { name: /Features/ }) },
  { path: '/projects/pr?tab=media', drawn: () => screen.queryByRole('radio', { name: /On the list/ }) },
  { path: '/projects/shoots', drawn: () => screen.queryByRole('radio', { name: /Calendar/ }) },
  { path: '/projects/shoots?view=calendar', drawn: () => screen.queryByRole('grid', { name: /^Shoots in/ }) },
  { path: '/hr/hiring', drawn: () => screen.queryByRole('radio', { name: /Closed/ }) },
  { path: '/hr/expenses', drawn: () => screen.queryByRole('button', { name: 'New claim' }) },
];

it('draws or refuses every desk page for every role, in both workspaces', async () => {
  const seats = new Map<string, { userId: string; tenantId: string }>();
  for (const m of tables().members) if (m.status === 'active' && !seats.has(`${m.tenantId}:${m.roleId}`)) seats.set(`${m.tenantId}:${m.roleId}`, { userId: m.userId, tenantId: m.tenantId });
  expect(seats.size).toBeGreaterThan(8);
  let drawn = 0;
  let refused = 0;
  for (const seat of seats.values()) {
    for (const page of PAGES) {
      signInAs(seat.userId, seat.tenantId);
      const allowed = canOpen(currentView(), page.path.split('?')[0]);
      await openApp(page.path, seat.userId, seat.tenantId);
      const what = `${seat.userId} in ${seat.tenantId} at ${page.path}`;
      await waitFor(() => expect(page.drawn() ?? screen.queryByText('You do not have access to this page'), what).not.toBeNull());
      expect(screen.queryByText('This part of the page stopped working'), what).not.toBeInTheDocument();
      if (allowed) {
        expect(page.drawn(), what).not.toBeNull();
        drawn++;
      } else {
        expect(screen.getByText('You do not have access to this page'), what).toBeInTheDocument();
        refused++;
      }
      closeApp();
    }
  }
  expect(drawn).toBeGreaterThan(0);
  expect(refused).toBeGreaterThan(0);
});

it('the second workspace sees none of the first one’s roles, shoots, claims or contacts', async () => {
  const owner = tables().members.find((m) => m.tenantId === SEED.secondTenantId && tables().roles.find((r) => r.id === m.roleId)?.system === 'owner')!;
  const other = { openings: tables().openings.filter((o) => o.tenantId === SEED.secondTenantId), shoots: tables().shoots.filter((s) => s.tenantId === SEED.secondTenantId) };

  await openApp('/hr/hiring?status=all', owner.userId, SEED.secondTenantId);
  await waitFor(() => expect(screen.queryByRole('radio', { name: /Closed/ })).not.toBeNull());
  expect(screen.queryByText('Motion designer')).not.toBeInTheDocument();
  if (other.openings.length === 0) expect(screen.getByText('No roles have been opened yet')).toBeInTheDocument();
  closeApp();

  await openApp('/hr/hiring/op_01', owner.userId, SEED.secondTenantId);
  expect(await screen.findByText('There is no role at this address')).toBeInTheDocument();
  closeApp();

  await openApp('/projects/shoots?shoot=sh_0004', owner.userId, SEED.secondTenantId);
  expect(await screen.findByText('This shoot is not here')).toBeInTheDocument();
  expect(screen.queryByText('Trainer reels batch')).not.toBeInTheDocument();
  closeApp();

  await openApp('/hr/expenses?expense=ex_0001', owner.userId, SEED.secondTenantId);
  expect(await screen.findByText('This claim is not here')).toBeInTheDocument();
  closeApp();

  await openApp('/projects/pr?tab=media', owner.userId, SEED.secondTenantId);
  await waitFor(() => expect(screen.queryByRole('radio', { name: /On the list/ })).not.toBeNull());
  expect(screen.queryByText(tables().mediaContacts.find((c) => c.tenantId === SEED.reformTenantId)!.name)).not.toBeInTheDocument();
});
