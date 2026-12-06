/**
 * Daily work reports for the sample: most people hand one in for most of the days they logged
 * time on, a few a day late, a few left as drafts, and today's are mostly not in yet. The
 * time on tasks is already there (the time logs `seedWork` wrote), so a report only adds what
 * was on no task and a remark. It draws from its own random source: nothing else in the
 * sample moves because reports exist.
 */
import { addDays } from '@/lib/dates';
import type { ID, ISODate } from '@/domain/types';
import { makeRng, type Kit } from './kit';

const REMARKS = [
  'Waiting on the client for the product shots before the next round.',
  'Second option took longer than planned: the brief changed after lunch.',
  'All of today’s posts are scheduled.',
  'Need the brand fonts from the client to finish the carousel.',
  'Half the day went on revisions.',
];
const OTHER: Array<[string, number]> = [
  ['Team stand-up', 20],
  ['Client call', 30],
  ['Weekly planning meeting', 45],
  ['Shoot recce', 90],
];

export function seedReports(k: Kit): void {
  const rng = makeRng(`reports:${k.today}`);
  const from = addDays(k.today, -21);
  const days = new Map<string, { userId: ID; date: ISODate }>();
  for (const l of k.t.timeLogs) {
    if (l.tenantId !== k.tenantId || l.date < from || l.date > k.today) continue;
    days.set(`${l.date}|${l.userId}`, { userId: l.userId, date: l.date });
  }
  for (const key of [...days.keys()].sort()) {
    const { userId, date } = days.get(key)!;
    const roll = rng.next();
    const today = date === k.today;
    // Today is not over: a few have started theirs, nobody has handed in. Earlier days are mostly in.
    const state = today ? (roll < 0.3 ? 'draft' : 'none') : roll < 0.82 ? 'submitted' : roll < 0.9 ? 'draft' : 'none';
    if (state === 'none') continue;
    const late = state === 'submitted' && rng.chance(0.12);
    const other = rng.chance(0.35) ? [rng.pick(OTHER)].map(([what, minutes], i) => ({ id: `${k.id('ow', 5)}_${i}`, what, minutes, note: '' })) : [];
    const submittedAt = state === 'submitted' ? (late ? k.past(addDays(date, 1), '09:40') : k.past(date, `18:${String(rng.int(0, 5))}5`)) : null;
    k.t.workReports.push({
      id: k.id('wr', 5),
      ...k.r,
      userId,
      date,
      other,
      remarks: rng.chance(0.4) ? rng.pick(REMARKS) : '',
      submittedAt,
      changedAt: null,
      createdAt: submittedAt ?? k.past(date, '17:30'),
    });
  }
}
