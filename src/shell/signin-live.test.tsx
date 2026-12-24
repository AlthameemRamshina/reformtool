// @vitest-environment jsdom
/**
 * The database-backed app from the front door: the sign-in page, the password, and what a
 * person lands on. The database here is a stand-in that hands over the sample workspace; the
 * database's own rules are tested against a real Postgres in src/data/remote.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setBackendForTests } from '@/data/boot';
import { setNowForTests } from '@/data/clock';
import { setRemoteForTests } from '@/data/remote/config';
import { disconnect, type Backend } from '@/data/remote/live';
import { SignedOutError } from '@/data/remote/sync';
import { SYNCED, type PullResult } from '@/data/remote/types';
import { buildSeed } from '@/data/seed';
import { store } from '@/data/store';
import { RepoError, type ID, type Tables } from '@/domain/types';
import { closeApp, installDom, NOW, openApp, SEED, TODAY } from '@/test/app';

const PASSWORD = 'only-for-this-test';
let sample: Tables;
let pushed = 0;
/** The passwords the stand-in was handed, by person. */
const given = new Map<ID, string>();

/** Hands the whole sample workspace to whoever signs in with the one password it knows. */
function standIn(): Backend & { who: ID | null } {
  const everything = (): PullResult => {
    const tables: PullResult['tables'] = {};
    for (const t of SYNCED) (tables as Record<string, unknown>)[t] = (sample[t] as unknown as Array<{ id: ID; tenantId?: ID }>).filter((r) => t === 'tenants' ? r.id === SEED.reformTenantId : t === 'users' || r.tenantId === SEED.reformTenantId).map((r) => ({ id: r.id, rev: 1, data: r }));
    return { me: b.who!, at: NOW, full: true, tables, gone: {} };
  };
  const b: Backend & { who: ID | null } = {
    who: null,
    pull: async () => {
      if (!b.who) throw new SignedOutError();
      return everything();
    },
    push: async (changes) => {
      pushed += changes.length;
      return { at: NOW, revs: changes.filter((c) => c.op === 'put').map((c) => ({ t: c.t, id: c.id, rev: (c.rev ?? 0) + 1 })) };
    },
    // Everybody has a sign-in and nobody a password, until the owner sets one.
    signIns: async () => sample.members.filter((m) => m.tenantId === SEED.reformTenantId).map((m) => ({ userId: m.userId, account: true, password: given.has(m.userId) })),
    setSignIn: async (_tenant, person, password) => {
      given.set(person, password);
      return { created: false, email: sample.users.find((u) => u.id === person)!.email };
    },
    signedIn: async () => b.who != null,
    async signIn(email, password) {
      const user = sample.users.find((u) => u.email === email.trim().toLowerCase());
      if (!user || password !== PASSWORD) throw new RepoError('forbidden', 'That email and password do not match. Check both and try again.');
      b.who = user.id;
    },
    async signOut() {
      b.who = null;
    },
    async setPassword() {},
    onSignedOut() {},
  };
  return b;
}

let backend: ReturnType<typeof standIn>;

beforeAll(() => {
  installDom();
  setNowForTests(NOW);
  sample = buildSeed(TODAY, NOW);
});
beforeEach(() => {
  localStorage.clear();
  pushed = 0;
  given.clear();
  backend = standIn();
  setRemoteForTests(true);
  setBackendForTests(backend);
});
afterEach(() => {
  closeApp();
  disconnect();
  setBackendForTests(null);
  setRemoteForTests(false);
});

const owner = () => sample.users.find((u) => u.id === SEED.ownerUserId)!;

