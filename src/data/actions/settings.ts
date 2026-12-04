/**
 * Settings: the workspace, roles, boards and stages, and every list a tenant keeps.
 */
import { can as roleCan, normalizePermissions, PERMISSION_KEYS, permissionDef, scopeOf, scopeRank, type PermissionMap, type Scope } from '@/domain/permissions';
import type { BrandTheme, Currency, ID, LeadStage, LeaveType, NamedOption, Package, Role, Service, Shift, Stage, StageKind, StepRole, Tenant, TenantSettings } from '@/domain/types';
import { isISODate } from '@/lib/dates';
import { isWebLink, slugify } from '@/lib/util';
import { act, asSystem, type Ctx, type UserCtx } from '../ctx';
import { currentSession } from '../session';

const HEX = /^#[0-9a-fA-F]{6}$/;

// ---------------------------------------------------------------- workspace

export interface WorkspacePatch {
  name?: string;
  legalName?: string;
  wordmark?: [string, string];
  logoUrl?: string | null;
  brand?: Partial<BrandTheme>;
  timezone?: string;
  stateCode?: string | null;
  gstin?: string | null;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
  currencies?: Currency[];
  fxRates?: Partial<Record<Currency, number>>;
  settings?: Partial<Pick<TenantSettings, 'autoCreateMonth' | 'prorateMonth' | 'newLeadSlaMin' | 'renewalReminderDays' | 'fyStartMonth' | 'approvalLinkDays'>> & { billing?: Partial<TenantSettings['billing']> };
}

export const updateWorkspace = (patch: WorkspacePatch) =>
  act((c: UserCtx) => {
    c.need('settings.workspace');
    const before = c.tenant;
    const next: Tenant = { ...before };
    if (patch.name !== undefined) {
      if (!patch.name.trim()) c.invalid('The workspace needs a name.');
      next.name = patch.name.trim();
    }
    if (patch.legalName !== undefined) next.legalName = patch.legalName.trim();
    if (patch.wordmark) next.wordmark = [patch.wordmark[0].trim().toUpperCase(), patch.wordmark[1].trim().toUpperCase()];
    if (patch.logoUrl !== undefined) {
      if (patch.logoUrl?.trim() && !isWebLink(patch.logoUrl)) c.invalid('The logo link starts with https://');
      next.logoUrl = patch.logoUrl?.trim() || null;
    }
    if (patch.brand) {
      for (const [k, v] of Object.entries(patch.brand)) if (!HEX.test(v ?? '')) c.invalid(`${k}: write the colour as #RRGGBB.`);
      next.brand = { ...before.brand, ...patch.brand };
    }
    if (patch.timezone !== undefined) {
      try {
        new Intl.DateTimeFormat('en', { timeZone: patch.timezone });
      } catch {
        c.invalid('That is not a timezone the browser knows, such as Asia/Kolkata.');
      }
      next.timezone = patch.timezone;
    }
    if (patch.stateCode !== undefined) next.stateCode = patch.stateCode || null;
    if (patch.gstin !== undefined) next.gstin = patch.gstin?.trim().toUpperCase() || null;
    for (const k of ['address', 'phone', 'email', 'website'] as const) if (patch[k] !== undefined) next[k] = patch[k]!.trim();
    if (patch.currencies) {
      if (!patch.currencies.includes(before.baseCurrency)) c.invalid(`${before.baseCurrency} is the workspace’s own currency and stays on.`);
      for (const cur of before.currencies) {
        if (patch.currencies.includes(cur)) continue;
        if (c.all('clients').some((x) => x.currency === cur && !x.archivedAt)) c.invalid(`A client is billed in ${cur}. Change that client first.`);
      }
      next.currencies = [...new Set(patch.currencies)];
    }
    if (patch.fxRates) {
      for (const [k, v] of Object.entries(patch.fxRates)) if (!(v! > 0)) c.invalid(`${k}: the rate must be more than zero.`);
      next.fxRates = { ...before.fxRates, ...patch.fxRates };
    }
    if (patch.settings) {
      const s = patch.settings;
      if (s.newLeadSlaMin !== undefined && !(s.newLeadSlaMin >= 1 && s.newLeadSlaMin <= 24 * 60)) c.invalid('The answer time is from 1 minute to 24 hours.');
      if (s.renewalReminderDays !== undefined && !(s.renewalReminderDays >= 0 && s.renewalReminderDays <= 180)) c.invalid('The renewal reminder is from 0 to 180 days.');
      if (s.fyStartMonth !== undefined && !(s.fyStartMonth >= 1 && s.fyStartMonth <= 12)) c.invalid('The financial year starts in a month from 1 to 12.');
      if (s.fyStartMonth !== undefined && s.fyStartMonth !== before.settings.fyStartMonth && c.all('invoices').some((i) => i.seq != null)) c.invalid('The financial year cannot change once invoices have been numbered.');
      if (s.approvalLinkDays !== undefined && !(s.approvalLinkDays >= 1 && s.approvalLinkDays <= 60)) c.invalid('An approval link lasts from 1 to 60 days.');
      if (s.billing?.gstRate !== undefined && !(s.billing.gstRate >= 0 && s.billing.gstRate <= 100)) c.invalid('The GST rate is a percentage.');
      if (s.billing?.dueDays !== undefined && !(s.billing.dueDays >= 0 && s.billing.dueDays <= 365)) c.invalid('Days to pay is from 0 to 365.');
      const { billing, ...rest } = s;
      next.settings = { ...before.settings, ...rest, billing: { ...before.settings.billing, ...(billing ?? {}) } };
      const b = next.settings.billing;
      if (!b.gstInvoicePrefix.trim() || !b.nonGstInvoicePrefix.trim() || !b.quotePrefix.trim()) c.invalid('Each document series needs a prefix.');
      if (b.gstInvoicePrefix.trim() === b.nonGstInvoicePrefix.trim()) c.invalid('The two invoice series need different prefixes, or their numbers would collide.');
    }
    const row = c.updateTenant(next);
    c.audit('settings', null, 'workspace', 'Changed workspace settings', before, row);
    return row;
  });

