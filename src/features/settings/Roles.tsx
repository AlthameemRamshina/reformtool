/**
 * Roles: what each role can see and do, and who holds it.
 *
 * A role is a preset. Everyone who holds it shares its permissions, and a change to the role
 * reaches all of them at once. What one person holds apart from their role is set on that
 * person, in ./People.
 *
 * The rules the actions enforce are drawn here before anyone clicks: the owner role is
 * locked, nobody hands out more than they hold, a role in use cannot be deleted, and the
 * last owner cannot be demoted.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Eye, Lock, Plus, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { Link, Navigate } from 'react-router-dom';
import { useAct, useView, type View } from '@/data';
import { deleteRole, saveRole, setPersonRole } from '@/data/actions';
import { can, customOver, everything, isScoped, normalizePermissions, PERMISSION_GROUPS, PERMISSION_KEYS, permissionDef, ROLE_TEMPLATES, scopeOf, scopeRank, scopesOf, type PermissionGroup, type PermissionKey, type PermissionMap, type Scope } from '@/domain/permissions';
import type { Member, Role } from '@/domain/types';
import { plural } from '@/lib/dates';
import { cn, sortBy } from '@/lib/util';
import { visibleNav } from '@/shell/nav';
import { useQuery } from '@/shell/params';
import { Banner, Button, Card, Combobox, confirm, EmptyState, Field, Icon, Input, linkClass, LinkButton, Menu, PageHeader, Pill, Segmented, Select, Switch, Textarea, Who } from '@/ui';
import { confirmDiscard, Explain, Section, useDraft, useUnsavedGuard } from './common';

// ---------------------------------------------------------------- what a role holds

export const SCOPE_LABEL: Record<Scope, string> = { none: 'None', own: 'Own', team: 'Team', all: 'All' };

/** What everyone can do for themselves. A blank role starts from here. */
const BASICS: PermissionMap = { 'attendance.view': 'own', 'leave.view': 'own', 'people.view': 'own', 'expenses.view': 'own' };

type Full = Required<PermissionMap>;

export function levelOf(p: PermissionMap, key: PermissionKey): Scope {
  return scopeOf({ system: null, permissions: p }, key);
}

/** What a level means for one permission, in the catalogue's own words. */
export function levelWording(key: PermissionKey, level: Scope): string {
  const def = permissionDef(key);
  if (level === 'none') return 'No access';
  return def.levels?.[level] ?? (isScoped(key) ? SCOPE_LABEL[level] : 'On');
}

/** Permissions a map holds above the signed-in person's own. An owner is above nothing. */
export function beyondMine(v: View, p: PermissionMap): PermissionKey[] {
  if (v.session.role.system === 'owner') return [];
  return PERMISSION_KEYS.filter((k) => scopeRank(levelOf(p, k)) > scopeRank(v.scope(k)));
}

/** A template brought down to what this person may hand out. */
function clampToMine(v: View, p: Full): { permissions: Full; lowered: PermissionKey[] } {
  const lowered = beyondMine(v, p);
  if (!lowered.length) return { permissions: p, lowered };
  const out: Record<string, Scope | boolean> = { ...p };
  for (const k of lowered) {
    const mine = scopeRank(v.scope(k));
    if (isScoped(k)) out[k] = [...scopesOf(k)].reverse().find((s) => scopeRank(s) <= mine) ?? 'none';
    else out[k] = false;
  }
  return { permissions: out as Full, lowered };
}

/** The role in plain words: one line per area, saying what is on and how far it reaches. */
export function summaryOf(p: PermissionMap): Array<{ group: PermissionGroup; items: string[] }> {
  return PERMISSION_GROUPS.map((group) => ({
    group,
    items: PERMISSION_KEYS.filter((k) => permissionDef(k).group === group && levelOf(p, k) !== 'none').map((k) => {
      const def = permissionDef(k);
      return isScoped(k) ? `${def.label}: ${levelWording(k, levelOf(p, k)).toLowerCase()}` : def.label;
    }),
  }));
}

