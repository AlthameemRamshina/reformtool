/**
 * The context every write runs in.
 *
 * A `Ctx` is bound to one tenant and one transaction. It can only read and change that
 * tenant's rows: there is no way to name another tenant from inside an action. That is the
 * mock's version of `tenant_id = auth.tenant_id()` in every row-level policy.
 *
 * `UserCtx` adds the signed-in person: their permissions and the row-level predicates.
 * Work done by the system (the monthly run) or by someone on a public link (a client
 * approving) uses a plain `Ctx` and is recorded with no actor.
 */
import { buildAccess, type AccessCtx } from '@/domain/access';
import { can, scopeOf, withCustom, type PermissionKey, type Scope } from '@/domain/permissions';
import type { WorkCalendar } from '@/domain/plans';
import { RepoError, type AuditEntry, type ID, type ISODate, type Member, type MonthKey, type Notification, type Role, type Session, type Stage, type StageKind, type TableName, type Tables, type Tenant, type Tone, type TS, type User } from '@/domain/types';
import { dateOfTs, monthKey } from '@/lib/dates';
import { newId } from '@/lib/util';
import { now as clockNow } from './clock';
import { calendarOf, defaultShift, shiftFor, stageIndex } from './derive';
import { resolveSession } from './session';
import { takeSaving, transact, type Tx } from './store';

export type TenantTable = Exclude<TableName, 'tenants' | 'users'>;
type RowOf<K extends TableName> = Tables[K][number];
type Scoped = { id: ID; tenantId: ID };

const PREFIX: Record<TenantTable, string> = {
  members: 'm',
  roles: 'r',
  boards: 'b',
  stages: 'st',
  leadStages: 'ls',
  leadSources: 'src',
  lostReasons: 'lr',
  industries: 'ind',
  expenseCategories: 'xc',
  services: 'sv',
  packages: 'pk',
  shifts: 'sh',
  leaveTypes: 'lt',
  holidays: 'h',
  companyDays: 'cday',
  leads: 'l',
  followUps: 'fu',
  leadEvents: 'le',
  clients: 'c',
  retainers: 'rt',
  planVersions: 'pv',
  clientNotes: 'cn',
  fileLinks: 'f',
  tasks: 'tk',
  taskEvents: 'te',
  taskComments: 'tc',
  timeLogs: 'tl',
  workReports: 'wr',
  corrections: 'cor',
  assets: 'as',
  approvals: 'ap',
  shoots: 'sho',
  mediaContacts: 'mc',
  quotations: 'q',
  invoices: 'inv',
  receipts: 'rc',
  allocations: 'al',
  expenses: 'x',
  attendance: 'at',
  leaveRequests: 'lv',
  leaveAdjustments: 'la',
  openings: 'op',
  candidates: 'cd',
  savedViews: 'vw',
  notifications: 'n',
  audit: 'au',
};

export class Ctx {
  readonly tenantId: ID;
  readonly tz: string;
  readonly now: TS;
  readonly today: ISODate;
  readonly month: MonthKey;
  readonly actor: { id: ID | null; name: string };
  protected readonly tx: Tx;
  private stages_: ReturnType<typeof stageIndex> | null = null;

  constructor(tx: Tx, tenantId: ID, actor: { id: ID | null; name: string }) {
    this.tx = tx;
    this.tenantId = tenantId;
    this.actor = actor;
    const tenant = tx.t.tenants.find((t) => t.id === tenantId);
    if (!tenant) throw new RepoError('not_found', 'That workspace does not exist.');
    this.tz = tenant.timezone;
    this.now = clockNow();
    this.today = dateOfTs(this.now, this.tz);
    this.month = monthKey(this.today);
  }

  get tenant(): Tenant {
    return this.tx.t.tenants.find((t) => t.id === this.tenantId)!;
  }

  // ---- rows of this tenant, and only this tenant

  all<K extends TenantTable>(k: K): RowOf<K>[] {
    return (this.tx.t[k] as unknown as Scoped[]).filter((r) => r.tenantId === this.tenantId) as unknown as RowOf<K>[];
  }

  find<K extends TenantTable>(k: K, id: ID | null | undefined): RowOf<K> | undefined {
    if (!id) return undefined;
    const row = (this.tx.t[k] as unknown as Scoped[]).find((r) => r.id === id);
    return row && row.tenantId === this.tenantId ? (row as unknown as RowOf<K>) : undefined;
  }

