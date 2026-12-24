// @vitest-environment jsdom
/**
 * The data the app starts with: Reform Media's team and clients as the two documents give
 * them, nothing made up around them, and a workspace that behaves from its first minute:
 * the month's work is created from the plans, nobody is absent on a day before the
 * workspace existed, and a retainer with no fee bills nothing.
 */
import { describe, expect, it } from 'vitest';
import { setNowForTests } from '@/data/clock';
import { runJobs, type JobReport } from '@/data/jobs';
import { attendanceDays, canSeeBoard, clientMonth, leaveBalances } from '@/data/select';
import { resolveSession, setAuth } from '@/data/session';
import { initStore, store } from '@/data/store';
import { buildView, type View } from '@/data/view';
import { periodsDue } from '@/domain/billing';
import { ROLE_TEMPLATES } from '@/domain/permissions';
import { isWorkingDay, onOrBefore } from '@/domain/plans';
import type { ID, TableName, Tables } from '@/domain/types';
import { addDays, monthEnd, monthKey, monthStart, tsOf, type ISODate, type TS } from '@/lib/dates';
import { dayWords } from '@/features/hr/common';
import { canOpen, homeFor, visibleNav } from '@/shell/nav';
import { buildReform, REFORM, reformClientId } from './index';

const KOLKATA = 'Asia/Kolkata';
const at = (today: ISODate, time: string): TS => tsOf(today, time, KOLKATA);
const TODAY: ISODate = '2026-12-03';
const NOW = at(TODAY, '11:30');
const R = REFORM.tenantId;

const tables = (): Tables => store.getState().tables;

/** A first start of the app on a given day: the data is built, then the system's jobs run. */
async function start(today: ISODate = TODAY, now: TS = NOW): Promise<JobReport[]> {
  setNowForTests(now);
  localStorage.clear();
  await initStore({ seed: () => ({ tables: buildReform(today, now), seededFor: today }), persist: false, fresh: true });
  setAuth({ userId: null, tenantId: null, actingAs: null });
  return runJobs();
}

function viewOf(userId: ID, today: ISODate = TODAY): View {
  setAuth({ userId, tenantId: R, actingAs: null });
  const st = resolveSession(tables());
  if (st.kind !== 'ok') throw new Error(`${userId} cannot sign in`);
  return buildView(tables(), st.session, today, store.getState().version);
}

/** Who "the Management" of the job descriptions is: the founder, named on 5 December 2026. */
const FOUNDER_NAME = 'Ramshina Mahmood';

/** The job descriptions, as they read: name, title, who the person reports to. */
const TEAM_AS_WRITTEN: Array<[name: string, title: string, reportsTo: string]> = [
  ['Fasna', 'Operations manager', FOUNDER_NAME],
  ['Aparna', 'HR & accounts', 'Fasna'],
  ['Shajan', 'Video creative director', FOUNDER_NAME],
  ['Shifana', 'Production coordinator', 'Fasna'],
  ['Adhila', 'Assistant production coordinator', 'Shifana'],
  ['Adharsh', 'Videographer', 'Shifana'],
  ['Akshay', 'Video editor', 'Shifana'],
  ['Afna', 'Video editor', 'Shifana'],
  ['Subhash', 'Head of designs', 'Shajan'],
  ['Vipin', 'Graphic designer', 'Subhash'],
  ['Hathim', 'Graphic designer', 'Subhash'],
  ['Dilha', 'Junior graphic designer', 'Subhash'],
  ['Sreerag', 'Performance marketer', 'Fasna'],
  ['Ayisha Hida', 'Junior performance marketer', 'Sreerag'],
  ['Nazim', 'Digital marketing intern', 'Sreerag'],
  ['Ayisha Shaima', 'Social media intern', 'Fasna'],
  ['Nishana', 'Personal branding strategist · Content team lead', 'Fasna'],
  ['Hridhya', 'Content writer', 'Nishana'],
];

