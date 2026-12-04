/**
 * Moments (timestamps) as words, in a workspace's timezone.
 * Calendar dates have their own formatters in ./dates.
 */
import { dateOfTs, diffDays, fmtDate, fmtDayMonth, fmtTime, timeOfTs, type TS } from './dates';

/** "just now", "5 min ago", "2 h ago", "Yesterday", "3 days ago", then the date. */
export function timeAgo(ts: TS, now: TS, tz: string): string {
  const mins = Math.floor((Date.parse(now) - Date.parse(ts)) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const today = dateOfTs(now, tz);
  const day = dateOfTs(ts, tz);
  const days = diffDays(today, day);
  if (days <= 0) return `${Math.floor(mins / 60)} h ago`;
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return day.slice(0, 4) === today.slice(0, 4) ? fmtDayMonth(day) : fmtDate(day);
}

/** "2 Dec, 9:32 am" — or with the year when it is not this one. */
export function fmtStamp(ts: TS, tz: string, now?: TS): string {
  const day = dateOfTs(ts, tz);
  const sameYear = now ? dateOfTs(now, tz).slice(0, 4) === day.slice(0, 4) : true;
  return `${sameYear ? fmtDayMonth(day) : fmtDate(day)}, ${fmtTime(timeOfTs(ts, tz))}`;
}

/** "9:32 am" */
export function fmtClock(ts: TS, tz: string): string {
  return fmtTime(timeOfTs(ts, tz));
}
