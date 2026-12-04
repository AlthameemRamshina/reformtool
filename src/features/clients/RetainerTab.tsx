/**
 * A client's retainer: what runs now, its pauses and renewals, and the four things that
 * can be done to it — renew, pause, resume, end. Each dialog says what the change does to
 * the month before it is made, worked out with the same coverage rules the month uses.
 *
 * Dates and states are for everyone who sees the client. Amounts, and every change, need
 * `clients.money`.
 */
import { useMemo, useState } from 'react';
import { CalendarPlus, CirclePause, CirclePlay, CircleStop, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAct, useView, type View } from '@/data';
import { addRetainer, endRetainer, pauseRetainer, removePause, renewRetainer, resumeRetainer } from '@/data/actions';
import { currentRetainer, retainerInfo } from '@/data/select';
import { canEditClient } from '@/domain/access';
import { coverage, planFor, plannedCount, type Coverage } from '@/domain/plans';
import type { Client, ID, ISODate, MonthKey, Retainer } from '@/domain/types';
import { addDays, addMonths, addMonthsToDate, fmtDate, fmtMonth, monthEnd, monthKey, plural } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { sortBy } from '@/lib/util';
import { fmtStamp } from '@/lib/when';
import { Banner, Button, buttonClass, Card, CardHeader, Checkbox, confirm, DateInput, Dialog, DL, EmptyState, Field, Input, MoneyInput, NumberInput, Pill, Select, Table, TBody, Td, Th, THead, Timeline } from '@/ui';
import { useClientMonth } from './Deliverables';
import { lastDayOf } from './month';
import { RetainerPill, retainerWords } from './parts';

type DialogKey = 'renew' | 'pause' | 'resume' | 'end' | 'add';

interface Outcome {
  title: string;
  body: string;
}

/** How each plan line's share of a month changes between two coverages: "Posters 12 → 5". */
function owedChanges(v: View, clientId: ID, month: MonthKey, before: Coverage, after: Coverage): string[] {
  const version = planFor(
    v.planVersions.filter((p) => p.clientId === clientId),
    month,
  );
  if (!version) return [];
  const prorate = v.tenant.settings.prorateMonth;
  return version.lines.flatMap((l) => {
    const a = plannedCount(l, before, prorate);
    const b = plannedCount(l, after, prorate);
    return a === b ? [] : [`${l.name} ${a} → ${b}`];
  });
}

function owedTotal(v: View, clientId: ID, month: MonthKey, cov: Coverage): number {
  const version = planFor(
    v.planVersions.filter((p) => p.clientId === clientId),
    month,
  );
  return version ? version.lines.reduce((n, l) => n + plannedCount(l, cov, v.tenant.settings.prorateMonth), 0) : 0;
}

