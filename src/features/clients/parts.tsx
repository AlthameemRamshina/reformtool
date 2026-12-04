/**
 * Small pieces the client screens share: the pills that put a status, a pace or a retainer
 * state into words, the three-part bar of a month's book, and the icon of a plan line.
 */
import { BarChart3, FileText, Image, Layers, Mail, Megaphone, Newspaper, Palette, PenLine, Search, Send, Target, TrendingUp, Video } from 'lucide-react';
import type { RetainerInfo } from '@/data/select';
import type { MonthBook, Pace } from '@/domain/months';
import type { Client } from '@/domain/types';
import { fmtDate, fmtDayMonth, plural } from '@/lib/dates';
import { cn } from '@/lib/util';
import { Pill, type IconType, type PillTone } from '@/ui';
import { lastDayOf } from './month';

// ---------------------------------------------------------------- client status

const STATUS: Record<Client['status'], { label: string; tone: PillTone }> = {
  onboarding: { label: 'Onboarding', tone: 'info' },
  active: { label: 'Active', tone: 'ok' },
  paused: { label: 'Paused', tone: 'warn' },
  ended: { label: 'Ended', tone: 'neutral' },
};

export function StatusPill({ client }: { client: Client }) {
  if (client.archivedAt) return <Pill tone="neutral">Archived</Pill>;
  const s = STATUS[client.status];
  return <Pill tone={s.tone}>{s.label}</Pill>;
}

// ---------------------------------------------------------------- pace

const PACE_TONE: Record<Pace['status'], PillTone> = { none: 'neutral', upcoming: 'neutral', ahead: 'info', on_pace: 'ok', behind: 'bad', complete: 'ok', short: 'bad' };

export function PacePill({ pace }: { pace: Pace }) {
  return <Pill tone={PACE_TONE[pace.status]}>{pace.label}</Pill>;
}

// ---------------------------------------------------------------- retainer state

/** The retainer's state in a few words: "Active", "Ends in 12 days", "Lapsed 2 days ago". */
export function retainerWords(info: RetainerInfo | null): { label: string; tone: PillTone } {
  if (!info) return { label: 'No retainer', tone: 'neutral' };
  const r = info.retainer;
  const days = info.daysLeft ?? 0;
  switch (info.state) {
    case 'upcoming':
      return { label: `Starts ${fmtDayMonth(r.startOn)}`, tone: 'info' };
    case 'paused':
      return { label: 'Paused', tone: 'warn' };
    case 'lapsed':
      return { label: days === -1 ? 'Lapsed yesterday' : `Lapsed ${plural(-days, 'day')} ago`, tone: 'bad' };
    case 'ended':
      return { label: `Ended ${fmtDate(lastDayOf(r))}`, tone: 'neutral' };
    case 'active':
      if (info.renewalDue) return { label: days === 0 ? 'Ends today' : `Ends in ${plural(days, 'day')}`, tone: 'warn' };
      return { label: 'Active', tone: 'ok' };
  }
}

export function RetainerPill({ info }: { info: RetainerInfo | null }) {
  const w = retainerWords(info);
  return <Pill tone={w.tone}>{w.label}</Pill>;
}

/** The date beside the pill: when it renews, or when it stopped. */
export function renewalLine(info: RetainerInfo | null): string {
  if (!info) return '';
  const r = info.retainer;
  if (info.state === 'ended') return '';
  if (info.state === 'upcoming') return `to ${fmtDate(r.endOn)}`;
  if (info.state === 'lapsed') return `Last day ${fmtDate(r.endOn)}`;
  return `Renews ${fmtDate(r.endOn)}`;
}

// ---------------------------------------------------------------- the book as a bar

/**
 * Delivered, in progress and not started as three parts of one bar. Dropped work is no
 * longer owed, so the bar is measured against what is left of the promise.
 */
export function BookBar({ book, label, tall, className }: { book: MonthBook; label: string; tall?: boolean; className?: string }) {
  const owed = book.planned - book.dropped;
  const width = (n: number) => `${owed > 0 ? (n / owed) * 100 : 0}%`;
  return (
    <span
      role="img"
      aria-label={`${label}: ${book.delivered} delivered, ${book.inProgress} in progress, ${book.notStarted} not started`}
      className={cn('flex min-w-0 flex-1 gap-0.5 overflow-hidden rounded-full bg-line2', tall ? 'h-3' : 'h-2', className)}
    >
      {book.delivered > 0 ? <span className="block h-full bg-focus" style={{ width: width(book.delivered) }} /> : null}
      {book.inProgress > 0 ? <span className="block h-full bg-soft" style={{ width: width(book.inProgress) }} /> : null}
    </span>
  );
}

/** What the three parts of a `BookBar` mean. */
export function BookLegend({ className }: { className?: string }) {
  const item = (cls: string, text: string) => (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={cn('h-1.5 w-3.5 rounded-full', cls)} />
      {text}
    </span>
  );
  return (
    <span className={cn('flex items-center gap-4 text-xs text-ink2', className)}>
      {item('bg-focus', 'Delivered')}
      {item('bg-soft', 'In progress')}
      {item('border border-line bg-line2', 'Not started')}
    </span>
  );
}

// ---------------------------------------------------------------- plan line icons

const LINE_ICONS: Record<string, IconType> = {
  image: Image,
  video: Video,
  send: Send,
  file: FileText,
  news: Newspaper,
  chart: BarChart3,
  search: Search,
  mail: Mail,
  pen: PenLine,
  target: Target,
  megaphone: Megaphone,
  layers: Layers,
  palette: Palette,
  trend: TrendingUp,
};

/** The names a plan line's icon can take, for the editor. */
export const LINE_ICON_NAMES = Object.keys(LINE_ICONS);

export function lineIcon(name: string | null | undefined): IconType {
  return (name && LINE_ICONS[name]) || FileText;
}
