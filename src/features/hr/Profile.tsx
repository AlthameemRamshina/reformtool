/**
 * /hr/people/:userId — one person.
 *
 * Everyone sees the card: name, title, team, manager, who reports to them. The rest opens
 * by role: attendance where `canSeeAttendance`, leave where `canSeeLeave`, the HR record
 * where `canSeeRecord`, and salary only with `people.salary`. A part the viewer may not
 * open is not drawn as an empty box: it is left out, or says so.
 */
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ExternalLink, FilePlus2, Link2, MoreHorizontal, Pencil, Plus, ShieldCheck, Trash2, UserCheck, UserX } from 'lucide-react';
import { useAct, useNow, useView, type View } from '@/data';
import { reactivatePerson, removePersonDocument } from '@/data/actions';
import { capacityFor, loadMap, taskInfo } from '@/data/select';
import { canSeeAttendance, canSeeLeave, canSeeRecord } from '@/domain/access';
import { isMonthDay } from '@/domain/calendar';
import type { ID, ISODate, Member, MonthKey } from '@/domain/types';
import { eachDay, endOfWeek, fmtDate, fmtDuration, fmtWeekdayDate, isMonthKey, startOfWeek } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { fmtPhone, sortBy } from '@/lib/util';
import { useOpenTask } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { Avatar, Banner, Button, buttonClass, Card, CardHeader, confirm, DL, DueChip, EmptyState, IconButton, Menu, Meter, NoAccess, PageHeader, Pill, SectionLabel, Table, Tabs, TBody, Td, Th, THead, toast, Toolbar, Tr } from '@/ui';
import { PersonMonth } from './AttendanceMonth';
import { sayMonthDay } from './calendarDays';
import { EMPLOYMENT, SEAT, shiftWords, teamOf, todayWords, weeklyOffWords } from './common';
import { BalanceTable, leaveYearDate, RequestLeaveDialog, RequestsTable, YearStepper } from './LeaveParts';
import { DeactivateDialog, DocumentDialog, EditPersonDialog, RoleDialog } from './ProfileDialogs';

type ProfileTab = 'overview' | 'attendance' | 'leave' | 'work' | 'record';
type Open = null | 'edit' | 'role' | 'doc' | 'leave' | 'deactivate';

