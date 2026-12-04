/**
 * Reform Media's sample clients, their retainers and their deliverable plans.
 *
 * The fourteen are chosen so that every month situation has a client to show it:
 * steady work ahead, on pace and behind; a retainer that started mid-month; one paused;
 * one lapsed and not renewed; one about to end; one ended; one still onboarding; one
 * renewed; and a plan that changes from this month. `SITUATIONS` says which is which.
 */
import { addDays, addMonths, addMonthsToDate, dayInMonth, maxDate, monthEnd, monthKey, monthStart, type ISODate } from '@/lib/dates';
import type { Currency } from '@/lib/money';
import { onOrAfter, onOrBefore } from '@/domain/plans';
import type { Client, ID, PlanLine, Retainer, Rhythm, Tone } from '@/domain/types';
import { bid, optId, pkgId, uid, type BoardKey } from './config';
import { sharonLeftOn } from './people';
import { pad, type Kit } from './kit';

interface LineSpec {
  s: string;
  name: string;
  type: string;
  board: BoardKey;
  count: number;
  rhythm: Rhythm;
  owner: string | null;
  reviewer: string | null;
  copy: string | null;
  est: number;
  platforms: string[];
  icon: string;
}

const W: Rhythm = { kind: 'weekly' };
const WC: Rhythm = { kind: 'with_creative' };
const ANY: Rhythm = { kind: 'anytime' };
const by = (day: number): Rhythm => ({ kind: 'by_day', day });
const on = (day: number): Rhythm => ({ kind: 'on_day', day });

const posters = (count: number, owner: string | null, reviewer: string | null): LineSpec => ({ s: 'posters', name: 'Posters', type: 'Poster', board: 'posters', count, rhythm: W, owner, reviewer, copy: null, est: 90, platforms: ['IG', 'FB'], icon: 'image' });
const reels = (count: number, owner: string | null, reviewer: string | null): LineSpec => ({ s: 'reels', name: 'Reels', type: 'Reel', board: 'video', count, rhythm: W, owner, reviewer, copy: 'hiba', est: 180, platforms: ['IG', 'YT'], icon: 'video' });
const posts = (count: number, owner: string | null, reviewer: string | null): LineSpec => ({ s: 'posts', name: 'Social posts', type: 'Post', board: 'social', count, rhythm: WC, owner, reviewer, copy: 'hiba', est: 30, platforms: ['IG', 'FB'], icon: 'send' });
const line = (s: string, name: string, type: string, board: BoardKey, count: number, rhythm: Rhythm, owner: string | null, reviewer: string | null, est: number, icon: string): LineSpec => ({ s, name, type, board, count, rhythm, owner, reviewer, copy: null, est, platforms: [], icon });

interface ClientSpec {
  key: string;
  name: string;
  industry: string;
  city: string;
  country: string;
  state: string | null;
  tone: Tone;
  contact: string;
  am: string;
  status: Client['status'];
  currency: Currency;
  gst: boolean;
  amount: number;
  billingDay: number;
  pkg: string | null;
  /** Months before this one the retainer began, for the ones with no story of their own. */
  startBack: number;
  lines: LineSpec[];
}

