/**
 * Factories for unit tests: one row of each kind with sensible defaults.
 * Everything here is invented and belongs to no tenant.
 */
import { tsOf, type HHMM, type ISODate, type TS } from '@/lib/dates';
import { normalizePermissions, ROLE_TEMPLATES } from './permissions';
import type {
  Allocation,
  Attendance,
  Client,
  Expense,
  FollowUp,
  ID,
  Invoice,
  Lead,
  LeaveRequest,
  LeaveType,
  Member,
  PlanLine,
  PlanVersion,
  Receipt,
  Retainer,
  Role,
  Session,
  Shift,
  Shoot,
  Stage,
  StageKind,
  StepRole,
  Task,
  Tenant,
  User,
} from './types';

export const TZ = 'Asia/Kolkata';
export const TENANT = 't_test';

/** A moment on a date in the test timezone. */
export function at(date: ISODate, time: HHMM = '10:00'): TS {
  return tsOf(date, time, TZ);
}

let n = 0;
export function nid(prefix = 'x'): ID {
  n += 1;
  return `${prefix}_${n}`;
}

/** Small seeded generator, so a "random" mix is the same on every run. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mkTenant(p: Partial<Tenant> = {}): Tenant {
  return {
    id: TENANT,
    slug: 'test',
    name: 'Test Agency',
    legalName: 'Test Agency LLP',
    wordmark: ['TEST', 'AGENCY'],
    logoUrl: null,
    brand: { action: '#E71C49', ink: '#261723', here: '#FAE100', focus: '#471E60', soft: '#A2A2FC' },
    timezone: TZ,
    country: 'India',
    stateCode: '32',
    gstin: null,
    address: '',
    phone: '',
    email: '',
    website: '',
    baseCurrency: 'INR',
    currencies: ['INR', 'GBP', 'AED'],
    fxRates: { GBP: 105, AED: 22.5 },
    settings: {
      autoCreateMonth: true,
      prorateMonth: true,
      newLeadSlaMin: 15,
      renewalReminderDays: 30,
      leaveYearStartMonth: 1,
      fyStartMonth: 4,
      capacity: [0, 420, 420, 420, 420, 420, 240],
      latePenalty: { every: 3, lopDays: 0.5 },
      office: null,
      billing: { gstRate: 18, sac: '998361', quotePrefix: 'QT', gstInvoicePrefix: 'TA', nonGstInvoicePrefix: 'TAX', dueDays: 15, validityDays: 15, terms: '', notes: '', bank: '', signatory: '' },
      approvalLinkDays: 14,
    },
    status: 'active',
    createdAt: at('2026-01-01'),
    ...p,
  };
}

export function mkUser(id: ID, p: Partial<User> = {}): User {
  return { id, email: `${id}@example.test`, name: id, tone: 'lav', createdAt: at('2026-01-01'), ...p };
}

export function mkMember(userId: ID, p: Partial<Member> = {}): Member {
  return {
    id: `m_${userId}`,
    tenantId: TENANT,
    userId,
    roleId: 'r',
    status: 'active',
    title: '',
    boardIds: [],
    desk: null,
    managerId: null,
    joinedOn: '2026-01-01',
    leftOn: null,
    shiftId: null,
    capacity: null,
    hr: { employeeCode: '', employment: 'full_time', phone: '', dob: null, address: '', emergency: null, documents: [], salary: null },
    ...p,
  };
}

/** A role built from one of the starter templates, as the seed would store it. */
export function mkRole(templateKey: string, p: Partial<Role> = {}): Role {
  const t = ROLE_TEMPLATES.find((x) => x.key === templateKey);
  if (!t) throw new Error(`No role template "${templateKey}"`);
  return { id: `r_${templateKey}`, tenantId: TENANT, name: t.name, description: t.description, system: t.system, permissions: normalizePermissions(t.permissions), position: 0, ...p };
}

export function mkSession(userId: ID, templateKey: string, member: Partial<Member> = {}, tenant: Tenant = mkTenant()): Session {
  const role = mkRole(templateKey, { tenantId: tenant.id });
  return { user: mkUser(userId), tenant, member: mkMember(userId, { tenantId: tenant.id, roleId: role.id, ...member }), role };
}

export function mkStage(id: ID, kind: StageKind, position: number, p: Partial<Stage> = {}): Stage {
  const role: StepRole = kind === 'review' ? 'reviewer' : kind === 'client' ? 'contact' : 'owner';
  return { id, tenantId: TENANT, boardId: 'b_design', name: id, kind, role, main: false, estimateMin: 0, position, archivedAt: null, ...p };
}

