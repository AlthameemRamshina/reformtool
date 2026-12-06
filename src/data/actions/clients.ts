/**
 * Clients, retainers, deliverable plans and the monthly run.
 */
import { canEditClient, canEditPlan, canSeeClient, canSeeTask } from '@/domain/access';
import { coverage, planFor, plannedCount, proposeMonth, type WorkCalendar } from '@/domain/plans';
import type { Client, ClientNote, Currency, FileLink, ID, ISODate, MonthKey, PlanLine, PlanVersion, Retainer, Task, Tone } from '@/domain/types';
import { addDays, addMonths, fmtDate, isISODate, isMonthKey } from '@/lib/dates';
import { isWebLink, newId } from '@/lib/util';
import { act, type Ctx, type UserCtx } from '../ctx';

const TONES: Tone[] = ['blush', 'butter', 'lav', 'mint', 'lilac', 'peach', 'sky'];
export function toneFor(name: string): Tone {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

/** The retainer a month's work is done under: the monthly one that covers the most of it. */
export function retainerFor(retainers: Retainer[], month: MonthKey, cal: WorkCalendar): Retainer | null {
  let best: Retainer | null = null;
  let bestDays = 0;
  for (const r of retainers) {
    const days = coverage(r, month, cal).days.length;
    if (days > bestDays || (days === bestDays && days > 0 && best && r.startOn > best.startOn)) {
      best = r;
      bestDays = days;
    }
  }
  return bestDays > 0 ? best : null;
}

// ---------------------------------------------------------------- clients

export interface ClientInput {
  name: string;
  industryId?: ID | null;
  city?: string;
  country?: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  accountManagerId?: ID | null;
  status?: Client['status'];
  since?: ISODate;
  currency?: Currency;
  gstin?: string | null;
  stateCode?: string | null;
  billingAddress?: string;
  billsWithGst?: boolean;
  driveUrl?: string | null;
  tone?: Tone;
  /**
   * Only when adding: the dates the work runs between. A retainer for them is made with the
   * client, with no fee set, so the plan has months to owe work for from the start. The fee
   * and the rest are set on the Retainer tab by whoever handles the client's money.
   */
  period?: { startOn: ISODate; endOn: ISODate } | null;
}

function cleanClient(c: Ctx, input: ClientInput, base?: Client): Omit<Client, 'id' | 'tenantId'> {
  const name = (input.name ?? base?.name ?? '').trim();
  if (!name) c.invalid('Enter the client’s name.');
  const currency = input.currency ?? base?.currency ?? c.tenant.baseCurrency;
  if (!c.tenant.currencies.includes(currency)) c.invalid(`${currency} is not switched on for this workspace.`);
  const country = (input.country ?? base?.country ?? c.tenant.country).trim() || c.tenant.country;
  const billsWithGst = input.billsWithGst ?? base?.billsWithGst ?? country === c.tenant.country;
  const accountManagerId = input.accountManagerId === undefined ? (base?.accountManagerId ?? null) : input.accountManagerId;
  c.needPerson(accountManagerId, 'account manager');
  if (input.industryId) c.get('industries', input.industryId, 'industry');
  if (input.driveUrl?.trim() && !isWebLink(input.driveUrl)) c.invalid('The folder link starts with https://');
  const dup = c.all('clients').find((x) => x.id !== base?.id && !x.archivedAt && x.name.trim().toLowerCase() === name.toLowerCase());
  if (dup) c.conflict(`A client called ${dup.name} already exists.`, { id: dup.id });
  return {
    name,
    industryId: input.industryId === undefined ? (base?.industryId ?? null) : input.industryId,
    city: (input.city ?? base?.city ?? '').trim(),
    country,
    tone: input.tone ?? base?.tone ?? toneFor(name),
    contactName: (input.contactName ?? base?.contactName ?? '').trim(),
    contactPhone: (input.contactPhone ?? base?.contactPhone ?? '').trim(),
    contactEmail: (input.contactEmail ?? base?.contactEmail ?? '').trim(),
    accountManagerId,
    status: input.status ?? base?.status ?? 'onboarding',
    since: input.since ?? base?.since ?? c.today,
    leadId: base?.leadId ?? null,
    currency,
    gstin: (input.gstin === undefined ? (base?.gstin ?? null) : input.gstin)?.trim().toUpperCase() || null,
    stateCode: (input.stateCode === undefined ? (base?.stateCode ?? null) : input.stateCode) || null,
    billingAddress: (input.billingAddress ?? base?.billingAddress ?? '').trim(),
    billsWithGst,
    driveUrl: (input.driveUrl === undefined ? (base?.driveUrl ?? null) : input.driveUrl)?.trim() || null,
    createdAt: base?.createdAt ?? c.now,
    archivedAt: base?.archivedAt ?? null,
    ...(base?.sample ? { sample: true } : {}),
  };
}

/** Used by `createClient` and by turning a lead into a client. */
export function insertClient(c: UserCtx, input: ClientInput, leadId: ID | null = null): Client {
  c.need('clients.create');
  let row = c.add('clients', { ...cleanClient(c, input), leadId });
  c.refreshAccess();
  c.audit('client', row.id, 'created', `Added client ${row.name}`);
  if (input.period) {
    insertRetainer(c, row, { name: 'Monthly retainer', amount: 0, cycle: 'monthly', startOn: input.period.startOn, endOn: input.period.endOn });
    if (input.period.startOn <= c.today) row = c.set('clients', row.id, { status: 'active' });
  }
  c.notify(row.accountManagerId, 'system', `You are the account manager for ${row.name}`, 'A new client was added to your list.', `/clients/${row.id}`);
  return row;
}

export const createClient = (input: ClientInput) => act((c: UserCtx) => insertClient(c, input));

export const updateClient = (id: ID, input: Partial<ClientInput>) =>
  act((c: UserCtx) => {
    const before = c.get('clients', id, 'client');
    c.check(canEditClient(c.acc, before));
    // Handing a client to another account manager is a wider decision than editing it.
    if (input.accountManagerId !== undefined && input.accountManagerId !== before.accountManagerId && c.scope('clients.edit') !== 'all') c.forbid('Only someone who can edit every client can change the account manager.');
    const row = c.put('clients', { ...before, ...cleanClient(c, { ...input, name: input.name ?? before.name }, before) });
    c.audit('client', id, 'edited', `Edited ${row.name}`, before, row);
    if (row.accountManagerId !== before.accountManagerId) c.notify(row.accountManagerId, 'system', `You are the account manager for ${row.name}`, 'The client was handed to you.', `/clients/${row.id}`);
    return row;
  });

export const archiveClient = (id: ID, archived: boolean) =>
  act((c: UserCtx) => {
    const before = c.get('clients', id, 'client');
    c.check(canEditClient(c.acc, before) && c.scope('clients.edit') === 'all', 'Only someone who can edit every client can archive one.');
    if (archived) {
      const open = c.all('tasks').filter((t) => t.clientId === id && !t.completedAt && !t.cancelledAt).length;
      if (open) c.invalid(`${before.name} still has ${open} open task${open === 1 ? '' : 's'}. Finish or drop them first.`);
    }
    const row = c.set('clients', id, { archivedAt: archived ? c.now : null });
    c.audit('client', id, archived ? 'archived' : 'restored', `${archived ? 'Archived' : 'Restored'} ${row.name}`);
    return row;
  });

// ---------------------------------------------------------------- notes and files

export const addClientNote = (clientId: ID, body: string, pinned = false) =>
  act((c: UserCtx) => {
    const client = c.get('clients', clientId, 'client');
    c.check(canEditClient(c.acc, client));
    if (!body.trim()) c.invalid('Write the note first.');
    return c.add('clientNotes', { clientId, body: body.trim(), authorId: c.me, at: c.now, pinned });
  });

export const updateClientNote = (id: ID, patch: Partial<Pick<ClientNote, 'body' | 'pinned'>>) =>
  act((c: UserCtx) => {
    const note = c.get('clientNotes', id, 'note');
    c.check(canEditClient(c.acc, c.get('clients', note.clientId, 'client')));
    if (patch.body !== undefined && !patch.body.trim()) c.invalid('A note cannot be empty.');
    return c.set('clientNotes', id, { ...(patch.body !== undefined ? { body: patch.body.trim() } : {}), ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}) });
  });

