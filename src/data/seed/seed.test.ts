/**
 * The sample data has to be believable to the code, not only to the eye: every reference
 * resolves inside its own workspace, every number that must be unique is, nothing has
 * happened in the future, and the app's own jobs find nothing left to do.
 *
 * The same checks run for an ordinary day and for the days that break date arithmetic:
 * the 1st of a month, the last day of one, January, the start of a financial year, a leap day.
 */
import { describe, expect, it } from 'vitest';
import { addDays, addMonths, dateOfTs, monthKey, tsOf, type ISODate, type MonthKey, type TS } from '@/lib/dates';
import { ageBucket, docNumber, fyOf, invoiceState, invoiceTotal, periodsDue } from '@/domain/billing';
import { capacityOn, loadFor } from '@/domain/capacity';
import { followBucket } from '@/domain/leads';
import { bookOf, carriedInto, paceOf } from '@/domain/months';
import { coverage, monthsDue, planFor, proposeMonth, retainerState, type WorkCalendar } from '@/domain/plans';
import { ROLE_TEMPLATES } from '@/domain/permissions';
import type { ID, Retainer, Stage, TableName, Tables } from '@/domain/types';
import { buildSeed, SEED, SITUATIONS } from './index';

const KOLKATA = 'Asia/Kolkata';
const at = (today: ISODate, time: string): TS => tsOf(today, time, KOLKATA);

/** The clock the app is first opened on, then the awkward ones. */
const DATES: Array<[label: string, today: ISODate, time: string]> = [
  ['an ordinary working day', '2026-12-02', '11:20'],
  ['the middle of a month', '2026-11-18', '15:00'],
  ['the 1st of a month (a Sunday)', '2026-11-01', '09:05'],
  ['the last day of a month', '2026-10-31', '17:45'],
  ['a day in January', '2027-01-15', '10:30'],
  ['New Year’s Day', '2027-01-01', '08:00'],
  ['the first day of a financial year', '2027-04-01', '12:00'],
  ['the 1st of March, after a short February', '2027-03-01', '10:00'],
  ['a leap day', '2028-02-29', '16:10'],
  ['ten minutes into a new month', '2026-09-01', '00:10'],
  ['late on the last evening of a year', '2026-12-31', '23:50'],
];

type AnyRow = { id: string; tenantId?: string; sample?: boolean } & Record<string, unknown>;

/** Timestamps that are allowed to lie ahead of now. Everything else has already happened. */
const MAY_BE_AHEAD = new Set(['dueAt', 'publishAt', 'expiresAt']);
const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

function calendarFor(T: Tables, tenantId: ID): WorkCalendar {
  // The app's rule (data/derive.ts): the default shift's weekly offs, and the holiday list.
  const shifts = T.shifts.filter((s) => s.tenantId === tenantId && !s.archivedAt);
  const shift = shifts.find((s) => s.isDefault) ?? shifts[0] ?? null;
  const off = new Set<number>();
  if (shift) shift.days.forEach((d, i) => d == null && off.add(i));
  else off.add(0);
  return { off, holidays: new Set(T.holidays.filter((h) => h.tenantId === tenantId).map((h) => h.date)) };
}

