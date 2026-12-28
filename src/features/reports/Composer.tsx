/**
 * Writing one day's work report: the tasks worked on and for how long, anything that was on
 * no task, and a remark. The total and the tasks add up beside it as lines are added.
 *
 * The lines are the day's time entries, so a timer started on a card, and time logged from a
 * task or from My work, are here before anything is typed: running, paused or stopped, as they
 * stand, with the same start, pause and stop beside them on today's report. What is typed here
 * is laid over what is saved and kept apart from it (`Edits`), so an entry that arrives while
 * the page is open still shows. Nothing typed is saved until "Save draft" or "Submit report";
 * then all of it is, or none.
 *
 * A line can say when as well as how long: "From" and "To" by the clock. The timer fills them
 * in by itself; typed in, they set the time spent to the length between them, which can still
 * be corrected. A line the timer worked on in several stretches lists them, and typing the
 * times over makes it one stretch.
 */
import { useEffect, useMemo, useState, type MutableRefObject } from 'react';
import { ChevronLeft, ChevronRight, ListPlus, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { useAct, useNow, useView, type View } from '@/data';
import { saveReport } from '@/data/actions';
import { DAY_LIMIT_MIN, lateWords, reportDay, type ReportDay } from '@/domain/reports';
import { cleanSpans, fmtSpans, spanMinutes, spanProblem } from '@/domain/spans';
import { liveMinutes, timerState, type TimerState } from '@/domain/timer';
import type { ID, ISODate, Span, Task, TimeLog } from '@/domain/types';
import { addDays, dateOfTs, endOfDayTs, fmtDayMonth, fmtDuration, fmtLong, fmtTime, plural, timeOfTs } from '@/lib/dates';
import { cn, newId } from '@/lib/util';
import { useOpenTask } from '@/shell/drawers';
import { Ticking, TimerButtons, timersFor, useTaskTimer } from '@/widgets/TaskTimer';
import { Banner, Button, Card, Combobox, DateInput, Dot, DurationInput, IconButton, Input, LinkButton, Pill, Textarea, TimeInput } from '@/ui';
import { taskChoices, taskWords } from './lib';

interface Line {
  key: string;
  id?: ID;
  taskId: ID;
  /** The time the line would be saved with. For a timer that is running it is what is settled so far: the rest is still counting. */
  minutes: number | null;
  note: string;
  /** When, by the clock: both, or both empty. */
  from: string;
  to: string;
  /** The saved stretches, when the entry has more than one and they have not been typed over. */
  many?: Span[] | null;
  /** The times were typed here, or the line is new: they are saved as the line's stretch. Otherwise the entry keeps the stretches it has. */
  clockTyped?: boolean;
  /** The saved entry behind the line, and how its timer stands. A line just added has neither. */
  entry?: TimeLog;
  timer?: TimerState;
}
interface Other {
  key: string;
  id?: ID;
  what: string;
  minutes: number | null;
  note: string;
  from: string;
  to: string;
}
interface Draft {
  lines: Line[];
  other: Other[];
  remarks: string;
}

/**
 * What has been changed on the page and not saved. It is kept as changes, not as a copy of the
 * day: a line's time or remark by its entry, the entries taken off, the lines added, and the
 * other work and the remarks once they are touched.
 */
interface Edits {
  lines: Record<ID, { minutes?: number | null; note?: string; from?: string; to?: string }>;
  gone: ID[];
  added: Line[];
  other: Other[] | null;
  remarks: string | null;
}
const NO_EDITS: Edits = { lines: {}, gone: [], added: [], other: null, remarks: null };

function fromDay(day: ReportDay, today: ISODate, tz: string): Draft {
  return {
    lines: day.lines.map((l) => {
      const timer = timerState(l, today);
      const spans = cleanSpans(l.spans);
      const one = spans.length === 1 ? spans[0] : null;
      // A timer left running counted to the end of its day: that is the time on offer, there to be corrected.
      return { key: l.id, id: l.id, taskId: l.taskId, minutes: timer === 'left' ? liveMinutes(l, endOfDayTs(l.date, tz), tz) : l.minutes, note: l.note, from: one?.from ?? '', to: one?.to ?? '', many: spans.length > 1 ? spans : null, entry: l, timer };
    }),
    other: day.other.map((o) => {
      const spans = cleanSpans(o.spans);
      return { key: o.id, id: o.id, what: o.what, minutes: o.minutes, note: o.note, from: spans[0]?.from ?? '', to: spans[spans.length - 1]?.to ?? '' };
    }),
    remarks: day.report?.remarks ?? '',
  };
}

/** The day as it would be saved: what is saved with the changes laid over it. A running line's time is its timer's, so only its remark can differ. */
function laid(saved: Draft, e: Edits): Draft {
  const gone = new Set(e.gone);
  const lines = saved.lines.filter((l) => !gone.has(l.id!)).map((l) => {
    const change = e.lines[l.id!];
    if (!change) return l;
    if (l.timer === 'running') return { ...l, note: change.note ?? l.note };
    const clockTyped = change.from !== undefined || change.to !== undefined;
    return { ...l, ...change, ...(clockTyped ? { many: null, clockTyped } : {}) };
  });
  return { lines: [...lines, ...e.added], other: e.other ?? saved.other, remarks: e.remarks ?? saved.remarks };
}

const plain = (d: Draft) => JSON.stringify([d.lines.map((l) => [l.id ?? l.key, l.taskId, l.minutes, l.note.trim(), l.from, l.to, l.many ? 1 : 0]), d.other.map((o) => [o.id ?? o.key, o.what.trim(), o.minutes, o.note.trim(), o.from, o.to]), d.remarks.trim()]);

/** Half-typed clock times: one of the two missing, or the end not after the start. Both empty is fine. */
const clockOff = (x: { from: string; to: string }) => (x.from || x.to ? spanProblem(x.from, x.to) !== '' : false);
/** What typing a time into "From" or "To" changes: the two times, and the time spent once they make a stretch. */
function clockPatch(x: { from: string; to: string }, patch: { from?: string; to?: string }): { from: string; to: string; minutes?: number } {
  const from = patch.from ?? x.from;
  const to = patch.to ?? x.to;
  return { from, to, ...(spanProblem(from, to) ? {} : { minutes: spanMinutes({ from, to }) }) };
}

/** "6 Dec, 6:10 pm" */
export function whenWords(ts: string, tz: string): string {
  return `${fmtDayMonth(dateOfTs(ts, tz))}, ${fmtTime(timeOfTs(ts, tz))}`;
}

export function StatePill({ day, tz }: { day: ReportDay; tz: string }) {
  if (day.state === 'submitted' && day.report?.submittedAt) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <Pill tone="ok">Handed in · {whenWords(day.report.submittedAt, tz)}</Pill>
        {day.lateDays ? <Pill tone="warn">{lateWords(day.lateDays)}</Pill> : null}
        {day.report.changedAt ? <Pill tone="neutral">Changed · {whenWords(day.report.changedAt, tz)}</Pill> : null}
      </span>
    );
  }
  if (day.state === 'draft') return <Pill tone="warn">Draft · not handed in</Pill>;
  return <Pill tone="neutral">Not handed in</Pill>;
}