export function Profile() {
  const { userId = '' } = useParams();
  const v = useView();
  const q = useQuery();
  const now = useNow();
  const run = useAct();
  const [open, setOpen] = useState<Open>(null);
  const m = v.member(userId);
  const u = v.user(userId);

  if (!m || !u) {
    return (
      <>
        <PageHeader title="Person not found" />
        <EmptyState
          title="This person is not in the workspace"
          body="The link may be old, or it may belong to another workspace."
          action={
            <Link to="/hr/people" className={buttonClass({ variant: 'dark' })}>
              All people
            </Link>
          }
        />
      </>
    );
  }

  const mine = userId === v.me;
  const manage = v.can('people.manage');
  const seeRecord = canSeeRecord(v.access, userId);
  const seeAtt = canSeeAttendance(v.access, userId);
  const seeLeave = canSeeLeave(v.access, userId);
  const seeWork = v.can('tasks.view');
  const first = u.name.split(' ')[0];

  const allowed: Record<ProfileTab, boolean> = { overview: true, attendance: seeAtt, leave: seeLeave, work: seeWork, record: seeRecord };
  const raw = q.get('tab');
  const tab: ProfileTab = (Object.keys(allowed) as ProfileTab[]).find((t) => t === raw) ?? 'overview';
  const today = todayWords(v, m, now);
  const manager = m.managerId ? v.person(m.managerId) : null;
  const reports = sortBy(
    v.members.filter((x) => x.managerId === userId && x.status !== 'deactivated'),
    (x) => v.name(x.userId),
  );

  const reactivate = async () => {
    if (!(await confirm({ title: `Bring ${u.name} back?`, body: 'Their seat becomes active again and the last day is cleared. Work that was handed over stays where it is.', confirmLabel: 'Reactivate' }))) return;
    await run(() => reactivatePerson(userId), `${u.name} is active again`);
  };
  const copyLink = async () => {
    const url = `${window.location.origin}/sign-in`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Sign-in link copied. Send it to them again.');
    } catch {
      toast(`The sign-in address is ${url}`);
    }
  };

  const actions = manage ? (
    <>
      <Menu
        trigger={<IconButton icon={MoreHorizontal} label="More actions" />}
        width={230}
        items={[
          v.can('settings.roles') && { label: 'Change role', icon: ShieldCheck, onSelect: () => setOpen('role') },
          { label: 'Add a document', icon: FilePlus2, onSelect: () => setOpen('doc') },
          m.status !== 'deactivated' && { label: 'Request leave for them', icon: Plus, onSelect: () => setOpen('leave') },
          (m.status === 'deactivated' || !mine) && 'separator',
          m.status === 'deactivated' ? { label: 'Reactivate', icon: UserCheck, onSelect: reactivate } : !mine && { label: 'Deactivate', icon: UserX, danger: true, onSelect: () => setOpen('deactivate') },
        ]}
      />
      <Button variant="primary" icon={Pencil} onClick={() => setOpen('edit')}>
        Edit
      </Button>
    </>
  ) : mine ? (
    <Button variant="primary" icon={Pencil} onClick={() => setOpen('edit')}>
      Update my details
    </Button>
  ) : null;

  return (
    <>
      <PageHeader title={u.name} sub={m.title} actions={actions} />

      {m.status === 'invited' ? (
        <Banner
          tone="warn"
          title="Invited, has not signed in yet"
          action={
            manage ? (
              <Button size="sm" icon={Link2} onClick={copyLink}>
                Copy sign-in link
              </Button>
            ) : undefined
          }
        >
          The invitation is accepted the first time {first} signs in with {u.email}
          {seeRecord ? `; the joining date is ${fmtDate(m.joinedOn)}` : ''}. If they have lost the link, send it again.
        </Banner>
      ) : null}
      {m.status === 'deactivated' ? (
        <Banner tone="neutral" title={m.leftOn ? `Left on ${fmtDate(m.leftOn)}` : 'No longer on the team'}>
          {first} can no longer sign in. Their record, attendance and history are kept.
        </Banner>
      ) : null}

      <Card>
        <div className="flex items-start gap-4">
          <Avatar name={u.name} tone={u.tone} size={56} title="" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">{u.name}</h2>
              {m.status !== 'active' ? <Pill tone={SEAT[m.status].tone}>{m.status === 'deactivated' && m.leftOn ? `Left ${fmtDate(m.leftOn)}` : SEAT[m.status].label}</Pill> : null}
              {today ? <Pill tone={today.tone}>{today.label}</Pill> : null}
            </div>
            <div className="text-base text-ink2">{m.title}</div>
            <DL
              className="mt-3"
              cols={3}
              items={[
                { label: 'Team', value: teamOf(v, m) || 'No team' },
                { label: 'Role', value: v.role(m.roleId)?.name ?? 'No role' },
                {
                  label: 'Reports to',
                  value: manager ? (
                    <Link to={`/hr/people/${manager.id}`} className="font-medium text-ink underline-offset-2 hover:underline">
                      {manager.name}
                    </Link>
                  ) : (
                    'Nobody'
                  ),
                },
                { label: 'Work email', value: u.email },
                {
                  label: reports.length === 1 ? '1 person reports to them' : `${reports.length} people report to them`,
                  wide: true,
                  value:
                    reports.length === 0 ? (
                      'Nobody'
                    ) : (
                      <span className="flex flex-wrap gap-x-3 gap-y-1">
                        {reports.map((r) => (
                          <Link key={r.userId} to={`/hr/people/${r.userId}`} className="font-medium text-ink underline-offset-2 hover:underline">
                            {v.name(r.userId)}
                          </Link>
                        ))}
                      </span>
                    ),
                },
              ]}
            />
          </div>
        </div>
      </Card>

      <Tabs<ProfileTab>
        aria-label={`${u.name}’s pages`}
        value={tab}
        onChange={(t) => q.set({ tab: t === 'overview' ? null : t, month: null, year: null })}
        tabs={[
          { value: 'overview', label: 'Overview' },
          ...(seeAtt ? [{ value: 'attendance' as const, label: 'Attendance' }] : []),
          ...(seeLeave ? [{ value: 'leave' as const, label: 'Leave' }] : []),
          ...(seeWork ? [{ value: 'work' as const, label: 'Work' }] : []),
          ...(seeRecord ? [{ value: 'record' as const, label: 'Record' }] : []),
        ]}
      />

      {!allowed[tab] ? (
        <NoAccess what={tab === 'attendance' ? `${first}’s attendance` : tab === 'leave' ? `${first}’s leave` : tab === 'record' ? `${first}’s record` : 'this part of the page'} body="Your role shows you your own, and your team’s if you manage one." />
      ) : tab === 'attendance' ? (
        <AttendanceTab userId={userId} />
      ) : tab === 'leave' ? (
        <LeaveTab userId={userId} />
      ) : tab === 'work' ? (
        <WorkTab m={m} />
      ) : tab === 'record' ? (
        <RecordTab m={m} onAddDocument={() => setOpen('doc')} />
      ) : (
        <Overview m={m} />
      )}

      {open === 'edit' ? <EditPersonDialog userId={userId} onClose={() => setOpen(null)} /> : null}
      {open === 'role' ? <RoleDialog userId={userId} onClose={() => setOpen(null)} /> : null}
      {open === 'doc' ? <DocumentDialog userId={userId} onClose={() => setOpen(null)} /> : null}
      {open === 'deactivate' ? <DeactivateDialog userId={userId} onClose={() => setOpen(null)} /> : null}
      <RequestLeaveDialog open={open === 'leave'} onOpenChange={(o) => !o && setOpen(null)} forUserId={userId} />
    </>
  );
}

