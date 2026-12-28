/**
 * When in a day time was spent: stretches by the clock.
 *
 * A time entry says how long (`minutes`). It may also say when: `spans`, each a "from – to" in
 * the workspace's timezone. The timer adds a stretch each time it is paused or stopped; a
 * stretch is typed in when time is logged as "from – to". The two do not have to agree: a
 * person may say an hour and a half between 10 and 12 was an hour of work. Everything that adds
 * time up reads `minutes`; the stretches are only read to say when (`dayStamps` in
 * `domain/reports.ts`).
 */
import { fmtTime, minutesOf, type HHMM } from '@/lib/dates';
import type { Span } from './types';

/** The last minute of a day. A stretch that ran to midnight ends here, so "to" stays a time of that day. */
export const DAY_END: HHMM = '23:59';

export function isHHMM(s: unknown): s is HHMM {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

/** How long a stretch is, in minutes. 0 for one that is not a stretch. */
export function spanMinutes(s: Span): number {
  return isHHMM(s.from) && isHHMM(s.to) ? Math.max(0, minutesOf(s.to) - minutesOf(s.from)) : 0;
}

/** Why a typed "from – to" cannot be kept, or '' when it can. */
export function spanProblem(from: string, to: string): string {
  if (!from && !to) return 'Enter when you started and when you stopped.';
  if (!isHHMM(from) || !isHHMM(to)) return 'Enter both times: when you started and when you stopped.';
  if (minutesOf(to) <= minutesOf(from)) return 'The time you stopped is after the time you started.';
  return '';
}

/**
 * Stretches as they are kept: real ones only, earliest first, and two that touch or overlap
 * made one (a timer paused and picked up again in the same minute is one stretch).
 */
export function cleanSpans(spans: ReadonlyArray<Span> | null | undefined): Span[] {
  const real = (spans ?? []).filter((s) => spanMinutes(s) > 0).map((s) => ({ from: s.from, to: s.to }));
  real.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1));
  const out: Span[] = [];
  for (const s of real) {
    const last = out[out.length - 1];
    if (last && s.from <= last.to) {
      if (s.to > last.to) last.to = s.to;
    } else out.push(s);
  }
  return out;
}

/** The stretches with one more. */
export function addSpan(spans: ReadonlyArray<Span> | null | undefined, more: Span | null): Span[] {
  return cleanSpans(more ? [...(spans ?? []), more] : spans);
}

export function sameSpans(a: ReadonlyArray<Span> | null | undefined, b: ReadonlyArray<Span> | null | undefined): boolean {
  const x = cleanSpans(a);
  const y = cleanSpans(b);
  return x.length === y.length && x.every((s, i) => s.from === y[i].from && s.to === y[i].to);
}

/** "10:00 AM – 11:30 AM" */
export function fmtSpan(s: Span): string {
  return `${fmtTime(s.from)} – ${fmtTime(s.to)}`;
}

/** "10:00 AM – 11:30 AM, 2:00 PM – 2:40 PM", or '' for none. */
export function fmtSpans(spans: ReadonlyArray<Span> | null | undefined): string {
  return cleanSpans(spans).map(fmtSpan).join(', ');
}
