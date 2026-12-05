/**
 * /hr/people — the directory.
 *
 * Names, titles, teams and managers are open to every member, and so is who is on leave
 * today. Employment, joining dates and the invited / left lists need `people.view` beyond
 * one's own record, and are filled in only on records the viewer may open. Adding a person
 * and the export need `people.manage`.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, UserPlus } from 'lucide-react';
import { isRemote, useAct, useNow, useView, type View } from '@/data';
import { invitePerson } from '@/data/actions';
import { canSeeRecord } from '@/domain/access';
import { adminBeyond } from '@/domain/permissions';
import type { ID, ISODate, Member } from '@/domain/types';
import { fmtDate } from '@/lib/dates';
import { matches } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { Button, Card, Combobox, DateInput, Dialog, EmptyState, Field, Input, PageHeader, Pagination, Pill, SearchInput, Segmented, Select, Spacer, Table, TBody, Td, Th, THead, Toolbar, Tr, usePaged, useSort, Who } from '@/ui';
import { EMPLOYMENT, EMPLOYMENT_OPTIONS, exportCsv, inTeam, peopleOptions, resolveTeam, SEAT, teamOf, teamOptions, todayWords, type CsvRow, type Employment, type TodayWords } from './common';

type SeatStatus = Member['status'];

interface Row {
  m: Member;
  name: string;
  email: string;
  team: string;
  role: string;
  manager: string;
  today: TodayWords | null;
  /** May the viewer open this person's HR record. */
  open: boolean;
}

/** The roles this person may put a new person in: not the owner role unless they are one, and none that runs more of the workspace than their own. */
export function grantableRoles(v: View) {
  return v.roles.filter((r) => (r.system !== 'owner' || v.session.role.system === 'owner') && !adminBeyond(v.session.role, r));
}

