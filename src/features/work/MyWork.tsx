/**
 * My work: the signed-in person's day, week or month.
 *
 * Late first, then what was carried over from earlier months, then today, then reviews
 * waiting on them, then what is coming, then work of theirs that waits on someone else.
 * Every task sits in exactly one section. The days and their totals come from the same
 * load, so a list and the meter above it cannot disagree. A lead sees their own work here,
 * not the team's.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { CalendarClock, Timer } from 'lucide-react';
import { useAct, useNow, useView, type View } from '@/data';
import { scheduleStep } from '@/data/actions';
import { liveMinutes } from '@/domain/timer';
import type { ID, ISODate } from '@/domain/types';
import { fmtDuration, fmtLong, fmtMonth, fmtRange, fmtRelative, fmtWeekdayDate, fmtWeekdayDay, maxDate, minDate, monthEnd, plural, startOfWeek, addDays } from '@/lib/dates';
import { cn } from '@/lib/util';
import { useQuery } from '@/shell/params';
import { SaveViewButton } from '@/shell/views';
import { LeftTimerNotice, timersFor } from '@/widgets/TaskTimer';
import { Banner, Button, Card, CardHeader, Collapsible, EmptyState, FilterChip, GroupHeader, Meter, NoAccess, PageHeader, Progress, Segmented, Spacer, Toolbar } from '@/ui';
import { loadWords, myWork, type DayCell, type DaySection, type MyWork as Model, type Range, type WorkRow } from './lib';
import { LoadLine, LoadWord, LogTimeDialog, ShootLine, TaskLine, useLoggable, type LogTarget } from './parts';

const RANGES: Array<{ value: Range; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
];

export default function MyWork() {
  const v = useView();
  if (!v.can('tasks.view')) {
    return (
      <>
        <PageHeader title="My work" />
        <NoAccess what="tasks" body="Your role does not include project work. Ask the workspace owner if it should." />
      </>
    );
  }
  return <Page />;
}

// ---------------------------------------------------------------- sections

interface SectionProps {
  /** The section's name for assistive tech and tests. */
  name: string;
  title?: ReactNode;
  count: number;
  tone?: 'bad';
  right?: ReactNode;
  /** One line that says what would appear here. */
  empty: string;
  children: ReactNode;
}

function Section({ name, title, count, tone, right, empty, children }: SectionProps) {
  return (
    <section aria-label={name} className="border-b border-line2 last:border-b-0">
      <GroupHeader tone={count > 0 ? tone : undefined} count={count} action={right}>
        {title ?? name}
      </GroupHeader>
      {count === 0 ? <p className="px-[18px] py-3 text-sm text-ink3">{empty}</p> : children}
    </section>
  );
}

function Rows({ rows, m, onLog, showDay }: { rows: WorkRow[]; m: Model; onLog?: (id: ID) => void; showDay?: boolean }) {
  return (
    <>
      {rows.map((r) => (r.kind === 'shoot' ? <ShootLine key={r.key} row={r} showDay={showDay} /> : <TaskLine key={r.key} row={r} rounds={m.rounds} onLog={onLog} showDay={showDay} />))}
    </>
  );
}

/** The right end of a day's header: its hours against capacity. */
function DayLoad({ cell, name }: { cell: DayCell | null; name: string }) {
  if (!cell) return null;
  return (
    <span className="flex items-center gap-2">
      <LoadLine cell={cell} label={`Load on ${name}`} className="w-[190px]" />
      <LoadWord cell={cell} />
    </span>
  );
}

// ---------------------------------------------------------------- the strip above the list

function Figure({ label, value, sub, children, className }: { label: string; value: ReactNode; sub?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0 px-4', className)}>
      <div className="truncate text-[11.5px] text-ink3">{label}</div>
      <div className="num text-2xl font-semibold tracking-[-0.015em]">{value}</div>
      {children}
      {sub ? <div className="truncate text-xs text-ink3">{sub}</div> : null}
    </div>
  );
}

