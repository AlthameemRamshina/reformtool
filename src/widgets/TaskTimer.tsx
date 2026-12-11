/**
 * The timer on a task, wherever a task is drawn: a kanban card, a row of My work, the task's
 * Time tab, a line of the day's report, and the top bar while one is running.
 *
 * Every one of them reads the same thing, the person's own time entry for that task today
 * (`timersOf`), and presses the same three actions. The time on show while a timer runs is
 * counted from the entry (`liveSeconds`); nothing here keeps a clock of its own.
 */
import { type ReactNode } from 'react';
import { Pause, Play, Square, TimerOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAct, useNow, useView, type View } from '@/data';
import { pauseTimer, startTimer, stopTimer } from '@/data/actions';
import { mayRunTimer } from '@/domain/access';
import { fmtStopwatch, liveMinutes, liveSeconds, timersOf, timerState, type Timers } from '@/domain/timer';
import type { ISODate, Task, TimeLog } from '@/domain/types';
import { fmtDuration, fmtLong, fmtTime, timeOfTs } from '@/lib/dates';
import { cn } from '@/lib/util';
import { Banner, Button, Icon, IconButton, Pill, Tooltip, buttonClass } from '@/ui';

const cache = new WeakMap<View, Timers>();

/** The timers this person needs to know of. Worked out once for a view, however many cards ask. */
export function timersFor(v: View): Timers {
  let t = cache.get(v);
  if (!t) cache.set(v, (t = timersOf(v.timeLogs, v.me, v.today)));
  return t;
}

/** A running entry's time, ticking each second. */
export function Ticking({ entry, className }: { entry: TimeLog; className?: string }) {
  const v = useView();
  const now = useNow(1000);
  return (
    <span role="timer" aria-label="Time on the timer" className={cn('num', className)}>
      {fmtStopwatch(liveSeconds(entry, now, v.tz))}
    </span>
  );
}

export interface TaskTimerState {
  /** The person's entry for this task today, when they have one. */
  entry: TimeLog | undefined;
  state: 'running' | 'paused' | null;
  /** May this person start the timer here: the same rule the action applies. */
  may: boolean;
  pending: boolean;
  start: () => void;
  pause: () => void;
  stop: () => void;
}

/** The timer of one task, for the signed-in person. Give `entry` to act on one entry in particular (a line of the report). */
export function useTaskTimer(task: Task | null, entry?: TimeLog): TaskTimerState {
  const v = useView();
  const run = useAct();
  const timers = timersFor(v);
  const mine = entry ?? (task ? timers.mine.get(task.id) : undefined);
  const raw = mine ? timerState(mine, v.today) : null;
  const state = raw === 'running' || raw === 'paused' ? raw : null;
  const title = task?.title ?? 'the task';
  return {
    entry: mine,
    state,
    may: task != null && mayRunTimer(v.access, task, v.kindOf(task.stageId)),
    pending: run.pending,
    start: () => {
      if (!task) return;
      const other = timers.running.find((l) => l.taskId !== task.id);
      const was = other ? v.tasks.find((t) => t.id === other.taskId)?.title : undefined;
      void run(() => startTimer(task.id), other ? `Timing “${title}” now · ${was ? `“${was}”` : 'the other timer'} is paused` : undefined);
    },
    pause: () => {
      if (mine) void run(() => pauseTimer(mine.id));
    },
    stop: () => {
      if (mine) void run(() => stopTimer(mine.id), (row) => (row ? `${fmtDuration(row.minutes)} on “${title}” today` : 'Under a minute, so nothing was logged'));
    },
  };
}