export const updateHrRules = (patch: Partial<Pick<TenantSettings, 'capacity' | 'latePenalty' | 'office' | 'leaveYearStartMonth' | 'attendanceFrom'>>) =>
  act((c: UserCtx) => {
    c.need('settings.hr');
    const before = c.tenant;
    if (patch.capacity && (patch.capacity.length !== 7 || patch.capacity.some((n) => !(n >= 0) || n > 24 * 60))) c.invalid('Capacity is minutes for each of the seven weekdays.');
    if (patch.latePenalty && (!(patch.latePenalty.every >= 1) || !(patch.latePenalty.lopDays > 0))) c.invalid('The late rule is "every N late marks cost D days", both more than zero.');
    if (patch.office && (!(Math.abs(patch.office.lat) <= 90) || !(Math.abs(patch.office.lng) <= 180) || !(patch.office.radiusM >= 20))) c.invalid('Check the office location: latitude, longitude and a radius of at least 20 metres.');
    if (patch.leaveYearStartMonth !== undefined && !(patch.leaveYearStartMonth >= 1 && patch.leaveYearStartMonth <= 12)) c.invalid('The leave year starts in a month from 1 to 12.');
    if (patch.attendanceFrom != null && !isISODate(patch.attendanceFrom)) c.invalid('Attendance is counted from a date, or from each person’s joining date when it is left empty.');
    const row = c.updateTenant({ settings: { ...before.settings, ...patch } });
    c.audit('settings', null, 'hr_rules', 'Changed attendance and leave rules', before.settings, row.settings);
    return row;
  });

// ---------------------------------------------------------------- roles

/** Nobody can hand out access they do not hold themselves. */
function checkGrant(c: UserCtx, permissions: PermissionMap): void {
  if (c.s.role.system === 'owner') return;
  for (const key of PERMISSION_KEYS) {
    const v = permissions[key];
    const wanted: Scope = v === true ? 'all' : v === false || v == null ? 'none' : v;
    if (scopeRank(wanted) > scopeRank(scopeOf(c.s.role, key))) c.forbid(`You cannot grant “${permissionDef(key).label}” beyond what your own role has.`);
  }
}

export const saveRole = (input: { id?: ID; name: string; description?: string; permissions: PermissionMap }) =>
  act((c: UserCtx) => {
    c.need('settings.roles');
    const name = input.name.trim();
    if (!name) c.invalid('Name the role.');
    if (c.all('roles').some((r) => r.id !== input.id && r.name.toLowerCase() === name.toLowerCase())) c.conflict(`A role called ${name} already exists.`);
    const permissions = normalizePermissions(input.permissions);
    checkGrant(c, permissions);
    let row: Role;
    if (input.id) {
      const before = c.get('roles', input.id, 'role');
      if (before.system === 'owner') c.invalid('The owner role holds everything and cannot be changed.');
      // Editing the role you hold cannot be used to lock yourself out of roles.
      if (before.id === c.s.role.id && permissions['settings.roles'] !== true) c.invalid('This is your own role. Keep “Roles and access” on, or ask an owner to change it.');
      row = c.put('roles', { ...before, name, description: (input.description ?? before.description).trim(), permissions });
      c.audit('role', row.id, 'edited', `Changed what ${name} can do`, before.permissions, permissions);
    } else {
      row = c.add('roles', { name, description: (input.description ?? '').trim(), system: null, permissions, position: c.all('roles').reduce((n, r) => Math.max(n, r.position), 0) + 1 });
      c.audit('role', row.id, 'created', `Created the role ${name}`);
    }
    return row;
  });