/** The sidebar a person holding these permissions would see. Boards are left out: they follow the person, not the role. */
export function pagesFor(v: View, role: { system: Role['system']; permissions: PermissionMap }): Array<{ section: string; pages: string[] }> {
  const as: View = { ...v, can: (k) => can(role, k), scope: (k) => scopeOf(role, k) };
  return visibleNav(as)
    .map((s) => ({ section: s.label, pages: s.items.filter((i) => !i.to.startsWith('/projects/board/')).map((i) => i.label) }))
    .filter((s) => s.pages.length > 0);
}

const holdersOf = (v: View, roleId: string) => v.members.filter((m) => m.roleId === roleId);

/** How many permissions this person holds apart from their role. */
export function customCount(v: View, m: Member): number {
  const role = v.role(m.roleId);
  return role ? Object.keys(customOver(role, m.custom)).length : 0;
}
const activeOwners = (v: View) => v.members.filter((m) => m.status === 'active' && v.role(m.roleId)?.system === 'owner');

/** Why this person's role cannot be changed to `to` (or at all, when `to` is null). Null when it can. */
export function roleChangeBlock(v: View, m: Member, to: Role | null): string | null {
  const iAmOwner = v.session.role.system === 'owner';
  const from = v.role(m.roleId);
  if (from?.system === 'owner') {
    if (!iAmOwner) return 'Only an owner can give or take away the owner role.';
    if (m.status === 'active' && activeOwners(v).length <= 1) return 'The workspace needs at least one owner. Make someone else an owner first.';
  }
  if (to) {
    if (to.system === 'owner' && !iAmOwner) return 'Only an owner can give or take away the owner role.';
    if (to.system !== 'owner' && beyondMine(v, to.permissions).length) return 'This role holds more than your own, so you cannot give it.';
  }
  return null;
}

// ---------------------------------------------------------------- changing a person's role

export function useGiveRole() {
  const v = useView();
  const run = useAct();
  const give = useCallback(
    async (m: Member, roleId: string) => {
      const to = v.role(roleId);
      const from = v.role(m.roleId);
      if (!to || to.id === m.roleId) return;
      const name = v.name(m.userId);
      const own = customCount(v, m);
      const ok = await confirm({
        title: `Make ${name} ${/^[aeiou]/i.test(to.name) ? 'an' : 'a'} ${to.name}?`,
        body: `${name} is ${from ? `${/^[aeiou]/i.test(from.name) ? 'an' : 'a'} ${from.name}` : 'without a role'} now. From their next click they will see and be able to do what ${to.name} allows, and nothing else.${own ? ` The ${plural(own, 'permission')} set for them alone ${own === 1 ? 'is' : 'are'} cleared.` : ''} They are told about the change.`,
        confirmLabel: 'Change role',
      });
      if (!ok) return;
      await run(() => setPersonRole(m.userId, roleId), `${name} is now ${to.name}`);
    },
    [v, run],
  );
  return Object.assign(give, { pending: run.pending });
}

export function RoleSelect({ member }: { member: Member }) {
  const v = useView();
  const give = useGiveRole();
  const fixed = roleChangeBlock(v, member, null);
  const name = v.name(member.userId);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Select
        size="sm"
        aria-label={`Role of ${name}`}
        value={member.roleId}
        disabled={!!fixed || give.pending}
        onChange={(id) => void give(member, id)}
        options={v.roles.map((r) => ({ value: r.id, label: r.name, disabled: r.id !== member.roleId && !!roleChangeBlock(v, member, r) }))}
        className="w-[200px]"
      />
      {fixed ? <Explain>{fixed}</Explain> : null}
    </div>
  );
}