export const CLIENTS: ClientSpec[] = [
  {
    key: 'zay', name: 'Zaytoon Bakes', industry: 'Food & bakery', city: 'Kozhikode', country: 'India', state: '32', tone: 'butter', contact: 'Fathima Rasheed', am: 'nihal', status: 'active', currency: 'INR', gst: true, amount: 45000, billingDay: 1, pkg: 'growth', startBack: 8,
    lines: [posters(8, 'anjali', 'sneha'), reels(4, 'dev', 'vishnu'), posts(12, 'fida', 'faris'), line('report', 'Monthly report', 'Report', 'strategy', 1, on(28), 'joel', 'aisha', 90, 'chart')],
  },
  {
    key: 'kad', name: 'Kadavu Resorts', industry: 'Hospitality', city: 'Wayanad', country: 'India', state: '32', tone: 'mint', contact: 'Hari Varghese', am: 'nihal', status: 'active', currency: 'INR', gst: true, amount: 60000, billingDay: 1, pkg: null, startBack: 5,
    lines: [posters(6, 'liya', 'sneha'), reels(6, 'dev', 'vishnu'), posts(10, 'faris', 'nihal'), line('blogs', 'Blog articles', 'Article', 'web', 2, by(20), 'arjun', 'joel', 150, 'search')],
  },
  {
    key: 'tid', name: 'Tidal Fitness', industry: 'Fitness', city: 'Bengaluru', country: 'India', state: '29', tone: 'blush', contact: 'Jishnu Raj', am: 'nihal', status: 'active', currency: 'INR', gst: true, amount: 45000, billingDay: 1, pkg: null, startBack: 4,
    lines: [posters(8, 'anjali', 'sneha'), reels(4, 'amal', 'vishnu'), posts(6, 'fida', 'faris')],
  },
  {
    key: 'ory', name: 'Oryx Dental', industry: 'Healthcare', city: 'Kozhikode', country: 'India', state: '32', tone: 'sky', contact: 'Dr. Salma Ibrahim', am: 'nihal', status: 'active', currency: 'INR', gst: true, amount: 32000, billingDay: 5, pkg: null, startBack: 6,
    lines: [posters(6, 'liya', 'sneha'), posts(8, 'fida', 'faris'), line('seo', 'SEO report', 'SEO report', 'web', 1, by(25), 'arjun', 'joel', 180, 'search'), line('ads', 'Ads check', 'Ads check', 'web', 2, ANY, 'arjun', 'joel', 60, 'chart')],
  },
  {
    key: 'nor', name: 'Northgate Builders', industry: 'Real estate', city: 'Coimbatore', country: 'India', state: '33', tone: 'peach', contact: 'Jacob Mathew', am: 'tara', status: 'active', currency: 'INR', gst: true, amount: 55000, billingDay: 1, pkg: null, startBack: 0,
    // The walkthrough videos have no owner yet: they sit in the unassigned tray.
    lines: [posters(8, 'sneha', 'meera'), { ...reels(2, null, 'vishnu'), s: 'walkthroughs', name: 'Walkthrough videos', type: 'Walkthrough', est: 240 }, posts(8, 'faris', 'tara'), line('pr', 'PR feature', 'PR feature', 'pr', 1, ANY, 'irene', 'nandita', 120, 'news')],
  },
  {
    key: 'nil', name: 'Nila Jewels', industry: 'Jewellery', city: 'Thrissur', country: 'India', state: '32', tone: 'lilac', contact: 'Reshma Paul', am: 'tara', status: 'paused', currency: 'INR', gst: true, amount: 48000, billingDay: 1, pkg: null, startBack: 7,
    lines: [posters(8, 'liya', 'sneha'), reels(4, 'vishnu', 'meera'), posts(8, 'fida', 'faris')],
  },
  {
    key: 'map', name: 'Maple Kids', industry: 'Education', city: 'Kochi', country: 'India', state: '32', tone: 'lav', contact: 'Leena George', am: 'tara', status: 'active', currency: 'INR', gst: true, amount: 28000, billingDay: 1, pkg: 'starter', startBack: 6,
    lines: [posters(6, 'sharon', 'sneha'), posts(8, 'faris', 'tara'), line('newsletter', 'Parent newsletter', 'Newsletter', 'design', 1, on(6), 'sharon', 'meera', 120, 'brand')],
  },
  {
    key: 'urb', name: 'Urban Thread', industry: 'Fashion', city: 'Mumbai', country: 'India', state: '27', tone: 'peach', contact: 'Rohit Shenoy', am: 'tara', status: 'active', currency: 'INR', gst: true, amount: 65000, billingDay: 10, pkg: null, startBack: 5,
    lines: [reels(8, 'amal', 'vishnu'), posters(4, 'anjali', 'sneha'), posts(12, 'fida', 'faris')],
  },
  {
    key: 'lum', name: 'Lumen Eye Care', industry: 'Healthcare', city: 'Kannur', country: 'India', state: '32', tone: 'sky', contact: 'Thomas Kurian', am: 'kiran', status: 'ended', currency: 'INR', gst: true, amount: 30000, billingDay: 1, pkg: null, startBack: 7,
    lines: [posters(4, 'liya', 'sneha'), posts(6, 'fida', 'faris')],
  },
  {
    key: 'saf', name: 'Saffron Homes', industry: 'Interiors', city: 'Kochi', country: 'India', state: '32', tone: 'butter', contact: 'Meenakshi Pillai', am: 'tara', status: 'onboarding', currency: 'INR', gst: true, amount: 40000, billingDay: 1, pkg: null, startBack: -1,
    lines: [line('identity', 'Brand identity', 'Identity', 'design', 1, ANY, 'meera', 'aisha', 600, 'brand'), posters(6, 'anjali', 'sneha'), posts(8, 'fida', 'faris')],
  },
  {
    key: 'brew', name: 'Brew & Bean', industry: 'Café', city: 'Kozhikode', country: 'India', state: '32', tone: 'mint', contact: 'Nikhil Varma', am: 'nihal', status: 'active', currency: 'INR', gst: false, amount: 22000, billingDay: 5, pkg: null, startBack: 3,
    lines: [posters(4, 'sneha', 'meera'), reels(2, 'vishnu', 'meera'), posts(8, 'faris', 'nihal')],
  },
  {
    key: 'ver', name: 'Verve Motors', industry: 'Automotive', city: 'Kozhikode', country: 'India', state: '32', tone: 'blush', contact: 'Anand Krishnan', am: 'kiran', status: 'active', currency: 'INR', gst: true, amount: 95000, billingDay: 1, pkg: 'full', startBack: 5,
    lines: [reels(6, 'dev', 'vishnu'), posters(8, 'anjali', 'sneha'), posts(12, 'fida', 'faris'), line('pr', 'PR features', 'PR feature', 'pr', 2, ANY, 'adil', 'nandita', 120, 'news'), line('adsreport', 'Ads report', 'Ads report', 'web', 1, by(28), 'arjun', 'joel', 90, 'chart')],
  },
  {
    key: 'har', name: 'Harbour & Hale', industry: 'Hospitality', city: 'Bristol', country: 'United Kingdom', state: null, tone: 'sky', contact: 'Emma Whitfield', am: 'kiran', status: 'active', currency: 'GBP', gst: false, amount: 1400, billingDay: 1, pkg: null, startBack: 4,
    lines: [posters(6, 'liya', 'sneha'), reels(2, 'vishnu', 'meera'), posts(8, 'faris', 'kiran'), line('blogs', 'Blog articles', 'Article', 'web', 2, by(20), 'gokul', 'arjun', 150, 'search')],
  },
  {
    key: 'mar', name: 'Marsa Living', industry: 'Real estate', city: 'Dubai', country: 'United Arab Emirates', state: null, tone: 'lilac', contact: 'Khalid Al Mansoori', am: 'kiran', status: 'active', currency: 'AED', gst: false, amount: 9500, billingDay: 1, pkg: null, startBack: 0,
    lines: [posters(8, 'sneha', 'meera'), reels(4, 'amal', 'vishnu'), posts(10, 'fida', 'faris')],
  },
];