export const deleteRole = (id: ID) =>
  act((c: UserCtx) => {
    c.need('settings.roles');
    const role = c.get('roles', id, 'role');
    if (role.system === 'owner') c.invalid('The owner role cannot be removed.');
    const holders = c.all('members').filter((m) => m.roleId === id).length;
    if (holders) c.invalid(`${holders} ${holders === 1 ? 'person holds' : 'people hold'} this role. Give them another role first.`);
    c.del('roles', id);
    c.audit('role', id, 'deleted', `Removed the role ${role.name}`);
  });

// ---------------------------------------------------------------- boards and stages

type StageSeed = { name: string; kind: StageKind; role: StepRole; main?: boolean; estimateMin?: number };
export const STAGE_TEMPLATES: Record<'basic' | 'approval' | 'publishing', { label: string; stages: StageSeed[] }> = {
  basic: {
    label: 'To do → Doing → Review → Done',
    stages: [
      { name: 'To do', kind: 'todo', role: 'owner' },
      { name: 'In progress', kind: 'active', role: 'owner', main: true },
      { name: 'Internal review', kind: 'review', role: 'reviewer', estimateMin: 15 },
      { name: 'Done', kind: 'done', role: 'owner' },
    ],
  },
  approval: {
    label: 'With client approval',
    stages: [
      { name: 'To do', kind: 'todo', role: 'owner' },
      { name: 'In progress', kind: 'active', role: 'owner', main: true },
      { name: 'Internal review', kind: 'review', role: 'reviewer', estimateMin: 15 },
      { name: 'Client approval', kind: 'client', role: 'contact', estimateMin: 10 },
      { name: 'Done', kind: 'done', role: 'owner' },
    ],
  },
  publishing: {
    label: 'With client approval and scheduling',
    stages: [
      { name: 'Planned', kind: 'todo', role: 'owner' },
      { name: 'Copy', kind: 'active', role: 'copy', estimateMin: 20 },
      { name: 'Design', kind: 'active', role: 'owner', main: true },
      { name: 'Internal review', kind: 'review', role: 'reviewer', estimateMin: 15 },
      { name: 'Client approval', kind: 'client', role: 'contact', estimateMin: 10 },
      { name: 'Scheduled', kind: 'scheduled', role: 'owner' },
      { name: 'Published', kind: 'done', role: 'owner' },
    ],
  },
};

function roleForKind(kind: StageKind, wanted: StepRole | undefined): StepRole {
  if (kind === 'review') return 'reviewer';
  if (kind === 'client') return 'contact';
  if (kind === 'active') return wanted === 'copy' ? 'copy' : 'owner';
  return 'owner';
}

/**
 * What a board holds and what points at it, counted across the whole workspace and not only
 * the rows the asker can see: the figures an archive or a delete is decided on.
 */
export interface BoardUsage {
  /** Every task that has ever been on it, finished and dropped ones included. */
  tasks: number;
  openTasks: number;
  /** Clients whose plans, past or present, have a line on it. */
  planClients: number;
  /** Clients whose current plan still creates work on it. */
  livePlanClients: number;
  /** Packages with a line on it, archived ones included. */
  packages: string[];
  /** Services whose work lands on it. */
  services: string[];
  /** Open roles in hiring that name it. */
  openings: number;
  /** People on it who have not left. */
  people: number;
}

function usageOf(c: Ctx, boardId: ID): BoardUsage {
  const tasks = c.all('tasks').filter((t) => t.boardId === boardId);
  const plans = c.all('planVersions');
  const naming = plans.filter((p) => p.lines.some((l) => l.boardId === boardId));
  const live = plans.filter((p) => p.lines.some((l) => l.boardId === boardId && l.count > 0) && !plans.some((q) => q.clientId === p.clientId && q.effectiveMonth > p.effectiveMonth));
  return {
    tasks: tasks.length,
    openTasks: tasks.filter((t) => !t.completedAt && !t.cancelledAt).length,
    planClients: new Set(naming.map((p) => p.clientId)).size,
    livePlanClients: new Set(live.map((p) => p.clientId)).size,
    packages: c
      .all('packages')
      .filter((p) => p.lines.some((l) => l.boardId === boardId))
      .map((p) => p.name),
    services: c
      .all('services')
      .filter((s) => s.boardId === boardId)
      .map((s) => s.name),
    openings: c.all('openings').filter((o) => o.boardId === boardId).length,
    people: c.all('members').filter((m) => m.status !== 'deactivated' && m.boardIds.includes(boardId)).length,
  };
}

/** Read-only: what a board holds, for the screen that offers to archive or delete it. Null when the viewer may not ask. */
export function boardUsageFor(boardId: ID): BoardUsage | null {
  const s = currentSession();
  if (!s || !roleCan(s.role, 'settings.boards')) return null;
  // A read through the tenant-bound context: nothing is written, so nothing is committed.
  return asSystem(s.tenant.id, (c: Ctx) => (c.find('boards', boardId) ? usageOf(c, boardId) : null));
}

