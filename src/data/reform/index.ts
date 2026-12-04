/**
 * What the app starts with: Reform Media's own workspace, and nothing invented in it.
 *
 * It holds the team (`team.ts`), the clients and what each is owed a month (`clients.ts`),
 * and the settings a workspace needs to run at all: roles, boards and their stages, the
 * lead pipeline, a shift, leave types and the fixed public holidays, and a few favourite
 * views of the work (what is overdue, coming up, still not done, pending from last month,
 * and each client's tasks), shared with everyone. There are no leads,
 * quotations, invoices, receipts, expenses, shoots, press features, candidates, leave or
 * attendance in it, because the documents it is built from hold none. The first time the
 * app starts, the monthly job creates this month's tasks from the plans, as it would for
 * any workspace.
 *
 * The invented demo sample (`../seed`) is what the tests run against. The app loads it only
 * when it is built with `VITE_SAMPLE=demo`.
 */
import { addMonths, monthEnd, monthStart, parts, yearStartFor, type ISODate, type TS } from '@/lib/dates';
import { normalizePermissions, ROLE_TEMPLATES } from '@/domain/permissions';
import type { PlanLine, Tables, Tenant } from '@/domain/types';
import { slugify } from '@/lib/util';
import { defaultSettings } from '../defaults';
import { bid, BOARDS, EXPENSE_CATEGORIES, INDUSTRIES, LEAD_STAGES, LEAVE, LOST_REASONS, optId, roleId, SHIFT, sid, SOURCES, STAGES, toneAt, uid } from '../seed/config';
import { emptyTables, Kit } from '../seed/kit';
import { CLIENTS, ESTIMATE_MIN, ICON, SERVICES } from './clients';
import { BOARD_LEAD, OWNER, REFORM_ROLES, TEAM } from './team';

export const REFORM = {
  tenantId: 't_reform',
  ownerUserId: uid(OWNER.key),
  platformAdminUserId: 'u_platform',
} as const;

const TZ = 'Asia/Kolkata';

/** Public holidays that fall on the same date every year. The ones that move with the moon are HR's to add. */
const FIXED_HOLIDAYS: Array<[string, string]> = [
  ['01-26', 'Republic Day'],
  ['05-01', 'May Day'],
  ['08-15', 'Independence Day'],
  ['10-02', 'Gandhi Jayanti'],
  ['12-25', 'Christmas'],
];

export const reformClientId = (key: string): string => `c_${key}`;

