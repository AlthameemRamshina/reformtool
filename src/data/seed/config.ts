/**
 * Reform Media's own setup: the tenant, its roles, boards and stages, lead stages, the
 * lists a form picks from, services, packages, shifts, leave types and holidays.
 */
import { addDays, addMonths, monthEnd, monthStart, parts, weekday, type ISODate } from '@/lib/dates';
import { slugify } from '@/lib/util';
import type { Currency } from '@/lib/money';
import { normalizePermissions, ROLE_TEMPLATES } from '@/domain/permissions';
import type { ID, PlanLine, Rhythm, StageKind, StepRole, Tenant, Tone } from '@/domain/types';
import type { Kit } from './kit';

export const BOARDS = [
  { key: 'design', name: 'Design', color: '#6F5BE8', tint: '#ECEAFF', lead: 'meera' },
  { key: 'social', name: 'Social media', color: '#D6409F', tint: '#FCE6F3', lead: 'faris' },
  { key: 'video', name: 'Video', color: '#E0A100', tint: '#FFF2C7', lead: 'vishnu' },
  { key: 'posters', name: 'Posters', color: '#12A594', tint: '#D7F4EF', lead: 'sneha' },
  { key: 'pr', name: 'PR', color: '#3E63DD', tint: '#E6EDFE', lead: 'nandita' },
  { key: 'web', name: 'Web & SEO', color: '#C2500C', tint: '#FFE8D7', lead: 'arjun' },
  { key: 'strategy', name: 'Strategy', color: '#5B6B7A', tint: '#E9EDF1', lead: 'joel' },
] as const;

export type BoardKey = (typeof BOARDS)[number]['key'];

export const bid = (key: BoardKey): ID => `b_${key}`;
export const sid = (board: BoardKey, name: string): ID => `st_${board}_${slugify(name).replace(/-/g, '_')}`;
export const uid = (key: string): ID => `u_${key}`;
export const roleId = (key: string): ID => `role_${key}`;


type StageDef = [name: string, kind: StageKind, role: StepRole, main: boolean, estimateMin: number];

export const STAGES: Record<BoardKey, StageDef[]> = {
  design: [
    ['Brief', 'todo', 'contact', false, 0],
    ['Designing', 'active', 'owner', true, 0],
    ['Internal review', 'review', 'reviewer', false, 20],
    ['Client approval', 'client', 'contact', false, 10],
    ['Final files', 'active', 'owner', false, 20],
    ['Done', 'done', 'owner', false, 0],
  ],
  social: [
    ['To do', 'todo', 'owner', false, 0],
    ['Copy', 'active', 'copy', false, 20],
    ['Creative', 'active', 'owner', true, 0],
    ['Internal review', 'review', 'reviewer', false, 10],
    ['Client approval', 'client', 'contact', false, 10],
    ['Scheduled', 'scheduled', 'owner', false, 0],
    ['Published', 'done', 'owner', false, 0],
  ],
  video: [
    ['Brief', 'todo', 'contact', false, 0],
    ['Script', 'active', 'copy', false, 45],
    ['Shoot', 'active', 'owner', false, 90],
    ['Editing', 'active', 'owner', true, 0],
    ['Internal review', 'review', 'reviewer', false, 20],
    ['Client approval', 'client', 'contact', false, 10],
    ['Done', 'done', 'owner', false, 0],
  ],
  posters: [
    ['Brief', 'todo', 'contact', false, 0],
    ['Designing', 'active', 'owner', true, 0],
    ['Internal review', 'review', 'reviewer', false, 15],
    ['Client approval', 'client', 'contact', false, 10],
    ['Done', 'done', 'owner', false, 0],
  ],
  pr: [
    ['To pitch', 'todo', 'owner', false, 0],
    ['Pitch drafted', 'active', 'owner', true, 0],
    ['Pitched', 'active', 'owner', false, 15],
    ['Follow-up', 'active', 'owner', false, 20],
    ['Published', 'done', 'owner', false, 0],
  ],
  web: [
    ['To do', 'todo', 'owner', false, 0],
    ['In progress', 'active', 'owner', true, 0],
    ['Internal review', 'review', 'reviewer', false, 20],
    ['Client approval', 'client', 'contact', false, 10],
    ['Done', 'done', 'owner', false, 0],
  ],
  strategy: [
    ['To do', 'todo', 'owner', false, 0],
    ['In progress', 'active', 'owner', true, 0],
    ['Review', 'review', 'reviewer', false, 30],
    ['Done', 'done', 'owner', false, 0],
  ],
};

