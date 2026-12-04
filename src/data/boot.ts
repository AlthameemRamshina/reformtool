/**
 * Start-up: load what was saved or build the starting data, then run the system's jobs.
 *
 * The app starts from Reform Media's own workspace (`./reform`). The invented demo sample
 * (`./seed`), with its two tenants and three months of history, is what the tests run
 * against; the app loads it only when built with `VITE_SAMPLE=demo`.
 */
import { dateOfTs } from '@/lib/dates';
import { now, subscribeClock } from './clock';
import { runJobs } from './jobs';
import { buildReform } from './reform';
import { buildSeed } from './seed';
import { initStore, replaceAll } from './store';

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

export function boot(): Promise<void> {
  return (booted ??= (async () => {
    await initStore({ seed: build });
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
  await replaceAll(build());
  runJobs();
}
