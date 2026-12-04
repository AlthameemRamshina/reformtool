/**
 * Leads, follow-ups and turning a won lead into a client.
 */
import { canEditLead, canSeeLead, canSetLeadOwner } from '@/domain/access';
import { buildAccess } from '@/domain/access';
import type { Client, Currency, FollowUp, FollowUpType, ID, Lead, LeadEventKind, PlanLine, Retainer, TS } from '@/domain/types';
import { newId, normalizePhone } from '@/lib/util';
import { act, type Ctx, type UserCtx } from '../ctx';
import { resolveSession } from '../session';
import { store } from '../store';
import { createMonthFor, insertClient, insertRetainer, type ClientInput, type RetainerInput } from './clients';

function event(c: Ctx, leadId: ID, kind: LeadEventKind, text: string, extra: { fromStageId?: ID; toStageId?: ID } = {}): void {
  c.add('leadEvents', { leadId, at: c.now, actorId: c.actor.id, kind, text, ...extra });
}

const link = (id: ID) => `/leads?lead=${id}`;

/**
 * Is this phone number already a lead in the workspace? The form asks as the number is
 * typed. It answers even for a lead the person cannot open — with only its name and owner —
 * because the point is to stop two people chasing the same number.
 */
export function leadPhoneTaken(rawPhone: string, exceptId?: ID): { id: ID; name: string; ownerName: string; archived: boolean; canOpen: boolean } | null {
  const tables = store.getState().tables;
  const st = resolveSession(tables);
  if (st.kind !== 'ok') return null;
  const phone = normalizePhone(rawPhone);
  if (phone.length < 8) return null;
  const tid = st.session.tenant.id;
  const hit = tables.leads.find((l) => l.tenantId === tid && l.phone === phone && l.id !== exceptId);
  if (!hit) return null;
  const acc = buildAccess(st.session, { clients: [], members: tables.members, tasks: [] });
  const owner = hit.ownerId ? tables.users.find((u) => u.id === hit.ownerId) : undefined;
  return { id: hit.id, name: hit.name, ownerName: owner?.name ?? 'nobody yet', archived: !!hit.archivedAt, canOpen: canSeeLead(acc, hit) };
}

export interface LeadInput {
  name: string;
  company?: string;
  phone: string;
  email?: string;
  city?: string;
  country?: string;
  industryId?: ID | null;
  sourceId?: ID | null;
  stageId?: ID;
  /** Undefined gives the lead to whoever adds it. Null leaves it for anyone to pick up. */
  ownerId?: ID | null;
  serviceIds?: ID[];
  packageId?: ID | null;
  value?: number;
  currency?: Currency;
  billing?: Lead['billing'];
  score?: Lead['score'];
  note?: string;
  /** Someone has already spoken to them, so the answer clock does not start. */
  answered?: boolean;
}

function checkRefs(c: Ctx, input: Partial<LeadInput>): void {
  if (input.industryId) c.get('industries', input.industryId, 'industry');
  if (input.sourceId) c.get('leadSources', input.sourceId, 'source');
  if (input.packageId) c.get('packages', input.packageId, 'package');
  for (const s of input.serviceIds ?? []) c.get('services', s, 'service');
  if (input.currency && !c.tenant.currencies.includes(input.currency)) c.invalid(`${input.currency} is not switched on for this workspace.`);
  if (input.value != null && !(input.value >= 0)) c.invalid('The value cannot be negative.');
}

