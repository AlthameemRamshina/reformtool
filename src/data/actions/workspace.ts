/**
 * Things that run across the tool: favourite views, notifications, and the platform
 * console where tenants are created and suspended.
 */
import type { BrandTheme, Currency, ID, SavedView, Tables, Tenant, TS } from '@/domain/types';
import { RepoError } from '@/domain/types';
import { dateOfTs } from '@/lib/dates';
import { newId, slugify } from '@/lib/util';
import { now as clockNow } from '../clock';
import { act, type UserCtx } from '../ctx';
import { DEFAULT_BRAND, defaultSettings, newTenantKit } from '../defaults';
import { getAuth } from '../session';
import { store, transact } from '../store';
import { toneFor } from './clients';

// ---------------------------------------------------------------- favourite views

export interface ViewInput {
  id?: ID;
  name: string;
  path: string;
  query: string;
  color?: string;
  visibility?: SavedView['visibility'];
  pinned?: boolean;
  showCount?: boolean;
}

export const saveView = (input: ViewInput) =>
  act((c: UserCtx) => {
    const name = input.name.trim();
    if (!name) c.invalid('Name the view.');
    if (!input.path.startsWith('/')) c.invalid('A view opens a page of the workspace.');
    const visibility = input.visibility ?? 'private';
    if (visibility === 'everyone') c.need('views.share', 'Sharing a view with everyone needs a lead. You can share it with your team.');
    const mine = c.all('savedViews').filter((v) => v.ownerId === c.me);
    if (mine.some((v) => v.id !== input.id && v.name.toLowerCase() === name.toLowerCase())) c.conflict(`You already have a view called ${name}.`);
    const query = input.query.replace(/^\?/, '');
    if (input.id) {
      const before = c.get('savedViews', input.id, 'view');
      c.check(before.ownerId === c.me, 'Only its owner can change a view.');
      return c.put('savedViews', { ...before, name, path: input.path, query, color: input.color ?? before.color, visibility, pinned: input.pinned ?? before.pinned, showCount: input.showCount ?? before.showCount });
    }
    return c.add('savedViews', { ownerId: c.me, name, path: input.path, query, color: input.color ?? '#A2A2FC', visibility, pinned: input.pinned ?? true, showCount: input.showCount ?? true, position: mine.reduce((n, v) => Math.max(n, v.position), 0) + 1, createdAt: c.now });
  });

export const deleteView = (id: ID) =>
  act((c: UserCtx) => {
    const before = c.get('savedViews', id, 'view');
    c.check(before.ownerId === c.me || (before.visibility === 'everyone' && c.can('views.share')), 'Only its owner can remove a view.');
    c.del('savedViews', id);
  });

export const reorderViews = (ids: ID[]) =>
  act((c: UserCtx) => {
    ids.forEach((id, i) => {
      const v = c.get('savedViews', id, 'view');
      if (v.ownerId === c.me) c.set('savedViews', id, { position: i + 1 });
    });
  });

// ---------------------------------------------------------------- notifications

export const markNotificationRead = (id: ID, read = true) =>
  act((c: UserCtx) => {
    const n = c.get('notifications', id, 'notification');
    c.check(n.userId === c.me);
    return c.set('notifications', id, { readAt: read ? (n.readAt ?? c.now) : null });
  });

export const markAllNotificationsRead = () =>
  act((c: UserCtx) => {
    let n = 0;
    for (const x of c.all('notifications'))
      if (x.userId === c.me && !x.readAt) {
        c.set('notifications', x.id, { readAt: c.now });
        n++;
      }
    return n;
  });

export const clearReadNotifications = () => act((c: UserCtx) => c.delWhere('notifications', (n) => n.userId === c.me && !!n.readAt));

// ---------------------------------------------------------------- the platform console

function platformAdmin(tables: Tables): ID {
  const a = getAuth();
  const u = a.userId ? tables.users.find((x) => x.id === a.userId) : undefined;
  if (!u?.platformAdmin) throw new RepoError('forbidden', 'Only the platform’s own admins can do that.');
  return u.id;
}

export interface TenantSummary {
  tenant: Tenant;
  members: number;
  invited: number;
  clients: number;
  openTasks: number;
  leads: number;
  /** The last change anyone made in the tenant. */
  lastActivity: TS | null;
  owners: string[];
}

/**
 * Every tenant, with counts only. The platform runs the tenants; it does not read their
 * work. Nothing here exposes a lead, a client name or a figure.
 */
export function listTenants(): TenantSummary[] {
  const t = store.getState().tables;
  platformAdmin(t);
  return t.tenants
    .map((tenant) => {
      const members = t.members.filter((m) => m.tenantId === tenant.id);
      const ownerRoles = new Set(t.roles.filter((r) => r.tenantId === tenant.id && r.system === 'owner').map((r) => r.id));
      let last: TS | null = null;
      for (const a of t.audit) if (a.tenantId === tenant.id && (!last || a.at > last)) last = a.at;
      return {
        tenant,
        members: members.filter((m) => m.status === 'active').length,
        invited: members.filter((m) => m.status === 'invited').length,
        clients: t.clients.filter((c) => c.tenantId === tenant.id && !c.archivedAt).length,
        openTasks: t.tasks.filter((x) => x.tenantId === tenant.id && !x.completedAt && !x.cancelledAt).length,
        leads: t.leads.filter((l) => l.tenantId === tenant.id && !l.archivedAt).length,
        lastActivity: last,
        owners: members.filter((m) => ownerRoles.has(m.roleId) && m.status !== 'deactivated').map((m) => t.users.find((u) => u.id === m.userId)?.name ?? ''),
      };
    })
    .sort((a, b) => a.tenant.name.localeCompare(b.tenant.name));
}