export function RetainerTab({ client }: { client: Client }) {
  const v = useView();
  const run = useAct();
  const money = v.can('clients.money');
  const mayChange = canEditClient(v.access, client) && money && !client.archivedAt;
  const [dialog, setDialog] = useState<DialogKey | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const list = useMemo(
    () =>
      sortBy(
        v.retainers.filter((r) => r.clientId === client.id),
        { by: (r) => r.startOn, desc: true },
      ),
    [v, client.id],
  );
  const info = currentRetainer(v, client.id);
  const r = info?.retainer ?? null;
  const cm = useClientMonth(v, client.id, v.month);
  const openTasks = v.ledger.filter((t) => t.clientId === client.id && !t.completedAt && !t.cancelledAt).length;
  const livePause = r?.pauses.find((p) => p.to == null || p.to >= v.today) ?? null;
  const running = info != null && info.state !== 'ended';
  const urgent = info != null && (info.state === 'lapsed' || (info.state === 'active' && info.renewalDue));
  const pkg = r?.packageId ? v.packages.find((p) => p.id === r.packageId) : undefined;

  const done = (o: Outcome) => {
    setOutcome(o);
    setDialog(null);
  };
  const unpause = async (from: ISODate) => {
    if (!r) return;
    if (!(await confirm({ title: 'Remove this pause?', body: 'The retainer counts as having run on those days, so the months it touched owe their full share again.', confirmLabel: 'Remove the pause', danger: true }))) return;
    if (await run(() => removePause(r.id, from), 'Pause removed')) setOutcome({ title: 'The pause was removed', body: 'The retainer counts as running on those days again. Create any tasks the month is now missing from the Deliverables tab.' });
  };

  return (
    <>
      {outcome ? (
        <Banner
          tone="ok"
          title={outcome.title}
          action={
            <Link to={`/clients/${client.id}?tab=deliverables`} className={buttonClass({ variant: 'outline', size: 'sm' })}>
              Open {fmtMonth(v.month)}
            </Link>
          }
        >
          <span data-testid="retainer-outcome">{outcome.body}</span>
        </Banner>
      ) : null}

      {!money ? (
        <Banner tone="neutral" title="Dates only">
          You can see when the retainer runs and whether it is paused. What the client pays, and changing the retainer, are for people who handle client money.
        </Banner>
      ) : null}

      <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-4">
        <Card aria-label="Current retainer">
          {r && info ? (
            <>
              <CardHeader title={r.name} sub={running ? `Runs ${fmtDate(r.startOn)} to ${fmtDate(r.endOn)}` : `Ran ${fmtDate(r.startOn)} to ${fmtDate(lastDayOf(r))}`} action={<RetainerPill info={info} />} />
              <DL
                cols={3}
                items={[
                  { label: 'Started', value: fmtDate(r.startOn) },
                  { label: info.state === 'ended' ? 'Ended' : info.state === 'lapsed' ? 'Last day' : 'Renewal date', value: fmtDate(lastDayOf(r)) },
                  { label: 'Billed', value: r.cycle === 'monthly' ? 'Every month' : 'Once' },
                  money ? { label: r.cycle === 'monthly' ? 'Amount a month' : 'Amount', value: r.amount > 0 ? <b className="num font-semibold">{fmtMoney(r.amount, r.currency)}</b> : <span className="text-ink3">Not set: nothing is billed until it is</span> } : null,
                  money && r.cycle === 'monthly' ? { label: 'Invoice raised on', value: `Day ${r.billingDay} of the month` } : null,
                  { label: 'Hours sold', value: r.hoursPerMonth != null ? `${r.hoursPerMonth}h a month` : 'By deliverables, not by the hour' },
                  pkg ? { label: 'Package', value: pkg.name } : null,
                ]}
              />
              {mayChange ? (
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                  {running ? (
                    <Button variant={urgent ? 'primary' : 'outline'} icon={CalendarPlus} onClick={() => setDialog('renew')}>
                      Renew
                    </Button>
                  ) : null}
                  {running && livePause ? (
                    <Button variant="outline" icon={CirclePlay} onClick={() => setDialog('resume')}>
                      Resume
                    </Button>
                  ) : null}
                  {info.state === 'active' || info.state === 'upcoming' || (info.state === 'paused' && !livePause) ? (
                    <Button variant="outline" icon={CirclePause} onClick={() => setDialog('pause')}>
                      Pause
                    </Button>
                  ) : null}
                  {running ? (
                    <Button variant="outline" icon={CircleStop} onClick={() => setDialog('end')}>
                      End
                    </Button>
                  ) : (
                    <Button variant="primary" icon={Plus} onClick={() => setDialog('add')}>
                      Add a retainer
                    </Button>
                  )}
                </div>
              ) : null}
            </>
          ) : (
            <EmptyState
              compact
              title="No retainer yet"
              body="Without one, nothing is owed and no tasks are created from the plan."
              action={
                mayChange ? (
                  <Button variant="primary" icon={Plus} onClick={() => setDialog('add')}>
                    Add a retainer
                  </Button>
                ) : undefined
              }
            />
          )}
        </Card>

        <Card aria-label={`What it means for ${fmtMonth(v.month)}`}>
          <CardHeader title={`What it means for ${fmtMonth(v.month)}`} className="mb-2" />
          {cm ? (
            <div className="flex flex-col gap-2 text-sm leading-[1.45] text-ink2">
              {cm.cover.kind === 'full' ? (
                <p>
                  The retainer covers all {cm.m.coverage?.total} working days, so the plan is owed in full: <b className="font-semibold text-ink">{plural(cm.m.book.planned, 'deliverable')}</b>.
                </p>
              ) : (
                <>
                  <p className="font-semibold text-ink">{cm.cover.title}.</p>
                  <p>{cm.cover.body}</p>
                  {cm.cover.kind === 'partial' ? (
                    <p>
                      This month owes <b className="font-semibold text-ink">{plural(cm.m.book.planned, 'deliverable')}</b>.
                    </p>
                  ) : null}
                </>
              )}
              {openTasks ? (
                <p>
                  {plural(openTasks, 'task')} {openTasks === 1 ? 'is' : 'are'} open for this client{cm.m.carry.stillOpen ? `, ${cm.m.carry.stillOpen} of them from earlier months` : ''}.
                </p>
              ) : null}
            </div>
          ) : null}
        </Card>
      </div>

      {r && r.pauses.length ? (
        <Card pad={false} aria-label="Pauses">
          <CardHeader className="px-[18px] pt-[18px]" title="Pauses" sub="A paused day is not owed. A month paused in part owes its share by working days." />
          <Table aria-label="Pauses on this retainer">
            <THead>
              <tr>
                <Th width={150}>From</Th>
                <Th width={190}>Last paused day</Th>
                <Th>Why</Th>
                <Th width={110}>Now</Th>
                {mayChange ? <Th width={104} /> : null}
              </tr>
            </THead>
            <TBody>
              {r.pauses.map((p) => {
                const state = p.from > v.today ? 'Coming up' : p.to != null && p.to < v.today ? 'Over' : 'Paused now';
                return (
                  <tr key={p.from} className="border-b border-line2">
                    <Td num>{fmtDate(p.from)}</Td>
                    <Td num>{p.to ? fmtDate(p.to) : <span className="text-ink3">No end date yet</span>}</Td>
                    <Td wrap>{p.reason || <span className="text-ink3">No reason given</span>}</Td>
                    <Td>
                      <Pill tone={state === 'Paused now' ? 'warn' : 'neutral'}>{state}</Pill>
                    </Td>
                    {mayChange ? (
                      <Td align="right">
                        <Button size="xs" variant="ghost" onClick={() => void unpause(p.from)}>
                          Remove
                        </Button>
                      </Td>
                    ) : null}
                  </tr>
                );
              })}
            </TBody>
          </Table>
        </Card>
      ) : null}

      {r && r.renewals.length ? (
        <Card aria-label="Renewals">
          <CardHeader title="Renewals" sub="Each time the end date was moved on" />
          <Timeline
            items={[...r.renewals]
              .map((x, i) => ({ x, next: r.renewals[i + 1]?.previousEndOn ?? r.endOn, nextAmount: r.renewals[i + 1]?.previousAmount ?? r.amount }))
              .reverse()
              .map(({ x, next, nextAmount }) => ({
                title: `Renewed from ${fmtDate(x.previousEndOn)} to ${fmtDate(next)}`,
                meta: `${fmtStamp(x.at, v.tz)} · ${v.person(x.by)?.name ?? 'the system'}`,
                body: money ? (x.previousAmount === nextAmount ? `Amount unchanged at ${fmtMoney(nextAmount, r.currency)}` : `Amount ${fmtMoney(x.previousAmount, r.currency)} → ${fmtMoney(nextAmount, r.currency)}`) : undefined,
                tone: 'ok' as const,
              }))}
          />
        </Card>
      ) : null}

      {list.length > 1 || (list.length === 1 && !running) ? (
        <Card pad={false} aria-label="Every retainer">
          <CardHeader className="px-[18px] pt-[18px]" title="Every retainer this client has had" />
          <Table aria-label="Retainer history">
            <THead>
              <tr>
                <Th>Retainer</Th>
                <Th width={150}>From</Th>
                <Th width={150}>To</Th>
                <Th width={180}>State</Th>
                {money ? (
                  <Th width={140} align="right">
                    Amount
                  </Th>
                ) : null}
              </tr>
            </THead>
            <TBody>
              {list.map((x) => {
                const w = retainerWords(retainerInfo(v, x));
                return (
                  <tr key={x.id} className="border-b border-line2">
                    <Td>
                      <b className="font-semibold">{x.name}</b>
                    </Td>
                    <Td num>{fmtDate(x.startOn)}</Td>
                    <Td num>{fmtDate(lastDayOf(x))}</Td>
                    <Td>
                      <Pill tone={w.tone}>{w.label}</Pill>
                    </Td>
                    {money ? (
                      <Td num align="right">
                        {fmtMoney(x.amount, x.currency)}
                        {x.cycle === 'monthly' ? <span className="text-ink3"> / mo</span> : null}
                      </Td>
                    ) : null}
                  </tr>
                );
              })}
            </TBody>
          </Table>
        </Card>
      ) : null}

      {r && dialog === 'renew' ? <RenewDialog client={client} retainer={r} onClose={() => setDialog(null)} onDone={done} /> : null}
      {r && dialog === 'pause' ? <PauseDialog client={client} retainer={r} onClose={() => setDialog(null)} onDone={done} /> : null}
      {r && livePause && dialog === 'resume' ? <ResumeDialog client={client} retainer={r} pause={livePause} onClose={() => setDialog(null)} onDone={done} /> : null}
      {r && dialog === 'end' ? <EndDialog client={client} retainer={r} openTasks={openTasks} onClose={() => setDialog(null)} onDone={done} /> : null}
      {dialog === 'add' ? <AddDialog client={client} last={list[0] ?? null} onClose={() => setDialog(null)} onDone={done} /> : null}
    </>
  );
}

