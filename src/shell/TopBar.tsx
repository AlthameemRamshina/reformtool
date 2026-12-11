/**
 * The bar above every page: the page's title, one search box for everything, the page's
 * own buttons, today's check-in and the bell.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Bell, BellOff, Briefcase, Building2, CalendarCheck, Check, FileText, Home, KanbanSquare, LogIn, LogOut, Search, UserRound, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { isLive, useAct, useNow, useView, type View } from '@/data';
import { checkIn, checkOut, clearReadNotifications, markAllNotificationsRead, markNotificationRead } from '@/data/actions';
import type { Notification } from '@/domain/types';
import { fmtPhone, matches } from '@/lib/util';
import { fmtClock, timeAgo } from '@/lib/when';
import { cn } from '@/lib/util';
import { Ticking, TimerButtons, timersFor, useTaskTimer } from '@/widgets/TaskTimer';
import { Button, EmptyState, Icon, IconButton, Kbd, LinkButton, Menu, PageHeaderSlot, Popover, Tooltip } from '@/ui';
import { useOpenLead, useOpenTask } from './drawers';
import { visibleNav } from './nav';

// ---------------------------------------------------------------- search

interface Hit {
  key: string;
  group: 'Leads' | 'Clients' | 'Tasks' | 'People' | 'Invoices' | 'Pages';
  icon: LucideIcon;
  title: string;
  sub: string;
  go: () => void;
}

const PER_GROUP = 5;

function useSearch(v: View, q: string, go: { lead: (id: string) => void; task: (id: string) => void; to: (path: string) => void }): Hit[] {
  return useMemo(() => {
    const text = q.trim();
    if (text.length < 2) return [];
    const digits = text.replace(/\D/g, '');
    const out: Hit[] = [];
    const take = <T,>(rows: T[], test: (r: T) => boolean, make: (r: T) => Hit) => {
      let n = 0;
      for (const r of rows) {
        if (n >= PER_GROUP) break;
        if (test(r)) {
          out.push(make(r));
          n++;
        }
      }
    };
    take(
      v.leads.filter((l) => !l.archivedAt),
      (l) => matches(l.name, text) || matches(l.company, text) || matches(l.email, text) || (digits.length >= 4 && l.phone.includes(digits)),
      (l) => ({ key: `l:${l.id}`, group: 'Leads', icon: Briefcase, title: l.name, sub: [l.company, v.leadStage(l.stageId)?.name, fmtPhone(l.phone)].filter(Boolean).join(' · '), go: () => go.lead(l.id) }),
    );
    take(
      isLive('/clients') ? v.clients.filter((c) => !c.archivedAt) : [],
      (c) => matches(c.name, text) || matches(c.contactName, text),
      (c) => ({ key: `c:${c.id}`, group: 'Clients', icon: Building2, title: c.name, sub: [c.contactName, c.city].filter(Boolean).join(' · '), go: () => go.to(`/clients/${c.id}`) }),
    );
    take(
      // Open work first: a search is usually for something still moving.
      [...v.tasks].sort((a, b) => Number(!!a.completedAt || !!a.cancelledAt) - Number(!!b.completedAt || !!b.cancelledAt) || b.dueOn.localeCompare(a.dueOn)),
      (t) => matches(t.title, text),
      (t) => ({ key: `t:${t.id}`, group: 'Tasks', icon: KanbanSquare, title: t.title, sub: [v.clientLabel(t.clientId)?.name, v.board(t.boardId)?.name, t.cancelledAt ? 'Dropped' : t.completedAt ? 'Done' : v.stage(t.stageId)?.name].filter(Boolean).join(' · '), go: () => go.task(t.id) }),
    );
    take(
      isLive('/hr/people') ? v.activeMembers : [],
      (m) => matches(v.name(m.userId), text) || matches(m.title, text),
      (m) => ({ key: `p:${m.userId}`, group: 'People', icon: UserRound, title: v.name(m.userId), sub: m.title || (v.role(m.roleId)?.name ?? ''), go: () => go.to(`/hr/people/${m.userId}`) }),
    );
    take(
      v.invoices.filter((i) => i.number),
      (i) => matches(i.number, text),
      (i) => ({ key: `i:${i.id}`, group: 'Invoices', icon: FileText, title: i.number ?? '', sub: v.clientLabel(i.clientId)?.name ?? '', go: () => go.to(`/clients/invoices/${i.id}`) }),
    );
    take(
      visibleNav(v).flatMap((s) => s.items.map((i) => ({ ...i, section: s.label }))),
      (i) => matches(i.label, text),
      (i) => ({ key: `n:${i.to}`, group: 'Pages', icon: Home, title: i.label, sub: i.section, go: () => go.to(i.to) }),
    );
    return out;
  }, [v, q, go]);
}

function GlobalSearch() {
  const v = useView();
  const navigate = useNavigate();
  const openLead = useOpenLead();
  const openTask = useOpenTask();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const go = useMemo(() => ({ lead: openLead, task: openTask, to: (path: string) => navigate(path) }), [openLead, openTask, navigate]);
  const hits = useSearch(v, q, go);

  // "/" jumps to the search box from anywhere that is not already a text field.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => setActive(0), [q]);

  const choose = (h: Hit) => {
    setOpen(false);
    setQ('');
    input.current?.blur();
    h.go();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (hits.length ? (a + 1) % hits.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (hits.length ? (a - 1 + hits.length) % hits.length : 0));
    } else if (e.key === 'Enter') {
      const h = hits[active];
      if (h) {
        e.preventDefault();
        choose(h);
      }
    } else if (e.key === 'Escape') {
      if (q) setQ('');
      else input.current?.blur();
      setOpen(false);
    }
  };

  const showing = open && q.trim().length >= 2;
  let lastGroup = '';
  return (
    <div ref={box} className="relative ml-auto flex-none" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOpen(false)}>
      <div className="ctl-focus flex h-[38px] w-[280px] items-center gap-2 rounded-btn border border-line bg-white pr-2.5 pl-3 text-base transition-[border-color,box-shadow] duration-150">
        <Icon icon={Search} size={16} className="text-ink3" />
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-expanded={showing}
          aria-controls="global-search-results"
          aria-autocomplete="list"
          aria-activedescendant={showing && hits[active] ? `gs-${hits[active].key}` : undefined}
          aria-label="Search leads, clients and tasks"
          placeholder={isLive('/leads') ? 'Search leads, clients, tasks' : 'Search tasks and pages'}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-ink outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {q ? null : <Kbd>/</Kbd>}
      </div>
      {showing ? (
        <div id="global-search-results" role="listbox" aria-label="Search results" className="absolute top-[44px] right-0 z-40 max-h-[70vh] w-[380px] overflow-y-auto rounded-pop border border-line bg-white p-2 shadow-fly">
          {hits.length === 0 ? (
            <div className="px-3 py-6 text-center text-sm text-ink2">
              Nothing matches “{q.trim()}”.<div className="mt-0.5 text-xs text-ink3">Search looks through what your role can see.</div>
            </div>
          ) : (
            hits.map((h, i) => {
              const heading = h.group !== lastGroup ? h.group : null;
              lastGroup = h.group;
              return (
                <div key={h.key}>
                  {heading ? <div className="px-2.5 pt-2 pb-1 text-[10px] font-semibold tracking-[0.09em] text-ink3 uppercase">{heading}</div> : null}
                  <div
                    id={`gs-${h.key}`}
                    role="option"
                    aria-selected={i === active}
                    // Keep the input focused, so the list does not close before the click lands.
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(h)}
                    className={cn('flex cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-1.5', i === active ? 'bg-bg' : '')}
                  >
                    <span className="grid size-7 flex-none place-items-center rounded-[8px] bg-line2 text-ink2">
                      <Icon icon={h.icon} size={14} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-medium">{h.title}</span>
                      {h.sub ? <span className="block truncate text-xs text-ink3">{h.sub}</span> : null}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- today's check-in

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

function CheckInButton() {
  const v = useView();
  const run = useAct();
  const geo = useGeo();
  const navigate = useNavigate();
  if (!v.can('attendance.view')) return null;
  const today = v.attendance.find((a) => a.userId === v.me && a.date === v.today);
  const onLeave = (v.away.get(v.me)?.get(v.today) ?? 0) >= 1;
  const working = v.isWorkingFor(v.me)(v.today);

  if (!today) {
    if (onLeave) {
      return (
        <Tooltip label="You are on approved leave today">
          <span className="flex h-[38px] flex-none items-center gap-1.5 rounded-btn border border-line bg-white px-3 text-sm font-medium text-ink2">
            <Icon icon={CalendarCheck} size={15} />
            On leave
          </span>
        </Tooltip>
      );
    }
    const start = (mode: 'office' | 'home') => async () => {
      const at = await geo();
      await run(() => checkIn({ mode, ...at }), mode === 'home' ? 'Checked in, working from home' : 'Checked in');
    };
    return (
      <Menu
        align="end"
        width={210}
        trigger={
          <Button variant={working ? 'dark' : 'outline'} icon={LogIn} loading={run.pending}>
            Check in
          </Button>
        }
        items={[{ heading: working ? 'Where are you today?' : 'Not a working day for you' }, { label: 'At the office', icon: Building2, onSelect: start('office') }, { label: 'Working from home', icon: Home, onSelect: start('home') }, 'separator', { label: 'My attendance', icon: CalendarCheck, onSelect: () => navigate('/hr/attendance') }]}
      />
    );
  }
  if (!today.out) {
    const out = async () => {
      const at = await geo();
      await run(() => checkOut(at), 'Checked out');
    };
    return (
      <Tooltip label={`In since ${fmtClock(today.in.at, v.tz)}${today.mode === 'home' ? ', working from home' : ''}`}>
        <Button variant="outline" icon={LogOut} onClick={out} loading={run.pending}>
          Check out
          <span className="num font-normal text-ink3">{fmtClock(today.in.at, v.tz)}</span>
        </Button>
      </Tooltip>
    );
  }
  return (
    <Tooltip label="Today is recorded. HR can correct it if it is wrong.">
      <button type="button" onClick={() => navigate('/hr/attendance')} className="num flex h-[38px] flex-none items-center gap-1.5 rounded-btn border border-line bg-white px-3 text-sm font-medium text-ink2 hover:bg-bg">
        <Icon icon={Check} size={15} className="text-green" />
        {fmtClock(today.in.at, v.tz)} – {fmtClock(today.out.at, v.tz)}
      </button>
    </Tooltip>
  );
}

// ---------------------------------------------------------------- the timer that is running

/**
 * A timer is started on a card and then the work is somewhere else for an hour. Wherever the
 * person comes back to, it is here: what it is on, how long it has run, and pause and stop.
 */
