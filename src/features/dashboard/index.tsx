/**
 * Dashboards. My dashboard (`/dashboard/me`) is where a person who does the work lands: their
 * own pending work, their team's, and what is overdue. Then six pages, each behind its own permission (`dash.overview`, `dash.sales`,
 * `dash.delivery`, `dash.team`, `dash.attendance`, `dash.clients`), and Work, which any of the
 * three about work opens (`seesWorkDashboard`) and which is the one the database-backed app
 * has: it reads only tasks, clients and plans. The shell refuses a
 * path the role does not open, and each page checks again. Every figure is counted from
 * the View with the shared functions, so it matches the list it links to.
 */
import { Link, Route, Routes } from 'react-router-dom';
import { useView } from '@/data';
import { homeFor } from '@/shell/nav';
import { buttonClass, EmptyState, PageHeader } from '@/ui';
import Attendance from './Attendance';
import ClientHealth from './ClientHealth';
import Delivery from './Delivery';
import Mine from './Mine';
import Overview from './Overview';
import Sales from './Sales';
import Team from './Team';
import Work from './Work';

function NoSuchDashboard() {
  const v = useView();
  return (
    <>
      <PageHeader title="Dashboard" />
      <EmptyState
        title="There is no dashboard at this address"
        body="The link may be old. Your dashboards are in the sidebar."
        action={
          <Link to={homeFor(v)} className={buttonClass({ variant: 'dark' })}>
            Go to my home
          </Link>
        }
      />
    </>
  );
}

export default function Dashboard() {
  return (
    <Routes>
      <Route index element={<Overview />} />
      <Route path="sales" element={<Sales />} />
      <Route path="delivery" element={<Delivery />} />
      <Route path="team" element={<Team />} />
      <Route path="attendance" element={<Attendance />} />
      <Route path="clients" element={<ClientHealth />} />
      <Route path="work" element={<Work />} />
      <Route path="me" element={<Mine />} />
      <Route path="*" element={<NoSuchDashboard />} />
    </Routes>
  );
}
