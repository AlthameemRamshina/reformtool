/** Small pieces the lead screens share: how a stage, a follow-up and a value are shown. */
import { CalendarClock, Clock, Mail, MessageCircle, Phone, TriangleAlert, Users, type LucideIcon } from 'lucide-react';
import type { View } from '@/data';
import type { LeadInfo } from '@/data/select';
import { fmtWait } from '@/domain/leads';
import type { FollowUp, FollowUpType, Lead, LeadStage } from '@/domain/types';
import { dateOfTs, diffDays, fmtDayMonth, fmtRelative, plural } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { fmtClock } from '@/lib/when';
import { Pill, type ComboOption, type PillTone } from '@/ui';

export const TYPE_LABEL: Record<FollowUpType, string> = { call: 'Call', whatsapp: 'WhatsApp', meeting: 'Meeting', email: 'Email' };
export const TYPE_ICON: Record<FollowUpType, LucideIcon> = { call: Phone, whatsapp: MessageCircle, meeting: Users, email: Mail };
export const SCORE_LABEL: Record<Lead['score'], string> = { hot: 'Hot', warm: 'Warm', cold: 'Cold' };
export const SCORE_TONE: Record<Lead['score'], PillTone> = { hot: 'bad', warm: 'warn', cold: 'sky' };

export function StagePill({ stage }: { stage: LeadStage | undefined }) {
  if (!stage) return <Pill>No stage</Pill>;
  return <Pill tone={stage.tone}>{stage.name}</Pill>;
}

/** "Today, 4:00 PM" · "Overdue · 16 Nov" · "Tomorrow, 11:00 AM" · "Fri 20 Nov" */
export function followWhen(f: FollowUp, v: View): { text: string; tone: 'bad' | 'warn' | 'none'; icon?: LucideIcon } {
  const day = dateOfTs(f.dueAt, v.tz);
  const time = fmtClock(f.dueAt, v.tz);
  if (day < v.today) return { text: `Overdue · ${fmtDayMonth(day)}`, tone: 'bad', icon: TriangleAlert };
  if (day === v.today) return { text: `Today, ${time}`, tone: 'warn', icon: Clock };
  if (diffDays(day, v.today) === 1) return { text: `Tomorrow, ${time}`, tone: 'none' };
  return { text: fmtRelative(day, v.today), tone: 'none' };
}

/** The "Next follow-up" cell of a lead row. */
export function NextFollowUp({ info, v }: { info: LeadInfo; v: View }) {
  if (info.lead.clientId) return <span className="text-ink3">Now a client</span>;
  if (info.stage?.type === 'won') return <span className="text-ink3">Won</span>;
  if (info.stage?.type === 'lost') return <span className="text-ink3">Closed</span>;
  if (!info.next) return <span className="text-ink3">Not set</span>;
  const w = followWhen(info.next, v);
  if (w.tone === 'none') return <span>{w.text}</span>;
  return (
    <Pill tone={w.tone} icon={w.icon}>
      {w.text}
    </Pill>
  );
}

/**
 * The wait for a first answer, shown only while it is still running. `compact` is the clock and the
 * time alone, for a table cell that also has to hold the name.
 */
export function WaitingPill({ info, limitMin, compact }: { info: LeadInfo; limitMin: number; compact?: boolean }) {
  if (!info.waiting) return null;
  const wait = fmtWait(info.waiting.minutes);
  const full = info.waiting.breached ? `Waiting ${wait}` : `New · ${wait}`;
  const about = `Waiting ${wait} for a first answer. The limit is ${limitMin} minutes.`;
  return (
    <Pill tone={info.waiting.breached ? 'bad' : 'warn'} icon={CalendarClock} title={about} aria-label={compact ? about : undefined}>
      {compact ? wait : full}
    </Pill>
  );
}

/** "₹35,000 / mo" or "₹1,20,000 once". Render only where `leads.value` is held. */
export function LeadValue({ lead }: { lead: Lead }) {
  if (!lead.value) return <span className="text-ink3">Not set</span>;
  return (
    <span className="num whitespace-nowrap">
      <b className="font-semibold">{fmtMoney(lead.value, lead.currency)}</b>
      <span className="text-ink3">{lead.billing === 'monthly' ? ' / mo' : ' once'}</span>
    </span>
  );
}

/** Whoever can own a lead: active people, with the lead roles' own first. */
export function ownerOptions(v: View, opts: { me?: boolean; none?: boolean } = {}): ComboOption[] {
  const people = v.activeMembers
    .map((m) => ({ m, role: v.role(m.roleId) }))
    // Sales first, then everyone else who can work leads.
    .sort((a, b) => Number(b.m.desk === 'Sales') - Number(a.m.desk === 'Sales') || v.name(a.m.userId).localeCompare(v.name(b.m.userId)))
    .map(({ m, role }) => ({ value: m.userId, label: v.name(m.userId), sub: m.title || role?.name, tone: v.user(m.userId)?.tone, avatar: true }));
  return [...(opts.me ? [{ value: 'me', label: 'Me' }] : []), ...(opts.none ? [{ value: 'none', label: 'Unassigned' }] : []), ...people];
}

export function countLabel(n: number, noun: string): string {
  return plural(n, noun);
}
