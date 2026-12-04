/**
 * Follow-ups: what is owed to leads, by day. Overdue · Today · Tomorrow · This week · This
 * month are one route each. A follow-up is finished with what happened, and usually with the
 * next one, so an open lead never goes quiet by accident.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, Check, CircleCheck, Mail, MessageCircle, Phone, Plus, RotateCw, TriangleAlert } from 'lucide-react';
import { useAct, useView, type View } from '@/data';
import { moveFollowUp, reopenFollowUp } from '@/data/actions';
import { canEditLead } from '@/domain/access';
import { partOfDay } from '@/domain/leads';
import { isWorkingDay } from '@/domain/plans';
import type { FollowUp, ID, Lead } from '@/domain/types';
import { dateOfTs, diffDays, eachDay, endOfWeek, fmtLong, fmtWeekdayDate, fmtWeekdayDay, plural, startOfWeek, timeOfTs, tsOf } from '@/lib/dates';
import { cn, groupBy, indexBy } from '@/lib/util';
import { fmtClock } from '@/lib/when';
import { useKeep, useOpenLead } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import { Avatar, Banner, Button, buttonClass, Card, CardHeader, Combobox, confirm, EmptyState, GroupHeader, Icon, IconButton, ListRow, PageHeader, Pill, Progress, Segmented, Spacer, Toolbar, Tooltip } from '@/ui';
import { CompleteDialog, FollowUpDialog } from './dialogs';
import { filterFollowUps, FOLLOW_TAB_LABEL, FOLLOW_TABS, type FollowTab } from './filter';
import { ownerOptions, TYPE_ICON, TYPE_LABEL } from './parts';

const PARTS = ['Morning', 'Afternoon', 'Evening'] as const;

function lateText(days: number): string {
  return `${plural(days, 'day')} late`;
}

/** The one-tap way to reach the lead that this kind of follow-up needs. */
function ContactLink({ f, lead }: { f: FollowUp; lead: Lead }) {
  const link =
    f.type === 'call'
      ? { href: `tel:+${lead.phone}`, label: `Call ${lead.name}`, icon: Phone }
      : f.type === 'whatsapp'
        ? { href: `https://wa.me/${lead.phone}`, label: `WhatsApp ${lead.name}`, icon: MessageCircle }
        : f.type === 'email' && lead.email
          ? { href: `mailto:${lead.email}`, label: `Email ${lead.name}`, icon: Mail }
          : null;
  if (!link) return <span className="size-7 flex-none" />;
  return (
    <Tooltip label={link.label}>
      <a href={link.href} target={f.type === 'whatsapp' ? '_blank' : undefined} rel="noreferrer" aria-label={link.label} className={buttonClass({ variant: 'outline', size: 'xs', className: 'w-7 px-0' })}>
        <Icon icon={link.icon} size={14} />
      </a>
    </Tooltip>
  );
}

interface RowProps {
  f: FollowUp;
  lead: Lead;
  v: View;
  onOpen: (id: ID) => void;
  onDone: (f: FollowUp) => void;
  onMove: (f: FollowUp) => void;
  onReopen: (f: FollowUp) => void;
}

