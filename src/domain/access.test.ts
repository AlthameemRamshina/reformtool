import { describe, expect, it } from 'vitest';
import {
  allowed,
  buildAccess,
  canAssignTask,
  canDecideLeave,
  canEditClient,
  canEditInvoice,
  canEditLead,
  canEditPlan,
  canEditQuote,
  canEditTask,
  canRunApproval,
  canSeeAttendance,
  canSeeClient,
  canSeeClientMoney,
  canSeeExpense,
  canSeeInvoice,
  canSeeLead,
  canSeeLeave,
  canSeeQuote,
  canSeeRecord,
  canSeeTask,
  canSeeTime,
  canSeeWorkload,
  canSetLeadOwner,
  level,
  onTask,
  type AccessCtx,
} from './access';
import { mkClient, mkExpense, mkInvoice, mkLead, mkMember, mkSession, mkTask, mkTenant, steps3 } from './testkit';
import type { Member } from './types';

/**
 * One small agency.
 *   founder   u_f                         manages client B
 *   account   u_am   (no boards)          manages client A
 *   team lead u_tl   design board         u_c1 reports to them
 *   creative  u_c1   design board
 *   creative  u_c2   video board
 *   PR        u_pr   pr board
 *   sales     u_s1, u_s2
 *   HR        u_hr
 *   accounts  u_ac
 */
const seats: Record<string, [string, Partial<Member>]> = {
  u_f: ['founder', {}],
  u_am: ['account_lead', {}],
  u_tl: ['team_lead', { boardIds: ['b_design'] }],
  u_c1: ['creative', { boardIds: ['b_design'], managerId: 'u_tl' }],
  u_c2: ['creative', { boardIds: ['b_video'] }],
  u_pr: ['pr', { boardIds: ['b_pr'] }],
  u_s1: ['sales', {}],
  u_s2: ['sales', {}],
  u_hr: ['hr', {}],
  u_ac: ['accounts', {}],
};

const members = Object.entries(seats).map(([id, [, m]]) => mkMember(id, m));
const clientA = mkClient('c_a', { accountManagerId: 'u_am' });
const clientB = mkClient('c_b', { accountManagerId: 'u_f' });
const clients = [clientA, clientB];

// t1: client A, design. Designer u_c1, reviewer u_tl, client contact u_am. Made by u_am.
const t1 = mkTask({ id: 't1', clientId: 'c_a', boardId: 'b_design', steps: steps3('u_c1', 'u_tl', 'u_am'), createdBy: 'u_am' });
// t2: client B, video. Editor u_c2. Made by the founder.
const t2 = mkTask({ id: 't2', clientId: 'c_b', boardId: 'b_video', steps: steps3('u_c2', null, 'u_f'), createdBy: 'u_f' });
// t3: client B, design, nobody on it yet; u_c2 is helping.
const t3 = mkTask({ id: 't3', clientId: 'c_b', boardId: 'b_design', steps: steps3(null, null, 'u_f'), helperIds: ['u_c2'], createdBy: 'u_f' });
// t4: client B, PR.
const t4 = mkTask({ id: 't4', clientId: 'c_b', boardId: 'b_pr', steps: steps3('u_pr', null, 'u_f'), createdBy: 'u_f' });
// t5: internal work with no client, on the video board, made by u_s1 (a sales person asking for a showreel).
const t5 = mkTask({ id: 't5', clientId: null, boardId: 'b_video', steps: [], createdBy: 'u_s1' });
const tasks = [t1, t2, t3, t4, t5];

function ctxOf(userId: string): AccessCtx {
  const [template, m] = seats[userId];
  return buildAccess(mkSession(userId, template, m), { clients, members, tasks });
}
const all = Object.keys(seats);
const who = (pred: (ctx: AccessCtx) => boolean) => all.filter((u) => pred(ctxOf(u))).sort();

