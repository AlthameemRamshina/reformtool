/**
 * The month on a grid, Monday first: what is due each day and what goes out, in each
 * board's colour, with holidays and who is away marked on the day. A task sits on its due
 * date whatever month it was promised for; dropped work is left off.
 */
import { useMemo } from 'react';
import { Check, Megaphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useView } from '@/data';
import { taskInfo, type TaskInfo } from '@/data/select';
import { isOpen } from '@/domain/months';
import { isWorkingDay } from '@/domain/plans';
import type { ISODate, Task, Tone } from '@/domain/types';
import { dateOfTs, eachDay, endOfWeek, fmtLong, fmtMonth, fmtTime, monthEnd, monthKey, monthStart, plural, startOfWeek, timeOfTs, WEEKDAYS_SHORT, type HHMM } from '@/lib/dates';
import { cn, sortBy } from '@/lib/util';
import { useOpenTask } from '@/shell/drawers';
import { useQuery } from '@/shell/params';
import { Avatar, Dot, linkClass, NoAccess, PageHeader, Popover } from '@/ui';
import { matchesBase, parseQuery, visibleBoards, type TaskQuery } from './filter';
import { TaskFilters } from './parts';

const SHOWN = 3;

interface CalItem {
  task: Task;
  info: TaskInfo;
  /** Due this day, goes out this day, or both. */
  due: boolean;
  publish: boolean;
  time: HHMM | null;
}

interface Away {
  name: string;
  tone: Tone;
  half: boolean;
}

function words(it: CalItem): string {
  const what = it.due && it.publish ? `Due and goes out${it.time ? ` at ${fmtTime(it.time)}` : ''}` : it.publish ? `Goes out${it.time ? ` at ${fmtTime(it.time)}` : ''}` : 'Due';
  const state = it.task.completedAt ? 'done' : it.info.late ? it.info.due.label : (it.info.stage?.name ?? '');
  return [it.task.title, it.info.client?.name, it.info.board?.name, what, state].filter(Boolean).join(' · ');
}

function Chip({ it, onOpen, wide }: { it: CalItem; onOpen: (id: string) => void; wide?: boolean }) {
  const done = !!it.task.completedAt;
  return (
    <button
      type="button"
      onClick={() => onOpen(it.task.id)}
      title={words(it)}
      aria-label={words(it)}
      className={cn('ui-press flex h-[22px] min-w-0 flex-none items-center gap-1 rounded-[6px] px-1.5 text-left text-xs hover:brightness-95', wide && 'h-7')}
      style={{ background: it.info.board?.tint ?? 'var(--color-line2)' }}
    >
      <span aria-hidden="true" className="size-1.5 flex-none rounded-full" style={{ background: it.info.board?.color ?? 'var(--brand-ink)' }} />
      {it.publish ? <Megaphone size={11} aria-hidden="true" className="flex-none text-ink2" /> : null}
      {done ? <Check size={11} strokeWidth={2.6} aria-hidden="true" className="flex-none text-green-d" /> : null}
      <span className={cn('min-w-0 flex-1 truncate', done ? 'text-ink3 line-through' : 'text-ink')}>{it.task.title}</span>
      {!done && it.info.late ? <span className="flex-none font-semibold text-action-ink">late</span> : null}
    </button>
  );
}

