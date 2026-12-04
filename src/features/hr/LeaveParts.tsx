/**
 * The pieces of leave that more than one screen shows: a person's balances for a leave
 * year, a list of requests, and the request form.
 *
 * Days are counted with `leaveDaysIn` on the person's own calendar, balances come from
 * `leaveBalances`, what a request does to a balance from `coverOf`, and whether it may be
 * asked for at all from `requestProblem` — the same functions the action checks with.
 */
import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useAct, useView, type View } from '@/data';
import { cancelLeave, requestLeave } from '@/data/actions';
import { leaveBalances } from '@/data/select';
import { canDecideLeave } from '@/domain/access';
import { coverOf, leaveDaysIn, requestProblem, type LeaveBalance } from '@/domain/leave';
import type { ID, ISODate, LeaveRequest, LeaveType } from '@/domain/types';
import { addDays, fmtDate, parts, yearEndFor, yearStartFor } from '@/lib/dates';
import { sortBy } from '@/lib/util';
import { Banner, Button, Card, Combobox, confirm, DateInput, Dialog, EmptyState, Field, IconButton, Pill, Segmented, Select, Table, Tag, TBody, Td, Textarea, Th, THead, Tr, type PillTone } from '@/ui';
import { daysWord, num, peopleOptions, PersonLink, spanWords } from './common';

