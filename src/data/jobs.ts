/**
 * What the system does on its own. With a backend these are scheduled functions; here they
 * run when the app starts, when the clock is moved, and at midnight if the tab is open.
 *
 * Every job is safe to run twice: it adds only what is missing.
 */
import { waiting } from '@/domain/leads';
import { can } from '@/domain/permissions';
import { daysToRenewal } from '@/domain/plans';
import type { ID } from '@/domain/types';
import { createMonthFor } from './actions/clients';
import { ensureRetainerInvoices } from './actions/money';
import { asSystem, type Ctx } from './ctx';
import { store } from './store';

export interface JobReport {
  tenantId: ID;
  tasksCreated: number;
  invoicesDrafted: number;
}

/** This month's tasks for every client whose plan and retainer call for them. */
function monthlyRun(c: Ctx): number {
  if (!c.tenant.settings.autoCreateMonth) return 0;
  let total = 0;
  const byClient: string[] = [];
  for (const client of c.all('clients')) {
    const made = createMonthFor(c, client, c.month).length;
    if (made) {
      total += made;
      byClient.push(`${client.name} ${made}`);
    }
  }
  if (total) c.audit('plan', null, 'monthly_run', `The monthly run created ${total} task${total === 1 ? '' : 's'} for ${c.month}: ${byClient.join(', ')}`);
  return total;
}

/** Tell the account manager when a retainer is about to end, and again when it has lapsed. */
function renewalReminders(c: Ctx): void {
  const within = c.tenant.settings.renewalReminderDays;
  for (const r of c.all('retainers')) {
    if (r.status === 'ended' || r.cycle !== 'monthly') continue;
    const client = c.find('clients', r.clientId);
    if (!client || client.archivedAt || client.status === 'ended') continue;
    const days = daysToRenewal(r, c.today);
    if (days == null) continue;
    const link = `/clients/${client.id}?tab=retainer`;
    if (days < 0) c.notifyOnce(client.accountManagerId, 'renewal', `${client.name}: retainer lapsed on ${r.endOn}`, 'No new work is created until it is renewed or ended.', link);
    else if (days <= within) c.notifyOnce(client.accountManagerId, 'renewal', `${client.name}: retainer ends on ${r.endOn}`, days === 0 ? 'It ends today.' : `${days} day${days === 1 ? '' : 's'} left to renew.`, link);
  }
}

/** A new lead nobody has answered within the workspace's limit is raised with its owner, or with whoever assigns leads. */
function leadSla(c: Ctx): void {
  const sla = c.tenant.settings.newLeadSlaMin;
  const stageType = new Map(c.all('leadStages').map((s) => [s.id, s.type]));
  const assigners = c
    .all('members')
    .filter((m) => m.status === 'active')
    .filter((m) => {
      const r = c.accessOf(m);
      return r != null && can(r, 'leads.assign');
    })
    .map((m) => m.userId);
  for (const l of c.all('leads')) {
    const w = waiting(l, stageType.get(l.stageId), c.now, sla);
    if (!w?.breached) continue;
    const link = `/leads?lead=${l.id}`;
    const title = `${l.name} has waited more than ${sla} minutes`;
    if (l.ownerId) c.notifyOnce(l.ownerId, 'lead', title, 'Nobody has answered this lead yet.', link);
    else for (const u of assigners) c.notifyOnce(u, 'lead', title, 'Nobody owns this lead yet.', link);
  }
}

/** The monthly run alone, for one workspace: what the database-backed app runs when someone who plans for the whole agency arrives. */
export function runMonthFor(tenantId: ID): number {
  return asSystem(tenantId, (c: Ctx) => monthlyRun(c));
}

export function runJobs(): JobReport[] {
  const out: JobReport[] = [];
  for (const tenant of store.getState().tables.tenants) {
    if (tenant.status !== 'active') continue;
    out.push(
      asSystem(tenant.id, (c: Ctx) => {
        const tasksCreated = monthlyRun(c);
        const invoicesDrafted = ensureRetainerInvoices(c);
        renewalReminders(c);
        leadSla(c);
        return { tenantId: tenant.id, tasksCreated, invoicesDrafted };
      }),
    );
  }
  return out;
}