function Row({ f, lead, v, onOpen, onDone, onMove, onReopen }: RowProps) {
  const done = !!f.doneAt;
  const editable = canEditLead(v.access, lead);
  const owner = v.person(f.ownerId);
  const day = dateOfTs(f.dueAt, v.tz);
  const late = !done && day < v.today ? diffDays(v.today, day) : 0;
  return (
    <ListRow done={done} aria-label={`Follow-up with ${lead.name}`} role="listitem">
      {editable ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={done ? `Reopen the follow-up with ${lead.name}` : `Mark the follow-up with ${lead.name} done`}
          onClick={() => (done ? onReopen(f) : onDone(f))}
          className={cn('ui-press grid size-[22px] flex-none place-items-center rounded-full border-[1.5px] transition-colors duration-150', done ? 'border-green bg-green text-white' : 'border-[#cfc7cc] bg-white text-transparent hover:border-ink hover:text-ink3')}
        >
          <Icon icon={Check} size={13} strokeWidth={2.6} />
        </button>
      ) : (
        <span className={cn('grid size-[22px] flex-none place-items-center rounded-full border-[1.5px]', done ? 'border-green bg-green text-white' : 'border-line')}>{done ? <Icon icon={Check} size={13} strokeWidth={2.6} /> : null}</span>
      )}
      <span className="num w-[76px] flex-none text-base font-semibold">{fmtClock(f.dueAt, v.tz)}</span>
      <button type="button" onClick={() => onOpen(lead.id)} className="w-[168px] min-w-0 flex-none rounded-[6px] text-left outline-none focus-visible:ring-2 focus-visible:ring-ink/30">
        <span className={cn('block truncate text-base font-semibold hover:underline', done && 'line-through')}>{lead.name}</span>
        <span className="block truncate text-sm text-ink3">{lead.company || 'No company'}</span>
      </button>
      <span className={cn('min-w-0 flex-1 truncate text-base', done ? 'text-ink3' : 'text-ink2')} title={done ? f.outcome : f.note}>
        {done ? f.outcome || f.note || 'Done' : f.note || <span className="text-ink3">Nothing noted</span>}
      </span>
      {late ? (
        <Pill tone="bad" icon={TriangleAlert}>
          {lateText(late)}
        </Pill>
      ) : null}
      {f.moved && !done ? (
        <Tooltip label={`Moved ${plural(f.moved, 'time')}`}>
          <span className="num flex-none text-xs text-ink3">↻ {f.moved}</span>
        </Tooltip>
      ) : null}
      <Pill icon={TYPE_ICON[f.type]} className="w-[94px] flex-none justify-start">
        {TYPE_LABEL[f.type]}
      </Pill>
      <Avatar name={owner?.name} tone={owner?.tone} size="sm" title={owner?.name ?? 'Unassigned'} />
      {done ? (
        <span className="flex w-[126px] flex-none items-center justify-end gap-1.5 text-sm font-semibold text-green-d">
          <Icon icon={CircleCheck} size={14} /> Done
        </span>
      ) : editable ? (
        <span className="flex w-[126px] flex-none items-center justify-end gap-1.5">
          <ContactLink f={f} lead={lead} />
          <IconButton icon={RotateCw} label={`Move the follow-up with ${lead.name}`} size="xs" onClick={() => onMove(f)} />
          <Button variant="dark" size="xs" onClick={() => onDone(f)}>
            Done
          </Button>
        </span>
      ) : (
        <span className="w-[150px] flex-none" />
      )}
    </ListRow>
  );
}