export const createLead = (input: LeadInput) =>
  act((c: UserCtx) => {
    c.need('leads.edit');
    const name = input.name.trim();
    if (!name) c.invalid('Enter the lead’s name.');
    const phone = normalizePhone(input.phone);
    if (phone.length < 8 || phone.length > 15) c.invalid('Enter the phone number with its country or area code.');
    const dup = c.all('leads').find((l) => l.phone === phone);
    if (dup) c.conflict(dup.archivedAt ? `${dup.name} has this number and was archived. Restore that lead instead.` : `${dup.name} already has this number.`, { id: dup.id });
    checkRefs(c, input);
    const open = c
      .all('leadStages')
      .filter((s) => !s.archivedAt && s.type === 'open')
      .sort((a, b) => a.position - b.position);
    const stage = input.stageId ? c.get('leadStages', input.stageId, 'stage') : open[0];
    if (!stage || stage.archivedAt) c.invalid('Choose a stage.');
    if (stage.type !== 'open') c.invalid('A new lead starts in an open stage.');
    const ownerId = input.ownerId === undefined ? c.me : input.ownerId;
    if (ownerId != null && ownerId !== c.me) c.need('leads.assign', 'You can add leads for yourself, not for someone else.');
    c.needPerson(ownerId, 'owner');
    const row = c.add('leads', {
      name,
      company: (input.company ?? '').trim(),
      phone,
      email: (input.email ?? '').trim(),
      city: (input.city ?? '').trim(),
      country: (input.country ?? c.tenant.country).trim(),
      industryId: input.industryId ?? null,
      sourceId: input.sourceId ?? null,
      stageId: stage.id,
      ownerId,
      serviceIds: input.serviceIds ?? [],
      packageId: input.packageId ?? null,
      value: c.can('leads.value') ? (input.value ?? 0) : 0,
      currency: input.currency ?? c.tenant.baseCurrency,
      billing: input.billing ?? 'monthly',
      score: input.score ?? 'warm',
      note: (input.note ?? '').trim(),
      createdAt: c.now,
      createdBy: c.me,
      firstResponseAt: input.answered ? c.now : null,
      stageSince: c.now,
      wonAt: null,
      lostAt: null,
      lostReasonId: null,
      lostNote: '',
      clientId: null,
      archivedAt: null,
    });
    event(c, row.id, 'created', `Lead added${row.sourceId ? ` from ${c.find('leadSources', row.sourceId)?.name}` : ''}`);
    c.audit('lead', row.id, 'created', `Added lead ${row.name}`);
    c.notify(ownerId, 'lead', `New lead: ${row.name}`, row.company || 'Assigned to you', link(row.id));
    return row;
  });

export const updateLead = (id: ID, input: Partial<Omit<LeadInput, 'stageId' | 'ownerId' | 'answered'>>) =>
  act((c: UserCtx) => {
    const before = c.get('leads', id, 'lead');
    c.check(canEditLead(c.acc, before));
    checkRefs(c, input);
    const patch: Partial<Lead> = {};
    if (input.name !== undefined) {
      if (!input.name.trim()) c.invalid('Enter the lead’s name.');
      patch.name = input.name.trim();
    }
    if (input.phone !== undefined) {
      const phone = normalizePhone(input.phone);
      if (phone.length < 8 || phone.length > 15) c.invalid('Enter the phone number with its country or area code.');
      const dup = c.all('leads').find((l) => l.phone === phone && l.id !== id);
      if (dup) c.conflict(`${dup.name} already has this number.`, { id: dup.id });
      patch.phone = phone;
    }
    for (const k of ['company', 'email', 'city', 'country', 'note'] as const) if (input[k] !== undefined) patch[k] = input[k]!.trim();
    if (input.industryId !== undefined) patch.industryId = input.industryId;
    if (input.sourceId !== undefined) patch.sourceId = input.sourceId;
    if (input.packageId !== undefined) patch.packageId = input.packageId;
    if (input.serviceIds !== undefined) patch.serviceIds = input.serviceIds;
    if (input.billing !== undefined) patch.billing = input.billing;
    if (input.score !== undefined) patch.score = input.score;
    if (input.value !== undefined || input.currency !== undefined) {
      c.need('leads.value', 'You cannot see or change lead values.');
      if (input.value !== undefined) patch.value = input.value;
      if (input.currency !== undefined) patch.currency = input.currency;
    }
    const row = c.set('leads', id, patch);
    event(c, id, 'edited', 'Details edited');
    c.audit('lead', id, 'edited', `Edited lead ${row.name}`, before, row);
    return row;
  });

