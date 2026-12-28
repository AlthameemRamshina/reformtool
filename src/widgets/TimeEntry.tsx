/**
 * Giving time by hand, two ways: how long it took ("1h 30m"), or when it was ("10:00 AM to
 * 11:30 AM"), which is as long as that stretch and is kept on the entry so the day's report can
 * say when. The Log time dialog and a task's Time tab both use it.
 */
import { useState } from 'react';
import { spanMinutes, spanProblem } from '@/domain/spans';
import { fmtDuration } from '@/lib/dates';
import { DurationInput, Field, Segmented, TimeInput } from '@/ui';

export type TimeEntryMode = 'length' | 'clock';

export interface TimeEntry {
  mode: TimeEntryMode;
  setMode: (m: TimeEntryMode) => void;
  minutes: number | null;
  setMinutes: (m: number | null) => void;
  from: string;
  setFrom: (t: string) => void;
  to: string;
  setTo: (t: string) => void;
  /** Why it cannot be logged yet, or ''. */
  problem: string;
  /** How long the time comes to, however it was given. 0 until it is a real length. */
  total: number;
  /** What `logTime` takes for it, once there is no problem. */
  value: { minutes: number } | { from: string; to: string } | null;
  reset: () => void;
}

export function useTimeEntry(): TimeEntry {
  const [mode, setMode] = useState<TimeEntryMode>('length');
  const [minutes, setMinutes] = useState<number | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const clock = mode === 'clock';
  const problem = clock ? spanProblem(from, to) : minutes && minutes > 0 ? '' : 'Enter the time spent, like 1h 30m.';
  const total = problem ? 0 : clock ? spanMinutes({ from, to }) : (minutes ?? 0);
  return {
    mode,
    setMode,
    minutes,
    setMinutes,
    from,
    setFrom,
    to,
    setTo,
    problem,
    total,
    value: problem ? null : clock ? { from, to } : { minutes: minutes ?? 0 },
    reset: () => {
      setMinutes(null);
      setFrom('');
      setTo('');
    },
  };
}

/** The switch between the two ways. */
export function TimeEntrySwitch({ t, className }: { t: TimeEntry; className?: string }) {
  return (
    <Segmented<TimeEntryMode>
      aria-label="How to give the time"
      size="sm"
      className={className}
      value={t.mode}
      onChange={t.setMode}
      options={[
        { value: 'length', label: 'Time spent' },
        { value: 'clock', label: 'From – to' },
      ]}
    />
  );
}

/** The field for the way chosen: one for a length, two for a stretch. They sit in the caller's own grid or row. */
export function TimeEntryFields({ t, tried, autoFocus, width, required }: { t: TimeEntry; tried?: boolean; autoFocus?: boolean; width?: string; required?: boolean }) {
  if (t.mode === 'length') {
    return (
      <Field label="Time spent" required={required} error={tried && t.problem ? t.problem : undefined} className={width}>
        <DurationInput value={t.minutes} onChange={t.setMinutes} max={24 * 60} autoFocus={autoFocus} />
      </Field>
    );
  }
  const bad = !!tried && !!t.problem;
  return (
    <>
      <Field label="From" required={required} className={width}>
        <TimeInput value={t.from} onChange={t.setFrom} invalid={bad} autoFocus={autoFocus} />
      </Field>
      <Field label="To" required={required} error={bad ? t.problem : undefined} hint={t.total ? `${fmtDuration(t.total)} in all` : undefined} className={width}>
        <TimeInput value={t.to} onChange={t.setTo} invalid={bad} />
      </Field>
    </>
  );
}