function RunningTimer() {
  const v = useView();
  const openTask = useOpenTask();
  const entry = timersFor(v).running[0];
  const task = entry ? (v.tasks.find((t) => t.id === entry.taskId) ?? null) : null;
  const t = useTaskTimer(task, entry);
  if (!entry) return null;
  const title = task?.title ?? 'a task you can no longer open';
  return (
    <div role="group" aria-label="Timer running" className="flex h-[38px] flex-none items-center gap-1 rounded-btn bg-mint pr-1 pl-3 text-green-d">
      <Tooltip label={`Timing “${title}”`}>
        <button type="button" disabled={!task} onClick={() => task && openTask(task.id)} className="flex items-center gap-2 text-sm font-semibold">
          <span aria-hidden="true" className="size-1.5 flex-none animate-[ui-pulse_1.4s_ease-in-out_infinite] rounded-full bg-green" />
          <Ticking entry={entry} />
          <span className="max-w-[150px] truncate font-medium">{title}</span>
        </button>
      </Tooltip>
      <TimerButtons t={t} title={title} />
    </div>
  );
}

// ---------------------------------------------------------------- notifications

const NOTE_ICON: Record<Notification['type'], LucideIcon> = {
  handoff: KanbanSquare,
  assigned: KanbanSquare,
  review: KanbanSquare,
  approval: Check,
  lead: Briefcase,
  followup: Briefcase,
  leave: CalendarCheck,
  expense: FileText,
  renewal: Building2,
  invoice: FileText,
  mention: UserRound,
  system: Bell,
};

