/**
 * Every route, and which feature module draws it.
 *
 * Each module is fetched the first time one of its pages is opened. A module's default
 * export renders its own nested <Routes>, relative to where it is mounted here.
 */
import { lazy, Suspense, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { isRemote, signOut, switchTenant, membershipsOf, store, useSessionState, useView } from '@/data';
import { homeFor } from '@/shell/nav';
import { PageLoading, Shell } from '@/shell/Shell';
import { SignIn } from '@/shell/SignIn';
import { SignInLive } from '@/shell/SignInLive';
import { Button, buttonClass, EmptyState, PageHeader } from '@/ui';
import { Building2, Compass, PauseCircle } from 'lucide-react';

// ---- signed-in pages, inside the shell
const Dashboard = lazy(() => import('@/features/dashboard')); //      /dashboard/*
const Leads = lazy(() => import('@/features/leads')); //              /leads, /leads/pipeline, /leads/follow-ups
const Quotes = lazy(() => import('@/features/billing/Quotes')); //    /leads/quotations/*
const Projects = lazy(() => import('@/features/projects')); //        /projects, /projects/board/:slug, /projects/calendar
const MyWork = lazy(() => import('@/features/work/MyWork')); //      /projects/my-work
const WorkReports = lazy(() => import('@/features/reports')); //     /projects/reports
const PrTracker = lazy(() => import('@/features/desk/PrTracker')); // /projects/pr
const Shoots = lazy(() => import('@/features/desk/Shoots')); //      /projects/shoots
const Clients = lazy(() => import('@/features/clients')); //          /clients, /clients/:id, /clients/plans, /clients/approvals
const Invoices = lazy(() => import('@/features/billing/Invoices')); // /clients/invoices/*
const Receipts = lazy(() => import('@/features/billing/Receipts')); // /clients/receipts/*
const Hr = lazy(() => import('@/features/hr')); //                    /hr/people, /hr/attendance, /hr/leave, /hr/holidays
const Hiring = lazy(() => import('@/features/desk/Hiring')); //       /hr/hiring/*
const Expenses = lazy(() => import('@/features/desk/Expenses')); //   /hr/expenses/*
const Settings = lazy(() => import('@/features/settings')); //        /settings/*

// ---- outside the shell
const Platform = lazy(() => import('@/features/settings/Platform')); //     /platform
const PublicApproval = lazy(() => import('@/features/clients/PublicApproval')); // /a/:token
const PublicQuote = lazy(() => import('@/features/billing/PublicQuote')); //    /q/:token
const PublicApply = lazy(() => import('@/features/desk/PublicApply')); //       /apply/:tenantSlug/:openingSlug

function Centered({ children }: { children: ReactNode }) {
  return <div className="grid min-h-screen place-items-center bg-bg p-6">{children}</div>;
}

function NoWorkspace() {
  return (
    <Centered>
      <EmptyState
        icon={Building2}
        title="This account is not in a workspace"
        body="Your seat may have been removed. Ask your workspace owner to add you again."
        action={
          <Button variant="dark" onClick={signOut}>
            Sign out
          </Button>
        }
      />
    </Centered>
  );
}

function Suspended({ tenantName, userId }: { tenantName: string; userId: string }) {
  const others = membershipsOf(store.getState().tables, userId).filter((s) => s.tenant.status === 'active');
  return (
    <Centered>
      <EmptyState
        icon={PauseCircle}
        title={`${tenantName} is paused`}
        body="This workspace has been suspended. Its data is kept. Whoever manages the account can restore it."
        action={
          <>
            {others.map((s) => (
              <Button key={s.tenant.id} variant="outline" onClick={() => switchTenant(s.tenant.id)}>
                Open {s.tenant.name}
              </Button>
            ))}
            <Button variant="dark" onClick={signOut}>
              Sign out
            </Button>
          </>
        }
      />
    </Centered>
  );
}

/** The shell needs a person in a running workspace. Anything less is sent somewhere that explains itself. */
function RequireSession({ children }: { children: ReactNode }) {
  const st = useSessionState();
  const location = useLocation();
  if (st.kind === 'signed_out') return <Navigate to="/sign-in" replace state={{ from: `${location.pathname}${location.search}` }} />;
  if (st.kind === 'no_workspace') return st.user.platformAdmin ? <Navigate to="/platform" replace /> : <NoWorkspace />;
  if (st.kind === 'suspended') return <Suspended tenantName={st.tenant.name} userId={st.user.id} />;
  return <>{children}</>;
}

function Home() {
  const v = useView();
  return <Navigate to={homeFor(v)} replace />;
}

function NotFound() {
  const v = useView();
  return (
    <>
      <PageHeader title="Page not found" />
      <EmptyState
        icon={Compass}
        title="There is nothing at this address"
        body="The link may be old, or the page may have moved."
        action={
          <Link to={homeFor(v)} className={buttonClass({ variant: 'dark' })}>
            Go to my home
          </Link>
        }
      />
    </>
  );
}

function Standalone({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <Centered>
          <PageLoading />
        </Centered>
      }
    >
      {children}
    </Suspense>
  );
}

export function AppRoutes() {
  const st = useSessionState();
  return (
    <Routes>
      <Route path="/sign-in" element={st.kind === 'signed_out' ? isRemote() ? <SignInLive /> : <SignIn /> : <Navigate to="/" replace />} />
      <Route path="/a/:token" element={<Standalone><PublicApproval /></Standalone>} />
      <Route path="/q/:token" element={<Standalone><PublicQuote /></Standalone>} />
      <Route path="/apply/:tenantSlug/:openingSlug" element={<Standalone><PublicApply /></Standalone>} />
      <Route path="/platform/*" element={st.kind === 'signed_out' ? <Navigate to="/sign-in" replace /> : <Standalone><Platform /></Standalone>} />
      <Route
        element={
          <RequireSession>
            <Shell />
          </RequireSession>
        }
      >
        <Route index element={<Home />} />
        <Route path="dashboard/*" element={<Dashboard />} />
        <Route path="leads/quotations/*" element={<Quotes />} />
        <Route path="leads/*" element={<Leads />} />
        <Route path="projects/my-work/*" element={<MyWork />} />
        <Route path="projects/reports/*" element={<WorkReports />} />
        <Route path="projects/pr/*" element={<PrTracker />} />
        <Route path="projects/shoots/*" element={<Shoots />} />
        <Route path="projects/*" element={<Projects />} />
        <Route path="clients/invoices/*" element={<Invoices />} />
        <Route path="clients/receipts/*" element={<Receipts />} />
        <Route path="clients/*" element={<Clients />} />
        <Route path="hr/hiring/*" element={<Hiring />} />
        <Route path="hr/expenses/*" element={<Expenses />} />
        <Route path="hr/*" element={<Hr />} />
        <Route path="settings/*" element={<Settings />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