export function StatusPill({ status }: { status: Member['status'] }) {
  if (status === 'active') return null;
  return <Pill tone={status === 'invited' ? 'warn' : 'neutral'}>{status === 'invited' ? 'Invited' : 'Deactivated'}</Pill>;
}

// ---------------------------------------------------------------- the permission matrix

export interface RowLock {
  /** Nothing on this row can change. */
  locked: boolean;
  why?: string;
}

interface PermissionRowProps {
  k: PermissionKey;
  value: Scope;
  onChange: (next: Scope | boolean) => void;
  lock: RowLock;
  /** On a person's own permissions: what their role gives for this one. A row that differs is marked, and can be put back. */
  baseline?: Scope;
  onReset?: () => void;
}

export function PermissionRow({ k, value, onChange, lock, baseline, onReset }: PermissionRowProps) {
  const v = useView();
  const def = permissionDef(k);
  const owner = v.session.role.system === 'owner';
  const mine = owner ? 'all' : v.scope(k);
  const over = scopeRank(value) > scopeRank(mine);
  const scoped = isScoped(k);
  const capped = !owner && scopesOf(k).some((s) => scopeRank(s) > scopeRank(mine));
  const apart = baseline !== undefined && baseline !== value;
  const reason = lock.locked
    ? lock.why
    : capped
      ? mine === 'none'
        ? 'Your own role does not have this, so you cannot give it.'
        : `Your own role reaches “${SCOPE_LABEL[mine]}” here, so that is the most you can give.`
      : undefined;
  return (
    // The row answers to the room it is given, not the window: in a narrow card the control sits under its label.
    <div className={cn('@container border-b border-line2 last:border-b-0', apart && 'bg-butter/40')} data-permission={k} data-apart={apart ? 'true' : undefined}>
      <div className="grid grid-cols-1 items-start gap-x-4 gap-y-2 px-[18px] py-2.5 @lg:grid-cols-[minmax(0,1fr)_260px] @2xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-base font-medium">
            {def.label}
            {apart ? <Pill tone="yellow">Their own</Pill> : null}
            {over ? <Pill tone="warn">Beyond your role</Pill> : null}
          </div>
          <Explain>{def.help}</Explain>
        </div>
        <div className="flex min-w-0 flex-col items-start gap-1">
          {scoped ? (
            <Segmented
              size="sm"
              aria-label={def.label}
              value={value}
              onChange={(s) => onChange(s)}
              options={scopesOf(k).map((s) => ({ value: s, label: SCOPE_LABEL[s], disabled: lock.locked || (s !== value && scopeRank(s) > scopeRank(mine)) }))}
            />
          ) : (
            <Switch aria-label={def.label} checked={value !== 'none'} disabled={lock.locked || (value === 'none' && mine === 'none')} onChange={(on) => onChange(on)} />
          )}
          <span className="text-xs text-ink2">{scoped ? levelWording(k, value) : value === 'none' ? 'Off' : 'On'}</span>
          {apart ? (
            <span className="flex flex-wrap items-center gap-x-2 text-xs text-ink3">
              Their role gives: {scoped ? levelWording(k, baseline) : baseline === 'none' ? 'Off' : 'On'}
              {onReset && !lock.locked ? (
                <LinkButton tone="muted" className="text-xs" aria-label={`Put ${def.label} back to the role`} onClick={onReset}>
                  Back to the role
                </LinkButton>
              ) : null}
            </span>
          ) : null}
          {reason ? (
            <span className="flex items-start gap-1 text-xs text-ink3">
              <Icon icon={Lock} size={11} className="mt-[2px] flex-none" />
              {reason}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the role editor

interface Draft {
  name: string;
  description: string;
  permissions: Full;
}

interface EditorProps {
  /** The stored role, or null for a new one. */
  role: Role | null;
  /** For a new role: the template it starts from, or 'blank'. */
  from: string;
  onDirty: (dirty: boolean) => void;
  onSaved: (id: string) => void;
  onDeleted: () => void;
}

function RoleEditor({ role, from, onDirty, onSaved, onDeleted }: EditorProps) {
  const v = useView();
  const run = useAct();
  const give = useGiveRole();
  const iAmOwner = v.session.role.system === 'owner';
  const isOwnerRole = role?.system === 'owner';
  const isMine = role?.id === v.session.role.id;
  const template = role ? null : (ROLE_TEMPLATES.find((t) => t.key === from && t.system !== 'owner') ?? null);

  const start = useMemo(() => {
    if (role) return { draft: { name: role.name, description: role.description, permissions: isOwnerRole ? everything() : normalizePermissions(role.permissions) }, lowered: [] as PermissionKey[] };
    const base = normalizePermissions(template ? template.permissions : BASICS);
    const clamped = clampToMine(v, base);
    return { draft: { name: '', description: template?.description ?? '', permissions: clamped.permissions }, lowered: clamped.lowered };
    // A new role's starting point is fixed when the editor opens: later data changes must not wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, template]);

  const { draft, set, dirty, reset } = useDraft<Draft>(start.draft);
  const [tried, setTried] = useState(false);
  useUnsavedGuard(dirty);
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  const holders = role ? holdersOf(v, role.id) : [];
  const over = beyondMine(v, draft.permissions);
  const nameTaken = v.roles.some((r) => r.id !== role?.id && r.name.trim().toLowerCase() === draft.name.trim().toLowerCase());
  const nameError = !draft.name.trim() ? 'Name the role.' : nameTaken ? `A role called ${draft.name.trim()} already exists.` : undefined;

  const setPermission = (k: PermissionKey, next: Scope | boolean) => set((d) => ({ ...d, permissions: { ...d.permissions, [k]: next } }));
  const lockFor = (k: PermissionKey): RowLock => {
    if (isOwnerRole) return { locked: true, why: 'The owner role holds everything.' };
    if (isMine && k === 'settings.roles') return { locked: true, why: 'This is your own role. Keep this on, or ask an owner to change it.' };
    return { locked: false };
  };

  const summary = useMemo(() => summaryOf(draft.permissions), [draft.permissions]);
  const pages = useMemo(() => pagesFor(v, { system: isOwnerRole ? 'owner' : null, permissions: draft.permissions }), [v, isOwnerRole, draft.permissions]);
  const seesBoards = levelOf(draft.permissions, 'tasks.view');

  const save = async () => {
    setTried(true);
    if (nameError) return;
    const row = await run(() => saveRole({ id: role?.id, name: draft.name, description: draft.description, permissions: draft.permissions }), role ? `${draft.name.trim()} saved` : `Role ${draft.name.trim()} created`);
    if (row) {
      setTried(false);
      reset();
      onSaved(row.id);
    }
  };
  const remove = async () => {
    if (!role) return;
    if (!(await confirm({ title: `Delete the role ${role.name}?`, body: 'Nobody holds it, so nobody loses access. The audit log keeps a record that it existed.', confirmLabel: 'Delete role', danger: true }))) return;
    const done = await run(async () => {
      await deleteRole(role.id);
      return true;
    }, `Role ${role.name} deleted`);
    if (done) onDeleted();
  };

  const deleteBlock = !role ? null : isOwnerRole ? 'The owner role cannot be removed.' : holders.length ? `${plural(holders.length, 'person holds', 'people hold')} this role. Give them another role first.` : null;
  const others = role ? v.members.filter((m) => m.roleId !== role.id && m.status !== 'deactivated') : [];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Section
        title={role ? role.name : template ? `New role, starting from ${template.name}` : 'New role'}
        sub={role ? plural(holders.length, 'person holds this role', 'people hold this role') : 'Nobody holds it until you give it to someone'}
        action={
          role ? (
            <div className="flex flex-col items-end gap-1">
              <Button size="sm" variant="outline" icon={Trash2} disabled={!!deleteBlock || run.pending} onClick={remove}>
                Delete role
              </Button>
              {deleteBlock ? <Explain className="max-w-[260px] text-right">{deleteBlock}</Explain> : null}
            </div>
          ) : undefined
        }
      >
        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
          <Field label="Role name" required error={tried || (draft.name.trim() !== '' && nameTaken) ? nameError : undefined}>
            <Input value={draft.name} disabled={isOwnerRole} placeholder="Such as Junior designer" onChange={(e) => set((d) => ({ ...d, name: e.target.value }))} />
          </Field>
          <Field label="What this role is for" hint="One line the next person setting up access will read.">
            <Textarea rows={3} value={draft.description} disabled={isOwnerRole} onChange={(e) => set((d) => ({ ...d, description: e.target.value }))} />
          </Field>
        </div>
      </Section>

      {isOwnerRole ? (
        <Banner tone="info" icon={Lock} title="The owner role holds everything and cannot be changed.">
          An owner can always reach every page and every setting, so the workspace can never lock itself out. {iAmOwner ? 'To limit someone, give them a different role.' : 'Only an owner can give or take away the owner role.'}
        </Banner>
      ) : null}
      {!role && start.lowered.length ? (
        <Banner tone="info" title={`${plural(start.lowered.length, 'permission')} from this template ${start.lowered.length === 1 ? 'starts' : 'start'} lower`}>
          You can only hand out what your own role holds. These were brought down to your level: {start.lowered.map((k) => permissionDef(k).label).join(', ')}.
        </Banner>
      ) : null}
      {!isOwnerRole && over.length ? (
        <Banner tone="warn" title={`This role holds ${plural(over.length, 'permission')} beyond your own`}>
          {over.map((k) => permissionDef(k).label).join(', ')}. You cannot grant more than your own role has, so saving this role will be refused until {over.length === 1 ? 'it is' : 'they are'} lowered. An owner can change it as it stands.
        </Banner>
      ) : null}

      <Card pad={false}>
        <div className="flex items-center gap-3 px-[18px] pt-[18px] pb-3">
          <div className="min-w-0 flex-1">
            <div className="text-md font-semibold">What this role can do</div>
            <Explain>Everyone who holds the role shares these. A switch is on or off. A reach goes None → Own → Team → All: how far the person sees beyond their own work.</Explain>
          </div>
        </div>
        {PERMISSION_GROUPS.map((group) => {
          const keys = PERMISSION_KEYS.filter((k) => permissionDef(k).group === group);
          const on = keys.filter((k) => levelOf(draft.permissions, k) !== 'none').length;
          return (
            <section key={group} aria-label={group}>
              <div className="flex items-center gap-2 border-y border-line bg-bg px-[18px] py-1.5">
                <span className="h-sec">{group}</span>
                <span className="num text-xs text-ink3">
                  {on} of {keys.length} on
                </span>
              </div>
              {keys.map((k) => (
                <PermissionRow key={k} k={k} value={levelOf(draft.permissions, k)} onChange={(next) => setPermission(k, next)} lock={lockFor(k)} />
              ))}
            </section>
          );
        })}
      </Card>

      <div className="grid grid-cols-2 gap-4">
        <Section title="In plain words" sub="What someone with this role can do">
          <dl className="flex flex-col gap-2.5">
            {summary.map((s) => (
              <div key={s.group} className="grid grid-cols-[92px_minmax(0,1fr)] gap-3">
                <dt className="text-xs font-semibold text-ink2">{s.group}</dt>
                <dd className={cn('text-sm', s.items.length ? 'text-ink' : 'text-ink3')}>{s.items.length ? s.items.join(' · ') : 'Nothing'}</dd>
              </div>
            ))}
          </dl>
        </Section>
        <Section title="Preview as this role" sub="The pages their sidebar would show" action={<Icon icon={Eye} size={16} className="text-ink3" />}>
          {pages.length ? (
            <dl className="flex flex-col gap-2.5" aria-label="Pages this role opens">
              {pages.map((s) => (
                <div key={s.section} className="grid grid-cols-[92px_minmax(0,1fr)] gap-3">
                  <dt className="text-xs font-semibold text-ink2">{s.section}</dt>
                  <dd className="flex flex-wrap gap-1.5">
                    {s.pages.map((p) => (
                      <Pill key={p}>{p}</Pill>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <Explain>No pages at all. Give the role something to see.</Explain>
          )}
          <Explain className="mt-3">
            {seesBoards === 'none' ? 'No boards: this role cannot see tasks.' : seesBoards === 'all' ? 'Plus every board.' : 'Plus the boards each person works on or has tasks on.'} The preview is drawn from the permissions above, including changes you have not saved.
          </Explain>
        </Section>
      </div>

      {role ? (
        <Section title="Who has this role" sub={holders.length ? plural(holders.length, 'person', 'people') : 'Nobody yet'} pad={false}>
          {holders.length ? (
            <ul aria-label={`People who are ${role.name}`} className="flex flex-col">
              {sortBy(holders, (m) => v.name(m.userId)).map((m) => (
                <li key={m.id} className="flex items-center gap-3 border-t border-line2 px-[18px] py-2.5">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <Who name={v.name(m.userId)} tone={v.user(m.userId)?.tone} sub={m.title || undefined} />
                    <StatusPill status={m.status} />
                    {m.userId === v.me ? <Pill tone="ink">You</Pill> : null}
                    {customCount(v, m) ? (
                      <Link to={`/settings/people?person=${m.userId}`} className={linkClass({ tone: 'muted', className: 'text-xs' })}>
                        plus {customCount(v, m)} of their own
                      </Link>
                    ) : null}
                  </div>
                  <RoleSelect member={m} />
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-[18px] pb-2">
              <Explain>Nobody holds this role. It can be deleted, or given to someone below.</Explain>
            </div>
          )}
          <div className="flex items-center gap-3 border-t border-line2 px-[18px] py-3">
            <Icon icon={UserPlus} size={15} className="text-ink3" />
            <span className="text-sm text-ink2">Give this role to</span>
            <Combobox
              className="w-[260px]"
              value={null}
              placeholder="Choose a person"
              disabled={give.pending}
              onChange={(userId) => {
                const m = others.find((x) => x.userId === userId);
                if (m) void give(m, role.id);
              }}
              options={sortBy(others, (m) => v.name(m.userId)).map((m) => {
                const block = roleChangeBlock(v, m, role);
                return { value: m.userId, label: v.name(m.userId), sub: block ?? v.role(m.roleId)?.name, avatar: true, tone: v.user(m.userId)?.tone, disabled: !!block };
              })}
            />
            <Explain className="min-w-0 flex-1">A person holds one role at a time: giving this one takes away the one they have, and clears anything set for them alone.</Explain>
          </div>
        </Section>
      ) : null}

      {!isOwnerRole && (dirty || !role) ? (
        <div className="sticky bottom-0 z-10 flex items-center gap-3 rounded-card border border-line bg-white px-[18px] py-3 shadow-fly">
          <span className="text-base font-semibold">{role ? 'Unsaved changes to this role' : 'This role is not created yet'}</span>
          <span className="text-sm text-ink2">{role && holders.length ? `Saving changes what ${plural(holders.length, 'person', 'people')} can do, from their next click.` : 'Nothing changes for anyone until you save.'}</span>
          <span className="flex-1" />
          {role ? (
            <Button variant="ghost" size="sm" disabled={run.pending} onClick={async () => (await confirmDiscard()) && reset()}>
              Discard
            </Button>
          ) : null}
          <Button variant="dark" size="sm" loading={run.pending} disabled={role ? !dirty : false} onClick={save}>
            {role ? 'Save role' : 'Create role'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- the page

export default function Roles() {
  const v = useView();
  const q = useQuery();
  const dirty = useRef(false);
  const onDirty = useCallback((d: boolean) => {
    dirty.current = d;
  }, []);

  const sel = q.get('role');
  const isNew = sel === 'new';
  const role = isNew ? null : (v.role(sel) ?? v.roles.find((r) => r.system !== 'owner') ?? v.roles[0] ?? null);
  const from = q.get('from') || 'blank';

  /** Leave what is on screen only once any unsaved role has been let go. */
  const go = async (patch: Record<string, string | null>) => {
    if (dirty.current && !(await confirmDiscard())) return;
    dirty.current = false;
    q.set(patch, { push: true });
  };

  const templates = ROLE_TEMPLATES.filter((t) => t.system !== 'owner');

  // The people list used to be a tab of this page: an old link to it lands on its own page.
  if (q.get('tab') === 'people') return <Navigate to="/settings/people" replace />;

  return (
    <>
      <PageHeader
        title="Roles"
        sub={`${plural(v.roles.length, 'role')} · a role is a preset that everyone in it shares`}
        actions={
          <Menu
            width={280}
            trigger={
              <Button variant="primary" icon={Plus} iconRight={ChevronDown}>
                New role
              </Button>
            }
            items={[
              { heading: 'Start from a template' },
              ...templates.map((t) => ({ label: t.name, onSelect: () => void go({ role: 'new', from: t.key }) })),
              'separator' as const,
              { label: 'Blank role', icon: ShieldCheck, onSelect: () => void go({ role: 'new', from: 'blank' }) },
            ]}
          />
        }
      />
      <p className="-mt-1 max-w-[760px] text-sm text-ink2">
        Change a role and everyone who holds it changes with it, from their next click. To give one person something their role does not have, or take something away from them alone, open them in{' '}
        <Link to="/settings/people" className={linkClass({})}>
          People and access
        </Link>
        .
      </p>
        <div className="grid grid-cols-[264px_minmax(0,1fr)] items-start gap-4">
          <Card pad={false} className="sticky top-0">
            <ul aria-label="Roles" className="flex flex-col p-1.5">
              {v.roles.map((r) => {
                const on = !isNew && role?.id === r.id;
                const n = holdersOf(v, r.id).length;
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      aria-current={on ? 'true' : undefined}
                      onClick={() => void go({ role: r.id, from: null })}
                      className={cn('ui-press flex w-full items-center gap-2 rounded-btn px-2.5 py-2 text-left', on ? 'bg-bg' : 'hover:bg-bg')}
                    >
                      <span className="min-w-0 flex-1">
                        <span className={cn('block truncate text-base', on ? 'font-semibold' : 'font-medium')}>{r.name}</span>
                        <span className="block text-xs text-ink3">{n === 0 ? 'Nobody' : plural(n, 'person', 'people')}</span>
                      </span>
                      {r.system === 'owner' ? <Pill tone="ink">Owner</Pill> : null}
                      {r.id === v.session.role.id ? <Pill>Yours</Pill> : null}
                    </button>
                  </li>
                );
              })}
              {isNew ? (
                <li>
                  <div aria-current="true" className="flex items-center gap-2 rounded-btn bg-bg px-2.5 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-semibold">New role</span>
                      <span className="block text-xs text-ink3">Not created yet</span>
                    </span>
                    <Pill tone="warn">Draft</Pill>
                  </div>
                </li>
              ) : null}
            </ul>
          </Card>
          {isNew || role ? (
            <RoleEditor
              key={isNew ? `new:${from}` : role!.id}
              role={isNew ? null : role}
              from={from}
              onDirty={onDirty}
              onSaved={(id) => q.set({ role: id, from: null })}
              onDeleted={() => q.set({ role: null, from: null })}
            />
          ) : (
            <EmptyState title="No roles yet" body="Create one from a template to begin." />
          )}
        </div>
    </>
  );
}