export const LEAD_STAGES = [
  { id: 'ls_new', name: 'New', type: 'open', tone: 'info' },
  { id: 'ls_discovery', name: 'Discovery call', type: 'open', tone: 'sky' },
  { id: 'ls_proposal', name: 'Proposal sent', type: 'open', tone: 'pur' },
  { id: 'ls_negotiation', name: 'Negotiation', type: 'open', tone: 'warn' },
  { id: 'ls_won', name: 'Won', type: 'won', tone: 'ok' },
  { id: 'ls_lost', name: 'Lost', type: 'lost', tone: 'neutral' },
] as const;

export const SOURCES = ['Instagram', 'Website', 'Referral', 'Google Ads', 'WhatsApp', 'Walk-in', 'Meta Ads', 'Event'];
export const LOST_REASONS = ['Budget', 'Chose another agency', 'No response', 'Timing', 'Out of scope', 'Hired in-house'];
export const INDUSTRIES = ['Food & bakery', 'Hospitality', 'Healthcare', 'Real estate', 'Jewellery', 'Fitness', 'Education', 'Fashion', 'Interiors', 'Café', 'Automotive', 'Retail', 'Travel', 'Technology'];
export const EXPENSE_CATEGORIES = ['Travel', 'Shoot props', 'Equipment rental', 'Software', 'Printing', 'Food', 'Talent fee', 'Client ad spend', 'Miscellaneous'];

export const optId = (prefix: string, name: string): ID => `${prefix}_${slugify(name).replace(/-/g, '_')}`;

type Rates = Record<Currency, number>;
export const SERVICES: Array<{ key: string; name: string; description: string; unit: 'month' | 'item' | 'hour' | 'project'; rates: Rates; sac: string; board: BoardKey }> = [
  { key: 'social', name: 'Social media management', description: 'Calendar, posts and community for a month', unit: 'month', rates: { INR: 25000, GBP: 650, AED: 2800 }, sac: '998361', board: 'social' },
  { key: 'posters', name: 'Poster design', description: 'One poster, sized for feed and story', unit: 'item', rates: { INR: 1500, GBP: 40, AED: 170 }, sac: '998391', board: 'posters' },
  { key: 'reel', name: 'Reel production', description: 'Script, shoot and edit of one reel', unit: 'item', rates: { INR: 6000, GBP: 160, AED: 700 }, sac: '999612', board: 'video' },
  { key: 'brand', name: 'Brand identity', description: 'Logo, palette, type and a usage guide', unit: 'project', rates: { INR: 60000, GBP: 1500, AED: 6500 }, sac: '998391', board: 'design' },
  { key: 'shoot', name: 'Video shoot', description: 'A day of shooting with a two-person crew', unit: 'project', rates: { INR: 30000, GBP: 800, AED: 3400 }, sac: '999612', board: 'video' },
  { key: 'pr', name: 'PR feature', description: 'One placed feature in print or online', unit: 'item', rates: { INR: 15000, GBP: 400, AED: 1700 }, sac: '998361', board: 'pr' },
  { key: 'seo', name: 'SEO retainer', description: 'On-page work, a monthly report and two articles', unit: 'month', rates: { INR: 18000, GBP: 480, AED: 2000 }, sac: '998313', board: 'web' },
  { key: 'website', name: 'Website design and build', description: 'Up to eight pages on a CMS', unit: 'project', rates: { INR: 85000, GBP: 2200, AED: 9500 }, sac: '998314', board: 'web' },
  { key: 'ads', name: 'Performance ads management', description: 'Meta and Google ads, managed monthly', unit: 'month', rates: { INR: 15000, GBP: 400, AED: 1700 }, sac: '998361', board: 'web' },
  { key: 'strategy', name: 'Strategy workshop', description: 'A half-day session and a written plan', unit: 'project', rates: { INR: 35000, GBP: 900, AED: 3800 }, sac: '998311', board: 'strategy' },
  { key: 'photo', name: 'Photography', description: 'Product or space photography, by the hour', unit: 'hour', rates: { INR: 2500, GBP: 65, AED: 280 }, sac: '998381', board: 'video' },
];
export const svcId = (key: string): ID => `svc_${key}`;