export const cid = (key: string): ID => `c_${pad(CLIENTS.findIndex((c) => c.key === key) + 1)}`;
export const clientKey = (id: ID): string => CLIENTS[Number(id.slice(2)) - 1]?.key ?? '';
export const lineKey = (client: string, s: string): ID => `pl_${client}_${s}`;

/** Which client shows which situation. The seed's report and its tests read this. */
export const SITUATIONS: Record<string, string> = {
  zay: 'Steady and on pace this month; plan changes from this month (posters 8 → 12, last month still shows 8); renewed once',
  kad: 'Behind this month once the month is a few days old (nobody can be behind in its first three days); last month has work finished late, work still open today and a task dropped this month; one task carried over from two months ago',
  tid: 'Ahead this month; last month complete; money on account from an overpayment',
  ory: 'On pace; last month has work cleared this month and one task dropped with a reason',
  nor: 'Retainer started mid-month last month (first month prorated); a plan line with no owner; client deducts TDS',
  nil: 'Paused: the pause covers part of this month, so the month owes a share',
  map: 'Lapsed at the end of last month and not renewed: no tasks this month, open work with no cover, a renewal to chase',
  urb: 'Ends on the last day of this month (inside the renewal reminder window); behind this month from about the 4th',
  lum: 'Ended two months ago (client status ended); last three invoices unpaid, in three ageing buckets',
  saf: 'Onboarding: a plan and a retainer that starts next month, nothing generated yet',
  brew: 'Small steady plan, ahead; billed without GST in the second invoice series',
  ver: 'Largest plan, on pace; last month has late and open work; an extra that was billed',
  har: 'UK client billed in GBP, no GST',
  mar: 'UAE client billed in AED, no GST; retainer started mid-month two months ago',
};

