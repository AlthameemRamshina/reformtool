/**
 * What can be done to a person's seat: edit the record, change the role, add a document,
 * deactivate with a hand-over. Each dialog says beforehand what the action would refuse,
 * in the action's own words; the action still has the last word.
 */
import { useMemo, useState } from 'react';
import { useAct, useView } from '@/data';
import { addPersonDocument, deactivatePerson, openWorkFor, setPersonRole, updatePerson, type OpenWork, type PersonPatch } from '@/data/actions';
import type { Currency, ID, ISODate } from '@/domain/types';
import { fmtDate, plural } from '@/lib/dates';
import { fmtPhone, normalizePhone } from '@/lib/util';
import { Banner, Button, Combobox, DateInput, Dialog, Field, Input, MoneyInput, Select, Textarea } from '@/ui';
import { EMPLOYMENT_OPTIONS, peopleOptions, type Employment } from './common';

// ---------------------------------------------------------------- the record

const same = (a: ID[], b: ID[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * With `people.manage` every part of the record can be changed. On one's own record without
 * it, only the contact details: phone, date of birth, address and emergency contact.
 */
export function EditPersonDialog({ userId, onClose }: { userId: ID; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const m = v.member(userId);
  const u = v.user(userId);
  const full = v.can('people.manage');
  const pay = full && v.can('people.salary');
  const shifts = v.shifts.filter((s) => !s.archivedAt);
  const [name, setName] = useState(u?.name ?? '');
  const [title, setTitle] = useState(m?.title ?? '');
  const [boardIds, setBoardIds] = useState<ID[]>(m?.boardIds ?? []);
  const [desk, setDesk] = useState(m?.desk ?? '');
  const [managerId, setManagerId] = useState<ID | null>(m?.managerId ?? null);
  const [joinedOn, setJoinedOn] = useState<ISODate | ''>(m?.joinedOn ?? '');
  const [shiftId, setShiftId] = useState<ID>(m?.shiftId ?? '');
  const [code, setCode] = useState(m?.hr.employeeCode ?? '');
  const [employment, setEmployment] = useState<Employment>(m?.hr.employment ?? 'full_time');
  const [phone, setPhone] = useState(m ? fmtPhone(m.hr.phone) : '');
  const [dob, setDob] = useState<ISODate | ''>(m?.hr.dob ?? '');
  const [address, setAddress] = useState(m?.hr.address ?? '');
  const [emName, setEmName] = useState(m?.hr.emergency?.name ?? '');
  const [emRelation, setEmRelation] = useState(m?.hr.emergency?.relation ?? '');
  const [emPhone, setEmPhone] = useState(m?.hr.emergency ? fmtPhone(m.hr.emergency.phone) : '');
  const [salary, setSalary] = useState<number | null>(m?.hr.salary?.amount ?? null);
  const [currency, setCurrency] = useState<Currency>(m?.hr.salary?.currency ?? v.tenant.baseCurrency);
  const [tried, setTried] = useState(false);
  if (!m || !u) return null;

  const nameMissing = full && !name.trim();
  const titleMissing = full && !title.trim();
  const emergencyHalf = !emName.trim() && (emRelation.trim() !== '' || emPhone.trim() !== '');

  const submit = async () => {
    setTried(true);
    if (nameMissing || titleMissing || emergencyHalf || (full && !joinedOn)) return;
    const patch: PersonPatch = {};
    const hr: NonNullable<PersonPatch['hr']> = {};
    if (full) {
      if (name.trim() !== u.name) patch.name = name.trim();
      if (title.trim() !== m.title) patch.title = title.trim();
      if (!same(boardIds, m.boardIds)) patch.boardIds = boardIds;
      if ((desk.trim() || null) !== m.desk) patch.desk = desk.trim() || null;
      if (managerId !== m.managerId) patch.managerId = managerId;
      if (joinedOn && joinedOn !== m.joinedOn) patch.joinedOn = joinedOn;
      if ((shiftId || null) !== m.shiftId) patch.shiftId = shiftId || null;
      if (code.trim() !== m.hr.employeeCode) hr.employeeCode = code.trim();
      if (employment !== m.hr.employment) hr.employment = employment;
      // Pay is sent only by a role that holds it, and only when it was changed: it is never blanked by an edit to something else.
      if (pay && (salary !== (m.hr.salary?.amount ?? null) || (salary != null && currency !== m.hr.salary?.currency))) hr.salary = salary == null ? null : { amount: salary, currency };
    }
    if (normalizePhone(phone) !== m.hr.phone) hr.phone = phone.trim();
    if ((dob || null) !== m.hr.dob) hr.dob = dob || null;
    if (address.trim() !== m.hr.address) hr.address = address.trim();
    const em = emName.trim() ? { name: emName.trim(), relation: emRelation.trim(), phone: emPhone.trim() ? normalizePhone(emPhone) : '' } : null;
    if (JSON.stringify(em) !== JSON.stringify(m.hr.emergency)) hr.emergency = em;
    if (Object.keys(hr).length > 0) patch.hr = hr;
    if (Object.keys(patch).length === 0) return onClose();
    if (await run(() => updatePerson(userId, patch), 'Record saved')) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={full ? `Edit ${u.name}’s record` : 'Update my details'}
      description={full ? undefined : 'Your contact details are yours to keep up to date. Ask HR to change anything else on your record.'}
      size="lg"
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
        {full ? (
          <>
            <Field label="Full name" required error={tried && nameMissing ? 'Enter the person’s name.' : undefined}>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Job title" required error={tried && titleMissing ? 'Enter the job title.' : undefined}>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field label="Boards">
              <Combobox multiple value={boardIds} onChange={setBoardIds} options={v.activeBoards.map((b) => ({ value: b.id, label: b.name, dot: b.color }))} placeholder="No boards" />
            </Field>
            <Field label="Desk">
              <Input value={desk} onChange={(e) => setDesk(e.target.value)} placeholder="None" />
            </Field>
            <Field label="Reports to" hint="Their manager approves their leave.">
              <Combobox
                value={managerId}
                onChange={setManagerId}
                options={peopleOptions(
                  v,
                  v.activeMembers.filter((x) => x.userId !== userId),
                )}
                clearable
                searchable
                placeholder="Nobody"
              />
            </Field>
            <Field label="Joining date" required error={tried && !joinedOn ? 'Choose the joining date.' : undefined} hint="Attendance and leave count from this day.">
              <DateInput value={joinedOn} onChange={setJoinedOn} />
            </Field>
            <Field label="Shift">
              <Select value={shiftId} onChange={setShiftId} options={[{ value: '', label: 'The workspace default' }, ...shifts.map((s) => ({ value: s.id, label: s.name }))]} />
            </Field>
            <Field label="Employment">
              <Select<Employment> value={employment} onChange={setEmployment} options={EMPLOYMENT_OPTIONS} />
            </Field>
            <Field label="Employee code">
              <Input value={code} onChange={(e) => setCode(e.target.value)} />
            </Field>
            {pay ? (
              <Field label="Monthly salary" hint="Seen only by roles that hold salaries.">
                <div className="flex gap-2">
                  <MoneyInput value={salary} onChange={setSalary} currency={currency} />
                  <Select<Currency> aria-label="Salary currency" className="w-[96px]" value={currency} onChange={setCurrency} options={v.tenant.currencies.map((c) => ({ value: c, label: c }))} />
                </div>
              </Field>
            ) : (
              <div />
            )}
          </>
        ) : null}
        <Field label="Phone">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 90000 00000" inputMode="tel" />
        </Field>
        <Field label="Date of birth">
          <DateInput value={dob} onChange={setDob} max={v.today} clearable />
        </Field>
        <Field label="Address" className="col-span-2">
          <Textarea value={address} onChange={(e) => setAddress(e.target.value)} rows={2} />
        </Field>
        <Field label="Emergency contact" error={tried && emergencyHalf ? 'Enter the contact’s name, or clear the other two.' : undefined}>
          <Input value={emName} onChange={(e) => setEmName(e.target.value)} placeholder="Name" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Relation">
            <Input value={emRelation} onChange={(e) => setEmRelation(e.target.value)} placeholder="Mother" />
          </Field>
          <Field label="Their phone">
            <Input value={emPhone} onChange={(e) => setEmPhone(e.target.value)} inputMode="tel" />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- the role

export function RoleDialog({ userId, onClose }: { userId: ID; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const m = v.member(userId);
  const [roleId, setRoleId] = useState<ID>(m?.roleId ?? '');
  if (!m) return null;
  const from = v.role(m.roleId);
  const to = v.role(roleId);
  const iOwn = v.session.role.system === 'owner';
  const ownerRoles = new Set(v.roles.filter((r) => r.system === 'owner').map((r) => r.id));
  const owners = v.members.filter((x) => x.status === 'active' && ownerRoles.has(x.roleId)).length;
  const changed = roleId !== m.roleId;
  // The two things `setPersonRole` refuses, said before it is asked.
  const refusal = !changed
    ? null
    : (to?.system === 'owner' || from?.system === 'owner') && !iOwn
      ? 'Only an owner can give or take away the owner role.'
      : from?.system === 'owner' && m.status === 'active' && owners <= 1
        ? 'The workspace needs at least one owner. Make someone else an owner first.'
        : null;

  const submit = async () => {
    if (!changed) return onClose();
    if (refusal) return;
    if (await run(() => setPersonRole(userId, roleId), `${v.name(userId)} is now ${to?.name ?? 'in a new role'}`)) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Change ${v.name(userId)}’s role`}
      description="The role decides what they can see and do. It changes the moment it is saved, and they are told."
      size="sm"
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending} disabled={!!refusal}>
            Change role
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="Role" hint={to?.description || undefined}>
          <Select value={roleId} onChange={setRoleId} options={v.roles.map((r) => ({ value: r.id, label: r.id === m.roleId ? `${r.name} (now)` : r.name }))} />
        </Field>
        {refusal ? <Banner tone="warn">{refusal}</Banner> : null}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- a document

export function DocumentDialog({ userId, onClose }: { userId: ID; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const [name, setName] = useState('');
  const [kind, setKind] = useState('');
  const [url, setUrl] = useState('');
  const [tried, setTried] = useState(false);
  const badUrl = !/^https?:\/\//i.test(url.trim());

  const submit = async () => {
    setTried(true);
    if (!name.trim() || badUrl) return;
    if (await run(() => addPersonDocument(userId, { name, kind, url }), 'Document added')) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Add a document to ${userId === v.me ? 'my' : `${v.name(userId)}’s`} record`}
      description="Paste the link to where the file is kept. Nothing is uploaded here."
      size="md"
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            Add document
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <Field label="Name" required error={tried && !name.trim() ? 'Name the document.' : undefined}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Offer letter.pdf" autoFocus />
        </Field>
        <Field label="Kind" hint="Offer letter, ID proof, certificate…">
          <Input value={kind} onChange={(e) => setKind(e.target.value)} placeholder="Other" />
        </Field>
        <Field label="Link" required error={tried && badUrl ? 'Paste the full link, starting with https://' : undefined}>
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" inputMode="url" />
        </Field>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- deactivating

function workLines(w: OpenWork): string[] {
  return [w.steps > 0 ? plural(w.steps, 'open task step') : '', w.leads > 0 ? plural(w.leads, 'open lead') : '', w.followUps > 0 ? plural(w.followUps, 'follow-up') : '', w.clients > 0 ? `${plural(w.clients, 'client')} they manage` : ''].filter((x) => x !== '');
}

export function DeactivateDialog({ userId, onClose }: { userId: ID; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const m = v.member(userId);
  const name = v.name(userId);
  const first = name.split(' ')[0];
  // What they still hold, read through the action layer; null when the viewer may not ask.
  const work = useMemo(() => openWorkFor(userId), [userId, v.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const manager = m?.managerId ? v.member(m.managerId) : undefined;
  const [leftOn, setLeftOn] = useState<ISODate | ''>(v.today);
  const [to, setTo] = useState<ID | null>(manager && manager.status === 'active' ? manager.userId : null);
  const [done, setDone] = useState<{ moved: OpenWork; to: ID | null; leftOn: ISODate } | null>(null);
  const [tried, setTried] = useState(false);
  if (!m) return null;

  const lines = work ? workLines(work) : [];
  const submit = async () => {
    setTried(true);
    if (!leftOn) return;
    const res = await run(() => deactivatePerson(userId, { leftOn, handOverTo: to }));
    if (res) setDone({ moved: res.moved, to, leftOn });
  };

  if (done) {
    const moved = workLines(done.moved);
    return (
      <Dialog
        open
        onOpenChange={(o) => !o && onClose()}
        title={`${name} is deactivated`}
        size="md"
        footer={
          <Button variant="dark" onClick={onClose}>
            Done
          </Button>
        }
      >
        <div className="flex flex-col gap-3" role="status">
          <p className="text-base text-ink2">
            Last day {fmtDate(done.leftOn)}. {first} can no longer sign in; the record and history are kept.
          </p>
          <Banner tone="ok" title={moved.length > 0 ? `Moved to ${done.to ? v.name(done.to) : 'Unassigned'}` : 'Nothing needed moving'}>
            {moved.length > 0 ? `${moved.join(', ')}.` : `${first} held no open work.`}
            {done.moved.reports > 0 ? ` ${plural(done.moved.reports, 'person', 'people')} who reported to ${first} now ${done.moved.reports === 1 ? 'reports' : 'report'} to ${manager ? v.name(manager.userId) : 'nobody'}.` : ''}
          </Banner>
          <p className="text-xs text-ink3">Leave requests still waiting were cancelled, and client plans no longer name {first}, so next month’s tasks are not created for someone who has left.</p>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Deactivate ${name}`}
      description="They can no longer sign in. Nothing is deleted: the record, attendance and history stay."
      size="md"
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" loading={run.pending}>
            Deactivate
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <Banner tone={lines.length > 0 || (work?.reports ?? 0) > 0 ? 'warn' : 'neutral'} title={lines.length > 0 ? `${first} still holds work` : `${first} holds no open work`}>
          {lines.length > 0 ? `${lines.join(', ')}. It moves to whoever takes over.` : 'Nothing has to be handed over.'}
          {work && work.reports > 0 ? ` ${plural(work.reports, 'person reports', 'people report')} to ${first}; they will report to ${manager ? v.name(manager.userId) : 'nobody'}.` : ''}
        </Banner>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Last day" required error={tried && !leftOn ? 'Choose the last day.' : undefined}>
            <DateInput value={leftOn} onChange={setLeftOn} min={m.joinedOn} />
          </Field>
          <Field label="Who takes over" hint="Leave empty and the work becomes Unassigned.">
            <Combobox
              value={to}
              onChange={setTo}
              options={peopleOptions(
                v,
                v.activeMembers.filter((x) => x.userId !== userId),
              )}
              clearable
              searchable
              placeholder="Unassigned"
            />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}
