/**
 * A second, smaller workspace: an invented studio in Dubai with its own brand, roles,
 * boards, stages, shift and currency. It is here to prove that one tenant never sees
 * another's rows, and that the look follows the tenant. It shares one person with Reform
 * Media (a freelance motion designer who works for both) and nothing else.
 */
import { addDays, addMonths, dateOfTs, dayInMonth, eachDay, hhmm, minutesOf, monthEnd, monthKey, monthStart, weekday, type ISODate } from '@/lib/dates';
import { docNumber, docTotals, fyOf, periodsDue } from '@/domain/billing';
import { monthElapsed } from '@/domain/months';
import { normalizePermissions, ROLE_TEMPLATES } from '@/domain/permissions';
import { planFor, proposeMonth, workingDaysBefore } from '@/domain/plans';
import { moveStage, responsibleId } from '@/domain/tasks';
import type { ID, Invoice, Lead, Member, PlanLine, Stage, StageKind, StepRole, Tables, Task, Tenant, Tone, TS } from '@/domain/types';
import { DAY, Kit, makeRng, MINUTE, pad } from './kit';

export const SECOND_TENANT_ID = 't_second';

export function seedSecond(tables: Tables, now: TS): void {
  // This workspace keeps its own calendar: its "today" is the date in Dubai at `now`, which
  // is what the app works out for it, and can differ from the first tenant's for 90 minutes a day.
  const k = new Kit(tables, SECOND_TENANT_ID, 'Asia/Dubai', dateOfTs(now, 'Asia/Dubai'), now, 't2_');
  const T = tables;
  const rng = makeRng('second');
  const u = (key: string): ID => (key === 'amal' ? 'u_amal' : `u2_${key}`);

  const tenant: Tenant = {
    id: SECOND_TENANT_ID,
    slug: 'saltwater-studio',
    name: 'Saltwater Studio',
    legalName: 'Saltwater Studio (sample)',
    wordmark: ['SALTWATER', 'STUDIO'],
    logoUrl: null,
    brand: { action: '#0E7C86', ink: '#10222B', here: '#FFD166', focus: '#1B4965', soft: '#9AD1D4' },
    timezone: 'Asia/Dubai',
    country: 'United Arab Emirates',
    stateCode: null,
    gstin: null,
    address: 'Dubai, United Arab Emirates',
    phone: '971000000000',
    email: 'hello@saltwater.example',
    website: 'saltwater.example',
    baseCurrency: 'AED',
    currencies: ['AED', 'GBP'],
    fxRates: { GBP: 4.6 },
    settings: {
      autoCreateMonth: true,
      prorateMonth: false,
      newLeadSlaMin: 30,
      renewalReminderDays: 45,
      leaveYearStartMonth: 1,
      fyStartMonth: 1,
      capacity: [0, 480, 480, 480, 480, 480, 0],
      latePenalty: null,
      office: null,
      billing: { gstRate: 0, sac: '', quotePrefix: 'SW-Q', gstInvoicePrefix: 'SW-T', nonGstInvoicePrefix: 'SW', dueDays: 30, validityDays: 30, terms: 'Payment within 30 days.', notes: '', bank: 'Saltwater Studio\nSample Bank, Dubai\nIBAN AE00 0000 0000 0000 0000 000', signatory: 'Authorised signatory' },
      approvalLinkDays: 14,
    },
    status: 'active',
    createdAt: k.ts(monthStart(addMonths(k.M0, -5)), '09:00'),
    sample: true,
  };
  T.tenants.push(tenant);

  // ---------- roles, boards, stages
  const roles: Array<[id: string, template: string, name: string]> = [
    ['owner', 'founder', 'Studio owner'],
    ['producer', 'account_lead', 'Producer'],
    ['maker', 'creative', 'Maker'],
    ['bizdev', 'sales', 'Business development'],
  ];
  roles.forEach(([id, template, name], i) => {
    const tpl = ROLE_TEMPLATES.find((r) => r.key === template)!;
    T.roles.push({ id: `t2_role_${id}`, ...k.r, name, description: tpl.description, system: tpl.system, permissions: normalizePermissions(tpl.permissions), position: i });
  });
  const boards: Array<[key: string, name: string, color: string, tint: string, lead: string, stages: Array<[string, StageKind, StepRole, boolean, number]>]> = [
    ['content', 'Content', '#0E7C86', '#DDF3F4', 'noor', [['Backlog', 'todo', 'owner', false, 0], ['Making', 'active', 'owner', true, 0], ['Review', 'review', 'reviewer', false, 15], ['With client', 'client', 'contact', false, 10], ['Live', 'done', 'owner', false, 0]]],
    ['film', 'Film', '#B4541A', '#FBE9DD', 'yusuf', [['Queue', 'todo', 'owner', false, 0], ['Edit', 'active', 'owner', true, 0], ['Review', 'review', 'reviewer', false, 20], ['Delivered', 'done', 'owner', false, 0]]],
  ];
  const stagesOfBoard = new Map<ID, Stage[]>();
  boards.forEach(([key, name, color, tint, lead, stages], i) => {
    const boardId = `t2_b_${key}`;
    T.boards.push({ id: boardId, ...k.r, name, slug: key, color, tint, leadId: u(lead), position: i, archivedAt: null });
    const list = stages.map(([sname, kind, role, main, estimateMin], p): Stage => ({ id: `t2_st_${key}_${p + 1}`, ...k.r, boardId, name: sname, kind, role, main, estimateMin, position: p, archivedAt: null }));
    stagesOfBoard.set(boardId, list);
    T.stages.push(...list);
  });
  const stagesOf = (boardId: ID) => stagesOfBoard.get(boardId) ?? [];

  const leadStages: Array<[string, string, 'open' | 'won' | 'lost', 'info' | 'sky' | 'pur' | 'ok' | 'neutral']> = [['inbound', 'Inbound', 'open', 'info'], ['qualified', 'Qualified', 'open', 'sky'], ['pitched', 'Pitched', 'open', 'pur'], ['won', 'Won', 'won', 'ok'], ['lost', 'Lost', 'lost', 'neutral']];
  leadStages.forEach(([id, name, type, tone], i) => T.leadStages.push({ id: `t2_ls_${id}`, ...k.r, name, type, tone, position: i, archivedAt: null }));
  ['Referral', 'Instagram', 'Website'].forEach((name, i) => T.leadSources.push({ id: `t2_src_${i + 1}`, ...k.r, name, position: i, archivedAt: null }));
  ['Budget', 'No response', 'Went elsewhere'].forEach((name, i) => T.lostReasons.push({ id: `t2_lr_${i + 1}`, ...k.r, name, position: i, archivedAt: null }));
  ['Food & beverage', 'Marine', 'Publishing', 'Retail'].forEach((name, i) => T.industries.push({ id: `t2_ind_${i + 1}`, ...k.r, name, position: i, archivedAt: null }));
  ['Travel', 'Props', 'Software'].forEach((name, i) => T.expenseCategories.push({ id: `t2_ec_${i + 1}`, ...k.r, name, position: i, archivedAt: null }));
  T.services.push({ id: 't2_svc_content', ...k.r, name: 'Monthly content', description: 'Posts and stories for a month', unit: 'month', rates: { AED: 6000, GBP: 1300 }, sac: null, boardId: 't2_b_content', position: 0, archivedAt: null });
  T.services.push({ id: 't2_svc_film', ...k.r, name: 'Short film', description: 'One film up to 60 seconds', unit: 'item', rates: { AED: 3500, GBP: 760 }, sac: null, boardId: 't2_b_film', position: 1, archivedAt: null });
  T.services.push({ id: 't2_svc_day', ...k.r, name: 'Shoot day', description: 'A day on location', unit: 'project', rates: { AED: 5000, GBP: 1100 }, sac: null, boardId: 't2_b_film', position: 2, archivedAt: null });
  T.packages.push({ id: 't2_pkg_always_on', ...k.r, name: 'Always on', description: 'Eight posts and two films a month', cycle: 'monthly', prices: { AED: 12000 }, lines: [{ name: 'Posts', description: '', boardId: 't2_b_content', type: 'Post', count: 8, rhythm: { kind: 'weekly' }, estimateMin: 60, platforms: ['IG'], icon: 'send' }, { name: 'Films', description: '', boardId: 't2_b_film', type: 'Film', count: 2, rhythm: { kind: 'weekly' }, estimateMin: 300, platforms: ['IG'], icon: 'video' }], position: 0, archivedAt: null });

  const day = { start: '09:00', end: '18:00' };
  T.shifts.push({ id: 't2_sh_day', ...k.r, name: 'Studio hours', days: [null, day, day, day, day, day, null], graceMin: 15, halfDayLateMin: 180, minFullMin: 420, isDefault: true, archivedAt: null });
  T.leaveTypes.push({ id: 't2_lt_annual', ...k.r, name: 'Annual leave', code: 'AL', paid: true, allowance: 30, carryForwardMax: 15, allowHalfDay: true, prorate: true, tone: 'mint', position: 0, archivedAt: null });
  T.leaveTypes.push({ id: 't2_lt_sick', ...k.r, name: 'Sick leave', code: 'SL', paid: true, allowance: 15, carryForwardMax: 0, allowHalfDay: true, prorate: false, tone: 'blush', position: 1, archivedAt: null });
  const from = monthStart(k.M2);
  const to = monthEnd(addMonths(k.M0, 2));
  const holidays: Array<[string, string]> = [['12-02', 'National Day'], ['12-03', 'National Day holiday'], ['01-01', 'New Year’s Day']];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    for (const [md, name] of holidays) {
      const date = `${y}-${md}`;
      if (date >= from && date <= to) T.holidays.push({ id: `t2_hol_${date}`, ...k.r, date, name });
    }
  }
  k.cal = { off: new Set([0, 6]), holidays: new Set(T.holidays.filter((h) => h.tenantId === k.tenantId).map((h) => h.date)) };
  T.companyDays.push({ id: 't2_cday_birthday', ...k.r, kind: 'birthday', name: 'Saltwater Studio’s birthday', date: '2021-11-09', yearly: true, note: '', createdAt: k.past(from, '10:00'), createdBy: null });

  // ---------- people
  const people: Array<[key: string, name: string, role: string, title: string, boards: string[], desk: string | null, mgr: string | null, tone: Tone, back: number, salary: number]> = [
    ['layla', 'Layla Haddad', 'owner', 'Studio owner', [], 'Management', null, 'sky', 30, 32000],
    ['omar', 'Omar Siddiqui', 'producer', 'Producer', ['content', 'film'], null, 'layla', 'mint', 18, 18000],
    ['noor', 'Noor Fathima', 'maker', 'Designer', ['content'], null, 'omar', 'peach', 11, 11000],
    ['yusuf', 'Yusuf Kareem', 'maker', 'Editor', ['film'], null, 'omar', 'butter', 9, 12000],
    ['hannah', 'Hannah Reyes', 'bizdev', 'Business development', [], 'Sales', 'layla', 'lilac', 7, 14000],
    ['amal', 'Amal Dev', 'maker', 'Motion designer (freelance)', ['film'], null, 'omar', 'lav', 4, 9000],
  ];
  people.forEach(([key, name, role, title, bds, desk, mgr, tone, back, salary], i) => {
    const joinedOn = dayInMonth(addMonths(k.M0, -back), 3 + i);
    if (key !== 'amal') T.users.push({ id: u(key), email: `${key}@saltwater.example`, name, tone, createdAt: k.past(joinedOn, '09:00'), sample: true });
    const hr: Member['hr'] = { employeeCode: `SW-${pad(i + 1, 3)}`, employment: key === 'amal' ? 'contract' : 'full_time', phone: `97150002${pad(i + 1, 4)}`, dob: null, address: 'Dubai, United Arab Emirates', emergency: null, documents: [], salary: { amount: salary, currency: 'AED' } };
    T.members.push({ id: `t2_m_${key}`, ...k.r, userId: u(key), roleId: `t2_role_${role}`, status: 'active', title, boardIds: bds.map((b) => `t2_b_${b}`), desk, managerId: mgr ? u(mgr) : null, joinedOn, leftOn: null, shiftId: 't2_sh_day', capacity: key === 'amal' ? [0, 120, 120, 120, 120, 120, 0] : null, hr });
  });

  // ---------- clients, retainers, plans
  const line = (key: string, name: string, type: string, board: string, count: number, owner: string, est: number): PlanLine => ({ key, name, description: '', boardId: `t2_b_${board}`, type, count, rhythm: { kind: 'weekly' }, ownerId: u(owner), reviewerId: u('omar'), copyId: null, estimateMin: est, platforms: ['IG'], icon: board === 'film' ? 'video' : 'send' });
  const clients: Array<[key: string, name: string, industry: string, contact: string, tone: Tone, amount: number, lines: PlanLine[]]> = [
    ['palm', 'Palm Grove Cafés', 't2_ind_1', 'Mariam Al Farsi', 'mint', 6000, [line('t2_pl_palm_posts', 'Posts', 'Post', 'content', 8, 'noor', 60), line('t2_pl_palm_clips', 'Clips', 'Clip', 'film', 2, 'yusuf', 240)]],
    ['azure', 'Azure Yachts', 't2_ind_2', 'Daniel Okafor', 'sky', 14000, [line('t2_pl_azure_posts', 'Posts', 'Post', 'content', 6, 'noor', 60), line('t2_pl_azure_films', 'Films', 'Film', 'film', 3, 'amal', 300)]],
    ['minaret', 'Minaret Books', 't2_ind_3', 'Samira Aziz', 'lilac', 4500, [line('t2_pl_minaret_posts', 'Posts', 'Post', 'content', 6, 'noor', 60)]],
  ];
  clients.forEach(([key, name, industry, contact, tone, amount, lines], i) => {
    const id = `t2_c_${key}`;
    const startOn = monthStart(addMonths(k.M0, -3));
    T.clients.push({ id, ...k.r, name, industryId: industry, city: 'Dubai', country: 'United Arab Emirates', tone, contactName: contact, contactPhone: `97150003${pad(i + 1, 4)}`, contactEmail: `${contact.toLowerCase().replace(/[^a-z]+/g, '.')}@${key}.example`, accountManagerId: u('omar'), status: 'active', since: startOn, leadId: null, currency: 'AED', gstin: null, stateCode: null, billingAddress: `${name}, Dubai, United Arab Emirates`, billsWithGst: false, driveUrl: null, createdAt: k.past(addDays(startOn, -3), '12:00'), archivedAt: null });
    T.retainers.push({ id: `t2_rt_${key}`, ...k.r, clientId: id, packageId: null, name: 'Monthly retainer', amount, currency: 'AED', cycle: 'monthly', startOn, endOn: monthEnd(addMonths(k.M0, 8)), billingDay: 1, hoursPerMonth: null, status: 'active', endedOn: null, pauses: [], renewals: [], createdAt: k.past(addDays(startOn, -3), '12:10') });
    T.planVersions.push({ id: `t2_pv_${key}`, ...k.r, clientId: id, effectiveMonth: monthKey(startOn), lines, repeats: true, note: '', createdAt: k.past(addDays(startOn, -2), '15:00'), createdBy: u('omar') });
  });

  // ---------- this month's tasks, walked as far as the month has got
  const elapsed = monthElapsed(k.M0, k.today);
  for (const client of T.clients.filter((c) => c.tenantId === k.tenantId)) {
    const retainer = T.retainers.find((r) => r.clientId === client.id)!;
    const version = planFor(T.planVersions.filter((v) => v.clientId === client.id), k.M0);
    if (!version) continue;
    const createdMs = Math.min(k.ms(monthStart(k.M0), '06:00'), k.nowMs - 5 * MINUTE);
    const proposal = proposeMonth({ client, retainer, version, month: k.M0, existing: [], stagesOf, cal: k.cal, prorate: tenant.settings.prorateMonth, today: monthStart(k.M0), now: k.iso(createdMs), tz: k.tz, actorId: null, newId: () => k.id('tk', 5) });
    const sorted = [...proposal.tasks].sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : 0));
    const doneN = Math.round(sorted.length * Math.max(0, elapsed - 0.03));
    sorted.forEach((t0, i) => {
      let t: Task = { ...t0, sample: true };
      T.taskEvents.push({ id: k.id('te', 5), ...k.r, taskId: t.id, at: t.createdAt, actorId: null, kind: 'created', text: 'Created from the plan by the monthly run' });
      const list = stagesOf(t.boardId);
      const target = i < doneN ? list.length - 1 : i < doneN + 2 ? 1 + (i % Math.max(1, list.length - 2)) : 0;
      if (target > 0) {
        const endDay = i < doneN ? (t.dueOn <= k.today ? t.dueOn : k.today) : k.today;
        const endMs = Math.min(k.ms(endDay, hhmm(11 * 60 + rng.int(0, 300))), k.nowMs - 3 * MINUTE);
        for (let s = 1; s <= target; s++) {
          const d = workingDaysBefore(endDay, target - s, k.cal);
          let at = s === target ? endMs : k.ms(d < k.dateOf(createdMs) ? k.dateOf(createdMs) : d, hhmm(9 * 60 + 30 + s * 55));
          const prev = Date.parse(t.stageSince);
          if (at <= prev) at = prev + 7 * MINUTE;
          if (at > k.nowMs - MINUTE) break;
          const fromStage = list.find((x) => x.id === t.stageId)!;
          const actor = responsibleId(t, fromStage.kind) ?? client.accountManagerId;
          t = moveStage(t, list[s], list, k.iso(at)).task;
          // The client's turn is one approval round: sent on the way in, decided on the way out.
          if (fromStage.kind === 'client') {
            const ap = T.approvals.find((a) => a.taskId === t.id && !a.decision);
            if (ap) {
              const sent = Date.parse(ap.sentAt);
              const openedAt = k.iso(sent + Math.floor((at - sent) / 2));
              Object.assign(ap, { decision: 'approved', decidedAt: k.iso(at), decidedByName: client.contactName, openedAt, opens: 1 });
              T.taskEvents.push({ id: k.id('te', 5), ...k.r, taskId: t.id, at: openedAt, actorId: null, kind: 'approval_opened', text: 'The client opened round 1' });
              T.taskEvents.push({ id: k.id('te', 5), ...k.r, taskId: t.id, at: k.iso(at), actorId: null, kind: 'approval_decided', text: `Round 1: ${client.contactName} approved it` });
            }
          }
          if (list[s].kind === 'client') {
            T.approvals.push({ id: k.id('ap', 4), ...k.r, taskId: t.id, clientId: client.id, round: 1, token: k.token(rng), sentAt: k.iso(at), sentBy: actor, expiresAt: k.iso(at + tenant.settings.approvalLinkDays * DAY), openedAt: null, opens: 0, decidedAt: null, decision: null, decidedByName: '', comment: '', recordedBy: null });
            T.taskEvents.push({ id: k.id('te', 5), ...k.r, taskId: t.id, at: k.iso(at), actorId: actor, kind: 'approval_sent', text: 'Round 1 sent to the client' });
          }
          T.taskEvents.push({ id: k.id('te', 5), ...k.r, taskId: t.id, at: k.iso(at), actorId: actor, kind: 'stage', text: `${fromStage.name} → ${list[s].name}`, fromStageId: fromStage.id, toStageId: list[s].id });
        }
      }
      T.tasks.push(t);
    });
  }

  // ---------- leads
  const leadNames: Array<[string, string, number, number]> = [
    ['Rania Khoury', 'Dune Coffee Roasters', 0, 40], ['Tom Aldridge', 'Harbourline Charters', 1, 33], ['Aisha Noor', 'Paper Lantern Press', 2, 27], ['Karim Saleh', 'Oasis Home Store', 3, 21], ['Lena Fischer', 'Bluewater Dive Club', 0, 16],
    ['Imran Qureshi', 'Saffron Table', 4, 12], ['Sophie Laurent', 'Atelier Nord', 1, 8], ['Hassan Jaber', 'Marina Bites', 0, 5], ['Priya Nair', 'Lighthouse Books', 2, 2], ['Omar Haddad', 'Pearl Coast Rentals', 0, 0],
  ];
  const lsIds = ['t2_ls_inbound', 't2_ls_qualified', 't2_ls_pitched', 't2_ls_won', 't2_ls_lost'];
  leadNames.forEach(([name, company, stage, daysAgo], i) => {
    const createdMs = Math.min(k.ms(addDays(k.today, -daysAgo), hhmm(10 * 60 + i * 37)), k.nowMs - (25 + i * 9) * MINUTE);
    const answered = !(daysAgo === 0);
    const firstMs = answered ? Math.min(createdMs + rng.int(4, 50) * MINUTE, k.nowMs - MINUTE) : null;
    const closeMs = stage >= 3 ? Math.min(createdMs + 6 * 24 * 60 * MINUTE, k.nowMs - 2 * MINUTE) : null;
    const lead: Lead = {
      id: `t2_ld_${pad(i + 1, 3)}`, ...k.r, name, company, phone: `97150004${pad(i + 1, 4)}`, email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`, city: 'Dubai', country: 'United Arab Emirates', industryId: `t2_ind_${(i % 4) + 1}`, sourceId: `t2_src_${(i % 3) + 1}`,
      stageId: lsIds[stage], ownerId: daysAgo === 0 ? null : u('hannah'), serviceIds: ['t2_svc_content'], packageId: null, value: 6000 + (i % 3) * 3000, currency: 'AED', billing: 'monthly', score: stage === 2 ? 'hot' : 'warm', note: '',
      createdAt: k.iso(createdMs), createdBy: null, firstResponseAt: firstMs != null ? k.iso(firstMs) : null, stageSince: k.iso(closeMs ?? firstMs ?? createdMs), wonAt: stage === 3 && closeMs ? k.iso(closeMs) : null, lostAt: stage === 4 && closeMs ? k.iso(closeMs) : null, lostReasonId: stage === 4 ? 't2_lr_1' : null, lostNote: stage === 4 ? 'Budget moved to events.' : '', clientId: null, archivedAt: null,
    };
    T.leads.push(lead);
    T.leadEvents.push({ id: k.id('le'), ...k.r, leadId: lead.id, at: lead.createdAt, actorId: null, kind: 'created', text: 'Came in from the website' });
    if (firstMs != null) T.leadEvents.push({ id: k.id('le'), ...k.r, leadId: lead.id, at: k.iso(firstMs), actorId: u('hannah'), kind: 'call', text: 'First call' });
    if (stage < 3 && answered && i % 2 === 0) T.followUps.push({ id: k.id('fu'), ...k.r, leadId: lead.id, dueAt: k.ts(addDays(k.today, (i % 4) - 1), '11:00'), type: 'call', note: 'Call back with options', ownerId: u('hannah'), doneAt: null, doneBy: null, outcome: '', moved: 0, createdAt: k.iso(Math.min(firstMs! + 5 * MINUTE, k.nowMs)), createdBy: u('hannah') });
  });

  // ---------- invoices and receipts
  const drafts: Array<{ clientId: ID; retainerId: ID; period: string; date: ISODate; amount: number }> = [];
  for (const r of T.retainers.filter((x) => x.tenantId === k.tenantId)) for (const period of periodsDue(r, k.today)) drafts.push({ clientId: r.clientId, retainerId: r.id, period, date: period === monthKey(r.startOn) ? r.startOn : dayInMonth(period, r.billingDay), amount: r.amount });
  drafts.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.clientId < b.clientId ? -1 : 1));
  const seqOf = new Map<string, number>();
  drafts.forEach((d, i) => {
    const client = T.clients.find((c) => c.id === d.clientId)!;
    const approved = d.period < k.M0;
    const fy = approved ? fyOf(d.date, tenant.settings.fyStartMonth) : null;
    let seq: number | null = null;
    if (fy) {
      seq = (seqOf.get(fy) ?? 0) + 1;
      seqOf.set(fy, seq);
    }
    const id = `t2_inv_${pad(i + 1, 3)}`;
    const inv: Invoice = {
      id, ...k.r, number: fy && seq ? docNumber(tenant.settings.billing.nonGstInvoicePrefix, fy, seq) : null, series: 'non_gst', fy, seq, clientId: d.clientId, retainerId: d.retainerId, period: d.period, origin: 'retainer', quotationId: null,
      party: { name: client.contactName, company: client.name, address: client.billingAddress, phone: client.contactPhone, gstin: null, stateCode: null, country: client.country }, currency: 'AED', fxRate: 1,
      items: [{ id: `${id}_i1`, serviceId: 't2_svc_content', description: `Monthly retainer: ${d.period}`, quantity: 1, rate: d.amount, kind: 'service', sac: null }], discount: { kind: 'none', value: 0 }, gstMode: 'none', gstRate: 0,
      invoiceDate: approved ? d.date : null, dueDays: 30, dueDate: approved ? addDays(d.date, 30) : null, status: approved ? 'approved' : 'draft', approvedBy: approved ? u('layla') : null, approvedAt: approved ? k.past(d.date, '10:30') : null, cancelledAt: null, cancelReason: '', notes: '', terms: tenant.settings.billing.terms, createdBy: null, createdAt: k.past(d.date, '06:05'),
    };
    T.invoices.push(inv);
    const payOn = addDays(d.date, 9 + (i % 5));
    if (approved && payOn <= k.today && !(client.id === 't2_c_minaret' && d.period === k.M1)) {
      const total = docTotals(inv).total;
      const rid = `t2_rc_${pad(i + 1, 3)}`;
      T.receipts.push({ id: rid, ...k.r, clientId: d.clientId, receivedOn: payOn, amount: total, currency: 'AED', fxRate: 1, method: 'bank', reference: `SAMPLE-SW-${pad(i + 1, 3)}`, note: '', recordedBy: u('layla'), at: k.past(payOn, '14:00') });
      T.allocations.push({ id: `t2_al_${pad(i + 1, 3)}`, ...k.r, receiptId: rid, invoiceId: id, amount: total, tds: 0, appliedOn: payOn });
    }
  });

  // ---------- two weeks of attendance
  const shift = T.shifts.find((s) => s.id === 't2_sh_day')!;
  for (const m of T.members.filter((x) => x.tenantId === k.tenantId)) {
    const r = makeRng(`t2:att:${m.userId}`);
    for (const d of eachDay(addDays(k.today, -14), addDays(k.today, -1))) {
      const sh = shift.days[weekday(d)];
      if (!sh || k.cal.holidays.has(d) || d < m.joinedOn || r.chance(0.04)) continue;
      const inMin = minutesOf(sh.start) + (r.chance(0.12) ? r.int(16, 45) : r.int(-15, 10));
      T.attendance.push({ id: k.id('at'), ...k.r, userId: m.userId, date: d, mode: m.userId === 'u_amal' ? 'home' : 'office', in: { at: k.ts(d, hhmm(inMin)), lat: null, lng: null, distanceM: null }, out: { at: k.ts(d, hhmm(minutesOf(sh.end) + r.int(0, 40))), lat: null, lng: null, distanceM: null }, note: '', regularised: null });
    }
  }
  T.leaveRequests.push({ id: 't2_lv_001', ...k.r, userId: u('noor'), typeId: 't2_lt_annual', from: addDays(k.today, 10), to: addDays(k.today, 14), half: null, reason: 'Family visit', status: 'pending', decidedBy: null, decidedAt: null, decisionNote: '', createdAt: k.past(addDays(k.today, -1), '12:00') });
  T.savedViews.push({ id: 't2_sv_01', ...k.r, ownerId: u('hannah'), name: 'Pitched', path: '/leads', query: 'stage=t2_ls_pitched', color: '#0E7C86', visibility: 'everyone', pinned: true, showCount: true, position: 0, createdAt: k.past(addDays(k.today, -12), '10:00') });
  T.notifications.push({ id: 't2_nt_001', ...k.r, userId: u('layla'), type: 'leave', title: 'Noor asked for leave', body: 'Five days from next week.', link: '/hr/leave', at: k.past(addDays(k.today, -1), '12:01'), readAt: null });
  T.audit.push({ id: 't2_au_001', ...k.r, at: k.past(addDays(k.today, -20), '10:00'), actorId: u('layla'), actorName: 'Layla Haddad', area: 'settings', entityId: null, action: 'settings_changed', summary: 'Working week set to Monday to Friday' });
}