export const REQUEST_STATUS: Record<LeaveRequest['status'], { label: string; tone: PillTone }> = {
  pending: { label: 'Waiting for approval', tone: 'warn' },
  approved: { label: 'Approved', tone: 'ok' },
  declined: { label: 'Declined', tone: 'bad' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

// ---------------------------------------------------------------- the leave year

/** A date inside the leave year a `year=` filter names; today when it names this year or nothing. */
export function leaveYearDate(v: View, year: string): ISODate {
  const sm = v.tenant.settings.leaveYearStartMonth;
  if (!/^\d{4}$/.test(year)) return v.today;
  const d = `${year}-${String(sm).padStart(2, '0')}-01`;
  return yearStartFor(d, sm) === yearStartFor(v.today, sm) ? v.today : d;
}

/** ‹ Leave year 2026 › — `onChange` gets the year to put in the URL, or null for this year. */
export function YearStepper({ on, onChange }: { on: ISODate; onChange: (year: string | null) => void }) {
  const v = useView();
  const sm = v.tenant.settings.leaveYearStartMonth;
  const start = yearStartFor(on, sm);
  const end = yearEndFor(on, sm);
  const thisStart = yearStartFor(v.today, sm);
  const to = (d: ISODate) => {
    const s = yearStartFor(d, sm);
    onChange(s === thisStart ? null : String(parts(s).y));
  };
  return (
    <div className="flex flex-none items-center gap-1.5">
      <IconButton icon={ChevronLeft} label="The leave year before" size="sm" onClick={() => to(addDays(start, -1))} />
      <span className="num px-1 text-base font-semibold">
        {fmtDate(start)} – {fmtDate(end)}
      </span>
      <IconButton icon={ChevronRight} label="The leave year after" size="sm" disabled={start > thisStart} onClick={() => to(addDays(end, 1))} />
      {start !== thisStart ? (
        <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
          This year
        </Button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- balances

/** A type with no yearly allowance that is also unpaid keeps no balance: every day of it is simply lost pay. */
export function keepsBalance(type: LeaveType): boolean {
  return type.paid;
}

export function BalanceTable({ userId, on }: { userId: ID; on: ISODate }) {
  const v = useView();
  const member = v.member(userId);
  const balances = leaveBalances(v, userId, on);
  if (!member || balances.length === 0) return <EmptyState compact title="No leave types are set up" body="Leave types are added in Settings, under attendance and leave rules." />;
  const first = balances[0];
  const partYear = member.joinedOn > first.yearStart && member.joinedOn <= first.yearEnd;
  const notYet = member.joinedOn > first.yearEnd;
  const ahead = first.yearStart > v.today;
  const dash = <span className="text-ink3">—</span>;
  return (
    <Card pad={false}>
      <Table aria-label={`Leave balances for ${first.yearLabel}`}>
        <THead>
          <tr>
            <Th>Leave type</Th>
            <Th width={96} align="right">
              Entitled
            </Th>
            <Th width={116} align="right">
              Carried over
            </Th>
            <Th width={96} align="right">
              Adjusted
            </Th>
            <Th width={86} align="right">
              Taken
            </Th>
            <Th width={96} align="right">
              Waiting
            </Th>
            <Th width={86} align="right">
              Left
            </Th>
          </tr>
        </THead>
        <TBody>
          {balances.map((b) => {
            const type = v.leaveType(b.typeId);
            if (!type) return null;
            const kept = keepsBalance(type);
            return (
              <Tr key={b.typeId}>
                <Td>
                  <span className="font-semibold">{type.name}</span> <Tag>{type.code}</Tag>
                  {!type.paid ? <span className="ml-1.5 text-xs text-ink3">Unpaid</span> : type.allowance <= 0 ? <span className="ml-1.5 text-xs text-ink3">Earned as it is granted</span> : null}
                </Td>
                <Td num align="right">
                  {type.allowance > 0 ? num(b.entitled) : dash}
                </Td>
                <Td num align="right">
                  {type.carryForwardMax > 0 ? num(b.carried) : dash}
                </Td>
                <Td num align="right">
                  {b.adjusted === 0 ? dash : `${b.adjusted > 0 ? '+' : '−'}${num(Math.abs(b.adjusted))}`}
                </Td>
                <Td num align="right">
                  {num(b.taken)}
                </Td>
                <Td num align="right">
                  {b.pending > 0 ? num(b.pending) : dash}
                </Td>
                <Td num align="right">
                  {!kept ? dash : b.left < 0 ? <span className="font-semibold text-action-ink">{num(Math.abs(b.left))} over</span> : <span className="font-semibold">{num(b.left)}</span>}
                </Td>
              </Tr>
            );
          })}
        </TBody>
      </Table>
      <p className="border-t border-line px-[18px] py-2.5 text-xs text-ink3">
        Left is entitled, plus carried over and adjusted, less taken. Days still waiting for approval do not come off until they are approved.
        {notYet ? ` Joining on ${fmtDate(member.joinedOn)}, after this leave year ends, so nothing is due in it.` : partYear ? ` Joined on ${fmtDate(member.joinedOn)}, so this year’s allowance is a share for the months from then.` : ''}
        {ahead ? ' This year has not begun: what is carried over depends on what is left when the current year ends.' : ''}
      </p>
    </Card>
  );
}

// ---------------------------------------------------------------- what a request does to a balance

export interface CoverLine {
  type: LeaveType;
  bal: LeaveBalance;
  days: number;
  covered: number;
  over: number;
}

/** A request against the balance of each leave year it touches. One line, or two when it runs across the year's end. */
export function coverLines(v: View, userId: ID, req: Pick<LeaveRequest, 'from' | 'to' | 'half'>, typeId: ID): CoverLine[] {
  const type = v.leaveType(typeId);
  if (!type) return [];
  const sm = v.tenant.settings.leaveYearStartMonth;
  const isWorking = v.isWorkingFor(userId);
  const ons = yearStartFor(req.from, sm) === yearStartFor(req.to, sm) ? [req.from] : [req.from, req.to];
  const out: CoverLine[] = [];
  for (const on of ons) {
    const bal = leaveBalances(v, userId, on).find((b) => b.typeId === typeId);
    if (!bal) continue;
    const c = coverOf(req, bal, type, isWorking);
    if (c.days > 0) out.push({ type, bal, ...c });
  }
  return out;
}

export function coverSentence(l: CoverLine): string {
  if (!l.type.paid) return `${l.type.name} is unpaid: ${daysWord(l.days)} of pay will be lost.`;
  if (l.type.allowance <= 0) return `${l.type.name} ${l.bal.yearLabel}: ${num(l.bal.left)} in hand now, ${num(l.bal.left - l.days)} after this.`;
  return `${l.type.name} ${l.bal.yearLabel}: ${num(l.bal.left)} left now, ${num(l.bal.left - l.covered)} after this.`;
}

export function CoverNote({ lines }: { lines: CoverLine[] }) {
  if (lines.length === 0) return null;
  const over = lines.reduce((n, l) => n + l.over, 0);
  return (
    <div className="flex flex-col gap-1.5">
      {lines.map((l) => (
        <p key={l.bal.yearStart} className="text-sm text-ink2">
          {lines.length > 1 ? `${daysWord(l.days)} in ${l.bal.yearLabel}. ` : ''}
          {coverSentence(l)}
          {l.bal.pending > 0 ? ` ${num(l.bal.pending)} more ${l.bal.pending === 1 ? 'is' : 'are'} already waiting for approval.` : ''}
        </p>
      ))}
      {over > 0 ? (
        <Banner tone="warn">
          {daysWord(over)} {over === 1 || over === 0.5 ? 'is' : 'are'} past the balance and will be loss of pay.
        </Banner>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- a list of requests

/** May the viewer cancel this request, and what the button says. Mirrors `cancelLeave`. */
export function cancelWord(v: View, r: LeaveRequest): string | null {
  if (r.status !== 'pending' && r.status !== 'approved') return null;
  if (canDecideLeave(v.access, r.userId)) return r.status === 'pending' ? 'Withdraw' : 'Cancel leave';
  if (r.userId === v.me && (r.status === 'pending' || r.from > v.today)) return r.status === 'pending' ? 'Withdraw' : 'Cancel leave';
  return null;
}

export function RequestsTable({ requests, showPerson = false, empty }: { requests: LeaveRequest[]; showPerson?: boolean; empty: string }) {
  const v = useView();
  const run = useAct();
  if (requests.length === 0) return <EmptyState compact title={empty} />;
  const rows = sortBy(requests, { by: (r) => r.from, desc: true });
  const cancel = async (r: LeaveRequest) => {
    const mine = r.userId === v.me;
    const ok = await confirm({
      title: r.status === 'pending' ? 'Withdraw this request?' : 'Cancel this leave?',
      body: `${mine ? 'Your' : `${v.name(r.userId)}’s`} ${(v.leaveType(r.typeId)?.name ?? 'leave').toLowerCase()} for ${spanWords(r)}.${r.status === 'approved' ? ' The days go back to the balance.' : ''}`,
      confirmLabel: r.status === 'pending' ? 'Withdraw' : 'Cancel leave',
      cancelLabel: 'Keep it',
      danger: true,
    });
    if (!ok) return;
    await run(() => cancelLeave(r.id), r.status === 'pending' ? 'Request withdrawn' : 'Leave cancelled');
  };
  return (
    <Card pad={false}>
      <Table>
        <THead>
          <tr>
            {showPerson ? <Th width={220}>Person</Th> : null}
            <Th width={230}>Dates</Th>
            <Th width={150}>Type</Th>
            <Th width={70} align="right">
              Days
            </Th>
            <Th>Reason</Th>
            <Th width={190}>Status</Th>
            <Th width={128} />
          </tr>
        </THead>
        <TBody>
          {rows.map((r) => {
            const type = v.leaveType(r.typeId);
            const st = REQUEST_STATUS[r.status];
            const word = cancelWord(v, r);
            const started = r.userId === v.me && r.status === 'approved' && r.from <= v.today && r.to >= v.today && !word;
            return (
              <Tr key={r.id}>
                {showPerson ? (
                  <Td>
                    <PersonLink v={v} userId={r.userId} />
                  </Td>
                ) : null}
                <Td>{spanWords(r)}</Td>
                <Td>{type?.name ?? 'Leave'}</Td>
                <Td num align="right">
                  {num(leaveDaysIn(r, v.isWorkingFor(r.userId)))}
                </Td>
                <Td wrap>
                  <span className="text-ink2">{r.reason}</span>
                  {r.decidedBy && (r.status === 'approved' || r.status === 'declined') ? (
                    <span className="block text-xs text-ink3">
                      {r.status === 'approved' ? 'Approved' : 'Declined'} by {v.name(r.decidedBy)}
                      {r.decisionNote ? `: ${r.decisionNote}` : ''}
                    </span>
                  ) : null}
                </Td>
                <Td>
                  <Pill tone={st.tone}>{st.label}</Pill>
                </Td>
                <Td align="right">
                  {word ? (
                    <Button size="xs" onClick={() => cancel(r)} disabled={run.pending} aria-label={`${word}: ${spanWords(r)}`}>
                      {word}
                    </Button>
                  ) : started ? (
                    <span className="text-xs text-ink3" title="This leave has started. Ask whoever approved it to cancel it.">
                      Started
                    </span>
                  ) : null}
                </Td>
              </Tr>
            );
          })}
        </TBody>
      </Table>
    </Card>
  );
}

// ---------------------------------------------------------------- asking for leave

/** Who a person's request goes to: their manager, else whoever approves leave for the whole workspace. */
export function approverWords(v: View, userId: ID): string {
  const m = v.member(userId);
  const mgr = m?.managerId ? v.member(m.managerId) : undefined;
  if (mgr && mgr.status === 'active') return v.name(mgr.userId);
  return 'whoever approves leave for the workspace';
}

export function RequestLeaveDialog({ open, onOpenChange, forUserId }: { open: boolean; onOpenChange: (open: boolean) => void; forUserId?: ID }) {
  return open ? <RequestLeaveForm onOpenChange={onOpenChange} forUserId={forUserId} /> : null;
}

function RequestLeaveForm({ onOpenChange, forUserId }: { onOpenChange: (open: boolean) => void; forUserId?: ID }) {
  const v = useView();
  const run = useAct();
  const types = v.leaveTypes.filter((t) => !t.archivedAt);
  const forOthers = v.can('people.manage');
  const [userId, setUserId] = useState<ID>(forUserId ?? v.me);
  const [typeId, setTypeId] = useState<ID>(types[0]?.id ?? '');
  const [kind, setKind] = useState<'full' | 'half'>('full');
  const [from, setFrom] = useState<ISODate | ''>('');
  const [to, setTo] = useState<ISODate | ''>('');
  const [half, setHalf] = useState<'first' | 'second'>('first');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);

  const member = v.member(userId);
  const type = v.leaveType(typeId);
  const isWorking = v.isWorkingFor(userId);
  const last = kind === 'half' ? from : to || from;
  const ready = from !== '' && last !== '' && member != null;
  const req = { userId, from, to: last, half: kind === 'half' ? half : null };
  const problem = ready ? requestProblem(req, type, v.leaveRequests, isWorking, member.joinedOn) : null;
  const days = ready && !problem ? leaveDaysIn(req, isWorking) : 0;
  const lines = ready && !problem ? coverLines(v, userId, req, typeId) : [];
  const mine = userId === v.me;

  const submit = async () => {
    setTried(true);
    if (!ready || problem || !reason.trim()) return;
    const row = await run(() => requestLeave({ typeId, from: req.from, to: req.to, half: req.half, reason, userId: mine ? undefined : userId }), mine ? 'Leave requested' : `Leave requested for ${v.name(userId)}`);
    if (row) onOpenChange(false);
  };

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Request leave"
      description={`Goes to ${approverWords(v, userId)} to approve.`}
      size="md"
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending} disabled={!!problem}>
            Send request
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        {forOthers ? (
          <Field label="For" hint={mine ? undefined : 'Recorded as asked for on their behalf.'}>
            <Combobox value={userId} onChange={(id) => id && setUserId(id)} options={peopleOptions(v)} searchable />
          </Field>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Leave type" required>
            <Select value={typeId} onChange={setTypeId} options={types.map((t) => ({ value: t.id, label: t.paid ? t.name : `${t.name} (unpaid)` }))} />
          </Field>
          <Field label="How long">
            <Segmented<'full' | 'half'>
              aria-label="How long"
              value={kind}
              onChange={setKind}
              options={[
                { value: 'full', label: 'Full days' },
                { value: 'half', label: 'Half a day' },
              ]}
            />
          </Field>
        </div>
        {kind === 'full' ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="First day" required error={tried && from === '' ? 'Choose the first day.' : undefined}>
              <DateInput
                value={from}
                onChange={(d) => {
                  setFrom(d);
                  if (d && to && to < d) setTo(d);
                }}
              />
            </Field>
            <Field label="Last day" hint="Leave empty for a single day.">
              <DateInput value={to} onChange={setTo} min={from || undefined} clearable />
            </Field>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date" required error={tried && from === '' ? 'Choose the date.' : undefined}>
              <DateInput value={from} onChange={setFrom} />
            </Field>
            <Field label="Which half">
              <Segmented<'first' | 'second'>
                aria-label="Which half"
                value={half}
                onChange={setHalf}
                options={[
                  { value: 'first', label: 'First half' },
                  { value: 'second', label: 'Second half' },
                ]}
              />
            </Field>
          </div>
        )}
        {problem ? (
          <Banner tone="warn" title="This cannot be requested as it is">
            {problem}
          </Banner>
        ) : ready ? (
          <div className="flex flex-col gap-1.5 rounded-ctl border border-line bg-bg px-3 py-2.5" role="status" aria-label="What this request costs">
            <p className="text-base font-semibold">
              This takes {daysWord(days)} of working time.
            </p>
            <p className="text-xs text-ink3">Weekly offs and holidays inside the dates are not counted.</p>
            <CoverNote lines={lines} />
          </div>
        ) : null}
        <Field label="Reason" required error={tried && !reason.trim() ? 'Add a line about why.' : undefined}>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="A line for whoever approves it" />
        </Field>
      </div>
    </Dialog>
  );
}
