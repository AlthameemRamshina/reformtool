#!/usr/bin/env node
// The workspace in the database: load the starting rows, give people sign-ins, set a
// password, and check that the database shows each person what the app would.
//
//   scripts/with-env.sh node scripts/workspace.mjs seed
//   scripts/with-env.sh node scripts/workspace.mjs people
//   scripts/with-env.sh node scripts/workspace.mjs password <email>
//   scripts/with-env.sh node scripts/workspace.mjs email <from> <to>
//   scripts/with-env.sh node scripts/workspace.mjs check
//   scripts/with-env.sh node scripts/workspace.mjs start-hr <YYYY-MM-DD>
//
// It works with the project's own Supabase login from .env.local (through with-env.sh) and
// talks to nothing else. No key or password is printed or written anywhere; a password is
// typed at the prompt and goes straight to Supabase.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REF = process.env.SUPABASE_PROJECT_REF;
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const URL_ = (process.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '');
const PUBLIC_KEY = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

class Stop extends Error {}
const stop = (message) => {
  throw new Stop(message);
};

function need() {
  const gaps = Object.entries({ SUPABASE_PROJECT_REF: REF, SUPABASE_ACCESS_TOKEN: TOKEN, VITE_SUPABASE_URL: URL_, VITE_SUPABASE_PUBLISHABLE_KEY: PUBLIC_KEY })
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (gaps.length) stop(`Fill in ${gaps.join(', ')} in .env.local first, and run this through scripts/with-env.sh.`);
  if (!URL_.includes(REF)) stop('VITE_SUPABASE_URL and SUPABASE_PROJECT_REF name different projects. Check .env.local.');
}

// ---------------------------------------------------------------- the database, as its owner

/** Run SQL in the project's database, past its rules. Only this script does that. */
export async function sql(query, parameters) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(parameters ? { query, parameters } : { query }),
  });
  const text = await res.text();
  if (!res.ok) {
    let message = text;
    try {
      message = JSON.parse(text).message ?? text;
    } catch {
      /* not JSON */
    }
    throw new Error(`The database refused (${res.status}): ${String(message).slice(0, 400)}`);
  }
  return text ? JSON.parse(text) : [];
}

let secret = null;
/** The project's admin key, fetched when needed and kept in memory only. */
async function adminKey() {
  if (secret) return secret;
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/api-keys?reveal=true`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!res.ok) throw new Error(`Could not read the project's keys (${res.status}).`);
  const keys = await res.json();
  const pick = keys.find((k) => k.name === 'service_role' && typeof k.api_key === 'string') ?? keys.find((k) => k.type === 'secret' && typeof k.api_key === 'string' && !k.api_key.includes('·'));
  if (!pick) throw new Error('The project has no admin key this script can use.');
  secret = pick.api_key;
  return secret;
}

