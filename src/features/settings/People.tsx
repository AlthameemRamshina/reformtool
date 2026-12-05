/**
 * People and access: everyone with a seat, the role each holds, what they hold apart from it,
 * and the boards they are on. People are added, deactivated, brought back and un-invited here.
 *
 * A role is a preset that everyone in it shares (./Roles). This page is where one person is
 * set apart from their role: a permission raised or lowered for them alone. Their role stays
 * what it is for everyone else, and changing their role puts them back to exactly the new one.
 *
 * Every rule the actions enforce is drawn before the click: nobody changes their own
 * permissions, nobody touches a permission beyond their own reach, an owner holds everything,
 * and the page says which permission each button needs when the viewer does not hold it.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, Lock, RotateCcw, SlidersHorizontal, UserMinus, UserPlus, UserX } from 'lucide-react';
import { useAct, useView, type View } from '@/data';
import { invitationHolds, reactivatePerson, setPersonAccess, withdrawInvite, type AccessPatch } from '@/data/actions';
import { customOver, isScoped, PERMISSION_GROUPS, PERMISSION_KEYS, permissionDef, scopeOf, scopeRank, withCustom, type PermissionKey, type PermissionMap, type Scope } from '@/domain/permissions';
import type { ID, Member } from '@/domain/types';
import { InviteDialog } from '@/features/hr/People';
import { DeactivateDialog } from '@/features/hr/ProfileDialogs';
import { fmtDate, plural } from '@/lib/dates';
import { matches, sortBy } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { Banner, BoardChip, Button, Card, Combobox, confirm, Dialog, Drawer, EmptyState, Field, FilterChip, Icon, linkClass, PageHeader, Pagination, Pill, SearchInput, Segmented, Select, Table, TBody, Td, Th, THead, Toolbar, Tr, usePaged, Who } from '@/ui';
import { Checks, confirmDiscard, Explain, sameJson, useDraft } from './common';
import { customCount, levelWording, PermissionRow, roleChangeBlock, RoleSelect, summaryOf, type RowLock } from './Roles';
import { SignInPill, SignInSection, useSignIns, type SignIns } from './SignIn';

type Seat = Member['status'];

const NEEDS_MANAGE = 'Adding and removing people takes “Manage people”, which you do not hold.';

/** What being on a board gives someone, from how far their tasks reach. */
export function boardsMean(level: Scope): string {
  if (level === 'all') return 'They see every board whatever is chosen here. Their boards still say which team they are in.';
  if (level === 'team') return 'They see everything on these boards, and only their own tasks on the others.';
  if (level === 'own') return 'They see only the tasks they are on. Their boards say which team they are in.';
  return 'Their permissions do not let them see tasks, so boards change nothing they see.';
}

/** May the signed-in person put people on, or take them off, this board. The rule `setPersonAccess` keeps. */
function canPlaceOn(v: View, boardId: ID): boolean {
  if (v.can('people.manage')) return true;
  return v.can('settings.boards') && (v.scope('tasks.view') === 'all' || v.session.member.boardIds.includes(boardId));
}

// ---------------------------------------------------------------- taking back an invitation

