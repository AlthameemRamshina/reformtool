/**
 * What a new workspace starts with: roles, three boards, a pipeline, a shift, leave types
 * and the usual lists. Everything here can be changed in Settings afterwards.
 */
import { normalizePermissions, ROLE_TEMPLATES } from '@/domain/permissions';
import type { Board, BrandTheme, Currency, ExpenseCategory, ID, Industry, LeadSource, LeadStage, LeaveType, LostReason, NamedOption, Role, Shift, Stage, TenantSettings } from '@/domain/types';
import { newId, slugify } from '@/lib/util';
import { STAGE_TEMPLATES } from './actions/settings';

export const DEFAULT_BRAND: BrandTheme = { action: '#E71C49', ink: '#261723', here: '#FAE100', focus: '#471E60', soft: '#A2A2FC' };

export function defaultSettings(prefix: string): TenantSettings {
  return {
    autoCreateMonth: true,
    prorateMonth: true,
    newLeadSlaMin: 15,
    renewalReminderDays: 30,
    leaveYearStartMonth: 1,
    fyStartMonth: 4,
    capacity: [0, 420, 420, 420, 420, 420, 240],
    latePenalty: { every: 3, lopDays: 0.5 },
    office: null,
    billing: { gstRate: 18, sac: '998361', quotePrefix: `${prefix}-Q`, gstInvoicePrefix: prefix, nonGstInvoicePrefix: `${prefix}-X`, dueDays: 15, validityDays: 15, terms: 'Payment is due within the days shown. Work begins on receipt of the first invoice amount.', notes: '', bank: '', signatory: '' },
    approvalLinkDays: 7,
  };
}

export interface TenantKit {
  roles: Role[];
  boards: Board[];
  stages: Stage[];
  leadStages: LeadStage[];
  leadSources: LeadSource[];
  lostReasons: LostReason[];
  industries: Industry[];
  expenseCategories: ExpenseCategory[];
  shifts: Shift[];
  leaveTypes: LeaveType[];
  ownerRoleId: ID;
}

const named = (tenantId: ID, prefix: string, names: string[]): NamedOption[] => names.map((name, i) => ({ id: newId(prefix), tenantId, name, position: i + 1, archivedAt: null }));

export function newTenantKit(tenantId: ID): TenantKit {
  const roles: Role[] = ROLE_TEMPLATES.map((t, i) => ({ id: newId('r'), tenantId, name: t.name, description: t.description, system: t.system, permissions: normalizePermissions(t.permissions), position: i + 1 }));
  const boardSeeds: Array<{ name: string; color: string; tint: string; template: keyof typeof STAGE_TEMPLATES }> = [
    { name: 'Design', color: '#6F5BE8', tint: '#ECEAFF', template: 'approval' },
    { name: 'Social media', color: '#D6409F', tint: '#FCE6F3', template: 'publishing' },
    { name: 'Video', color: '#E0A100', tint: '#FFF2C7', template: 'approval' },
  ];
  const boards: Board[] = [];
  const stages: Stage[] = [];
  boardSeeds.forEach((b, i) => {
    const id = newId('b');
    boards.push({ id, tenantId, name: b.name, slug: slugify(b.name), color: b.color, tint: b.tint, leadId: null, position: i + 1, archivedAt: null });
    STAGE_TEMPLATES[b.template].stages.forEach((s, j) => stages.push({ id: newId('st'), tenantId, boardId: id, name: s.name, kind: s.kind, role: s.role, main: !!s.main, estimateMin: s.estimateMin ?? 0, position: j + 1, archivedAt: null }));
  });
  const leadStageSeeds: Array<[string, LeadStage['type'], LeadStage['tone']]> = [
    ['New', 'open', 'info'],
    ['Discovery call', 'open', 'sky'],
    ['Proposal sent', 'open', 'pur'],
    ['Negotiation', 'open', 'warn'],
    ['Won', 'won', 'ok'],
    ['Lost', 'lost', 'neutral'],
  ];
  const leadStages: LeadStage[] = leadStageSeeds.map(([name, type, tone], i) => ({ id: newId('ls'), tenantId, name, type, tone, position: i + 1, archivedAt: null }));
  const day = { start: '09:30', end: '18:30' };
  const shifts: Shift[] = [{ id: newId('sh'), tenantId, name: 'General', days: [null, day, day, day, day, day, { start: '09:30', end: '14:00' }], graceMin: 10, halfDayLateMin: 120, minFullMin: 420, isDefault: true, archivedAt: null }];
  const leaveSeeds: Array<Omit<LeaveType, 'id' | 'tenantId' | 'position' | 'archivedAt'>> = [
    { name: 'Casual leave', code: 'CL', paid: true, allowance: 12, carryForwardMax: 0, allowHalfDay: true, prorate: true, tone: 'lav' },
    { name: 'Sick leave', code: 'SL', paid: true, allowance: 12, carryForwardMax: 0, allowHalfDay: true, prorate: true, tone: 'peach' },
    { name: 'Earned leave', code: 'EL', paid: true, allowance: 15, carryForwardMax: 10, allowHalfDay: false, prorate: true, tone: 'mint' },
    { name: 'Loss of pay', code: 'LOP', paid: false, allowance: 0, carryForwardMax: 0, allowHalfDay: true, prorate: false, tone: 'blush' },
  ];
  return {
    roles,
    boards,
    stages,
    leadStages,
    leadSources: named(tenantId, 'src', ['Instagram', 'Website', 'Referral', 'WhatsApp', 'Walk-in', 'Cold call']),
    lostReasons: named(tenantId, 'lr', ['Budget', 'Went with another agency', 'No reply', 'Not the right time', 'Not a fit']),
    industries: named(tenantId, 'ind', ['Food and beverage', 'Retail', 'Healthcare', 'Education', 'Real estate', 'Hospitality', 'Other']),
    expenseCategories: named(tenantId, 'xc', ['Travel', 'Shoot', 'Props', 'Software', 'Printing', 'Food', 'Other']),
    shifts,
    leaveTypes: leaveSeeds.map((t, i) => ({ ...t, id: newId('lt'), tenantId, position: i + 1, archivedAt: null })),
    ownerRoleId: roles.find((r) => r.system === 'owner')!.id,
  };
}

export const CURRENCY_FOR_COUNTRY: Record<string, Currency> = { India: 'INR', 'United Kingdom': 'GBP', 'United Arab Emirates': 'AED' };