export const deleteClientNote = (id: ID) =>
  act((c: UserCtx) => {
    const note = c.get('clientNotes', id, 'note');
    c.check(canEditClient(c.acc, c.get('clients', note.clientId, 'client')) && (note.authorId === c.me || c.scope('clients.edit') === 'all'), 'Only its author can delete a note.');
    c.del('clientNotes', id);
  });

export const addFileLink = (input: { clientId: ID | null; taskId: ID | null; name: string; url: string; kind: FileLink['kind'] }) =>
  act((c: UserCtx) => {
    if (!input.clientId && !input.taskId) c.invalid('A file belongs to a client or a task.');
    const name = input.name.trim();
    const url = input.url.trim();
    if (!name) c.invalid('Give the file a name.');
    if (!/^https?:\/\//i.test(url)) c.invalid('Paste the full link, starting with https://');
    let clientId = input.clientId;
    if (input.taskId) {
      const task = c.get('tasks', input.taskId, 'task');
      // Anyone who can see a task can attach to it: that is how work is handed over.
      c.check(canSeeTask(c.acc, task));
      clientId = task.clientId;
    } else {
      c.check(canEditClient(c.acc, c.get('clients', input.clientId, 'client')));
    }
    return c.add('fileLinks', { clientId, taskId: input.taskId, name, url, kind: input.kind, addedBy: c.me, at: c.now });
  });

export const removeFileLink = (id: ID) =>
  act((c: UserCtx) => {
    const f = c.get('fileLinks', id, 'file');
    const client = f.clientId ? c.find('clients', f.clientId) : undefined;
    c.check(f.addedBy === c.me || (client != null && canEditClient(c.acc, client)), 'Only the person who added a file, or the client’s manager, can remove it.');
    c.del('fileLinks', id);
  });

// ---------------------------------------------------------------- retainers

export interface RetainerInput {
  name: string;
  packageId?: ID | null;
  amount: number;
  currency?: Currency;
  cycle: Retainer['cycle'];
  startOn: ISODate;
  endOn: ISODate;
  billingDay?: number;
  hoursPerMonth?: number | null;
}

function needMoney(c: UserCtx, client: Client): void {
  c.check(canEditClient(c.acc, client));
  c.need('clients.money', 'You cannot see or change what a client pays.');
}

export function insertRetainer(c: UserCtx, client: Client, input: RetainerInput): Retainer {
  const name = input.name.trim();
  if (!name) c.invalid('Name the retainer.');
  if (!isISODate(input.startOn) || !isISODate(input.endOn)) c.invalid('Choose the start and end dates.');
  if (input.endOn < input.startOn) c.invalid('The end date is before the start date.');
  if (!(input.amount >= 0)) c.invalid('Enter the amount.');
  const billingDay = Math.round(input.billingDay ?? 1);
  if (billingDay < 1 || billingDay > 28) c.invalid('The billing day is a day of the month from 1 to 28.');
  if (input.packageId) c.get('packages', input.packageId, 'package');
  const overlap = c.all('retainers').find((r) => r.clientId === client.id && r.cycle === 'monthly' && input.cycle === 'monthly' && r.status === 'active' && r.startOn <= input.endOn && input.startOn <= r.endOn);
  if (overlap) c.conflict(`${client.name} already has a retainer running in those dates (${overlap.name}). Renew or end that one instead.`, { id: overlap.id });
  const row = c.add('retainers', {
    clientId: client.id,
    packageId: input.packageId ?? null,
    name,
    amount: input.amount,
    currency: input.currency ?? client.currency,
    cycle: input.cycle,
    startOn: input.startOn,
    endOn: input.endOn,
    billingDay,
    hoursPerMonth: input.hoursPerMonth ?? null,
    status: 'active',
    endedOn: null,
    pauses: [],
    renewals: [],
    createdAt: c.now,
  });
  c.audit('client', client.id, 'retainer_added', `Added retainer ${name} for ${client.name}`);
  return row;
}

export const addRetainer = (clientId: ID, input: RetainerInput) =>
  act((c: UserCtx) => {
    const client = c.get('clients', clientId, 'client');
    needMoney(c, client);
    const row = insertRetainer(c, client, input);
    if (client.status === 'onboarding' && input.startOn <= c.today) c.set('clients', clientId, { status: 'active' });
    return row;
  });

export const updateRetainer = (id: ID, patch: Partial<Pick<Retainer, 'name' | 'amount' | 'billingDay' | 'hoursPerMonth' | 'packageId' | 'startOn' | 'endOn'>>) =>
  act((c: UserCtx) => {
    const before = c.get('retainers', id, 'retainer');
    const client = c.get('clients', before.clientId, 'client');
    needMoney(c, client);
    if (before.status === 'ended') c.invalid('This retainer has ended. Add a new one instead.');
    const next = { ...before, ...patch };
    if (!next.name.trim()) c.invalid('Name the retainer.');
    if (next.endOn < next.startOn) c.invalid('The end date is before the start date.');
    if (next.billingDay < 1 || next.billingDay > 28) c.invalid('The billing day is a day of the month from 1 to 28.');
    if (!(next.amount >= 0)) c.invalid('Enter the amount.');
    // The start date decides which months were promised and billed: it stays once a month has been invoiced.
    if (patch.startOn && patch.startOn !== before.startOn && c.all('invoices').some((i) => i.retainerId === id && i.status === 'approved')) c.invalid('The start date cannot change once an invoice has been approved for this retainer.');
    const row = c.put('retainers', next);
    c.audit('client', client.id, 'retainer_edited', `Edited retainer ${row.name} for ${client.name}`, before, row);
    return row;
  });

export const renewRetainer = (id: ID, input: { endOn: ISODate; amount?: number }) =>
  act((c: UserCtx) => {
    const before = c.get('retainers', id, 'retainer');
    const client = c.get('clients', before.clientId, 'client');
    needMoney(c, client);
    if (before.status === 'ended') c.invalid('This retainer has ended. Add a new one instead.');
    if (!isISODate(input.endOn) || input.endOn <= before.endOn) c.invalid('The new end date must be after the current one.');
    const amount = input.amount ?? before.amount;
    if (!(amount >= 0)) c.invalid('Enter the amount.');
    const row = c.put('retainers', { ...before, endOn: input.endOn, amount, renewals: [...before.renewals, { at: c.now, by: c.me, previousEndOn: before.endOn, previousAmount: before.amount }] });
    if (client.status !== 'active') c.set('clients', client.id, { status: 'active' });
    c.audit('client', client.id, 'retainer_renewed', `Renewed ${row.name} for ${client.name} to ${input.endOn}`, before, row);
    // A retainer renewed after it lapsed owes this month's work again.
    const created = c.tenant.settings.autoCreateMonth ? createMonthFor(c, client, c.month).length : 0;
    return { retainer: row, created };
  });

export const pauseRetainer = (id: ID, input: { from: ISODate; to: ISODate | null; reason: string }) =>
  act((c: UserCtx) => {
    const before = c.get('retainers', id, 'retainer');
    const client = c.get('clients', before.clientId, 'client');
    needMoney(c, client);
    if (before.status === 'ended') c.invalid('This retainer has ended.');
    if (!isISODate(input.from)) c.invalid('Choose the first paused day.');
    if (input.to != null && input.to < input.from) c.invalid('The pause ends before it starts.');
    if (input.from > before.endOn) c.invalid('The pause starts after the retainer ends.');
    if (before.pauses.some((p) => (p.to == null || p.to >= input.from) && (input.to == null || p.from <= input.to))) c.invalid('That overlaps a pause already on this retainer.');
    const row = c.put('retainers', { ...before, pauses: [...before.pauses, { from: input.from, to: input.to, reason: input.reason.trim() }].sort((a, b) => (a.from < b.from ? -1 : 1)) });
    if (input.from <= c.today && (input.to == null || input.to >= c.today)) c.set('clients', client.id, { status: 'paused' });
    c.audit('client', client.id, 'retainer_paused', `Paused ${row.name} for ${client.name} from ${fmtDate(input.from)}${input.to ? ` to ${fmtDate(input.to)}` : ''}`);
    return row;
  });

/** End an open pause: `on` is the first day the retainer runs again. */
export const resumeRetainer = (id: ID, on: ISODate) =>
  act((c: UserCtx) => {
    const before = c.get('retainers', id, 'retainer');
    const client = c.get('clients', before.clientId, 'client');
    needMoney(c, client);
    const i = before.pauses.findIndex((p) => p.to == null || p.to >= on);
    if (i < 0) c.invalid('This retainer is not paused.');
    const p = before.pauses[i];
    if (on <= p.from) c.invalid('It resumes after the pause begins. To undo the pause, remove it.');
    const pauses = before.pauses.map((x, j) => (j === i ? { ...x, to: addDays(on, -1) } : x));
    const row = c.put('retainers', { ...before, pauses });
    if (on <= c.today && client.status === 'paused') c.set('clients', client.id, { status: 'active' });
    c.audit('client', client.id, 'retainer_resumed', `Resumed ${row.name} for ${client.name} from ${fmtDate(on)}`);
    const created = on <= c.today && c.tenant.settings.autoCreateMonth ? createMonthFor(c, client, c.month).length : 0;
    return { retainer: row, created };
  });

export const removePause = (id: ID, from: ISODate) =>
  act((c: UserCtx) => {
    const before = c.get('retainers', id, 'retainer');
    const client = c.get('clients', before.clientId, 'client');
    needMoney(c, client);
    const row = c.put('retainers', { ...before, pauses: before.pauses.filter((p) => p.from !== from) });
    if (client.status === 'paused') c.set('clients', client.id, { status: 'active' });
    c.audit('client', client.id, 'retainer_pause_removed', `Removed a pause from ${row.name} for ${client.name}`);
    return row;
  });

export const endRetainer = (id: ID, on: ISODate, markClientEnded: boolean) =>
  act((c: UserCtx) => {
    const before = c.get('retainers', id, 'retainer');
    const client = c.get('clients', before.clientId, 'client');
    needMoney(c, client);
    if (before.status === 'ended') c.invalid('This retainer has already ended.');
    if (!isISODate(on) || on < before.startOn) c.invalid('The last day cannot be before the retainer started.');
    const row = c.put('retainers', { ...before, status: 'ended', endedOn: on < before.endOn ? on : before.endOn });
    if (markClientEnded) c.set('clients', client.id, { status: 'ended' });
    c.audit('client', client.id, 'retainer_ended', `Ended ${row.name} for ${client.name} on ${row.endedOn}`);
    return row;
  });

// ---------------------------------------------------------------- plans

export interface PlanInput {
  effectiveMonth: MonthKey;
  /** A line with an empty `key` is new. A line with `once` is owed in `effectiveMonth` alone. */
  lines: PlanLine[];
  /**
   * False for a whole plan that makes one batch and is invisible to every other month. Left
   * out, a plan repeats, unless it replaces one that did not and every line is still one-time.
   */
  repeats?: boolean;
  note?: string;
}

function cleanLines(c: Ctx, lines: PlanLine[]): PlanLine[] {
  const seen = new Set<string>();
  return lines.map((l, i) => {
    const name = l.name.trim();
    const type = l.type.trim() || name;
    if (!name) c.invalid(`Line ${i + 1} needs a name.`);
    const board = c.get('boards', l.boardId, 'board');
    if (board.archivedAt) c.invalid(`${board.name} is archived. Choose another board for ${name}.`);
    if (!Number.isInteger(l.count) || l.count < 0 || l.count > 300) c.invalid(`${name}: the count is a whole number from 0 to 300.`);
    if (!(l.estimateMin >= 0)) c.invalid(`${name}: enter how long one takes.`);
    if ((l.rhythm.kind === 'by_day' || l.rhythm.kind === 'on_day') && (!Number.isInteger(l.rhythm.day) || l.rhythm.day < 1 || l.rhythm.day > 31)) c.invalid(`${name}: the day of the month is from 1 to 31.`);
    c.needPerson(l.ownerId, 'owner');
    c.needPerson(l.reviewerId, 'reviewer');
    c.needPerson(l.copyId, 'copywriter');
    const key = l.key && !seen.has(l.key) ? l.key : newId('pl');
    seen.add(key);
    return { key, name, description: l.description.trim(), boardId: l.boardId, type, count: l.count, rhythm: l.rhythm, ownerId: l.ownerId ?? null, reviewerId: l.reviewerId ?? null, copyId: l.copyId ?? null, estimateMin: Math.round(l.estimateMin), platforms: l.platforms ?? [], icon: l.icon || 'file', ...(l.once ? { once: true } : {}) };
  });
}

/** Plan tasks of a month that the plan in force no longer asks for and nobody has started. */
export function surplusTasks(c: Ctx, client: Client, month: MonthKey): Task[] {
  const version = planFor(
    c.all('planVersions').filter((v) => v.clientId === client.id),
    month,
  );
  const retainer = retainerFor(
    c.all('retainers').filter((r) => r.clientId === client.id),
    month,
    c.cal,
  );
  const cov = retainer ? coverage(retainer, month, c.cal) : null;
  const tasks = c.all('tasks').filter((t) => t.clientId === client.id && t.workMonth === month && t.origin === 'plan' && !t.cancelledAt && !t.completedAt && c.kindOf(t.stageId) === 'todo');
  const out: Task[] = [];
  for (const t of tasks) {
    const line = version?.lines.find((l) => l.key === t.planLineKey);
    if (!line || !cov) {
      out.push(t);
      continue;
    }
    if ((t.seq ?? 0) > plannedCount(line, cov, c.tenant.settings.prorateMonth)) out.push(t);
  }
  return out;
}

/**
 * Create a month's tasks for a client from the plan in force. Adds only what is missing,
 * so it is safe to run twice. Returns the tasks it added.
 */
export function createMonthFor(c: Ctx, client: Client, month: MonthKey): Task[] {
  if (client.archivedAt || client.status === 'ended') return [];
  const version = planFor(
    c.all('planVersions').filter((v) => v.clientId === client.id),
    month,
  );
  if (!version) return [];
  const retainer = retainerFor(
    c.all('retainers').filter((r) => r.clientId === client.id),
    month,
    c.cal,
  );
  if (!retainer) return [];
  const existing = c.all('tasks').filter((t) => t.clientId === client.id && t.workMonth === month && t.origin === 'plan');
  const proposal = proposeMonth({ client, retainer, version, month, existing, stagesOf: c.stagesOf, cal: c.cal, prorate: c.tenant.settings.prorateMonth, today: c.today, now: c.now, tz: c.tz, actorId: c.actor.id, newId: () => newId('tk') });
  if (!proposal.tasks.length) return [];
  c.addMany('tasks', proposal.tasks);
  for (const t of proposal.tasks) c.add('taskEvents', { taskId: t.id, at: c.now, actorId: c.actor.id, kind: 'created', text: `Created from the plan for ${month}` });
  return proposal.tasks;
}

export const savePlan = (clientId: ID, input: PlanInput) =>
  act((c: UserCtx) => {
    const client = c.get('clients', clientId, 'client');
    c.check(canEditPlan(c.acc, client));
    if (!isMonthKey(input.effectiveMonth)) c.invalid('Choose the month the plan starts from.');
    if (input.effectiveMonth < c.month) c.invalid('A plan cannot change a month that has already passed. Start it from this month or a later one.');
    if (input.effectiveMonth > addMonths(c.month, 12)) c.invalid('Start the plan within the next twelve months.');
    const lines = cleanLines(c, input.lines);
    const mine = c.all('planVersions').filter((v) => v.clientId === clientId);
    const same = mine.find((v) => v.effectiveMonth === input.effectiveMonth);
    const repeats = input.repeats ?? !(same?.repeats === false && lines.every((l) => l.once));
    let version: PlanVersion;
    if (same) version = c.put('planVersions', { ...same, lines, repeats, note: (input.note ?? '').trim(), createdAt: c.now, createdBy: c.me });
    else version = c.add('planVersions', { clientId, effectiveMonth: input.effectiveMonth, lines, repeats, note: (input.note ?? '').trim(), createdAt: c.now, createdBy: c.me });
    const count = (list: PlanLine[]) => list.reduce((n, l) => n + l.count, 0);
    const monthly = count(lines.filter((l) => repeats && !l.once));
    const single = count(lines) - monthly;
    c.audit('plan', clientId, same ? 'edited' : 'created', `${same ? 'Changed' : 'Set'} ${client.name}’s plan from ${input.effectiveMonth}: ${[monthly || !single ? `${monthly} deliverables a month` : '', single ? `${single} one time` : ''].filter(Boolean).join(' and ')}`, same?.lines, lines);
    // A plan for this month brings this month's boards in line with it at once. So does a plan for
    // a month to come whose tasks were created ahead of time: what is on the boards follows the plan.
    const onBoards = input.effectiveMonth === c.month || c.all('tasks').some((t) => t.clientId === clientId && t.workMonth === input.effectiveMonth && t.origin === 'plan');
    let created: Task[] = [];
    let surplus: Task[] = [];
    if (onBoards) {
      created = createMonthFor(c, client, input.effectiveMonth);
      surplus = surplusTasks(c, client, input.effectiveMonth);
    }
    // Later months that were given a plan of their own keep it: this save does not reach them.
    const later = mine
      .map((v) => v.effectiveMonth)
      .filter((m) => m > input.effectiveMonth)
      .sort();
    return { version, created: created.length, surplus: surplus.map((t) => t.id), onBoards, later };
  });

export const createMonth = (clientId: ID, month: MonthKey) =>
  act((c: UserCtx) => {
    const client = c.get('clients', clientId, 'client');
    c.check(canEditPlan(c.acc, client) || (canSeeClient(c.acc, client) && c.can('tasks.create')), 'You cannot create tasks from this client’s plan.');
    if (!isMonthKey(month)) c.invalid('Choose a month.');
    if (month > addMonths(c.month, 2)) c.invalid('Tasks can be created up to two months ahead.');
    const tasks = createMonthFor(c, client, month);
    if (tasks.length) c.audit('plan', clientId, 'month_created', `Created ${tasks.length} task${tasks.length === 1 ? '' : 's'} for ${client.name} for ${month}`);
    return tasks.length;
  });

/** Create this month for every client whose plan and retainer call for it. */
export const createMonthForAll = (month: MonthKey) =>
  act((c: UserCtx) => {
    if (c.scope('plans.edit') !== 'all') c.forbid('Only someone who can set every client’s deliverables can run the whole month.');
    let total = 0;
    let clients = 0;
    for (const client of c.all('clients')) {
      const n = createMonthFor(c, client, month).length;
      if (n) {
        total += n;
        clients++;
      }
    }
    if (total) c.audit('plan', null, 'month_created', `Created ${total} tasks for ${clients} client${clients === 1 ? '' : 's'} for ${month}`);
    return { tasks: total, clients };
  });

