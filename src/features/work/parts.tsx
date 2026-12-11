/**
 * The pieces of My work: a day's load in words and a meter, a task as a row with its one
 * next action, and the small dialog that logs time.
 */
import { useMemo, useState } from 'react';
import { Camera, Timer } from 'lucide-react';
import { useAct, useView } from '@/data';
import { logTime, moveTask, sendForApproval } from '@/data/actions';
import type { ID, ISODate, Task } from '@/domain/types';
import { addDays, dateOfTs, fmtDayMonth, fmtDuration, fmtTime, fmtWeekdayDay, monthName, plural } from '@/lib/dates';
import { cn, sortBy } from '@/lib/util';
import { useOpenTask } from '@/shell/drawers';
import { RowTimer } from '@/widgets/TaskTimer';
import { Avatar, BoardChip, Button, Combobox, DateInput, Dialog, DueChip, DurationInput, Field, Icon, IconButton, Input, ListRow, Meter, Pill, promptText, type ComboOption, type PillTone } from '@/ui';
import { loadWords, nextActions, turnStep, type DayCell, type NextAction, type ShootRow, type TaskRow } from './lib';

// ---------------------------------------------------------------- load

const TONE_PILL: Record<DayCell['tone'], PillTone> = { free: 'neutral', fine: 'neutral', tight: 'warn', over: 'bad' };

/** The state of a day as a word with its colour: "Over by 2h", "Tight", "On leave". */
export function LoadWord({ cell, className }: { cell: DayCell; className?: string }) {
  if (!cell.word) return null;
  return (
    <Pill tone={TONE_PILL[cell.tone]} className={className}>
      {cell.word}
    </Pill>
  );
}

/** "5h 30m of 7h" beside its meter. */
export function LoadLine({ cell, label, className }: { cell: DayCell; label: string; className?: string }) {
  return (
    <span className={cn('flex min-w-0 items-center gap-2', className)}>
      <span className="num flex-none text-sm font-semibold whitespace-nowrap">{loadWords(cell.minutes, cell.cap.minutes)}</span>
      <Meter value={cell.minutes} max={cell.cap.minutes} label={label} thin />
    </span>
  );
}

// ---------------------------------------------------------------- the next action