export const saveBoard = (input: { id?: ID; name: string; color: string; tint: string; leadId?: ID | null; template?: keyof typeof STAGE_TEMPLATES; peopleIds?: ID[] }) =>
  act((c: UserCtx) => {
    c.need('settings.boards');
    const name = input.name.trim();
    if (!name) c.invalid('Name the board.');
    if (name.length > 40) c.invalid('Keep the board’s name to 40 characters: it has to fit the sidebar.');
    if (!HEX.test(input.color) || !HEX.test(input.tint)) c.invalid('Write the colours as #RRGGBB.');
    if (c.all('boards').some((b) => b.id !== input.id && !b.archivedAt && b.name.toLowerCase() === name.toLowerCase())) c.conflict(`A board called ${name} already exists.`);
    c.needPerson(input.leadId, 'board lead');
    if (input.id) {
      const before = c.get('boards', input.id, 'board');
      const row = c.put('boards', { ...before, name, color: input.color, tint: input.tint, leadId: input.leadId === undefined ? before.leadId : input.leadId });
      c.audit('settings', row.id, 'board_edited', `Edited the board ${name}`);
      return row;
    }
    let slug = slugify(name) || 'board';
    const taken = new Set(c.all('boards').map((b) => b.slug));
    for (let i = 2; taken.has(slug); i++) slug = `${slugify(name) || 'board'}-${i}`;
    const row = c.add('boards', { name, slug, color: input.color, tint: input.tint, leadId: input.leadId ?? null, position: c.all('boards').reduce((n, b) => Math.max(n, b.position), 0) + 1, archivedAt: null });
    STAGE_TEMPLATES[input.template ?? 'approval'].stages.forEach((s, i) => c.add('stages', { boardId: row.id, name: s.name, kind: s.kind, role: s.role, main: !!s.main, estimateMin: s.estimateMin ?? 0, position: i + 1, archivedAt: null }));
    c.resetStages();
    // A new board has no work on it yet, so whoever makes it may say who starts on it.
    const people = [...new Set(input.peopleIds ?? [])];
    for (const userId of people) {
      const m = c.memberOf(userId);
      if (!m || m.status === 'deactivated') c.invalid('One of those people is not an active member of this workspace.');
      if (!m.boardIds.includes(row.id)) c.put('members', { ...m, boardIds: [...m.boardIds, row.id] });
    }
    c.audit('settings', row.id, 'board_created', `Created the board ${name}${people.length ? ` with ${people.length} ${people.length === 1 ? 'person' : 'people'} on it` : ''}`);
    return row;
  });

export const archiveBoard = (id: ID, archived: boolean) =>
  act((c: UserCtx) => {
    c.need('settings.boards');
    const before = c.get('boards', id, 'board');
    if (archived) {
      const u = usageOf(c, id);
      if (u.openTasks) c.invalid(`${before.name} still has ${u.openTasks} open task${u.openTasks === 1 ? '' : 's'}. Finish or drop them first.`);
      if (u.livePlanClients) c.invalid(`A client’s plan still creates work on ${before.name}. Move those lines to another board first.`);
    } else if (c.all('boards').some((b) => b.id !== id && !b.archivedAt && b.name.toLowerCase() === before.name.toLowerCase())) {
      c.conflict(`Another board is called ${before.name} now. Rename that one before restoring this.`);
    }
    const row = c.set('boards', id, { archivedAt: archived ? c.now : null });
    c.audit('settings', id, archived ? 'board_archived' : 'board_restored', `${archived ? 'Archived' : 'Restored'} the board ${before.name}`);
    return row;
  });

/**
 * Delete a board for good. Only a board that has never held work and that nothing creates
 * work on: one with any task, plan line or package line is archived instead, so no history
 * is left pointing at nothing. What only points at it loosely is let go with it: its stages,
 * the people on it, and the services and open roles that named it.
 */
export const deleteBoard = (id: ID) =>
  act((c: UserCtx) => {
    c.need('settings.boards');
    const board = c.get('boards', id, 'board');
    const u = usageOf(c, id);
    if (u.tasks) c.invalid(`${board.name} has held ${u.tasks} task${u.tasks === 1 ? '' : 's'}, so it cannot be deleted. Archive it instead: its history stays whole.`);
    if (u.planClients) c.invalid(`${u.planClients} client${u.planClients === 1 ? '’s plan names' : 's’ plans name'} ${board.name}, so it cannot be deleted. Archive it instead.`);
    if (u.packages.length) c.invalid(`${u.packages.length === 1 ? 'The package' : 'The packages'} ${u.packages.join(', ')} ${u.packages.length === 1 ? 'has' : 'have'} lines on ${board.name}. Move those lines to another board first.`);
    for (const s of c.all('services')) if (s.boardId === id) c.set('services', s.id, { boardId: null });
    for (const o of c.all('openings')) if (o.boardId === id) c.set('openings', o.id, { boardId: null });
    for (const m of c.all('members')) if (m.boardIds.includes(id)) c.put('members', { ...m, boardIds: m.boardIds.filter((b) => b !== id) });
    c.delWhere('stages', (s) => s.boardId === id);
    c.del('boards', id);
    c.resetStages();
    c.audit('settings', id, 'board_deleted', `Deleted the board ${board.name}`, { board, usage: u });
    return { name: board.name, usage: u };
  });