export interface NewTenantInput {
  name: string;
  legalName?: string;
  ownerName: string;
  ownerEmail: string;
  timezone: string;
  country: string;
  stateCode?: string | null;
  baseCurrency: Currency;
  currencies?: Currency[];
  brand?: Partial<BrandTheme>;
  /** Short prefix for invoice numbers, such as "RM". */
  prefix?: string;
}

export function createTenant(input: NewTenantInput): Promise<Tenant> {
  return new Promise((resolve, reject) => {
    try {
      resolve(
        transact((tx) => {
          const adminId = platformAdmin(tx.t);
          const name = input.name.trim();
          if (!name) throw new RepoError('validation', 'Name the workspace.');
          const email = input.ownerEmail.trim().toLowerCase();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RepoError('validation', 'Enter the owner’s email address.');
          if (!input.ownerName.trim()) throw new RepoError('validation', 'Enter the owner’s name.');
          try {
            new Intl.DateTimeFormat('en', { timeZone: input.timezone });
          } catch {
            throw new RepoError('validation', 'That is not a timezone the browser knows, such as Asia/Kolkata.');
          }
          const slug = slugify(name) || 'workspace';
          if (tx.t.tenants.some((t) => t.slug === slug)) throw new RepoError('conflict', `A workspace called ${name} already exists.`);
          const now = clockNow();
          const words = name.toUpperCase().split(/\s+/);
          const prefix = (input.prefix ?? words.map((w) => w[0]).join('')).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'INV';
          const tenant: Tenant = {
            id: newId('t'),
            slug,
            name,
            legalName: input.legalName?.trim() || name,
            wordmark: [words[0] ?? name.toUpperCase(), words.slice(1).join(' ')],
            logoUrl: null,
            brand: { ...DEFAULT_BRAND, ...input.brand },
            timezone: input.timezone,
            country: input.country.trim() || 'India',
            stateCode: input.stateCode ?? null,
            gstin: null,
            address: '',
            phone: '',
            email,
            website: '',
            baseCurrency: input.baseCurrency,
            currencies: [...new Set([input.baseCurrency, ...(input.currencies ?? [])])],
            fxRates: {},
            settings: defaultSettings(prefix),
            status: 'active',
            createdAt: now,
          };
          tx.insert('tenants', tenant);
          const kit = newTenantKit(tenant.id);
          tx.insertMany('roles', kit.roles);
          tx.insertMany('boards', kit.boards);
          tx.insertMany('stages', kit.stages);
          tx.insertMany('leadStages', kit.leadStages);
          tx.insertMany('leadSources', kit.leadSources);
          tx.insertMany('lostReasons', kit.lostReasons);
          tx.insertMany('industries', kit.industries);
          tx.insertMany('expenseCategories', kit.expenseCategories);
          tx.insertMany('shifts', kit.shifts);
          tx.insertMany('leaveTypes', kit.leaveTypes);
          let owner = tx.t.users.find((u) => u.email.toLowerCase() === email);
          if (!owner) owner = tx.insert('users', { id: newId('u'), email, name: input.ownerName.trim(), tone: toneFor(input.ownerName), createdAt: now });
          tx.insert('members', { id: newId('m'), tenantId: tenant.id, userId: owner.id, roleId: kit.ownerRoleId, status: 'invited', title: 'Founder', boardIds: [], desk: 'Management', managerId: null, joinedOn: dateOfTs(now, input.timezone), leftOn: null, shiftId: null, capacity: null, hr: { employeeCode: 'E001', employment: 'full_time', phone: '', dob: null, address: '', emergency: null, documents: [], salary: null } });
          tx.insert('audit', { id: newId('au'), tenantId: tenant.id, at: now, actorId: adminId, actorName: 'Platform', area: 'settings', entityId: null, action: 'workspace_created', summary: `Workspace created for ${owner.name}` });
          return tenant;
        }),
      );
    } catch (e) {
      reject(e);
    }
  });
}

/** Suspend a tenant (nobody in it can sign in, public links stop) or bring it back. Its data is untouched. */
export function setTenantStatus(tenantId: ID, status: Tenant['status']): Promise<Tenant> {
  return new Promise((resolve, reject) => {
    try {
      resolve(
        transact((tx) => {
          const adminId = platformAdmin(tx.t);
          const before = tx.t.tenants.find((t) => t.id === tenantId);
          if (!before) throw new RepoError('not_found', 'That workspace does not exist.');
          const next = { ...before, status };
          tx.replace('tenants', next);
          tx.insert('audit', { id: newId('au'), tenantId, at: clockNow(), actorId: adminId, actorName: 'Platform', area: 'settings', entityId: null, action: status === 'suspended' ? 'workspace_suspended' : 'workspace_resumed', summary: status === 'suspended' ? 'Workspace suspended by the platform' : 'Workspace resumed by the platform' });
          return next;
        }),
      );
    } catch (e) {
      reject(e);
    }
  });
}

