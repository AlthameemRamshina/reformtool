// @vitest-environment jsdom
/**
 * The Supabase side of the app, against the real Supabase library with the network stood in
 * for: what goes over the wire when someone signs in and when rows are fetched or saved, and
 * how each kind of refusal comes back to the app.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend } from './live';

const BASE = 'http://localhost:54399';
const KEY = 'sb_publishable_for_this_test';
const PASSWORD = 'right-for-this-test';
// Shaped like a real token (three parts), signed by nobody.
const TOKEN = `${btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${btoa(JSON.stringify({ sub: '7d1f6f0a-0000-4000-a000-000000000001', role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 }))}.c2ln`;

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}
let seen: Seen[];
let down = false;
let pushAnswer: { status: number; body: unknown };
let backend: Backend;
// Each test loads the modules afresh (the Supabase client is made once per load), so the error classes are taken from the same load.
let RepoError: typeof import('@/domain/types').RepoError;
let OfflineError: typeof import('./sync').OfflineError;
let SignedOutError: typeof import('./sync').SignedOutError;

const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(async () => {
  seen = [];
  down = false;
  pushAnswer = { status: 200, body: { at: '2026-12-05T04:00:00Z', revs: [] } };
  localStorage.clear();
  vi.resetModules();
  vi.stubEnv('VITE_SUPABASE_URL', BASE);
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', KEY);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (down) throw new TypeError('Failed to fetch');
    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
    const text = await req.text();
    const body: unknown = text ? JSON.parse(text) : null;
    const url = req.url.replace(BASE, '');
    seen.push({ url, method: req.method, headers, body });
    if (url.startsWith('/auth/v1/token?grant_type=password')) {
      const b = body as { email: string; password: string };
      if (b.password !== PASSWORD) return json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      return json(200, { access_token: TOKEN, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'refresh-for-this-test', user: { id: '7d1f6f0a-0000-4000-a000-000000000001', aud: 'authenticated', role: 'authenticated', email: b.email, app_metadata: {}, user_metadata: {}, created_at: '2026-12-05T00:00:00Z' } });
    }
    if (url.startsWith('/auth/v1/logout')) return json(204, null);
    if (url === '/rest/v1/rpc/pull') {
      if (headers.authorization !== `Bearer ${TOKEN}`) return json(401, { code: '42501', message: 'permission denied for function pull', details: null, hint: null });
      return json(200, { me: 'u_someone', at: '2026-12-05T04:00:00Z', full: true, tables: {}, gone: {} });
    }
    if (url === '/rest/v1/rpc/push') return json(pushAnswer.status, pushAnswer.body);
    return json(404, { message: 'no such thing' });
  });
  backend = (await import('./supabase')).supabaseBackend();
  ({ RepoError } = await import('@/domain/types'));
  ({ OfflineError, SignedOutError } = await import('./sync'));
});

afterEach(async () => {
  await backend.signOut();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('signing in', () => {
  it('sends the email and password to Supabase’s sign-in, and nowhere else', async () => {
    expect(await backend.signedIn()).toBe(false);
    await backend.signIn('  Fasna@ReformMedia.example ', PASSWORD);
    const calls = seen.filter((s) => s.method === 'POST');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/auth/v1/token?grant_type=password');
    expect(calls[0]!.body).toMatchObject({ email: 'fasna@reformmedia.example', password: PASSWORD });
    expect(calls[0]!.headers.apikey).toBe(KEY);
    expect(await backend.signedIn()).toBe(true);
  });

  it('says so in plain words when the password is wrong', async () => {
    await expect(backend.signIn('fasna@reformmedia.example', 'a guess')).rejects.toThrow('That email and password do not match. Check both and try again.');
    expect(await backend.signedIn()).toBe(false);
  });

  it('says the workspace cannot be reached when it cannot', async () => {
    down = true;
    await expect(backend.signIn('fasna@reformmedia.example', PASSWORD)).rejects.toBeInstanceOf(OfflineError);
  });

  it('signing out forgets the sign-in on this browser', async () => {
    await backend.signIn('fasna@reformmedia.example', PASSWORD);
    await backend.signOut();
    expect(await backend.signedIn()).toBe(false);
    expect(JSON.stringify({ ...localStorage })).not.toContain(TOKEN);
  });
});

describe('the two database calls', () => {
  it('pull goes out with the person’s own sign-in and comes back as it was sent', async () => {
    await backend.signIn('fasna@reformmedia.example', PASSWORD);
    const res = await backend.pull(null);
    expect(res.me).toBe('u_someone');
    const call = seen.find((s) => s.url === '/rest/v1/rpc/pull')!;
    expect(call.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(call.headers.apikey).toBe(KEY);
    expect(call.body).toEqual({ since: null });
    await backend.pull('2026-12-05T03:59:50.000Z');
    expect(seen.filter((s) => s.url === '/rest/v1/rpc/pull')[1]!.body).toEqual({ since: '2026-12-05T03:59:50.000Z' });
  });

  it('without a sign-in, the answer is "signed out", not an error to puzzle over', async () => {
    await expect(backend.pull(null)).rejects.toBeInstanceOf(SignedOutError);
  });

  it('push sends the changes as they are', async () => {
    await backend.signIn('fasna@reformmedia.example', PASSWORD);
    const change = { t: 'taskComments' as const, op: 'put' as const, tenant: 't_reform', id: 'tc_1', data: { id: 'tc_1', tenantId: 't_reform', body: 'Hello' } };
    await backend.push([change]);
    expect(seen.find((s) => s.url === '/rest/v1/rpc/push')!.body).toEqual({ changes: [change] });
  });

  it('a refusal by the database’s rules arrives as the sentence it was given, of the kind it was given', async () => {
    await backend.signIn('fasna@reformmedia.example', PASSWORD);
    pushAnswer = { status: 400, body: { code: 'P0001', message: 'You do not have access to do that.', details: 'forbidden', hint: null } };
    const forbidden = await backend.push([]).catch((e: unknown) => e);
    expect(forbidden).toBeInstanceOf(RepoError);
    expect(forbidden).toMatchObject({ code: 'forbidden', message: 'You do not have access to do that.' });
    pushAnswer = { status: 400, body: { code: 'P0001', message: 'Someone else changed this while you were working.', details: 'conflict', hint: null } };
    expect(await backend.push([]).catch((e: unknown) => e)).toMatchObject({ code: 'conflict' });
    // Anything else the database says is not shown raw.
    pushAnswer = { status: 500, body: { code: 'XX000', message: 'relation "app.tasks" is on fire', details: null, hint: null } };
    const other = (await backend.push([]).catch((e: unknown) => e)) as Error;
    expect(other).not.toBeInstanceOf(RepoError);
    expect(other.message).toBe('The workspace could not do that just now. Try again in a moment.');
  });

  it('a lost connection is told apart from a refusal', async () => {
    await backend.signIn('fasna@reformmedia.example', PASSWORD);
    down = true;
    await expect(backend.pull(null)).rejects.toBeInstanceOf(OfflineError);
    await expect(backend.push([])).rejects.toBeInstanceOf(OfflineError);
  });
});