export const reorderBoards = (ids: ID[]) =>
  act((c: UserCtx) => {
    c.need('settings.boards');
    ids.forEach((id, i) => c.set('boards', id, { position: i + 1 }));
  });

function checkStages(c: Ctx, boardId: ID): void {
  const live = c.all('stages').filter((s) => s.boardId === boardId && !s.archivedAt);
  if (!live.some((s) => s.kind === 'done')) c.invalid('A board needs a stage where work is done.');
  if (!live.some((s) => s.kind !== 'done')) c.invalid('A board needs at least one stage before done.');
  if (live.filter((s) => s.kind === 'client').length > 1) c.invalid('A board has one client approval stage.');
  const order = [...live].sort((a, b) => a.position - b.position);
  if (order[order.length - 1].kind !== 'done') c.invalid('The last stage of a board is where work is done.');
}

export const saveStage = (input: { id?: ID; boardId: ID; name: string; kind: StageKind; role?: StepRole; main?: boolean; estimateMin?: number }) =>
  act((c: UserCtx) => {
    c.need('settings.boards');
    c.get('boards', input.boardId, 'board');
    const name = input.name.trim();
    if (!name) c.invalid('Name the stage.');
    const siblings = c.all('stages').filter((s) => s.boardId === input.boardId && !s.archivedAt);
    if (siblings.some((s) => s.id !== input.id && s.name.toLowerCase() === name.toLowerCase())) c.conflict(`This board already has a stage called ${name}.`);
    const role = roleForKind(input.kind, input.role);
    const main = input.kind === 'active' && !!input.main;
    const estimateMin = Math.max(0, Math.round(input.estimateMin ?? 0));
    let row: Stage;
    if (input.id) {
      const before = c.get('stages', input.id, 'stage');
      if (before.kind !== input.kind && c.all('tasks').some((t) => t.steps.some((s) => s.stageId === before.id) || t.stageId === before.id)) c.invalid('Tasks have already passed through this stage, so its kind stays. Add a new stage instead.');
      row = c.put('stages', { ...before, name, kind: input.kind, role, main, estimateMin });
    } else {
      // A new stage goes just before the last one, which is where work is done.
      const order = [...siblings].sort((a, b) => a.position - b.position);
      const last = order[order.length - 1];
      const position = input.kind === 'done' || !last ? (last?.position ?? 0) + 1 : last.position;
      if (last && input.kind !== 'done') c.set('stages', last.id, { position: last.position + 1 });
      row = c.add('stages', { boardId: input.boardId, name, kind: input.kind, role, main, estimateMin, position, archivedAt: null });
    }
    // One stage per board is where the deliverable is made.
    if (main) for (const s of siblings) if (s.id !== row.id && s.main) c.set('stages', s.id, { main: false });
    c.resetStages();
    checkStages(c, input.boardId);
    c.audit('settings', row.id, input.id ? 'stage_edited' : 'stage_created', `${input.id ? 'Edited' : 'Added'} the stage ${name}`);
    return row;
  });

export const archiveStage = (id: ID, moveTasksTo?: ID) =>
  act((c: UserCtx) => {
    c.need('settings.boards');
    const before = c.get('stages', id, 'stage');
    const here = c.all('tasks').filter((t) => t.stageId === id && !t.cancelledAt);
    if (here.length) {
      if (!moveTasksTo) c.invalid(`${here.length} task${here.length === 1 ? ' is' : 's are'} in ${before.name}. Choose a stage to move them to.`);
      const to = c.get('stages', moveTasksTo, 'stage');
      if (to.boardId !== before.boardId || to.archivedAt || to.id === id) c.invalid('Choose another live stage of the same board.');
      if (to.kind !== before.kind) c.invalid(`Move them to a stage of the same kind as ${before.name}, so no task changes state without anyone deciding it.`);
      for (const t of here) {
        c.put('tasks', { ...t, stageId: to.id, steps: t.steps.map((s) => (s.stageId === id ? { ...s, stageId: to.id } : s)).filter((s, i, all) => all.findIndex((x) => x.stageId === s.stageId) === i) });
        c.add('taskEvents', { taskId: t.id, at: c.now, actorId: c.me, kind: 'stage', text: `${before.name} was removed from the board: moved to ${to.name}`, fromStageId: id, toStageId: to.id });
      }
    }
    const row = c.set('stages', id, { archivedAt: c.now, main: false });
    c.resetStages();
    checkStages(c, before.boardId);
    c.audit('settings', id, 'stage_archived', `Removed the stage ${before.name}`);
    return row;
  });