export const setLeadOwner = (ids: ID | ID[], ownerId: ID | null) =>
  act((c: UserCtx) => {
    c.needPerson(ownerId, 'owner');
    const list = Array.isArray(ids) ? ids : [ids];
    let changed = 0;
    for (const id of list) {
      const before = c.get('leads', id, 'lead');
      if (before.ownerId === ownerId) continue;
      c.check(canSetLeadOwner(c.acc, before, ownerId), ownerId === c.me ? 'This lead already has an owner.' : 'You cannot give a lead to someone else.');
      c.set('leads', id, { ownerId });
      event(c, id, 'owner', ownerId ? `Owner set to ${c.name(ownerId)}` : 'Owner removed');
      c.audit('lead', id, 'owner', `${before.name}: owner ${c.name(before.ownerId)} → ${c.name(ownerId)}`);
      c.notify(ownerId, 'lead', `Lead assigned to you: ${before.name}`, before.company || '', link(id));
      // Open follow-ups go with the lead.
      for (const f of c.all('followUps')) if (f.leadId === id && !f.doneAt && f.ownerId === before.ownerId) c.set('followUps', f.id, { ownerId });
      changed++;
    }
    return changed;
  });

export const setLeadStage = (id: ID, stageId: ID, opts: { lostReasonId?: ID | null; lostNote?: string } = {}) =>
  act((c: UserCtx) => {
    const before = c.get('leads', id, 'lead');
    c.check(canEditLead(c.acc, before));
    const to = c.get('leadStages', stageId, 'stage');
    if (to.archivedAt) c.invalid(`${to.name} is archived.`);
    if (to.id === before.stageId) return before;
    const from = c.find('leadStages', before.stageId);
    if (before.clientId && to.type !== 'won') c.invalid('This lead is already a client, so it stays won. Add a new lead for new work.');
    const patch: Partial<Lead> = { stageId: to.id, stageSince: c.now };
    // Moving a lead means someone has dealt with it.
    if (!before.firstResponseAt) patch.firstResponseAt = c.now;
    let kind: LeadEventKind = 'stage';
    if (to.type === 'lost') {
      if (!opts.lostReasonId) c.invalid('Choose why the lead was lost.');
      const reason = c.get('lostReasons', opts.lostReasonId, 'reason');
      Object.assign(patch, { lostAt: c.now, wonAt: null, lostReasonId: reason.id, lostNote: (opts.lostNote ?? '').trim() });
      kind = 'lost';
      // Nothing is left to chase on a lost lead.
      for (const f of c.all('followUps')) if (f.leadId === id && !f.doneAt) c.set('followUps', f.id, { doneAt: c.now, doneBy: c.me, outcome: 'Closed: the lead was lost' });
    } else if (to.type === 'won') {
      Object.assign(patch, { wonAt: before.wonAt ?? c.now, lostAt: null, lostReasonId: null, lostNote: '' });
      kind = 'won';
    } else {
      Object.assign(patch, { wonAt: null, lostAt: null, lostReasonId: null, lostNote: '' });
      if (from && from.type !== 'open') kind = 'reopened';
    }
    const row = c.set('leads', id, patch);
    const text = kind === 'lost' ? `Lost: ${c.find('lostReasons', row.lostReasonId)?.name ?? ''}${row.lostNote ? ` — ${row.lostNote}` : ''}` : kind === 'won' ? 'Won' : kind === 'reopened' ? `Reopened into ${to.name}` : `${from?.name ?? 'Stage'} → ${to.name}`;
    event(c, id, kind, text, { fromStageId: before.stageId, toStageId: to.id });
    c.audit('lead', id, kind, `${row.name}: ${text}`);
    if (kind === 'won') c.notify(row.ownerId, 'lead', `Won: ${row.name}`, 'Turn it into a client to start the work.', link(id));
    return row;
  });