/** To do → Designing (main) → Review → With client → Scheduled → Done. */
export function designStages(boardId: ID = 'b_design'): Stage[] {
  return [
    mkStage('s_todo', 'todo', 0, { boardId }),
    mkStage('s_work', 'active', 1, { boardId, main: true }),
    mkStage('s_review', 'review', 2, { boardId, estimateMin: 15 }),
    mkStage('s_client', 'client', 3, { boardId, estimateMin: 10 }),
    mkStage('s_sched', 'scheduled', 4, { boardId }),
    mkStage('s_done', 'done', 5, { boardId }),
  ];
}

export function kindOfIn(stages: Stage[]): (stageId: string) => StageKind | undefined {
  const m = new Map(stages.map((s) => [s.id, s.kind]));
  return (id) => m.get(id);
}

export function mkTask(p: Partial<Task> = {}): Task {
  const dueOn = p.dueOn ?? '2026-11-20';
  return {
    id: nid('tk'),
    tenantId: TENANT,
    title: 'Poster',
    description: '',
    clientId: 'c_a',
    boardId: 'b_design',
    stageId: 's_todo',
    type: 'Poster',
    origin: 'plan',
    workMonth: dueOn.slice(0, 7),
    planLineKey: null,
    seq: null,
    steps: [],
    helperIds: [],
    dueOn,
    dueTime: null,
    estimateMin: 90,
    priority: 'normal',
    platforms: [],
    publishAt: null,
    dependsOnId: null,
    checklist: [],
    changesRequested: false,
    extra: null,
    pr: null,
    dueMoves: 0,
    stageSince: at(`${dueOn.slice(0, 7)}-01`, '09:00'),
    createdAt: at(`${dueOn.slice(0, 7)}-01`, '09:00'),
    createdBy: null,
    completedAt: null,
    cancelledAt: null,
    cancelReason: '',
    ...p,
  };
}

/** The three working steps of the design board, with their people. */
export function steps3(owner: ID | null, reviewer: ID | null, contact: ID | null, plannedOn: [ISODate | null, ISODate | null, ISODate | null] = [null, null, null]): Task['steps'] {
  return [
    { stageId: 's_work', userId: owner, plannedOn: plannedOn[0], estimateMin: 90, doneAt: null },
    { stageId: 's_review', userId: reviewer, plannedOn: plannedOn[1], estimateMin: 15, doneAt: null },
    { stageId: 's_client', userId: contact, plannedOn: plannedOn[2], estimateMin: 10, doneAt: null },
  ];
}

export function mkClient(id: ID, p: Partial<Client> = {}): Client {
  return {
    id,
    tenantId: TENANT,
    name: id,
    industryId: null,
    city: '',
    country: 'India',
    tone: 'mint',
    contactName: '',
    contactPhone: '',
    contactEmail: '',
    accountManagerId: null,
    status: 'active',
    since: '2026-01-01',
    leadId: null,
    currency: 'INR',
    gstin: null,
    stateCode: '32',
    billingAddress: '',
    billsWithGst: true,
    driveUrl: null,
    createdAt: at('2026-01-01'),
    archivedAt: null,
    ...p,
  };
}

export function mkRetainer(p: Partial<Retainer> = {}): Retainer {
  return {
    id: nid('rt'),
    tenantId: TENANT,
    clientId: 'c_a',
    packageId: null,
    name: 'Retainer',
    amount: 50000,
    currency: 'INR',
    cycle: 'monthly',
    startOn: '2026-10-01',
    endOn: '2027-03-31',
    billingDay: 5,
    hoursPerMonth: null,
    status: 'active',
    endedOn: null,
    pauses: [],
    renewals: [],
    createdAt: at('2026-10-01'),
    ...p,
  };
}

export function mkLine(key: ID, p: Partial<PlanLine> = {}): PlanLine {
  return { key, name: 'Posters', description: '', boardId: 'b_design', type: 'Poster', count: 4, rhythm: { kind: 'weekly' }, ownerId: 'u_des', reviewerId: 'u_lead', copyId: null, estimateMin: 90, platforms: ['Instagram'], icon: 'image', ...p };
}

export function mkVersion(lines: PlanLine[], p: Partial<PlanVersion> = {}): PlanVersion {
  return { id: nid('pv'), tenantId: TENANT, clientId: 'c_a', effectiveMonth: '2026-10', lines, repeats: true, note: '', createdAt: at('2026-10-01'), createdBy: null, ...p };
}

export function mkLead(p: Partial<Lead> = {}): Lead {
  const createdAt = p.createdAt ?? at('2026-11-10');
  return {
    id: nid('ld'),
    tenantId: TENANT,
    name: 'Lead',
    company: '',
    phone: '919800000000',
    email: '',
    city: '',
    country: 'India',
    industryId: null,
    sourceId: null,
    stageId: 'ls_new',
    ownerId: null,
    serviceIds: [],
    packageId: null,
    value: 0,
    currency: 'INR',
    billing: 'monthly',
    score: 'warm',
    note: '',
    createdAt,
    createdBy: null,
    firstResponseAt: null,
    stageSince: createdAt,
    wonAt: null,
    lostAt: null,
    lostReasonId: null,
    lostNote: '',
    clientId: null,
    archivedAt: null,
    ...p,
  };
}

