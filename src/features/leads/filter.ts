/**
 * The lead list's filters. Pure: the page, the pipeline, the CSV export and the sidebar's
 * favourite-view counts all go through `filterLeads`, so they can never disagree.
 *
 * URL keys: `stage` (a lead stage id) · `q` · `source` · `service` · `owner` (userIds,
 * `me`, `none`) · `score` · `preset` or `from`/`to` (created) · `waiting=1` (no first
 * answer yet) · `follow` (`none` | `overdue` | `today`) · `archived=1` · `sort`.
 */
import type { View } from '@/data';
import { leadInfo, type LeadInfo } from '@/data/select';
import { inFollowTab } from '@/domain/leads';
import type { FollowUp, ID, Lead, TS } from '@/domain/types';
import { dateOfTs, presetRange, type DateRange, type RangePreset } from '@/lib/dates';
import { groupBy, matches } from '@/lib/util';
import type { ViewCounter } from '@/shell/views';

export type LeadSort = 'newest' | 'oldest' | 'follow' | 'value' | 'name';
export const SORT_LABEL: Record<LeadSort, string> = { newest: 'Newest first', oldest: 'Oldest first', follow: 'Next follow-up', value: 'Highest value', name: 'Name' };

const PRESETS: RangePreset[] = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'last_30', 'this_year'];

export interface LeadFilters {
  stage: string;
  q: string;
  source: string[];
  service: string[];
  owner: string[];
  score: string[];
  /** When the lead came in. Null means any time. */
  created: (DateRange & { preset?: RangePreset }) | null;
  waiting: boolean;
  follow: '' | 'none' | 'overdue' | 'today';
  archived: boolean;
  sort: LeadSort;
}

const list = (p: URLSearchParams, key: string) => (p.get(key) ?? '').split(',').filter(Boolean);

export function readFilters(p: URLSearchParams, today: string): LeadFilters {
  const preset = p.get('preset') as RangePreset | null;
  const from = p.get('from');
  const to = p.get('to');
  let created: LeadFilters['created'] = null;
  if (preset && PRESETS.includes(preset)) created = { ...presetRange(preset, today), preset };
  else if (from && to && from <= to) created = { from, to };
  const follow = p.get('follow');
  const sort = p.get('sort') as LeadSort | null;
  return {
    stage: p.get('stage') ?? '',
    q: (p.get('q') ?? '').trim(),
    source: list(p, 'source'),
    service: list(p, 'service'),
    owner: list(p, 'owner'),
    score: list(p, 'score'),
    created,
    waiting: p.get('waiting') === '1',
    follow: follow === 'none' || follow === 'overdue' || follow === 'today' ? follow : '',
    archived: p.get('archived') === '1',
    sort: sort && sort in SORT_LABEL ? sort : 'newest',
  };
}

function ownerMatches(lead: Lead, owners: string[], me: ID): boolean {
  if (owners.length === 0) return true;
  return owners.some((o) => (o === 'me' ? lead.ownerId === me : o === 'none' ? lead.ownerId == null : lead.ownerId === o));
}

export function followUpsByLead(v: View): Map<ID, FollowUp[]> {
  return groupBy(v.followUps, (f) => f.leadId);
}

/** Every filter except the stage: what the stage tabs count over. */
export function matchLeads(v: View, f: LeadFilters, now: TS): LeadInfo[] {
  const byLead = followUpsByLead(v);
  const digits = f.q.replace(/\D/g, '');
  const out: LeadInfo[] = [];
  for (const lead of v.leads) {
    if (!!lead.archivedAt !== f.archived) continue;
    if (f.source.length && !(lead.sourceId && f.source.includes(lead.sourceId))) continue;
    if (f.service.length && !lead.serviceIds.some((s) => f.service.includes(s))) continue;
    if (!ownerMatches(lead, f.owner, v.me)) continue;
    if (f.score.length && !f.score.includes(lead.score)) continue;
    if (f.created) {
      const day = dateOfTs(lead.createdAt, v.tz);
      if (day < f.created.from || day > f.created.to) continue;
    }
    if (f.q && !(matches(lead.name, f.q) || matches(lead.company, f.q) || matches(lead.email, f.q) || (digits.length >= 3 && lead.phone.includes(digits)))) continue;
    const info = leadInfo(v, lead, now, byLead);
    if (f.waiting && !info.waiting) continue;
    if (f.follow) {
      const open = info.stage?.type === 'open';
      if (f.follow === 'none' && !(open && !info.next)) continue;
      if (f.follow === 'overdue' && !(info.next && inFollowTab(info.next, 'overdue', v.today, v.tz))) continue;
      if (f.follow === 'today' && !(info.next && dateOfTs(info.next.dueAt, v.tz) === v.today)) continue;
    }
    out.push(info);
  }
  return out;
}

