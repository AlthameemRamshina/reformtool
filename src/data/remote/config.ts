/**
 * Where the data lives.
 *
 * Built with `VITE_BACKEND=supabase` the app signs people in with Supabase Auth and keeps its
 * rows in Postgres (see sync.ts). Without it, and in every test, it runs on the in-browser
 * store with the "sign in as anyone" page.
 *
 * The Projects area, the clients with their retainers and deliverable plans, HR (attendance,
 * leave, people, payroll and assets) and what those stand on are in the database so far
 * (`SYNCED` in types.ts). The other areas stay out of the navigation until their tables are
 * there too: a page that reads an empty table would look
 * like an empty workspace.
 */
let remote: boolean = import.meta.env.VITE_BACKEND === 'supabase' && import.meta.env.MODE !== 'test';

export function isRemote(): boolean {
  return remote;
}

/** Tests only: look at the app as the database-backed build shows it. */
export function setRemoteForTests(on: boolean): void {
  remote = on;
}

/** The pages that work from the database today. Everything under one of these opens; nothing else does. */
const LIVE = [
  '/dashboard/me',
  '/dashboard/work',
  '/projects',
  '/clients',
  '/hr/attendance',
  '/hr/leave',
  '/hr/payroll',
  '/hr/people',
  '/hr/assets',
  '/hr/calendar',
  '/hr/holidays',
  '/settings/workspace',
  '/settings/people',
  '/settings/roles',
  '/settings/boards',
  '/settings/hr',
  '/settings/audit',
];
/** Parts of a live area that are not in the database themselves: money, and the clients' own approval links. */
const NOT_YET = ['/clients/invoices', '/clients/receipts', '/clients/approvals'];

/** Is this page backed by what is in the database? Always true on the in-browser store. */
export function isLive(pathname: string): boolean {
  if (!remote) return true;
  // The front door only sends a person on to their home.
  if (pathname === '/') return true;
  if (NOT_YET.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return false;
  return LIVE.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