export const reorderStages = (boardId: ID, ids: ID[]) =>
  act((c: UserCtx) => {
    c.need('settings.boards');
    ids.forEach((id, i) => {
      const s = c.get('stages', id, 'stage');
      if (s.boardId !== boardId) c.invalid('Those stages are not all on this board.');
      c.set('stages', id, { position: i + 1 });
    });
    c.resetStages();
    checkStages(c, boardId);
    c.audit('settings', boardId, 'stages_reordered', 'Reordered a board’s stages');
  });

// ---------------------------------------------------------------- lead stages

function checkLeadStages(c: Ctx): void {
  const live = c.all('leadStages').filter((s) => !s.archivedAt);
  if (!live.some((s) => s.type === 'open')) c.invalid('The pipeline needs at least one open stage.');
  if (live.filter((s) => s.type === 'won').length !== 1) c.invalid('The pipeline has exactly one Won stage.');
  if (live.filter((s) => s.type === 'lost').length !== 1) c.invalid('The pipeline has exactly one Lost stage.');
}

export const saveLeadStage = (input: { id?: ID; name: string; type: LeadStage['type']; tone: LeadStage['tone'] }) =>
  act((c: UserCtx) => {
    c.need('settings.catalogue');
    const name = input.name.trim();
    if (!name) c.invalid('Name the stage.');
    if (c.all('leadStages').some((s) => s.id !== input.id && !s.archivedAt && s.name.toLowerCase() === name.toLowerCase())) c.conflict(`A stage called ${name} already exists.`);
    let row: LeadStage;
    if (input.id) {
      const before = c.get('leadStages', input.id, 'stage');
      if (before.type !== input.type && c.all('leads').some((l) => l.stageId === before.id)) c.invalid('Leads are in this stage, so whether it is open, won or lost stays as it is.');
      row = c.put('leadStages', { ...before, name, type: input.type, tone: input.tone });
    } else {
      // A new open stage goes after the last open one, before Won and Lost.
      const open = c
        .all('leadStages')
        .filter((s) => !s.archivedAt && s.type === 'open')
        .sort((a, b) => a.position - b.position);
      const after = open[open.length - 1]?.position ?? 0;
      for (const s of c.all('leadStages')) if (s.position > after) c.set('leadStages', s.id, { position: s.position + 1 });
      row = c.add('leadStages', { name, type: input.type, tone: input.tone, position: after + 1, archivedAt: null });
    }
    checkLeadStages(c);
    c.audit('settings', row.id, 'lead_stage', `${input.id ? 'Edited' : 'Added'} the lead stage ${name}`);
    return row;
  });

export const archiveLeadStage = (id: ID, moveLeadsTo?: ID) =>
  act((c: UserCtx) => {
    c.need('settings.catalogue');
    const before = c.get('leadStages', id, 'stage');
    const here = c.all('leads').filter((l) => l.stageId === id);
    if (here.length) {
      if (!moveLeadsTo) c.invalid(`${here.length} lead${here.length === 1 ? ' is' : 's are'} in ${before.name}. Choose a stage to move them to.`);
      const to = c.get('leadStages', moveLeadsTo, 'stage');
      if (to.archivedAt || to.id === id || to.type !== before.type) c.invalid(`Choose another live ${before.type} stage.`);
      for (const l of here) {
        c.set('leads', l.id, { stageId: to.id });
        c.add('leadEvents', { leadId: l.id, at: c.now, actorId: c.me, kind: 'stage', text: `${before.name} was removed: moved to ${to.name}`, fromStageId: id, toStageId: to.id });
      }
    }
    const row = c.set('leadStages', id, { archivedAt: c.now });
    checkLeadStages(c);
    c.audit('settings', id, 'lead_stage_archived', `Removed the lead stage ${before.name}`);
    return row;
  });

export const reorderLeadStages = (ids: ID[]) =>
  act((c: UserCtx) => {
    c.need('settings.catalogue');
    ids.forEach((id, i) => c.set('leadStages', id, { position: i + 1 }));
    // Open stages come first, then Won, then Lost: a pipeline that reads left to right.
    const order = c
      .all('leadStages')
      .filter((s) => !s.archivedAt)
      .sort((a, b) => a.position - b.position)
      .map((s) => s.type);
    const firstClosed = order.findIndex((t) => t !== 'open');
    if (firstClosed >= 0 && order.slice(firstClosed).includes('open')) c.invalid('Keep Won and Lost after the open stages.');
  });

// ---------------------------------------------------------------- simple lists

export type ListTable = 'leadSources' | 'lostReasons' | 'industries' | 'expenseCategories';
const LIST_LABEL: Record<ListTable, string> = { leadSources: 'lead source', lostReasons: 'lost reason', industries: 'industry', expenseCategories: 'expense category' };