describe('the front door of the database-backed app', () => {
  it('asks for an email and a password, and lists nobody to click', async () => {
    await openApp('/projects');
    expect(await screen.findByRole('heading', { name: 'Sign in to your workspace' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/sign-in');
    expect(screen.getByLabelText('Work email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    // The in-browser build's list of people to sign in as is not here.
    expect(screen.queryByText('Who is signing in?')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: new RegExp(owner().name) })).not.toBeInTheDocument();
  });

  it('says what is missing or wrong, under the field it is about, and lets nobody in', async () => {
    const { user } = await openApp('/');
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your work email.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Work email'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('That does not look like an email address.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Work email'));
    await user.type(screen.getByLabelText('Work email'), owner().email);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your password.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Password'), 'a guess');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('That email and password do not match. Check both and try again.')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/sign-in');
    expect(store.getState().tables.tasks).toHaveLength(0);
  });

  it('with the right password, opens the workspace on the pages that are live, and signs out clean', async () => {
    const { user } = await openApp('/');
    await user.type(await screen.findByLabelText('Work email'), owner().email);
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    // Of the sample founder's dashboards one is live here, Work, and it is home.
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard/work'));
    expect(store.getState().tables.tasks.length).toBeGreaterThan(50);
    const nav = await screen.findByRole('navigation', { name: /main|workspace|sections/i }).catch(() => document.body);
    const side = within(nav as HTMLElement);
    expect(await side.findByText('Projects')).toBeInTheDocument();
    expect(side.queryByText('Leads')).not.toBeInTheDocument();
    expect(await side.findByText('Clients')).toBeInTheDocument();
    expect(side.queryByText('Invoices')).not.toBeInTheDocument();
    // HR is in the database: attendance and leave, people, payroll and assets.
    expect(await side.findByText('HR')).toBeInTheDocument();
    expect(await side.findByText('Dashboard')).toBeInTheDocument();
    expect(side.queryByText('Sales')).not.toBeInTheDocument();

    // The account menu: a password to change, no demo tools, and a way out.
    await user.click(screen.getByRole('button', { name: new RegExp(owner().name.split(' ')[0]!) }));
    expect(await screen.findByRole('menuitem', { name: 'Change password' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Demo tools/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to your workspace' })).toBeInTheDocument();
    expect(backend.who).toBeNull();
    expect(store.getState().tables.tasks).toHaveLength(0);
    expect(store.getState().tables.users).toHaveLength(0);
  });

  it('a page that is not in the database yet says so, instead of showing an empty one', async () => {
    backend.who = SEED.ownerUserId;
    await openApp('/leads');
    expect(await screen.findByText('This part of the workspace is not switched on yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New lead' })).not.toBeInTheDocument();
  });

  it('the owner sets a person’s password from Settings, and is told who can sign in', async () => {
    backend.who = SEED.ownerUserId;
    const person = sample.members.find((m) => m.tenantId === SEED.reformTenantId && m.status === 'active' && m.userId !== SEED.ownerUserId)!;
    const user_ = sample.users.find((u) => u.id === person.userId)!;
    const first = user_.name.split(' ')[0]!;
    const { user } = await openApp(`/settings/people?person=${person.userId}`);
    const drawer = await screen.findByRole('dialog', { name: new RegExp(user_.name) }, { timeout: 8000 });
    const section = await within(drawer).findByRole('region', { name: 'Sign-in' });
    expect(section).toHaveTextContent(user_.email);
    expect(await within(section).findByText('No password yet')).toBeInTheDocument();

    await user.click(within(section).getByRole('button', { name: 'Set password' }));
    const dialog = await screen.findByRole('dialog', { name: `Set ${first}’s password` });
    expect(dialog).toHaveTextContent('it is not emailed, and it is not shown again');
    // Too short, then two that differ: nothing is sent.
    await user.type(within(dialog).getByLabelText('Password'), 'short');
    await user.click(within(dialog).getByRole('button', { name: 'Set password' }));
    expect(await within(dialog).findByText('Use at least 10 characters.')).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText('Password'));
    await user.type(within(dialog).getByLabelText('Password'), 'a password for the test');
    await user.type(within(dialog).getByLabelText('Password, again'), 'a different one entirely');
    await user.click(within(dialog).getByRole('button', { name: 'Set password' }));
    expect(await within(dialog).findByText('The two do not match. Type the password again.')).toBeInTheDocument();
    expect(given.size).toBe(0);
    await user.clear(within(dialog).getByLabelText('Password, again'));
    await user.type(within(dialog).getByLabelText('Password, again'), 'a password for the test');
    await user.click(within(dialog).getByRole('button', { name: 'Set password' }));

    // It went to the database's own call, for that person, and the page says they can sign in.
    await waitFor(() => expect(given.get(person.userId)).toBe('a password for the test'));
    expect(await screen.findByText(`${first} can now sign in with ${user_.email}`)).toBeInTheDocument();
    expect(await within(section).findByText('Can sign in')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Set a new password' })).toBeInTheDocument();
    // The password is in nothing the app keeps or saves: only a note that it was set.
    await waitFor(() => expect(store.getState().tables.audit.some((a) => a.action === 'password_set' && a.entityId === person.id)).toBe(true));
    expect(JSON.stringify(store.getState().tables)).not.toContain('a password for the test');
    expect(JSON.stringify({ ...localStorage })).not.toContain('a password for the test');
  });
});