export function FollowUps({ tab }: { tab: FollowTab }) {
  const v = useView();
  const q = useQuery();
  const run = useAct();
  const navigate = useNavigate();
  const openLead = useOpenLead();
  const [adding, setAdding] = useState(false);
  const [finishing, setFinishing] = useState<FollowUp | null>(null);
  const [moving, setMoving] = useState<FollowUp | null>(null);
  const lastMoving = useKeep(moving);

  const owners = q.list('owner');
  const types = q.list('type');
  const everyone = v.scope('leads.view') === 'all';
  const leads = useMemo(() => indexBy(v.leads, (l) => l.id), [v.leads]);
  const inTab = useMemo(() => {
    const out = {} as Record<FollowTab, FollowUp[]>;
    for (const t of FOLLOW_TABS) out[t] = filterFollowUps(v, t, owners, types);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, owners.join(','), types.join(',')]);
  const list = inTab[tab];
  const today = inTab.today;
  const todayDone = today.filter((f) => f.doneAt).length;
  const overdue = inTab.overdue;
  const oldest = overdue.length ? diffDays(v.today, dateOfTs(overdue[0].dueAt, v.tz)) : 0;
  const movable = overdue.filter((f) => {
    const lead = leads.get(f.leadId);
    return lead && canEditLead(v.access, lead);
  });

  const go = (t: FollowTab) => navigate({ pathname: `/leads/follow-ups/${t}`, search: q.filterString ? `?${q.filterString}` : '' });

  // Today and tomorrow read by the part of the day; longer spans read by the day.
  const byDay = tab === 'overdue' || tab === 'week' || tab === 'month';
  const groups = useMemo(() => {
    if (!byDay) {
      const g = groupBy(list, (f) => partOfDay(f.dueAt, v.tz));
      return PARTS.filter((p) => g.has(p)).map((p) => ({ key: p, label: p, rows: g.get(p)!, late: false }));
    }
    const g = groupBy(list, (f) => dateOfTs(f.dueAt, v.tz));
    return [...g.keys()].sort().map((day) => ({
      key: day,
      label: `${fmtWeekdayDate(day)}${day === v.today ? ' · Today' : day < v.today && tab === 'overdue' ? ` · ${lateText(diffDays(v.today, day))}` : ''}`,
      rows: g.get(day)!,
      late: tab === 'overdue',
    }));
  }, [list, byDay, tab, v.tz, v.today]);

  const week = useMemo(() => {
    const days = eachDay(startOfWeek(v.today), endOfWeek(v.today));
    const per = groupBy(inTab.week, (f) => dateOfTs(f.dueAt, v.tz));
    const rows = days.map((d) => ({ day: d, n: per.get(d)?.length ?? 0, done: per.get(d)?.filter((f) => f.doneAt).length ?? 0 }));
    // A day off with nothing planned is left out; one with something planned is shown.
    return rows.filter((r) => r.n > 0 || isWorkingDay(r.day, v.cal));
  }, [inTab.week, v.today, v.tz, v.cal]);
  const weekMax = Math.max(1, ...week.map((d) => d.n));

  const perOwner = useMemo(() => {
    const g = groupBy(today, (f) => f.ownerId ?? '');
    return [...g.entries()]
      .map(([id, rows]) => ({ id, person: v.person(id || null), total: rows.length, done: rows.filter((f) => f.doneAt).length }))
      .sort((a, b) => b.total - a.total || (a.person?.name ?? '').localeCompare(b.person?.name ?? ''));
  }, [today, v]);

  const moveAllToday = async () => {
    if (!(await confirm({ title: `Move ${movable.length} overdue ${movable.length === 1 ? 'follow-up' : 'follow-ups'} to today?`, body: 'Each keeps its time of day. Each is also counted as moved once more, so a follow-up that keeps slipping still shows.', confirmLabel: 'Move to today' }))) return;
    await run(
      async () => {
        for (const f of movable) await moveFollowUp(f.id, tsOf(v.today, timeOfTs(f.dueAt, v.tz), v.tz));
        return movable.length;
      },
      (n) => `${plural(n, 'follow-up')} moved to today`,
    );
  };

  const rowProps = { v, onOpen: openLead, onDone: setFinishing, onMove: setMoving, onReopen: (f: FollowUp) => void run(() => reopenFollowUp(f.id), 'Follow-up reopened') };

  return (
    <>
      <PageHeader
        title="Follow-ups"
        sub={`${fmtLong(v.today)} · ${today.length} today, ${todayDone} done`}
        actions={
          v.can('leads.edit') ? (
            <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
              New follow-up
            </Button>
          ) : null
        }
      />

      <Toolbar>
        <Segmented<FollowTab> aria-label="When" value={tab} onChange={go} options={FOLLOW_TABS.map((t) => ({ value: t, label: FOLLOW_TAB_LABEL[t], count: inTab[t].length }))} />
        <Spacer />
        {everyone ? <Combobox variant="chip" multiple label="Owner" value={owners} onChange={(x) => q.set({ owner: x })} options={ownerOptions(v, { me: true })} clearable align="end" /> : null}
        <Combobox variant="chip" multiple label="Type" value={types} onChange={(x) => q.set({ type: x })} options={(Object.keys(TYPE_LABEL) as Array<keyof typeof TYPE_LABEL>).map((t) => ({ value: t, label: TYPE_LABEL[t] }))} clearable align="end" />
        <SaveViewButton suggestedName={`Follow-ups: ${FOLLOW_TAB_LABEL[tab].toLowerCase()}`} />
      </Toolbar>

      <div className="grid min-h-0 flex-none grid-cols-[minmax(0,1fr)_316px] items-start gap-4">
        <Card pad={false} className="overflow-hidden">
          {tab !== 'overdue' && overdue.length ? (
            <Banner
              tone="bad"
              className="rounded-none border-0 border-b border-line2"
              action={
                <Button size="sm" onClick={() => go('overdue')}>
                  Review overdue
                </Button>
              }
            >
              <b className="font-semibold">
                {plural(overdue.length, 'follow-up')} from earlier days {overdue.length === 1 ? 'is' : 'are'} still open
              </b>{' '}
              · the oldest is {lateText(oldest)}
            </Banner>
          ) : null}
          {list.length === 0 ? (
            <EmptyState
              icon={tab === 'overdue' ? CircleCheck : CalendarClock}
              title={tab === 'overdue' ? 'Nothing is overdue' : `No follow-ups ${tab === 'today' ? 'today' : tab === 'tomorrow' ? 'tomorrow' : tab === 'week' ? 'this week' : 'this month'}`}
              body={tab === 'overdue' ? 'Every follow-up from an earlier day has been done or moved.' : owners.length || types.length ? 'Nothing matches the owner and type chosen.' : 'Set one from a lead, or here.'}
              action={
                tab !== 'overdue' && v.can('leads.edit') ? (
                  <Button icon={Plus} onClick={() => setAdding(true)}>
                    New follow-up
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div role="list" aria-label={`${FOLLOW_TAB_LABEL[tab]} follow-ups`}>
              {groups.map((g) => (
                <div key={g.key} role="presentation">
                  <GroupHeader tone={g.late ? 'bad' : undefined} count={g.rows.length}>
                    {g.label}
                  </GroupHeader>
                  {g.rows.map((f) => {
                    const lead = leads.get(f.leadId);
                    return lead ? <Row key={f.id} f={f} lead={lead} {...rowProps} /> : null;
                  })}
                </div>
              ))}
            </div>
          )}
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <Card className="border-soft-line bg-soft-tint">
            <div className="text-md font-semibold">Today’s progress</div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="num text-3xl leading-none font-semibold">{todayDone}</span>
              <span className="text-base text-ink2">of {today.length} done</span>
            </div>
            {perOwner.length ? (
              <ul className="mt-4 flex flex-col gap-2.5">
                {perOwner.map((o) => (
                  <li key={o.id || 'none'} className="flex items-center gap-2.5 text-base">
                    <Avatar name={o.person?.name} tone={o.person?.tone} size="xs" />
                    <span className="w-[84px] flex-none truncate font-medium">{o.person ? o.person.name.split(' ')[0] : 'Unassigned'}</span>
                    <Progress value={o.done} max={o.total} tone="ink" thin label={`${o.person?.name ?? 'Unassigned'}: ${o.done} of ${o.total} done`} />
                    <span className="num w-10 flex-none text-right text-sm text-ink2">
                      {o.done} / {o.total}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-ink2">Nothing is planned for today.</p>
            )}
          </Card>

          <Card>
            <CardHeader title="This week" sub="Follow-ups per day" />
            <ul className="mt-3 flex h-[132px] items-end gap-2" aria-label="Follow-ups per day this week">
              {week.map((d) => {
                const isToday = d.day === v.today;
                return (
                  <li key={d.day} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" aria-label={`${fmtWeekdayDate(d.day)}: ${plural(d.n, 'follow-up')}, ${d.done} done`}>
                    <span className={cn('num text-xs', isToday ? 'font-bold text-ink' : 'text-ink2')}>{d.n}</span>
                    <span className={cn('w-full max-w-[26px] rounded-t-[5px]', isToday ? 'bg-focus' : 'bg-focus-tint')} style={{ height: `${Math.max(d.n ? 6 : 2, (d.n / weekMax) * 78)}px` }} />
                    <span className={cn('text-2xs whitespace-nowrap', isToday ? 'font-bold text-ink' : 'text-ink3')}>{fmtWeekdayDay(d.day)}</span>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card>
            <CardHeader
              title="Overdue"
              sub={overdue.length ? `${overdue.length} still open` : 'Nothing open from earlier days'}
              action={
                movable.length ? (
                  <Button size="sm" onClick={moveAllToday} loading={run.pending}>
                    Move all to today
                  </Button>
                ) : undefined
              }
            />
            {overdue.length ? (
              <ul className="mt-2 flex flex-col">
                {overdue.slice(0, 5).map((f) => {
                  const lead = leads.get(f.leadId);
                  if (!lead) return null;
                  const days = diffDays(v.today, dateOfTs(f.dueAt, v.tz));
                  return (
                    <li key={f.id} className="border-t border-line2 first:border-t-0">
                      <button type="button" onClick={() => openLead(lead.id)} className="flex w-full items-center gap-2 rounded-[8px] py-2 text-left outline-none hover:bg-bg focus-visible:ring-2 focus-visible:ring-ink/30">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-base font-semibold">{lead.name}</span>
                          <span className="block truncate text-sm text-ink3">{lead.company || TYPE_LABEL[f.type]}</span>
                        </span>
                        <Pill tone="bad">
                          {plural(days, 'day')}
                        </Pill>
                      </button>
                    </li>
                  );
                })}
                {overdue.length > 5 ? (
                  <li className="border-t border-line2 pt-2">
                    <Button variant="ghost" size="sm" onClick={() => go('overdue')}>
                      See all {overdue.length}
                    </Button>
                  </li>
                ) : null}
              </ul>
            ) : null}
          </Card>
        </div>
      </div>

      <FollowUpDialog open={adding} onOpenChange={setAdding} />
      <FollowUpDialog open={!!moving} onOpenChange={(o) => !o && setMoving(null)} moving={lastMoving} />
      <CompleteDialog followUp={finishing} onOpenChange={(o) => !o && setFinishing(null)} />
    </>
  );
}
