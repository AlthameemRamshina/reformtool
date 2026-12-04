/**
 * The harness for tests that drive the real app in jsdom: the sample data, a pinned clock,
 * a signed-in person, and the whole shell rendered at a path.
 *
 *   // @vitest-environment jsdom
 *   beforeAll(installDom);
 *   beforeEach(freshData);
 *   afterEach(closeApp);
 *
 *   it('…', async () => {
 *     const { user } = await openApp('/leads', 'u_rahul');
 *     await user.click(await screen.findByRole('button', { name: 'New lead' }));
 *   });
 *
 * Every test starts from the same sample data, on Wednesday 2 December 2026 at 11:30 in
 * Kozhikode. People are named by their sample ids: u_aisha (founder), u_nihal (account lead),
 * u_meera (team lead), u_anjali (designer), u_rahul (sales lead), u_minha (sales),
 * u_divya (HR), u_ramesh (accounts), u_irene (PR), u_amal (a seat in both workspaces).
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { vi } from 'vitest';
import { App } from '@/app/App';
import { setNowForTests } from '@/data/clock';
import { runJobs } from '@/data/jobs';
import { buildSeed, SEED } from '@/data/seed';
import { resolveSession, setAuth } from '@/data/session';
import { initStore, store } from '@/data/store';
import { buildView, type View } from '@/data/view';
import type { ID, Tables } from '@/domain/types';
import { dateOfTs } from '@/lib/dates';

export const NOW = '2026-12-02T06:00:00.000Z'; // 11:30 in Kozhikode
export const TODAY = '2026-12-02';
export { SEED };

let pristine: Tables | null = null;

/** What jsdom leaves out and Radix, sonner or the shell reach for. Call in `beforeAll`. */
export function installDom(): void {
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', RO);
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', { writable: true, value: (q: string) => ({ matches: false, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) });
  }
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.scrollIntoView ??= () => {};
  proto.scrollTo ??= () => {};
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  (window as unknown as Record<string, unknown>).scrollTo = () => {};
}

/** Pin the clock and put the untouched sample data in the store. Call in `beforeEach`. */
export async function freshData(): Promise<void> {
  setNowForTests(NOW);
  localStorage.clear();
  pristine ??= buildSeed(TODAY, NOW);
  await initStore({ seed: () => ({ tables: structuredClone(pristine!), seededFor: TODAY }), persist: false, fresh: true });
  runJobs();
  setAuth({ userId: null, tenantId: null, actingAs: null });
}

export const tables = (): Tables => store.getState().tables;

/** Sign a sample person in without going through the sign-in page. */
export function signInAs(userId: ID, tenantId: ID = SEED.reformTenantId): void {
  setAuth({ userId, tenantId, actingAs: null });
}

/** The signed-in person's view, as the screens see it. */
export function currentView(): View {
  const st = resolveSession(tables());
  if (st.kind !== 'ok') throw new Error('nobody is signed in');
  return buildView(tables(), st.session, dateOfTs(NOW, st.session.tenant.timezone), store.getState().version);
}

export interface OpenApp {
  user: UserEvent;
  /** The current path and query, as the address bar would show it. */
  url: () => string;
}

/** Render the whole app at a path, optionally signed in as someone, and wait until it has settled. */
export async function openApp(path = '/', asUserId?: ID, tenantId?: ID): Promise<OpenApp> {
  if (asUserId) signInAs(asUserId, tenantId);
  window.history.pushState({}, '', path);
  const user = userEvent.setup();
  render(<App />);
  // The data loads first, then a lazy page; wait for whichever the path leads to.
  await waitFor(() => {
    if (screen.queryByRole('status', { name: 'Loading the workspace' })) throw new Error('still loading');
  });
  return { user, url: () => `${window.location.pathname}${window.location.search}` };
}

/** Call in `afterEach`. */
export function closeApp(): void {
  cleanup();
  setAuth({ userId: null, tenantId: null, actingAs: null });
  window.history.pushState({}, '', '/');
}