/** The deliverables document: each client and what it is owed a month, at the lower end of every range. */
const OWED: Array<[key: string, name: string, lines: Record<string, number>]> = [
  ['frontline_academy', 'Frontline Academy', { 'PM videos (5 to 8)': 5, 'Creative videos (social)': 2, 'Informative videos (social)': 2, 'AI videos (social)': 2, 'Testimonials (PM)': 4, 'PM posts (10 to 12)': 10 }],
  ['frontline_gs', 'Frontline Global Studies', { 'Creative videos': 2, 'Presentation videos': 2, Posters: 6 }],
  ['frontline_ai', 'Frontline AI', { 'Faculty videos': 4, Posters: 6 }],
  ['volker_motors', 'Volker Motors', { 'Concept videos': 2, 'AI videos': 2, 'Presentation videos': 5, 'Performance creatives': 5 }],
  ['gokite', 'Gokite', { Videos: 6, 'Thumbnail designs': 6, 'LinkedIn posts': 12 }],
  ['kenza', 'Kenza', { 'LinkedIn posts': 10, 'Facebook posts (6 to 10)': 6 }],
  ['captain_window', 'Captain window', { Posters: 10, Videos: 18 }],
  ['drillshore', 'Drillshore', { Posters: 5, Videos: 10 }],
  ['kanta', 'Kanta', { Posters: 10, Videos: 2, 'LinkedIn posts (6 to 10)': 6 }],
];
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const owedBy = (lines: Record<string, number>) => sum(Object.values(lines));
const OWED_A_MONTH = sum(OWED.map(([, , lines]) => owedBy(lines)));