// ---------------------------------------------------------------- overview

/** The next run of days a person is away, from approved leave. Open to everyone; the reason is not. */
function nextAway(v: View, userId: ID): { from: ISODate; to: ISODate } | null {
  const map = v.away.get(userId);
  if (!map) return null;
  const days = [...map.keys()].filter((d) => d >= v.today).sort();
  if (days.length === 0) return null;
  const working = v.isWorkingFor(userId);
  let to = days[0];
  for (let i = 1; i < days.length; i++) {
    // Still the same absence if only weekly offs and holidays lie between.
    if (eachDay(to, days[i]).slice(1, -1).some(working)) break;
    to = days[i];
  }
  return { from: days[0], to };
}

function Overview({ m }: { m: Member }) {
  const v = useView();
  const seeRecord = canSeeRecord(v.access, m.userId);
  const away = m.status === 'active' ? nextAway(v, m.userId) : null;
  const boards = m.boardIds.map((id) => v.board(id)).filter((b) => b != null);
  return (
    <div className="grid grid-cols-2 gap-4">
      <Card>
        <CardHeader title="On the team" />
        <DL
          cols={1}
          className="mt-3"
          items={[
            { label: 'Boards', value: boards.length ? boards.map((b) => b.name).join(', ') : 'None' },
            m.desk ? { label: 'Desk', value: m.desk } : null,
            seeRecord && { label: m.status === 'invited' ? 'Joins' : 'Joined', value: fmtDate(m.joinedOn) },
            seeRecord && { label: 'Employment', value: EMPLOYMENT[m.hr.employment] },
            seeRecord && { label: 'Shift', value: shiftWords(v.shiftOf(m.userId)) },
          ]}
        />
      </Card>
      <Card>
        <CardHeader title="Away" sub="Approved leave, so work can be planned around it" />
        <p className="mt-3 text-base text-ink2">
          {m.status !== 'active'
            ? 'Not on the team at the moment.'
            : away
              ? away.from <= v.today
                ? `Away now, back after ${fmtDate(away.to)}.`
                : `Next away ${away.from === away.to ? `on ${fmtDate(away.from)}` : `from ${fmtDate(away.from)} to ${fmtDate(away.to)}`}.`
              : 'No approved leave coming up.'}
        </p>
        {!canSeeLeave(v.access, m.userId) ? <p className="mt-1 text-xs text-ink3">The type of leave and the reason are not visible to your role.</p> : null}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- attendance, leave

function AttendanceTab({ userId }: { userId: ID }) {
  const v = useView();
  const q = useQuery();
  const raw = q.get('month');
  const month: MonthKey = isMonthKey(raw) ? raw : v.month;
  return <PersonMonth userId={userId} month={month} onMonth={(mo) => q.set({ month: mo === v.month ? null : mo })} />;
}

function LeaveTab({ userId }: { userId: ID }) {
  const v = useView();
  const q = useQuery();
  const on = leaveYearDate(v, q.get('year'));
  const requests = v.leaveRequests.filter((r) => r.userId === userId);
  return (
    <>
      <Toolbar>
        <YearStepper on={on} onChange={(year) => q.set({ year })} />
      </Toolbar>
      <BalanceTable userId={userId} on={on} />
      <SectionLabel>Requests</SectionLabel>
      <RequestsTable requests={requests} empty="No leave has been asked for" />
    </>
  );
}

// ---------------------------------------------------------------- work

const CAP_WORDS: Record<string, string> = { off: 'Weekly off', holiday: 'Holiday', leave: 'On leave', half_leave: 'Half-day leave', not_here: 'Not on the team' };

function WorkTab({ m }: { m: Member }) {
  const v = useView();
  const openTask = useOpenTask();
  const first = v.name(m.userId).split(' ')[0];
  const tasks = sortBy(
    v.tasks.filter((t) => !t.completedAt && !t.cancelledAt && t.steps.some((s) => s.userId === m.userId && !s.doneAt)),
    (t) => t.dueOn,
  ).map((t) => taskInfo(v, t));
  const from = startOfWeek(v.today);
  const to = endOfWeek(v.today);
  const load = loadMap(v, m.userId, from, to);
  const days = eachDay(from, to).map((d) => ({ d, cap: capacityFor(v, m, d), load: load.get(d)?.minutes ?? 0 }));
  const weekLoad = days.reduce((n, x) => n + x.load, 0);
  const weekCap = days.reduce((n, x) => n + x.cap.minutes, 0);
  const everything = v.scope('tasks.view') === 'all';

  return (
    <div className="grid grid-cols-[1fr_340px] items-start gap-4">
      <div className="flex min-w-0 flex-col gap-3">
        {tasks.length === 0 ? (
          <EmptyState compact title={`Nothing open with ${first}`} body={everything ? 'No open task has a step waiting on them.' : 'None of the work you can see has a step waiting on them.'} />
        ) : (
          <Card pad={false}>
            <Table>
              <THead>
                <tr>
                  <Th>Task</Th>
                  <Th width={150}>Board</Th>
                  <Th width={150}>With</Th>
                  <Th width={120}>Due</Th>
                </tr>
              </THead>
              <TBody>
                {tasks.map((i) => (
                  <Tr key={i.task.id} onClick={() => openTask(i.task.id)}>
                    <Td>
                      <span className="block truncate font-semibold">{i.task.title}</span>
                      <span className="block truncate text-xs text-ink3">{i.client?.name ?? 'No client'}</span>
                    </Td>
                    <Td>{i.board?.name ?? ''}</Td>
                    <Td>{i.responsible?.id === m.userId ? <Pill tone="info">In their hands</Pill> : <span className="text-ink2">{i.responsible?.name ?? i.stage?.name ?? ''}</span>}</Td>
                    <Td>
                      <DueChip tone={i.due.tone}>{i.due.label}</DueChip>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </Card>
        )}
        {!everything ? <p className="text-xs text-ink3">Only the work your role lets you see is listed and counted here.</p> : null}
      </div>
      <Card>
        <CardHeader title="Load this week" sub={weekCap > 0 ? `${fmtDuration(weekLoad)} booked of ${fmtDuration(weekCap)}` : 'No working time this week'} />
        <ul className="mt-3 flex flex-col gap-2.5">
          {days.map((x) => (
            <li key={x.d} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className={x.d === v.today ? 'font-semibold text-focus' : 'font-medium text-ink'}>
                  {fmtWeekdayDate(x.d)}
                  {x.d === v.today ? ' · today' : ''}
                </span>
                <span className="num text-xs text-ink2">{x.cap.minutes > 0 ? `${fmtDuration(x.load)} of ${fmtDuration(x.cap.minutes)}${x.cap.reason === 'half_leave' ? ' (half-day leave)' : ''}` : `${CAP_WORDS[x.cap.reason] ?? 'No working time'}${x.load > 0 ? ` · ${fmtDuration(x.load)} booked` : ''}`}</span>
              </div>
              {x.cap.minutes > 0 ? (
                <div className="flex">
                  <Meter value={x.load} max={x.cap.minutes} label={`${first}’s load on ${fmtWeekdayDate(x.d)}`} thin />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- the HR record

function RecordTab({ m, onAddDocument }: { m: Member; onAddDocument: () => void }) {
  const v = useView();
  const run = useAct();
  const manage = v.can('people.manage');
  const mine = m.userId === v.me;
  const shift = v.shiftOf(m.userId);
  const none = <span className="text-ink3">Not on record</span>;
  const e = m.hr.emergency;

  const removeDoc = async (id: ID, name: string) => {
    if (!(await confirm({ title: `Remove ${name}?`, body: 'The link is taken off the record. The file itself is not touched.', confirmLabel: 'Remove', danger: true }))) return;
    await run(() => removePersonDocument(m.userId, id), 'Document removed');
  };

  return (
    <div className="grid grid-cols-[1fr_380px] items-start gap-4">
      <Card>
        <CardHeader title="Record" sub={mine && !manage ? 'You keep your contact details up to date; the rest is HR’s to change.' : undefined} />
        <DL
          className="mt-3"
          cols={2}
          items={[
            { label: 'Employee code', value: m.hr.employeeCode || none },
            { label: 'Employment', value: EMPLOYMENT[m.hr.employment] },
            { label: m.status === 'invited' ? 'Joining date' : 'Joined', value: fmtDate(m.joinedOn) },
            m.leftOn ? { label: 'Last day', value: fmtDate(m.leftOn) } : null,
            { label: 'Shift', value: shiftWords(shift), wide: true },
            shift ? { label: 'Weekly off', value: weeklyOffWords(shift) } : null,
            { label: 'Phone', value: m.hr.phone ? fmtPhone(m.hr.phone) : none },
            // A birthday can be on record without a year: then that is what there is to show.
            m.hr.dob || !isMonthDay(m.hr.birthday) ? { label: 'Date of birth', value: m.hr.dob ? fmtDate(m.hr.dob) : none } : { label: 'Birthday', value: sayMonthDay(m.hr.birthday) },
            { label: 'Address', value: m.hr.address || none, wide: true },
            { label: 'Emergency contact', value: e ? `${e.name}${e.relation ? ` (${e.relation})` : ''}${e.phone ? ` · ${fmtPhone(e.phone)}` : ''}` : none, wide: true },
            // Pay is drawn only for a role that holds it; for anyone else the row does not exist.
            v.can('people.salary') ? { label: 'Monthly salary', value: m.hr.salary ? fmtMoney(m.hr.salary.amount, m.hr.salary.currency) : <span className="text-ink3">Not set</span> } : null,
          ]}
        />
      </Card>
      <Card pad={false}>
        <CardHeader
          className="px-[18px] pt-[18px]"
          title="Documents"
          sub="Links to where the files are kept"
          action={
            manage || mine ? (
              <Button size="sm" icon={Plus} onClick={onAddDocument}>
                Add
              </Button>
            ) : undefined
          }
        />
        {m.hr.documents.length === 0 ? (
          <EmptyState compact title="No documents on this record" body="Add a link to the offer letter, an ID proof or a certificate." />
        ) : (
          <ul className="mt-2 flex flex-col divide-y divide-line border-t border-line">
            {m.hr.documents.map((d) => (
              <li key={d.id} className="flex items-center gap-2 px-[18px] py-2.5">
                <span className="min-w-0 flex-1">
                  <a href={d.url} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-full items-center gap-1.5 truncate text-base font-semibold text-ink hover:underline">
                    {d.name}
                    <ExternalLink size={12} className="flex-none text-ink3" aria-hidden="true" />
                  </a>
                  <span className="block truncate text-xs text-ink3">
                    {d.kind} · added {fmtDate(d.addedOn)}
                  </span>
                </span>
                {manage ? <IconButton icon={Trash2} label={`Remove ${d.name}`} variant="ghost" size="sm" onClick={() => removeDoc(d.id, d.name)} disabled={run.pending} /> : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