  get<K extends TenantTable>(k: K, id: ID | null | undefined, what = 'record'): RowOf<K> {
    const row = this.find(k, id);
    if (!row) throw new RepoError('not_found', `That ${what} no longer exists.`);
    return row;
  }

  add<K extends TenantTable>(k: K, row: Omit<RowOf<K>, 'tenantId' | 'id'> & { id?: ID }): RowOf<K> {
    const full = { ...row, id: row.id ?? newId(PREFIX[k]), tenantId: this.tenantId } as unknown as RowOf<K>;
    return this.tx.insert(k, full);
  }

  addMany<K extends TenantTable>(k: K, rows: RowOf<K>[]): void {
    for (const r of rows as unknown as Scoped[]) if (r.tenantId !== this.tenantId) throw new RepoError('forbidden', 'A row for another workspace was refused.');
    this.tx.insertMany(k, rows);
  }

  set<K extends TenantTable>(k: K, id: ID, patch: Partial<RowOf<K>>): RowOf<K> {
    const row = this.get(k, id);
    const next = { ...row, ...patch, id: row.id, tenantId: this.tenantId } as RowOf<K>;
    return this.tx.replace(k, next);
  }

  /** Replace a whole row. It must already belong to this tenant. */
  put<K extends TenantTable>(k: K, row: RowOf<K>): RowOf<K> {
    this.get(k, row.id);
    return this.tx.replace(k, { ...row, tenantId: this.tenantId } as RowOf<K>);
  }

  del<K extends TenantTable>(k: K, id: ID): void {
    this.get(k, id);
    this.tx.remove(k, id);
  }

  delWhere<K extends TenantTable>(k: K, pred: (r: RowOf<K>) => boolean): number {
    return this.tx.removeWhere(k, (r) => (r as unknown as Scoped).tenantId === this.tenantId && pred(r));
  }

  updateTenant(patch: Partial<Tenant>): Tenant {
    const next = { ...this.tenant, ...patch, id: this.tenantId };
    this.tx.replace('tenants', next);
    return next;
  }

  // ---- refusing

  invalid(message: string): never {
    throw new RepoError('validation', message);
  }
  forbid(message = 'You do not have access to do that.'): never {
    throw new RepoError('forbidden', message);
  }
  conflict(message: string, existing?: unknown): never {
    throw new RepoError('conflict', message, existing);
  }

  // ---- the directory

  memberOf(userId: ID | null | undefined): Member | undefined {
    if (!userId) return undefined;
    return this.tx.t.members.find((m) => m.tenantId === this.tenantId && m.userId === userId);
  }
  /** What a member actually holds: their role with their own permissions laid over it. Use this, not the stored role, to ask what someone else may do. */
  accessOf(m: Member): Role | undefined {
    const r = this.find('roles', m.roleId);
    return r ? withCustom(r, m.custom) : undefined;
  }
  /** A person who can be given work: an active member of this tenant. */
  needPerson(userId: ID | null | undefined, what = 'person'): void {
    if (userId == null) return;
    const m = this.memberOf(userId);
    if (!m || m.status === 'deactivated') this.invalid(`That ${what} is not an active member of this workspace.`);
  }
  name(userId: ID | null | undefined): string {
    if (!userId) return 'Nobody';
    const m = this.memberOf(userId);
    const u = m ? this.tx.t.users.find((x) => x.id === userId) : undefined;
    return u?.name ?? 'Someone';
  }

  // ---- identities: one per human, shared across tenants

  userOf(userId: ID | null | undefined): User | undefined {
    return userId && this.memberOf(userId) ? this.tx.t.users.find((u) => u.id === userId) : undefined;
  }
  /** The account for an email address, made if it does not exist. It says nothing about any other tenant. */
  ensureUser(email: string, name: string, tone: Tone): User {
    const found = this.tx.t.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
    if (found) return found;
    return this.tx.insert('users', { id: newId('u'), email, name, tone, createdAt: this.now });
  }
  /** Forget an account that holds no seat in any workspace. One that does, or that runs the platform, is left as it is. */
  forgetUser(userId: ID): void {
    const u = this.tx.t.users.find((x) => x.id === userId);
    if (!u || u.platformAdmin || this.tx.t.members.some((m) => m.userId === userId)) return;
    this.tx.remove('users', userId);
  }
  /** Rename a member of this tenant. */
  renameUser(userId: ID, name: string): void {
    const u = this.userOf(userId);
    if (u && u.name !== name) this.tx.replace('users', { ...u, name });
  }

