/**
 * The frame around every signed-in page: sidebar, top bar, the page itself, and the two
 * drawers that open over anything. It also holds the line on access: a path the person's
 * role does not open is refused here, whatever link brought them.
 */
import { Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { isLive, isRemote, isTravelling, subscribeSync, syncStatus, travelTo, useNow, useSessionState, useView, viewAs } from '@/data';
import { fmtStamp } from '@/lib/when';
import { Hourglass } from 'lucide-react';
import { buttonClass, EmptyState, ErrorBoundary, NoAccess, PageHeader, Spinner } from '@/ui';
import { DevPanel, useDemoShortcut } from './DevPanel';
import { Drawers } from './drawers';
import { canOpen, homeFor, visibleNav } from './nav';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

const FOLD_KEY = 'ws.side.folded';

function readFolded(): boolean {
  try {
    return localStorage.getItem(FOLD_KEY) === '1';
  } catch {
    return false;
  }
}

export function PageLoading() {
  return (
    <div className="grid flex-1 place-items-center py-20">
      <Spinner size={22} />
    </div>
  );
}

/** Two strips that say the workspace is not being seen as usual: another person's seat, or another date. */
function DemoStrips() {
  const v = useView();
  const st = useSessionState();
  const ts = useNow(30_000);
  const acting = st.kind === 'ok' && st.acting;
  const travelling = isTravelling();
  if (!acting && !travelling) return null;
  return (
    <div className="no-print flex flex-none flex-col">
      {acting && st.kind === 'ok' ? (
        <div role="status" className="flex h-9 items-center gap-2 bg-ink px-7 text-sm text-white">
          <span>
            Viewing as <b className="font-semibold">{v.session.user.name}</b> ({v.session.role.name}). You are signed in as {st.realUser.name}; anything you do here is done as {v.session.user.name.split(' ')[0]}.
          </span>
          <span className="flex-1" />
          <button type="button" onClick={() => viewAs(null)} className="ui-press rounded-[7px] bg-white/15 px-2.5 py-1 text-xs font-semibold hover:bg-white/25">
            Back to me
          </button>
        </div>
      ) : null}
      {travelling ? (
        <div role="status" className="flex h-9 items-center gap-2 bg-butter px-7 text-sm text-amber">
          <span>
            The workspace clock is set to <b className="font-semibold">{fmtStamp(ts, v.tz)}</b>, not the real time.
          </span>
          <span className="flex-1" />
          <button type="button" onClick={() => travelTo(null, v.tz)} className="ui-press rounded-[7px] bg-white/70 px-2.5 py-1 text-xs font-semibold hover:bg-white">
            Real time
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Said while the database cannot be reached: what is on the screen may be old, and nothing new will be saved. */
function OfflineStrip() {
  const status = useSyncExternalStore(subscribeSync, syncStatus, syncStatus);
  if (!isRemote() || status.online) return null;
  return (
    <div role="status" className="no-print flex h-9 flex-none items-center gap-2 bg-butter px-7 text-sm text-amber">
      The workspace cannot be reached. What you see may be out of date, and changes are not saved until the connection is back.
    </div>
  );
}

/** A page whose data is not in the database yet. */
function NotYet() {
  const v = useView();
  return (
    <>
      <PageHeader title="Not switched on yet" />
      <EmptyState
        icon={Hourglass}
        title="This part of the workspace is not switched on yet"
        body="Projects, boards and tasks are live. Leads, clients, HR and the dashboards follow."
        action={
          <Link to={homeFor(v)} className={buttonClass({ variant: 'dark' })}>
            Go to my home
          </Link>
        }
      />
    </>
  );
}

/** Someone whose whole job lives in areas that are not in the database yet (HR and accounts, say). */
function NothingYet() {
  return (
    <>
      <PageHeader title="Not switched on yet" />
      <EmptyState
        icon={Hourglass}
        title="Your part of the workspace is not switched on yet"
        body="Projects, boards and tasks are live, and your role does not work in those. The areas you use follow; you will find them here when they do."
      />
    </>
  );
}

function Refused() {
  const v = useView();
  return (
    <>
      <PageHeader title="Not available to you" />
      <NoAccess
        what="this page"
        action={
          <Link to={homeFor(v)} className={buttonClass({ variant: 'dark' })}>
            Go to my home
          </Link>
        }
      />
    </>
  );
}

export function Shell() {
  const v = useView();
  const location = useLocation();
  const [folded, setFolded] = useState(readFolded);
  const [demo, setDemo] = useState(false);
  const main = useRef<HTMLElement>(null);
  // The demo tools (view as anyone, move the clock, rebuild the data) belong to the in-browser build only.
  const openDemo = useCallback(() => setDemo(!isRemote()), []);
  useDemoShortcut(openDemo);

  const fold = (f: boolean) => {
    setFolded(f);
    try {
      localStorage.setItem(FOLD_KEY, f ? '1' : '0');
    } catch {
      /* private mode: the choice lasts for this visit */
    }
  };

  // A new page starts at its top. A drawer opening or a filter changing leaves the scroll alone.
  useEffect(() => {
    main.current?.scrollTo({ top: 0 });
  }, [location.pathname]);

  const allowed = canOpen(v, location.pathname);
  // With a database behind the app, a role can have nothing live yet.
  const nothing = isRemote() && visibleNav(v).length === 0;

  return (
    <div className="desk flex h-screen bg-bg">
      <Sidebar folded={folded} onFold={fold} onDemo={openDemo} />
      <div className="flex h-screen min-w-0 flex-1 flex-col">
        <DemoStrips />
        <OfflineStrip />
        <TopBar />
        <main ref={main} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-7 pt-0.5 pb-6">
          {/* Keyed by person and workspace: switching seats never shows one person's half-typed form to another. */}
          <ErrorBoundary key={`${v.tenant.id}:${v.me}`} resetKeys={[location.pathname]}>
            <Suspense fallback={<PageLoading />}>{nothing ? <NothingYet /> : allowed ? <Outlet /> : isLive(location.pathname) ? <Refused /> : <NotYet />}</Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <Drawers />
      {isRemote() ? null : <DevPanel open={demo} onOpenChange={setDemo} />}
    </div>
  );
}
