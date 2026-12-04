/**
 * Settings: everything a workspace can change about itself. Mounted at /settings/*.
 *
 * Each page is opened by one permission. The list on the left shows only the pages this
 * person holds; each page checks again for itself, and every action checks a third time.
 */
import { lazy, Suspense } from 'react';
import { BookOpen, Building2, CalendarClock, History, KanbanSquare, ListTree, ShieldCheck, Users, type LucideIcon } from 'lucide-react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { isLive, useView, type View } from '@/data';
import type { PermissionKey } from '@/domain/permissions';
import { cn } from '@/lib/util';
import { EmptyState, Icon, NoAccess, PageHeader, Spinner } from '@/ui';

const Workspace = lazy(() => import('./Workspace'));
const People = lazy(() => import('./People'));
const Roles = lazy(() => import('./Roles'));
const Boards = lazy(() => import('./Boards'));
const Catalogue = lazy(() => import('./Catalogue'));
const LeadLists = lazy(() => import('./LeadLists'));
const HrRules = lazy(() => import('./HrRules'));
const Audit = lazy(() => import('./Audit'));

export interface SettingsPage {
  path: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  permission: PermissionKey;
}

export const SETTINGS_PAGES: SettingsPage[] = [
  { path: 'workspace', label: 'Workspace', hint: 'Name, brand, currencies, billing', icon: Building2, permission: 'settings.workspace' },
  { path: 'people', label: 'People and access', hint: 'Add or remove people, and what each can do', icon: Users, permission: 'settings.roles' },
  { path: 'roles', label: 'Roles', hint: 'Presets of permissions people share', icon: ShieldCheck, permission: 'settings.roles' },
  { path: 'boards', label: 'Boards and stages', hint: 'Each team’s board and its steps', icon: KanbanSquare, permission: 'settings.boards' },
  { path: 'catalogue', label: 'Services and packages', hint: 'What is sold, and plan templates', icon: BookOpen, permission: 'settings.catalogue' },
  { path: 'leads', label: 'Lead pipeline and lists', hint: 'Stages, sources, reasons, categories', icon: ListTree, permission: 'settings.catalogue' },
  { path: 'hr', label: 'Attendance and leave rules', hint: 'Shifts, leave types, the office', icon: CalendarClock, permission: 'settings.hr' },
  { path: 'audit', label: 'Audit log', hint: 'Who changed what, and when', icon: History, permission: 'audit.view' },
];

export function settingsPagesFor(v: View): SettingsPage[] {
  // With a database behind the app, a page whose tables are not in it yet is left out.
  return SETTINGS_PAGES.filter((p) => v.can(p.permission) && isLive(`/settings/${p.path}`));
}

function Guarded({ page, children }: { page: SettingsPage; children: React.ReactNode }) {
  const v = useView();
  if (!v.can(page.permission)) {
    return (
      <>
        <PageHeader title={page.label} />
        <NoAccess what={page.label.toLowerCase()} />
      </>
    );
  }
  return <>{children}</>;
}

function SectionList({ pages }: { pages: SettingsPage[] }) {
  const { pathname } = useLocation();
  return (
    <nav aria-label="Settings pages" className="sticky top-0 flex w-[232px] flex-none flex-col gap-0.5 self-start rounded-card border border-line bg-white p-2 shadow-card">
      {pages.map((p) => {
        const to = `/settings/${p.path}`;
        const on = pathname === to || pathname.startsWith(`${to}/`);
        return (
          <Link key={p.path} to={to} aria-current={on ? 'page' : undefined} className={cn('flex items-start gap-2.5 rounded-btn px-2.5 py-2 transition-colors duration-150', on ? 'bg-bg text-ink' : 'text-ink2 hover:bg-bg hover:text-ink')}>
            <Icon icon={p.icon} size={16} className="mt-0.5" />
            <span className="min-w-0">
              <span className={cn('block text-base', on ? 'font-semibold' : 'font-medium')}>{p.label}</span>
              <span className="block truncate text-xs text-ink3">{p.hint}</span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

export default function Settings() {
  const v = useView();
  const pages = settingsPagesFor(v);
  if (pages.length === 0) {
    return (
      <>
        <PageHeader title="Settings" />
        <NoAccess what="settings" body="Settings are for the people who run the workspace. Ask a workspace owner if you need something changed." />
      </>
    );
  }
  const page = (path: string) => SETTINGS_PAGES.find((p) => p.path === path)!;
  return (
    <div className="flex flex-none items-start gap-5">
      <SectionList pages={pages} />
      <div className="flex min-w-0 flex-1 flex-col gap-4 pb-2">
        <Suspense
          fallback={
            <div className="grid place-items-center py-20">
              <Spinner size={22} />
            </div>
          }
        >
          <Routes>
            <Route index element={<Navigate to={`/settings/${pages[0].path}`} replace />} />
            <Route path="workspace" element={<Guarded page={page('workspace')}><Workspace /></Guarded>} />
            <Route path="people" element={<Guarded page={page('people')}><People /></Guarded>} />
            <Route path="roles" element={<Guarded page={page('roles')}><Roles /></Guarded>} />
            <Route path="boards" element={<Guarded page={page('boards')}><Boards /></Guarded>} />
            <Route path="catalogue" element={<Guarded page={page('catalogue')}><Catalogue /></Guarded>} />
            <Route path="leads" element={<Guarded page={page('leads')}><LeadLists /></Guarded>} />
            <Route path="hr" element={<Guarded page={page('hr')}><HrRules /></Guarded>} />
            <Route path="audit" element={<Guarded page={page('audit')}><Audit /></Guarded>} />
            <Route
              path="*"
              element={
                <>
                  <PageHeader title="Settings" />
                  <EmptyState title="There is no settings page at this address" body="Pick one from the list on the left." />
                </>
              }
            />
          </Routes>
        </Suspense>
      </div>
    </div>
  );
}