describe('Reform Media’s workspace: what the documents say', () => {
  const T = buildReform(TODAY, NOW);
  const userName = (id: ID | null) => T.users.find((u) => u.id === id)?.name ?? null;

  it('is one workspace, with a platform admin beside it', () => {
    expect(T.tenants.map((t) => [t.id, t.name])).toEqual([[R, 'Reform Media']]);
    expect(T.users.filter((u) => u.platformAdmin).map((u) => u.id)).toEqual([REFORM.platformAdminUserId]);
    expect(T.members.some((m) => m.userId === REFORM.platformAdminUserId)).toBe(false);
  });

  it('seats the eighteen people the job descriptions name, under the titles and managers they give', () => {
    const team = T.members.filter((m) => m.userId !== REFORM.ownerUserId);
    expect(team.map((m) => [userName(m.userId), m.title, userName(m.managerId)])).toEqual(TEAM_AS_WRITTEN);
    expect(team.every((m) => m.status === 'active')).toBe(true);
    expect(team.filter((m) => m.hr.employment === 'intern').map((m) => userName(m.userId))).toEqual(['Nazim', 'Ayisha Shaima']);
  });

  it('gives the owner’s seat to the founder by name, on the same id as before', () => {
    const owner = T.members.find((m) => m.userId === REFORM.ownerUserId)!;
    expect(REFORM.ownerUserId).toBe('u_management');
    expect(userName(owner.userId)).toBe(FOUNDER_NAME);
    expect(owner.title).toBe('Founder');
    expect(T.tenants[0].name).toBe('Reform Media');
    expect(T.roles.find((r) => r.id === owner.roleId)?.system).toBe('owner');
    expect(owner.managerId).toBeNull();
    expect(T.members.filter((m) => T.roles.find((r) => r.id === m.roleId)?.system === 'owner')).toHaveLength(1);
  });

  it('adds two roles of its own to the standard eight', () => {
    expect(T.roles).toHaveLength(10);
    expect(T.roles.map((r) => r.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(T.roles.filter((r) => !ROLE_TEMPLATES.some((t) => t.name === r.name)).map((r) => r.name)).toEqual(['Operations manager', 'HR & accounts']);
    // Listed where they belong: operations straight under the founder, HR & accounts straight under HR.
    expect(T.roles[1].name).toBe('Operations manager');
    expect(T.roles[T.roles.findIndex((r) => r.name === 'HR & accounts') - 1].name).toBe(ROLE_TEMPLATES.find((t) => t.key === 'hr')!.name);
    const roleOf = (name: string) => T.roles.find((r) => r.id === T.members.find((m) => userName(m.userId) === name)!.roleId)!.name;
    expect(roleOf('Fasna')).toBe('Operations manager');
    expect(roleOf('Aparna')).toBe('HR & accounts');
    expect(['Shajan', 'Shifana', 'Subhash', 'Sreerag', 'Nishana'].map(roleOf)).toEqual(new Array(5).fill('Team lead'));
    expect(roleOf('Vipin')).toBe('Designer, editor, writer');
  });

  it('puts each board under the person whose job description says they run that work', () => {
    const lead = (slug: string) => userName(T.boards.find((b) => b.slug === slug)?.leadId ?? null);
    const leads = Object.fromEntries(T.boards.map((b) => [b.name, userName(b.leadId)]));
    expect(Object.values(leads).filter(Boolean).sort()).toEqual(['Nishana', 'Nishana', 'Shifana', 'Sreerag', 'Subhash', 'Subhash']);
    expect(lead('pr')).toBeNull();
    // Whoever leads a board is on it.
    for (const b of T.boards) if (b.leadId) expect(T.members.find((m) => m.userId === b.leadId)!.boardIds, b.name).toContain(b.id);
  });

  it('holds the nine clients and exactly what each is owed a month', () => {
    expect(T.clients.map((c) => c.name)).toEqual(OWED.map(([, name]) => name));
    for (const [key, name, lines] of OWED) {
      const versions = T.planVersions.filter((v) => v.clientId === reformClientId(key));
      expect(versions, name).toHaveLength(1);
      expect(Object.fromEntries(versions[0].lines.map((l) => [l.name, l.count])), name).toEqual(lines);
    }
    expect(OWED.map(([, , lines]) => owedBy(lines))).toEqual([25, 10, 10, 14, 24, 16, 28, 15, 18]);
    expect(OWED_A_MONTH).toBe(160);
  });

  it('keeps the services each client is on, as a pinned note', () => {
    const note = (key: string) => T.clientNotes.find((n) => n.clientId === reformClientId(key))!;
    expect(note('kanta').body).toBe('Services: Social media marketing · Performance marketing · Branding · Website · LinkedIn');
    expect(note('gokite').body).toBe('Services: Personal branding');
    expect(T.clientNotes.every((n) => n.pinned && n.authorId === null)).toBe(true);
    expect(T.services.map((s) => s.name)).toEqual(['Social media marketing', 'Performance marketing', 'SEO', 'LinkedIn', 'Personal branding', 'Branding', 'Website']);
  });
});

describe('Reform Media’s workspace: nothing invented', () => {
  const T = buildReform(TODAY, NOW);

  it('fills only the tables the documents and a working set-up need', () => {
    const filled = (Object.keys(T) as TableName[]).filter((name) => T[name].length > 0).sort();
    expect(filled).toEqual(
      ['boards', 'clientNotes', 'clients', 'expenseCategories', 'holidays', 'industries', 'leadSources', 'leadStages', 'leaveTypes', 'lostReasons', 'members', 'planVersions', 'retainers', 'roles', 'savedViews', 'services', 'shifts', 'stages', 'tenants', 'users'].sort(),
    );
  });

  it('starts everyone with favourite views of the work: four by state, then one for each real client', () => {
    const views = [...T.savedViews].sort((a, b) => a.position - b.position);
    expect(views.slice(0, 4).map((s) => [s.name, s.query])).toEqual([
      ['Overdue', 'state=late'],
      ['Coming up', 'state=soon'],
      ['Still not done', 'state=open'],
      ['Pending from last month', 'state=pending'],
    ]);
    // One for each client and no other: the name is the client's, and it opens that client's tasks.
    expect(views.slice(4).map((s) => [s.name, s.query])).toEqual(T.clients.map((c) => [c.name, `client=${c.id}`]));
    expect(views).toHaveLength(4 + 9);
    for (const s of views) {
      expect(s.path, s.name).toBe('/projects');
      expect(s.ownerId, s.name).toBe(REFORM.ownerUserId);
      expect([s.visibility, s.pinned, s.showCount], s.name).toEqual(['everyone', true, true]);
    }
    expect(new Set(views.map((s) => s.id)).size).toBe(views.length);
  });

  it('makes up nothing about a person: no phone, address, birthday, salary, code or documents', () => {
    for (const m of T.members) {
      expect(m.hr, m.id).toEqual({ employeeCode: '', employment: m.hr.employment, phone: '', dob: null, address: '', emergency: null, documents: [], salary: null });
      expect(m.capacity).toBeNull();
    }
    // Everyone at Reform signs in with <name>@reformmedia.co (the founder, 6 December 2026); the platform's own seat is not Reform's.
    expect(T.users.filter((u) => !u.platformAdmin).every((u) => /^[a-z]+@reformmedia\.co$/.test(u.email))).toBe(true);
    expect(new Set(T.users.map((u) => u.email)).size).toBe(T.users.length);
  });

  it('makes up nothing about a client: no contact, city, industry, account manager, GSTIN or fee', () => {
    for (const c of T.clients) {
      expect([c.contactName, c.contactPhone, c.contactEmail, c.city, c.billingAddress], c.name).toEqual(['', '', '', '', '']);
      expect([c.industryId, c.accountManagerId, c.gstin, c.leadId, c.driveUrl], c.name).toEqual([null, null, null, null, null]);
    }
    expect(T.retainers.map((r) => r.amount)).toEqual(new Array(9).fill(0));
    expect(T.services.every((s) => Object.keys(s.rates).length === 0)).toBe(true);
    for (const v of T.planVersions) for (const l of v.lines) expect([l.ownerId, l.reviewerId, l.copyId, l.rhythm.kind], `${v.clientId} ${l.name}`).toEqual([null, null, null, 'anytime']);
  });

  it('leaves the workspace’s own unknowns empty: GSTIN, phone, email, bank details, exchange rates, office location', () => {
    const t = T.tenants[0];
    expect([t.gstin, t.phone, t.email]).toEqual([null, '', '']);
    expect(t.fxRates).toEqual({});
    expect([t.settings.billing.bank, t.settings.billing.signatory]).toEqual(['', '']);
    expect(t.settings.office).toBeNull();
  });

  it('lists only the public holidays that fall on the same date every year', () => {
    expect(T.holidays.map((h) => [h.date, h.name])).toEqual([
      ['2026-12-25', 'Christmas'],
      ['2027-01-26', 'Republic Day'],
      ['2027-05-01', 'May Day'],
      ['2027-08-15', 'Independence Day'],
      ['2027-10-02', 'Gandhi Jayanti'],
    ]);
  });
});

describe('Reform Media’s workspace: it holds together', () => {
  const T = buildReform(TODAY, NOW);
  const idsOf = (name: TableName) => new Set((T[name] as Array<{ id: ID }>).map((r) => r.id));
  const members = new Set(T.members.map((m) => m.userId));

  it('has unique ids, one tenant on every row, and nothing dated after now', () => {
    const nowMs = Date.parse(NOW);
    for (const [name, rows] of Object.entries(T) as Array<[TableName, Array<{ id: ID; tenantId?: ID }>]>) {
      expect(new Set(rows.map((r) => r.id)).size, `${name} ids`).toBe(rows.length);
      if (name !== 'users' && name !== 'tenants') expect(rows.every((r) => r.tenantId === R), `${name} tenant`).toBe(true);
      for (const stamp of JSON.stringify(rows).match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g) ?? []) expect(Date.parse(stamp), `${name} ${stamp}`).toBeLessThanOrEqual(nowMs);
    }
  });

  it('resolves every reference', () => {
    const [users, roles, shifts, boards, clients] = (['users', 'roles', 'shifts', 'boards', 'clients'] as TableName[]).map(idsOf);
    for (const m of T.members) {
      expect(users.has(m.userId) && roles.has(m.roleId) && shifts.has(m.shiftId!), m.id).toBe(true);
      expect(m.boardIds.every((b) => boards.has(b)), `${m.id} boards`).toBe(true);
      if (m.managerId) expect(members.has(m.managerId) && m.managerId !== m.userId, `${m.id} manager`).toBe(true);
    }
    for (const b of T.boards) if (b.leadId) expect(members.has(b.leadId), b.id).toBe(true);
    for (const s of T.stages) expect(boards.has(s.boardId), s.id).toBe(true);
    for (const s of T.services) expect(boards.has(s.boardId!), s.id).toBe(true);
    for (const r of T.retainers) expect(clients.has(r.clientId), r.id).toBe(true);
    for (const n of T.clientNotes) expect(clients.has(n.clientId), n.id).toBe(true);
    const lineKeys = new Set<string>();
    for (const v of T.planVersions) {
      expect(clients.has(v.clientId), v.id).toBe(true);
      for (const l of v.lines) {
        expect(boards.has(l.boardId), `${v.id} ${l.key}`).toBe(true);
        expect(lineKeys.has(l.key), `${l.key} is used once`).toBe(false);
        lineKeys.add(l.key);
        expect(l.count).toBeGreaterThan(0);
        expect(l.estimateMin).toBeGreaterThan(0);
      }
    }
  });

  it('has no chain of managers that loops, and every chain ends at the owner', () => {
    const managerOf = new Map(T.members.map((m) => [m.userId, m.managerId]));
    for (const m of T.members) {
      let at: ID | null = m.userId;
      const seen = new Set<ID>();
      while (at && managerOf.get(at)) {
        expect(seen.has(at), `${m.id} loops`).toBe(false);
        seen.add(at);
        at = managerOf.get(at) ?? null;
      }
      expect(at, m.id).toBe(REFORM.ownerUserId);
    }
  });

  it('has boards that start at to-do and end at done, one default shift, and capacity that agrees with it', () => {
    for (const board of T.boards) {
      const stages = T.stages.filter((s) => s.boardId === board.id).sort((a, b) => a.position - b.position);
      expect([stages[0].kind, stages[stages.length - 1].kind, stages.filter((s) => s.main).length], board.name).toEqual(['todo', 'done', 1]);
    }
    expect(T.shifts.filter((s) => s.isDefault)).toHaveLength(1);
    T.tenants[0].settings.capacity.forEach((min, day) => expect(min === 0, `weekday ${day}`).toBe(T.shifts[0].days[day] == null));
  });

  it('is the same on every run and does not read the real clock or roll dice', () => {
    const before = JSON.stringify(T);
    const realRandom = Math.random;
    const realNow = Date.now;
    try {
      Math.random = () => {
        throw new Error('the data called Math.random');
      };
      Date.now = () => {
        throw new Error('the data called Date.now');
      };
      expect(JSON.stringify(buildReform(TODAY, NOW))).toBe(before);
    } finally {
      Math.random = realRandom;
      Date.now = realNow;
    }
  });
});

describe('Reform Media’s workspace: the first time it is opened', () => {
  it('creates the month’s 160 pieces of work from the plans, once, and drafts no invoice for a fee nobody has set', async () => {
    const first = await start();
    expect(first).toEqual([{ tenantId: R, tasksCreated: OWED_A_MONTH, invoicesDrafted: 0 }]);
    expect(runJobs()).toEqual([{ tenantId: R, tasksCreated: 0, invoicesDrafted: 0 }]);
    const T = tables();
    expect(T.tasks).toHaveLength(160);
    expect(T.invoices).toEqual([]);
    for (const [key, name, lines] of OWED) expect(T.tasks.filter((t) => t.clientId === reformClientId(key)).length, name).toBe(owedBy(lines));
    const onBoard = (slug: string) => T.tasks.filter((t) => t.boardId === T.boards.find((b) => b.slug === slug)!.id).length;
    expect([onBoard('video'), onBoard('posters'), onBoard('social-media')]).toEqual([68, 58, 34]);
  });

  it('leaves every piece unassigned, at the start of its board and due by the month’s last working day', async () => {
    await start();
    const T = tables();
    const v = viewOf(REFORM.ownerUserId);
    const lastWorkingDay = onOrBefore(monthEnd(monthKey(TODAY)), v.cal);
    expect(lastWorkingDay).toBe('2026-12-31');
    for (const t of T.tasks) {
      expect([t.origin, t.workMonth, t.dueOn, t.completedAt, t.cancelledAt], t.title).toEqual(['plan', '2026-12', lastWorkingDay, null, null]);
      expect(t.steps.every((s) => s.userId === null && s.doneAt === null), `${t.title} has nobody on it`).toBe(true);
      expect(t.helperIds).toEqual([]);
      expect(v.kindOf(t.stageId), t.title).toBe('todo');
    }
  });

  it('reads as a month just begun: everything planned, nothing done, nothing late, nothing carried in', async () => {
    await start();
    const v = viewOf(REFORM.ownerUserId);
    for (const [key, name, lines] of OWED) {
      const m = clientMonth(v, reformClientId(key), '2026-12')!;
      expect([m.book.planned, m.book.done, m.carriedIn.length, m.partial], name).toEqual([owedBy(lines), 0, 0, false]);
      expect(m.lines.map((l) => [l.name, l.planned]), name).toEqual(Object.entries(lines));
    }
    expect(v.tasks.filter((t) => t.dueOn < v.today)).toEqual([]);
  });

  it.each([
    ['the 1st of a month', '2027-02-01', '09:05'],
    ['the last day of a month', '2027-01-31', '17:45'],
    ['late on the last evening of a year', '2026-12-31', '23:50'],
    ['a leap day', '2028-02-29', '16:10'],
  ])('does the same on %s (%s %s)', async (_label, today, time) => {
    const report = await start(today, at(today, time));
    expect(report).toEqual([{ tenantId: R, tasksCreated: OWED_A_MONTH, invoicesDrafted: 0 }]);
    const v = viewOf(REFORM.ownerUserId, today);
    const due = onOrBefore(monthEnd(monthKey(today)), v.cal);
    expect(isWorkingDay(due, v.cal)).toBe(true);
    expect(new Set(tables().tasks.map((t) => `${t.workMonth} ${t.dueOn}`))).toEqual(new Set([`${monthKey(today)} ${due}`]));
    // Nothing starts out late, unless the month's last working day has already gone (it ends on a Sunday).
    expect(due >= today || !isWorkingDay(today, v.cal)).toBe(true);
    for (const m of tables().members) expect(m.joinedOn <= today, m.id).toBe(true);
  });
});

describe('Reform Media’s workspace: attendance and leave start with the workspace', () => {
  it('marks nobody absent on a day before the workspace existed', async () => {
    await start();
    const v = viewOf(REFORM.ownerUserId);
    expect(v.tenant.settings.attendanceFrom).toBe(TODAY);
    for (const m of v.members) {
      const days = attendanceDays(v, m.userId, monthStart('2026-11'), TODAY, NOW);
      expect(days.filter((d) => d.date < TODAY).map((d) => d.status), m.id).toEqual(new Array(days.length - 1).fill('na'));
      expect(days[days.length - 1].status, `${m.id} today`).toBe('pending');
    }
  });

  it('says so on the calendar: an earlier day is “Not counted”, not a day before joining or after leaving', async () => {
    await start();
    const v = viewOf('u_vipin');
    const me = v.member('u_vipin')!;
    const [yesterday, today] = attendanceDays(v, 'u_vipin', addDays(TODAY, -1), TODAY, NOW);
    expect(dayWords(yesterday, me)).toEqual({ label: 'Not counted', tone: 'neutral', notes: ['Before attendance was counted here'] });
    expect(dayWords(today, me).label).not.toBe('Not counted');
  });

  it('counts from that day on: someone who does not check in the next working day is absent for it', async () => {
    await start();
    const tomorrow = addDays(TODAY, 1);
    const later = addDays(TODAY, 2);
    setNowForTests(at(later, '10:00'));
    const v = viewOf('u_vipin', later);
    const days = attendanceDays(v, 'u_vipin', TODAY, later, at(later, '10:00'));
    expect(days.map((d) => [d.date, d.status])).toEqual([
      [TODAY, 'absent'],
      [tomorrow, 'absent'],
      [later, 'pending'],
    ]);
  });

  it('gives everyone the year’s full allowance to start from, since nobody’s joining date is known', async () => {
    await start();
    const v = viewOf(REFORM.ownerUserId);
    expect(new Set(v.members.map((m) => m.joinedOn))).toEqual(new Set(['2026-01-01']));
    const casual = leaveBalances(v, 'u_vipin').find((b) => v.leaveType(b.typeId)?.code === 'CL')!;
    expect([casual.entitled, casual.taken, casual.left]).toEqual([12, 0, 12]);
  });
});

describe('Reform Media’s workspace: a retainer with no fee', () => {
  it('bills nothing, however many months it has run', () => {
    const T = buildReform(TODAY, NOW);
    for (const r of T.retainers) expect(periodsDue(r, '2027-06-15'), r.id).toEqual([]);
    expect(periodsDue({ ...T.retainers[0], amount: 25000 }, TODAY).length).toBeGreaterThan(0);
  });
});

describe('Reform Media’s workspace: who sees what', () => {
  it('lets every one of the nineteen in, with somewhere to go and no link that would refuse them', async () => {
    await start();
    for (const m of tables().members) {
      const v = viewOf(m.userId);
      const links = visibleNav(v).flatMap((s) => s.items);
      expect(links.length, m.id).toBeGreaterThan(0);
      for (const item of links) expect(canOpen(v, item.to), `${m.id} → ${item.to}`).toBe(true);
      expect(canOpen(v, homeFor(v)), `${m.id} home`).toBe(true);
    }
  });

  it('the owner sees everything', async () => {
    await start();
    const v = viewOf(REFORM.ownerUserId);
    expect([v.tasks.length, v.clients.length, v.members.length]).toEqual([160, 9, 19]);
    expect(v.can('settings.roles') && v.can('people.salary') && v.can('invoices.view')).toBe(true);
  });

  it('the operations manager sees all the work and all the people, and no money, salaries or roles', async () => {
    await start();
    const v = viewOf('u_fasna');
    expect([v.tasks.length, v.clients.length, v.members.length]).toEqual([160, 9, 19]);
    expect(v.activeBoards.every((b) => canSeeBoard(v, b))).toBe(true);
    expect([v.scope('tasks.assign'), v.scope('leave.approve'), v.scope('attendance.view')]).toEqual(['all', 'all', 'all']);
    for (const key of ['invoices.view', 'people.salary', 'people.manage', 'settings.roles', 'settings.workspace', 'leads.view'] as const) expect(v.can(key), key).toBe(false);
    // Her own expense claims, like anyone's; not the agency's.
    expect(v.scope('expenses.view')).toBe('own');
    expect(canOpen(v, '/clients/invoices')).toBe(false);
    expect(canOpen(v, '/settings/roles')).toBe(false);
    expect(homeFor(v)).toBe('/dashboard');
  });

  it('HR and accounts runs people and money, sees salaries, and is not handed the work', async () => {
    await start();
    const v = viewOf('u_aparna');
    for (const key of ['people.manage', 'people.salary', 'invoices.view', 'expenses.view', 'hiring.view'] as const) expect(v.can(key), key).toBe(true);
    expect([v.scope('attendance.view'), v.scope('leave.approve')]).toEqual(['all', 'all']);
    expect(v.can('settings.roles')).toBe(false);
    expect(v.members).toHaveLength(19);
    expect(v.tasks).toEqual([]);
  });

  it('a team lead sees the boards they are on, and can hand out that work', async () => {
    await start();
    const shifana = viewOf('u_shifana');
    expect(new Set(shifana.tasks.map((t) => shifana.board(t.boardId)?.name))).toEqual(new Set(['Video']));
    expect(shifana.tasks).toHaveLength(68);
    expect(shifana.scope('tasks.assign')).toBe('team');
    const subhash = viewOf('u_subhash');
    expect(subhash.tasks).toHaveLength(58);
    const nishana = viewOf('u_nishana');
    expect(nishana.tasks).toHaveLength(34);
    for (const v of [shifana, subhash, nishana]) expect(v.can('invoices.view') || v.can('people.salary') || v.can('settings.roles')).toBe(false);
  });

  it('a designer sees their board’s work and their own records, and nothing of money, leads or settings', async () => {
    await start();
    const v = viewOf('u_vipin');
    expect(v.tasks).toHaveLength(58);
    expect(new Set(v.tasks.map((t) => v.board(t.boardId)?.name))).toEqual(new Set(['Posters']));
    expect(v.scope('tasks.edit')).toBe('own');
    for (const key of ['invoices.view', 'leads.view', 'people.salary', 'settings.roles', 'tasks.assign', 'dash.overview'] as const) expect(v.can(key), key).toBe(false);
    // Home is their own dashboard: what is in their hands, and what else is open on their board.
    expect(homeFor(v)).toBe('/dashboard/me');
    expect(canOpen(v, '/settings/roles')).toBe(false);
  });
});