/** The buttons alone: start or resume, pause, stop. What is not possible is not drawn. */
export function TimerButtons({ t, title, size = 'xs', variant = 'ghost' }: { t: TaskTimerState; title: string; size?: 'xs' | 'sm'; variant?: 'ghost' | 'outline' }) {
  return (
    <>
      {t.state === 'running' ? <IconButton icon={Pause} label={`Pause timer on ${title}`} size={size} variant={variant} disabled={t.pending} onClick={t.pause} /> : null}
      {t.state === 'paused' && t.may ? <IconButton icon={Play} label={`Resume timer on ${title}`} size={size} variant={variant} disabled={t.pending} onClick={t.start} /> : null}
      {t.state == null && t.may ? <IconButton icon={Play} label={`Start timer on ${title}`} size={size} variant={variant} disabled={t.pending} onClick={t.start} /> : null}
      {t.state != null ? <IconButton icon={Square} label={`Stop timer on ${title}`} size={size} variant={variant} disabled={t.pending} onClick={t.stop} /> : null}
    </>
  );
}

/** Keeps a press on the timer from being a press on what it sits in: a card that opens, or drags. */
function Apart({ className, children, ...rest }: { className?: string; children: ReactNode; 'data-timer'?: string; role?: string; 'aria-label'?: string }) {
  return (
    <div {...rest} className={className} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}

const paused = (entry: TimeLog | undefined) => (entry ? `Paused · ${fmtDuration(entry.minutes)}` : 'Paused');

/**
 * The foot of a kanban card, for whoever has the task now and the people helping on it: start
 * the timer, or see it running with pause and stop beside it. Nobody else's card grows by a line.
 */
export function CardTimer({ task }: { task: Task }) {
  const t = useTaskTimer(task);
  if (!t.may && !t.state) return null;
  const today = t.entry?.minutes ?? 0;
  if (!t.state) {
    // Nothing going: the whole foot is the way to start.
    return (
      <Apart data-timer="idle" role="group" aria-label={`Timer on ${task.title}`} className="-mx-1 -mb-0.5">
        <button type="button" aria-label={`Start timer on ${task.title}`} disabled={t.pending} onClick={t.start} className="ui-press flex h-8 w-full items-center gap-1.5 rounded-[9px] bg-bg px-2 text-xs font-medium text-ink2 hover:bg-line2 hover:text-ink disabled:opacity-50">
          <Icon icon={Play} size={13} />
          <span>Start timer</span>
          <span className="flex-1" />
          {today > 0 ? <span className="num font-normal text-ink3">{fmtDuration(today)} today</span> : null}
        </button>
      </Apart>
    );
  }
  return (
    <Apart data-timer={t.state ?? 'idle'} role="group" aria-label={`Timer on ${task.title}`} className={cn('-mx-1 -mb-0.5 flex h-8 items-center gap-1 rounded-[9px] pr-0.5 pl-2 text-xs', t.state === 'running' ? 'bg-mint text-green-d' : t.state === 'paused' ? 'bg-butter text-amber' : 'bg-bg text-ink2')}>
      {t.state === 'running' && t.entry ? (
        <>
          <span aria-hidden="true" className="size-1.5 flex-none animate-[ui-pulse_1.4s_ease-in-out_infinite] rounded-full bg-green" />
          <Ticking entry={t.entry} className="font-semibold" />
          <span className="sr-only">Timer running</span>
        </>
      ) : (
        <span className="truncate font-semibold">{paused(t.entry)}</span>
      )}
      <span className="flex-1" />
      <TimerButtons t={t} title={task.title} />
    </Apart>
  );
}

/** The same, at the end of a row of My work: the clock when it runs, and the buttons. */
export function RowTimer({ task }: { task: Task }) {
  const t = useTaskTimer(task);
  if (!t.may && !t.state) return null;
  return (
    <span data-timer={t.state ?? 'idle'} className="flex flex-none items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      {t.state === 'running' && t.entry ? (
        <Pill tone="ok" dot className="mr-0.5">
          <Ticking entry={t.entry} />
        </Pill>
      ) : t.state === 'paused' ? (
        <Pill tone="warn" className="mr-0.5">
          {paused(t.entry)}
        </Pill>
      ) : null}
      <TimerButtons t={t} title={task.title} />
    </span>
  );
}