describe('buildAccess', () => {
  it('works out whose clients, reports and boards these are', () => {
    const am = ctxOf('u_am');
    expect([...am.managed]).toEqual(['c_a']);
    expect(am.me).toBe('u_am');
    const tl = ctxOf('u_tl');
    expect([...tl.reports]).toEqual(['u_c1']);
    expect([...tl.myBoards]).toEqual(['b_design']);
    expect([...tl.workClients].sort()).toEqual(['c_a', 'c_b']);
    expect([...ctxOf('u_c2').workClients]).toEqual(['c_b']);
    expect([...ctxOf('u_s1').workClients]).toEqual([]);
  });

  it('never counts another tenant’s rows', () => {
    const other = mkTenant({ id: 't_other' });
    const s = mkSession('u_am', 'account_lead', {}, other);
    const ctx = buildAccess(s, { clients, members, tasks });
    expect(ctx.managed.size).toBe(0);
    expect(ctx.reports.size).toBe(0);
    expect(ctx.workClients.size).toBe(0);
    // And a manager in one tenant has no reports in another.
    const tl = buildAccess(mkSession('u_tl', 'team_lead', { boardIds: ['b_design'] }, other), { clients, members, tasks });
    expect(tl.reports.size).toBe(0);
    expect(tl.workClients.size).toBe(0);
  });

  it('reads levels from the role', () => {
    expect(level(ctxOf('u_c1'), 'tasks.view')).toBe('team');
    expect(level(ctxOf('u_f'), 'tasks.view')).toBe('all');
    expect(allowed(ctxOf('u_c1'), 'tasks.create')).toBe(false);
    expect(allowed(ctxOf('u_tl'), 'tasks.create')).toBe(true);
  });
});

describe('tasks', () => {
  it('knows who is on a task: a stage owner, a helper, or whoever made it', () => {
    expect(onTask(t1, 'u_c1')).toBe(true); // does the work
    expect(onTask(t1, 'u_tl')).toBe(true); // reviews it
    expect(onTask(t1, 'u_am')).toBe(true); // client contact, and made it
    expect(onTask(t3, 'u_c2')).toBe(true); // helper
    expect(onTask(t5, 'u_s1')).toBe(true); // made it
    expect(onTask(t1, 'u_c2')).toBe(false);
  });

  it('shows each person the tasks their role reaches', () => {
    expect(who((c) => canSeeTask(c, t1))).toEqual(['u_am', 'u_c1', 'u_f', 'u_tl']);
    expect(who((c) => canSeeTask(c, t2))).toEqual(['u_c2', 'u_f']);
    // t3: the design board sees it, and u_c2 because they are helping.
    expect(who((c) => canSeeTask(c, t3))).toEqual(['u_c1', 'u_c2', 'u_f', 'u_tl']);
    expect(who((c) => canSeeTask(c, t4))).toEqual(['u_f', 'u_pr']);
    // Sales, HR and accounts have no task access at all, even to one a sales person made.
    expect(who((c) => canSeeTask(c, t5))).toEqual(['u_c2', 'u_f']);
  });

  it('lets a creative edit only what they are on, however much of the board they can see', () => {
    const c1 = ctxOf('u_c1');
    expect(canSeeTask(c1, t3)).toBe(true);
    expect(canEditTask(c1, t3)).toBe(false);
    expect(canEditTask(c1, t1)).toBe(true);
    // A helper is on the task.
    expect(canEditTask(ctxOf('u_c2'), t3)).toBe(true);
    expect(canEditTask(ctxOf('u_c2'), t1)).toBe(false);
  });

  it('lets a team lead edit and assign everything on their board, and nothing off it', () => {
    const tl = ctxOf('u_tl');
    expect(canEditTask(tl, t1)).toBe(true);
    expect(canEditTask(tl, t3)).toBe(true);
    expect(canEditTask(tl, t2)).toBe(false);
    expect(canAssignTask(tl, t1)).toBe(true);
    expect(canAssignTask(tl, t3)).toBe(true);
    expect(canAssignTask(tl, t2)).toBe(false);
  });

  it('lets an account lead run their own clients’ tasks and nobody else’s', () => {
    const am = ctxOf('u_am');
    expect(canEditTask(am, t1)).toBe(true);
    expect(canAssignTask(am, t1)).toBe(true);
    expect(canRunApproval(am, t1)).toBe(true);
    for (const t of [t2, t3, t4]) {
      expect(canSeeTask(am, t), t.id).toBe(false);
      expect(canEditTask(am, t), t.id).toBe(false);
      expect(canAssignTask(am, t), t.id).toBe(false);
      expect(canRunApproval(am, t), t.id).toBe(false);
    }
  });

  it('keeps assigning away from someone who only does the work', () => {
    expect(who((c) => canAssignTask(c, t1))).toEqual(['u_am', 'u_f', 'u_tl']);
    expect(who((c) => canAssignTask(c, t2))).toEqual(['u_f']);
  });

  it('lets the people on a task send it to the client only if their role runs approvals', () => {
    // Designer u_c1 is on t1 but creatives do not run approvals; the team lead reviewing it may.
    expect(who((c) => canRunApproval(c, t1))).toEqual(['u_am', 'u_f', 'u_tl']);
    expect(who((c) => canRunApproval(c, t4))).toEqual(['u_f', 'u_pr']);
    // The team lead is not on t3 and does not manage client B.
    expect(canRunApproval(ctxOf('u_tl'), t3)).toBe(false);
  });

  it('lets the founder do all of it', () => {
    const f = ctxOf('u_f');
    for (const t of tasks) {
      expect(canSeeTask(f, t)).toBe(true);
      expect(canEditTask(f, t)).toBe(true);
      expect(canAssignTask(f, t)).toBe(true);
      expect(canRunApproval(f, t)).toBe(true);
    }
  });
});

