/**
 * /projects/shoots — the shoot planner, as a list or a month calendar.
 *
 * Seeing it needs `shoots.view`; planning, changing, cancelling and marking done need
 * `shoots.edit`. A shoot's time already counts in its crew's load (the domain adds it),
 * so nothing here adds it again.
 *
 * In the address: view (list | calendar), month, status, client, crew, shoot (the open one).
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, CalendarDays, Camera, Check, List, MapPin, Pencil, Plus, RotateCcw, TriangleAlert } from 'lucide-react';
import { useAct, useView } from '@/data';
import { setShootStatus } from '@/data/actions';
import { taskInfo } from '@/data/select';
import type { ISODate, Shoot } from '@/domain/types';
import { eachDay, endOfWeek, fmtDayMonth, fmtDuration, fmtLong, fmtMonth, fmtTime, fmtWeekdayDate, isMonthKey, monthEnd, monthKey, monthStart, plural, startOfWeek, weekday, WEEKDAYS_SHORT } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import { cn, sortBy, uniq } from '@/lib/util';
import { useOpenTask } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import {
  AvatarStack,
  Banner,
  BoardChip,
  Button,
  buttonClass,
  Card,
  Combobox,
  confirm,
  DL,
  Drawer,
  DueChip,
  EmptyState,
  ListRow,
  MonthPicker,
  NoAccess,
  PageHeader,
  Pill,
  SectionLabel,
  Segmented,
  Spacer,
  Table,
  Tag,
  TBody,
  Td,
  Th,
  THead,
  Toolbar,
  Tr,
  Who,
  type ComboOption,
} from '@/ui';
import { Ext, ExportButton, moneyText } from './common';
import { categoryName, EXPENSE_STATUS } from './expensesLib';
import { ShootDialog, type ShootDraft } from './ShootDialog';
import { crewNote, isShootStatus, isUnmarked, mapLink, SHOOT_STATUS, SHOOT_STATUSES, shootClashes, shootCsv, shootMinutes, timeRange, type ShootClash } from './shootsLib';

const OTHER_KEYS = ['shoot', 'view', 'month'] as const;

export default function Shoots() {
  const v = useView();
  if (!v.can('shoots.view')) {
    return (
      <>
        <PageHeader title="Shoots" />
        <NoAccess what="the shoot planner" />
      </>
    );
  }
  return <ShootsPage />;
}

function StatusPill({ shoot, today }: { shoot: Shoot; today: ISODate }) {
  if (isUnmarked(shoot, today)) {
    return (
      <Pill tone="warn" icon={TriangleAlert}>
        Not marked done
      </Pill>
    );
  }
  const meta = SHOOT_STATUS[shoot.status];
  return <Pill tone={meta.tone}>{meta.label}</Pill>;
}

function ShootsPage() {
  const v = useView();
  const q = useQuery();
  const run = useAct();
  const edit = v.can('shoots.edit');
  const [form, setForm] = useState<{ shoot: Shoot | null; draft: ShootDraft | null } | null>(null);

  const view = q.get('view') === 'calendar' ? 'calendar' : 'list';
  const month = isMonthKey(q.get('month')) ? q.get('month') : v.month;
  const status = isShootStatus(q.get('status')) ? q.get('status') : '';
  const client = q.get('client');
  const crew = q.get('crew');

  const inMonth = useMemo(() => v.shoots.filter((s) => monthKey(s.date) === month), [v.shoots, month]);
  const rows = useMemo(
    () =>
      sortBy(
        inMonth.filter((s) => (!status || s.status === status) && (!client || s.clientId === client) && (!crew || s.crewIds.includes(crew))),
        (s) => s.date,
        (s) => s.start,
      ),
    [inMonth, status, client, crew],
  );
  // What a planned shoot still to come runs into, so the list can say so before the day.
  const clashes = useMemo(() => {
    const m = new Map<string, ShootClash[]>();
    for (const s of rows) if (s.status === 'planned' && s.date >= v.today) m.set(s.id, shootClashes(v, s));
    return m;
  }, [rows, v]);

  // The task and lead drawers open over this page; one drawer at a time.
  const open = q.get('shoot') && !q.has('task') && !q.has('lead') ? (v.shoots.find((s) => s.id === q.get('shoot')) ?? null) : null;
  const missing = !!q.get('shoot') && !q.has('task') && !q.has('lead') && !open;

  const clients = useMemo<ComboOption[]>(
    () =>
      sortBy(
        uniq(v.shoots.map((s) => s.clientId).filter((id): id is string => !!id)).map((id) => ({ value: id, label: v.clientLabel(id)?.name ?? 'A client' })),
        (o) => o.label,
      ),
    [v],
  );
  const people = useMemo<ComboOption[]>(
    () => sortBy(uniq(v.shoots.flatMap((s) => s.crewIds)), (id) => v.name(id)).map((id) => ({ value: id, label: v.name(id), tone: v.user(id)?.tone, avatar: true, sub: v.member(id)?.title })),
    [v],
  );

  const markDone = (s: Shoot) => run(() => setShootStatus(s.id, 'done'), 'Shoot marked done');
  const reopen = (s: Shoot) => run(() => setShootStatus(s.id, 'planned'), 'Shoot is planned again');
  const cancel = async (s: Shoot) => {
    if (!(await confirm({ title: `Cancel “${s.title}”?`, body: 'The crew are told, and its time comes off their load. A cancelled shoot cannot be edited; plan it again if it comes back.', confirmLabel: 'Cancel shoot', cancelLabel: 'Keep it', danger: true }))) return;
    await run(() => setShootStatus(s.id, 'cancelled'), 'Shoot cancelled');
  };
  const planAgain = (s: Shoot) =>
    setForm({ shoot: null, draft: { clientId: s.clientId, title: s.title, start: s.start, end: s.end, location: s.location, crewIds: s.crewIds, talent: s.talent, kit: s.kit, notes: s.notes, taskIds: s.taskIds, date: s.date >= v.today ? s.date : v.today } });

  const filtersOn = q.activeCount(OTHER_KEYS) > 0;
  const planned = inMonth.filter((s) => s.status === 'planned').length;

  return (
    <>
      <PageHeader
        title="Shoots"
        sub={`${plural(inMonth.length, 'shoot')} in ${fmtMonth(month)}${planned ? ` · ${planned} still planned` : ''}`}
        actions={
          edit ? (
            <Button variant="primary" icon={Plus} onClick={() => setForm({ shoot: null, draft: null })}>
              Plan a shoot
            </Button>
          ) : null
        }
      />

      <Toolbar>
        <Segmented
          aria-label="View"
          size="sm"
          value={view}
          onChange={(x) => q.set({ view: x === 'list' ? null : x })}
          options={[
            { value: 'list', label: <span className="inline-flex items-center gap-1.5"><List size={14} aria-hidden="true" /> List</span> },
            { value: 'calendar', label: <span className="inline-flex items-center gap-1.5"><CalendarDays size={14} aria-hidden="true" /> Calendar</span> },
          ]}
        />
        <MonthPicker value={month} onChange={(m) => q.set({ month: m === v.month ? null : m })} today={v.today} />
        <Combobox variant="chip" label="Status" value={status || null} onChange={(s) => q.set({ status: s })} options={SHOOT_STATUSES.map((s) => ({ value: s, label: SHOOT_STATUS[s].label }))} clearable />
        <Combobox variant="chip" label="Client" value={client || null} onChange={(id) => q.set({ client: id })} options={clients} clearable />
        <Combobox variant="chip" label="Crew" value={crew || null} onChange={(id) => q.set({ crew: id })} options={people} clearable searchable />
        {filtersOn ? (
          <Button size="sm" variant="ghost" onClick={() => q.clear(OTHER_KEYS)}>
            Clear filters
          </Button>
        ) : null}
        <Spacer />
        <SaveViewButton suggestedName={view === 'calendar' ? 'Shoot calendar' : 'Shoots'} />
        <ExportButton filename={`shoots-${month}`} rows={() => shootCsv(v, rows)} noun="shoot" />
      </Toolbar>

      {view === 'calendar' ? (
        <ShootCalendar month={month} shoots={rows} clashes={clashes} onOpen={(id) => q.set({ shoot: id }, { push: true })} onPlan={edit ? (date) => setForm({ shoot: null, draft: { date } }) : undefined} />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={Camera}
            title={inMonth.length === 0 ? `No shoots in ${fmtMonth(month)}` : 'No shoots match these filters'}
            body={inMonth.length === 0 ? (edit ? 'Plan one, or look at another month.' : 'Look at another month. Shoots are planned by the leads.') : 'Take a filter off to see the rest of the month.'}
            action={inMonth.length === 0 ? null : <Button onClick={() => q.clear(OTHER_KEYS)}>Clear filters</Button>}
          />
        </Card>
      ) : (
        <Card pad={false}>
          <Table aria-label="Shoots">
            <THead>
              <tr>
                <Th width={124}>Date</Th>
                <Th width={168}>Time</Th>
                <Th>Shoot</Th>
                <Th width={190}>Location</Th>
                <Th width={128}>Crew</Th>
                <Th width={170}>Equipment</Th>
                <Th width={66} align="right">
                  Tasks
                </Th>
                <Th width={150}>Status</Th>
              </tr>
            </THead>
            <TBody>
              {rows.map((s) => {
                const hit = clashes.get(s.id) ?? [];
                return (
                  <Tr key={s.id} onClick={() => q.set({ shoot: s.id }, { push: true })} selected={open?.id === s.id}>
                    <Td num className={s.date === v.today ? 'font-semibold' : undefined}>
                      {s.date === v.today ? 'Today' : fmtWeekdayDate(s.date)}
                    </Td>
                    <Td num>{timeRange(s)}</Td>
                    <Td>
                      <div className={cn('truncate font-semibold', s.status === 'cancelled' && 'text-ink3 line-through')}>{s.title}</div>
                      <div className="truncate text-xs text-ink3">{v.clientLabel(s.clientId)?.name ?? 'No client'}</div>
                    </Td>
                    <Td>{s.location || <span className="text-ink3">Not set</span>}</Td>
                    <Td>
                      {s.crewIds.length ? (
                        <AvatarStack people={s.crewIds.map((id) => ({ name: v.name(id), tone: v.user(id)?.tone }))} max={4} />
                      ) : (
                        <span className="text-ink3">No crew</span>
                      )}
                    </Td>
                    <Td>{s.kit.length ? s.kit.join(', ') : <span className="text-ink3">None listed</span>}</Td>
                    <Td num align="right" className={s.taskIds.length ? '' : 'text-ink3'}>
                      {s.taskIds.length}
                    </Td>
                    <Td>
                      <span className="inline-flex items-center gap-1.5">
                        <StatusPill shoot={s} today={v.today} />
                        {hit.length ? (
                          <Pill tone="warn" icon={TriangleAlert}>
                            {plural(hit.length, 'clash', 'clashes')}
                          </Pill>
                        ) : null}
                      </span>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        </Card>
      )}

      <ShootDrawer
        shoot={open}
        missing={missing}
        onClose={() => q.set({ shoot: null })}
        onEdit={(s) => setForm({ shoot: s, draft: null })}
        onDone={markDone}
        onCancel={cancel}
        onReopen={reopen}
        onPlanAgain={planAgain}
        busy={run.pending}
      />
      <ShootDialog
        open={!!form}
        onOpenChange={(o) => !o && setForm(null)}
        shoot={form?.shoot}
        draft={form?.draft}
        onSaved={(s) => {
          // A new shoot may land in another month: go to where it is.
          if (!form?.shoot && monthKey(s.date) !== month) q.set({ month: monthKey(s.date) === v.month ? null : monthKey(s.date) });
        }}
      />
    </>
  );
}

function ShootCalendar({ month, shoots, clashes, onOpen, onPlan }: { month: string; shoots: Shoot[]; clashes: Map<string, ShootClash[]>; onOpen: (id: string) => void; onPlan?: (date: ISODate) => void }) {
  const v = useView();
  const first = startOfWeek(monthStart(month));
  const days = eachDay(first, endOfWeek(monthEnd(month)));
  const weeks: ISODate[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  const byDay = new Map<ISODate, Shoot[]>();
  for (const s of shoots) byDay.set(s.date, [...(byDay.get(s.date) ?? []), s]);
  const holidays = new Map(v.holidays.map((h) => [h.date, h.name]));

  return (
    <Card pad={false} className="overflow-hidden">
      <div role="grid" aria-label={`Shoots in ${fmtMonth(month)}`}>
        <div role="row" className="grid grid-cols-7 border-b border-line bg-[#fbfafb]">
          {weeks[0].map((d) => (
            <div key={d} role="columnheader" className="px-2.5 py-2 text-xs font-semibold tracking-[0.06em] text-ink3 uppercase">
              {WEEKDAYS_SHORT[weekday(d)]}
            </div>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week[0]} role="row" className="grid grid-cols-7 border-b border-line2 last:border-b-0">
            {week.map((d) => {
              const inside = monthKey(d) === month;
              const list = byDay.get(d) ?? [];
              const holiday = holidays.get(d);
              const off = !v.cal.holidays.has(d) && v.cal.off.has(weekday(d));
              return (
                <div key={d} role="gridcell" aria-label={fmtLong(d)} className={cn('group/day flex min-h-[112px] min-w-0 flex-col gap-1 border-r border-line2 p-1.5 last:border-r-0', !inside && 'bg-[#fbfafb]', (off || holiday) && inside && 'bg-bg')}>
                  <div className="flex h-6 items-center gap-1.5">
                    <span className={cn('num grid h-6 min-w-6 place-items-center rounded-full px-1 text-xs font-semibold', d === v.today ? 'bg-focus text-on-focus' : inside ? 'text-ink2' : 'text-ink3')}>{Number(d.slice(8))}</span>
                    {holiday ? <span className="truncate text-2xs text-ink3">{holiday}</span> : null}
                    {onPlan && inside ? (
                      <button
                        type="button"
                        aria-label={`Plan a shoot on ${fmtDayMonth(d)}`}
                        onClick={() => onPlan(d)}
                        className="ui-press ml-auto grid size-6 place-items-center rounded-[6px] text-ink3 opacity-0 group-hover/day:opacity-100 hover:bg-line2 hover:text-ink focus-visible:opacity-100"
                      >
                        <Plus size={13} />
                      </button>
                    ) : null}
                  </div>
                  {list.map((s) => {
                    const hit = clashes.get(s.id)?.length ?? 0;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onOpen(s.id)}
                        title={`${s.title} · ${timeRange(s)}`}
                        className={cn(
                          'ui-press flex min-w-0 flex-col rounded-[8px] border px-1.5 py-1 text-left',
                          s.status === 'cancelled' ? 'border-line2 bg-white text-ink3 line-through' : s.status === 'done' ? 'border-line bg-white' : 'border-soft-line bg-soft-wash',
                        )}
                      >
                        <span className="num text-2xs text-ink3 no-underline">
                          {fmtTime(s.start)}
                          {s.status === 'done' ? ' · done' : s.status === 'cancelled' ? ' · cancelled' : hit ? ` · ${plural(hit, 'clash', 'clashes')}` : ''}
                        </span>
                        <span className="truncate text-xs font-semibold">{s.title}</span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {shoots.length === 0 ? <p className="border-t border-line px-[18px] py-3 text-sm text-ink3">No shoots in {fmtMonth(month)}{onPlan ? '. Point at a day and press + to plan one.' : '.'}</p> : null}
    </Card>
  );
}

function ShootDrawer({
  shoot,
  missing,
  onClose,
  onEdit,
  onDone,
  onCancel,
  onReopen,
  onPlanAgain,
  busy,
}: {
  shoot: Shoot | null;
  missing: boolean;
  onClose: () => void;
  onEdit: (s: Shoot) => void;
  onDone: (s: Shoot) => void;
  onCancel: (s: Shoot) => void;
  onReopen: (s: Shoot) => void;
  onPlanAgain: (s: Shoot) => void;
  busy: boolean;
}) {
  const v = useView();
  const openTask = useOpenTask();
  if (!shoot) {
    return (
      <Drawer open={missing} onOpenChange={(o) => !o && onClose()} title="Shoot not found">
        <EmptyState compact icon={Camera} title="This shoot is not here" body="It may have been removed, or the link is wrong." />
      </Drawer>
    );
  }
  const s = shoot;
  const edit = v.can('shoots.edit');
  const live = s.status !== 'cancelled';
  const clashes = live && s.date >= v.today && s.status === 'planned' ? shootClashes(v, s) : [];
  const holiday = clashes.find((c) => c.kind === 'holiday');
  const map = mapLink(s.location);
  const tasks = s.taskIds.map((id) => v.tasks.find((t) => t.id === id)).filter((t): t is NonNullable<typeof t> => !!t);
  const hidden = s.taskIds.length - tasks.length;
  const expenses = sortBy(v.expenses.filter((e) => e.shootId === s.id), { by: (e) => e.spentOn, desc: true });
  const canClaim = v.scope('expenses.view') !== 'none';
  const seesAll = v.scope('expenses.view') === 'all';

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      width={520}
      title={s.title}
      sub={v.clientLabel(s.clientId)?.name ?? 'No client'}
      headerRight={<StatusPill shoot={s} today={v.today} />}
      footer={
        edit ? (
          <>
            {s.status === 'planned' ? (
              <Button variant="ghost" icon={Ban} onClick={() => onCancel(s)} disabled={busy}>
                Cancel shoot
              </Button>
            ) : null}
            <span className="flex-1" />
            {s.status === 'cancelled' ? (
              <Button variant="dark" icon={RotateCcw} onClick={() => onPlanAgain(s)} disabled={busy}>
                Plan it again
              </Button>
            ) : (
              <Button icon={Pencil} onClick={() => onEdit(s)} disabled={busy}>
                Edit
              </Button>
            )}
            {s.status === 'done' ? (
              <Button icon={RotateCcw} onClick={() => onReopen(s)} disabled={busy}>
                Not done after all
              </Button>
            ) : null}
            {s.status === 'planned' && s.date <= v.today ? (
              <Button variant="dark" icon={Check} onClick={() => onDone(s)} disabled={busy}>
                Mark done
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {s.status === 'cancelled' ? <Banner tone="neutral" icon={Ban} title="This shoot was cancelled">Its time is off the crew’s load. {edit ? 'To bring it back, plan it again.' : ''}</Banner> : null}
      {isUnmarked(s, v.today) ? <Banner tone="warn" title="The day has passed and nobody marked this shoot">{edit ? 'Mark it done, or cancel it if it did not happen.' : 'Whoever plans shoots can mark it done or cancel it.'}</Banner> : null}
      {clashes.length ? (
        <Banner tone="warn" title={`${plural(clashes.length, 'clash', 'clashes')} on this shoot`}>
          {holiday && holiday.kind === 'holiday' ? `The day is a holiday (${holiday.name}). ` : ''}See the crew below. A clash is a warning; the shoot stays planned.
        </Banner>
      ) : null}

      <DL
        items={[
          { label: 'Date', value: fmtLong(s.date) },
          { label: 'Time', value: `${timeRange(s)} · ${fmtDuration(shootMinutes(s))}` },
          {
            label: 'Location',
            wide: true,
            value: s.location ? (
              <>
                <span className="inline-flex items-center gap-1 font-normal">
                  <MapPin size={13} aria-hidden="true" className="text-ink3" /> {s.location}
                </span>
                {map ? <Ext href={map}>Open the map</Ext> : null}
              </>
            ) : (
              <span className="text-ink3">Not set</span>
            ),
          },
          { label: 'On camera', value: s.talent || <span className="text-ink3">Not set</span>, wide: true },
        ]}
      />

      <div>
        <SectionLabel>Crew · {s.crewIds.length}</SectionLabel>
        {s.crewIds.length === 0 ? (
          <p className="mt-1.5 text-base text-ink3">Nobody is on the crew yet.</p>
        ) : (
          <ul aria-label="Crew" className="mt-2 flex flex-col gap-2">
            {s.crewIds.map((id) => {
              const p = v.person(id);
              const mine = clashes.filter((c) => c.kind !== 'holiday' && c.userId === id);
              return (
                <li key={id} className="flex items-center gap-2">
                  <Who name={p?.name ?? v.name(id)} tone={p?.tone} sub={p ? (p.active ? p.title : 'No longer here') : undefined} className="min-w-0 flex-1" />
                  {mine.map((c, i) => (
                    <Pill key={i} tone="warn">
                      {crewNote(c)}
                    </Pill>
                  ))}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div>
        <SectionLabel>Equipment · {s.kit.length}</SectionLabel>
        {s.kit.length ? (
          <ul aria-label="Equipment" className="mt-2 flex flex-wrap gap-1.5">
            {s.kit.map((k) => (
              <li key={k}>
                <Tag>{k}</Tag>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 text-base text-ink3">Nothing listed.</p>
        )}
      </div>

      {s.notes ? (
        <div>
          <SectionLabel>Notes</SectionLabel>
          <p className="mt-1.5 text-base whitespace-pre-wrap">{s.notes}</p>
        </div>
      ) : null}

      <div>
        <SectionLabel>Linked tasks · {s.taskIds.length}</SectionLabel>
        {tasks.length === 0 && hidden === 0 ? <p className="mt-1.5 text-base text-ink3">No task is linked to this shoot.</p> : null}
        {tasks.length ? (
          <div className="mt-2 overflow-hidden rounded-[12px] border border-line">
            {tasks.map((t) => {
              const info = taskInfo(v, t);
              return (
                <ListRow key={t.id} onClick={() => openTask(t.id)} done={!!t.completedAt} className="h-auto min-h-[52px] gap-2.5 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-base font-medium">{t.title}</div>
                    <div className="flex items-center gap-2 text-xs text-ink3">
                      {info.board ? <BoardChip color={info.board.color}>{info.board.name}</BoardChip> : null}
                      <span className="truncate">{t.cancelledAt ? 'Dropped' : (info.stage?.name ?? '')}</span>
                    </div>
                  </div>
                  <DueChip tone={info.due.tone}>{info.due.label}</DueChip>
                </ListRow>
              );
            })}
          </div>
        ) : null}
        {hidden > 0 ? <p className="mt-1.5 text-xs text-ink3">{plural(hidden, 'more task')} linked that you cannot see.</p> : null}
      </div>

      <div>
        <SectionLabel
          action={
            canClaim && live ? (
              <Link to={`/hr/expenses?new=1&shootId=${s.id}`} className={buttonClass({ size: 'xs', variant: 'soft' })}>
                Add an expense
              </Link>
            ) : undefined
          }
        >
          Expenses · {expenses.length}
        </SectionLabel>
        {expenses.length === 0 ? (
          <p className="mt-1.5 text-base text-ink3">{seesAll ? 'Nothing has been claimed against this shoot.' : 'You have not claimed anything against this shoot.'}</p>
        ) : (
          <>
            <ul aria-label="Expenses on this shoot" className="mt-2 flex flex-col">
              {expenses.map((e) => (
                <li key={e.id} className="flex items-center gap-2.5 border-t border-line2 py-2 text-base first:border-t-0">
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{e.note || e.payee || categoryName(v, e.categoryId)}</div>
                    <div className="truncate text-xs text-ink3">
                      {[categoryName(v, e.categoryId), v.name(e.submittedBy), fmtDayMonth(e.spentOn)].join(' · ')}
                    </div>
                  </div>
                  <Pill tone={EXPENSE_STATUS[e.status].tone}>{EXPENSE_STATUS[e.status].label}</Pill>
                  <span className="num w-[88px] text-right font-semibold">{fmtMoney(e.amount, e.currency)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-1 flex items-center justify-between border-t border-line pt-2 text-base">
              <span className="text-ink3">{seesAll ? 'Claimed in all' : 'Your claims'} (rejected ones left out)</span>
              <span className="num font-semibold">{moneyText(expenses.filter((e) => e.status !== 'rejected'))}</span>
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}