/**
 * A line is two rows: what, when and how long, then the remark under them. Today's report has
 * the timer's buttons at the end of each line; a day that is over has only the way to take a line off.
 */
const ROW = 'grid grid-cols-[minmax(0,1fr)_112px_112px_104px_32px] items-center gap-2';
const ROW_TODAY = 'grid grid-cols-[minmax(0,1fr)_112px_112px_104px_96px] items-center gap-2';
/** The clock in a narrow cell: the browser's own picker button is left out, the time is typed. */
const CLOCK = '[&_input::-webkit-calendar-picker-indicator]:hidden';

/** The timer of one line of today's report: the same buttons the task's card has, acting on this entry. */
function LineTimer({ task, entry }: { task: Task; entry: TimeLog }) {
  const v = useView();
  const t = useTaskTimer(task, entry);
  // With two entries for one task, Start counts on the one the timer would pick: only that line offers it.
  if (!t.state && timersFor(v).mine.get(task.id)?.id !== entry.id) return null;
  return <TimerButtons t={t} title={task.title} />;
}

const clock = (ts: string, tz: string) => fmtTime(timeOfTs(ts, tz));

export function Composer({ date, onDay, dirtyRef }: { date: ISODate; onDay: (d: ISODate) => void; dirtyRef: MutableRefObject<boolean> }) {
  const v = useView();
  const run = useAct();
  const openTask = useOpenTask();
  const day = useMemo(() => reportDay({ reports: v.workReports, logs: v.timeLogs, me: v.me, tz: v.tz }, v.me, date), [v, date]);
  const saved = useMemo(() => fromDay(day, v.today, v.tz), [day, v.today, v.tz]);
  // What is typed is laid over what is saved, so a change made elsewhere (a timer started on a card, time logged from a task) arrives by itself.
  const [edits, setEdits] = useState<Edits>(NO_EDITS);
  const [tried, setTried] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const shown = useMemo(() => laid(saved, edits), [saved, edits]);
  // A timer left on from a day that is over is closed by saving the day, so there is something to save even with nothing typed.
  const leftOn = shown.lines.filter((l) => l.timer === 'left');
  const typed = plain(shown) !== plain(saved);
  const dirty = typed || leftOn.length > 0;
  const today = date === v.today;
  const timing = shown.lines.some((l) => l.timer === 'running');
  const now = useNow(timing ? 10_000 : 60_000);
  /** A line's time as it stands: a running timer's count so far, otherwise what the line says. */
  const timeOf = (l: Line) => (l.timer === 'running' && l.entry ? liveMinutes(l.entry, now, v.tz) : (l.minutes ?? 0));

  useEffect(() => {
    dirtyRef.current = typed;
    return () => {
      dirtyRef.current = false;
    };
  }, [typed, dirtyRef]);

  const taken = useMemo(() => new Set(shown.lines.map((l) => l.taskId)), [shown.lines]);
  const choices = useMemo(() => taskChoices(v, date, taken), [v, date, taken]);

  const taskMinutes = shown.lines.reduce((n, l) => n + timeOf(l), 0);
  const otherMinutes = shown.other.reduce((n, o) => n + (o.minutes ?? 0), 0);
  const total = taskMinutes + otherMinutes;
  const taskCount = new Set(shown.lines.map((l) => l.taskId)).size;
  const submitted = day.state === 'submitted';
  const empty = shown.lines.length + shown.other.length === 0;

  const problem =
    shown.lines.some((l) => l.timer !== 'running' && clockOff(l)) || shown.other.some(clockOff)
      ? 'Where a line says when, give both times: the start, and an end after it. Or leave both empty.'
      : shown.lines.some((l) => l.timer !== 'running' && !(l.minutes && l.minutes > 0)) || shown.other.some((o) => !(o.minutes && o.minutes > 0))
        ? 'Enter the time spent on every line, like 1h 30m.'
        : shown.other.some((o) => !o.what.trim())
          ? 'Say what the other work was.'
          : total > DAY_LIMIT_MIN
            ? `A day has 24 hours, and this adds up to ${fmtDuration(total)}.`
            : '';

  const addTask = (taskId: string | null) => {
    if (!taskId) return;
    const key = newId('ln');
    setFresh(key);
    setEdits((e) => ({ ...e, added: [...e.added, { key, taskId, minutes: null, note: '', from: '', to: '', clockTyped: true }] }));
  };
  const others = (fn: (list: Other[]) => Other[]) => setEdits((e) => ({ ...e, other: fn(e.other ?? saved.other) }));
  const addOther = () => {
    const key = newId('ow');
    setFresh(key);
    others((list) => [...list, { key, what: '', minutes: null, note: '', from: '', to: '' }]);
  };
  const setLine = (l: Line, patch: { minutes?: number | null; note?: string; from?: string; to?: string }) =>
    setEdits((e) => (l.id ? { ...e, lines: { ...e.lines, [l.id]: { ...e.lines[l.id], ...patch } } } : { ...e, added: e.added.map((x) => (x.key === l.key ? { ...x, ...patch } : x)) }));
  const dropLine = (l: Line) => setEdits((e) => (l.id ? { ...e, gone: [...e.gone, l.id] } : { ...e, added: e.added.filter((x) => x.key !== l.key) }));
  const setOther = (key: string, patch: Partial<Other>) => others((list) => list.map((o) => (o.key === key ? { ...o, ...patch } : o)));
  const discard = () => {
    setEdits(NO_EDITS);
    setTried(false);
    setFresh(null);
  };

  const save = async (submit: boolean) => {
    setTried(true);
    if (problem) return;
    const input = {
      // A line's stretches are sent only where they were typed here: an entry the timer filled in keeps its own.
      lines: shown.lines.map((l) => ({ id: l.id, taskId: l.taskId, minutes: l.minutes ?? 0, note: l.note, ...(l.clockTyped && l.timer !== 'running' ? { spans: l.from && l.to ? [{ from: l.from, to: l.to }] : [] } : {}) })),
      other: shown.other.map((o) => ({ id: o.id, what: o.what, minutes: o.minutes ?? 0, note: o.note, spans: o.from && o.to ? [{ from: o.from, to: o.to }] : [] })),
      remarks: shown.remarks,
    };
    const done = submitted ? 'Report updated' : submit ? `Report for ${fmtDayMonth(date)} handed in` : 'Draft saved';
    if (await run(() => saveReport(date, input, { submit }), done)) discard();
  };

  const byTask = useMemo(() => {
    const sums = new Map<ID, number>();
    for (const l of shown.lines) sums.set(l.taskId, (sums.get(l.taskId) ?? 0) + timeOf(l));
    return [...sums].map(([taskId, minutes]) => ({ taskId, minutes, ...taskWords(v, taskId) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.lines, v, now]);
  const widest = Math.max(1, ...byTask.map((t) => t.minutes), ...shown.other.map((o) => o.minutes ?? 0));

  return (
    <div className="grid grid-cols-1 gap-4 min-[1400px]:grid-cols-[minmax(0,1fr)_320px]">
      <Card className="flex flex-col gap-4" aria-label={`Report for ${fmtLong(date)}`}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-md font-semibold">
              {date === v.today ? 'Today’s report · ' : 'Report for '}
              <span data-testid="report-day">{fmtLong(date)}</span>
            </h2>
            <div className="mt-1" data-testid="report-state">
              <StatePill day={day} tz={v.tz} />
            </div>
          </div>
          <IconButton icon={ChevronLeft} label="The day before" size="sm" onClick={() => onDay(addDays(date, -1))} />
          <DateInput value={date} onChange={(d) => d && onDay(d)} max={v.today} className="w-[150px]" />
          <IconButton icon={ChevronRight} label="The day after" size="sm" disabled={date >= v.today} onClick={() => onDay(addDays(date, 1))} />
          {date !== v.today ? (
            <Button size="sm" onClick={() => onDay(v.today)}>
              Today
            </Button>
          ) : null}
        </div>

        {date < v.today && !submitted ? <Banner tone="info">This day has passed. A report handed in now says how many days later it came.</Banner> : null}
        {leftOn.length ? (
          <Banner tone="warn" title={leftOn.length === 1 ? 'A timer was left running on this day' : 'Timers were left running on this day'}>
            It counted until midnight, which is the time shown. Put in the time it really took, then save: that closes the timer.
          </Banner>
        ) : null}

        <div>
          <div className={cn(today ? ROW_TODAY : ROW, 'border-b border-line2 pb-1.5 text-xs font-medium text-ink3')}>
            <span>Task, and what you did</span>
            <span>From</span>
            <span>To</span>
            <span>Time spent</span>
            <span />
          </div>
          {empty ? <p className="py-4 text-sm text-ink3">Nothing on this day yet. Pick the tasks you worked on below: a timer you start on a task, and time you log from one, show up here by themselves.</p> : null}
          <ol aria-label="Tasks worked on" className="flex flex-col">
            {shown.lines.map((l) => {
              const w = taskWords(v, l.taskId);
              const since = l.entry?.timer ? clock(l.entry.timer.since, v.tz) : '';
              return (
                <li key={l.key} aria-label={w.title} data-timer={l.timer ?? undefined} className="flex flex-col gap-1.5 border-b border-line2 py-2">
                 <div className={today ? ROW_TODAY : ROW}>
                  <div className="min-w-0">
                    {w.task ? (
                      <LinkButton className="max-w-full truncate text-left font-medium" onClick={() => openTask(l.taskId)}>
                        {w.title}
                      </LinkButton>
                    ) : (
                      <div className="truncate font-medium text-ink2">{w.title}</div>
                    )}
                    <div className="flex items-center gap-1.5 truncate text-xs text-ink3">
                      {w.task ? <Dot color={v.board(w.task.boardId)?.color ?? '#ccc'} size={7} /> : null}
                      <span className="truncate">{w.sub}</span>
                      {l.timer === 'running' ? <span className="flex-none font-medium text-green-d">· Timer running since {since}</span> : l.timer === 'paused' ? <span className="flex-none font-medium text-amber">· Timer paused at {since}</span> : l.timer === 'left' ? <span className="flex-none font-medium text-amber">· Timer left running</span> : null}
                    </div>
                  </div>
                  {l.timer === 'running' ? (
                    // The timer is writing this line's times: what it has counted before now is listed.
                    <span className="col-span-2 text-xs text-ink3">{fmtSpans(l.entry?.spans) || 'The timer keeps the times'}</span>
                  ) : l.many ? (
                    <span className="col-span-2 flex items-center gap-1 text-xs text-ink2" data-testid="line-stretches">
                      <span className="line-clamp-2 min-w-0 flex-1" title={fmtSpans(l.many)}>
                        {fmtSpans(l.many)}
                      </span>
                      <IconButton icon={Pencil} label={`Type the times of ${w.title} yourself`} size="xs" variant="ghost" onClick={() => setLine(l, { from: l.many![0].from, to: l.many![l.many!.length - 1].to })} />
                    </span>
                  ) : (
                    <>
                      <TimeInput value={l.from} onChange={(from) => setLine(l, clockPatch(l, { from }))} aria-label={`${w.title}: from`} invalid={tried && clockOff(l)} className={CLOCK} />
                      <TimeInput value={l.to} onChange={(to) => setLine(l, clockPatch(l, { to }))} aria-label={`${w.title}: to`} invalid={tried && clockOff(l)} className={CLOCK} />
                    </>
                  )}
                  {l.timer === 'running' && l.entry ? (
                    // The timer holds this line's time: it is typed over once the timer is paused or stopped.
                    <span className="flex h-9 items-center gap-1.5 rounded-ctl bg-mint px-2.5 text-base font-semibold text-green-d" title="Pause or stop the timer to type the time yourself">
                      <span aria-hidden="true" className="size-1.5 flex-none animate-[ui-pulse_1.4s_ease-in-out_infinite] rounded-full bg-green" />
                      <Ticking entry={l.entry} />
                    </span>
                  ) : (
                    <DurationInput value={l.minutes} onChange={(m) => setLine(l, { minutes: m })} max={DAY_LIMIT_MIN} placeholder="1h 30m" aria-label={`Time spent on ${w.title}`} invalid={tried && !(l.minutes && l.minutes > 0)} autoFocus={fresh === l.key} />
                  )}
                  <span className="flex items-center justify-end">
                    {today && w.task && l.entry ? <LineTimer task={w.task} entry={l.entry} /> : null}
                    <IconButton icon={Trash2} label={`Take ${w.title} off the report`} size="xs" variant="ghost" onClick={() => dropLine(l)} />
                  </span>
                 </div>
                 <Input value={l.note} onChange={(e) => setLine(l, { note: e.target.value })} placeholder="What you did, anything to note" aria-label={`Remark on ${w.title}`} />
                </li>
              );
            })}
          </ol>
          {shown.other.length ? (
            <ol aria-label="Other work" className="flex flex-col">
              {shown.other.map((o, i) => (
                <li key={o.key} aria-label={o.what.trim() || `Other work ${i + 1}`} className="flex flex-col gap-1.5 border-b border-line2 py-2">
                 <div className={today ? ROW_TODAY : ROW}>
                  <Input value={o.what} onChange={(e) => setOther(o.key, { what: e.target.value })} placeholder="What it was: a meeting, a client call" aria-label={`Other work ${i + 1}`} invalid={tried && !o.what.trim()} autoFocus={fresh === o.key} />
                  <TimeInput value={o.from} onChange={(from) => setOther(o.key, clockPatch(o, { from }))} aria-label={`${o.what.trim() || `Other work ${i + 1}`}: from`} invalid={tried && clockOff(o)} className={CLOCK} />
                  <TimeInput value={o.to} onChange={(to) => setOther(o.key, clockPatch(o, { to }))} aria-label={`${o.what.trim() || `Other work ${i + 1}`}: to`} invalid={tried && clockOff(o)} className={CLOCK} />
                  <DurationInput value={o.minutes} onChange={(m) => setOther(o.key, { minutes: m })} max={DAY_LIMIT_MIN} placeholder="30m" aria-label={`Time spent on ${o.what.trim() || `other work ${i + 1}`}`} invalid={tried && !(o.minutes && o.minutes > 0)} />
                  <span className="flex items-center justify-end">
                    <IconButton icon={Trash2} label={`Take ${o.what.trim() || `other work ${i + 1}`} off the report`} size="xs" variant="ghost" onClick={() => others((list) => list.filter((x) => x.key !== o.key))} />
                  </span>
                 </div>
                 <Input value={o.note} onChange={(e) => setOther(o.key, { note: e.target.value })} placeholder="Anything to note" aria-label={`Remark on ${o.what.trim() || `other work ${i + 1}`}`} />
                </li>
              ))}
            </ol>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Combobox value={null} onChange={addTask} options={choices} searchable icon={Plus} placeholder="Add a task you worked on" label="Add a task you worked on" emptyText="You are not on any task. Add what you did as other work." className="w-[340px]" width={420} />
            <Button icon={ListPlus} onClick={addOther}>
              Add other work
            </Button>
            <span className="text-xs text-ink3">Other work is anything on no task: a meeting, a client call.</span>
          </div>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Remarks for the day (optional)</span>
          <Textarea rows={3} value={shown.remarks} onChange={(e) => setEdits((x) => ({ ...x, remarks: e.target.value }))} placeholder="Anything the day’s work needs said: what is blocked, what changed, what is waiting on the client." />
        </label>

        {tried && problem ? (
          <p role="alert" className="text-sm font-medium text-action-ink">
            {problem}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line2 pt-3">
          {submitted ? <span className="mr-auto text-xs text-ink3">This report is handed in. A change you save is marked on it with the time.</span> : null}
          {typed ? (
            <Button variant="ghost" onClick={discard}>
              Discard changes
            </Button>
          ) : null}
          {submitted ? (
            <Button variant="primary" loading={run.pending} disabled={!dirty} onClick={() => void save(true)}>
              Save changes
            </Button>
          ) : (
            <>
              <Button loading={run.pending} disabled={!dirty} onClick={() => void save(false)}>
                Save draft
              </Button>
              <Button variant="primary" icon={Send} loading={run.pending} disabled={empty && !shown.remarks.trim()} onClick={() => void save(true)}>
                Submit report
              </Button>
            </>
          )}
        </div>
      </Card>

      <aside aria-label="The day so far" className="flex flex-col gap-3 self-start rounded-card bg-focus p-[18px] text-on-focus">
        <div className="text-xs font-semibold tracking-wide uppercase opacity-80">{fmtLong(date)}</div>
        <div>
          <div className="num text-4xl leading-none font-bold" data-testid="report-total">
            {fmtDuration(total)}
          </div>
          <div className="mt-1.5 text-sm opacity-90" data-testid="report-counts">
            {plural(taskCount, 'task')}
            {shown.other.length ? ` · ${shown.other.length} other` : ''}
          </div>
        </div>
        <SumList v={v} byTask={byTask} other={shown.other} widest={widest} />
        {otherMinutes > 0 && taskMinutes > 0 ? (
          <div className="text-xs opacity-80">
            {fmtDuration(taskMinutes)} on tasks · {fmtDuration(otherMinutes)} on other work
          </div>
        ) : null}
      </aside>
    </div>
  );
}

function SumList({ v, byTask, other, widest }: { v: View; byTask: Array<{ taskId: ID; minutes: number; title: string }>; other: Other[]; widest: number }) {
  if (byTask.length + other.length === 0) return <p className="rounded-kcard bg-white/10 p-3 text-sm opacity-90">The total and each task’s time add up here as you fill the report in.</p>;
  const bar = (minutes: number) => ({ width: `${Math.max(4, Math.round((minutes / widest) * 100))}%` });
  return (
    <ul aria-label="Time by task" className="flex flex-col gap-2.5 rounded-kcard bg-white p-3 text-ink">
      {byTask.map((t) => (
        <li key={t.taskId} className="flex flex-col gap-1">
          <div className="flex items-baseline gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate font-medium">{t.title}</span>
            <span className="num flex-none text-ink2">{t.minutes ? fmtDuration(t.minutes) : '—'}</span>
          </div>
          <div className="h-1.5 rounded-full bg-line2">
            <div className="h-1.5 rounded-full" style={{ ...bar(t.minutes), background: v.board(v.tasks.find((x) => x.id === t.taskId)?.boardId)?.color ?? 'var(--brand-focus)' }} />
          </div>
        </li>
      ))}
      {other.map((o, i) => (
        <li key={o.key} className="flex flex-col gap-1">
          <div className="flex items-baseline gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate font-medium">{o.what.trim() || `Other work ${i + 1}`}</span>
            <span className="num flex-none text-ink2">{o.minutes ? fmtDuration(o.minutes) : '—'}</span>
          </div>
          <div className="h-1.5 rounded-full bg-line2">
            <div className="h-1.5 rounded-full bg-ink3" style={bar(o.minutes ?? 0)} />
          </div>
        </li>
      ))}
    </ul>
  );
}
