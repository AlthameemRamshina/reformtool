/**
 * What the six dashboards share: the tab strip, the period in the URL, tiles that open the
 * list behind them, and the small ways a state is said in words.
 */
import { useMemo, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Check, Clock, Minus, TriangleAlert } from 'lucide-react';
import { useView, type View } from '@/data';
import type { LoadTone } from '@/domain/capacity';
import { monthPhase, type MonthPhase, type Pace } from '@/domain/months';
import { fmtRange, type MonthKey } from '@/lib/dates';
import { fmtMoney, type Currency, type MoneyByCurrency } from '@/lib/money';
import { cn } from '@/lib/util';
import { visibleNav } from '@/shell/nav';
import { useQuery } from '@/shell/params';
import { Avatar, DateRangePicker, EmptyState, linkClass, MonthPicker, NoAccess, PageHeader, Pill, Stat, Tabs, Toolbar, type IconType, type PillTone, type StatDelta, type StatTone } from '@/ui';
import { comparePeriod, DASH_PRESETS, rangePatch, readMonth, readRange, type Change, type Compare, type RangeChoice } from './calc';

// ---------------------------------------------------------------- the tab strip

/** Dashboards that are read a month at a time: the month travels with you between them. */
const MONTHLY = new Set(['/dashboard/delivery', '/dashboard/team', '/dashboard/attendance', '/dashboard/clients']);

/** The dashboards this person can open, and nothing else. One list (the shell's) decides it. */
export function DashTabs() {
  const v = useView();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const q = useQuery();
  const items = visibleNav(v).find((s) => s.key === 'dashboard')?.items ?? [];
  if (items.length < 2) return null;
  const current = [...items].filter((i) => pathname === i.to || pathname.startsWith(`${i.to}/`)).sort((a, b) => b.to.length - a.to.length)[0]?.to ?? items[0].to;
  const month = q.get('month');
  return <Tabs aria-label="Dashboards" value={current} onChange={(to) => navigate(month && MONTHLY.has(to) && MONTHLY.has(current) ? `${to}?month=${month}` : to)} tabs={items.map((i) => ({ value: i.to, label: i.label }))} />;
}

/** The frame of every dashboard: its title, the tab strip, then the page. */
export function DashPage({ title, question, allowed, children }: { title: string; question: string; allowed: boolean; children: ReactNode }) {
  return (
    <>
      <PageHeader title={title} sub={question} />
      <DashTabs />
      {allowed ? children : <NoAccess what="this dashboard" />}
    </>
  );
}

/** Said when a dashboard's permission is held but none of the rows under it are. */
export function NothingToShow({ what }: { what: string }) {
  return <EmptyState title="Nothing here is open to your role" body={`This dashboard counts ${what}, and your role cannot see any. Ask the workspace owner if that is not right.`} />;
}

// ---------------------------------------------------------------- the period

export interface RangeState {
  range: RangeChoice;
  compare: Compare;
  setRange: (value: RangeChoice) => void;
}

/** A date range kept in the URL (`range=` for a named one, else `from`/`to`). This month by default. */
export function useRange(): RangeState {
  const v = useView();
  const q = useQuery();
  const raw = `${q.get('range')}|${q.get('from')}|${q.get('to')}`;
  return useMemo(() => {
    const [preset, from, to] = raw.split('|');
    const range = readRange((name) => (name === 'range' ? preset : name === 'from' ? from : to), v.today);
    return { range, compare: comparePeriod(range, v.today), setRange: (value: RangeChoice) => q.set(rangePatch(value)) };
  }, [raw, v.today, q]);
}

export function RangeBar({ state, children }: { state: RangeState; children?: ReactNode }) {
  const v = useView();
  const { compare } = state;
  return (
    <Toolbar>
      <DateRangePicker value={state.range} onChange={state.setRange} presets={DASH_PRESETS} today={v.today} />
      {children}
      <span className="ml-auto text-xs text-ink3">
        Changes are {compare.label}: <span className="num">{fmtRange(compare.previous)}</span>
      </span>
    </Toolbar>
  );
}

export interface MonthState {
  month: MonthKey;
  phase: MonthPhase;
  setMonth: (m: MonthKey) => void;
}

/** A month kept in the URL (`month=YYYY-MM`). This month by default, and then the URL carries nothing. */
export function useMonth(): MonthState {
  const v = useView();
  const q = useQuery();
  const month = readMonth(q.get('month'), v.month);
  return useMemo(() => ({ month, phase: monthPhase(month, v.today), setMonth: (m: MonthKey) => q.set({ month: m === v.month ? null : m }) }), [month, v.today, v.month, q]);
}

const PHASE_SAYS: Record<MonthPhase, string> = {
  past: 'This month is over: the figures are how it ended.',
  current: 'This month is running: the tick marks where an even pace would be today.',
  future: 'This month has not started: the figures are what is planned.',
};

export function MonthBar({ state, children, says = PHASE_SAYS }: { state: MonthState; children?: ReactNode; says?: Record<MonthPhase, string> }) {
  const v = useView();
  return (
    <Toolbar>
      <MonthPicker value={state.month} onChange={state.setMonth} today={v.today} />
      {children}
      <span className="ml-auto text-xs text-ink3">{says[state.phase]}</span>
    </Toolbar>
  );
}

// ---------------------------------------------------------------- tiles

export interface TileProps {
  label: string;
  value: ReactNode;
  suffix?: ReactNode;
  sub?: ReactNode;
  tone?: StatTone;
  icon?: IconType;
  /** The list behind the figure. */
  to?: string;
  change?: Change | null;
  /** Is a rise good news? Late work going up is not. */
  upIsGood?: boolean;
  children?: ReactNode;
}

