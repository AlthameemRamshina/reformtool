/**
 * Start-up: load what was saved or build the starting data, then run the system's jobs.
 *
 * The app starts from Reform Media's own workspace (`./reform`). The invented demo sample
 * (`./seed`), with its two tenants and three months of history, is what the tests run
 * against; the app loads it only when built with `VITE_SAMPLE=demo`.
 */
import { dateOfTs } from '@/lib/dates';
import { now, subscribeClock } from './clock';
import { reportProblem } from './hooks';
import { runJobs } from './jobs';
import { buildReform } from './reform';
import { isRemote } from './remote/config';
import { connect, runMonth, type Backend } from './remote/live';
import { buildSeed } from './seed';
import { initStore, replaceAll, store } from './store';

/** The data is built around "today" in the first tenant's timezone. */
const SEED_TZ = 'Asia/Kolkata';

/** True when this build, or this test run, starts from the invented demo sample. */
export const DEMO_SAMPLE: boolean = import.meta.env.VITE_SAMPLE === 'demo' || import.meta.env.MODE === 'test';

function build() {
  const ts = now();
  const today = dateOfTs(ts, SEED_TZ);
  return { tables: DEMO_SAMPLE ? buildSeed(today, ts) : buildReform(today, ts), seededFor: today };
}

let booted: Promise<void> | null = null;

let stoodIn: Backend | null = null;
/** Tests only: start the database-backed app with something else standing where Supabase does. Null puts things back. */
export function setBackendForTests(backend: Backend | null): void {
  stoodIn = backend;
  booted = null;
}

/** Start-up with a database behind the app: whoever is signed in gets their workspace from it. */
async function bootRemote(): Promise<void> {
  // The Supabase library is fetched only by the build that uses it.
  const link = stoodIn ?? (await import('./remote/supabase')).supabaseBackend();
  await connect(link, { onProblem: reportProblem, watch: stoodIn ? false : undefined });
  if (stoodIn) return;
  // A tab left open over midnight on the last day still gets the new month's work.
  if (typeof window !== 'undefined') {
    let last = dateOfTs(now(), SEED_TZ);
    window.setInterval(() => {
      const d = dateOfTs(now(), SEED_TZ);
      if (d !== last) {
        last = d;
        runMonth();
      }
    }, 60_000);
  }
}

export function boot(): Promise<void> {
  if (isRemote()) return (booted ??= bootRemote());
  return (booted ??= (async () => {
    // Data that is already loaded is kept: the tests fill the store before the app starts, and
    // the first screen a test file opens must not put the starting data back over it.
    if (!store.getState().ready) await initStore({ seed: build });
    runJobs();
    // Moving the clock is the same as time passing: whatever is due by then gets done.
    subscribeClock(() => runJobs());
    // A tab left open over midnight still gets the new day's work.
    if (typeof window !== 'undefined') {
      let last = dateOfTs(now(), SEED_TZ);
      window.setInterval(() => {
        const d = dateOfTs(now(), SEED_TZ);
        if (d !== last) {
          last = d;
          runJobs();
        }
      }, 60_000);
    }
  })());
}

/** Throw the data away and build the starting set again around the current (possibly moved) date. */
export async function resetDemo(): Promise<void> {
  if (isRemote()) return;
  await replaceAll(build());
  runJobs();
}