/** The app's rule (data/actions/clients.ts): the retainer that covers the most of the month. */
function retainerFor(retainers: Retainer[], month: MonthKey, cal: WorkCalendar): Retainer | null {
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

/** Everything wrong with a seed, as sentences. An empty list is a pass. */
function problemsIn(T: Tables, today: ISODate, now: TS): string[] {
  const out: string[] = [];
  const seen = new Map<string, number>();
  const bad = (rule: string, detail: string) => {
    const n = (seen.get(rule) ?? 0) + 1;
    seen.set(rule, n);
    if (n <= 4) out.push(`${rule}: ${detail}`);
    else if (n === 5) out.push(`${rule}: … and more`);
  };
  const nowMs = Date.parse(now);
  const tenants = new Map(T.tenants.map((t) => [t.id, t]));
  const tzOf = (tenantId: ID) => tenants.get(tenantId)?.timezone ?? KOLKATA;
  const todayOf = (tenantId: ID) => (tenantId === SEED.reformTenantId ? today : dateOfTs(now, tzOf(tenantId)));

  // ---- every table: unique ids, a real tenant, the sample mark, nothing in the future
  const ids = {} as Record<TableName, Map<ID, Set<ID>>>;
  for (const [name, rows] of Object.entries(T) as Array<[TableName, AnyRow[]]>) {
    const all = new Set<string>();
    const byTenant = new Map<ID, Set<ID>>();
    ids[name] = byTenant;
    for (const row of rows) {
      if (all.has(row.id)) bad('ids are unique in a table', `${name} ${row.id}`);
      all.add(row.id);
      if (row.sample !== true) bad('every row is marked as sample data', `${name} ${row.id}`);
      if (name !== 'users' && name !== 'tenants') {
        if (!row.tenantId || !tenants.has(row.tenantId)) bad('every row belongs to a tenant that exists', `${name} ${row.id} → ${String(row.tenantId)}`);
        else {
          let set = byTenant.get(row.tenantId);
          if (!set) byTenant.set(row.tenantId, (set = new Set()));
          set.add(row.id);
        }
      }
      const walk = (v: unknown, key: string, path: string) => {
        if (typeof v === 'string') {
          if (TS_RE.test(v) && !MAY_BE_AHEAD.has(key) && Date.parse(v) > nowMs) bad('nothing has happened after now', `${name} ${row.id} ${path} = ${v}`);
        } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, key, `${path}[${i}]`));
        else if (v && typeof v === 'object') for (const [k2, x] of Object.entries(v)) walk(x, k2, `${path}.${k2}`);
      };
      walk(row, '', '');
    }
  }

  const memberUsers = new Map<ID, Set<ID>>();
  const memberBy = new Map<string, Tables['members'][number]>();
  for (const m of T.members) {
    let set = memberUsers.get(m.tenantId);
    if (!set) memberUsers.set(m.tenantId, (set = new Set()));
    if (set.has(m.userId)) bad('one seat per person per tenant', `${m.tenantId} ${m.userId}`);
    set.add(m.userId);
    memberBy.set(`${m.tenantId}:${m.userId}`, m);
  }
  const users = new Set(T.users.map((u) => u.id));

  /** A reference to a row of `table`, which must be in the same tenant. */
  const ref = (from: string, table: TableName, tenantId: ID, id: ID | null | undefined) => {
    if (id == null) return;
    if (!ids[table].get(tenantId)?.has(id)) bad('every reference resolves inside its own tenant', `${from} → ${table} ${id}`);
  };
  /** A reference to a person, who must hold a seat in the same tenant. */
  const who = (from: string, tenantId: ID, userId: ID | null | undefined) => {
    if (userId == null) return;
    if (!memberUsers.get(tenantId)?.has(userId)) bad('every person referred to is a member of that tenant', `${from} → ${userId}`);
  };
  const order = (rule: string, from: string, earlier: string | null | undefined, later: string | null | undefined) => {
    if (earlier && later && Date.parse(later) < Date.parse(earlier)) bad(rule, `${from}: ${later} is before ${earlier}`);
  };

  // ---- people and configuration
  for (const m of T.members) {
    const f = `members ${m.id}`;
    if (!users.has(m.userId)) bad('every seat has a user', f);
    ref(f, 'roles', m.tenantId, m.roleId);
    ref(f, 'shifts', m.tenantId, m.shiftId);
    m.boardIds.forEach((b) => ref(f, 'boards', m.tenantId, b));
    who(`${f} manager`, m.tenantId, m.managerId);
    if (m.leftOn && m.leftOn < m.joinedOn) bad('nobody leaves before joining', f);
    if ((m.status === 'deactivated') !== (m.leftOn != null && m.leftOn <= todayOf(m.tenantId))) bad('deactivated means left, and only that', f);
  }
  for (const b of T.boards) who(`boards ${b.id} lead`, b.tenantId, b.leadId);
  for (const s of T.stages) ref(`stages ${s.id}`, 'boards', s.tenantId, s.boardId);
  for (const s of T.services) ref(`services ${s.id}`, 'boards', s.tenantId, s.boardId);
  for (const p of T.packages) p.lines.forEach((l) => ref(`packages ${p.id}`, 'boards', p.tenantId, l.boardId));
  for (const t of T.tenants) {
    const roles = T.roles.filter((r) => r.tenantId === t.id);
    if (roles.filter((r) => r.system === 'owner').length !== 1) bad('one owner role per tenant', t.id);
    const owner = roles.find((r) => r.system === 'owner');
    if (!T.members.some((m) => m.tenantId === t.id && m.status === 'active' && m.roleId === owner?.id)) bad('someone holds the owner role', t.id);
    const defaults = T.shifts.filter((s) => s.tenantId === t.id && s.isDefault);
    if (defaults.length !== 1) bad('one default shift per tenant', t.id);
    // The plans were laid out on this calendar; capacity must agree with it about weekly offs.
    const cal = calendarFor(T, t.id);
    t.settings.capacity.forEach((min, day) => {
      if ((min === 0) !== cal.off.has(day)) bad('capacity and the default shift agree on the weekly offs', `${t.id} weekday ${day}`);
    });
    for (const board of T.boards.filter((b) => b.tenantId === t.id)) {
      const stages = T.stages.filter((s) => s.boardId === board.id).sort((a, b) => a.position - b.position);
      if (stages[0]?.kind !== 'todo') bad('a board starts with a to-do stage', board.id);
      if (stages[stages.length - 1]?.kind !== 'done') bad('a board ends with a done stage', board.id);
      if (stages.filter((s) => s.kind === 'done').length !== 1) bad('a board has one done stage', board.id);
      if (stages.filter((s) => s.main).length !== 1) bad('a board has one main stage', board.id);
    }
  }

  // ---- leads
  const leadStageType = new Map(T.leadStages.map((s) => [s.id, s.type]));
  const leadById = new Map(T.leads.map((l) => [l.id, l]));
  const phones = new Set<string>();
  for (const l of T.leads) {
    const f = `leads ${l.id}`;
    ref(f, 'industries', l.tenantId, l.industryId);
    ref(f, 'leadSources', l.tenantId, l.sourceId);
    ref(f, 'leadStages', l.tenantId, l.stageId);
    ref(f, 'lostReasons', l.tenantId, l.lostReasonId);
    ref(f, 'packages', l.tenantId, l.packageId);
    ref(f, 'clients', l.tenantId, l.clientId);
    l.serviceIds.forEach((s) => ref(f, 'services', l.tenantId, s));
    who(`${f} owner`, l.tenantId, l.ownerId);
    who(`${f} createdBy`, l.tenantId, l.createdBy);
    if (!/^\d{10,14}$/.test(l.phone)) bad('a lead phone is digits with a country code', `${f} ${l.phone}`);
    if (phones.has(`${l.tenantId}:${l.phone}`)) bad('lead phones are unique in a tenant', `${f} ${l.phone}`);
    phones.add(`${l.tenantId}:${l.phone}`);
    const type = leadStageType.get(l.stageId);
    if ((type === 'won') !== (l.wonAt != null)) bad('wonAt is set exactly when the lead is won', f);
    if ((type === 'lost') !== (l.lostAt != null)) bad('lostAt is set exactly when the lead is lost', f);
    if (type !== 'lost' && l.lostReasonId) bad('only a lost lead has a lost reason', f);
    if (l.clientId && T.clients.find((c) => c.id === l.clientId)?.leadId !== l.id) bad('a lead and the client it became point at each other', f);
    order('a lead is answered after it arrives', f, l.createdAt, l.firstResponseAt);
    order('a lead enters its stage after it arrives', f, l.createdAt, l.stageSince);
  }
  const memberPhones = new Set<string>();
  for (const m of T.members) {
    if (memberPhones.has(`${m.tenantId}:${m.hr.phone}`)) bad('staff phones are unique in a tenant', `members ${m.id}`);
    memberPhones.add(`${m.tenantId}:${m.hr.phone}`);
  }
  for (const f0 of T.followUps) {
    const f = `followUps ${f0.id}`;
    ref(f, 'leads', f0.tenantId, f0.leadId);
    who(`${f} owner`, f0.tenantId, f0.ownerId);
    who(`${f} doneBy`, f0.tenantId, f0.doneBy);
    who(`${f} createdBy`, f0.tenantId, f0.createdBy);
    order('a follow-up is set after its lead arrives', f, leadById.get(f0.leadId)?.createdAt, f0.createdAt);
    order('a follow-up is done after it is set', f, f0.createdAt, f0.doneAt);
    if ((f0.doneAt != null) !== (f0.doneBy != null)) bad('a done follow-up says who did it', f);
    const type = leadStageType.get(leadById.get(f0.leadId)?.stageId ?? '');
    if (!f0.doneAt && type !== 'open') bad('only an open lead has a follow-up waiting', f);
  }
  for (const e of T.leadEvents) {
    const f = `leadEvents ${e.id}`;
    ref(f, 'leads', e.tenantId, e.leadId);
    ref(f, 'leadStages', e.tenantId, e.fromStageId);
    ref(f, 'leadStages', e.tenantId, e.toStageId);
    who(f, e.tenantId, e.actorId);
    order('a lead’s history starts when it arrives', f, leadById.get(e.leadId)?.createdAt, e.at);
  }

  // ---- clients, retainers, plans
  const clientById = new Map(T.clients.map((c) => [c.id, c]));
  for (const c of T.clients) {
    const f = `clients ${c.id}`;
    ref(f, 'industries', c.tenantId, c.industryId);
    ref(f, 'leads', c.tenantId, c.leadId);
    who(`${f} account manager`, c.tenantId, c.accountManagerId);
    if (c.leadId && leadById.get(c.leadId)?.clientId !== c.id) bad('a lead and the client it became point at each other', f);
  }
  for (const r of T.retainers) {
    const f = `retainers ${r.id}`;
    ref(f, 'clients', r.tenantId, r.clientId);
    ref(f, 'packages', r.tenantId, r.packageId);
    if (r.endOn < r.startOn) bad('a retainer ends after it starts', f);
    if ((r.status === 'ended') !== (r.endedOn != null)) bad('an ended retainer says when', f);
    if (r.billingDay < 1 || r.billingDay > 28) bad('a billing day is 1 to 28', f);
    r.renewals.forEach((x) => who(`${f} renewal`, r.tenantId, x.by));
    r.pauses.forEach((p) => p.to && p.to < p.from && bad('a pause ends after it starts', f));
    if (r.currency !== clientById.get(r.clientId)?.currency) bad('a retainer is in its client’s currency', f);
  }
  const lineKeys = new Map<ID, Set<ID>>();
  for (const v of T.planVersions) {
    const f = `planVersions ${v.id}`;
    ref(f, 'clients', v.tenantId, v.clientId);
    who(`${f} createdBy`, v.tenantId, v.createdBy);
    const keys = new Set<string>();
    for (const l of v.lines) {
      if (keys.has(l.key)) bad('plan line keys are unique in a version', `${f} ${l.key}`);
      keys.add(l.key);
      ref(`${f} line ${l.key}`, 'boards', v.tenantId, l.boardId);
      who(`${f} line ${l.key} owner`, v.tenantId, l.ownerId);
      who(`${f} line ${l.key} reviewer`, v.tenantId, l.reviewerId);
      who(`${f} line ${l.key} copy`, v.tenantId, l.copyId);
      let set = lineKeys.get(v.clientId);
      if (!set) lineKeys.set(v.clientId, (set = new Set()));
      set.add(l.key);
    }
  }
  for (const n of T.clientNotes) {
    ref(`clientNotes ${n.id}`, 'clients', n.tenantId, n.clientId);
    who(`clientNotes ${n.id}`, n.tenantId, n.authorId);
  }
  for (const l of T.fileLinks) {
    ref(`fileLinks ${l.id}`, 'clients', l.tenantId, l.clientId);
    ref(`fileLinks ${l.id}`, 'tasks', l.tenantId, l.taskId);
    who(`fileLinks ${l.id}`, l.tenantId, l.addedBy);
  }

  // ---- tasks
  const stageById = new Map(T.stages.map((s) => [s.id, s]));
  const taskById = new Map(T.tasks.map((t) => [t.id, t]));
  const planKeys = new Set<string>();
  for (const t of T.tasks) {
    const f = `tasks ${t.id}`;
    ref(f, 'clients', t.tenantId, t.clientId);
    ref(f, 'boards', t.tenantId, t.boardId);
    ref(f, 'tasks', t.tenantId, t.dependsOnId);
    who(`${f} createdBy`, t.tenantId, t.createdBy);
    t.helperIds.forEach((u) => who(`${f} helper`, t.tenantId, u));
    const stage = stageById.get(t.stageId);
    if (!stage || stage.boardId !== t.boardId || stage.tenantId !== t.tenantId) bad('a task’s stage belongs to its board', f);
    const stepStages = new Set<string>();
    for (const s of t.steps) {
      if (stageById.get(s.stageId)?.boardId !== t.boardId) bad('a task’s steps belong to its board', `${f} ${s.stageId}`);
      if (stepStages.has(s.stageId)) bad('one step per stage', `${f} ${s.stageId}`);
      stepStages.add(s.stageId);
      who(`${f} step ${s.stageId}`, t.tenantId, s.userId);
      order('a step is finished after the task is created', f, t.createdAt, s.doneAt);
    }
    if (!/^\d{4}-\d{2}$/.test(t.workMonth)) bad('a work month is a month', f);
    if (t.origin === 'plan') {
      if (!t.planLineKey || t.seq == null || !t.clientId) bad('a plan task says which line and which number it is', f);
      else {
        if (!lineKeys.get(t.clientId)?.has(t.planLineKey)) bad('a plan task’s line exists in its client’s plan', `${f} ${t.planLineKey}`);
        const key = `${t.tenantId}|${t.planLineKey}|${t.workMonth}|${t.seq}`;
        if (planKeys.has(key)) bad('(plan line, work month, n) is unique in a tenant', key);
        planKeys.add(key);
      }
    } else if (t.planLineKey != null || t.seq != null) bad('only a plan task has a plan line', f);
    if ((t.origin === 'extra') !== (t.extra != null)) bad('an extra, and only an extra, has an amount', f);
    if (!t.cancelledAt && (t.completedAt != null) !== (stage?.kind === 'done')) bad('completedAt is set exactly when the stage is a done one', `${f} in ${stage?.name}`);
    if (t.cancelledAt && !t.cancelReason) bad('a dropped task says why', f);
    order('a task enters its stage after it is created', f, t.createdAt, t.stageSince);
    order('a task is finished after it is created', f, t.createdAt, t.completedAt);
    order('a task is dropped after it is created', f, t.createdAt, t.cancelledAt);
    if (t.dependsOnId) {
      const dep = taskById.get(t.dependsOnId);
      if (dep && dep.clientId !== t.clientId) bad('a task waits on a task of the same client', f);
      // Something that publishes a creative cannot be out before the creative is finished.
      if (dep && t.completedAt && !t.cancelledAt && !dep.completedAt) bad('nothing is published before the creative it carries is finished', f);
    }
    if (t.changesRequested && stage?.kind !== 'active' && stage?.kind !== 'todo') bad('changes asked for means the work is back with its owner', f);
  }
  for (const e of T.taskEvents) {
    const f = `taskEvents ${e.id}`;
    ref(f, 'tasks', e.tenantId, e.taskId);
    ref(f, 'stages', e.tenantId, e.fromStageId);
    ref(f, 'stages', e.tenantId, e.toStageId);
    who(f, e.tenantId, e.actorId);
    who(`${f} from`, e.tenantId, e.fromUserId);
    who(`${f} to`, e.tenantId, e.toUserId);
    const task = taskById.get(e.taskId);
    order('a task’s history starts when it is created', f, task?.createdAt, e.at);
    for (const sid of [e.fromStageId, e.toStageId]) if (sid && stageById.get(sid)?.boardId !== task?.boardId) bad('a stage change stays on the task’s board', f);
  }
  for (const c of T.taskComments) {
    ref(`taskComments ${c.id}`, 'tasks', c.tenantId, c.taskId);
    who(`taskComments ${c.id}`, c.tenantId, c.authorId);
    if ((c.authorId == null) === (c.authorName == null)) bad('a comment is by a member or by a named client, not both', c.id);
  }
  for (const l of T.timeLogs) {
    const f = `timeLogs ${l.id}`;
    ref(f, 'tasks', l.tenantId, l.taskId);
    who(f, l.tenantId, l.userId);
    if (!(l.minutes > 0)) bad('logged time is more than nothing', f);
    if (l.date > todayOf(l.tenantId)) bad('time is logged for a day that has happened', f);
    const m = memberBy.get(`${l.tenantId}:${l.userId}`);
    if (m && (l.date < m.joinedOn || (m.leftOn && l.date > m.leftOn))) bad('time is logged only while the person works here', `${f} ${l.userId} on ${l.date}`);
  }
  const rounds = new Map<ID, number[]>();
  const tokens = new Set<string>();
  for (const a of T.approvals) {
    const f = `approvals ${a.id}`;
    ref(f, 'tasks', a.tenantId, a.taskId);
    ref(f, 'clients', a.tenantId, a.clientId);
    who(`${f} sentBy`, a.tenantId, a.sentBy);
    who(`${f} recordedBy`, a.tenantId, a.recordedBy);
    const task = taskById.get(a.taskId);
    if (task && task.clientId !== a.clientId) bad('an approval is for its task’s client', f);
    if ((a.decision != null) !== (a.decidedAt != null)) bad('a decided approval says when', f);
    if (tokens.has(a.token)) bad('approval tokens are unique', f);
    tokens.add(a.token);
    order('an approval is sent after the task is created', f, task?.createdAt, a.sentAt);
    order('an approval is opened after it is sent', f, a.sentAt, a.openedAt);
    order('an approval is decided after it is sent', f, a.sentAt, a.decidedAt);
    order('an approval expires after it is sent', f, a.sentAt, a.expiresAt);
    if ((a.opens > 0) !== (a.openedAt != null)) bad('opens and openedAt agree', f);
    const list = rounds.get(a.taskId) ?? [];
    list.push(a.round);
    rounds.set(a.taskId, list);
  }
  for (const [taskId, list] of rounds) {
    list.sort((a, b) => a - b);
    if (list.some((r, i) => r !== i + 1)) bad('approval rounds run 1, 2, 3 with none missing', `${taskId}: ${list.join(',')}`);
    const task = taskById.get(taskId);
    const open = T.approvals.filter((a) => a.taskId === taskId && !a.decision);
    if (open.length > 1) bad('at most one approval round is waiting', taskId);
    if (open.length && open[0].round !== list.length) bad('only the latest round can be waiting', taskId);
    if (task && !task.cancelledAt && (stageById.get(task.stageId)?.kind === 'client') !== (open.length === 1)) bad('a round is waiting exactly while the task is with the client', taskId);
  }
  for (const t of T.tasks) {
    if (!t.cancelledAt && stageById.get(t.stageId)?.kind === 'client' && t.clientId && !rounds.has(t.id)) bad('a task with the client has an approval round', t.id);
  }
  for (const s of T.shoots) {
    const f = `shoots ${s.id}`;
    ref(f, 'clients', s.tenantId, s.clientId);
    who(`${f} createdBy`, s.tenantId, s.createdBy);
    s.crewIds.forEach((u) => who(`${f} crew`, s.tenantId, u));
    s.taskIds.forEach((t) => ref(f, 'tasks', s.tenantId, t));
    if (s.status === 'done' && s.date > todayOf(s.tenantId)) bad('a shoot that is done is in the past', f);
  }

  // ---- money
  const quoteNumbers = new Set<string>();
  for (const q of T.quotations) {
    const f = `quotations ${q.id}`;
    ref(f, 'leads', q.tenantId, q.leadId);
    ref(f, 'clients', q.tenantId, q.clientId);
    who(f, q.tenantId, q.createdBy);
    q.items.forEach((i) => ref(f, 'services', q.tenantId, i.serviceId));
    if (quoteNumbers.has(`${q.tenantId}:${q.number}`)) bad('quotation numbers are unique', `${f} ${q.number}`);
    quoteNumbers.add(`${q.tenantId}:${q.number}`);
    if ((q.status === 'draft') !== (q.sentAt == null)) bad('a quotation is a draft until it is sent', f);
    if ((q.status === 'accepted' || q.status === 'rejected') !== (q.decidedAt != null)) bad('a decided quotation says when', f);
  }
  const invoiceById = new Map(T.invoices.map((i) => [i.id, i]));
  const receiptById = new Map(T.receipts.map((r) => [r.id, r]));
  const retainerById = new Map(T.retainers.map((r) => [r.id, r]));
  const numbers = new Set<string>();
  const series = new Map<string, Array<{ seq: number; date: ISODate; id: ID }>>();
  const periods = new Set<string>();
  for (const i of T.invoices) {
    const f = `invoices ${i.id}`;
    const tenant = tenants.get(i.tenantId)!;
    ref(f, 'clients', i.tenantId, i.clientId);
    ref(f, 'retainers', i.tenantId, i.retainerId);
    ref(f, 'quotations', i.tenantId, i.quotationId);
    who(`${f} approvedBy`, i.tenantId, i.approvedBy);
    who(`${f} createdBy`, i.tenantId, i.createdBy);
    i.items.forEach((x) => ref(f, 'services', i.tenantId, x.serviceId));
    if (i.retainerId && retainerById.get(i.retainerId)?.clientId !== i.clientId) bad('a retainer invoice is for the retainer’s client', f);
    if ((i.origin === 'retainer') !== (i.retainerId != null && i.period != null)) bad('a retainer invoice, and only that, names its retainer and month', f);
    if (i.retainerId && i.period) {
      const key = `${i.retainerId}:${i.period}`;
      if (periods.has(key)) bad('one invoice per retainer per month', key);
      periods.add(key);
    }
    const numbered = i.status === 'approved' || i.status === 'cancelled';
    if (!numbered) {
      if (i.number != null || i.seq != null || i.fy != null || i.invoiceDate != null || i.dueDate != null || i.approvedAt != null) bad('a draft has no number and no date', f);
    } else if (!i.number || i.seq == null || !i.fy || !i.invoiceDate || !i.dueDate) bad('an approved invoice has its number and date', f);
    else {
      if (numbers.has(`${i.tenantId}:${i.number}`)) bad('invoice numbers are unique', `${f} ${i.number}`);
      numbers.add(`${i.tenantId}:${i.number}`);
      const b = tenant.settings.billing;
      if (i.fy !== fyOf(i.invoiceDate, tenant.settings.fyStartMonth)) bad('an invoice is numbered in the financial year it is dated in', `${f} ${i.number} dated ${i.invoiceDate}`);
      if (i.number !== docNumber(i.series === 'gst' ? b.gstInvoicePrefix : b.nonGstInvoicePrefix, i.fy, i.seq)) bad('an invoice number is its prefix, year and running number', `${f} ${i.number}`);
      if (i.dueDate !== addDays(i.invoiceDate, i.dueDays)) bad('an invoice is due its terms after its date', f);
      if (i.invoiceDate > todayOf(i.tenantId)) bad('an invoice is not dated ahead', f);
      const key = `${i.tenantId}|${i.series}|${i.fy}`;
      const list = series.get(key) ?? [];
      list.push({ seq: i.seq, date: i.invoiceDate, id: i.id });
      series.set(key, list);
    }
    if ((i.series === 'gst') !== (i.gstMode !== 'none')) bad('the GST series is for invoices that charge GST', f);
    if ((i.status === 'cancelled') !== (i.cancelledAt != null)) bad('a cancelled invoice says when', f);
    if (i.currency !== clientById.get(i.clientId)?.currency) bad('an invoice is in its client’s currency', f);
    if (!(invoiceTotal(i) > 0)) bad('an invoice is for more than nothing', f);
  }
  for (const [key, list] of series) {
    list.sort((a, b) => a.seq - b.seq);
    if (list.some((x, n) => x.seq !== n + 1)) bad('invoice numbers run unbroken from 1 in a series and year', `${key}: ${list.map((x) => x.seq).join(',')}`);
    if (list.some((x, n) => n > 0 && x.date < list[n - 1].date)) bad('invoice numbers follow the dates', key);
  }
  for (const r of T.retainers) {
    const client = clientById.get(r.clientId);
    if (!client || client.archivedAt) continue;
    for (const p of periodsDue(r, todayOf(r.tenantId))) if (!periods.has(`${r.id}:${p}`)) bad('every month a retainer bills has its invoice', `${r.id} ${p}`);
  }
  for (const r of T.receipts) {
    const f = `receipts ${r.id}`;
    ref(f, 'clients', r.tenantId, r.clientId);
    who(f, r.tenantId, r.recordedBy);
    if (!(r.amount > 0)) bad('a receipt is for more than nothing', f);
    if (r.receivedOn > todayOf(r.tenantId)) bad('money has arrived by today', f);
    if (r.currency !== clientById.get(r.clientId)?.currency) bad('a receipt is in its client’s currency', f);
  }
  const perReceipt = new Map<ID, number>();
  const perInvoice = new Map<ID, number>();
  for (const a of T.allocations) {
    const f = `allocations ${a.id}`;
    ref(f, 'receipts', a.tenantId, a.receiptId);
    ref(f, 'invoices', a.tenantId, a.invoiceId);
    const receipt = receiptById.get(a.receiptId);
    const invoice = invoiceById.get(a.invoiceId);
    if (!receipt || !invoice) continue;
    if (receipt.clientId !== invoice.clientId) bad('a receipt settles its own client’s invoices', f);
    if (invoice.status !== 'approved') bad('only an approved invoice is settled', `${f} → ${invoice.status}`);
    if (a.amount < 0 || a.tds < 0 || a.amount + a.tds <= 0) bad('an allocation is for more than nothing', f);
    if (a.appliedOn < receipt.receivedOn) bad('money is applied on or after the day it arrived', f);
    perReceipt.set(receipt.id, (perReceipt.get(receipt.id) ?? 0) + a.amount);
    perInvoice.set(invoice.id, (perInvoice.get(invoice.id) ?? 0) + a.amount + a.tds);
  }
  for (const [id, sum] of perReceipt) if (sum > receiptById.get(id)!.amount + 0.005) bad('allocations never exceed their receipt', `${id}: ${sum} of ${receiptById.get(id)!.amount}`);
  for (const [id, sum] of perInvoice) if (sum > invoiceTotal(invoiceById.get(id)!) + 0.005) bad('allocations never exceed their invoice', `${id}: ${sum} of ${invoiceTotal(invoiceById.get(id)!)}`);
  for (const e of T.expenses) {
    const f = `expenses ${e.id}`;
    ref(f, 'expenseCategories', e.tenantId, e.categoryId);
    ref(f, 'clients', e.tenantId, e.clientId);
    ref(f, 'shoots', e.tenantId, e.shootId);
    who(`${f} submittedBy`, e.tenantId, e.submittedBy);
    who(`${f} decidedBy`, e.tenantId, e.decidedBy);
    if ((e.status === 'submitted') !== (e.decidedAt == null)) bad('an expense is decided exactly when it is no longer waiting', f);
    if (e.spentOn > todayOf(e.tenantId)) bad('money was spent by today', f);
  }

  // ---- attendance, leave, hiring
  const days = new Set<string>();
  for (const a of T.attendance) {
    const f = `attendance ${a.id}`;
    who(f, a.tenantId, a.userId);
    const m = memberBy.get(`${a.tenantId}:${a.userId}`);
    const key = `${a.tenantId}|${a.userId}|${a.date}`;
    if (days.has(key)) bad('one attendance row per person per day', key);
    days.add(key);
    if (m) {
      if (a.date < m.joinedOn) bad('no attendance before the joining date', `${f} ${a.userId} ${a.date} < ${m.joinedOn}`);
      if (m.leftOn && a.date > m.leftOn) bad('no attendance after the last day', `${f} ${a.userId} ${a.date} > ${m.leftOn}`);
      if (m.status === 'invited') bad('someone who has not started has no attendance', f);
    }
    if (a.date > todayOf(a.tenantId)) bad('no attendance for a day that has not come', f);
    if (dateOfTs(a.in.at, tzOf(a.tenantId)) !== a.date) bad('a check-in is on its own day', `${f} ${a.in.at} for ${a.date}`);
    if (a.out && Date.parse(a.out.at) <= Date.parse(a.in.at)) bad('a check-out is after its check-in', f);
    if (a.regularised) who(`${f} regularised`, a.tenantId, a.regularised.by);
  }
  for (const l of T.leaveRequests) {
    const f = `leaveRequests ${l.id}`;
    who(f, l.tenantId, l.userId);
    who(`${f} decidedBy`, l.tenantId, l.decidedBy);
    ref(f, 'leaveTypes', l.tenantId, l.typeId);
    if (l.to < l.from) bad('leave ends on or after it starts', f);
    if (l.half && l.from !== l.to) bad('a half day is a single day', f);
    if ((l.status === 'approved' || l.status === 'declined') !== (l.decidedAt != null && l.decidedBy != null)) bad('decided leave says who and when', f);
    const m = memberBy.get(`${l.tenantId}:${l.userId}`);
    if (m && (l.from < m.joinedOn || (m.leftOn && l.to > m.leftOn))) bad('leave is taken while the person works here', f);
  }
  for (const a of T.attendance) {
    // Nobody checks in on a full day of approved leave.
    const off = T.leaveRequests.some((l) => l.tenantId === a.tenantId && l.userId === a.userId && l.status === 'approved' && !l.half && l.from <= a.date && a.date <= l.to);
    if (off) bad('nobody checks in on a day of approved leave', `${a.userId} ${a.date}`);
  }
  for (const a of T.leaveAdjustments) {
    who(`leaveAdjustments ${a.id}`, a.tenantId, a.userId);
    who(`leaveAdjustments ${a.id} by`, a.tenantId, a.by);
    ref(`leaveAdjustments ${a.id}`, 'leaveTypes', a.tenantId, a.typeId);
  }
  for (const o of T.openings) ref(`openings ${o.id}`, 'boards', o.tenantId, o.boardId);
  for (const c of T.candidates) ref(`candidates ${c.id}`, 'openings', c.tenantId, c.openingId);

  // ---- across the tool
  for (const v of T.savedViews) who(`savedViews ${v.id}`, v.tenantId, v.ownerId);
  for (const n of T.notifications) {
    who(`notifications ${n.id}`, n.tenantId, n.userId);
    const lead = /[?&]lead=([^&]+)/.exec(n.link)?.[1];
    const task = /[?&]task=([^&]+)/.exec(n.link)?.[1];
    const client = /^\/clients\/([^/?]+)/.exec(n.link)?.[1];
    ref(`notifications ${n.id} link`, 'leads', n.tenantId, lead);
    ref(`notifications ${n.id} link`, 'tasks', n.tenantId, task);
    ref(`notifications ${n.id} link`, 'clients', n.tenantId, client);
  }
  for (const a of T.audit) who(`audit ${a.id}`, a.tenantId, a.actorId);
  for (const d of T.companyDays) {
    who(`companyDays ${d.id}`, d.tenantId, d.createdBy);
    if (d.kind === 'birthday' && !d.yearly) bad('the company’s birthday comes round every year', d.id);
    if (d.kind === 'birthday' && d.date > todayOf(d.tenantId)) bad('a company is not founded in the future', d.id);
  }
  for (const t of T.tenants) if (T.companyDays.filter((d) => d.tenantId === t.id && d.kind === 'birthday').length > 1) bad('a company has one birthday', t.id);

  // ---- the monthly run finds nothing to add, for this month or the two before it
  for (const tenant of T.tenants) {
    const cal = calendarFor(T, tenant.id);
    const tToday = todayOf(tenant.id);
    const M0 = monthKey(tToday);
    const stagesOf = (boardId: ID): Stage[] => T.stages.filter((s) => s.boardId === boardId && !s.archivedAt).sort((a, b) => a.position - b.position);
    let n = 0;
    for (const client of T.clients.filter((c) => c.tenantId === tenant.id)) {
      const versions = T.planVersions.filter((v) => v.clientId === client.id);
      const retainers = T.retainers.filter((r) => r.clientId === client.id);
      for (const month of [addMonths(M0, -2), addMonths(M0, -1), M0]) {
        // Earlier months exist only for the first tenant; the second starts with this month.
        if (month !== M0 && tenant.id !== SEED.reformTenantId) continue;
        if (month === M0 && (client.archivedAt || client.status === 'ended')) continue;
        const version = planFor(versions, month);
        const retainer = retainerFor(retainers, month, cal);
        if (!version || !retainer) continue;
        if (!monthsDue(retainer, tToday).includes(month)) continue;
        const existing = T.tasks.filter((t) => t.clientId === client.id && t.workMonth === month && t.origin === 'plan');
        const proposal = proposeMonth({ client, retainer, version, month, existing, stagesOf, cal, prorate: tenant.settings.prorateMonth, today: tToday, now, tz: tenant.timezone, actorId: null, newId: () => `new_${++n}` });
        if (proposal.tasks.length) bad('creating a month again adds nothing', `${client.name} ${month}: ${proposal.tasks.length} new (${proposal.lines.filter((l) => l.tasks.length).map((l) => `${l.line.name} ${l.existing}/${l.planned}`).join('; ')})`);
        for (const l of proposal.lines) if (l.existing > l.planned) bad('a month never holds more of a line than its plan', `${client.name} ${month} ${l.line.name}: ${l.existing} of ${l.planned}`);
      }
    }
  }

  return out;
}