describe('leads', () => {
  const mine = mkLead({ id: 'l1', ownerId: 'u_s1' });
  const theirs = mkLead({ id: 'l2', ownerId: 'u_s2' });
  const unowned = mkLead({ id: 'l3', ownerId: null });
  const passedOn = mkLead({ id: 'l4', ownerId: 'u_s2', createdBy: 'u_s1' });

  it('shows a sales person their own leads, unowned ones, and ones they added', () => {
    const s1 = ctxOf('u_s1');
    expect(canSeeLead(s1, mine)).toBe(true);
    expect(canSeeLead(s1, unowned)).toBe(true);
    expect(canSeeLead(s1, passedOn)).toBe(true);
    expect(canSeeLead(s1, theirs)).toBe(false);
    expect(canEditLead(s1, mine)).toBe(true);
    expect(canEditLead(s1, unowned)).toBe(true);
    expect(canEditLead(s1, theirs)).toBe(false);
  });

  it('keeps leads from everyone outside sales and the founder', () => {
    expect(who((c) => canSeeLead(c, mine))).toEqual(['u_f', 'u_s1']);
    expect(who((c) => canSeeLead(c, theirs))).toEqual(['u_f', 'u_s2']);
    expect(who((c) => canSeeLead(c, unowned))).toEqual(['u_f', 'u_s1', 'u_s2']);
    expect(who((c) => canEditLead(c, unowned))).toEqual(['u_f', 'u_s1', 'u_s2']);
    // A creative sees no lead, not even an unowned one.
    expect(canSeeLead(ctxOf('u_c1'), unowned)).toBe(false);
    expect(canSeeLead(ctxOf('u_c1'), mine)).toBe(false);
  });

  it('lets someone without "assign" claim an unowned lead, and nothing more', () => {
    const s1 = ctxOf('u_s1');
    expect(canSetLeadOwner(s1, unowned, 'u_s1')).toBe(true); // claim it
    expect(canSetLeadOwner(s1, unowned, 'u_s2')).toBe(false); // not hand it to someone else
    expect(canSetLeadOwner(s1, mine, 'u_s1')).toBe(true);
    expect(canSetLeadOwner(s1, mine, 'u_s2')).toBe(false);
    expect(canSetLeadOwner(s1, mine, null)).toBe(false);
    expect(canSetLeadOwner(s1, passedOn, 'u_s1')).toBe(false); // nor take back one they passed on
    expect(canSetLeadOwner(s1, theirs, 'u_s1')).toBe(false);
  });

  it('lets the founder give any lead to anyone', () => {
    const f = ctxOf('u_f');
    expect(canSetLeadOwner(f, theirs, 'u_s1')).toBe(true);
    expect(canSetLeadOwner(f, mine, null)).toBe(true);
  });
});