function WithdrawDialog({ member, onClose, onDone, onDeactivate }: { member: Member; onClose: () => void; onDone: () => void; onDeactivate: () => void }) {
  const v = useView();
  const run = useAct();
  const name = v.name(member.userId);
  // What already names them, read through the action layer; null when the viewer may not ask.
  const holds = useMemo(() => invitationHolds(member.userId), [member.userId, v.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const blocked = (holds?.length ?? 0) > 0;

  const submit = async () => {
    if (blocked) return;
    const done = await run(() => withdrawInvite(member.userId), `${name}’s invitation was withdrawn`);
    if (done) onDone();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Withdraw ${name}’s invitation?`}
      description="The seat is removed, as if the invitation had not been sent. They can be invited again later."
      size="md"
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {blocked ? (
            <Button variant="dark" onClick={onDeactivate}>
              Deactivate instead
            </Button>
          ) : (
            <Button type="submit" variant="danger" loading={run.pending}>
              Withdraw invitation
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Checks
          aria-label="Checked before withdrawing"
          items={
            blocked
              ? [{ state: 'ok', title: 'They have not signed in yet' }, ...holds!.map((h) => ({ state: 'stop' as const, title: `Already named on ${h}` }))]
              : [
                  { state: 'ok', title: 'They have not signed in yet' },
                  { state: 'ok', title: 'Nothing names them yet', detail: 'No task, lead, client, plan, board or record.' },
                ]
          }
        />
        {blocked ? (
          <Banner tone="warn" title="This invitation cannot simply be withdrawn">
            {name} has already been given work, and removing the seat would leave it pointing at nobody. Deactivating them hands it over and keeps the record.
          </Banner>
        ) : null}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- one person's access

interface AccessDraft {
  roleId: ID;
  boardIds: ID[];
  custom: PermissionMap;
}

const rank = scopeRank;

function AccessDrawer({ member, onClose, signIns }: { member: Member; onClose: () => void; signIns: SignIns }) {
  const v = useView();
  const run = useAct();
  const name = v.name(member.userId);
  const first = name.split(' ')[0];
  const user = v.user(member.userId);
  const storedRole = v.role(member.roleId);
  const manage = v.can('people.manage');
  const iAmOwner = v.session.role.system === 'owner';
  const self = member.userId === v.me;
  const left = member.status === 'deactivated';

  // Boards are kept in sidebar order, so the same set never reads as a change.
  const inOrder = (ids: ID[]) => sortBy(ids, (id) => v.boards.findIndex((b) => b.id === id));
  const stored = useMemo<AccessDraft>(
    () => ({ roleId: member.roleId, boardIds: inOrder(member.boardIds), custom: storedRole ? customOver(storedRole, member.custom) : {} }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [member, storedRole, v.boards],
  );
  const { draft, set, dirty, reset } = useDraft<AccessDraft>(stored);
  const [text, setText] = useState('');
  const [show, setShow] = useState<'all' | 'own'>('all');
  const [dialog, setDialog] = useState<'deactivate' | 'withdraw' | null>(null);

  const role = v.role(draft.roleId) ?? storedRole;
  const isOwnerRole = role?.system === 'owner';
  const roleChanged = draft.roleId !== stored.roleId;
  const held = role ? withCustom(role, draft.custom) : null;
  const before = storedRole ? withCustom(storedRole, stored.custom) : null;
  const level = (k: PermissionKey): Scope => (held ? scopeOf(held, k) : 'none');
  const base = (k: PermissionKey): Scope => (role ? scopeOf(role, k) : 'none');
  /** Where a permission stands before this save: what the action measures a change from. */
  const from = (k: PermissionKey): Scope => (roleChanged ? base(k) : before ? scopeOf(before, k) : 'none');
  const own = Object.keys(draft.custom).length;

  const setRole = (roleId: ID) => set((d) => ({ ...d, roleId, custom: roleId === stored.roleId ? stored.custom : {} }));
  const setLevel = (k: PermissionKey, next: Scope | boolean) => set((d) => ({ ...d, custom: role ? customOver(role, { ...d.custom, [k]: next }) : d.custom }));
  const backToRole = (k: PermissionKey) =>
    set((d) => {
      const { [k]: _gone, ...rest } = d.custom;
      return { ...d, custom: rest };
    });

  const roleFixed = roleChangeBlock(v, member, null);
  const lockFor = (k: PermissionKey): RowLock => {
    if (left) return { locked: true, why: 'They have left. Reactivate them before changing what they can do.' };
    if (self) return { locked: true, why: 'You cannot change your own permissions.' };
    if (!iAmOwner && rank(from(k)) > rank(v.scope(k))) return { locked: true, why: 'This is beyond what you hold yourself, so you cannot change it for someone else.' };
    return { locked: false };
  };

  const groups = PERMISSION_GROUPS.map((group) => ({
    group,
    keys: PERMISSION_KEYS.filter((k) => {
      const def = permissionDef(k);
      if (def.group !== group) return false;
      if (show === 'own' && !(k in draft.custom)) return false;
      return !text.trim() || matches(`${def.label} ${def.help} ${group}`, text);
    }),
  })).filter((g) => g.keys.length > 0);

  const mayPlace = manage || v.can('settings.boards');
  const boardOptions = v.activeBoards.map((b) => ({ value: b.id, label: b.name, dot: b.color, disabled: !canPlaceOn(v, b.id) }));
  const boardsChanged = !sameJson(draft.boardIds, stored.boardIds);
  const customChanged = roleChanged || !sameJson(draft.custom, stored.custom);
  const summary = useMemo(() => (role ? summaryOf(role.system === 'owner' ? {} : role.permissions) : []), [role]);

  const close = async () => {
    if (dirty && !(await confirmDiscard())) return;
    onClose();
  };

  const save = async () => {
    if (!dirty || !role) return;
    const patch: AccessPatch = {};
    if (roleChanged) patch.roleId = draft.roleId;
    if (customChanged) patch.custom = draft.custom;
    if (boardsChanged) patch.boardIds = draft.boardIds;
    if (roleChanged || customChanged) {
      const moved = PERMISSION_KEYS.filter((k) => (before ? scopeOf(before, k) : 'none') !== level(k));
      const gains = moved.filter((k) => rank(level(k)) > rank(before ? scopeOf(before, k) : 'none'));
      const losses = moved.filter((k) => !gains.includes(k));
      const line = (k: PermissionKey) => `${permissionDef(k).label}${isScoped(k) && level(k) !== 'none' ? ` (${levelWording(k, level(k)).toLowerCase()})` : ''}`;
      const list = (keys: PermissionKey[]) => `${keys.slice(0, 6).map(line).join(' · ')}${keys.length > 6 ? ` · and ${keys.length - 6} more` : ''}`;
      const ok = await confirm({
        title: `Save ${name}’s access?`,
        body: (
          <span className="flex flex-col gap-2">
            {roleChanged ? (
              <span>
                Role: <b className="font-semibold text-ink">{storedRole?.name ?? 'none'}</b> → <b className="font-semibold text-ink">{role.name}</b>.{Object.keys(stored.custom).length ? ' What was set for them alone under the old role is cleared.' : ''}
              </span>
            ) : null}
            {gains.length ? (
              <span>
                <b className="font-semibold text-ink">{first} gains:</b> {list(gains)}
              </span>
            ) : null}
            {losses.length ? (
              <span>
                <b className="font-semibold text-ink">{first} loses:</b> {list(losses)}
              </span>
            ) : null}
            {!moved.length ? <span>Nothing {first} can see or do changes.</span> : null}
            <span className="text-xs text-ink3">It applies from their next click, and they are told. Nobody else in {role.name} is affected.</span>
          </span>
        ),
        confirmLabel: 'Save access',
        danger: losses.length > 0 && gains.length === 0,
      });
      if (!ok) return;
    }
    await run(() => setPersonAccess(member.userId, patch), `${name}’s access saved`);
  };

  const reactivate = async () => {
    const ok = await confirm({
      title: `Reactivate ${name}?`,
      body: `They can sign in again, as ${storedRole?.name ?? 'the role they had'}. The work that was handed over when they left stays where it is now.`,
      confirmLabel: 'Reactivate',
    });
    if (ok) await run(() => reactivatePerson(member.userId), `${name} is active again`);
  };

  const changes = [roleChanged ? 'role' : '', !roleChanged && customChanged ? 'permissions' : '', boardsChanged ? 'boards' : ''].filter((x) => x !== '');

  return (
    <>
      <Drawer
        open
        onOpenChange={(o) => !o && void close()}
        width={780}
        dismissible={!dirty}
        title={name}
        sub={[member.title, user?.email].filter(Boolean).join(' · ') || undefined}
        headerRight={
          <>
            {self ? <Pill tone="ink">You</Pill> : null}
            {member.status === 'invited' ? <Pill tone="warn">Invited</Pill> : member.status === 'deactivated' ? <Pill tone="neutral">Left</Pill> : <Pill tone="ok">Active</Pill>}
          </>
        }
        footer={
          <>
            <span className="min-w-0 flex-1 text-sm text-ink2" role="status">
              {dirty ? `Unsaved: ${changes.join(', ')}. Nothing changes for ${first} until you save.` : 'Everything here is saved.'}
            </span>
            {dirty ? (
              <Button variant="ghost" disabled={run.pending} onClick={reset}>
                Discard
              </Button>
            ) : (
              <Button variant="ghost" onClick={onClose}>
                Done
              </Button>
            )}
            <Button variant="dark" loading={run.pending} disabled={!dirty} onClick={save}>
              Save access
            </Button>
          </>
        }
      >
        {/* ---- the role */}
        <section aria-label="Role" className="flex flex-col gap-2">
          <div className="h-sec">Role</div>
          <div className="grid grid-cols-[260px_minmax(0,1fr)] items-start gap-4">
            <Field label="Role" hint={roleFixed ?? undefined}>
              <Select
                aria-label={`Role of ${name}`}
                value={draft.roleId}
                disabled={!!roleFixed}
                onChange={setRole}
                options={v.roles.map((r) => ({ value: r.id, label: r.name, disabled: r.id !== member.roleId && !!roleChangeBlock(v, member, r) }))}
              />
            </Field>
            <div className="min-w-0 pt-[22px]">
              <p className="text-sm text-ink2">{role?.description || 'No description.'}</p>
              <Explain className="mt-1">
                A role is a preset: everyone who is {role ? `${/^[aeiou]/i.test(role.name) ? 'an' : 'a'} ${role.name}` : 'in it'} shares what it allows.{' '}
                {role ? (
                  <Link to={`/settings/roles?role=${role.id}`} className={linkClass({ tone: 'muted', className: 'text-xs' })}>
                    Open the role
                  </Link>
                ) : null}
              </Explain>
            </div>
          </div>
          {roleChanged ? (
            <Banner tone="info">
              {first} will have exactly what {role?.name} allows.{Object.keys(stored.custom).length ? ` The ${plural(Object.keys(stored.custom).length, 'permission')} set for them alone under ${storedRole?.name} ${Object.keys(stored.custom).length === 1 ? 'is' : 'are'} cleared.` : ''} You can set new ones below before saving.
            </Banner>
          ) : null}
          {isOwnerRole ? null : (
            <dl aria-label={`What ${role?.name ?? 'the role'} gives`} className="flex flex-col gap-1.5 rounded-pop bg-bg px-3 py-2.5">
              {summary.map((s) => (
                <div key={s.group} className="grid grid-cols-[92px_minmax(0,1fr)] gap-3">
                  <dt className="text-xs font-semibold text-ink2">{s.group}</dt>
                  <dd className={s.items.length ? 'text-xs text-ink' : 'text-xs text-ink3'}>{s.items.length ? s.items.join(' · ') : 'Nothing'}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        {/* ---- boards */}
        <section aria-label="Boards" className="flex flex-col gap-2">
          <div className="h-sec">Boards</div>
          <Field label="Boards they are on" hint={mayPlace ? boardsMean(level('tasks.view')) : undefined}>
            <Combobox multiple value={draft.boardIds} onChange={(ids) => set((d) => ({ ...d, boardIds: inOrder(ids) }))} options={boardOptions} placeholder="No boards" disabled={!mayPlace || left} />
          </Field>
          {!mayPlace ? (
            <Explain className="flex items-start gap-1">
              <Icon icon={Lock} size={11} className="mt-[2px] flex-none" />
              Putting someone on a board takes “Manage people” or “Boards and stages”, and you hold neither.
            </Explain>
          ) : boardOptions.some((o) => o.disabled) ? (
            <Explain className="flex items-start gap-1">
              <Icon icon={Lock} size={11} className="mt-[2px] flex-none" />
              You can change who is on a board only if you can see its work yourself, so some boards are not offered.
            </Explain>
          ) : null}
        </section>

        {/* ---- permissions of their own */}
        <section aria-label="Permissions of their own" className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <div className="h-sec">Permissions of their own</div>
            {own ? <Pill tone="yellow">{own} set apart from the role</Pill> : <span className="text-xs text-ink3">None: {first} has exactly what the role allows</span>}
          </div>
          {isOwnerRole ? (
            <Banner tone="info" icon={Lock} title="An owner holds everything">
              There is nothing to add, and nothing can be taken away while {first} is an owner. To limit them, give them a different role.
            </Banner>
          ) : (
            <>
              {self ? (
                <Banner tone="info" icon={Lock}>
                  You cannot change your own permissions. Someone else who manages roles can.
                </Banner>
              ) : null}
              <Explain>
                Start from the role, then raise or lower anything for {first} alone. A changed row is marked, and “Back to the role” undoes it. Everyone else in {role?.name} stays as they are.
              </Explain>
              <div className="flex items-center gap-2">
                <SearchInput value={text} onChange={setText} placeholder="Find a permission, such as invoices" aria-label="Find a permission" className="flex-1" />
                <Segmented
                  size="sm"
                  aria-label="Which permissions to show"
                  value={show}
                  onChange={setShow}
                  options={[
                    { value: 'all', label: 'All' },
                    { value: 'own', label: 'Their own', count: own },
                  ]}
                />
                {own && !self && !left ? (
                  <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => set((d) => ({ ...d, custom: {} }))}>
                    Back to the role
                  </Button>
                ) : null}
              </div>
              {groups.length ? (
                <Card pad={false}>
                  {groups.map(({ group, keys }) => (
                    <section key={group} aria-label={group}>
                      <div className="flex items-center gap-2 border-b border-line bg-bg px-[18px] py-1.5 first:rounded-t-card">
                        <span className="h-sec">{group}</span>
                      </div>
                      {keys.map((k) => (
                        <PermissionRow key={k} k={k} value={level(k)} baseline={base(k)} onChange={(next) => setLevel(k, next)} onReset={() => backToRole(k)} lock={lockFor(k)} />
                      ))}
                    </section>
                  ))}
                </Card>
              ) : (
                <EmptyState compact title={show === 'own' && !text.trim() ? `${first} has nothing set apart from the role` : 'No permission matches'} body={show === 'own' && !text.trim() ? 'Choose All to raise or lower one for them.' : 'Try another word, or clear the search.'} />
              )}
            </>
          )}
        </section>

        {/* ---- the way in: the owner's alone, and only where there are passwords */}
        <SignInSection member={member} signIn={signIns.of(member.userId)} onChanged={signIns.reload} />

        {/* ---- the seat */}
        <section aria-label="Seat" className="flex flex-col gap-2">
          <div className="h-sec">Their seat</div>
          <div className="flex flex-wrap items-center gap-2 rounded-pop border border-line px-3 py-2.5">
            <span className="min-w-0 flex-1 text-sm text-ink2">
              {member.status === 'invited'
                ? `Invited. The seat becomes active the first time ${first} signs in.`
                : member.status === 'deactivated'
                  ? `Left${member.leftOn ? ` on ${fmtDate(member.leftOn)}` : ''}. ${first} cannot sign in; the record and history are kept.`
                  : `Active since ${fmtDate(member.joinedOn)}.`}
            </span>
            <Link to={`/hr/people/${member.userId}`} className={linkClass({ tone: 'muted' })}>
              HR record <Icon icon={ExternalLink} size={12} />
            </Link>
            {member.status === 'invited' ? (
              <Button size="sm" icon={UserX} disabled={!manage || self} onClick={() => setDialog('withdraw')}>
                Withdraw invitation
              </Button>
            ) : null}
            {member.status === 'active' ? (
              <Button size="sm" icon={UserMinus} disabled={!manage || self} onClick={() => setDialog('deactivate')}>
                Deactivate
              </Button>
            ) : null}
            {member.status === 'deactivated' ? (
              <Button size="sm" icon={RotateCcw} disabled={!manage || run.pending} onClick={reactivate}>
                Reactivate
              </Button>
            ) : null}
          </div>
          {!manage ? (
            <Explain className="flex items-start gap-1">
              <Icon icon={Lock} size={11} className="mt-[2px] flex-none" />
              {NEEDS_MANAGE}
            </Explain>
          ) : self && member.status === 'active' ? (
            <Explain>You cannot deactivate yourself.</Explain>
          ) : member.status === 'active' ? (
            <Explain>Deactivating asks who takes over their open work first. Nothing is deleted.</Explain>
          ) : null}
        </section>
      </Drawer>
      {dialog === 'deactivate' ? <DeactivateDialog userId={member.userId} onClose={() => setDialog(null)} /> : null}
      {dialog === 'withdraw' ? <WithdrawDialog member={member} onClose={() => setDialog(null)} onDone={onClose} onDeactivate={() => setDialog('deactivate')} /> : null}
    </>
  );
}

// ---------------------------------------------------------------- the page

export default function People() {
  const v = useView();
  const q = useQuery();
  const [adding, setAdding] = useState(false);
  const manage = v.can('people.manage');
  const signIns = useSignIns();

  const rawStatus = q.get('status');
  const status: Seat = rawStatus === 'invited' ? 'invited' : rawStatus === 'left' ? 'deactivated' : 'active';
  const text = q.get('q');
  const holds = q.get('holds');
  const boardId = q.get('board');
  const ownOnly = q.get('own') === '1';
  const person = v.member(q.get('person'));

  const all = useMemo(() => v.members.map((m) => ({ m, name: v.name(m.userId), role: v.role(m.roleId), own: customCount(v, m) })), [v]);
  const filtered = all.filter((r) => (!holds || r.m.roleId === holds) && (!boardId || r.m.boardIds.includes(boardId)) && (!ownOnly || r.own > 0) && (!text || matches(`${r.name} ${r.m.title} ${v.user(r.m.userId)?.email ?? ''} ${r.role?.name ?? ''}`, text)));
  const count = (s: Seat) => filtered.filter((r) => r.m.status === s).length;
  const rows = sortBy(
    filtered.filter((r) => r.m.status === status),
    (r) => r.name,
  );
  const pg = usePaged(rows, 25);
  const filters = [text, holds, boardId, ownOnly ? '1' : ''].filter((x) => x !== '').length;
  const clear = () => q.set({ q: null, holds: null, board: null, own: null });

  const seated = all.filter((r) => r.m.status !== 'deactivated');
  const withOwn = seated.filter((r) => r.own > 0).length;
  const open = (userId: ID) => q.set({ person: userId }, { push: true });

  return (
    <>
      <PageHeader
        title="People and access"
        sub={`${plural(all.filter((r) => r.m.status === 'active').length, 'person', 'people')} · ${all.filter((r) => r.m.status === 'invited').length} invited · ${withOwn} with permissions of their own`}
        actions={
          <div className="flex flex-col items-end gap-1">
            <Button variant="primary" icon={UserPlus} disabled={!manage} onClick={() => setAdding(true)}>
              Add person
            </Button>
            {!manage ? <Explain className="max-w-[280px] text-right">{NEEDS_MANAGE}</Explain> : null}
          </div>
        }
      />
      <p className="-mt-1 max-w-[760px] text-sm text-ink2">
        Each person holds one role, a preset they share with everyone else in it. Open a person to change their role, put them on boards, or raise or lower a permission for them alone. What the roles themselves allow is set in{' '}
        <Link to="/settings/roles" className={linkClass({})}>
          Roles
        </Link>
        .
      </p>
      <Segmented<Seat>
        aria-label="Seat"
        value={status}
        onChange={(s) => q.set({ status: s === 'active' ? null : s === 'deactivated' ? 'left' : s, page: null })}
        options={[
          { value: 'active', label: 'Active', count: count('active') },
          { value: 'invited', label: 'Invited', count: count('invited') },
          { value: 'deactivated', label: 'Left', count: count('deactivated') },
        ]}
      />
      <Toolbar>
        <SearchInput value={text} onChange={(value) => q.set({ q: value })} placeholder="Search a name, title, email or role" aria-label="Search people" />
        <Combobox variant="chip" label="Role" clearable value={holds || null} onChange={(id) => q.set({ holds: id })} options={v.roles.map((r) => ({ value: r.id, label: r.name }))} />
        <Combobox variant="chip" label="Board" clearable value={boardId || null} onChange={(id) => q.set({ board: id })} options={v.activeBoards.map((b) => ({ value: b.id, label: b.name, dot: b.color }))} />
        <FilterChip label="With permissions of their own" icon={SlidersHorizontal} active={ownOnly} onClick={() => q.set({ own: ownOnly ? null : '1' })} onClear={ownOnly ? () => q.set({ own: null }) : undefined} />
        {filters > 0 ? (
          <Button size="sm" variant="ghost" onClick={clear}>
            Clear filters
          </Button>
        ) : null}
      </Toolbar>
      {rows.length ? (
        <Card pad={false}>
          <Table>
            <THead>
              <tr>
                <Th>Person</Th>
                <Th width={228}>Role</Th>
                <Th width={206}>Boards</Th>
                <Th width={116} />
              </tr>
            </THead>
            <TBody>
              {pg.rows.map(({ m, name, role, own }) => {
                const boards = m.boardIds.map((id) => v.board(id)).filter((b) => b != null);
                return (
                  <Tr key={m.id} onClick={() => open(m.userId)} aria-label={name}>
                    <Td>
                      <div className="flex min-w-0 items-center gap-2">
                        <Who name={name} tone={v.user(m.userId)?.tone} sub={m.title || undefined} />
                        {m.userId === v.me ? <Pill tone="ink">You</Pill> : null}
                        <SignInPill signIn={signIns.of(m.userId)} left={m.status === 'deactivated'} />
                      </div>
                    </Td>
                    <Td wrap>
                      <div className="flex flex-col items-start gap-1.5">
                        {m.status === 'deactivated' ? <span className="text-ink2">{role?.name ?? 'No role'}</span> : <RoleSelect member={m} />}
                        {/* Only what stands apart is said: no mark means exactly the role. */}
                        {own ? (
                          <Pill tone="yellow" title={`${name} holds ${plural(own, 'permission')} set for them alone, apart from the role`}>
                            {own} of their own
                          </Pill>
                        ) : null}
                      </div>
                    </Td>
                    <Td wrap>
                      {boards.length ? (
                        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          {boards.slice(0, 2).map((b) => (
                            <BoardChip key={b.id} color={b.color} className="text-sm">
                              {b.name}
                            </BoardChip>
                          ))}
                          {boards.length > 2 ? <span className="text-xs text-ink3">+{boards.length - 2}</span> : null}
                        </span>
                      ) : (
                        <span className="text-ink3">—</span>
                      )}
                    </Td>
                    <Td align="right">
                      <Button size="sm" aria-label={`Manage ${name}`} onClick={() => open(m.userId)}>
                        Manage
                      </Button>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
          <Pagination {...pg.props} noun="people" />
        </Card>
      ) : (
        <EmptyState
          title={filters > 0 ? 'Nobody matches these filters' : status === 'invited' ? 'Nobody is waiting on an invitation' : status === 'deactivated' ? 'Nobody has left' : 'Nobody is here yet'}
          body={filters > 0 ? 'Take a filter off to see everyone.' : status === 'invited' ? 'Someone you add shows here until the first time they sign in.' : status === 'deactivated' ? 'People who are deactivated keep their record and can be brought back from here.' : undefined}
          action={
            filters > 0 ? (
              <Button variant="outline" onClick={clear}>
                Clear filters
              </Button>
            ) : manage && status !== 'deactivated' ? (
              <Button variant="outline" icon={UserPlus} onClick={() => setAdding(true)}>
                Add person
              </Button>
            ) : undefined
          }
        />
      )}
      {manage && adding ? (
        <InviteDialog
          onClose={() => setAdding(false)}
          onAdded={(userId) => {
            setAdding(false);
            q.set({ status: 'invited', q: null, holds: null, board: null, own: null, person: userId }, { push: true });
          }}
        />
      ) : null}
      {person ? <AccessDrawer key={person.userId} member={person} onClose={() => q.set({ person: null })} signIns={signIns} /> : null}
    </>
  );
}