export const saveOption = (table: ListTable, input: { id?: ID; name: string }) =>
  act((c: UserCtx) => {
    c.need('settings.catalogue');
    const name = input.name.trim();
    if (!name) c.invalid('Enter a name.');
    const rows = c.all(table) as NamedOption[];
    if (rows.some((r) => r.id !== input.id && !r.archivedAt && r.name.toLowerCase() === name.toLowerCase())) c.conflict(`${name} is already on the list.`);
    const row = input.id ? c.set(table, input.id, { name }) : c.add(table, { name, position: rows.reduce((n, r) => Math.max(n, r.position), 0) + 1, archivedAt: null });
    c.audit('settings', row.id, 'list', `${input.id ? 'Renamed' : 'Added'} the ${LIST_LABEL[table]} ${name}`);
    return row;
  });

/** Archived entries stay on the records that use them and leave the pickers. */
export const archiveOption = (table: ListTable, id: ID, archived: boolean) =>
  act((c: UserCtx) => {
    c.need('settings.catalogue');
    const row = c.set(table, id, { archivedAt: archived ? c.now : null });
    c.audit('settings', id, 'list', `${archived ? 'Archived' : 'Restored'} the ${LIST_LABEL[table]} ${row.name}`);
    return row;
  });

export const reorderOptions = (table: ListTable, ids: ID[]) =>
  act((c: UserCtx) => {
    c.need('settings.catalogue');
    ids.forEach((id, i) => c.set(table, id, { position: i + 1 }));
  });

// ---------------------------------------------------------------- services and packages

export const saveService = (input: Partial<Service> & { name: string }) =>
  act((c: UserCtx) => {
    c.need('settings.catalogue');
    const name = input.name.trim();
    if (!name) c.invalid('Name the service.');
    if (c.all('services').some((s) => s.id !== input.id && !s.archivedAt && s.name.toLowerCase() === name.toLowerCase())) c.conflict(`A service called ${name} already exists.`);
    for (const [k, v] of Object.entries(input.rates ?? {})) if (!(v! >= 0)) c.invalid(`${k}: the rate cannot be negative.`);
    if (input.boardId) c.get('boards', input.boardId, 'board');
    const fields = { name, description: (input.description ?? '').trim(), unit: input.unit ?? 'month', rates: input.rates ?? {}, sac: input.sac?.trim() || null, boardId: input.boardId ?? null };
    const row = input.id ? c.set('services', input.id, fields) : c.add('services', { ...fields, position: c.all('services').reduce((n, s) => Math.max(n, s.position), 0) + 1, archivedAt: null });
    c.audit('settings', row.id, 'service', `${input.id ? 'Edited' : 'Added'} the service ${name}`);
    return row;
  });

export const archiveService = (id: ID, archived: boolean) =>
  act((c: UserCtx) => {
    c.need('settings.catalogue');
    const row = c.set('services', id, { archivedAt: archived ? c.now : null });
    c.audit('settings', id, archived ? 'service_archived' : 'service_restored', `${archived ? 'Archived' : 'Restored'} the service ${row.name}`);
    return row;
  });

export const savePackage = (input: Partial<Package> & { name: string }) =>
  act((c: UserCtx) => {
    c.need('settings.catalogue');
    const name = input.name.trim();
    if (!name) c.invalid('Name the package.');
    if (c.all('packages').some((p) => p.id !== input.id && !p.archivedAt && p.name.toLowerCase() === name.toLowerCase())) c.conflict(`A package called ${name} already exists.`);
    const lines = (input.lines ?? []).map((l, i) => {
      if (!l.name.trim()) c.invalid(`Line ${i + 1} needs a name.`);
      if (c.get('boards', l.boardId, 'board').archivedAt) c.invalid(`Line ${i + 1} is on an archived board.`);
      if (!Number.isInteger(l.count) || l.count < 0 || l.count > 300) c.invalid(`${l.name}: the count is a whole number from 0 to 300.`);
      return { ...l, name: l.name.trim(), type: l.type.trim() || l.name.trim(), description: l.description ?? '', estimateMin: Math.max(0, Math.round(l.estimateMin)), platforms: l.platforms ?? [], icon: l.icon || 'file' };
    });
    for (const [k, v] of Object.entries(input.prices ?? {})) if (!(v! >= 0)) c.invalid(`${k}: the price cannot be negative.`);
    const fields = { name, description: (input.description ?? '').trim(), cycle: input.cycle ?? 'monthly', prices: input.prices ?? {}, lines };
    const row = input.id ? c.set('packages', input.id, fields) : c.add('packages', { ...fields, position: c.all('packages').reduce((n, p) => Math.max(n, p.position), 0) + 1, archivedAt: null });
    c.audit('settings', row.id, 'package', `${input.id ? 'Edited' : 'Added'} the package ${name}`);
    return row;
  });

