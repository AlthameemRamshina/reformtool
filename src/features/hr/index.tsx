/**
 * HR: people, attendance, leave and holidays.
 *
 *   /hr/people            the directory
 *   /hr/people/:userId    one person
 *   /hr/attendance        my attendance; ?view=day and ?view=month for a team or everyone
 *   /hr/leave             ?tab=mine | approvals | calendar | balances
 *   /hr/calendar          holidays, company days, birthdays and leave on one month, ?month= &hide=
 *   /hr/holidays          the holiday calendar, ?year=
 *   /hr/payroll           each person's pay for a month, from their attendance, ?month=
 *   /hr/assets            what the company owns and who has it
 *
 * /hr/hiring and /hr/expenses are mounted by the app's routes and never reach this module.
 */
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { buttonClass, EmptyState, PageHeader } from '@/ui';
import { Assets } from './Assets';
import { AttendancePage } from './Attendance';
import { HrCalendar } from './Calendar';
import { Holidays } from './Holidays';
import { LeavePage } from './Leave';
import { Payroll } from './Payroll';
import { People } from './People';
import { Profile } from './Profile';

function NotHere() {
  return (
    <>
      <PageHeader title="Page not found" />
      <EmptyState
        icon={Compass}
        title="There is nothing at this address"
        body="The link may be old, or the page may have moved."
        action={
          <Link to="/hr/people" className={buttonClass({ variant: 'dark' })}>
            Go to People
          </Link>
        }
      />
    </>
  );
}

export default function Hr() {
  return (
    <Routes>
      <Route index element={<Navigate to="people" replace />} />
      <Route path="people" element={<People />} />
      <Route path="people/:userId" element={<Profile />} />
      <Route path="attendance" element={<AttendancePage />} />
      <Route path="leave" element={<LeavePage />} />
      <Route path="calendar" element={<HrCalendar />} />
      <Route path="holidays" element={<Holidays />} />
      <Route path="payroll" element={<Payroll />} />
      <Route path="assets" element={<Assets />} />
      <Route path="*" element={<NotHere />} />
    </Routes>
  );
}