function Strip({ m }: { m: Model }) {
  const v = useView();
  const now = useNow(30_000);
  const cell = m.todayCell;
  // What a running timer has counted since it was started is not on its entry yet: it is time logged all the same.
  const timing = timersFor(v).running;
  const counting = timing.reduce((n, l) => n + liveMinutes(l, now, v.tz) - l.minutes, 0);
  const today = m.logged.today + counting;
  return (
    <Card pad={false} className="grid flex-none grid-cols-[minmax(0,1.5fr)_repeat(4,minmax(0,1fr))] divide-x divide-line py-3.5" aria-label="Today at a glance" role="group">
      <Figure
        label="Today’s load"
        value={
          cell ? (
            <>
              {fmtDuration(cell.minutes)}
              {cell.cap.minutes > 0 ? <small className="text-[14px] font-medium tracking-normal text-ink2"> of {fmtDuration(cell.cap.minutes)}</small> : null}
            </>
          ) : (
            '—'
          )
        }
        sub={cell ? cell.word : 'You have no seat in this workspace’s capacity.'}
      >
        {cell ? (
          <span className="my-1.5 flex">
            <Meter value={cell.minutes} max={cell.cap.minutes} label="Today’s load against capacity" />
          </span>
        ) : null}
      </Figure>
      <Figure label="Logged today" value={fmtDuration(today)} sub={timing.length ? 'with the timer that is running' : today ? 'time you have logged' : 'nothing logged yet'} />
      <Figure label="Logged this week" value={fmtDuration(m.logged.week + counting)} sub="Monday to today" />
      <Figure label="Done this week" value={m.doneThisWeek} sub={m.doneThisWeek === 1 ? 'step finished' : 'steps finished'} />
      <Figure label="Handed to you today" value={m.handed.length} sub={m.handed.length ? 'marked “New today” below' : 'nothing new yet'} />
    </Card>
  );
}

/** Today is over capacity: say by how much, and offer the one move that helps without touching a deadline. */
function OverToday({ m, v }: { m: Model; v: View }) {
  const run = useAct();
  const cell = m.todayCell;
  if (!cell || cell.tone !== 'over') return null;
  const open = cell.load?.openMinutes ?? 0;
  if (open <= 0) return null; // over, but all of it is already done
  const over = cell.cap.minutes > 0 ? `You are ${fmtDuration(cell.minutes - cell.cap.minutes)} over today.` : `${cell.away || 'You are away'} today, with ${fmtDuration(open)} still to do.`;
  const s = m.suggestion;
  if (!s) {
    return (
      <Banner tone="warn" title={over}>
        Nothing on today can wait without touching a deadline, or the days before it are full too. Tell your lead what should move.
      </Banner>
    );
  }
  const due = v.tasks.find((t) => t.id === s.taskId)?.dueOn;
  return (
    <Banner
      tone="warn"
      title={over}
      action={
        <Button size="sm" variant="dark" icon={CalendarClock} loading={run.pending} onClick={() => void run(() => scheduleStep(s.taskId, s.stageId, { plannedOn: s.toDay }), `Moved to ${fmtWeekdayDate(s.toDay)}`)}>
          Move it to {fmtWeekdayDay(s.toDay)}
        </Button>
      }
    >
      “{s.title}” takes {fmtDuration(s.minutes)}{due ? ` and is not due until ${fmtWeekdayDate(due)}` : ''}. {fmtWeekdayDate(s.toDay)} has room for it.
    </Banner>
  );
}

// ---------------------------------------------------------------- the side column

