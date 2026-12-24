/**
 * Asking for a day of attendance to be put right, and answering those requests.
 *
 * A person cannot correct their own attendance: they ask (`requestCorrection`), with the times
 * the day should have and what happened. Whoever corrects attendance approves it, which writes
 * those times onto the day as a correction with the old ones kept, or declines it with a reason.
 */
import { useMemo, useState } from 'react';
import { useAct, useNow, useView } from '@/data';
import { cancelCorrection, decideCorrection, requestCorrection } from '@/data/actions';
import { attendanceDays } from '@/data/select';
import type { Correction, ISODate } from '@/domain/types';
import { fmtDate, fmtTime, fmtWeekdayDate } from '@/lib/dates';
import { sortBy } from '@/lib/util';
import { fmtStamp } from '@/lib/when';
import { Banner, Button, Card, CardHeader, DateInput, Dialog, EmptyState, Field, Pill, promptText, Segmented, Table, TBody, Td, Textarea, Th, THead, TimeInput, Tr, Who, type PillTone } from '@/ui';

const STATUS: Record<Correction['status'], { label: string; tone: PillTone }> = {
  pending: { label: 'Waiting', tone: 'warn' },
  approved: { label: 'Approved', tone: 'ok' },
  declined: { label: 'Declined', tone: 'bad' },
  cancelled: { label: 'Taken back', tone: 'neutral' },
};

/** "9:30 AM to 6:30 PM, at the office" */
export function askedWords(r: Pick<Correction, 'inTime' | 'outTime' | 'mode'>): string {
  return `${fmtTime(r.inTime)} to ${r.outTime ? fmtTime(r.outTime) : 'no check-out'}, ${r.mode === 'home' ? 'from home' : 'at the office'}`;
}

/** May the viewer answer this request: they correct attendance, and it is not their own unless they own the workspace. */
function mayDecide(v: ReturnType<typeof useView>, r: Correction): boolean {
  return v.can('attendance.manage') && (r.userId !== v.me || v.session.role.system === 'owner');
}

// ---------------------------------------------------------------- asking

/** The form itself: the day, where, the times, and what happened. `date` fixes the day. */
export function CorrectionForm({ date: fixed, onDone, onCancel }: { date?: ISODate; onDone: () => void; onCancel: () => void }) {
  const v = useView();
  const now = useNow();
  const run = useAct();
  const [date, setDate] = useState<ISODate | ''>(fixed ?? v.today);
  const day = date ? attendanceDays(v, v.me, date, date, now)[0] : undefined;
  const rec = date ? v.attendance.find((a) => a.userId === v.me && a.date === date) : undefined;
  const [mode, setMode] = useState<'office' | 'home'>(rec?.mode ?? 'office');
  const [inTime, setInTime] = useState(day?.inTime ?? day?.shift?.start ?? '');
  const [outTime, setOutTime] = useState(day?.outTime ?? day?.shift?.end ?? '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  // Another day starts from what that day holds.
  const pick = (d: ISODate | '') => {
    setDate(d);
    if (!d) return;
    const other = attendanceDays(v, v.me, d, d, now)[0];
    setMode(v.attendance.find((a) => a.userId === v.me && a.date === d)?.mode ?? 'office');
    setInTime(other?.inTime ?? other?.shift?.start ?? '');
    setOutTime(other?.outTime ?? other?.shift?.end ?? '');
  };
  const send = async () => {
    if (!date) return setError('Choose the day.');
    if (!inTime) return setError('Enter the check-in time.');
    if (!reason.trim()) return setError('Say what happened on that day.');
    setError('');
    if (await run(() => requestCorrection({ date, mode, inTime, outTime: outTime || null, reason }), 'Sent. You are told when it is answered.')) onDone();
  };

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {fixed ? null : (
        <Field label="Which day" required hint={day?.inTime ? `Recorded now: in at ${fmtTime(day.inTime)}${day.outTime ? `, out at ${fmtTime(day.outTime)}` : ', no check-out'}.` : date ? 'Nothing is recorded for this day.' : undefined}>
          <DateInput value={date} onChange={pick} max={v.today} />
        </Field>
      )}
      <Segmented<'office' | 'home'>
        aria-label="Where you worked"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'office', label: 'At the office' },
          { value: 'home', label: 'From home' },
        ]}
      />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Check-in time" required>
          <TimeInput value={inTime} onChange={setInTime} />
        </Field>
        <Field label="Check-out time" hint="Leave empty if you had not left yet.">
          <TimeInput value={outTime} onChange={setOutTime} />
        </Field>
      </div>
      <Field label="What happened" required error={error || undefined}>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Forgot to check out; left at 6:30 after the shoot" />
      </Field>
      <p className="text-xs text-ink3">Nothing changes until whoever looks after attendance approves it. They see the times recorded now beside the ones you ask for.</p>
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="dark" loading={run.pending}>
          Ask for the correction
        </Button>
      </div>
    </form>
  );
}