describe('sample data: the same on every run', () => {
  it('is deterministic', () => {
    const now = at('2026-12-02', '11:20');
    const a = buildSeed('2026-12-02', now);
    const b = buildSeed('2026-12-02', now);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a).toEqual(b);
  });

  it('does not depend on the real clock or on Math.random', () => {
    const now = at('2026-12-02', '11:20');
    const realRandom = Math.random;
    const realNow = Date.now;
    const before = JSON.stringify(buildSeed('2026-12-02', now));
    try {
      Math.random = () => {
        throw new Error('the seed called Math.random');
      };
      Date.now = () => {
        throw new Error('the seed called Date.now');
      };
      expect(JSON.stringify(buildSeed('2026-12-02', now))).toBe(before);
    } finally {
      Math.random = realRandom;
      Date.now = realNow;
    }
  });

  it('builds in under a second and a half', () => {
    buildSeed('2026-12-02', at('2026-12-02', '11:20'));
    const t0 = performance.now();
    buildSeed('2026-12-02', at('2026-12-02', '11:20'));
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it('keeps the ids the app is written against', () => {
    const T = buildSeed('2026-12-02', at('2026-12-02', '11:20'));
    expect(SEED.reformTenantId).toBe('t_reform');
    expect(SEED.secondTenantId).toBe('t_second');
    expect(T.tenants.map((t) => t.id).sort()).toEqual(['t_reform', 't_second']);
    const seats = (userId: string) => T.members.filter((m) => m.userId === userId).map((m) => m.tenantId).sort();
    expect(seats(SEED.ownerUserId)).toEqual(['t_reform']);
    expect(seats(SEED.bothTenantsUserId)).toEqual(['t_reform', 't_second']);
    expect(seats(SEED.platformAdminUserId)).toEqual([]);
    expect(T.users.find((u) => u.id === SEED.platformAdminUserId)?.platformAdmin).toBe(true);
    expect(T.users.filter((u) => u.platformAdmin).length).toBe(1);
    const ownerSeat = T.members.find((m) => m.userId === SEED.ownerUserId)!;
    expect(T.roles.find((r) => r.id === ownerSeat.roleId)?.system).toBe('owner');
    // The only person the two tenants share is the one they are meant to share.
    const reform = new Set(T.members.filter((m) => m.tenantId === 't_reform').map((m) => m.userId));
    expect(T.members.filter((m) => m.tenantId === 't_second' && reform.has(m.userId)).map((m) => m.userId)).toEqual([SEED.bothTenantsUserId]);
  });
});

describe.each(DATES)('sample data on %s (%s %s)', (_label, today, time) => {
  const now = at(today, time);
  const T = buildSeed(today, now);
  const tz = KOLKATA;
  const R = SEED.reformTenantId;
  const mine = <K extends TableName>(table: K): Tables[K] => (T[table] as Array<{ tenantId?: string }>).filter((r) => r.tenantId === R) as Tables[K];

  it('holds together', () => {
    expect(problemsIn(T, today, now)).toEqual([]);
  });

  it('gives Reform Media its team and its eight roles', () => {
    const roles = mine('roles');
    expect(roles.length).toBe(ROLE_TEMPLATES.length);
    const members = mine('members');
    for (const role of roles) expect(members.some((m) => m.roleId === role.id && m.status === 'active'), role.name).toBe(true);
    expect(members.filter((m) => m.status === 'active').length).toBeGreaterThanOrEqual(25);
    expect(members.filter((m) => m.status === 'invited').length).toBe(1);
    expect(members.filter((m) => m.status === 'deactivated' && m.leftOn && monthKey(m.leftOn) === addMonths(monthKey(today), -1)).length).toBe(1);
    expect(members.filter((m) => m.status === 'active' && monthKey(m.joinedOn) === monthKey(today)).length).toBeGreaterThanOrEqual(1);
  });

  it('shows a client in every state a retainer can be in', () => {
    const states = new Set(mine('retainers').map((r) => retainerState(r, today)));
    expect([...states].sort()).toEqual(['active', 'ended', 'lapsed', 'paused', 'upcoming']);
    expect(mine('clients').length).toBe(14);
    for (const key of Object.keys(SITUATIONS)) expect(typeof SITUATIONS[key as keyof typeof SITUATIONS]).toBe('string');
  });

  it('leaves the months in the states the dashboards have to explain', () => {
    const kind = new Map(T.stages.map((s) => [s.id, s.kind]));
    const kindOf = (id: string) => kind.get(id);
    const M0 = monthKey(today);
    const tasks = mine('tasks');
    const plan = tasks.filter((t) => t.origin === 'plan');
    // Last month: some of it finished late, some still open, some dropped.
    const last = bookOf(plan.filter((t) => t.workMonth === addMonths(M0, -1)), kindOf, tz);
    expect(last.planned).toBeGreaterThan(150);
    expect(last.doneLate).toBeGreaterThan(0);
    expect(last.inProgress + last.notStarted).toBeGreaterThan(0);
    expect(last.dropped).toBeGreaterThan(0);
    // Unfinished work from earlier months is still here this month, and some of it has since been cleared.
    const carried = carriedInto(tasks, M0, tz, today);
    expect(carried.some((c) => c.fate === 'still_open')).toBe(true);
    // This month exists for every client that is running.
    const paces = new Set<string>();
    for (const c of mine('clients')) {
      const book = bookOf(plan.filter((t) => t.clientId === c.id && t.workMonth === M0), kindOf, tz);
      if (book.planned) paces.add(paceOf(book, M0, today).status);
    }
    expect(plan.filter((t) => t.workMonth === M0).length).toBeGreaterThan(150);
    // Once the month is properly under way, clients are ahead, on pace and behind.
    if (Number(today.slice(8)) >= 10 && Number(today.slice(8)) <= 26) expect([...paces].sort()).toEqual(expect.arrayContaining(['ahead', 'behind', 'on_pace']));
    // Work nobody owns, work sent back, work waiting on a client.
    const open = tasks.filter((t) => !t.completedAt && !t.cancelledAt);
    expect(open.some((t) => t.steps.some((s) => !s.userId && !s.doneAt && s.stageId === t.stageId))).toBe(true);
    expect(open.some((t) => t.changesRequested)).toBe(true);
    expect(open.some((t) => kindOf(t.stageId) === 'client')).toBe(true);
    expect(open.some((t) => kindOf(t.stageId) === 'review')).toBe(true);
    expect(tasks.some((t) => t.origin === 'extra')).toBe(true);
    expect(tasks.some((t) => t.origin === 'manual' && !t.clientId)).toBe(true);
    const approvals = mine('approvals');
    expect(approvals.some((a) => a.round > 1)).toBe(true);
    expect(approvals.some((a) => a.decision === 'changes')).toBe(true);
    expect(approvals.some((a) => a.recordedBy)).toBe(true);
    expect(approvals.some((a) => !a.decision && a.openedAt)).toBe(true);
  });

  it('puts someone over their day when today is a working day', () => {
    const tenant = T.tenants.find((t) => t.id === R)!;
    const holidays = new Set(mine('holidays').map((h) => h.date));
    const ctx = { defaults: tenant.settings.capacity, holidays, leave: new Map() };
    if (!capacityOn(mine('members')[0], today, ctx).minutes) return;
    const over = mine('members')
      .filter((m) => m.status === 'active')
      .filter((m) => (loadFor(m.userId, mine('tasks'), mine('shoots'), today, today, today, tz).get(today)?.openMinutes ?? 0) > capacityOn(m, today, ctx).minutes);
    expect(over.length).toBeGreaterThanOrEqual(2);
  });

  it('has a lead in every stage and a follow-up in every bucket', () => {
    const leads = mine('leads');
    expect(leads.length).toBeGreaterThanOrEqual(55);
    expect(leads.length).toBeLessThanOrEqual(90);
    for (const s of mine('leadStages')) expect(leads.some((l) => l.stageId === s.id), s.name).toBe(true);
    const buckets = new Set(mine('followUps').filter((f) => !f.doneAt).map((f) => followBucket(f.dueAt, today, tz)));
    expect([...buckets].sort()).toEqual(expect.arrayContaining(['overdue', 'today', 'tomorrow']));
    // On the last day of a week nothing is left for "this week"; something always lies further out.
    expect(['week', 'month', 'later'].some((b) => buckets.has(b as never))).toBe(true);
    expect(leads.some((l) => !l.firstResponseAt)).toBe(true);
    const quotes = mine('quotations');
    for (const status of ['draft', 'sent', 'accepted', 'rejected']) expect(quotes.some((q) => q.status === status), status).toBe(true);
  });

  it('has invoices in every state, some of them overdue', () => {
    const states = new Set(mine('invoices').map((i) => invoiceState(i, T.allocations, today)));
    for (const s of ['paid', 'overdue', 'cancelled']) expect(states.has(s as never), s).toBe(true);
    const overdue = mine('invoices').filter((i) => invoiceState(i, T.allocations, today) === 'overdue');
    expect(new Set(overdue.map((i) => ageBucket(i, today))).size).toBeGreaterThanOrEqual(2);
    expect(mine('invoices').some((i) => i.currency !== 'INR')).toBe(true);
    expect(mine('allocations').some((a) => a.tds > 0)).toBe(true);
    for (const status of ['submitted', 'approved', 'rejected', 'reimbursed']) expect(mine('expenses').some((e) => e.status === status), status).toBe(true);
  });

  it('has leave in every state and attendance up to today', () => {
    for (const status of ['pending', 'approved', 'declined', 'cancelled']) expect(mine('leaveRequests').some((l) => l.status === status), status).toBe(true);
    const attendance = mine('attendance');
    expect(attendance.length).toBeGreaterThan(900);
    expect(attendance.some((a) => a.regularised)).toBe(true);
    expect(attendance.some((a) => a.mode === 'home')).toBe(true);
    expect(attendance.some((a) => a.date < today && !a.out)).toBe(true);
  });

  it('gives the second tenant a small world of its own', () => {
    const S = SEED.secondTenantId;
    const tenant = T.tenants.find((t) => t.id === S)!;
    expect(tenant.timezone).toBe('Asia/Dubai');
    expect(tenant.baseCurrency).toBe('AED');
    expect(tenant.brand.action).not.toBe(T.tenants.find((t) => t.id === R)!.brand.action);
    expect(T.members.filter((m) => m.tenantId === S).length).toBe(6);
    expect(T.clients.filter((c) => c.tenantId === S).length).toBe(3);
    expect(T.leads.filter((l) => l.tenantId === S).length).toBeGreaterThanOrEqual(8);
    expect(T.invoices.filter((i) => i.tenantId === S).length).toBeGreaterThan(0);
    expect(T.attendance.filter((a) => a.tenantId === S).length).toBeGreaterThan(0);
    const month = monthKey(dateOfTs(now, 'Asia/Dubai'));
    expect(T.tasks.filter((t) => t.tenantId === S && t.workMonth === month).length).toBeGreaterThan(0);
    // Nothing of one tenant's is named after the other's.
    const reformIds = new Set<string>();
    for (const [name, rows] of Object.entries(T) as Array<[string, Array<{ id: string; tenantId?: string }>]>) if (name !== 'users' && name !== 'tenants') for (const r of rows) if (r.tenantId === R) reformIds.add(r.id);
    const text = JSON.stringify(Object.fromEntries(Object.entries(T).filter(([name]) => name !== 'users' && name !== 'tenants').map(([name, rows]) => [name, (rows as Array<{ tenantId?: string }>).filter((r) => r.tenantId === S)])));
    const leaked = [...reformIds].filter((id) => text.includes(`"${id}"`));
    expect(leaked).toEqual([]);
  });
});
