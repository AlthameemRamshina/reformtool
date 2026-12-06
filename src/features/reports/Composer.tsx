/**
 * Writing one day's work report: the tasks worked on and for how long, anything that was on
 * no task, and a remark. The total and the tasks add up beside it as lines are added.
 *
 * The lines start from the day's time logs, so time already logged from a task or from My
 * work is here before anything is typed. Nothing is saved until "Save draft" or "Submit
 * report"; then all of it is, or none.
 */
import { useEffect, useMemo, useState, type MutableRefObject } from 'react';
import { ChevronLeft, ChevronRight, ListPlus, Plus, Send, Trash2 } from 'lucide-react';
import { useAct, useView, type View } from '@/data';
import { saveReport } from '@/data/actions';
import { DAY_LIMIT_MIN, lateWords, reportDay, type ReportDay } from '@/domain/reports';
import type { ID, ISODate } from '@/domain/types';
import { addDays, dateOfTs, fmtDayMonth, fmtDuration, fmtLong, fmtTime, plural, timeOfTs } from '@/lib/dates';
import { cn, newId } from '@/lib/util';
import { useOpenTask } from '@/shell/drawers';
import { Banner, Button, Card, Combobox, DateInput, Dot, DurationInput, IconButton, Input, LinkButton, Pill, Textarea } from '@/ui';
import { taskChoices, taskWords } from './lib';

interface Line {
  key: string;
  id?: ID;
  taskId: ID;
  minutes: number | null;
  note: string;
}
interface Other {
  key: string;
  id?: ID;
  what: string;
  minutes: number | null;
  note: string;
}
interface Draft {
  lines: Line[];
  other: Other[];
  remarks: string;
}

function fromDay(day: ReportDay): Draft {
  return {
    lines: day.lines.map((l) => ({ key: l.id, id: l.id, taskId: l.taskId, minutes: l.minutes, note: l.note })),
    other: day.other.map((o) => ({ key: o.id, id: o.id, what: o.what, minutes: o.minutes, note: o.note })),
    remarks: day.report?.remarks ?? '',
  };
}

const plain = (d: Draft) => JSON.stringify([d.lines.map((l) => [l.id ?? l.key, l.taskId, l.minutes, l.note.trim()]), d.other.map((o) => [o.id ?? o.key, o.what.trim(), o.minutes, o.note.trim()]), d.remarks.trim()]);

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

const ROW = 'grid grid-cols-[minmax(0,1.5fr)_118px_minmax(0,1.25fr)_32px] items-center gap-2';