function Day({ date, inMonth, items, holiday, away, onOpen }: { date: ISODate; inMonth: boolean; items: CalItem[]; holiday: string | null; away: Away[]; onOpen: (id: string) => void }) {
  const v = useView();
  const today = date === v.today;
  const off = !isWorkingDay(date, v.cal);
  const more = items.length - SHOWN;
  return (
    <div role="group" aria-label={`${fmtLong(date)}${today ? ', today' : ''}`} className={cn('flex min-h-[118px] min-w-0 flex-col gap-1 border-t border-l border-line px-1.5 pt-1.5 pb-1', off || !inMonth ? 'bg-bg' : 'bg-white')}>
      <div className="flex h-[22px] flex-none items-center gap-1.5">
        <span className={cn('num grid size-[22px] flex-none place-items-center rounded-full text-xs font-semibold', today ? 'bg-focus text-on-focus' : inMonth ? 'text-ink' : 'text-ink3')}>{Number(date.slice(8))}</span>
        {today ? <span className="text-2xs font-semibold text-ink2">Today</span> : null}
        {holiday ? (
          <span className="min-w-0 truncate text-2xs font-semibold text-skyink" title={`Holiday: ${holiday}`}>
            Holiday · {holiday}
          </span>
        ) : null}
        <span className="flex-1" />
        {away.length ? (
          <Popover
            align="end"
            width={240}
            trigger={
              <button type="button" className="ui-press flex-none rounded-[5px] px-1 text-2xs font-medium text-ink3 hover:bg-line2 hover:text-ink" aria-label={`${plural(away.length, 'person', 'people')} away on ${fmtLong(date)}`}>
                {away.length} away
              </button>
            }
          >
            <div className="flex flex-col gap-2">
              <div className="text-sm font-semibold">Away on {fmtLong(date)}</div>
              <ul className="flex flex-col gap-1.5">
                {away.map((a) => (
                  <li key={a.name} className="flex items-center gap-2 text-base">
                    <Avatar size="xs" name={a.name} tone={a.tone} title="" />
                    <span className="min-w-0 flex-1 truncate">{a.name}</span>
                    {a.half ? <span className="text-xs text-ink3">half day</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          </Popover>
        ) : null}
      </div>
      {items.slice(0, more > 0 ? SHOWN - 1 : SHOWN).map((it) => (
        <Chip key={`${it.task.id}:${it.due ? 'd' : 'p'}`} it={it} onOpen={onOpen} />
      ))}
      {more > 0 ? (
        <Popover
          width={320}
          trigger={
            <button type="button" className="ui-press h-[22px] flex-none rounded-[6px] px-1.5 text-left text-xs font-semibold text-ink2 hover:bg-line2" aria-label={`${items.length - (SHOWN - 1)} more on ${fmtLong(date)}`}>
              +{items.length - (SHOWN - 1)} more
            </button>
          }
        >
          {({ close }) => (
            <div className="flex flex-col gap-2">
              <div className="text-sm font-semibold">
                {fmtLong(date)} · {items.length}
              </div>
              <div className="flex max-h-[320px] flex-col gap-1 overflow-y-auto">
                {items.map((it) => (
                  <Chip
                    key={`${it.task.id}:${it.due ? 'd' : 'p'}`}
                    it={it}
                    wide
                    onOpen={(id) => {
                      close();
                      onOpen(id);
                    }}
                  />
                ))}
              </div>
            </div>
          )}
        </Popover>
      ) : null}
    </div>
  );
}

export default function CalendarPage() {
  const v = useView();
  const q = useQuery();
  const openTask = useOpenTask();
  const allowed = v.can('tasks.view');
  // Only the filters this page offers are read: a stray `state` or `q` in the link does not hide work.
  const query = useMemo<TaskQuery>(() => ({ ...parseQuery(v, q.params), stage: '', state: '', type: '', origin: '', q: '' }), [v, q.params]);
  const month = query.month;
  const first = startOfWeek(monthStart(month));
  const last = endOfWeek(monthEnd(month));
  const days = useMemo(() => eachDay(first, last), [first, last]);

  const { byDay, dueCount, outCount, lateBefore } = useMemo(() => {
    const map = new Map<ISODate, CalItem[]>();
    let due = 0;
    let out = 0;
    let before = 0;
    const put = (d: ISODate, it: CalItem) => {
      if (d < first || d > last) return;
      map.set(d, [...(map.get(d) ?? []), it]);
    };
    for (const t of v.tasks) {
      if (t.cancelledAt || !matchesBase(v, query, t)) continue;
      const info = taskInfo(v, t);
      const outOn = t.publishAt ? dateOfTs(t.publishAt, v.tz) : null;
      const time = t.publishAt ? timeOfTs(t.publishAt, v.tz) : null;
      if (monthKey(t.dueOn) === month) due++;
      if (outOn && monthKey(outOn) === month) out++;
      if (isOpen(t) && info.late && t.dueOn < first) before++;
      if (outOn === t.dueOn) put(t.dueOn, { task: t, info, due: true, publish: true, time });
      else {
        put(t.dueOn, { task: t, info, due: true, publish: false, time: null });
        if (outOn) put(outOn, { task: t, info, due: false, publish: true, time });
      }
    }
    for (const [d, list] of map)
      map.set(
        d,
        sortBy(
          list,
          (it) => (it.task.completedAt ? 1 : 0),
          (it) => it.info.board?.position ?? 99,
          (it) => it.time ?? '',
          (it) => it.task.title,
        ),
      );
    return { byDay: map, dueCount: due, outCount: out, lateBefore: before };
  }, [v, query, month, first, last]);

  const holidays = useMemo(() => new Map(v.holidays.map((h) => [h.date, h.name])), [v]);
  const awayBy = useMemo(() => {
    const map = new Map<ISODate, Away[]>();
    for (const m of v.activeMembers) {
      if (query.owner && query.owner !== 'none' && m.userId !== query.owner) continue;
      if (query.boardId && !m.boardIds.includes(query.boardId)) continue;
      const mine = v.away.get(m.userId);
      if (!mine) continue;
      const p = v.person(m.userId);
      if (!p) continue;
      for (const [d, share] of mine) {
        if (d < first || d > last || share <= 0) continue;
        map.set(d, [...(map.get(d) ?? []), { name: p.name, tone: p.tone, half: share < 1 }]);
      }
    }
    return map;
  }, [v, query.owner, query.boardId, first, last]);

  if (!allowed) {
    return (
      <>
        <PageHeader title="Calendar" />
        <NoAccess what="the calendar" />
      </>
    );
  }

  const boards = visibleBoards(v);
  const lateLink = new URLSearchParams({ state: 'late' });
  for (const k of ['client', 'owner', 'board']) if (q.get(k)) lateLink.set(k, q.get(k));
  return (
    <>
      <PageHeader title="Calendar" sub={`${fmtMonth(month)} · ${dueCount} due · ${outCount} going out`} />
      <TaskFilters query={query} showBoard only={['client', 'owner']} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <ul aria-label="Board colours" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink2">
          {boards.map((b) => (
            <li key={b.id} className="flex items-center gap-1.5">
              <Dot color={b.color} />
              {b.name}
            </li>
          ))}
          <li className="flex items-center gap-1.5">
            <Megaphone size={12} aria-hidden="true" />
            goes out that day
          </li>
        </ul>
        <span className="flex-1" />
        {lateBefore > 0 ? (
          <Link to={`/projects?${lateLink.toString()}`} className={linkClass({ tone: 'action', className: 'text-sm' })}>
            {plural(lateBefore, 'late task')} due before {fmtLong(first)}
          </Link>
        ) : null}
      </div>
      <div role="group" aria-label={`Calendar for ${fmtMonth(month)}`} className="overflow-hidden rounded-card border-r border-b border-line bg-white shadow-card">
        <div className="grid grid-cols-7">
          {[1, 2, 3, 4, 5, 6, 0].map((wd) => (
            <div key={wd} className="h-sec border-t border-l border-line bg-bg px-2 py-1.5 text-2xs font-semibold text-ink3">
              {WEEKDAYS_SHORT[wd]}
            </div>
          ))}
          {days.map((d) => (
            <Day key={d} date={d} inMonth={monthKey(d) === month} items={byDay.get(d) ?? []} holiday={holidays.get(d) ?? null} away={awayBy.get(d) ?? []} onOpen={openTask} />
          ))}
        </div>
      </div>
      {byDay.size === 0 ? <p className="text-sm text-ink2">Nothing is due or going out in {fmtMonth(month)} for these filters.</p> : null}
    </>
  );
}
