/**
 * The task drawer and the lead drawer open over any page.
 *
 *   const openTask = useOpenTask();
 *   <Tr onClick={() => openTask(task.id)}>
 *
 * Opening one adds `?task=<id>` (or `?lead=<id>`) to the URL, so a drawer can be linked to
 * and the Back button closes it. The shell mounts both drawers once; a page never renders
 * its own copy.
 */
import { lazy, Suspense, useCallback, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { ID } from '@/domain/types';
import { ErrorBoundary } from '@/ui';

type DrawerKey = 'task' | 'lead';

/** What the shell passes to a drawer. `id` is null while it is closed; keep the last one with `useKeep` so it can animate out. */
export interface GlobalDrawerProps {
  id: ID | null;
  onClose: () => void;
}

const TaskDrawer = lazy(() => import('@/features/projects/TaskDrawer'));
const LeadDrawer = lazy(() => import('@/features/leads/LeadDrawer'));

function useOpen(key: DrawerKey): (id: ID) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(
    (id: ID) => {
      const next = new URLSearchParams(location.search);
      // One drawer at a time: opening a lead from a task swaps them.
      next.delete('task');
      next.delete('lead');
      next.set(key, id);
      navigate({ pathname: location.pathname, search: `?${next.toString()}` }, { state: { drawer: true } });
    },
    [key, navigate, location.pathname, location.search],
  );
}

/** Open a task in the drawer, over the current page. */
export function useOpenTask(): (id: ID) => void {
  return useOpen('task');
}

/** Open a lead in the drawer, over the current page. */
export function useOpenLead(): (id: ID) => void {
  return useOpen('lead');
}

/** The href that opens a drawer over the current page, for a real link. */
export function useDrawerHref(): (key: DrawerKey, id: ID) => string {
  const location = useLocation();
  return useCallback(
    (key, id) => {
      const next = new URLSearchParams(location.search);
      next.delete('task');
      next.delete('lead');
      next.set(key, id);
      return `${location.pathname}?${next.toString()}`;
    },
    [location.pathname, location.search],
  );
}

/** The last value that was not null. A drawer that is closing still has something to show. */
export function useKeep<T>(value: T | null | undefined): T | null {
  const last = useRef<T | null>(null);
  if (value != null) last.current = value;
  return last.current;
}

function useClose(key: DrawerKey): () => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(() => {
    // Opened from inside the app: Back is the same as closing, and leaves no stale entry behind.
    if ((location.state as { drawer?: boolean } | null)?.drawer) {
      navigate(-1);
      return;
    }
    const next = new URLSearchParams(location.search);
    next.delete(key);
    const search = next.toString();
    navigate({ pathname: location.pathname, search: search ? `?${search}` : '' }, { replace: true });
  }, [key, navigate, location.pathname, location.search, location.state]);
}

/** Mounted once by the shell. */
export function Drawers() {
  const [params] = useSearchParams();
  const taskId = params.get('task');
  const leadId = params.get('lead');
  const closeTask = useClose('task');
  const closeLead = useClose('lead');
  // Each drawer's code is fetched the first time one is opened, then stays mounted so it can animate out.
  const everTask = useKeep(taskId);
  const everLead = useKeep(leadId);
  return (
    <>
      {everTask ? (
        <ErrorBoundary>
          <Suspense fallback={null}>
            <TaskDrawer id={taskId} onClose={closeTask} />
          </Suspense>
        </ErrorBoundary>
      ) : null}
      {everLead ? (
        <ErrorBoundary>
          <Suspense fallback={null}>
            <LeadDrawer id={leadId} onClose={closeLead} />
          </Suspense>
        </ErrorBoundary>
      ) : null}
    </>
  );
}