type PackageLine = Omit<PlanLine, 'key' | 'ownerId' | 'reviewerId' | 'copyId'>;
const pline = (name: string, type: string, board: BoardKey, count: number, rhythm: Rhythm, estimateMin: number, platforms: string[], icon: string, description = ''): PackageLine => ({
  name,
  description,
  boardId: bid(board),
  type,
  count,
  rhythm,
  estimateMin,
  platforms,
  icon,
});

const WEEKLY: Rhythm = { kind: 'weekly' };
const WITH: Rhythm = { kind: 'with_creative' };
const ANY: Rhythm = { kind: 'anytime' };

export const PACKAGES: Array<{ key: string; name: string; description: string; cycle: 'monthly' | 'one_time'; prices: Partial<Rates>; lines: PackageLine[] }> = [
  {
    key: 'starter',
    name: 'Starter Social',
    description: 'A steady feed for one brand: posters and the posts that carry them.',
    cycle: 'monthly',
    prices: { INR: 25000, GBP: 650, AED: 2800 },
    lines: [pline('Posters', 'Poster', 'posters', 8, WEEKLY, 90, ['IG', 'FB'], 'image'), pline('Posts', 'Post', 'social', 8, WITH, 30, ['IG', 'FB'], 'send')],
  },
  {
    key: 'growth',
    name: 'Growth',
    description: 'Posters, reels and a monthly report.',
    cycle: 'monthly',
    prices: { INR: 45000, GBP: 1200, AED: 5000 },
    lines: [
      pline('Posters', 'Poster', 'posters', 12, WEEKLY, 90, ['IG', 'FB'], 'image'),
      pline('Reels', 'Reel', 'video', 4, WEEKLY, 180, ['IG', 'YT'], 'video'),
      pline('Posts', 'Post', 'social', 16, WITH, 30, ['IG', 'FB'], 'send'),
      pline('Monthly report', 'Report', 'strategy', 1, { kind: 'on_day', day: 28 }, 90, [], 'chart'),
    ],
  },
  {
    key: 'full',
    name: 'Full Stack',
    description: 'Everything on the feed, two press features and search.',
    cycle: 'monthly',
    prices: { INR: 85000, GBP: 2200, AED: 9500 },
    lines: [
      pline('Posters', 'Poster', 'posters', 16, WEEKLY, 90, ['IG', 'FB'], 'image'),
      pline('Reels', 'Reel', 'video', 8, WEEKLY, 180, ['IG', 'YT'], 'video'),
      pline('Posts', 'Post', 'social', 24, WITH, 30, ['IG', 'FB', 'LI'], 'send'),
      pline('PR features', 'PR feature', 'pr', 2, ANY, 120, [], 'news'),
      pline('SEO report', 'SEO report', 'web', 1, { kind: 'by_day', day: 25 }, 180, [], 'search'),
    ],
  },
  {
    key: 'launch',
    name: 'Launch Kit',
    description: 'A one-time set for a new brand: identity, six posters and a launch film.',
    cycle: 'one_time',
    prices: { INR: 60000, GBP: 1500, AED: 6500 },
    lines: [
      pline('Brand identity', 'Identity', 'design', 1, ANY, 600, [], 'brand'),
      pline('Launch posters', 'Poster', 'posters', 6, ANY, 90, ['IG', 'FB'], 'image'),
      pline('Launch film', 'Film', 'video', 1, ANY, 360, ['IG', 'YT'], 'video'),
    ],
  },
];
export const pkgId = (key: string): ID => `pkg_${key}`;

export const LEAVE = { casual: 'lt_casual', sick: 'lt_sick', earned: 'lt_earned', lop: 'lt_lop', comp: 'lt_comp' } as const;
export const SHIFT = { day: 'sh_day', late: 'sh_late' } as const;

