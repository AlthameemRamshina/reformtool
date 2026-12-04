/**
 * The root: load the data, then hand the page to the router.
 *
 * Order matters here. Nothing below `Ready` runs until the store has loaded what was saved
 * (or built the starting data) and the system's jobs have run once, so no screen ever reads a
 * half-loaded workspace.
 */
import { useEffect, useState } from 'react';
import { BrowserRouter, useLocation } from 'react-router-dom';
import { boot, errorMessage, isRemote, resetDemo, setNotifier, useNow, useSessionState } from '@/data';
import { dateOfTs } from '@/lib/dates';
import { setCounters } from '@/shell/views';
import { applyBrand, Button, EmptyState, KitProvider, Spinner, toast } from '@/ui';
import { COUNTERS } from './counters';
import { AppRoutes } from './routes';

setNotifier({ success: (m) => toast.success(m), error: (m) => toast.error(m) });
setCounters(COUNTERS);

/** Pages a client or a candidate opens from a link. They carry their own tenant's brand. */
const PUBLIC = /^\/(a|q|apply)\//;

function Ready() {
  const st = useSessionState();
  const location = useLocation();
  const ts = useNow(60_000);
  const isPublic = PUBLIC.test(location.pathname);
  const tenant = st.kind === 'ok' ? st.session.tenant : null;
  const today = tenant ? dateOfTs(ts, tenant.timezone) : undefined;

  useEffect(() => {
    if (isPublic) return;
    applyBrand(tenant?.brand ?? null);
    document.title = tenant ? `${tenant.name} · Workspace` : 'Workspace';
  }, [tenant, isPublic]);

  return (
    <KitProvider today={today}>
      <AppRoutes />
    </KitProvider>
  );
}

export function App() {
  const [state, setState] = useState<'loading' | 'ready' | { error: string }>('loading');
  useEffect(() => {
    let alive = true;
    boot().then(
      () => alive && setState('ready'),
      (e) => alive && setState({ error: errorMessage(e) }),
    );
    return () => {
      alive = false;
    };
  }, []);

  if (state === 'loading') {
    return (
      <div className="grid min-h-screen place-items-center bg-bg" role="status" aria-label="Loading the workspace">
        <Spinner size={24} />
      </div>
    );
  }
  if (state !== 'ready') {
    return (
      <div className="grid min-h-screen place-items-center bg-bg p-6">
        <EmptyState
          title="The workspace could not be loaded"
          body={state.error}
          action={
            isRemote() ? (
              <Button variant="dark" onClick={() => window.location.reload()}>
                Try again
              </Button>
            ) : (
              <Button variant="dark" onClick={() => resetDemo().then(() => window.location.reload())}>
                Build the starting data again
              </Button>
            )
          }
        />
      </div>
    );
  }
  return (
    <BrowserRouter>
      <Ready />
    </BrowserRouter>
  );
}