function retainerDates(k: Kit, c: ClientSpec): Pick<Retainer, 'startOn' | 'endOn' | 'status' | 'endedOn' | 'pauses' | 'renewals'> {
  const base = { status: 'active' as const, endedOn: null, pauses: [], renewals: [] };
  const start = monthStart(addMonths(k.M0, -c.startBack));
  const yearOn = (s: ISODate) => addDays(addMonthsToDate(s, 12), -1);
  switch (c.key) {
    case 'zay':
      return {
        ...base,
        startOn: start,
        endOn: monthEnd(addMonths(k.M0, 9)),
        renewals: [{ at: k.past(dayInMonth(addMonths(k.M0, -3), 20), '15:30'), by: uid('nihal'), previousEndOn: monthEnd(addMonths(k.M0, -3)), previousAmount: 40000 }],
      };
    case 'nor': {
      const s = onOrAfter(dayInMonth(k.M1, 14), k.cal);
      return { ...base, startOn: s, endOn: yearOn(s) };
    }
    case 'mar': {
      const s = onOrAfter(dayInMonth(k.M2, 14), k.cal);
      return { ...base, startOn: s, endOn: yearOn(s) };
    }
    case 'nil':
      return { ...base, startOn: start, endOn: monthEnd(addMonths(k.M0, 4)), pauses: [{ from: maxDate(monthStart(k.M0), addDays(k.today, -4)), to: addDays(k.today, 9), reason: 'Store renovation: the client asked to hold all work' }] };
    case 'map':
      return { ...base, startOn: start, endOn: monthEnd(k.M1) };
    case 'urb':
      return { ...base, startOn: start, endOn: monthEnd(k.M0) };
    case 'lum':
      return { ...base, startOn: start, endOn: monthEnd(addMonths(k.M0, 4)), status: 'ended', endedOn: onOrBefore(dayInMonth(k.M2, 18), k.cal) };
    case 'saf': {
      const s = monthStart(addMonths(k.M0, 1));
      return { ...base, startOn: s, endOn: monthEnd(addMonths(k.M0, 12)) };
    }
    default:
      return { ...base, startOn: start, endOn: monthEnd(addMonths(k.M0, 11 - c.startBack)) };
  }
}

const NOTES = [
  'Prefers WhatsApp over email. Replies fastest before 11 AM.',
  'Approvals go through the owner only; the store manager cannot sign off.',
  'Brand colours are strict: no gradients on the logo.',
  'Wants the month’s calendar shared by the 25th of the month before.',
  'Festival offers are decided late: keep one poster slot free every week.',
  'Shoots only on weekdays before noon.',
  'Send invoices to the accounts address as well as the contact.',
  'Likes to see two options for every reel hook.',
];