export function mkFollowUp(dueAt: TS, p: Partial<FollowUp> = {}): FollowUp {
  return { id: nid('fu'), tenantId: TENANT, leadId: 'ld', dueAt, type: 'call', note: '', ownerId: null, doneAt: null, doneBy: null, outcome: '', moved: 0, createdAt: dueAt, createdBy: null, ...p };
}

export function mkInvoice(p: Partial<Invoice> = {}): Invoice {
  return {
    id: nid('inv'),
    tenantId: TENANT,
    number: 'TA/26-27/001',
    series: 'gst',
    fy: '26-27',
    seq: 1,
    clientId: 'c_a',
    retainerId: null,
    period: null,
    origin: 'manual',
    quotationId: null,
    party: { name: '', company: '', address: '', phone: '', gstin: null, stateCode: '32', country: 'India' },
    currency: 'INR',
    fxRate: 1,
    items: [{ id: 'i1', serviceId: null, description: 'Work', quantity: 1, rate: 10000, kind: 'service', sac: null }],
    discount: { kind: 'none', value: 0 },
    gstMode: 'none',
    gstRate: 18,
    invoiceDate: '2026-11-20',
    dueDays: 15,
    dueDate: '2026-12-05',
    status: 'approved',
    approvedBy: null,
    approvedAt: at('2026-11-20'),
    cancelledAt: null,
    cancelReason: '',
    notes: '',
    terms: '',
    createdBy: null,
    createdAt: at('2026-11-20'),
    ...p,
  };
}

export function mkReceipt(p: Partial<Receipt> = {}): Receipt {
  return { id: nid('rc'), tenantId: TENANT, clientId: 'c_a', receivedOn: '2026-11-25', amount: 10000, currency: 'INR', fxRate: 1, method: 'bank', reference: '', note: '', recordedBy: null, at: at('2026-11-25'), ...p };
}

export function mkAllocation(receiptId: ID, invoiceId: ID, amount: number, tds = 0): Allocation {
  return { id: nid('al'), tenantId: TENANT, receiptId, invoiceId, amount, tds, appliedOn: '2026-11-25' };
}

export function mkExpense(submittedBy: ID, p: Partial<Expense> = {}): Expense {
  return { id: nid('ex'), tenantId: TENANT, spentOn: '2026-11-20', amount: 500, currency: 'INR', categoryId: null, clientId: null, shootId: null, payee: '', note: '', billUrl: null, submittedBy, status: 'submitted', decidedBy: null, decidedAt: null, decisionNote: '', at: at('2026-11-20'), ...p };
}

/** Mon–Fri 09:30–18:30, Sat 09:30–14:00, Sunday off. Ten minutes' grace. */
export function mkShift(p: Partial<Shift> = {}): Shift {
  const full = { start: '09:30', end: '18:30' };
  return { id: 'sh', tenantId: TENANT, name: 'General', days: [null, full, full, full, full, full, { start: '09:30', end: '14:00' }], graceMin: 10, halfDayLateMin: 120, minFullMin: 480, isDefault: true, archivedAt: null, ...p };
}

export function mkAttendance(userId: ID, date: ISODate, inTime: HHMM, outTime: HHMM | null, p: Partial<Attendance> = {}): Attendance {
  return {
    id: nid('at'),
    tenantId: TENANT,
    userId,
    date,
    mode: 'office',
    in: { at: at(date, inTime), lat: null, lng: null, distanceM: null },
    out: outTime ? { at: at(date, outTime), lat: null, lng: null, distanceM: null } : null,
    note: '',
    regularised: null,
    ...p,
  };
}

export function mkLeaveType(p: Partial<LeaveType> = {}): LeaveType {
  return { id: 'lt_casual', tenantId: TENANT, name: 'Casual leave', code: 'CL', paid: true, allowance: 12, carryForwardMax: 0, allowHalfDay: true, prorate: true, tone: 'sky', position: 0, archivedAt: null, ...p };
}

export function mkLeave(userId: ID, from: ISODate, to: ISODate, p: Partial<LeaveRequest> = {}): LeaveRequest {
  return { id: nid('lv'), tenantId: TENANT, userId, typeId: 'lt_casual', from, to, half: null, reason: '', status: 'approved', decidedBy: null, decidedAt: null, decisionNote: '', createdAt: at(from), ...p };
}

export function mkShoot(date: ISODate, start: HHMM, end: HHMM, crewIds: ID[], p: Partial<Shoot> = {}): Shoot {
  return { id: nid('sh'), tenantId: TENANT, clientId: 'c_a', title: 'Shoot', date, start, end, location: '', crewIds, talent: '', kit: [], notes: '', taskIds: [], status: 'planned', createdBy: null, createdAt: at(date, '08:00'), ...p };
}