export function buildReform(today: ISODate, now: TS): Tables {
  const T = emptyTables();
  const k = new Kit(T, REFORM.tenantId, TZ, today, now);
  const monthOne = monthStart(k.M0);
  const setUpAt = k.past(monthOne, '09:00');

  // ---------- the workspace
  const tenant: Tenant = {
    id: k.tenantId,
    slug: 'reform-media',
    name: 'Reform Media',
    legalName: 'Reform Media',
    wordmark: ['REFORM', 'MEDIA'],
    logoUrl: '/brand/reform-logo.png',
    brand: { action: '#E71C49', ink: '#261723', here: '#FAE100', focus: '#471E60', soft: '#A2A2FC' },
    timezone: TZ,
    country: 'India',
    stateCode: '32',
    // Not known yet, so left empty for Reform to fill in under Settings: GSTIN, phone, email, bank details, exchange rates.
    gstin: null,
    address: 'HiLITE Business Park, Phase 2, Kozhikode, Kerala, India',
    phone: '',
    email: '',
    website: 'reformmedia.co',
    baseCurrency: 'INR',
    currencies: ['INR', 'GBP', 'AED'],
    fxRates: {},
    settings: {
      ...defaultSettings('RM'),
      // Attendance starts the day the workspace does: nobody is absent on a day before it existed.
      attendanceFrom: today,
    },
    status: 'active',
    createdAt: setUpAt,
    sample: true,
  };
  T.tenants.push(tenant);

  // The standard roles, with Reform's own two listed where they belong: operations under the founder, HR & accounts beside HR.
  for (const tpl of ROLE_TEMPLATES) {
    T.roles.push({ id: roleId(tpl.key), ...k.r, name: tpl.name, description: tpl.description, system: tpl.system, permissions: normalizePermissions(tpl.permissions), position: T.roles.length });
    for (const r of REFORM_ROLES.filter((x) => x.after === tpl.key)) {
      T.roles.push({ id: roleId(r.key), ...k.r, name: r.name, description: r.description, system: null, permissions: normalizePermissions(r.permissions), position: T.roles.length });
    }
  }

  BOARDS.forEach((b, i) => {
    const lead = BOARD_LEAD[b.key];
    T.boards.push({ id: bid(b.key), ...k.r, name: b.name, slug: slugify(b.name), color: b.color, tint: b.tint, leadId: lead ? uid(lead) : null, position: i, archivedAt: null });
    STAGES[b.key].forEach(([name, kind, role, main, estimateMin], p) => {
      T.stages.push({ id: sid(b.key, name), ...k.r, boardId: bid(b.key), name, kind, role, main, estimateMin, position: p, archivedAt: null });
    });
  });

  LEAD_STAGES.forEach((s, i) => T.leadStages.push({ id: s.id, ...k.r, name: s.name, type: s.type, tone: s.tone, position: i, archivedAt: null }));
  SOURCES.forEach((name, i) => T.leadSources.push({ id: optId('src', name), ...k.r, name, position: i, archivedAt: null }));
  LOST_REASONS.forEach((name, i) => T.lostReasons.push({ id: optId('lr', name), ...k.r, name, position: i, archivedAt: null }));
  INDUSTRIES.forEach((name, i) => T.industries.push({ id: optId('ind', name), ...k.r, name, position: i, archivedAt: null }));
  EXPENSE_CATEGORIES.forEach((name, i) => T.expenseCategories.push({ id: optId('ec', name), ...k.r, name, position: i, archivedAt: null }));

  // The services the deliverables document names. No price is known for any of them.
  SERVICES.forEach((s, i) => T.services.push({ id: optId('svc', s.name), ...k.r, name: s.name, description: '', unit: 'month', rates: {}, sac: tenant.settings.billing.sac || null, boardId: bid(s.board), position: i, archivedAt: null }));

  const day = { start: '09:30', end: '18:30' };
  T.shifts.push({ id: SHIFT.day, ...k.r, name: 'Day shift', days: [null, day, day, day, day, day, { start: '09:30', end: '14:00' }], graceMin: 10, halfDayLateMin: 120, minFullMin: 420, isDefault: true, archivedAt: null });

  T.leaveTypes.push(
    { id: LEAVE.casual, ...k.r, name: 'Casual leave', code: 'CL', paid: true, allowance: 12, carryForwardMax: 0, allowHalfDay: true, prorate: true, tone: 'lav', position: 0, archivedAt: null },
    { id: LEAVE.sick, ...k.r, name: 'Sick leave', code: 'SL', paid: true, allowance: 12, carryForwardMax: 0, allowHalfDay: true, prorate: true, tone: 'blush', position: 1, archivedAt: null },
    { id: LEAVE.earned, ...k.r, name: 'Earned leave', code: 'EL', paid: true, allowance: 15, carryForwardMax: 10, allowHalfDay: false, prorate: true, tone: 'mint', position: 2, archivedAt: null },
    { id: LEAVE.comp, ...k.r, name: 'Comp off', code: 'CO', paid: true, allowance: 0, carryForwardMax: 0, allowHalfDay: true, prorate: false, tone: 'butter', position: 3, archivedAt: null },
    { id: LEAVE.lop, ...k.r, name: 'Loss of pay', code: 'LOP', paid: false, allowance: 0, carryForwardMax: 0, allowHalfDay: true, prorate: false, tone: 'peach', position: 4, archivedAt: null },
  );

  const until = monthEnd(addMonths(k.M0, 11));
  for (let y = parts(monthOne).y; y <= parts(until).y; y++) {
    for (const [md, name] of FIXED_HOLIDAYS) {
      const date = `${y}-${md}`;
      if (date >= monthOne && date <= until) T.holidays.push({ id: `hol_${date}`, ...k.r, date, name });
    }
  }
  T.holidays.sort((a, b) => (a.date < b.date ? -1 : 1));
  k.cal = {
    off: new Set(tenant.settings.capacity.map((m, i) => (m <= 0 ? i : -1)).filter((i) => i >= 0)),
    holidays: new Set(T.holidays.map((h) => h.date)),
  };

  // ---------- the people
  T.users.push({ id: REFORM.platformAdminUserId, email: 'admin@platform.example', name: 'Platform admin', tone: 'sky', platformAdmin: true, createdAt: setUpAt, sample: true });
  // Nobody's joining date is known. The first day of the leave year gives each person the full year's
  // allowance, which HR then corrects for what was taken before; attendance does not start until `attendanceFrom`.
  const joinedOn = yearStartFor(today, tenant.settings.leaveYearStartMonth);
  [OWNER, ...TEAM].forEach((p) => {
    T.users.push({ id: uid(p.key), email: `${p.key}@reformmedia.example`, name: p.name, tone: p.tone, createdAt: setUpAt, sample: true });
    T.members.push({
      id: `m_${p.key}`,
      ...k.r,
      userId: uid(p.key),
      roleId: roleId(p.role),
      status: 'active',
      title: p.title,
      boardIds: p.boards.map(bid),
      desk: p.desk,
      managerId: p.mgr ? uid(p.mgr) : null,
      joinedOn,
      leftOn: null,
      shiftId: SHIFT.day,
      capacity: null,
      hr: { employeeCode: '', employment: p.employment ?? 'full_time', phone: '', dob: null, address: '', emergency: null, documents: [], salary: null },
    });
  });

  // ---------- the clients and what each is owed a month
  CLIENTS.forEach((c, i) => {
    const id = reformClientId(c.key);
    T.clients.push({
      id,
      ...k.r,
      name: c.name,
      industryId: null,
      city: '',
      country: tenant.country,
      tone: toneAt(i),
      contactName: '',
      contactPhone: '',
      contactEmail: '',
      accountManagerId: null,
      status: 'active',
      since: monthOne,
      leadId: null,
      currency: tenant.baseCurrency,
      gstin: null,
      stateCode: null,
      billingAddress: '',
      billsWithGst: true,
      driveUrl: null,
      createdAt: setUpAt,
      archivedAt: null,
    });
    T.retainers.push({
      id: `rt_${c.key}`,
      ...k.r,
      clientId: id,
      packageId: null,
      name: c.engagement,
      amount: 0,
      currency: tenant.baseCurrency,
      cycle: 'monthly',
      startOn: monthOne,
      endOn: monthEnd(addMonths(k.M0, 11)),
      billingDay: 1,
      hoursPerMonth: null,
      status: 'active',
      endedOn: null,
      pauses: [],
      renewals: [],
      createdAt: setUpAt,
    });
    const lines: PlanLine[] = c.lines.map((l) => ({
      key: `pl_${c.key}_${l.key}`,
      name: l.name,
      description: l.description ?? '',
      boardId: bid(l.board),
      type: l.type,
      count: l.count,
      rhythm: { kind: 'anytime' },
      ownerId: null,
      reviewerId: null,
      copyId: null,
      estimateMin: ESTIMATE_MIN[l.board] ?? 60,
      platforms: l.platforms ?? [],
      icon: ICON[l.board] ?? 'image',
    }));
    T.planVersions.push({ id: `pv_${c.key}_1`, ...k.r, clientId: id, effectiveMonth: k.M0, lines, repeats: true, note: c.note ?? '', createdAt: setUpAt, createdBy: null });
    T.clientNotes.push({ id: `cn_${c.key}_services`, ...k.r, clientId: id, body: `Services: ${c.services.join(' · ')}`, authorId: null, at: setUpAt, pinned: true });
  });

  // ---------- the favourite views everyone starts with: the work that needs a look, then each client's work
  const view = (key: string, name: string, query: string, color: string) =>
    T.savedViews.push({ id: `sv_${key}`, ...k.r, ownerId: REFORM.ownerUserId, name, path: '/projects', query, color, visibility: 'everyone', pinned: true, showCount: true, position: T.savedViews.length + 1, createdAt: setUpAt });
  view('overdue', 'Overdue', 'state=late', '#E71C49');
  view('soon', 'Coming up', 'state=soon', '#E0A100');
  view('open', 'Still not done', 'state=open', '#3B82C4');
  view('pending', 'Pending from last month', 'state=pending', '#6F5BE8');
  for (const c of CLIENTS) view(`client_${c.key}`, c.name, `client=${reformClientId(c.key)}`, '#12A594');

  return T;
}
