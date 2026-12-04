/**
 * What cuts across Reform Media's modules: favourite views, notifications and the audit
 * log. All three are written from rows the other seed files have already made, so every
 * link opens something that exists.
 */
import { addDays, fmtDayMonth, fmtMonth, monthStart, type TS } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { docTotals } from '@/domain/billing';
import type { AuditEntry, ID, Notification } from '@/domain/types';
import { cid } from './clients';
import { optId, uid } from './config';
import { HOUR, MINUTE, type Kit } from './kit';

export function seedAcross(k: Kit): void {
  const T = k.t;
  const mine = <R extends { tenantId: ID }>(rows: R[]) => rows.filter((r) => r.tenantId === k.tenantId);
  const userName = new Map(T.users.map((u) => [u.id, u.name]));
  const first = (id: ID | null) => (id ? (userName.get(id) ?? '').split(' ')[0] : 'Someone');
  const clientName = new Map(mine(T.clients).map((c) => [c.id, c.name]));
  const stageById = new Map(mine(T.stages).map((s) => [s.id, s]));
  const leads = mine(T.leads);
  const tasks = mine(T.tasks);

  // ---------- favourite views
  const view = (n: number, owner: string, name: string, query: string, color: string, visibility: 'private' | 'team' | 'everyone', pinned: boolean, showCount: boolean) => {
    T.savedViews.push({ id: `sv_${String(n).padStart(2, '0')}`, ...k.r, ownerId: uid(owner), name, path: '/leads', query, color, visibility, pinned, showCount, position: n, createdAt: k.past(addDays(k.today, -30 + n * 3), '11:00') });
  };
  view(1, 'aisha', 'Hot leads this month', 'score=hot&preset=this_month', '#E71C49', 'everyone', true, true);
  view(2, 'aisha', 'Nobody owns these', 'owner=none', '#7A5A00', 'everyone', true, true);
  view(3, 'rahul', 'My hot leads', 'owner=me&score=hot', '#471E60', 'private', true, true);
  view(4, 'rahul', 'Proposals out', 'stage=ls_proposal', '#3B3BA8', 'team', true, false);
  view(5, 'aisha', 'In negotiation', 'stage=ls_negotiation', '#12885B', 'private', true, true);
  view(6, 'minha', 'Instagram, new', `source=${optId('src', 'Instagram')}&stage=ls_new`, '#D6409F', 'private', false, false);
  view(7, 'akhil', 'My leads', 'owner=me', '#0D5880', 'private', true, false);
  view(8, 'rahul', 'Bakeries and cafés', 'q=Bakes', '#E0A100', 'private', false, false);

  // ---------- notifications
  const note = (user: string, type: Notification['type'], title: string, body: string, link: string, atMs: number, read: boolean) => {
    const at = Math.min(atMs, k.nowMs - MINUTE);
    T.notifications.push({ id: k.id('nt'), ...k.r, userId: uid(user), type, title, body, link, at: k.iso(at), readAt: read ? k.iso(Math.min(at + 40 * MINUTE, k.nowMs)) : null });
  };
  const fresh = leads.filter((l) => !l.firstResponseAt && !l.wonAt && !l.lostAt);
  const waiting = tasks.filter((t) => !t.completedAt && !t.cancelledAt && stageById.get(t.stageId)?.kind === 'client').sort((a, b) => (a.stageSince < b.stageSince ? -1 : 1));
  const sentBack = tasks.filter((t) => t.changesRequested && !t.completedAt && !t.cancelledAt);
  const pendingLeave = mine(T.leaveRequests).filter((r) => r.status === 'pending');
  const submitted = mine(T.expenses).filter((e) => e.status === 'submitted');
  const urb = mine(T.retainers).find((r) => r.clientId === cid('urb'));
  const map = mine(T.retainers).find((r) => r.clientId === cid('map'));
  const today9 = k.ms(k.today, '09:00');

  fresh.forEach((l) => {
    note('aisha', 'lead', `New lead: ${l.name}`, `${l.company} has had no reply yet.`, `/leads?lead=${l.id}`, Date.parse(l.createdAt) + 16 * MINUTE, false);
    if (l.ownerId) note(l.ownerId.slice(2), 'lead', `New lead assigned: ${l.name}`, `${l.company}. Answer within 15 minutes.`, `/leads?lead=${l.id}`, Date.parse(l.createdAt) + MINUTE, false);
  });
  if (urb) {
    note('aisha', 'renewal', 'Urban Thread ends this month', `The retainer runs until ${fmtDayMonth(urb.endOn)}.`, `/clients/${cid('urb')}`, today9, false);
    note('tara', 'renewal', 'Urban Thread ends this month', `The retainer runs until ${fmtDayMonth(urb.endOn)}. Start the renewal.`, `/clients/${cid('urb')}`, today9, false);
  }
  if (map) {
    note('aisha', 'renewal', 'Maple Kids has lapsed', `The retainer ended on ${fmtDayMonth(map.endOn)} and has not been renewed.`, `/clients/${cid('map')}`, k.ms(addDays(map.endOn, 1), '09:00'), true);
    note('tara', 'renewal', 'Maple Kids has lapsed', `Open work has no cover since ${fmtDayMonth(map.endOn)}.`, `/clients/${cid('map')}`, k.ms(addDays(map.endOn, 1), '09:00'), false);
  }
  pendingLeave.forEach((r, i) => {
    note('divya', 'leave', `${first(r.userId)} asked for leave`, `${fmtDayMonth(r.from)}${r.to !== r.from ? ` to ${fmtDayMonth(r.to)}` : ''}: ${r.reason}`, '/hr/leave', Date.parse(r.createdAt), i > 1);
    if (i < 2) note('aisha', 'leave', `${first(r.userId)} asked for leave`, `${fmtDayMonth(r.from)}${r.to !== r.from ? ` to ${fmtDayMonth(r.to)}` : ''}`, '/hr/leave', Date.parse(r.createdAt), false);
  });
  submitted.forEach((e, i) => note('ramesh', 'expense', `${first(e.submittedBy)} submitted an expense`, `${fmtMoney(e.amount, e.currency)}: ${e.note}`, '/hr/expenses', Date.parse(e.at), i === 0));
  note('aisha', 'invoice', 'Lumen Eye Care: three invoices overdue', 'The oldest is more than 90 days past its due date.', `/clients/${cid('lum')}`, today9 - 20 * HOUR, true);
  note('ramesh', 'invoice', 'This month’s retainer invoices are drafted', 'Review and approve the drafts.', '/billing/invoices', k.ms(monthStart(k.M0), '06:05'), false);
  note('aisha', 'system', `${fmtMonth(k.M0)} tasks created`, `${tasks.filter((t) => t.workMonth === k.M0 && t.origin === 'plan').length} tasks from the client plans.`, '/projects', k.ms(monthStart(k.M0), '06:00'), true);
  waiting.slice(0, 4).forEach((t, i) => {
    const am = mine(T.clients).find((c) => c.id === t.clientId)?.accountManagerId;
    if (am) note(am.slice(2), 'approval', `${clientName.get(t.clientId ?? '') ?? 'The client'} has not answered`, `${t.title} has been waiting since ${fmtDayMonth(k.dateOf(t.stageSince))}.`, `/projects?task=${t.id}`, Date.parse(t.stageSince) + 3 * 24 * HOUR, i > 1);
  });
  sentBack.slice(0, 5).forEach((t, i) => {
    const owner = t.steps.find((s) => s.stageId === t.stageId)?.userId;
    if (owner) note(owner.slice(2), 'review', `Changes asked for: ${t.title}`, `${clientName.get(t.clientId ?? '') ?? 'Internal'}: it is back with you.`, `/projects?task=${t.id}`, Date.parse(t.stageSince), i > 2);
  });
  // Hand-offs: the latest moves that put a card in someone's hands.
  const latest = [...mine(T.taskEvents)].filter((e) => e.kind === 'stage').sort((a, b) => (a.at < b.at ? 1 : -1));
  let handed = 0;
  for (const e of latest) {
    if (handed >= 14) break;
    const t = tasks.find((x) => x.id === e.taskId);
    if (!t || t.completedAt || t.cancelledAt || t.stageId !== e.toStageId) continue;
    const who = t.steps.find((s) => s.stageId === t.stageId)?.userId;
    if (!who || who === e.actorId) continue;
    note(who.slice(2), 'handoff', `${t.title} is with you`, `${clientName.get(t.clientId ?? '') ?? 'Internal'} · ${stageById.get(t.stageId)?.name ?? ''} · from ${e.actorId ? first(e.actorId) : 'the client'}`, `/projects?task=${t.id}`, Date.parse(e.at), handed % 3 === 2);
    handed++;
  }
  const dueFollow = mine(T.followUps).filter((f) => !f.doneAt && k.dateOf(f.dueAt) === k.today && f.ownerId);
  dueFollow.slice(0, 5).forEach((f) => {
    const lead = leads.find((l) => l.id === f.leadId);
    if (lead && f.ownerId) note(f.ownerId.slice(2), 'followup', `Follow-up today: ${lead.name}`, f.note, `/leads?lead=${lead.id}`, today9, false);
  });

  // ---------- audit log
  const rows: Array<Omit<AuditEntry, 'id' | 'tenantId' | 'sample'>> = [];
  const log = (at: TS, actorId: ID | null, area: AuditEntry['area'], entityId: ID | null, action: string, summary: string) => {
    rows.push({ at: Date.parse(at) > k.nowMs ? k.iso(k.nowMs - MINUTE) : at, actorId, actorName: actorId ? (userName.get(actorId) ?? '') : 'System', area, entityId, action, summary });
  };
  const invoices = mine(T.invoices);
  invoices
    .filter((i) => i.approvedAt)
    .sort((a, b) => (a.approvedAt! < b.approvedAt! ? 1 : -1))
    .slice(0, 12)
    .forEach((i) => log(i.approvedAt!, i.approvedBy, 'invoice', i.id, 'approved', `Approved ${i.number} for ${clientName.get(i.clientId)}: ${fmtMoney(docTotals(i).total, i.currency)}`));
  invoices.filter((i) => i.cancelledAt).forEach((i) => log(i.cancelledAt!, uid('ramesh'), 'invoice', i.id, 'cancelled', `Cancelled ${i.number}: ${i.cancelReason}`));
  mine(T.receipts)
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, 8)
    .forEach((r) => log(r.at, r.recordedBy, 'receipt', r.id, 'recorded', `Recorded ${fmtMoney(r.amount, r.currency)} from ${clientName.get(r.clientId)}`));
  leads
    .filter((l) => l.wonAt || l.lostAt)
    .sort((a, b) => ((a.wonAt ?? a.lostAt)! < (b.wonAt ?? b.lostAt)! ? 1 : -1))
    .slice(0, 9)
    .forEach((l) => log((l.wonAt ?? l.lostAt)!, l.ownerId, 'lead', l.id, l.wonAt ? 'won' : 'lost', `${l.wonAt ? 'Won' : 'Lost'}: ${l.name}, ${l.company}`));
  mine(T.planVersions).forEach((v) => log(v.createdAt, v.createdBy, 'plan', v.clientId, 'plan_saved', `Plan for ${clientName.get(v.clientId)} from ${fmtMonth(v.effectiveMonth)}${v.note ? `: ${v.note}` : ''}`));
  mine(T.leaveRequests)
    .filter((r) => r.decidedAt && r.decidedBy)
    .slice(0, 8)
    .forEach((r) => log(r.decidedAt!, r.decidedBy, 'leave', r.id, r.status, `${r.status === 'approved' ? 'Approved' : 'Declined'} leave for ${userName.get(r.userId)}: ${fmtDayMonth(r.from)}`));
  mine(T.attendance)
    .filter((a) => a.regularised)
    .forEach((a) => log(a.regularised!.at, a.regularised!.by, 'attendance', a.id, 'regularised', `Corrected ${userName.get(a.userId)}’s check-out for ${fmtDayMonth(a.date)}: ${a.regularised!.reason}`));
  tasks.filter((t) => t.cancelledAt).forEach((t) => log(t.cancelledAt!, mine(T.clients).find((c) => c.id === t.clientId)?.accountManagerId ?? null, 'task', t.id, 'dropped', `Dropped ${t.title} (${clientName.get(t.clientId ?? '') ?? 'internal'}): ${t.cancelReason}`));
  mine(T.retainers).forEach((r) => {
    r.renewals.forEach((x) => log(x.at, x.by, 'client', r.clientId, 'retainer_renewed', `Renewed ${clientName.get(r.clientId)} to ${fmtDayMonth(r.endOn)} at ${fmtMoney(r.amount, r.currency)} a month`));
    r.pauses.forEach((p) => log(k.past(p.from, '10:20'), uid('tara'), 'client', r.clientId, 'retainer_paused', `Paused ${clientName.get(r.clientId)} from ${fmtDayMonth(p.from)}: ${p.reason}`));
    if (r.status === 'ended' && r.endedOn) log(k.past(r.endedOn, '16:45'), uid('aisha'), 'client', r.clientId, 'retainer_ended', `Ended the retainer for ${clientName.get(r.clientId)} on ${fmtDayMonth(r.endedOn)}`);
  });
  const sharon = mine(T.members).find((m) => m.userId === uid('sharon'));
  const basil = mine(T.members).find((m) => m.userId === uid('basil'));
  const neha = mine(T.members).find((m) => m.userId === uid('neha'));
  if (sharon?.leftOn) log(k.past(sharon.leftOn, '18:05'), uid('divya'), 'people', sharon.id, 'deactivated', `Deactivated Sharon Elias: last day ${fmtDayMonth(sharon.leftOn)}`);
  if (basil) log(k.past(addDays(k.today, -3), '12:20'), uid('divya'), 'people', basil.id, 'invited', `Invited Basil Navas as Video editor, starting ${fmtDayMonth(basil.joinedOn)}`);
  if (neha) log(k.past(neha.joinedOn, '09:40'), uid('divya'), 'people', neha.id, 'added', 'Added Neha Balan as Content writer');
  log(k.past(addDays(k.today, -40), '15:10'), uid('aisha'), 'role', 'role_sales', 'role_changed', 'Sales: turned on “Export data”');
  log(k.past(addDays(k.today, -52), '11:30'), uid('aisha'), 'settings', null, 'settings_changed', 'New leads must be answered within 15 minutes');
  log(k.past(addDays(k.today, -52), '11:42'), uid('divya'), 'settings', null, 'settings_changed', 'Late rule: every 3 late marks in a month cost half a day');
  mine(T.quotations)
    .filter((q) => q.sentAt)
    .sort((a, b) => (a.sentAt! < b.sentAt! ? 1 : -1))
    .slice(0, 5)
    .forEach((q) => log(q.sentAt!, q.createdBy, 'quotation', q.id, 'sent', `Sent ${q.number} to ${q.party.company}`));
  mine(T.expenses)
    .filter((e) => e.decidedAt && (e.status === 'approved' || e.status === 'rejected'))
    .forEach((e) => log(e.decidedAt!, e.decidedBy, 'expense', e.id, e.status, `${e.status === 'approved' ? 'Approved' : 'Rejected'} ${fmtMoney(e.amount, e.currency)} from ${userName.get(e.submittedBy)}: ${e.note}`));
  mine(T.shoots)
    .filter((s) => s.status === 'cancelled')
    .forEach((s) => log(k.past(addDays(k.today, -1), '17:15'), uid('vishnu'), 'shoot', s.id, 'cancelled', `Cancelled the shoot “${s.title}”: ${s.notes}`));
  log(k.past(addDays(k.today, -24), '11:05'), uid('aisha'), 'view', 'sv_01', 'shared', 'Shared the view “Hot leads this month” with everyone');
  ['aisha', 'rahul', 'divya', 'ramesh'].forEach((who, i) => log(k.past(k.today, `0${9}:${String(12 + i * 7).padStart(2, '0')}`), uid(who), 'auth', null, 'signed_in', `${userName.get(uid(who))} signed in`));

  rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).forEach((r) => T.audit.push({ id: k.id('au', 5), ...k.r, ...r }));
}