function Notifications() {
  const v = useView();
  const run = useAct();
  const navigate = useNavigate();
  const now = useNow(60_000);
  const [open, setOpen] = useState(false);
  const list = useMemo(() => [...v.notifications].sort((a, b) => b.at.localeCompare(a.at)), [v.notifications]);
  const unread = list.filter((n) => !n.readAt).length;
  const openOne = (n: Notification) => {
    setOpen(false);
    if (!n.readAt) void run(() => markNotificationRead(n.id));
    if (n.link) navigate(n.link);
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="end"
      width={400}
      pad={false}
      trigger={<IconButton icon={Bell} label={unread ? `Notifications: ${unread} unread` : 'Notifications'} badge={unread > 0} tooltip={!open} />}
    >
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <b className="text-md font-semibold">Notifications</b>
        {unread ? <span className="num rounded-full bg-action px-1.5 text-2xs leading-[17px] font-semibold text-on-action">{unread}</span> : null}
        <span className="flex-1" />
        {unread ? <LinkButton onClick={() => run(() => markAllNotificationsRead())}>Mark all read</LinkButton> : list.length ? <LinkButton tone="muted" onClick={() => run(() => clearReadNotifications())}>Clear</LinkButton> : null}
      </div>
      {list.length === 0 ? (
        <EmptyState compact icon={BellOff} title="Nothing new" body="Hand-offs, approvals and reminders for you appear here." />
      ) : (
        <ul className="max-h-[440px] overflow-y-auto p-1.5">
          {list.slice(0, 60).map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => openOne(n)} className="flex w-full items-start gap-2.5 rounded-[10px] px-2.5 py-2 text-left hover:bg-bg">
                <span className={cn('mt-0.5 grid size-7 flex-none place-items-center rounded-[8px]', n.readAt ? 'bg-line2 text-ink3' : 'bg-soft-tint text-soft-ink')}>
                  <Icon icon={NOTE_ICON[n.type] ?? Bell} size={14} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn('block text-base', n.readAt ? 'text-ink2' : 'font-semibold text-ink')}>{n.title}</span>
                  {n.body ? <span className="block text-xs text-ink2">{n.body}</span> : null}
                  <span className="mt-0.5 block text-2xs text-ink3">{timeAgo(n.at, now, v.tz)}</span>
                </span>
                {n.readAt ? null : <span aria-label="Unread" className="mt-2 size-2 flex-none rounded-full bg-action" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  );
}

// ---------------------------------------------------------------- the bar

export function TopBar() {
  return (
    <header className="no-print flex h-[68px] flex-none items-center gap-2.5 px-7">
      <PageHeaderSlot part="title" />
      <GlobalSearch />
      <PageHeaderSlot part="actions" />
      <RunningTimer />
      {isLive('/hr/attendance') ? <CheckInButton /> : null}
      <Notifications />
    </header>
  );
}