export function People() {
  const v = useView();
  const q = useQuery();
  const now = useNow();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const scope = v.scope('people.view');
  const wide = scope === 'team' || scope === 'all';
  const manage = v.can('people.manage');
  const canExport = manage && v.can('data.export');

  const rawStatus = q.get('status');
  const status: SeatStatus = wide && (rawStatus === 'invited' || rawStatus === 'deactivated') ? rawStatus : 'active';
  const team = resolveTeam(v, q.get('team'));
  const roleId = q.get('role');
  const search = q.get('q');

  const all = useMemo<Row[]>(
    () =>
      v.members.map((m) => ({
        m,
        name: v.name(m.userId),
        email: v.user(m.userId)?.email ?? '',
        team: teamOf(v, m),
        role: v.role(m.roleId)?.name ?? '',
        manager: m.managerId ? v.name(m.managerId) : '',
        today: todayWords(v, m, now),
        open: canSeeRecord(v.access, m.userId),
      })),
    [v, now],
  );
  const filtered = all.filter((r) => inTeam(r.m, team) && (!roleId || r.m.roleId === roleId) && (matches(r.name, search) || matches(r.m.title, search) || matches(r.email, search)));
  const count = (s: SeatStatus) => filtered.filter((r) => r.m.status === s).length;
  const rows = filtered.filter((r) => r.m.status === status);
  const { sorted, sort, onSort } = useSort(
    rows,
    { name: (r) => r.name, team: (r) => r.team, role: (r) => r.role, manager: (r) => r.manager, today: (r) => r.today?.label, employment: (r) => (r.open ? EMPLOYMENT[r.m.hr.employment] : null), joined: (r) => (r.open ? r.m.joinedOn : null), left: (r) => r.m.leftOn },
    { key: 'name', dir: 'asc' },
  );
  const pg = usePaged(sorted, 50);

  const active = all.filter((r) => r.m.status === 'active');
  const away = active.filter((r) => r.today?.kind === 'away').length;
  const filters = q.activeCount(['status']);

  const doExport = () => {
    const salary = v.can('people.salary');
    const cols = ['Name', 'Email', 'Job title', 'Role', 'Team', 'Manager', 'Status', 'Employee code', 'Employment', 'Joined', 'Last day', 'Phone', ...(salary ? ['Monthly salary', 'Currency'] : [])];
    const out: CsvRow[] = sorted.map((r) => ({
      Name: r.name,
      Email: r.email,
      'Job title': r.m.title,
      Role: r.role,
      Team: r.team,
      Manager: r.manager,
      Status: SEAT[r.m.status].label,
      'Employee code': r.m.hr.employeeCode,
      Employment: r.open ? EMPLOYMENT[r.m.hr.employment] : '',
      Joined: r.open ? r.m.joinedOn : '',
      'Last day': r.m.leftOn ?? '',
      Phone: r.open ? r.m.hr.phone : '',
      ...(salary ? { 'Monthly salary': r.m.hr.salary?.amount ?? '', Currency: r.m.hr.salary?.currency ?? '' } : {}),
    }));
    exportCsv(`people-${status}-${v.today}`, out, cols);
  };

  const hidden = (
    <span className="text-ink3" title="Not visible to your role">
      —
    </span>
  );

  return (
    <>
      <PageHeader
        title="People"
        sub={`${active.length} ${active.length === 1 ? 'person' : 'people'}${away > 0 ? ` · ${away} on leave today` : ''}`}
        actions={
          <>
            {canExport ? (
              <Button icon={Download} onClick={doExport} disabled={sorted.length === 0}>
                Export CSV
              </Button>
            ) : null}
            {manage ? (
              <Button variant="primary" icon={UserPlus} onClick={() => setAdding(true)}>
                Add a person
              </Button>
            ) : null}
          </>
        }
      />
      {wide ? (
        <Segmented<SeatStatus>
          aria-label="Status"
          value={status}
          onChange={(s) => q.set({ status: s === 'active' ? null : s })}
          options={[
            { value: 'active', label: 'Active', count: count('active') },
            { value: 'invited', label: 'Invited', count: count('invited') },
            { value: 'deactivated', label: 'Left', count: count('deactivated') },
          ]}
        />
      ) : null}
      <Toolbar>
        <SearchInput value={search} onChange={(t) => q.set({ q: t })} placeholder="Search name, title or email" />
        <Combobox variant="chip" label="Team" value={team || null} onChange={(t) => q.set({ team: t })} options={teamOptions(v)} clearable />
        <Combobox variant="chip" label="Role" value={roleId || null} onChange={(r) => q.set({ role: r })} options={v.roles.map((r) => ({ value: r.id, label: r.name }))} clearable />
        {filters > 0 ? (
          <Button size="sm" variant="ghost" onClick={() => q.clear(['status'])}>
            Clear filters
          </Button>
        ) : null}
        <Spacer />
      </Toolbar>
      {sorted.length === 0 ? (
        <EmptyState
          title={filters > 0 ? 'Nobody matches these filters' : status === 'invited' ? 'Nobody is waiting on an invitation' : status === 'deactivated' ? 'Nobody has left' : 'Nobody is here yet'}
          body={filters > 0 ? 'Take a filter off to see everyone.' : status === 'invited' ? 'Someone you add shows here until the first time they sign in.' : status === 'deactivated' ? 'People who are deactivated keep their record and history here.' : undefined}
          action={
            filters > 0 ? (
              <Button variant="outline" onClick={() => q.clear(['status'])}>
                Clear filters
              </Button>
            ) : manage && status !== 'deactivated' ? (
              <Button variant="outline" icon={UserPlus} onClick={() => setAdding(true)}>
                Add a person
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card pad={false}>
          <Table>
            <THead>
              <tr>
                <Th sortKey="name" sort={sort} onSort={onSort}>
                  Person
                </Th>
                <Th sortKey="team" sort={sort} onSort={onSort} width={170}>
                  Team
                </Th>
                <Th sortKey="role" sort={sort} onSort={onSort} width={150}>
                  Role
                </Th>
                <Th sortKey="manager" sort={sort} onSort={onSort} width={160}>
                  Reports to
                </Th>
                {status === 'active' ? (
                  <Th sortKey="today" sort={sort} onSort={onSort} width={220}>
                    Today
                  </Th>
                ) : null}
                {wide ? (
                  <Th sortKey="employment" sort={sort} onSort={onSort} width={110}>
                    Employment
                  </Th>
                ) : null}
                {wide ? (
                  <Th sortKey="joined" sort={sort} onSort={onSort} width={120}>
                    {status === 'invited' ? 'Joins' : 'Joined'}
                  </Th>
                ) : null}
                {wide && status === 'deactivated' ? (
                  <Th sortKey="left" sort={sort} onSort={onSort} width={120}>
                    Last day
                  </Th>
                ) : null}
              </tr>
            </THead>
            <TBody>
              {pg.rows.map((r) => (
                <Tr key={r.m.userId} onClick={() => navigate(`/hr/people/${r.m.userId}`)} aria-label={r.name}>
                  <Td>
                    <Who name={r.name} tone={v.user(r.m.userId)?.tone} sub={r.m.title} />
                  </Td>
                  <Td>{r.team || <span className="text-ink3">—</span>}</Td>
                  <Td>{r.role}</Td>
                  <Td>{r.manager || <span className="text-ink3">—</span>}</Td>
                  {status === 'active' ? <Td>{r.today ? <Pill tone={r.today.tone}>{r.today.label}</Pill> : null}</Td> : null}
                  {wide ? <Td>{r.open ? EMPLOYMENT[r.m.hr.employment] : hidden}</Td> : null}
                  {wide ? (
                    <Td num>
                      {r.open ? fmtDate(r.m.joinedOn) : hidden}
                      {status === 'invited' && r.open ? <span className="block text-xs text-ink3">Has not signed in yet</span> : null}
                    </Td>
                  ) : null}
                  {wide && status === 'deactivated' ? <Td num>{r.m.leftOn ? fmtDate(r.m.leftOn) : hidden}</Td> : null}
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination {...pg.props} noun="people" />
        </Card>
      )}
      {manage && adding ? <InviteDialog onClose={() => setAdding(false)} /> : null}
    </>
  );
}

// ---------------------------------------------------------------- adding a person

/**
 * Add a person: used here and from Settings → People and access. `onAdded` says where to go
 * once they are in; without it the new person's record is opened.
 */
export function InviteDialog({ onClose, onAdded }: { onClose: () => void; onAdded?: (userId: ID) => void }) {
  const v = useView();
  const run = useAct();
  const navigate = useNavigate();
  const roles = grantableRoles(v);
  const owner = v.session.role.system === 'owner';
  const shifts = v.shifts.filter((s) => !s.archivedAt);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState<ID>('');
  const [title, setTitle] = useState('');
  const [boardIds, setBoardIds] = useState<ID[]>([]);
  const [desk, setDesk] = useState('');
  const [managerId, setManagerId] = useState<ID | null>(null);
  const [joinedOn, setJoinedOn] = useState<ISODate | ''>(v.today);
  const [shiftId, setShiftId] = useState<ID>(shifts.find((s) => s.isDefault)?.id ?? shifts[0]?.id ?? '');
  const [employment, setEmployment] = useState<Employment>('full_time');
  const [tried, setTried] = useState(false);

  // Someone already here is caught as the address is typed, in the words the action would refuse with.
  const known = v.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
  const seat = known ? v.member(known.id) : undefined;
  const taken = seat ? (seat.status === 'deactivated' ? `${known!.name} was here before. Reactivate them instead.` : `${known!.name} is already in this workspace.`) : '';
  const role = v.role(roleId);

  const missing = {
    name: !name.trim() ? 'Enter the person’s name.' : '',
    email: !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? 'Enter a valid email address.' : taken,
    role: !roleId ? 'Choose a role.' : '',
    title: !title.trim() ? 'Enter the job title.' : '',
    joinedOn: !joinedOn ? 'Choose the joining date.' : '',
  };
  const err = (k: keyof typeof missing) => ((tried || (k === 'email' && taken)) && missing[k] ? missing[k] : undefined);

  const submit = async () => {
    setTried(true);
    if (Object.values(missing).some(Boolean) || !joinedOn) return;
    const res = await run(
      () => invitePerson({ name, email, roleId, title, boardIds, desk: desk.trim() || null, managerId, joinedOn, shiftId: shiftId || null, employment }),
      (r) => `${r.user.name} is invited. The invitation is accepted the first time they sign in.`,
    );
    if (res) {
      if (onAdded) return onAdded(res.user.id);
      onClose();
      navigate(`/hr/people/${res.user.id}`);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Add a person"
      description={
        isRemote()
          ? 'They get a seat as invited. It becomes active the first time they sign in with this email. Nothing is emailed: an owner sets their first password from Settings → People (Manage, then Set password) and tells them.'
          : 'They get a seat as invited. It becomes active the first time they sign in with this email.'
      }
      size="lg"
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            Send invitation
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
        <Field label="Full name" required error={err('name')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Work email" required error={err('email')}>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@agency.com" />
        </Field>
        <Field label="Role" required error={err('role')} hint={role?.description || (owner ? 'The role decides what they can see and do. Everyone in a role shares what it allows.' : 'Only an owner can make someone an owner, so that role is not offered.')}>
          <Select value={roleId} onChange={setRoleId} placeholder="Choose a role" options={roles.map((r) => ({ value: r.id, label: r.name }))} />
        </Field>
        <Field label="Job title" required error={err('title')}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Designer" />
        </Field>
        <Field label="Boards" hint="The boards they work on. Their team’s work is what is on these.">
          <Combobox multiple value={boardIds} onChange={setBoardIds} options={v.activeBoards.map((b) => ({ value: b.id, label: b.name, dot: b.color }))} placeholder="No boards" />
        </Field>
        <Field label="Desk" hint="For someone not on a board: Sales, Accounts, HR.">
          <Input value={desk} onChange={(e) => setDesk(e.target.value)} placeholder="None" />
        </Field>
        <Field label="Reports to" hint="Their manager approves their leave.">
          <Combobox value={managerId} onChange={setManagerId} options={peopleOptions(v)} clearable searchable placeholder="Nobody" />
        </Field>
        <Field label="Joining date" required error={err('joinedOn')} hint="Attendance and leave count from this day.">
          <DateInput value={joinedOn} onChange={setJoinedOn} />
        </Field>
        <Field label="Shift">
          <Select value={shiftId} onChange={setShiftId} options={shifts.map((s) => ({ value: s.id, label: s.isDefault ? `${s.name} (default)` : s.name }))} />
        </Field>
        <Field label="Employment">
          <Select<Employment> value={employment} onChange={setEmployment} options={EMPLOYMENT_OPTIONS} />
        </Field>
      </div>
    </Dialog>
  );
}