/** The buttons that move a task on. A click here never opens the row it sits in. */
export function NextActions({ task, rounds }: { task: Task; rounds: Set<ID> }) {
  const v = useView();
  const run = useAct();
  const actions = nextActions(v, task, rounds);
  if (actions.length === 0) return null;

  const go = async (a: NextAction) => {
    if (a.how === 'approval') {
      await run(() => sendForApproval(task.id), a.done);
      return;
    }
    if (!a.toStageId) return;
    const to = a.toStageId;
    if (a.how === 'changes') {
      const back = v.stage(to);
      const note = await promptText({
        title: 'Send back for changes',
        label: 'What needs to change',
        body: `${task.title} goes back to ${back?.name ?? 'the stage before'}, and whoever does that stage is told what you wrote.`,
        required: true,
        multiline: true,
        confirmLabel: 'Send back',
      });
      if (note == null) return;
      await run(() => moveTask(task.id, to, { changes: true, note }), a.done);
      return;
    }
    await run(() => moveTask(task.id, to), a.done);
  };

  return (
    <span className="flex flex-none items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      {actions.map((a) => (
        <Button key={a.id} size="xs" variant={a.id === 'back' ? 'outline' : 'soft'} disabled={run.pending} onClick={() => void go(a)}>
          {a.label}
        </Button>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- rows

const waitWords = (days: number): string => (days === 0 ? 'since today' : `for ${plural(days, 'day')}`);

export interface TaskLineProps {
  row: TaskRow;
  rounds: Set<ID>;
  /** Shows the small "Log time" button. */
  onLog?: (taskId: ID) => void;
  /** Starts the row with its day, for a list that mixes days. */
  showDay?: boolean;
}

/** One task of mine: what it is, where it stands, when it is due, how long it takes, and the next thing to do. */
export function TaskLine({ row, rounds, onLog, showDay }: TaskLineProps) {
  const v = useView();
  const open = useOpenTask();
  const { info } = row;
  const t = info.task;
  const done = row.state === 'done';

  // Where it stands, in words that fit the kind of row.
  let stands: string;
  if (done) stands = `${row.stage?.name ?? 'Step'} · finished ${fmtWeekdayDay(row.day)}`;
  else if (row.turn && info.kind === 'client' && rounds.has(t.id)) stands = `${info.stage?.name ?? 'With the client'} · sent, waiting on the client ${waitWords(row.waited ?? 0)}`;
  else if (row.turn) stands = row.stage?.name ?? info.stage?.name ?? '';
  else if (row.step && info.responsible?.id === v.me) stands = `Your later step: ${row.stage?.name ?? 'next'} · comes after ${v.stage(turnStep(v, t)?.stageId)?.name ?? info.stage?.name ?? 'the step before'}`;
  else if (row.step) stands = `Your step: ${row.stage?.name ?? 'later'} · the task is in ${info.stage?.name ?? 'another stage'} with ${info.responsible?.name ?? 'nobody assigned'}`;
  else stands = `${info.stage?.name ?? ''} · with ${info.responsible?.name ?? 'nobody yet'} ${waitWords(row.waited ?? 0)}`;

  const rolled = row.turn && !done && row.step?.plannedOn && row.step.plannedOn < v.today ? `planned for ${fmtDayMonth(row.step.plannedOn)}` : '';
  const meta = [info.client?.name ?? 'Internal', t.type, rolled].filter(Boolean).join(' · ');

  return (
    <ListRow onClick={() => open(t.id)} done={done} data-task={t.id} className="py-2">
      {showDay ? <span className="num w-[50px] flex-none text-xs font-medium text-ink3">{fmtWeekdayDay(row.day)}</span> : null}
      <Avatar name={info.client?.name ?? info.board?.name ?? t.title} tone={info.client?.tone} shape="square" size="md" title="" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-base font-semibold">{t.title}</span>
          {row.handed ? (
            <Pill tone="info" className="flex-none">
              New today
            </Pill>
          ) : null}
          {t.changesRequested && !done ? (
            <Pill tone="warn" className="flex-none">
              Changes asked for
            </Pill>
          ) : null}
          {info.carried ? (
            <Pill tone="pur" className="flex-none">
              From {monthName(t.workMonth)}
            </Pill>
          ) : null}
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-ink3">
          {info.board ? <BoardChip color={info.board.color} className="flex-none text-xs">{info.board.name}</BoardChip> : null}
          <span className="truncate">
            {stands ? `· ${stands} · ` : '· '}
            {meta}
          </span>
        </div>
      </div>
      {done ? <DueChip tone="ok">Done</DueChip> : <DueChip tone={info.due.tone}>{info.due.label}</DueChip>}
      <span className="num w-[52px] flex-none text-right text-sm text-ink2" title="Estimate for this step">
        {row.minutes > 0 ? fmtDuration(row.minutes) : '—'}
      </span>
      {done ? null : <RowTimer task={t} />}
      {onLog ? (
        <span className="flex flex-none" onClick={(e) => e.stopPropagation()}>
          <IconButton icon={Timer} label={`Log time on ${t.title}`} variant="ghost" size="xs" tooltip={false} onClick={() => onLog(t.id)} />
        </span>
      ) : null}
      {row.turn && !done ? <NextActions task={t} rounds={rounds} /> : null}
    </ListRow>
  );
}

/** A shoot the person is crew on. It takes hours like any other work, and nothing here moves it. */
export function ShootLine({ row, showDay }: { row: ShootRow; showDay?: boolean }) {
  const v = useView();
  const shoot = v.shoots.find((s) => s.id === row.item.shootId);
  const client = v.clientLabel(row.item.clientId);
  return (
    <ListRow done={row.state === 'done'} className="py-2">
      {showDay ? <span className="num w-[50px] flex-none text-xs font-medium text-ink3">{fmtWeekdayDay(row.day)}</span> : null}
      <span className="grid size-7 flex-none place-items-center rounded-[8px] bg-line2 text-ink2">
        <Icon icon={Camera} size={15} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-base font-semibold">{row.item.title}</div>
        <div className="truncate text-xs text-ink3">{['Shoot', client?.name, shoot ? `${fmtTime(shoot.start)} – ${fmtTime(shoot.end)}` : null, shoot?.location].filter(Boolean).join(' · ')}</div>
      </div>
      <DueChip tone={row.state === 'done' ? 'ok' : 'none'}>{row.state === 'done' ? 'Done' : 'Shoot'}</DueChip>
      <span className="num w-[52px] flex-none text-right text-sm text-ink2">{fmtDuration(row.minutes)}</span>
    </ListRow>
  );
}

// ---------------------------------------------------------------- log time

/** `'pick'` opens the dialog with no task chosen; a task id opens it on that task. */
export type LogTarget = ID | 'pick' | null;

export function LogTimeDialog({ target, onClose }: { target: LogTarget; onClose: () => void }) {
  return (
    <Dialog open={target != null} onOpenChange={(o) => !o && onClose()} title="Log time" description="Time you spent on a task. It counts toward the hours used for its client." size="sm">
      {target != null ? <LogTimeForm key={target} initial={target === 'pick' ? null : target} onClose={onClose} /> : null}
    </Dialog>
  );
}

/** Tasks the person is on: open ones, and ones finished in the last fortnight. */
export function useLoggable(): Task[] {
  const v = useView();
  return useMemo(() => {
    const since = addDays(v.today, -14);
    const mine = v.tasks.filter((t) => !t.cancelledAt && (t.steps.some((s) => s.userId === v.me) || t.helperIds.includes(v.me)) && (!t.completedAt || dateOfTs(t.completedAt, v.tz) >= since));
    return sortBy(mine, (t) => (t.completedAt ? 1 : 0), (t) => t.dueOn, (t) => t.title);
  }, [v]);
}

function LogTimeForm({ initial, onClose }: { initial: ID | null; onClose: () => void }) {
  const v = useView();
  const run = useAct();
  const tasks = useLoggable();
  const [taskId, setTaskId] = useState<ID | null>(initial);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [date, setDate] = useState<ISODate | ''>(v.today);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);

  const options = useMemo<ComboOption[]>(() => {
    const list = tasks.map((t) => ({ value: t.id, label: t.title, sub: [v.clientLabel(t.clientId)?.name ?? 'Internal', v.board(t.boardId)?.name, t.completedAt ? 'done' : null].filter(Boolean).join(' · '), dot: v.board(t.boardId)?.color }));
    const chosen = initial ? v.tasks.find((t) => t.id === initial) : undefined;
    if (chosen && !list.some((o) => o.value === chosen.id)) list.unshift({ value: chosen.id, label: chosen.title, sub: v.clientLabel(chosen.clientId)?.name ?? 'Internal', dot: v.board(chosen.boardId)?.color });
    return list;
  }, [tasks, initial, v]);

  const errors = {
    task: taskId ? '' : 'Choose the task.',
    minutes: minutes && minutes > 0 ? '' : 'Enter the time spent, like 1h 30m.',
    date: date ? '' : 'Choose the day.',
  };

  const save = async () => {
    setTried(true);
    if (errors.task || errors.minutes || errors.date || !taskId || !minutes || !date) return;
    const title = v.tasks.find((t) => t.id === taskId)?.title ?? 'the task';
    const row = await run(() => logTime(taskId, { date, minutes, note }), `Logged ${fmtDuration(minutes)} on ${title}`);
    if (row) onClose();
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label="Task" required error={tried ? errors.task : undefined}>
        <Combobox value={taskId} onChange={setTaskId} options={options} placeholder="Choose a task" searchable emptyText="You are not on any open task." />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Time spent" required error={tried ? errors.minutes : undefined}>
          <DurationInput value={minutes} onChange={setMinutes} max={24 * 60} autoFocus={initial != null} />
        </Field>
        <Field label="Day" required error={tried ? errors.date : undefined}>
          <DateInput value={date} onChange={setDate} max={v.today} />
        </Field>
      </div>
      <Field label="Note" hint="Optional. What the time went on.">
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="First cut, two rounds of colour" />
      </Field>
      <div className="mt-1 flex items-center justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="dark" loading={run.pending}>
          Log time
        </Button>
      </div>
    </form>
  );
}