// ---------------------------------------------------------------- dialogs

interface DialogProps {
  client: Client;
  onClose: () => void;
  onDone: (o: Outcome) => void;
}

function Footer({ onClose, label, pending, danger }: { onClose: () => void; label: string; pending: boolean; danger?: boolean }) {
  return (
    <>
      <Button variant="ghost" onClick={onClose}>
        Cancel
      </Button>
      <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={pending}>
        {label}
      </Button>
    </>
  );
}

function RenewDialog({ client, retainer: r, onClose, onDone }: DialogProps & { retainer: Retainer }) {
  const v = useView();
  const run = useAct();
  const atMonthEnd = r.endOn === monthEnd(monthKey(r.endOn));
  const [endOn, setEndOn] = useState<ISODate | ''>(atMonthEnd ? monthEnd(addMonths(monthKey(r.endOn), 12)) : addMonthsToDate(r.endOn, 12));
  const [amount, setAmount] = useState<number | null>(r.amount);
  const [tried, setTried] = useState(false);
  const lapsed = r.endOn < v.today;
  const bad = !endOn || endOn <= r.endOn;

  // What this month would owe once it is renewed, by the same coverage rule the month uses.
  const after = endOn && !bad ? coverage({ ...r, endOn }, v.month, v.cal) : null;
  const before = coverage(r, v.month, v.cal);
  const gains = after != null && after.days.length > before.days.length;
  const owed = after ? owedTotal(v, client.id, v.month, after) : 0;

  const submit = async () => {
    setTried(true);
    if (bad || amount == null) return;
    const res = await run(() => renewRetainer(r.id, { endOn, amount }), (x) => `Renewed to ${fmtDate(x.retainer.endOn)}`);
    if (!res) return;
    const auto = v.tenant.settings.autoCreateMonth;
    onDone({
      title: `${r.name} now runs to ${fmtDate(res.retainer.endOn)}`,
      body: res.created
        ? `${plural(res.created, 'task')} ${res.created === 1 ? 'was' : 'were'} created for ${fmtMonth(v.month)} from the plan.`
        : auto
          ? `No tasks needed creating for ${fmtMonth(v.month)}: the boards already hold what the plan asks for.`
          : `Automatic creation is switched off: create ${fmtMonth(v.month)}’s tasks from the Deliverables tab.`,
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Renew ${r.name}`} description={`${client.name} · ${lapsed ? `lapsed on ${fmtDate(r.endOn)}` : `runs to ${fmtDate(r.endOn)}`}`} onSubmit={submit} footer={<Footer onClose={onClose} label="Renew" pending={run.pending} />}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="New end date" required error={tried && bad ? 'Choose a date after the current end date.' : undefined}>
            <DateInput value={endOn} onChange={setEndOn} min={addDays(r.endOn, 1)} />
          </Field>
          <Field label={r.cycle === 'monthly' ? 'Amount a month' : 'Amount'} required error={tried && amount == null ? 'Enter the amount.' : undefined}>
            <MoneyInput value={amount} onChange={setAmount} currency={r.currency} />
          </Field>
        </div>
        <Banner tone={gains ? 'warn' : 'info'} title="What renewing does">
          {gains && after ? (
            <>
              {fmtMonth(v.month)} comes back under cover for {after.days.length} of {after.total} working days, and owes {plural(owed, 'deliverable')} by the plan. {v.tenant.settings.autoCreateMonth ? 'The tasks it is missing are created as soon as you renew.' : 'Create its tasks from the Deliverables tab afterwards.'}
            </>
          ) : (
            <>The end date moves on and nothing changes in {fmtMonth(v.month)}, which is already covered.</>
          )}{' '}
          The renewal is kept in the retainer’s history with the date and amount it replaced.
        </Banner>
      </div>
    </Dialog>
  );
}

function PauseDialog({ client, retainer: r, onClose, onDone }: DialogProps & { retainer: Retainer }) {
  const v = useView();
  const run = useAct();
  const [from, setFrom] = useState<ISODate | ''>(v.today < r.startOn ? r.startOn : v.today);
  const [to, setTo] = useState<ISODate | ''>('');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const bad = !from || (to !== '' && to < from);

  const month = from ? monthKey(from) : v.month;
  const before = coverage(r, month, v.cal);
  const after = from && !bad ? coverage({ ...r, pauses: [...r.pauses, { from, to: to || null, reason }] }, month, v.cal) : null;
  const changes = after ? owedChanges(v, client.id, month, before, after) : [];

  const submit = async () => {
    setTried(true);
    if (bad || !from) return;
    const res = await run(() => pauseRetainer(r.id, { from, to: to || null, reason }), 'Retainer paused');
    if (res) onDone({ title: `Paused from ${fmtDate(from)}${to ? ` to ${fmtDate(to)}` : ''}`, body: 'Paused days are not owed. Tasks already on the boards were left as they are: drop the ones the month no longer owes, or let them be finished.' });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Pause ${r.name}`} description={`${client.name} · nothing is owed for a paused day`} onSubmit={submit} footer={<Footer onClose={onClose} label="Pause" pending={run.pending} />}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="First paused day" required error={tried && !from ? 'Choose the first paused day.' : undefined}>
            <DateInput value={from} onChange={setFrom} min={r.startOn} max={r.endOn} />
          </Field>
          <Field label="Last paused day" hint="Leave empty if nobody knows yet." error={tried && to !== '' && from !== '' && to < from ? 'The pause ends before it starts.' : undefined}>
            <DateInput value={to} onChange={setTo} min={from || r.startOn} clearable />
          </Field>
        </div>
        <Field label="Why">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="The client asked to hold all work during the renovation" maxLength={160} />
        </Field>
        {after ? (
          <Banner tone="warn" title={`What this does to ${fmtMonth(month)}`}>
            The retainer would cover {after.days.length} of {after.total} working days, down from {before.days.length}.{' '}
            {after.days.length === 0
              ? 'Nothing is owed for a month that is paused throughout.'
              : v.tenant.settings.prorateMonth
                ? changes.length
                  ? `Each line owes its share: ${changes.join(', ')}.`
                  : 'The plan’s counts stay the same.'
                : 'Proration is switched off, so the plan is still owed in full.'}{' '}
            Tasks already created are not removed.{to === '' ? ' With no end date, later months owe nothing until it is resumed.' : ''}
          </Banner>
        ) : null}
      </div>
    </Dialog>
  );
}

function ResumeDialog({ client, retainer: r, pause, onClose, onDone }: DialogProps & { retainer: Retainer; pause: Retainer['pauses'][number] }) {
  const v = useView();
  const run = useAct();
  const earliest = addDays(pause.from, 1);
  const [on, setOn] = useState<ISODate | ''>(v.today < earliest ? earliest : v.today);
  const [tried, setTried] = useState(false);
  const bad = !on || on <= pause.from;

  const month = on ? monthKey(on) : v.month;
  const before = coverage(r, month, v.cal);
  const after = on && !bad ? coverage({ ...r, pauses: r.pauses.map((p) => (p.from === pause.from ? { ...p, to: addDays(on, -1) } : p)) }, month, v.cal) : null;
  const changes = after ? owedChanges(v, client.id, month, before, after) : [];

  const submit = async () => {
    setTried(true);
    if (bad || !on) return;
    const res = await run(() => resumeRetainer(r.id, on), `Resumed from ${fmtDate(on)}`);
    if (!res) return;
    onDone({
      title: `${r.name} runs again from ${fmtDate(on)}`,
      body: res.created ? `${plural(res.created, 'task')} ${res.created === 1 ? 'was' : 'were'} created for ${fmtMonth(v.month)}.` : on > v.today ? 'Nothing changes until that day.' : `No tasks needed creating for ${fmtMonth(v.month)}.`,
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Resume ${r.name}`}
      description={`${client.name} · paused since ${fmtDate(pause.from)}${pause.to ? `, due back ${fmtDate(addDays(pause.to, 1))}` : ''}`}
      onSubmit={submit}
      footer={<Footer onClose={onClose} label="Resume" pending={run.pending} />}
    >
      <div className="flex flex-col gap-4">
        <Field label="First day it runs again" required error={tried && bad ? 'It resumes after the pause begins. To undo the pause, remove it instead.' : undefined}>
          <DateInput value={on} onChange={setOn} min={earliest} max={r.endOn} />
        </Field>
        {after ? (
          <Banner tone="info" title={`What this does to ${fmtMonth(month)}`}>
            The retainer would cover {after.days.length} of {after.total} working days, up from {before.days.length}. {changes.length ? `The month owes more: ${changes.join(', ')}. ` : ''}
            {on <= v.today && v.tenant.settings.autoCreateMonth ? 'The tasks the month is now missing are created at once.' : 'Create the tasks the month is missing from the Deliverables tab once it runs again.'}
          </Banner>
        ) : null}
      </div>
    </Dialog>
  );
}

function EndDialog({ client, retainer: r, openTasks, onClose, onDone }: DialogProps & { retainer: Retainer; openTasks: number }) {
  const v = useView();
  const run = useAct();
  const [on, setOn] = useState<ISODate | ''>(v.today < r.startOn ? r.startOn : v.today > r.endOn ? r.endOn : v.today);
  const [mark, setMark] = useState(true);
  const [tried, setTried] = useState(false);
  const bad = !on || on < r.startOn;

  const submit = async () => {
    setTried(true);
    if (bad || !on) return;
    const res = await run(() => endRetainer(r.id, on, mark), 'Retainer ended');
    if (res) onDone({ title: `${r.name} ended on ${fmtDate(res.endedOn ?? on)}`, body: `${openTasks ? `${plural(openTasks, 'task')} ${openTasks === 1 ? 'is' : 'are'} still open and stayed on the boards. ` : ''}No tasks are created for any month after that day.` });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`End ${r.name}`} description={`${client.name} · ending is final; a new retainer can be added later`} onSubmit={submit} footer={<Footer onClose={onClose} label="End the retainer" pending={run.pending} danger />}>
      <div className="flex flex-col gap-4">
        <Field label="Last day it runs" required error={tried && bad ? 'The last day cannot be before the retainer started.' : undefined}>
          <DateInput value={on} onChange={setOn} min={r.startOn} max={r.endOn} />
        </Field>
        <Checkbox checked={mark} onChange={setMark} label={`Mark ${client.name} as an ended client`} />
        <Banner tone="warn" title="What happens to the work">
          {openTasks ? `${plural(openTasks, 'task')} ${openTasks === 1 ? 'is' : 'are'} open for this client. Ending the retainer does not close ${openTasks === 1 ? 'it' : 'them'}: ${openTasks === 1 ? 'it stays' : 'they stay'} on the boards, with no retainer behind ${openTasks === 1 ? 'it' : 'them'}, until someone finishes or drops ${openTasks === 1 ? 'it' : 'them'}.` : 'No tasks are open for this client.'}{' '}
          The month it ends in owes its share up to that day, and no tasks are created for any month after it. Invoices already raised are not changed.
        </Banner>
      </div>
    </Dialog>
  );
}

function AddDialog({ client, last, onClose, onDone }: DialogProps & { last: Retainer | null }) {
  const v = useView();
  const run = useAct();
  const packages = v.packages.filter((p) => !p.archivedAt);
  const after = last && lastDayOf(last) >= v.today ? addDays(lastDayOf(last), 1) : v.today;
  const [name, setName] = useState('Monthly retainer');
  const [packageId, setPackageId] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [cycle, setCycle] = useState<Retainer['cycle']>('monthly');
  const [startOn, setStartOn] = useState<ISODate | ''>(after);
  const [endOn, setEndOn] = useState<ISODate | ''>(addDays(addMonthsToDate(after, 12), -1));
  const [billingDay, setBillingDay] = useState<number | null>(1);
  const [hours, setHours] = useState<number | null>(null);
  const [tried, setTried] = useState(false);
  const badDates = !startOn || !endOn || endOn < startOn;

  const choose = (id: string) => {
    setPackageId(id);
    const pkg = packages.find((p) => p.id === id);
    if (!pkg) return;
    setName(`${pkg.name} retainer`);
    setCycle(pkg.cycle);
    const price = pkg.prices[client.currency];
    if (price != null) setAmount(price);
  };

  const submit = async () => {
    setTried(true);
    if (!name.trim() || amount == null || badDates || !startOn || !endOn) return;
    const res = await run(() => addRetainer(client.id, { name, packageId: packageId || null, amount, currency: client.currency, cycle, startOn, endOn, billingDay: billingDay ?? 1, hoursPerMonth: hours }), 'Retainer added');
    if (res) onDone({ title: `${res.name} runs from ${fmtDate(res.startOn)} to ${fmtDate(res.endOn)}`, body: 'Set the plan to say what it buys each month. Tasks are created from the plan for every month the retainer covers.' });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} size="lg" title="Add a retainer" description={`${client.name} · billed in ${client.currency}`} onSubmit={submit} footer={<Footer onClose={onClose} label="Add retainer" pending={run.pending} />}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Start from a package" hint="Fills in the name and the price. The plan is set separately.">
          <Select value={packageId} onChange={choose} options={[{ value: '', label: 'No package' }, ...packages.map((p) => ({ value: p.id, label: p.name }))]} />
        </Field>
        <Field label="Name" required error={tried && !name.trim() ? 'Name the retainer.' : undefined}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </Field>
        <Field label={cycle === 'monthly' ? 'Amount a month' : 'Amount'} required error={tried && amount == null ? 'Enter the amount.' : undefined}>
          <MoneyInput value={amount} onChange={setAmount} currency={client.currency} />
        </Field>
        <Field label="Billed">
          <Select
            value={cycle}
            onChange={setCycle}
            options={[
              { value: 'monthly', label: 'Every month' },
              { value: 'one_time', label: 'Once' },
            ]}
          />
        </Field>
        <Field label="Starts" required error={tried && !startOn ? 'Choose the start date.' : undefined}>
          <DateInput value={startOn} onChange={setStartOn} />
        </Field>
        <Field label="Last day" required hint="The renewal date." error={tried && startOn && (!endOn || endOn < startOn) ? 'Choose a last day on or after the start.' : undefined}>
          <DateInput value={endOn} onChange={setEndOn} min={startOn || undefined} />
        </Field>
        <Field label="Invoice raised on day" hint="A day of the month, 1 to 28.">
          <NumberInput value={billingDay} onChange={setBillingDay} min={1} max={28} />
        </Field>
        <Field label="Hours sold a month" hint="Only if it is sold by time.">
          <NumberInput value={hours} onChange={setHours} min={0} />
        </Field>
      </div>
    </Dialog>
  );
}