  // ---- stages and the calendar

  private get stageIdx(): ReturnType<typeof stageIndex> {
    return (this.stages_ ??= stageIndex(this.all('stages')));
  }
  resetStages(): void {
    this.stages_ = null;
  }
  stagesOf = (boardId: ID): Stage[] => this.stageIdx.stagesOf(boardId);
  kindOf = (stageId: ID): StageKind | undefined => this.stageIdx.kindOf(stageId);

  /** The workspace's working days: the default shift's weekly offs and the holiday list. */
  get cal(): WorkCalendar {
    return calendarOf(defaultShift(this.all('shifts')), this.all('holidays'));
  }
  calFor(userId: ID): WorkCalendar {
    return calendarOf(shiftFor(this.memberOf(userId), this.all('shifts')), this.all('holidays'));
  }

  // ---- side records

  audit(area: AuditEntry['area'], entityId: ID | null, action: string, summary: string, before?: unknown, after?: unknown): void {
    this.tx.insert('audit', { id: newId('au'), tenantId: this.tenantId, at: this.now, actorId: this.actor.id, actorName: this.actor.name, area, entityId, action, summary, ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) });
  }

  /** Tell a member something. Nobody is told about their own action, and nobody outside the tenant is told anything. */
  notify(userId: ID | null | undefined, type: Notification['type'], title: string, body: string, link: string): void {
    if (!userId || userId === this.actor.id) return;
    const m = this.memberOf(userId);
    if (!m || m.status !== 'active') return;
    this.tx.insert('notifications', { id: newId('n'), tenantId: this.tenantId, userId, type, title, body, link, at: this.now, readAt: null });
  }

  /** As `notify`, but not if the same unread notice is already waiting. For reminders a job raises on every run. */
  notifyOnce(userId: ID | null | undefined, type: Notification['type'], title: string, body: string, link: string): void {
    if (!userId) return;
    const dup = this.tx.t.notifications.some((n) => n.tenantId === this.tenantId && n.userId === userId && n.type === type && n.link === link && n.title === title);
    if (!dup) this.notify(userId, type, title, body, link);
  }
}

export class UserCtx extends Ctx {
  readonly s: Session;
  readonly me: ID;
  private acc_: AccessCtx | null = null;

  constructor(tx: Tx, s: Session) {
    super(tx, s.tenant.id, { id: s.user.id, name: s.user.name });
    this.s = s;
    this.me = s.user.id;
  }

  /** Row-level access, from the rows as they stand in this transaction. */
  get acc(): AccessCtx {
    return (this.acc_ ??= buildAccess(this.s, { clients: this.all('clients'), members: this.all('members'), tasks: this.all('tasks') }));
  }
  /** Call after adding a client or task that changes what "mine" means. */
  refreshAccess(): void {
    this.acc_ = null;
  }

  can(key: PermissionKey): boolean {
    return can(this.s.role, key);
  }
  scope(key: PermissionKey): Scope {
    return scopeOf(this.s.role, key);
  }
  need(key: PermissionKey, message?: string): void {
    if (!this.can(key)) this.forbid(message);
  }
  check(ok: boolean, message?: string): void {
    if (!ok) this.forbid(message);
  }
}

/** Run a change as the signed-in person. Rejects with a `RepoError` and saves nothing if it is refused. */
export function act<T>(fn: (c: UserCtx) => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let out: T;
    try {
      out = actSync(fn);
    } catch (e) {
      reject(e);
      return;
    }
    // When the data lives in a database, the change is done once the database has taken it.
    const saving = takeSaving();
    if (saving) saving.then(() => resolve(out), reject);
    else resolve(out);
  });
}

export function actSync<T>(fn: (c: UserCtx) => T): T {
  return transact((tx) => {
    const st = resolveSession(tx.t);
    if (st.kind !== 'ok') throw new RepoError('forbidden', 'Your session has ended. Sign in again.');
    return fn(new UserCtx(tx, st.session));
  });
}

/** Run a change as the system, or for someone on a public link, inside one tenant. */
export function asSystem<T>(tenantId: ID, fn: (c: Ctx) => T, actorName = 'System'): T {
  return transact((tx) => fn(new Ctx(tx, tenantId, { id: null, name: actorName })));
}