export const archivePackage = (id: ID, archived: boolean) =>
  act((c: UserCtx) => {
    c.need('settings.catalogue');
    const row = c.set('packages', id, { archivedAt: archived ? c.now : null });
    c.audit('settings', id, archived ? 'package_archived' : 'package_restored', `${archived ? 'Archived' : 'Restored'} the package ${row.name}`);
    return row;
  });

// ---------------------------------------------------------------- shifts and leave types

export const saveShift = (input: Partial<Shift> & { name: string; days: Shift['days'] }) =>
  act((c: UserCtx) => {
    c.need('settings.hr');
    const name = input.name.trim();
    if (!name) c.invalid('Name the shift.');
    if (input.days.length !== 7) c.invalid('A shift has seven days, Sunday first.');
    for (const d of input.days) if (d && !(/^\d\d:\d\d$/.test(d.start) && /^\d\d:\d\d$/.test(d.end) && d.end > d.start)) c.invalid('Each working day ends after it starts.');
    if (!input.days.some(Boolean)) c.invalid('A shift needs at least one working day.');
    const fields = { name, days: input.days, graceMin: Math.max(0, input.graceMin ?? 10), halfDayLateMin: Math.max(0, input.halfDayLateMin ?? 120), minFullMin: Math.max(0, input.minFullMin ?? 420) };
    if (fields.halfDayLateMin < fields.graceMin) c.invalid('The half-day lateness cannot be shorter than the grace time.');
    const isDefault = !!input.isDefault;
    const row = input.id ? c.set('shifts', input.id, { ...fields, ...(isDefault ? { isDefault: true } : {}) }) : c.add('shifts', { ...fields, isDefault, archivedAt: null });
    if (isDefault) for (const s of c.all('shifts')) if (s.id !== row.id && s.isDefault) c.set('shifts', s.id, { isDefault: false });
    if (!c.all('shifts').some((s) => s.isDefault && !s.archivedAt)) c.set('shifts', row.id, { isDefault: true });
    c.audit('settings', row.id, 'shift', `${input.id ? 'Edited' : 'Added'} the shift ${name}`);
    return row;
  });

export const archiveShift = (id: ID, archived = true) =>
  act((c: UserCtx) => {
    c.need('settings.hr');
    const before = c.get('shifts', id, 'shift');
    if (archived) {
      if (before.isDefault) c.invalid('Make another shift the default first.');
      const on = c.all('members').filter((m) => m.shiftId === id && m.status !== 'deactivated').length;
      if (on) c.invalid(`${on} ${on === 1 ? 'person is' : 'people are'} on this shift. Move them first.`);
    }
    const row = c.set('shifts', id, { archivedAt: archived ? c.now : null });
    c.audit('settings', id, archived ? 'shift_archived' : 'shift_restored', `${archived ? 'Archived' : 'Restored'} the shift ${before.name}`);
    return row;
  });

export const saveLeaveType = (input: Partial<LeaveType> & { name: string }) =>
  act((c: UserCtx) => {
    c.need('settings.hr');
    const name = input.name.trim();
    if (!name) c.invalid('Name the leave type.');
    if (c.all('leaveTypes').some((t) => t.id !== input.id && !t.archivedAt && t.name.toLowerCase() === name.toLowerCase())) c.conflict(`A leave type called ${name} already exists.`);
    const allowance = input.allowance ?? 0;
    const carry = input.carryForwardMax ?? 0;
    if (!(allowance >= 0 && allowance <= 365)) c.invalid('The allowance is from 0 to 365 days a year.');
    if (!(carry >= 0 && carry <= 365)) c.invalid('The carry-forward limit is from 0 to 365 days.');
    const fields = { name, code: (input.code ?? name.slice(0, 2)).trim().toUpperCase(), paid: input.paid ?? true, allowance, carryForwardMax: carry, allowHalfDay: input.allowHalfDay ?? true, prorate: input.prorate ?? true, tone: input.tone ?? 'lav' };
    const row = input.id ? c.set('leaveTypes', input.id, fields) : c.add('leaveTypes', { ...fields, position: c.all('leaveTypes').reduce((n, t) => Math.max(n, t.position), 0) + 1, archivedAt: null });
    c.audit('settings', row.id, 'leave_type', `${input.id ? 'Edited' : 'Added'} the leave type ${name}`);
    return row;
  });

export const archiveLeaveType = (id: ID, archived: boolean) =>
  act((c: UserCtx) => {
    c.need('settings.hr');
    if (archived && c.all('leaveRequests').some((r) => r.typeId === id && r.status === 'pending')) c.invalid('Requests of this type are waiting for a decision. Decide them first.');
    const row = c.set('leaveTypes', id, { archivedAt: archived ? c.now : null });
    c.audit('settings', id, archived ? 'leave_type_archived' : 'leave_type_restored', `${archived ? 'Archived' : 'Restored'} the leave type ${row.name}`);
    return row;
  });