describe('clients', () => {
  it('shows a client to whoever manages it, works on it, or sees them all', () => {
    // A: managed by u_am; the design board works on it (t1).
    expect(who((c) => canSeeClient(c, clientA))).toEqual(['u_ac', 'u_am', 'u_c1', 'u_f', 'u_tl']);
    // B: managed by the founder; design (t3), video (t2) and PR (t4) all work on it.
    expect(who((c) => canSeeClient(c, clientB))).toEqual(['u_ac', 'u_c1', 'u_c2', 'u_f', 'u_pr', 'u_tl']);
  });

  it('reads "own" as the clients a person manages, not ones they merely work on', () => {
    const am = ctxOf('u_am');
    expect(level(am, 'clients.view')).toBe('own');
    expect(canSeeClient(am, clientA)).toBe(true);
    expect(canSeeClient(am, clientB)).toBe(false);
  });

  it('lets only the account manager and the founder change a client or its plan', () => {
    expect(who((c) => canEditClient(c, clientA))).toEqual(['u_am', 'u_f']);
    expect(who((c) => canEditPlan(c, clientA))).toEqual(['u_am', 'u_f']);
    expect(who((c) => canEditClient(c, clientB))).toEqual(['u_f']);
    expect(who((c) => canEditPlan(c, clientB))).toEqual(['u_f']);
  });

  it('shows client money only to the founder, account leads and accounts', () => {
    expect(who((c) => canSeeClientMoney(c))).toEqual(['u_ac', 'u_am', 'u_f']);
    expect(canSeeClientMoney(ctxOf('u_c1'))).toBe(false);
  });
});

describe('people', () => {
  it('shows a person’s record to themselves, their manager and HR', () => {
    expect(who((c) => canSeeRecord(c, 'u_c1'))).toEqual(['u_c1', 'u_f', 'u_hr', 'u_tl']);
    // u_c2 reports to nobody here.
    expect(who((c) => canSeeRecord(c, 'u_c2'))).toEqual(['u_c2', 'u_f', 'u_hr']);
  });

  it('shows attendance and leave to those and to accounts, for payroll', () => {
    expect(who((c) => canSeeAttendance(c, 'u_c1'))).toEqual(['u_ac', 'u_c1', 'u_f', 'u_hr', 'u_tl']);
    expect(who((c) => canSeeLeave(c, 'u_c1'))).toEqual(['u_ac', 'u_c1', 'u_f', 'u_hr', 'u_tl']);
    expect(canSeeAttendance(ctxOf('u_c1'), 'u_c2')).toBe(false);
    expect(canSeeLeave(ctxOf('u_c1'), 'u_tl')).toBe(false);
  });

  it('never lets anyone decide their own leave', () => {
    for (const u of all) expect(canDecideLeave(ctxOf(u), u), u).toBe(false);
  });

  it('lets a manager decide their reports’ leave, and HR and the founder anyone’s', () => {
    expect(who((c) => canDecideLeave(c, 'u_c1'))).toEqual(['u_f', 'u_hr', 'u_tl']);
    expect(who((c) => canDecideLeave(c, 'u_c2'))).toEqual(['u_f', 'u_hr']);
    expect(who((c) => canDecideLeave(c, 'u_hr'))).toEqual(['u_f']);
    expect(who((c) => canDecideLeave(c, 'u_f'))).toEqual(['u_hr']);
  });

  it('shows workload by reach: own, the team, or everyone', () => {
    const m = (id: string) => members.find((x) => x.userId === id)!;
    // The designer: account leads see everyone; the team lead shares the board.
    expect(who((c) => canSeeWorkload(c, m('u_c1')))).toEqual(['u_am', 'u_c1', 'u_f', 'u_tl']);
    // The video editor is off the team lead's board.
    expect(who((c) => canSeeWorkload(c, m('u_c2')))).toEqual(['u_am', 'u_c2', 'u_f']);
    expect(canSeeWorkload(ctxOf('u_c1'), m('u_tl'))).toBe(false);
    expect(canSeeWorkload(ctxOf('u_s1'), m('u_s1'))).toBe(false); // sales do not see load at all
  });

  it('shows logged time by reach', () => {
    // u_c1's time on t1 (client A, design board).
    expect(who((c) => canSeeTime(c, 'u_c1', t1))).toEqual(['u_am', 'u_c1', 'u_f', 'u_tl']);
    // u_c2's time on t2 (client B, video): only themselves and the founder.
    expect(who((c) => canSeeTime(c, 'u_c2', t2))).toEqual(['u_c2', 'u_f']);
    // Time with no task: own only, unless the role sees all.
    expect(who((c) => canSeeTime(c, 'u_c1', null))).toEqual(['u_c1', 'u_f']);
  });

  it('keeps salaries with the founder', () => {
    expect(who((c) => allowed(c, 'people.salary'))).toEqual(['u_f']);
    expect(allowed(ctxOf('u_hr'), 'people.salary')).toBe(false);
    expect(allowed(ctxOf('u_ac'), 'people.salary')).toBe(false);
    expect(allowed(ctxOf('u_c1'), 'people.salary')).toBe(false);
  });
});

