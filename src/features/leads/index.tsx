/**
 * Leads, mounted at /leads/*:
 *
 *   /leads                    the list, with stage tabs and filters in the URL
 *   /leads/pipeline           the same leads as a board, one column per stage
 *   /leads/follow-ups/:tab?   overdue · today · tomorrow · week · month
 *
 * Quotations (/leads/quotations) belong to billing. The lead drawer is ./LeadDrawer,
 * mounted by the shell so it opens over any page.
 */
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { useView } from '@/data';
import { NoAccess, PageHeader } from '@/ui';
import { FOLLOW_TABS, type FollowTab } from './filter';
import { FollowUps } from './FollowUps';
import { LeadList } from './List';
import { LeadPipeline } from './Pipeline';

function FollowUpsTab() {
  const { tab } = useParams();
  if (!FOLLOW_TABS.includes(tab as FollowTab)) return <Navigate to="/leads/follow-ups" replace />;
  return <FollowUps tab={tab as FollowTab} />;
}

export default function Leads() {
  const v = useView();
  // The shell already refuses the path; this keeps the module safe wherever it is mounted.
  if (!v.can('leads.view')) {
    return (
      <>
        <PageHeader title="Leads" />
        <NoAccess what="leads" />
      </>
    );
  }
  return (
    <Routes>
      <Route index element={<LeadList />} />
      <Route path="pipeline" element={<LeadPipeline />} />
      <Route path="follow-ups" element={<FollowUps tab="today" />} />
      <Route path="follow-ups/:tab" element={<FollowUpsTab />} />
      <Route path="*" element={<Navigate to="/leads" replace />} />
    </Routes>
  );
}