export const logLeadActivity = (id: ID, kind: 'call' | 'whatsapp' | 'meeting' | 'email' | 'note', text: string) =>
  act((c: UserCtx) => {
    const lead = c.get('leads', id, 'lead');
    c.check(canEditLead(c.acc, lead));
    if (!text.trim()) c.invalid('Write what happened.');
    event(c, id, kind, text.trim());
    // A note is internal; anything else is the agency answering.
    if (kind !== 'note' && !lead.firstResponseAt) c.set('leads', id, { firstResponseAt: c.now });
  });

/** "I have answered this lead": stops the answer clock without logging a call. */
export const markLeadAnswered = (id: ID) =>
  act((c: UserCtx) => {
    const lead = c.get('leads', id, 'lead');
    c.check(canEditLead(c.acc, lead));
    if (lead.firstResponseAt) return lead;
    event(c, id, 'note', 'Marked as answered');
    return c.set('leads', id, { firstResponseAt: c.now });
  });

export const archiveLead = (ids: ID | ID[], archived: boolean) =>
  act((c: UserCtx) => {
    c.need('leads.delete');
    for (const id of Array.isArray(ids) ? ids : [ids]) {
      const lead = c.get('leads', id, 'lead');
      c.check(canSeeLead(c.acc, lead));
      if (archived && lead.clientId) c.invalid(`${lead.name} is a client now and cannot be archived as a lead.`);
      c.set('leads', id, { archivedAt: archived ? c.now : null });
      c.audit('lead', id, archived ? 'archived' : 'restored', `${archived ? 'Archived' : 'Restored'} lead ${lead.name}`);
    }
  });

// ---------------------------------------------------------------- follow-ups

export interface FollowUpInput {
  dueAt: TS;
  type: FollowUpType;
  note?: string;
  ownerId?: ID | null;
}

function checkDue(c: Ctx, dueAt: TS): void {
  if (!dueAt || Number.isNaN(Date.parse(dueAt))) c.invalid('Choose when to follow up.');
}

function insertFollowUp(c: UserCtx, lead: Lead, input: FollowUpInput): FollowUp {
  checkDue(c, input.dueAt);
  const ownerId = input.ownerId === undefined ? (lead.ownerId ?? c.me) : input.ownerId;
  if (ownerId != null && ownerId !== c.me && ownerId !== lead.ownerId) c.need('leads.assign', 'You can set follow-ups for yourself or the lead’s owner.');
  c.needPerson(ownerId, 'owner');
  const row = c.add('followUps', { leadId: lead.id, dueAt: input.dueAt, type: input.type, note: (input.note ?? '').trim(), ownerId, doneAt: null, doneBy: null, outcome: '', moved: 0, createdAt: c.now, createdBy: c.me });
  event(c, lead.id, 'followup_set', `Follow-up set: ${input.type}${row.note ? ` — ${row.note}` : ''}`);
  c.notify(ownerId, 'followup', `Follow-up on ${lead.name}`, row.note, link(lead.id));
  return row;
}

export const addFollowUp = (leadId: ID, input: FollowUpInput) =>
  act((c: UserCtx) => {
    const lead = c.get('leads', leadId, 'lead');
    c.check(canEditLead(c.acc, lead));
    const stage = c.find('leadStages', lead.stageId);
    if (stage?.type === 'lost') c.invalid('This lead is lost. Reopen it to follow up.');
    return insertFollowUp(c, lead, input);
  });

export const completeFollowUp = (id: ID, outcome: string, next?: FollowUpInput) =>
  act((c: UserCtx) => {
    const f = c.get('followUps', id, 'follow-up');
    const lead = c.get('leads', f.leadId, 'lead');
    c.check(canEditLead(c.acc, lead));
    if (f.doneAt) c.invalid('This follow-up is already done.');
    const row = c.set('followUps', id, { doneAt: c.now, doneBy: c.me, outcome: outcome.trim() });
    event(c, lead.id, 'followup_done', `Follow-up done${outcome.trim() ? `: ${outcome.trim()}` : ''}`);
    if (!lead.firstResponseAt) c.set('leads', lead.id, { firstResponseAt: c.now });
    if (next) insertFollowUp(c, lead, next);
    return row;
  });