/** A figure that opens the records behind it. */
export function Tile({ label, value, suffix, sub, tone = 'plain', icon, to, change, upIsGood = true, children }: TileProps) {
  const navigate = useNavigate();
  const delta: StatDelta | undefined = change ? { value: change.value, dir: change.dir, good: change.dir === 'flat' ? undefined : (change.dir === 'up') === upIsGood } : undefined;
  return (
    <Stat label={label} value={value} suffix={suffix} sub={sub} tone={tone} icon={icon} delta={delta} onClick={to ? () => navigate(to) : undefined} className={cn(tone === 'plain' && 'border border-line bg-white')}>
      {children}
    </Stat>
  );
}

/** A row of tiles that fills the width whatever the number of them a role is shown. */
export function TileRow({ children, label }: { children: ReactNode; label: string }) {
  return (
    <section aria-label={label} className="grid flex-none auto-cols-fr grid-flow-col gap-4">
      {children}
    </section>
  );
}

/** A link at the corner of a card, to the page that holds the whole list. */
export function More({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className={linkClass({ tone: 'muted', className: 'inline-flex items-center gap-0.5 text-xs' })}>
      {children}
      <ArrowUpRight size={13} aria-hidden="true" />
    </Link>
  );
}

// ---------------------------------------------------------------- states, in words

const PACE_TONE: Record<Pace['status'], PillTone> = { behind: 'bad', short: 'bad', on_pace: 'ok', ahead: 'ok', complete: 'ok', upcoming: 'neutral', none: 'neutral' };
const PACE_ICON: Record<Pace['status'], IconType> = { behind: TriangleAlert, short: TriangleAlert, on_pace: Check, ahead: Check, complete: Check, upcoming: Clock, none: Minus };

/** A pace as a word with its colour: Behind, On pace, Ahead, 3 short, All done. */
export function PacePill({ pace }: { pace: Pace }) {
  return (
    <Pill tone={PACE_TONE[pace.status]} icon={PACE_ICON[pace.status]}>
      {pace.label}
    </Pill>
  );
}

const LOAD: Record<LoadTone, { tone: PillTone; label: string }> = {
  over: { tone: 'bad', label: 'Over' },
  tight: { tone: 'warn', label: 'Tight' },
  fine: { tone: 'ok', label: 'Fits' },
  free: { tone: 'neutral', label: 'Free' },
};

/**
 * Said wherever other people's load is shown to someone who cannot see every task. Load is
 * added up from the tasks a person may see, so for them it is a floor, not the whole.
 */
export const PARTIAL_LOAD = 'Counts only the work you can see. Someone who also has work on boards you cannot see is busier than this shows.';

/**
 * Over, Tight, Fits or Free. For a viewer who sees only part of the work (`partial`) the
 * load is a floor: "Over" and "Tight" still hold, "Fits" and "Free" cannot be claimed, so
 * they are not said.
 */
export function LoadPill({ tone, partial }: { tone: LoadTone; partial?: boolean }) {
  if (partial && (tone === 'fine' || tone === 'free')) return null;
  return (
    <Pill tone={LOAD[tone].tone} icon={tone === 'over' ? TriangleAlert : undefined}>
      {LOAD[tone].label}
    </Pill>
  );
}

/** A wait in days, as a word with its colour: amber from three days, the action colour from five. */
export function WaitPill({ days }: { days: number }) {
  return (
    <Pill tone={days >= 5 ? 'bad' : days >= 3 ? 'warn' : 'neutral'} icon={days >= 5 ? TriangleAlert : undefined}>
      {days === 0 ? 'Sent today' : `${days}d waiting`}
    </Pill>
  );
}

// ---------------------------------------------------------------- people, clients, money

export function Person({ v, userId, sub, size = 24 }: { v: View; userId: string | null; sub?: ReactNode; size?: number }) {
  const p = v.person(userId);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar name={p?.name ?? null} tone={p?.tone} size={size} title="" />
      <span className="min-w-0">
        <span className="block truncate text-base font-medium">{p?.name ?? 'Unassigned'}</span>
        {sub ? <span className="block truncate text-xs text-ink3">{sub}</span> : null}
      </span>
    </span>
  );
}

export function ClientName({ v, clientId, sub }: { v: View; clientId: string | null; sub?: ReactNode }) {
  const c = v.clientLabel(clientId);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar name={c?.name ?? null} tone={c?.tone} size={24} shape="square" title="" />
      <span className="min-w-0">
        <span className="block truncate text-base font-medium">{c?.name ?? 'No client'}</span>
        {sub ? <span className="block truncate text-xs text-ink3">{sub}</span> : null}
      </span>
    </span>
  );
}

/**
 * Money in more than one currency, each said apart: "₹4,20,000 · £1,200". Currencies are
 * never added together; a single converted figure is the caller's to label as converted.
 */
export function sayMoney(rows: MoneyByCurrency[], base: Currency): string {
  if (!rows.length) return fmtMoney(0, base);
  return rows.map((r) => fmtMoney(r.amount, r.currency)).join(' · ');
}

/** The workspace's own currency first as the headline, the others beside it. */
export function splitMoney(rows: MoneyByCurrency[], base: Currency): { main: string; others: string } {
  const own = rows.find((r) => r.currency === base);
  return { main: fmtMoney(own?.amount ?? 0, base), others: rows.filter((r) => r.currency !== base).map((r) => fmtMoney(r.amount, r.currency)).join(' · ') };
}

/** A two-column band of cards. */
export function Band({ children, cols = 2, className }: { children: ReactNode; cols?: 2 | 3; className?: string }) {
  return <div className={cn('grid flex-none gap-4', cols === 3 ? 'grid-cols-3' : 'grid-cols-2', className)}>{children}</div>;
}