export function sortLeads(rows: LeadInfo[], sort: LeadSort): LeadInfo[] {
  const by: Record<LeadSort, (a: LeadInfo, b: LeadInfo) => number> = {
    newest: (a, b) => b.lead.createdAt.localeCompare(a.lead.createdAt),
    oldest: (a, b) => a.lead.createdAt.localeCompare(b.lead.createdAt),
    // Leads with something to do come first, soonest at the top; the rest keep their newest-first order.
    follow: (a, b) => (a.next ? a.next.dueAt : '9').localeCompare(b.next ? b.next.dueAt : '9') || b.lead.createdAt.localeCompare(a.lead.createdAt),
    value: (a, b) => b.valueBase - a.valueBase || b.lead.createdAt.localeCompare(a.lead.createdAt),
    name: (a, b) => a.lead.name.localeCompare(b.lead.name),
  };
  return [...rows].sort(by[sort]);
}

/** The rows the list shows for a query string. */
export function filterLeads(v: View, params: URLSearchParams, now: TS): LeadInfo[] {
  const f = readFilters(params, v.today);
  const rows = matchLeads(v, f, now);
  return sortLeads(f.stage ? rows.filter((r) => r.lead.stageId === f.stage) : rows, f.sort);
}

export const FOLLOW_TABS = ['overdue', 'today', 'tomorrow', 'week', 'month'] as const;
export type FollowTab = (typeof FOLLOW_TABS)[number];
export const FOLLOW_TAB_LABEL: Record<FollowTab, string> = { overdue: 'Overdue', today: 'Today', tomorrow: 'Tomorrow', week: 'This week', month: 'This month' };

/** The follow-ups a tab shows, for the owners and types chosen. Only follow-ups of leads this person can see. */
export function filterFollowUps(v: View, tab: FollowTab, owners: string[], types: string[]): FollowUp[] {
  const visible = new Set(v.leads.filter((l) => !l.archivedAt).map((l) => l.id));
  return v.followUps
    .filter((f) => visible.has(f.leadId) && inFollowTab(f, tab, v.today, v.tz))
    .filter((f) => owners.length === 0 || owners.some((o) => (o === 'me' ? f.ownerId === v.me : o === 'none' ? f.ownerId == null : f.ownerId === o)))
    .filter((f) => types.length === 0 || types.includes(f.type))
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}

export const counters: Record<string, ViewCounter> = {
  '/leads': (v, params, now) => filterLeads(v, params, now).length,
  '/leads/pipeline': (v, params, now) => filterLeads(v, params, now).filter((r) => r.stage?.type === 'open').length,
  // A saved follow-ups view counts what is still to do in its tab.
  '/leads/follow-ups/*': (v, params, _now, path) => {
    const tab = path.split('/')[3] as FollowTab | undefined;
    return filterFollowUps(v, tab && FOLLOW_TABS.includes(tab) ? tab : 'today', (params.get('owner') ?? '').split(',').filter(Boolean), (params.get('type') ?? '').split(',').filter(Boolean)).filter((f) => !f.doneAt).length;
  },
  '/leads/follow-ups': (v, params) => filterFollowUps(v, 'today', (params.get('owner') ?? '').split(',').filter(Boolean), (params.get('type') ?? '').split(',').filter(Boolean)).filter((f) => !f.doneAt).length,
};