/** The timer as a block of its own, at the top of a task's Time tab. */
export function TimerPanel({ task }: { task: Task }) {
  const v = useView();
  const t = useTaskTimer(task);
  if (!t.may && !t.state) return null;
  const since = t.entry?.timer ? fmtTime(timeOfTs(t.entry.timer.since, v.tz)) : '';
  return (
    <section aria-label="Timer" data-timer={t.state ?? 'idle'} className={cn('flex items-center gap-3 rounded-card border px-4 py-3', t.state === 'running' ? 'border-transparent bg-mint' : t.state === 'paused' ? 'border-transparent bg-butter' : 'border-line')}>
      <div className="min-w-0 flex-1">
        {t.state === 'running' && t.entry ? (
          <>
            <Ticking entry={t.entry} className="text-2xl leading-tight font-semibold text-green-d" />
            <div className="text-xs text-green-d">Running since {since}. It is on today’s work report as it counts.</div>
          </>
        ) : t.state === 'paused' ? (
          <>
            <div className="num text-2xl leading-tight font-semibold text-amber">{fmtDuration(t.entry?.minutes ?? 0)}</div>
            <div className="text-xs text-amber">Paused at {since}. Start picks it up again; Stop closes it for now.</div>
          </>
        ) : (
          <>
            <div className="text-base font-semibold">Time it as you work</div>
            <div className="text-xs text-ink3">{t.entry ? `${fmtDuration(t.entry.minutes)} on it today so far. Start counts on from there.` : 'Start when you begin. The time goes on today’s work report by itself.'}</div>
          </>
        )}
      </div>
      {t.state === 'running' ? (
        <Button size="sm" icon={Pause} disabled={t.pending} onClick={t.pause}>
          Pause
        </Button>
      ) : t.may ? (
        <Button size="sm" variant={t.state ? 'outline' : 'dark'} icon={Play} disabled={t.pending} onClick={t.start}>
          {t.state ? 'Resume' : 'Start timer'}
        </Button>
      ) : null}
      {t.state ? (
        <Button size="sm" icon={Square} disabled={t.pending} onClick={t.stop}>
          Stop
        </Button>
      ) : null}
    </section>
  );
}

/**
 * On a card, for whoever is handed other people's time: that someone is timing this task right
 * now, and how long they have been on it today.
 */
export function WorkingNow({ task }: { task: Task }) {
  const v = useView();
  const list = timersFor(v).others.get(task.id);
  if (!list?.length) return null;
  return <Working list={list} />;
}

function Working({ list }: { list: TimeLog[] }) {
  const v = useView();
  const now = useNow(30_000);
  const first = list[0]!;
  const names = list.map((l) => v.name(l.userId));
  const short = `${names[0]!.split(' ')[0]}${list.length > 1 ? ` +${list.length - 1}` : ''}`;
  const said = list.map((l) => `${v.name(l.userId)} is timing this now: ${fmtDuration(liveMinutes(l, now, v.tz))} today`).join('. ');
  return (
    <Tooltip label={said}>
      <Pill tone="ok" dot data-working="" aria-label={said} tabIndex={0}>
        {short} · {fmtDuration(liveMinutes(first, now, v.tz))}
      </Pill>
    </Tooltip>
  );
}

/**
 * A timer left running on a day that is over counted to that day's end, which is rarely what
 * was worked. This says so, and leads to that day's report, where the time is put right.
 */
export function LeftTimerNotice({ except, className }: { except?: ISODate; className?: string }) {
  const v = useView();
  const now = useNow(60_000);
  const left = timersFor(v).left.filter((l) => l.date !== except);
  const first = left[0];
  if (!first) return null;
  const title = v.tasks.find((t) => t.id === first.taskId)?.title ?? 'a task';
  return (
    <Banner
      tone="warn"
      icon={TimerOff}
      className={className}
      title={`A timer was left running on ${fmtLong(first.date)}`}
      action={
        <Link to={`/projects/reports?day=${first.date}`} className={buttonClass({ variant: 'outline', size: 'sm' })}>
          Open that day
        </Link>
      }
    >
      “{title}” counted until midnight: {fmtDuration(liveMinutes(first, now, v.tz))}. Open that day’s report and put in the time it really took.
      {left.length > 1 ? ` ${left.length - 1} more ${left.length === 2 ? 'day has' : 'days have'} the same.` : ''}
    </Banner>
  );
}