export function RequestCorrectionDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Ask for a correction" description="For a day your attendance is wrong: a check-out you forgot, a wrong time, a day you were in and nothing was marked." size="md">
      {open ? <CorrectionForm onDone={() => onOpenChange(false)} onCancel={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}

// ---------------------------------------------------------------- one day's request, inside the day's dialog

/** What has been asked about one person's one day, with the answer or the way to give it. */
export function DayCorrection({ userId, date }: { userId: string; date: ISODate }) {
  const v = useView();
  const now = useNow();
  const run = useAct();
  const [asking, setAsking] = useState(false);
  const list = sortBy(
    v.corrections.filter((r) => r.userId === userId && r.date === date),
    { by: (r) => r.createdAt, desc: true },
  );
  const pending = list.find((r) => r.status === 'pending');
  const last = list.find((r) => r.status === 'approved' || r.status === 'declined');
  const own = userId === v.me;
  const mayAsk = own && !pending && date <= v.today && !(v.can('attendance.manage') && v.session.role.system === 'owner');

  const decline = async (r: Correction) => {
    const why = await promptText({ title: 'Decline this correction', label: 'Why', body: `${v.name(r.userId)} is told what you write.`, required: true, multiline: true, confirmLabel: 'Decline', danger: true });
    if (why != null) await run(() => decideCorrection(r.id, 'declined', why), 'Declined');
  };

  return (
    <>
      {pending ? (
        <Banner
          tone="warn"
          title={own ? 'You asked for this day to be corrected' : `${v.name(userId)} asked for this day to be corrected`}
          action={
            mayDecide(v, pending) ? (
              <span className="flex gap-1.5">
                <Button size="sm" disabled={run.pending} onClick={() => void decline(pending)}>
                  Decline
                </Button>
                <Button size="sm" variant="dark" disabled={run.pending} onClick={() => void run(() => decideCorrection(pending.id, 'approved'), 'Approved: the day is corrected')}>
                  Approve
                </Button>
              </span>
            ) : own ? (
              <Button size="sm" disabled={run.pending} onClick={() => void run(() => cancelCorrection(pending.id), 'Taken back')}>
                Take it back
              </Button>
            ) : undefined
          }
        >
          {askedWords(pending)}. “{pending.reason}” Asked {fmtStamp(pending.createdAt, v.tz, now)}.
        </Banner>
      ) : last && last.status === 'declined' ? (
        <Banner tone="neutral" title={`A correction was declined by ${v.name(last.decidedBy)}`}>
          Asked for {askedWords(last)}. {last.decisionNote}
        </Banner>
      ) : null}
      {mayAsk && !asking ? (
        <div className="flex items-center gap-3 border-t border-line pt-4">
          <p className="min-w-0 flex-1 text-sm text-ink2">Is this day wrong? You cannot change your own attendance, but you can ask for it to be corrected.</p>
          <Button variant="outline" onClick={() => setAsking(true)}>
            Ask for a correction
          </Button>
        </div>
      ) : null}
      {mayAsk && asking ? (
        <div className="border-t border-line pt-4">
          <div className="mb-3 text-md font-semibold">Ask for this day to be corrected</div>
          <CorrectionForm date={date} onDone={() => setAsking(false)} onCancel={() => setAsking(false)} />
        </div>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- my requests

/** The requests a person has made, newest first. Nothing is drawn until they have made one. */
export function MyCorrections() {
  const v = useView();
  const run = useAct();
  const mine = useMemo(() => sortBy(v.corrections.filter((r) => r.userId === v.me), { by: (r) => r.createdAt, desc: true }), [v]);
  if (mine.length === 0) return null;
  return (
    <Card pad={false} aria-label="Corrections you asked for">
      <CardHeader className="px-[18px] pt-[18px] pb-2" title="Corrections you asked for" sub="Each is answered by whoever looks after attendance" />
      <ul className="flex flex-col">
        {mine.slice(0, 8).map((r) => (
          <li key={r.id} className="flex items-center gap-3 border-t border-line2 px-[18px] py-2.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base font-medium">
                {fmtWeekdayDate(r.date)} · {askedWords(r)}
              </span>
              <span className="block truncate text-xs text-ink3">
                {r.reason}
                {r.status === 'declined' && r.decisionNote ? ` · Declined: ${r.decisionNote}` : ''}
              </span>
            </span>
            <Pill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill>
            {r.status === 'pending' ? (
              <Button size="xs" variant="ghost" disabled={run.pending} onClick={() => void run(() => cancelCorrection(r.id), 'Taken back')} aria-label={`Take back the request for ${fmtDate(r.date)}`}>
                Take back
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ---------------------------------------------------------------- everyone's, for whoever answers them

/** How many requests wait on this person. */
export function waitingCorrections(v: ReturnType<typeof useView>): number {
  return v.corrections.filter((r) => r.status === 'pending' && mayDecide(v, r)).length;
}

export function CorrectionsInbox({ onOpenDay }: { onOpenDay: (userId: string, date: ISODate) => void }) {
  const v = useView();
  const now = useNow();
  const run = useAct();
  const rows = useMemo(() => sortBy(v.corrections.filter((r) => r.userId !== v.me || v.session.role.system === 'owner'), (r) => (r.status === 'pending' ? 0 : 1), { by: (r) => r.createdAt, desc: true }), [v]);
  const waiting = rows.filter((r) => r.status === 'pending').length;
  const decline = async (r: Correction) => {
    const why = await promptText({ title: 'Decline this correction', label: 'Why', body: `${v.name(r.userId)} is told what you write.`, required: true, multiline: true, confirmLabel: 'Decline', danger: true });
    if (why != null) await run(() => decideCorrection(r.id, 'declined', why), 'Declined');
  };
  if (rows.length === 0) return <EmptyState title="Nobody has asked for a correction" body="When someone’s attendance is wrong they ask here: a check-out they forgot, a day nothing was marked. You approve it or decline it." />;
  return (
    <Card pad={false} aria-label="Correction requests">
      <CardHeader className="px-[18px] pt-[18px] pb-2" title="Correction requests" sub={waiting ? `${waiting} waiting for an answer. Approving writes the times asked for onto the day, and keeps the old ones.` : 'All answered'} />
      <Table aria-label="Correction requests">
        <THead>
          <tr>
            <Th width={210}>Person</Th>
            <Th width={130}>Day</Th>
            <Th width={250}>Asked for</Th>
            <Th>What happened</Th>
            <Th width={150}>Asked</Th>
            <Th width={210} align="right">
              Answer
            </Th>
          </tr>
        </THead>
        <TBody>
          {rows.slice(0, 60).map((r) => {
            const d = attendanceDays(v, r.userId, r.date, r.date, now)[0];
            return (
              <Tr key={r.id} onClick={() => onOpenDay(r.userId, r.date)}>
                <Td>
                  <Who name={v.name(r.userId)} tone={v.user(r.userId)?.tone} sub={v.member(r.userId)?.title} size="sm" />
                </Td>
                <Td>{fmtWeekdayDate(r.date)}</Td>
                <Td wrap>
                  <span className="block">{askedWords(r)}</span>
                  <span className="block text-xs text-ink3">{d?.inTime ? `Recorded: ${fmtTime(d.inTime)} to ${d.outTime ? fmtTime(d.outTime) : 'no check-out'}` : 'Nothing recorded'}</span>
                </Td>
                <Td wrap className="text-ink2">
                  {r.reason}
                  {r.status === 'declined' && r.decisionNote ? <span className="block text-xs text-ink3">Declined: {r.decisionNote}</span> : null}
                </Td>
                <Td className="text-ink2">{fmtStamp(r.createdAt, v.tz, now)}</Td>
                <Td align="right">
                  {r.status === 'pending' && mayDecide(v, r) ? (
                    <span className="inline-flex gap-1.5" data-row-stop="">
                      <Button size="xs" disabled={run.pending} onClick={() => void decline(r)} aria-label={`Decline ${v.name(r.userId)}’s correction for ${fmtDate(r.date)}`}>
                        Decline
                      </Button>
                      <Button size="xs" variant="dark" disabled={run.pending} onClick={() => void run(() => decideCorrection(r.id, 'approved'), 'Approved: the day is corrected')} aria-label={`Approve ${v.name(r.userId)}’s correction for ${fmtDate(r.date)}`}>
                        Approve
                      </Button>
                    </span>
                  ) : (
                    <Pill tone={STATUS[r.status].tone}>
                      {STATUS[r.status].label}
                      {r.decidedBy ? ` · ${v.name(r.decidedBy).split(' ')[0]}` : ''}
                    </Pill>
                  )}
                </Td>
              </Tr>
            );
          })}
        </TBody>
      </Table>
    </Card>
  );
}