export const reopenFollowUp = (id: ID) =>
  act((c: UserCtx) => {
    const f = c.get('followUps', id, 'follow-up');
    c.check(canEditLead(c.acc, c.get('leads', f.leadId, 'lead')));
    return c.set('followUps', id, { doneAt: null, doneBy: null, outcome: '' });
  });

export const moveFollowUp = (id: ID, dueAt: TS, note?: string) =>
  act((c: UserCtx) => {
    const f = c.get('followUps', id, 'follow-up');
    const lead = c.get('leads', f.leadId, 'lead');
    c.check(canEditLead(c.acc, lead));
    if (f.doneAt) c.invalid('This follow-up is already done.');
    checkDue(c, dueAt);
    if (dueAt === f.dueAt && note === undefined) return f;
    const row = c.set('followUps', id, { dueAt, moved: f.moved + (dueAt === f.dueAt ? 0 : 1), ...(note !== undefined ? { note: note.trim() } : {}) });
    if (dueAt !== f.dueAt) event(c, lead.id, 'followup_moved', 'Follow-up moved');
    return row;
  });

export const deleteFollowUp = (id: ID) =>
  act((c: UserCtx) => {
    const f = c.get('followUps', id, 'follow-up');
    c.check(canEditLead(c.acc, c.get('leads', f.leadId, 'lead')));
    c.del('followUps', id);
  });

// ---------------------------------------------------------------- lead → client

export interface ConvertInput {
  client: ClientInput;
  retainer: RetainerInput | null;
  /** Start the deliverable plan from the package's lines, with nobody assigned yet. */
  planFromPackage: boolean;
}

export const convertLead = (id: ID, input: ConvertInput) =>
  act((c: UserCtx) => {
    const lead = c.get('leads', id, 'lead');
    c.check(canEditLead(c.acc, lead));
    c.need('clients.create');
    if (lead.clientId) c.conflict('This lead is already a client.', { id: lead.clientId });
    const won = c
      .all('leadStages')
      .filter((s) => !s.archivedAt && s.type === 'won')
      .sort((a, b) => a.position - b.position)[0];
    if (!won) c.invalid('The workspace has no Won stage. Add one in Settings.');

    const client: Client = insertClient(c, { ...input.client, status: input.retainer && input.retainer.startOn <= c.today ? 'active' : 'onboarding' }, lead.id);
    let retainer: Retainer | null = null;
    let created = 0;
    if (input.retainer) {
      // Whoever may turn a lead into a client may set the retainer it was sold on.
      retainer = insertRetainer(c, client, input.retainer);
      const pkg = input.planFromPackage && input.retainer.packageId ? c.find('packages', input.retainer.packageId) : undefined;
      if (pkg && pkg.lines.length) {
        const lines: PlanLine[] = pkg.lines.map((l) => ({ ...l, key: newId('pl'), ownerId: null, reviewerId: null, copyId: null }));
        const startMonth = input.retainer.startOn.slice(0, 7);
        c.add('planVersions', { clientId: client.id, effectiveMonth: startMonth < c.month ? c.month : startMonth, lines, repeats: pkg.cycle === 'monthly', note: `From the ${pkg.name} package`, createdAt: c.now, createdBy: c.me });
        if (c.tenant.settings.autoCreateMonth) created = createMonthFor(c, client, c.month).length;
      }
    }
    const patch: Partial<Lead> = { clientId: client.id };
    if (lead.stageId !== won.id) Object.assign(patch, { stageId: won.id, stageSince: c.now, wonAt: lead.wonAt ?? c.now, lostAt: null, lostReasonId: null, lostNote: '' });
    if (!lead.firstResponseAt) patch.firstResponseAt = c.now;
    c.set('leads', id, patch);
    if (lead.stageId !== won.id) event(c, id, 'won', 'Won', { fromStageId: lead.stageId, toStageId: won.id });
    event(c, id, 'note', `Became the client ${client.name}`);
    c.audit('lead', id, 'converted', `${lead.name} became the client ${client.name}`);
    return { client, retainer, created };
  });