export function seedClients(k: Kit): void {
  const T = k.t;
  CLIENTS.forEach((c, i) => {
    const id = cid(c.key);
    const dates = retainerDates(k, c);
    const since = c.key === 'saf' ? dayInMonth(k.M1, 28) : dates.startOn;
    const am = uid(c.am);
    const phone = c.currency === 'GBP' ? `4470009000${pad(i + 1)}` : c.currency === 'AED' ? `9715000000${pad(i + 1)}` : `91900020${pad(i + 1, 4)}`;
    const slug = c.name.toLowerCase().replace(/[^a-z]+/g, '');
    T.clients.push({
      id,
      ...k.r,
      name: c.name,
      industryId: optId('ind', c.industry),
      city: c.city,
      country: c.country,
      tone: c.tone,
      contactName: c.contact,
      contactPhone: phone,
      contactEmail: `${c.contact.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')}@${slug}.example`,
      accountManagerId: am,
      status: c.status,
      since,
      leadId: null,
      currency: c.currency,
      gstin: c.gst && c.state ? `${c.state}SAMPL${pad(i + 1, 4)}S1Z${(i + 1) % 10}` : null,
      stateCode: c.state,
      billingAddress: `${c.name}, ${c.city}, ${c.country}`,
      billsWithGst: c.gst,
      driveUrl: `https://drive.example.com/clients/${slug}`,
      createdAt: k.past(addDays(since, -2), '12:30'),
      archivedAt: null,
    });

    T.retainers.push({
      id: `rt_${c.key}`,
      ...k.r,
      clientId: id,
      packageId: c.pkg ? pkgId(c.pkg) : null,
      name: c.pkg ? `${T.packages.find((p) => p.id === pkgId(c.pkg!))?.name ?? 'Monthly'} retainer` : 'Monthly retainer',
      amount: c.amount,
      currency: c.currency,
      cycle: 'monthly',
      billingDay: c.billingDay,
      hoursPerMonth: c.key === 'har' ? 40 : null,
      createdAt: k.past(addDays(dates.startOn, -3), '11:00'),
      ...dates,
    });

    const lines = (over: Partial<Record<string, Partial<LineSpec>>> = {}): PlanLine[] =>
      c.lines.map((l0) => {
        const l = { ...l0, ...(over[l0.s] ?? {}) };
        return {
          key: lineKey(c.key, l.s),
          name: l.name,
          description: '',
          boardId: bid(l.board),
          type: l.type,
          count: l.count,
          rhythm: l.rhythm,
          ownerId: l.owner ? uid(l.owner) : null,
          reviewerId: l.reviewer ? uid(l.reviewer) : null,
          copyId: l.copy ? uid(l.copy) : null,
          estimateMin: l.est,
          platforms: l.platforms,
          icon: l.icon,
        };
      });

    // Retainers and invoices go back to when each client signed. Deliverable plans start no earlier
    // than the first month the sample has tasks for: a plan with no tasks ever made would read as a
    // month in which nothing was delivered.
    const planFrom = monthKey(dates.startOn) < k.M2 ? k.M2 : monthKey(dates.startOn);
    const planSetOn = monthStart(planFrom) > dates.startOn ? monthStart(planFrom) : dates.startOn;
    T.planVersions.push({ id: `pv_${c.key}_1`, ...k.r, clientId: id, effectiveMonth: planFrom, lines: lines(), repeats: true, note: '', createdAt: k.past(addDays(planSetOn, -2), '16:00'), createdBy: am });
    if (c.key === 'zay') {
      T.planVersions.push({ id: 'pv_zay_2', ...k.r, clientId: id, effectiveMonth: k.M0, lines: lines({ posters: { count: 12 } }), repeats: true, note: 'Posters go from 8 to 12 a month for the festive season.', createdAt: k.past(onOrBefore(dayInMonth(k.M1, 24), k.cal), '16:10'), createdBy: am });
    }
    if (c.key === 'map') {
      T.planVersions.push({ id: 'pv_map_2', ...k.r, clientId: id, effectiveMonth: k.M0, lines: lines({ posters: { owner: 'liya' }, newsletter: { owner: 'liya' } }), repeats: true, note: 'Sharon’s lines move to Liya.', createdAt: k.past(sharonLeftOn(k), '17:30'), createdBy: am });
    }

    T.clientNotes.push({ id: k.id('cn'), ...k.r, clientId: id, body: NOTES[i % NOTES.length], authorId: am, at: k.past(addDays(since, 3), '10:40'), pinned: i % 3 === 0 });
    if (i % 2 === 0) T.clientNotes.push({ id: k.id('cn'), ...k.r, clientId: id, body: NOTES[(i + 3) % NOTES.length], authorId: uid('aisha'), at: k.past(addDays(since, 20), '17:05'), pinned: false });
    T.fileLinks.push({ id: k.id('fl'), ...k.r, clientId: id, taskId: null, name: 'Brand assets and references', url: `https://drive.example.com/clients/${slug}`, kind: 'drive', addedBy: am, at: k.past(addDays(since, 1), '11:15') });
  });
}