/** Supabase's own sign-in service, as the project's admin. */
async function auth(method, route, body) {
  const key = await adminKey();
  const res = await fetch(`${URL_}/auth/v1${route}`, { method, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  return { ok: res.ok, status: res.status, json };
}

const authError = (r) => r.json?.msg ?? r.json?.message ?? r.json?.error_description ?? `status ${r.status}`;

/** The app's own code, run here in Node through Vite (so `@/…` and the rest resolve as they do in the app). */
async function app() {
  const { createServer } = await import('vite');
  const server = await createServer({ root: APP, configFile: path.join(APP, 'vite.config.ts'), logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
  try {
    return await server.ssrLoadModule('/src/data/remote/starting.ts');
  } finally {
    await server.close();
  }
}

// ---------------------------------------------------------------- sign-ins

/**
 * Give a person a sign-in with no password yet, and tie it to them.
 *
 * Supabase will make an account for any email anybody asks for, so an account only counts
 * once its id is written on the person's row here. An account that already uses the email
 * without being tied to anyone was not made by this script: it is removed and a fresh one made,
 * so nobody who made it keeps a way in.
 */
async function createSignIn(email) {
  const address = email.trim().toLowerCase();
  const [person] = await sql(`select id, auth_id from app.users where email = $1`, [address]);
  if (!person) throw new Error(`Nobody in the workspace uses ${address}.`);
  if (person.auth_id) return person.auth_id;
  for (const stray of await sql(`select id from auth.users where lower(email) = $1`, [address])) {
    const gone = await auth('DELETE', `/admin/users/${stray.id}`);
    if (!gone.ok) throw new Error(`An account nobody owns already uses ${address} and could not be removed: ${authError(gone)}`);
  }
  const made = await auth('POST', '/admin/users', { email: address, email_confirm: true });
  if (!made.ok || !made.json?.id) throw new Error(`Could not create the sign-in for ${address}: ${authError(made)}`);
  await sql(`update app.users set auth_id = $1::uuid where id = $2 and auth_id is null`, [made.json.id, person.id]);
  const [row] = await sql(`select auth_id from app.users where id = $1`, [person.id]);
  if (row?.auth_id !== made.json.id) throw new Error(`The sign-in for ${address} was made but could not be tied to the person.`);
  return row.auth_id;
}

async function signInsForEveryone() {
  const missing = await sql(`select u.email, u.data->>'name' as name from app.users u where u.auth_id is null and exists (select 1 from app.members m where m.user_id = u.id) order by u.seq`);
  for (const p of missing) {
    await createSignIn(p.email);
    console.log(`  sign-in made for ${p.name} <${p.email}>`);
  }
  return missing.length;
}

// ---------------------------------------------------------------- seed

async function seed() {
  const [{ n }] = await sql(`select count(*)::int as n from app.tenants`);
  if (n > 0) {
    const [t] = await sql(`select data->>'name' as name from app.tenants order by seq limit 1`);
    console.log(`The database already holds a workspace (${t.name}). Its rows were left exactly as they are.`);
  } else {
    const { startingRows, seedStatement } = await app();
    const start = startingRows();
    // One statement, so it all goes in or none of it does.
    const { query, doc } = seedStatement(start.tables);
    const [counts] = await sql(query, [JSON.stringify(doc)]);
    console.log(`${start.tenant.name} is in the database, owned by ${start.owner.name}:`);
    console.log(
      '  ' +
        Object.entries(counts)
          .filter(([, v]) => v > 0)
          .map(([k, v]) => `${v} ${k.replace(/_/g, ' ')}`)
          .join(', '),
    );
  }
  const made = await signInsForEveryone();
  console.log(made ? `${made} sign-in${made === 1 ? '' : 's'} made. None has a password anyone knows yet: the owner sets one in the app (Settings → People → Manage → Set password), or you set one here with "password <email>".` : 'Everyone already has a sign-in.');
}

// ---------------------------------------------------------------- people

async function people() {
  const rows = await sql(`
    select u.data->>'name' as name, r.data->>'name' as role, m.status, u.email,
           a.id is not null as sign_in, a.raw_app_meta_data->>'password_set_at' as password_set_at
      from app.users u
      join app.members m on m.user_id = u.id
      join app.roles r on r.tenant_id = m.tenant_id and r.id = m.role_id
      left join auth.users a on a.id = u.auth_id
     order by (r.data->>'position')::int, u.seq`);
  if (!rows.length) return console.log('Nobody is in the database yet. Run "seed" first.');
  const w = (k) => Math.max(k.length, ...rows.map((r) => String(r[k] ?? '').length));
  const cols = ['name', 'role', 'email'];
  console.log(cols.map((c) => c.toUpperCase().padEnd(w(c))).join('  ') + '  CAN SIGN IN');
  for (const r of rows) {
    // Supabase gives a new account a random password nobody knows, so "has a password" is only what was set here.
    const state = r.status !== 'active' && r.status !== 'invited' ? 'switched off' : !r.sign_in ? 'no sign-in yet' : !r.password_set_at ? 'no password yet' : `yes (password set ${String(r.password_set_at).slice(0, 10)})`;
    console.log(cols.map((c) => String(r[c] ?? '').padEnd(w(c))).join('  ') + '  ' + state);
  }
}

// ---------------------------------------------------------------- password

/** Read a line from the terminal without showing it. */
export function hidden(prompt) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const done = (fn, arg) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      stdout.write('\n');
      fn(arg);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done(resolve, value);
        if (ch === '\u0003') return done(reject, new Stop('Cancelled. Nothing was changed.'));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function password(email) {
  if (!email) stop('Whose? Give their sign-in email: password <email>');
  if (!process.stdin.isTTY) stop('Run this in a terminal of your own: the password is typed there and goes nowhere else.');
  const [person] = await sql(`select u.auth_id, u.data->>'name' as name, (select m.status from app.members m where m.user_id = u.id limit 1) as status from app.users u where u.email = lower($1)`, [email]);
  if (!person) stop(`Nobody in the workspace signs in with ${email}. Add them in Settings → People and access first, or run "people" to see the emails.`);
  if (person.status === 'deactivated') stop(`${person.name} has been switched off in the workspace. Switch them back on in Settings → People and access first.`);
  const id = person.auth_id ?? (await createSignIn(email));
  const first = await hidden(`New password for ${person.name} (at least 10 characters): `);
  if (first.length < 10) stop('That is shorter than 10 characters. Nothing was changed.');
  const again = await hidden('The same again: ');
  if (first !== again) stop('The two did not match. Nothing was changed.');
  const res = await auth('PUT', `/admin/users/${id}`, { password: first, email_confirm: true, app_metadata: { password_set_at: new Date().toISOString() } });
  if (!res.ok) stop(`Supabase did not take that password: ${authError(res)}`);
  console.log(`${person.name} can now sign in with ${email} and that password. They can change it from the menu under their name.`);
}

// ---------------------------------------------------------------- email

async function email(from, to) {
  if (!from || !to) stop('Give both: email <the one they have now> <the one they should have>');
  to = to.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) stop(`${to} does not look like an email address.`);
  const [person] = await sql(`select u.id, u.auth_id, u.data->>'name' as name from app.users u where u.email = lower($1)`, [from]);
  if (!person) stop(`Nobody in the workspace signs in with ${from}. Run "people" to see the emails.`);
  const [taken] = await sql(`select 1 as x from app.users where email = $1`, [to]);
  if (taken) stop(`${to} is already somebody's sign-in.`);
  // An account on that address that is tied to nobody was not made here: it goes, so the address is free.
  for (const stray of await sql(`select a.id from auth.users a where lower(a.email) = $1 and not exists (select 1 from app.users u where u.auth_id = a.id)`, [to])) {
    const gone = await auth('DELETE', `/admin/users/${stray.id}`);
    if (!gone.ok) stop(`An account nobody owns already uses ${to} and could not be removed: ${authError(gone)}`);
  }
  if (person.auth_id) {
    const res = await auth('PUT', `/admin/users/${person.auth_id}`, { email: to, email_confirm: true });
    if (!res.ok) stop(`Supabase did not take that address: ${authError(res)}`);
  }
  await sql(`update app.users set data = data || jsonb_build_object('email', $2::text) where id = $1`, [person.id, to]);
  console.log(`${person.name} now signs in with ${to}. Their password is unchanged.`);
}

// ---------------------------------------------------------------- check

/** A signed-in session for one person, made by the project's admin without their password. Used only to check the rules. */
export async function sessionFor(address) {
  const link = await auth('POST', '/admin/generate_link', { type: 'magiclink', email: address });
  if (!link.ok || !link.json?.hashed_token) throw new Error(`Could not make a test sign-in for ${address}: ${authError(link)}`);
  const res = await fetch(`${URL_}/auth/v1/verify`, { method: 'POST', headers: { apikey: PUBLIC_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'magiclink', token_hash: link.json.hashed_token }) });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.access_token) throw new Error(res.status === 429 ? 'Supabase is limiting sign-ins from here for a few minutes. Wait five minutes and run the check again.' : `The test sign-in for ${address} was not accepted (${res.status}).`);
  return json;
}

/** End every session of the person a token belongs to. */
export async function endSessions(token) {
  await fetch(`${URL_}/auth/v1/logout?scope=global`, { method: 'POST', headers: { apikey: PUBLIC_KEY, Authorization: `Bearer ${token}` } }).catch(() => {});
}

/** Call one of the database's two functions the way the app does: over the public API, as whoever the token says. */
async function rpc(fn, args, token) {
  const res = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: PUBLIC_KEY, Authorization: `Bearer ${token ?? PUBLIC_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const json = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, json };
}

async function check() {
  let failed = 0;
  const say = (ok, line) => {
    if (!ok) failed++;
    console.log(`${ok ? '  ok ' : ' FAIL'}  ${line}`);
  };
  const { compare, TABLES } = await app();

  console.log('Somebody who has not signed in');
  const anonPull = await rpc('pull', {});
  say(!anonPull.ok && anonPull.status !== 200, `is refused the workspace (${anonPull.status})`);
  const anonPush = await rpc('push', { changes: [] });
  say(!anonPush.ok, `is refused a change (${anonPush.status})`);
  for (const t of ['tasks', 'members', 'clients']) {
    const direct = await fetch(`${URL_}/rest/v1/${t}?select=*&limit=1`, { headers: { apikey: PUBLIC_KEY, Authorization: `Bearer ${PUBLIC_KEY}` } });
    const inApp = await fetch(`${URL_}/rest/v1/${t}?select=*&limit=1`, { headers: { apikey: PUBLIC_KEY, Authorization: `Bearer ${PUBLIC_KEY}`, 'Accept-Profile': 'app' } });
    say(!direct.ok && !inApp.ok, `cannot read the ${t} table directly (${direct.status}, ${inApp.status})`);
  }

  // Every row the database holds, read past its rules: what each person's share is measured against.
  const everything = {};
  for (const { name } of TABLES) {
    const [row] = await sql(`select coalesce(jsonb_agg(data order by seq), '[]'::jsonb) as rows from app.${name}`);
    everything[name] = row.rows;
  }
  const seats = await sql(`select u.id, u.email, u.data->>'name' as name, m.tenant_id, r.data->>'name' as role, coalesce(r.data->>'system', '') = 'owner' as owner from app.users u join app.members m on m.user_id = u.id and m.status = 'active' join app.roles r on r.tenant_id = m.tenant_id and r.id = m.role_id where u.auth_id is not null order by (r.data->>'position')::int, u.seq`);
  if (!seats.length) stop('Nobody has a sign-in yet. Run "seed" first.');

  console.log(`\nEach of the ${seats.length} people, signed in, against what the app's own rules would show them`);
  let writer = null;
  for (const p of seats) {
    const session = await sessionFor(p.email);
    try {
      const pulled = await rpc('pull', {}, session.access_token);
      if (!pulled.ok) {
        say(false, `${p.name} (${p.role}): the workspace did not load (${pulled.status} ${pulled.json?.message ?? ''})`);
        continue;
      }
      const res = compare(everything, pulled.json, p.id, p.tenant_id);
      const c = res.counts;
      say(pulled.json.me === p.id && res.differences.length === 0, `${p.name} (${p.role}): ${c.tasks} tasks, ${c.clients} clients, ${c.boards} boards, ${c.members} people, ${c.savedViews} views${res.differences.length ? `\n         ${res.differences.join('\n         ')}` : ''}`);
      if (!writer && p.role !== 'Founder' && pulled.json.tables.tasks?.some((t) => t.data.title)) writer = { p, pulled: pulled.json };
    } finally {
      await endSessions(session.access_token);
    }
  }

  if (writer) {
    const { p, pulled } = writer;
    console.log(`\nChanges, as ${p.name} (${p.role})`);
    const session = await sessionFor(p.email);
    const token = session.access_token;
    const id = `tc_check_${Date.now().toString(36)}`;
    try {
      const task = pulled.tables.tasks.find((t) => t.data.title);
      const comment = { id, tenantId: p.tenant_id, taskId: task.id, authorId: p.id, body: 'A check that saving works. This comment removes itself.', at: new Date().toISOString(), mentions: [] };
      const saved = await rpc('push', { changes: [{ t: 'taskComments', op: 'put', tenant: p.tenant_id, id, data: comment }] }, token);
      const [there] = await sql(`select count(*)::int as n from app.task_comments where id = $1`, [id]);
      say(saved.ok && there.n === 1, `a comment on a task they can see is saved (${saved.status}${saved.ok ? '' : ` ${saved.json?.message ?? ''}`})`);

      const asOther = await rpc('push', { changes: [{ t: 'taskComments', op: 'put', tenant: p.tenant_id, id: `${id}_x`, data: { ...comment, id: `${id}_x`, authorId: 'u_management' } }] }, token);
      say(!asOther.ok, `a comment in somebody else's name is refused (${asOther.json?.message ?? asOther.status})`);

      const seat = pulled.tables.members.find((m) => m.data.userId === p.id);
      const more = await rpc('push', { changes: [{ t: 'members', op: 'put', tenant: p.tenant_id, id: seat.id, data: { ...seat.data, custom: { 'settings.roles': true, 'people.salary': true } }, rev: seat.rev }] }, token);
      say(!more.ok, `giving themselves more access is refused (${more.json?.message ?? more.status})`);

      const elsewhere = await rpc('push', { changes: [{ t: 'boards', op: 'put', tenant: 't_somewhere_else', id: 'b_check', data: { id: 'b_check', tenantId: 't_somewhere_else', name: 'Check' } }] }, token);
      say(!elsewhere.ok, `a row for another workspace is refused (${elsewhere.json?.message ?? elsewhere.status})`);

      const stale = await rpc('push', { changes: [{ t: 'tasks', op: 'put', tenant: p.tenant_id, id: task.id, data: task.data, rev: task.rev + 7 }] }, token);
      say(!stale.ok, `a change made from an out-of-date copy is refused (${stale.json?.message ?? stale.status})`);
    } finally {
      // Leave no trace of the check: the comment, and the note that it was deleted.
      await sql(`delete from app.task_comments where id like $1`, [`${id}%`]);
      await sql(`delete from app.gone where id like $1`, [`${id}%`]);
      await endSessions(token);
    }
    const [left] = await sql(`select (select count(*)::int from app.task_comments where id like $1) as comments, (select count(*)::int from app.boards where id = 'b_check') as boards`, [`${id}%`]);
    say(left.comments === 0 && left.boards === 0, 'nothing from this check is left in the database');
  }

  // Sign-ins looked after from the app (Settings → People). No password is typed or set by this check.
  const owner = seats.find((p) => p.owner);
  const other = seats.find((p) => !p.owner && p.tenant_id === owner?.tenant_id);
  if (owner) {
    console.log('\nSign-ins, as the owner looks after them');
    const session = await sessionFor(owner.email);
    try {
      const told = await rpc('sign_ins', { t: owner.tenant_id }, session.access_token);
      const [{ n }] = await sql(`select count(*)::int as n from app.members where tenant_id = $1`, [owner.tenant_id]);
      const list = Array.isArray(told.json) ? told.json : [];
      say(told.ok && list.length === n, `${owner.name} is told who can sign in: ${list.filter((x) => x.password).length} of ${list.length} have had a password set${told.ok ? '' : ` (${told.status} ${told.json?.message ?? ''})`}`);
    } finally {
      await endSessions(session.access_token);
    }
    if (other) {
      const theirs = await sessionFor(other.email);
      try {
        const refused = await rpc('sign_ins', { t: owner.tenant_id }, theirs.access_token);
        say(!refused.ok, `${other.name} (${other.role}) is not (${refused.json?.message ?? refused.status})`);
      } finally {
        await endSessions(theirs.access_token);
      }
    }
    const anon = await rpc('sign_ins', { t: owner.tenant_id });
    say(!anon.ok, `somebody who has not signed in is not (${anon.status})`);

    // A sign-in the database makes itself has to be one Supabase accepts. The two statements
    // that make one are taken from the migration as written and run for a made-up address,
    // with a password generated inside the database that nobody ever sees; then Supabase is
    // asked to sign that account in, and the account is removed.
    const migration = fs.readFileSync(path.join(APP, 'supabase/migrations/20261206000000_sign_ins_from_people.sql'), 'utf8');
    const statements = [/insert into auth\.users \([\s\S]*?now_, now_\);/, /insert into auth\.identities \([\s\S]*?'email', now_, now_\);/].map((re) => re.exec(migration)?.[0]);
    if (statements.every(Boolean)) {
      const probe = `signin-check-${Date.now().toString(36)}@reformmedia.example`;
      try {
        await sql(`do $do$ declare account uuid := gen_random_uuid(); mail text := '${probe}'; new_password text := gen_random_uuid()::text || gen_random_uuid()::text; now_ timestamptz := now(); begin ${statements.join('\n')} end $do$;`);
        const made = await sessionFor(probe).then(
          (x) => ({ ok: true, token: x.access_token }),
          (e) => ({ ok: false, why: e.message }),
        );
        say(made.ok, `a sign-in made by the database is one Supabase accepts${made.ok ? '' : ` (${made.why})`}`);
        if (made.ok) {
          const nobody = await rpc('pull', {}, made.token);
          say(!nobody.ok, `and tied to nobody, it opens nothing (${nobody.json?.message ?? nobody.status})`);
        }
      } finally {
        await sql(`delete from auth.users where email = $1`, [probe]);
      }
      const [gone] = await sql(`select count(*)::int as n from auth.users where email = $1`, [probe]);
      say(gone.n === 0, 'the made-up sign-in is removed again');
    } else {
      say(false, 'the statements that make a sign-in were not found in the migration');
    }
  }

  console.log(failed ? `\n${failed} check${failed === 1 ? '' : 's'} failed.` : '\nEverything checked out.');
  if (failed) process.exitCode = 1;
}

// ---------------------------------------------------------------- start-hr

/**
 * What HR needs the day it goes live in a workspace that was seeded before HR was in the
 * database: the leave types (only where there are none), and the first day attendance counts
 * from, so nobody reads as absent on the days before anyone could check in.
 */
async function startHr(from) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? '') || Number.isNaN(Date.parse(from))) stop('From which day is attendance counted? start-hr <YYYY-MM-DD>');
  const tenants = await sql(`select id, data->>'name' as name, data->'settings'->>'attendanceFrom' as since from app.tenants order by seq`);
  if (tenants.length !== 1) stop(`This is for a database with one workspace; this one has ${tenants.length}.`);
  const [t] = tenants;
  const [{ n }] = await sql(`select count(*)::int as n from app.leave_types where tenant_id = $1`, [t.id]);
  if (n > 0) console.log(`${t.name} already has ${n} leave type${n === 1 ? '' : 's'}. They were left as they are.`);
  else {
    const { laterRows, seedStatement } = await app();
    const { query, doc } = seedStatement(laterRows());
    const [counts] = await sql(query, [JSON.stringify(doc)]);
    console.log(`Leave types added: ${counts.leave_types}. The owner changes them in Settings → Attendance and leave rules.`);
  }
  if (t.since === from) console.log(`Attendance is already counted from ${from}.`);
  else {
    await sql(`update app.tenants set data = jsonb_set(data, '{settings,attendanceFrom}', to_jsonb($2::text)) where id = $1`, [t.id, from]);
    console.log(`Attendance is counted from ${from}${t.since ? ` (it was ${t.since})` : ''}. Days before it are not held against anyone.`);
  }
}

// ---------------------------------------------------------------- command line

const COMMANDS = { seed, people, password, email, check, 'start-hr': startHr };

async function main() {
  const [name, ...args] = process.argv.slice(2);
  const run = COMMANDS[name];
  if (!run) {
    console.log('usage: scripts/with-env.sh node scripts/workspace.mjs <seed | people | password <email> | email <from> <to> | check | start-hr <YYYY-MM-DD>>');
    process.exitCode = name ? 2 : 0;
    return;
  }
  need();
  await run(...args);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e instanceof Stop ? e.message : `Stopped: ${e?.message ?? e}`);
    process.exitCode = 1;
  });
}