describe('money', () => {
  const invA = mkInvoice({ clientId: 'c_a' });
  const invB = mkInvoice({ clientId: 'c_b' });

  it('shows an invoice to accounts, the founder and the client’s own manager', () => {
    expect(who((c) => canSeeInvoice(c, invA))).toEqual(['u_ac', 'u_am', 'u_f']);
    expect(who((c) => canSeeInvoice(c, invB))).toEqual(['u_ac', 'u_f']);
    expect(canSeeInvoice(ctxOf('u_c1'), invA)).toBe(false);
    expect(canSeeInvoice(ctxOf('u_s1'), invA)).toBe(false);
  });

  it('lets only accounts and the founder draft one', () => {
    expect(who((c) => canEditInvoice(c, invA))).toEqual(['u_ac', 'u_f']);
    expect(who((c) => allowed(c, 'invoices.approve'))).toEqual(['u_ac', 'u_f']);
    expect(who((c) => allowed(c, 'receipts.record'))).toEqual(['u_ac', 'u_f']);
  });

  it('shows a quotation to whoever wrote it, owns its lead or manages its client', () => {
    const byS1 = { clientId: null, createdBy: 'u_s1', leadOwnerId: 'u_s1' };
    const forS2Lead = { clientId: null, createdBy: 'u_f', leadOwnerId: 'u_s2' };
    const forClientA = { clientId: 'c_a', createdBy: 'u_f', leadOwnerId: null };
    expect(who((c) => canSeeQuote(c, byS1))).toEqual(['u_ac', 'u_f', 'u_s1']);
    expect(who((c) => canSeeQuote(c, forS2Lead))).toEqual(['u_ac', 'u_f', 'u_s2']);
    expect(who((c) => canSeeQuote(c, forClientA))).toEqual(['u_ac', 'u_am', 'u_f']);
    // Seeing is not writing: accounts and the account lead read, sales write their own.
    expect(who((c) => canEditQuote(c, byS1))).toEqual(['u_f', 'u_s1']);
    expect(who((c) => canEditQuote(c, forS2Lead))).toEqual(['u_f', 'u_s2']);
    expect(who((c) => canEditQuote(c, forClientA))).toEqual(['u_f']);
  });

  it('shows an expense claim to whoever made it, accounts and the founder', () => {
    const claim = mkExpense('u_c1');
    expect(who((c) => canSeeExpense(c, claim))).toEqual(['u_ac', 'u_c1', 'u_f']);
    expect(who((c) => allowed(c, 'expenses.approve'))).toEqual(['u_ac', 'u_f']);
  });
});

describe('a creative, all at once', () => {
  it('cannot see another person’s lead, any money, or anyone’s salary', () => {
    const c = ctxOf('u_c1');
    expect(canSeeLead(c, mkLead({ ownerId: 'u_s1' }))).toBe(false);
    expect(canSeeLead(c, mkLead({ ownerId: null }))).toBe(false);
    expect(allowed(c, 'leads.value')).toBe(false);
    expect(canSeeClientMoney(c)).toBe(false);
    expect(canSeeInvoice(c, mkInvoice({ clientId: 'c_a' }))).toBe(false);
    expect(canSeeQuote(c, { clientId: 'c_a', createdBy: 'u_f' })).toBe(false);
    expect(allowed(c, 'dash.money')).toBe(false);
    expect(allowed(c, 'people.salary')).toBe(false);
    expect(canSeeRecord(c, 'u_c2')).toBe(false);
    expect(canSeeExpense(c, mkExpense('u_c2'))).toBe(false);
    expect(allowed(c, 'audit.view')).toBe(false);
    expect(allowed(c, 'data.export')).toBe(false);
  });
});