export function Composer({ date, onDay, dirtyRef }: { date: ISODate; onDay: (d: ISODate) => void; dirtyRef: MutableRefObject<boolean> }) {
  const v = useView();
  const run = useAct();
  const openTask = useOpenTask();
  const day = useMemo(() => reportDay({ reports: v.workReports, logs: v.timeLogs, me: v.me, tz: v.tz }, v.me, date), [v, date]);
  const saved = useMemo(() => fromDay(day), [day]);
  // Until something is typed the page shows what is saved, so a change made elsewhere (time logged from a task) arrives by itself.
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tried, setTried] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const shown = draft ?? saved;
  const dirty = draft != null && plain(draft) !== plain(saved);
  const edit = (fn: (d: Draft) => Draft) => setDraft((cur) => fn(cur ?? saved));

  useEffect(() => {
    dirtyRef.current = dirty;
    return () => {
      dirtyRef.current = false;
    };
  }, [dirty, dirtyRef]);

  const taken = useMemo(() => new Set(shown.lines.map((l) => l.taskId)), [shown.lines]);
  const choices = useMemo(() => taskChoices(v, date, taken), [v, date, taken]);

  const taskMinutes = shown.lines.reduce((n, l) => n + (l.minutes ?? 0), 0);
  const otherMinutes = shown.other.reduce((n, o) => n + (o.minutes ?? 0), 0);
  const total = taskMinutes + otherMinutes;
  const taskCount = new Set(shown.lines.map((l) => l.taskId)).size;
  const submitted = day.state === 'submitted';
  const empty = shown.lines.length + shown.other.length === 0;

  const problem =
    shown.lines.some((l) => !(l.minutes && l.minutes > 0)) || shown.other.some((o) => !(o.minutes && o.minutes > 0))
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
    edit((d) => ({ ...d, lines: [...d.lines, { key, taskId, minutes: null, note: '' }] }));
  };
  const addOther = () => {
    const key = newId('ow');
    setFresh(key);
    edit((d) => ({ ...d, other: [...d.other, { key, what: '', minutes: null, note: '' }] }));
  };
  const setLine = (key: string, patch: Partial<Line>) => edit((d) => ({ ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));
  const setOther = (key: string, patch: Partial<Other>) => edit((d) => ({ ...d, other: d.other.map((o) => (o.key === key ? { ...o, ...patch } : o)) }));

  const save = async (submit: boolean) => {
    setTried(true);
    if (problem) return;
    const input = {
      lines: shown.lines.map((l) => ({ id: l.id, taskId: l.taskId, minutes: l.minutes ?? 0, note: l.note })),
      other: shown.other.map((o) => ({ id: o.id, what: o.what, minutes: o.minutes ?? 0, note: o.note })),
      remarks: shown.remarks,
    };
    const done = submitted ? 'Report updated' : submit ? `Report for ${fmtDayMonth(date)} handed in` : 'Draft saved';
    if (await run(() => saveReport(date, input, { submit }), done)) {
      setDraft(null);
      setTried(false);
      setFresh(null);
    }
  };

  const byTask = useMemo(() => {
    const sums = new Map<ID, number>();
    for (const l of shown.lines) sums.set(l.taskId, (sums.get(l.taskId) ?? 0) + (l.minutes ?? 0));
    return [...sums].map(([taskId, minutes]) => ({ taskId, minutes, ...taskWords(v, taskId) }));
  }, [shown.lines, v]);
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

        <div>
          <div className={cn(ROW, 'border-b border-line2 pb-1.5 text-xs font-medium text-ink3')}>
            <span>Task</span>
            <span>Time spent</span>
            <span>Remark</span>
            <span />
          </div>
          {empty ? <p className="py-4 text-sm text-ink3">Nothing on this day yet. Pick the tasks you worked on below: time you log from a task shows up here too.</p> : null}
          <ol aria-label="Tasks worked on" className="flex flex-col">
            {shown.lines.map((l) => {
              const w = taskWords(v, l.taskId);
              return (
                <li key={l.key} aria-label={w.title} className={cn(ROW, 'border-b border-line2 py-2')}>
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
                    </div>
                  </div>
                  <DurationInput value={l.minutes} onChange={(m) => setLine(l.key, { minutes: m })} max={DAY_LIMIT_MIN} placeholder="1h 30m" aria-label={`Time spent on ${w.title}`} invalid={tried && !(l.minutes && l.minutes > 0)} autoFocus={fresh === l.key} />
                  <Input value={l.note} onChange={(e) => setLine(l.key, { note: e.target.value })} placeholder="What you did, anything to note" aria-label={`Remark on ${w.title}`} />
                  <IconButton icon={Trash2} label={`Take ${w.title} off the report`} size="sm" variant="ghost" onClick={() => edit((d) => ({ ...d, lines: d.lines.filter((x) => x.key !== l.key) }))} />
                </li>
              );
            })}
          </ol>
          {shown.other.length ? (
            <ol aria-label="Other work" className="flex flex-col">
              {shown.other.map((o, i) => (
                <li key={o.key} aria-label={o.what.trim() || `Other work ${i + 1}`} className={cn(ROW, 'border-b border-line2 py-2')}>
                  <Input value={o.what} onChange={(e) => setOther(o.key, { what: e.target.value })} placeholder="What it was: a meeting, a client call" aria-label={`Other work ${i + 1}`} invalid={tried && !o.what.trim()} autoFocus={fresh === o.key} />
                  <DurationInput value={o.minutes} onChange={(m) => setOther(o.key, { minutes: m })} max={DAY_LIMIT_MIN} placeholder="30m" aria-label={`Time spent on ${o.what.trim() || `other work ${i + 1}`}`} invalid={tried && !(o.minutes && o.minutes > 0)} />
                  <Input value={o.note} onChange={(e) => setOther(o.key, { note: e.target.value })} placeholder="Anything to note" aria-label={`Remark on ${o.what.trim() || `other work ${i + 1}`}`} />
                  <IconButton icon={Trash2} label={`Take ${o.what.trim() || `other work ${i + 1}`} off the report`} size="sm" variant="ghost" onClick={() => edit((d) => ({ ...d, other: d.other.filter((x) => x.key !== o.key) }))} />
                </li>
              ))}
            </ol>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Combobox value={null} onChange={addTask} options={choices} searchable icon={Plus} placeholder="Add a task you worked on" label="Add a task you worked on" emptyText={taken.size ? 'No other task of yours to add.' : 'You are not on any task. Add what you did as other work.'} className="w-[340px]" width={420} />
            <Button icon={ListPlus} onClick={addOther}>
              Add other work
            </Button>
            <span className="text-xs text-ink3">Other work is anything on no task: a meeting, a client call.</span>
          </div>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Remarks for the day (optional)</span>
          <Textarea rows={3} value={shown.remarks} onChange={(e) => edit((d) => ({ ...d, remarks: e.target.value }))} placeholder="Anything the day’s work needs said: what is blocked, what changed, what is waiting on the client." />
        </label>

        {tried && problem ? (
          <p role="alert" className="text-sm font-medium text-action-ink">
            {problem}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line2 pt-3">
          {submitted ? <span className="mr-auto text-xs text-ink3">This report is handed in. A change you save is marked on it with the time.</span> : null}
          {dirty ? (
            <Button variant="ghost" onClick={() => (setDraft(null), setTried(false))}>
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