/** Fixed-date public holidays, and a few that move. Sample dates: HR keeps the real list in settings. */
const FIXED: Array<[string, string]> = [
  ['01-26', 'Republic Day'],
  ['04-14', 'Vishu'],
  ['05-01', 'May Day'],
  ['08-15', 'Independence Day'],
  ['10-02', 'Gandhi Jayanti'],
  ['12-25', 'Christmas'],
];
const MOVING: Array<[ISODate, string]> = [
  ['2026-03-20', 'Eid al-Fitr'],
  ['2026-05-27', 'Eid al-Adha'],
  ['2026-08-26', 'Thiruvonam'],
  ['2026-10-20', 'Vijayadashami'],
  ['2027-03-10', 'Eid al-Fitr'],
  ['2027-05-17', 'Eid al-Adha'],
  ['2027-09-14', 'Thiruvonam'],
  ['2027-10-09', 'Vijayadashami'],
];

export function holidaysBetween(from: ISODate, to: ISODate): Array<{ date: ISODate; name: string }> {
  const out: Array<{ date: ISODate; name: string }> = [];
  for (let y = parts(from).y; y <= parts(to).y; y++) for (const [md, name] of FIXED) out.push({ date: `${y}-${md}`, name });
  for (const [date, name] of MOVING) out.push({ date, name });
  return out.filter((h) => h.date >= from && h.date <= to).sort((a, b) => (a.date < b.date ? -1 : 1));
}

const TONES: Tone[] = ['blush', 'butter', 'lav', 'mint', 'lilac', 'peach', 'sky'];
export const toneAt = (i: number): Tone => TONES[((i % TONES.length) + TONES.length) % TONES.length];