function WeekCard({ m, today }: { m: Model; today: ISODate }) {
  const days = m.week.filter((c) => c.cap.minutes > 0 || c.minutes > 0 || c.cap.reason === 'leave' || c.cap.reason === 'holiday');
  let minutes = 0;
  let capacity = 0;
  for (const c of m.week) {
    minutes += c.minutes;
    capacity += c.cap.minutes;
  }
  return (
    <Card>
      <CardHeader title="This week" sub={`${loadWords(minutes, capacity)} planned`} />
      {days.length === 0 ? (
        <p className="text-sm text-ink3">No working days this week.</p>
      ) : (
        <ul className="flex flex-col gap-2.5" aria-label="This week, day by day">
          {days.map((c) => (
            <li key={c.date}>
              <div className="flex items-baseline gap-2 text-sm">
                <span className={cn('num flex-none whitespace-nowrap', c.date === today ? 'font-semibold text-ink' : 'text-ink2')}>
                  {fmtWeekdayDay(c.date)}
                  {c.date === today ? ' · today' : ''}
                </span>
                <span className="num min-w-0 flex-1 truncate text-right font-medium">{loadWords(c.minutes, c.cap.minutes)}</span>
              </div>
              <div className="mt-1 flex">
                <Meter value={c.minutes} max={c.cap.minutes} label={`Load on ${fmtWeekdayDate(c.date)}`} thin />
              </div>
              <div className={cn('mt-0.5 text-xs', c.tone === 'over' ? 'font-medium text-action-ink' : c.tone === 'tight' ? 'font-medium text-amber' : 'text-ink3')}>{c.word}</div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ClientsCard({ m, v }: { m: Model; v: View }) {
  const items = m.todayCell?.load?.items ?? [];
  const byClient = new Map<string, { name: string; minutes: number }>();
  for (const it of items) {
    const key = it.clientId ?? '';
    const cur = byClient.get(key) ?? { name: v.clientLabel(it.clientId)?.name ?? 'Internal', minutes: 0 };
    cur.minutes += it.minutes;
    byClient.set(key, cur);
  }
  const list = [...byClient.values()].sort((a, b) => b.minutes - a.minutes);
  const top = list[0]?.minutes ?? 0;
  return (
    <Card>
      <CardHeader title="Today by client" sub="Where today’s hours are planned" />
      {list.length === 0 ? (
        <p className="text-sm text-ink3">Nothing is planned for today. Each client with work on your day shows here with its hours.</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {list.map((c) => (
            <li key={c.name}>
              <div className="flex items-baseline gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span className="num flex-none font-medium">{fmtDuration(c.minutes)}</span>
              </div>
              <div className="mt-1 flex">
                <Progress value={c.minutes} max={top} label={`${c.name}: ${fmtDuration(c.minutes)} today`} thin />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- the page

interface WeekGroup {
  monday: ISODate;
  from: ISODate;
  to: ISODate;
  days: DaySection[];
}

/** The days after today, gathered into weeks for the month view. */
function byWeek(days: DaySection[], lastDay: ISODate): WeekGroup[] {
  const out: WeekGroup[] = [];
  for (const d of days) {
    const monday = startOfWeek(d.date);
    let g = out[out.length - 1];
    if (!g || g.monday !== monday) out.push((g = { monday, from: d.date, to: minDate(addDays(monday, 6), lastDay), days: [] }));
    g.days.push(d);
  }
  return out;
}

function Page() {
  const v = useView();
  const q = useQuery();
  const raw = q.get('range');
  const range: Range = raw === 'week' || raw === 'month' ? raw : 'today';
  const onlyNew = q.get('only') === 'new';
  const [log, setLog] = useState<LogTarget>(null);
  const loggable = useLoggable();
  const m = useMemo(() => myWork(v, range), [v, range]);

  const logRow = loggable.length > 0 ? (id: ID) => setLog(id) : undefined;
  const upcoming = m.days.reduce((n, d) => n + d.rows.length, 0);
  const nothing = m.late.length + m.carriedCount + m.today.length + m.queued.length + m.review.length + m.waiting.length + upcoming + m.done.length === 0;
  const weeks = range === 'month' ? byWeek(m.days, monthEnd(v.month)) : [];
  const summary = [m.late.length ? `${m.late.length} late` : '', m.carriedCount ? `${m.carriedCount} carried over` : '', `${m.today.length} today`, m.review.length ? `${m.review.length} to review` : ''].filter(Boolean).join(' · ');

  return (
    <>
      <PageHeader
        title="My work"
        sub={`${fmtLong(v.today)} · ${summary}`}
        actions={
          loggable.length > 0 ? (
            <Button variant="primary" icon={Timer} onClick={() => setLog('pick')}>
              Log time
            </Button>
          ) : null
        }
      />
      <Toolbar>
        <Segmented aria-label="Range" value={range} onChange={(r) => q.set({ range: r === 'today' ? null : r })} options={RANGES} />
        <FilterChip label={`Handed to you today · ${m.handed.length}`} active={onlyNew} onClick={() => q.set({ only: onlyNew ? null : 'new' })} />
        <Spacer />
        <SaveViewButton suggestedName={range === 'today' ? 'My day' : range === 'week' ? 'My week' : 'My month'} />
      </Toolbar>

      <Strip m={m} />
      <LeftTimerNotice />
      <OverToday m={m} v={v} />

      <div className="grid flex-none grid-cols-[minmax(0,1fr)_300px] items-start gap-4">
        <Card pad={false} className="overflow-hidden">
          {onlyNew ? (
            m.handed.length === 0 ? (
              <EmptyState
                title="Nothing was handed to you today"
                body="A task shows here on the day someone moves it to a stage you own, gives you one of its steps or adds it for you."
                action={
                  <Button variant="outline" onClick={() => q.set({ only: null })}>
                    Show all my work
                  </Button>
                }
              />
            ) : (
              <Section name="Handed to you today" count={m.handed.length} empty="">
                <Rows rows={m.handed} m={m} onLog={logRow} />
              </Section>
            )
          ) : nothing ? (
            <EmptyState title="Nothing is in your hands" body="Tasks show here when a stage you own comes up: late work first, then today’s, then reviews waiting on you, and work of yours that is waiting on a reviewer or a client." />
          ) : (
            <>
              <Section name="Late" count={m.late.length} tone="bad" empty="Nothing is late. A task lands here when its due date passes while it is still in your hands.">
                <Rows rows={m.late} m={m} onLog={logRow} />
              </Section>

              {m.carriedCount > 0 ? (
                <Section name="Carried over from earlier months" count={m.carriedCount} tone="bad" empty="">
                  {m.carried.map((g) => (
                    <div key={g.month} role="group" aria-label={`Carried over from ${fmtMonth(g.month)}`}>
                      <div className="flex h-8 items-center gap-2 border-b border-line2 px-[18px] text-xs font-semibold text-ink2">
                        <span>{fmtMonth(g.month)}</span>
                        <span className="num text-ink3">{g.rows.length}</span>
                        <span className="font-normal text-ink3">promised for that month, still open</span>
                      </div>
                      <Rows rows={g.rows} m={m} onLog={logRow} />
                    </div>
                  ))}
                </Section>
              ) : null}

              <Section name="Today" count={m.today.length} right={<DayLoad cell={m.todayCell} name="today" />} empty="Nothing is planned for today. Work whose step falls on today shows here, in the order it is due.">
                <Rows rows={m.today} m={m} onLog={logRow} />
              </Section>

              <Section name="To review" count={m.review.length} empty="Nothing is waiting for your review. Work shows here when someone sends it to a review stage you own.">
                <Rows rows={m.review} m={m} onLog={logRow} />
              </Section>

              {m.queued.length > 0 ? (
                <Section name="Planned for today, waiting on an earlier step" count={m.queued.length} empty="">
                  <Rows rows={m.queued} m={m} onLog={logRow} />
                </Section>
              ) : null}

              {range === 'today'
                ? m.days.map((d) => (
                    <Section key={d.date} name="Coming up" title={`Coming up · ${fmtRelative(d.date, v.today)}`} count={d.rows.length} right={<DayLoad cell={d.cell} name={fmtWeekdayDate(d.date)} />} empty="">
                      <Rows rows={d.rows} m={m} onLog={logRow} />
                    </Section>
                  ))
                : null}

              {range === 'week'
                ? m.days.map((d) => (
                    <Section key={d.date} name={fmtWeekdayDate(d.date)} title={fmtRelative(d.date, v.today) === 'Tomorrow' ? `Tomorrow · ${fmtWeekdayDate(d.date)}` : fmtWeekdayDate(d.date)} count={d.rows.length} right={<DayLoad cell={d.cell} name={fmtWeekdayDate(d.date)} />} empty={d.cell?.away ? `${d.cell.away}.` : 'Nothing planned yet. Work whose step is planned for this day shows here.'}>
                      <Rows rows={d.rows} m={m} onLog={logRow} />
                    </Section>
                  ))
                : null}

              {range === 'month'
                ? weeks.map((w) => {
                    const rows = w.days.flatMap((d) => d.rows);
                    let minutes = 0;
                    let capacity = 0;
                    for (const d of w.days) {
                      minutes += d.cell?.minutes ?? 0;
                      capacity += d.cell?.cap.minutes ?? 0;
                    }
                    const label = w.monday === startOfWeek(v.today) ? 'Rest of this week' : `Week of ${fmtRange({ from: maxDate(w.monday, w.from), to: w.to })}`;
                    return (
                      <Section
                        key={w.monday}
                        name={label}
                        count={rows.length}
                        right={
                          <span className="flex w-[190px] items-center gap-2">
                            <span className="num flex-none text-sm font-semibold whitespace-nowrap">{loadWords(minutes, capacity)}</span>
                            <Meter value={minutes} max={capacity} label={`Load in the ${label.toLowerCase()}`} thin />
                          </span>
                        }
                        empty="Nothing planned yet for these days."
                      >
                        <Rows rows={rows} m={m} onLog={logRow} showDay />
                      </Section>
                    );
                  })
                : null}

              <Section name="Waiting on someone else" count={m.waiting.length} empty="Nothing of yours is with a reviewer or a client. Work you have finished shows here until it is approved, with how long it has waited.">
                <Rows rows={m.waiting} m={m} onLog={logRow} />
              </Section>

              {m.done.length > 0 ? (
                <div className="px-[18px] py-2.5">
                  <Collapsible title={range === 'today' ? 'Done today' : range === 'week' ? 'Done this week' : 'Done this month'} right={<span className="num text-xs font-semibold text-ink3">{plural(m.done.length, 'step')}</span>} defaultOpen={false}>
                    <div className="-mx-[18px] border-t border-line2">
                      <Rows rows={m.done} m={m} onLog={logRow} showDay={range !== 'today'} />
                    </div>
                  </Collapsible>
                </div>
              ) : null}
            </>
          )}
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <WeekCard m={m} today={v.today} />
          <ClientsCard m={m} v={v} />
        </div>
      </div>

      <LogTimeDialog target={log} onClose={() => setLog(null)} />
    </>
  );
}
