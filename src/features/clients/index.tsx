/**
 * Clients: the list, one client's page, every plan side by side, and what is waiting on
 * clients. Mounted at `/clients/*`; invoices and receipts are mounted ahead of it and never
 * arrive here.
 */
import { Compass } from 'lucide-react';
import { Link, Route, Routes } from 'react-router-dom';
import { useView } from '@/data';
import { buttonClass, EmptyState, NoAccess, PageHeader } from '@/ui';
import { Approvals } from './Approvals';
import { ClientPage } from './ClientPage';
import { ClientsList } from './ClientsList';
import { Plans } from './Plans';

function NotHere() {
  return (
    <>
      <PageHeader title="Clients" />
      <EmptyState
        icon={Compass}
        title="There is nothing at this address"
        body="The link may be old, or the page may have moved."
        action={
          <Link to="/clients" className={buttonClass({ variant: 'dark' })}>
            All clients
          </Link>
        }
      />
    </>
  );
}

export default function Clients() {
  const v = useView();
  if (!v.can('clients.view')) {
    return (
      <>
        <PageHeader title="Clients" />
        <NoAccess what="clients" />
      </>
    );
  }
  return (
    <Routes>
      <Route index element={<ClientsList />} />
      <Route path="plans" element={<Plans />} />
      <Route
        path="approvals"
        element={
          // Approvals are about tasks: without the work itself there is nothing a person may be shown here.
          v.can('tasks.view') ? (
            <Approvals />
          ) : (
            <>
              <PageHeader title="Approvals" />
              <NoAccess what="approvals" />
            </>
          )
        }
      />
      <Route path=":id" element={<ClientPage />} />
      <Route path="*" element={<NotHere />} />
    </Routes>
  );
}