export function seedConfig(k: Kit): Tenant {
  const T = k.t;
  const tenant: Tenant = {
    id: k.tenantId,
    slug: 'reform-media',
    name: 'Reform Media',
    legalName: 'Reform Media',
    wordmark: ['REFORM', 'MEDIA'],
    logoUrl: '/brand/reform-logo.png',
    brand: { action: '#E71C49', ink: '#261723', here: '#FAE100', focus: '#471E60', soft: '#A2A2FC' },
    timezone: 'Asia/Kolkata',
    country: 'India',
    stateCode: '32',
    // Placeholders on purpose: the real GSTIN, phone and bank details are typed in under Settings.
    gstin: '32XXXXX0000X0Z0',
    address: 'Kozhikode, Kerala, India',
    phone: '910000000000',
    email: 'hello@reformmedia.example',
    website: 'reformmedia.example',
    baseCurrency: 'INR',
    currencies: ['INR', 'GBP', 'AED'],
    fxRates: { GBP: 106, AED: 23 },
    settings: {
      autoCreateMonth: true,
      prorateMonth: true,
      newLeadSlaMin: 15,
      renewalReminderDays: 30,
      leaveYearStartMonth: 1,
      fyStartMonth: 4,
      capacity: [0, 420, 420, 420, 420, 420, 240],
      latePenalty: { every: 3, lopDays: 0.5 },
      office: { label: 'Reform Media office (sample point)', lat: 11.2625, lng: 75.779, radiusM: 150 },
      billing: {
        gstRate: 18,
        sac: '998361',
        quotePrefix: 'RM-Q',
        gstInvoicePrefix: 'RM',
        nonGstInvoicePrefix: 'RM-X',
        dueDays: 15,
        validityDays: 15,
        terms: 'Payment is due within 15 days of the invoice date. Work beyond the agreed plan is quoted separately.',
        notes: 'Thank you for working with us.',
        // Shaped like the real thing and plainly not one: an invoice in the sample prints as a client would see it.
        bank: 'Reform Media\nSample Bank, Kozhikode\nA/c 0000 0000 0000 · IFSC SMPL0000000',
        signatory: 'Authorised signatory',
      },
      approvalLinkDays: 7,
    },
    status: 'active',
    createdAt: k.ts(monthStart(addMonths(k.M0, -9)), '10:00'),
    sample: true,
  };
  T.tenants.push(tenant);

  ROLE_TEMPLATES.forEach((tpl, i) => {
    T.roles.push({ id: roleId(tpl.key), ...k.r, name: tpl.name, description: tpl.description, system: tpl.system, permissions: normalizePermissions(tpl.permissions), position: i });
  });

  BOARDS.forEach((b, i) => {
    T.boards.push({ id: bid(b.key), ...k.r, name: b.name, slug: slugify(b.name), color: b.color, tint: b.tint, leadId: uid(b.lead), position: i, archivedAt: null });
    STAGES[b.key].forEach(([name, kind, role, main, estimateMin], p) => {
      T.stages.push({ id: sid(b.key, name), ...k.r, boardId: bid(b.key), name, kind, role, main, estimateMin, position: p, archivedAt: null });
    });
  });

  LEAD_STAGES.forEach((s, i) => T.leadStages.push({ id: s.id, ...k.r, name: s.name, type: s.type, tone: s.tone, position: i, archivedAt: null }));
  SOURCES.forEach((name, i) => T.leadSources.push({ id: optId('src', name), ...k.r, name, position: i, archivedAt: null }));
  LOST_REASONS.forEach((name, i) => T.lostReasons.push({ id: optId('lr', name), ...k.r, name, position: i, archivedAt: null }));
  INDUSTRIES.forEach((name, i) => T.industries.push({ id: optId('ind', name), ...k.r, name, position: i, archivedAt: null }));
  EXPENSE_CATEGORIES.forEach((name, i) => T.expenseCategories.push({ id: optId('ec', name), ...k.r, name, position: i, archivedAt: null }));

  SERVICES.forEach((s, i) => T.services.push({ id: svcId(s.key), ...k.r, name: s.name, description: s.description, unit: s.unit, rates: s.rates, sac: s.sac, boardId: bid(s.board), position: i, archivedAt: null }));
  PACKAGES.forEach((p, i) => T.packages.push({ id: pkgId(p.key), ...k.r, name: p.name, description: p.description, cycle: p.cycle, prices: p.prices, lines: p.lines, position: i, archivedAt: null }));

  const day = { start: '09:30', end: '18:30' };
  const late = { start: '12:00', end: '21:00' };
  T.shifts.push({ id: SHIFT.day, ...k.r, name: 'Day shift', days: [null, day, day, day, day, day, { start: '09:30', end: '14:00' }], graceMin: 10, halfDayLateMin: 120, minFullMin: 420, isDefault: true, archivedAt: null });
  T.shifts.push({ id: SHIFT.late, ...k.r, name: 'Late shift', days: [null, late, late, late, late, late, { start: '12:00', end: '16:30' }], graceMin: 10, halfDayLateMin: 120, minFullMin: 420, isDefault: false, archivedAt: null });

  const lt = (id: ID, name: string, code: string, paid: boolean, allowance: number, carryForwardMax: number, allowHalfDay: boolean, prorate: boolean, tone: Tone, position: number) =>
    T.leaveTypes.push({ id, ...k.r, name, code, paid, allowance, carryForwardMax, allowHalfDay, prorate, tone, position, archivedAt: null });
  lt(LEAVE.casual, 'Casual leave', 'CL', true, 12, 0, true, true, 'lav', 0);
  lt(LEAVE.sick, 'Sick leave', 'SL', true, 12, 0, true, true, 'blush', 1);
  lt(LEAVE.earned, 'Earned leave', 'EL', true, 15, 10, false, true, 'mint', 2);
  lt(LEAVE.comp, 'Comp off', 'CO', true, 0, 0, true, false, 'butter', 3);
  lt(LEAVE.lop, 'Loss of pay', 'LOP', false, 0, 0, true, false, 'peach', 4);

  // Holidays for the three months on screen and the two after.
  const from = monthStart(k.M2);
  const to = monthEnd(addMonths(k.M0, 2));
  const list = holidaysBetween(from, to);
  // Last month always has one weekday off, so the attendance grid shows what a holiday looks like.
  const inLastMonth = list.some((h) => h.date.startsWith(k.M1) && weekday(h.date) !== 0);
  if (!inLastMonth) {
    let d = monthStart(k.M1);
    while (weekday(d) !== 5) d = addDays(d, 1);
    list.push({ date: addDays(d, 7), name: "Founders' day (office closed)" });
  }
  list.sort((a, b) => (a.date < b.date ? -1 : 1));
  list.forEach((h) => T.holidays.push({ id: `hol_${h.date}`, ...k.r, date: h.date, name: h.name }));

  k.cal = {
    off: new Set(tenant.settings.capacity.map((m, i) => (m <= 0 ? i : -1)).filter((i) => i >= 0)),
    holidays: new Set(list.map((h) => h.date)),
  };
  return tenant;
}
