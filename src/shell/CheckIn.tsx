/**
 * Today's check-in and check-out, at the foot of the sidebar above the person's own name: it
 * is there on every page, so nobody has to go looking for it at nine in the morning.
 *
 * It writes through the same two actions as the Attendance page, and what it says about the
 * day (in since when, on leave, recorded) is read from the same record.
 */
import { Building2, CalendarCheck, Check, Home, LogIn, LogOut } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAct, useView } from '@/data';
import { checkIn, checkOut } from '@/data/actions';
import { fmtClock } from '@/lib/when';
import { Button, Icon, IconButton, Menu, Tooltip, type MenuEntry } from '@/ui';

function useGeo(): () => Promise<{ lat: number | null; lng: number | null }> {
  return () =>
    new Promise((resolve) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve({ lat: null, lng: null });
      // A refused or slow location never blocks a check-in: the record simply has no place on it.
      const timer = window.setTimeout(() => resolve({ lat: null, lng: null }), 4000);
      navigator.geolocation.getCurrentPosition(
        (p) => {
          window.clearTimeout(timer);
          resolve({ lat: p.coords.latitude, lng: p.coords.longitude });
        },
        () => {
          window.clearTimeout(timer);
          resolve({ lat: null, lng: null });
        },
        { timeout: 3500, maximumAge: 60_000 },
      );
    });
}

export function SidebarCheckIn({ folded }: { folded: boolean }) {
  const v = useView();
  const run = useAct();
  const geo = useGeo();
  const navigate = useNavigate();
  if (!v.can('attendance.view')) return null;
  const today = v.attendance.find((a) => a.userId === v.me && a.date === v.today);
  const onLeave = (v.away.get(v.me)?.get(v.today) ?? 0) >= 1;
  const working = v.isWorkingFor(v.me)(v.today);

  const start = (mode: 'office' | 'home') => async () => {
    const at = await geo();
    await run(() => checkIn({ mode, ...at }), mode === 'home' ? 'Checked in, working from home' : 'Checked in');
  };
  const out = async () => {
    const at = await geo();
    await run(() => checkOut(at), 'Checked out');
  };
  const places: MenuEntry[] = [{ heading: working ? 'Where are you today?' : 'Not a working day for you' }, { label: 'At the office', icon: Building2, onSelect: start('office') }, { label: 'Working from home', icon: Home, onSelect: start('home') }, 'separator', { label: 'My attendance', icon: CalendarCheck, onSelect: () => navigate('/hr/attendance') }];

  if (folded) {
    if (!today && onLeave) return null;
    if (!today) return <Menu side="right" align="end" width={210} trigger={<IconButton icon={LogIn} label="Check in" variant={working ? 'dark' : 'outline'} loading={run.pending} tooltip={false} className="mt-1.5" />} items={places} />;
    if (!today.out) return <IconButton icon={LogOut} label={`Check out · in at ${fmtClock(today.in.at, v.tz)}`} onClick={out} loading={run.pending} className="mt-1.5" />;
    return (
      <Tooltip label={`${fmtClock(today.in.at, v.tz)} – ${fmtClock(today.out.at, v.tz)}: today is recorded`}>
        <Link to="/hr/attendance" aria-label="Today is recorded: my attendance" className="mt-1.5 grid size-[38px] place-items-center rounded-btn border border-line text-green hover:bg-bg">
          <Icon icon={Check} size={17} />
        </Link>
      </Tooltip>
    );
  }

  let state: string;
  let action: React.ReactNode = null;
  if (!today && onLeave) state = 'On leave today';
  else if (!today) {
    state = working ? 'Not in yet' : 'Not a working day';
    action = (
      <Menu
        side="top"
        align="start"
        width={212}
        trigger={
          <Button variant={working ? 'dark' : 'outline'} size="sm" icon={LogIn} loading={run.pending} className="w-full">
            Check in
          </Button>
        }
        items={places}
      />
    );
  } else if (!today.out) {
    state = `In at ${fmtClock(today.in.at, v.tz)}${today.mode === 'home' ? ' · home' : ''}`;
    action = (
      <Button variant="outline" size="sm" icon={LogOut} onClick={out} loading={run.pending} className="w-full">
        Check out
      </Button>
    );
  } else state = `${fmtClock(today.in.at, v.tz)} – ${fmtClock(today.out.at, v.tz)}`;

  return (
    <section aria-label="Today’s attendance" className="mt-2 flex flex-none flex-col gap-2 rounded-[12px] border border-line p-[9px]">
      <div className="flex items-center gap-1.5 text-xs">
        {today?.out ? <Icon icon={Check} size={13} className="flex-none text-green" /> : null}
        <span className="num min-w-0 flex-1 truncate font-medium text-ink2" data-testid="checkin-state">
          {state}
        </span>
        <Link to="/hr/attendance" className="flex-none font-semibold text-ink underline-offset-2 hover:underline">
          Attendance
        </Link>
      </div>
      {action}
    </section>
  );
}
