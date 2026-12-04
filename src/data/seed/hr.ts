/**
 * Reform Media's sample HR data: leave requests in every state, the corrections that make
 * the balances believable, a check-in and check-out for every working day of the last two
 * months and this one, and hiring.
 *
 * Only the marks are stored. Late, half day, absent and loss of pay are all worked out by
 * the app from these rows, the shift, the holidays and the approved leave.
 */
import { addDays, dayInMonth, eachDay, hhmm, maxDate, minDate, minutesOf, monthEnd, monthStart, weekday, type ISODate } from '@/lib/dates';
import { onOrAfter } from '@/domain/plans';
import type { Attendance, CandidateStage, GeoMark, ID, LeaveRequest } from '@/domain/types';
import { bid, LEAVE, uid } from './config';
import { HOUR, makeRng, MINUTE, pad, type Kit } from './kit';

export function seedHr(k: Kit): void {
  const T = k.t;
  const cal = k.cal;
  const tenant = T.tenants.find((t) => t.id === k.tenantId)!;
  const members = T.members.filter((m) => m.tenantId === k.tenantId);
  const memberOf = (userId: ID) => members.find((m) => m.userId === userId);
  const wd = (d: ISODate) => onOrAfter(d, cal);
  const m1 = (day: number) => wd(dayInMonth(k.M1, day));
  const m2 = (day: number) => wd(dayInMonth(k.M2, day));
  const soon = (n: number) => wd(addDays(k.today, n));

  // ---------- the dates the company keeps: its birthday, a yearly day, and an outing coming up
  const keptSince = k.past(monthStart(k.M2), '10:15');
  const thisYear = Number(k.today.slice(0, 4));
  T.companyDays.push(
    { id: 'cday_birthday', ...k.r, kind: 'birthday', name: 'Reform Media’s birthday', date: '2019-03-14', yearly: true, note: '', createdAt: keptSince, createdBy: uid('divya') },
    { id: 'cday_annual', ...k.r, kind: 'event', name: 'Annual day', date: `${thisYear - 2}-08-20`, yearly: true, note: 'Awards, then dinner.', createdAt: keptSince, createdBy: uid('divya') },
    { id: 'cday_outing', ...k.r, kind: 'event', name: 'Team outing', date: soon(9), yearly: false, note: 'Leaving the office at 2.', createdAt: keptSince, createdBy: uid('divya') },
  );

  // ---------- leave
  const leave = (who: string, typeId: ID, from: ISODate, to: ISODate, half: LeaveRequest['half'], status: LeaveRequest['status'], reason: string, decisionNote = '') => {
    const end = to < from ? from : to;
    const madeMs = from > k.today ? Math.min(k.ms(addDays(k.today, -2), '16:40'), k.nowMs - 30 * MINUTE) : k.pastMs(addDays(from, -5), '10:30');
    const decided = status === 'approved' || status === 'declined';
    const manager = memberOf(uid(who))?.managerId ?? uid('divya');
    T.leaveRequests.push({
      id: k.id('lv'),
      ...k.r,
      userId: uid(who),
      typeId,
      from,
      to: half ? from : end,
      half,
      reason,
      status,
      decidedBy: decided ? manager : null,
      decidedAt: decided ? k.iso(Math.min(madeMs + 20 * HOUR, k.nowMs - MINUTE)) : status === 'cancelled' ? k.iso(Math.min(madeMs + 6 * HOUR, k.nowMs - MINUTE)) : null,
      decisionNote,
      createdAt: k.iso(madeMs),
    });
  };
  // approved, already taken
  leave('anjali', LEAVE.casual, m2(12), addDays(m2(12), 1), null, 'approved', 'Family function');
  leave('hiba', LEAVE.sick, m2(21), m2(21), null, 'approved', 'Fever');
  leave('dev', LEAVE.earned, m2(26), addDays(m2(26), 3), null, 'approved', 'Trip home');
  leave('irene', LEAVE.sick, m2(7), m2(7), null, 'approved', 'Migraine');
  leave('gokul', LEAVE.casual, m2(16), m2(16), 'second', 'approved', 'Bank work in the afternoon');
  leave('nandita', LEAVE.casual, m2(28), m2(28), null, 'approved', 'Personal');
  leave('faris', LEAVE.casual, m1(6), m1(6), 'first', 'approved', 'School meeting in the morning');
  leave('liya', LEAVE.sick, m1(17), addDays(m1(17), 1), null, 'approved', 'Viral fever, doctor’s note attached');
  leave('rahul', LEAVE.casual, m1(23), m1(23), null, 'approved', 'Wedding in the family');
  leave('minha', LEAVE.casual, m1(11), addDays(m1(11), 1), null, 'approved', 'Travelling to Kochi');
  leave('ramesh', LEAVE.earned, m1(2), addDays(m1(2), 3), null, 'approved', 'Annual visit to the family home');
  leave('akhil', LEAVE.lop, m1(19), addDays(m1(19), 1), null, 'approved', 'Out of casual leave: personal work', 'Approved as loss of pay.');
  leave('meera', LEAVE.casual, m1(26), m1(26), null, 'approved', 'Personal');
  // approved, across the month boundary
  leave('shaan', LEAVE.earned, wd(addDays(monthEnd(k.M1), -1)), addDays(monthStart(k.M0), 1), null, 'approved', 'Cousin’s wedding');
  // approved, still to come
  leave('sneha', LEAVE.earned, soon(8), addDays(soon(8), 3), null, 'approved', 'Family trip');
  leave('fida', LEAVE.casual, soon(5), soon(5), null, 'approved', 'Exam');
  leave('kiran', LEAVE.casual, soon(3), soon(3), 'first', 'approved', 'Passport office in the morning');
  // waiting for a decision: the first two leave work uncovered this week
  leave('dev', LEAVE.casual, soon(1), addDays(soon(1), 1), null, 'pending', 'Sister’s engagement');
  leave('anjali', LEAVE.casual, soon(3), soon(3), null, 'pending', 'Personal');
  leave('akhil', LEAVE.earned, soon(14), addDays(soon(14), 4), null, 'pending', 'Trip');
  leave('hiba', LEAVE.casual, soon(2), soon(2), 'second', 'pending', 'Dentist');
  // declined, cancelled
  leave('amal', LEAVE.casual, m1(13), addDays(m1(13), 1), null, 'declined', 'Short break', 'Shoot week: please pick other dates.');
  leave('minha', LEAVE.earned, m2(19), addDays(m2(19), 4), null, 'declined', 'Trip', 'Two of the sales team were already away.');
  leave('tara', LEAVE.casual, m1(21), m1(21), null, 'cancelled', 'Personal');
  leave('arjun', LEAVE.casual, soon(7), soon(7), null, 'cancelled', 'Plans changed');

  // userId → date → share of the day on approved leave
  const away = new Map<ID, Map<ISODate, number>>();
  for (const r of T.leaveRequests) {
    if (r.tenantId !== k.tenantId || r.status !== 'approved') continue;
    const m = away.get(r.userId) ?? new Map<ISODate, number>();
    for (const d of eachDay(r.from, r.to)) m.set(d, r.half ? 0.5 : 1);
    away.set(r.userId, m);
  }

  // Days taken before the workspace was set up, so balances do not all read as untouched.
  const before = addDays(monthStart(k.M2), -1);
  const adj = makeRng('adjust');
  for (const m of members) {
    if (m.status !== 'active' || m.joinedOn > addDays(before, -240)) continue;
    const put = (typeId: ID, days: number) => {
      if (days === 0) return;
      T.leaveAdjustments.push({ id: k.id('la'), ...k.r, userId: m.userId, typeId, on: before, days, reason: 'Leave taken before the workspace was set up', by: uid('divya'), at: k.past(monthStart(k.M2), '10:00') });
    };
    put(LEAVE.casual, -adj.int(2, 7));
    put(LEAVE.sick, -adj.int(0, 4));
    put(LEAVE.earned, -adj.int(0, 5));
  }

  // ---------- attendance
  const shifts = new Map(T.shifts.filter((s) => s.tenantId === k.tenantId).map((s) => [s.id, s]));
  const office = tenant.settings.office;
  const mark = (ms: number, mode: 'office' | 'home', distanceM: number | null): GeoMark => {
    if (mode === 'home' || !office || distanceM == null) return { at: k.iso(ms), lat: null, lng: null, distanceM: null };
    return { at: k.iso(ms), lat: Math.round((office.lat + distanceM / 111_320) * 1e6) / 1e6, lng: office.lng, distanceM };
  };
  const firstSunday = (() => {
    let d = monthStart(k.M1);
    while (weekday(d) !== 0) d = addDays(d, 1);
    return d;
  })();
  const yesterday = addDays(k.today, -1);
  const rowOf = new Map<string, Attendance>();
  const push = (a: Attendance) => {
    rowOf.set(`${a.userId}:${a.date}`, a);
    T.attendance.push(a);
  };

  for (const m of members) {
    if (m.status === 'invited') continue;
    const shift = m.shiftId ? shifts.get(m.shiftId) : undefined;
    if (!shift) continue;
    const key = m.userId.slice(2);
    const rng = makeRng(`attendance:${m.userId}`);
    const lateP = key === 'akhil' ? 0.3 : key === 'dev' ? 0.18 : key === 'gokul' ? 0.12 : 0.07;
    const missP = key === 'shaan' ? 0.08 : 0.015;
    const absentP = key === 'liya' ? 0.03 : 0.012;
    const from = maxDate(monthStart(k.M2), m.joinedOn);
    const to = minDate(yesterday, m.leftOn ?? yesterday);
    for (const d of from <= to ? eachDay(from, to) : []) {
      const sh = shift.days[weekday(d)];
      if (!sh || cal.holidays.has(d)) continue;
      const onLeave = away.get(m.userId)?.get(d) ?? 0;
      if (onLeave >= 1) continue;
      const lastMonth = d.startsWith(k.M1);
      const forced = lastMonth && ((key === 'liya' && d === m1(8)) || (key === 'akhil' && d === m1(15)));
      if (!forced && rng.next() < absentP) continue;
      const start = minutesOf(sh.start);
      const end = minutesOf(sh.end);
      const r = rng.next();
      // A half day of leave in the morning means coming in at midday.
      let inMin = onLeave && T.leaveRequests.some((q) => q.userId === m.userId && q.from === d && q.half === 'first' && q.status === 'approved') ? start + Math.floor((end - start) / 2) + rng.int(-5, 5) : r < 0.012 ? start + rng.int(125, 190) : r < 0.012 + lateP ? start + rng.int(11, 55) : start + rng.int(-20, 8);
      const home = key === 'fida' ? weekday(d) === 5 && rng.chance(0.9) : key === 'amal' ? rng.chance(0.25) : rng.chance(0.04);
      const r2 = rng.next();
      let outMin: number | null = r2 < missP ? null : r2 < missP + 0.02 ? end - rng.int(150, 260) : end + rng.int(-4, 50);
      if (onLeave && outMin != null && T.leaveRequests.some((q) => q.userId === m.userId && q.from === d && q.half === 'second' && q.status === 'approved')) outMin = start + Math.floor((end - start) / 2) + rng.int(-5, 10);
      if (outMin != null && outMin <= inMin + 30) outMin = inMin + 60;
      let mode: 'office' | 'home' = home ? 'home' : 'office';
      let distance: number | null = mode === 'office' ? rng.int(8, 95) : null;
      const row: Attendance = { id: k.id('at', 5), ...k.r, userId: m.userId, date: d, mode, in: mark(0, mode, distance), out: null, note: '', regularised: null };
      if (key === 'akhil' && d === m1(15) && lastMonth) {
        // Marked "office" from a client site two kilometres away.
        mode = 'office';
        distance = 2400;
        row.mode = mode;
        row.note = 'At a client site in the morning';
      }
      if (key === 'liya' && d === m1(8) && lastMonth) {
        // Forgot to check out; HR corrected it the next day.
        inMin = start - 6;
        outMin = end + 5;
        const inAt = k.iso(k.ms(d, hhmm(inMin)));
        row.regularised = { by: uid('divya'), at: k.past(addDays(d, 1), '10:15'), reason: 'Forgot to check out: her team lead confirmed she left at 6:35 PM', previousIn: inAt, previousOut: null };
      }
      row.in = mark(k.ms(d, hhmm(inMin)), mode, distance);
      row.out = outMin != null ? mark(k.ms(d, hhmm(outMin)), mode, distance != null && distance < 500 ? rng.int(8, 95) : distance) : null;
      push(row);
    }

    // A Sunday shoot: worked on a weekly off, with a comp off for it.
    if (key === 'shaan' && firstSunday >= m.joinedOn && firstSunday < k.today && !rowOf.has(`${m.userId}:${firstSunday}`)) {
      push({ id: k.id('at', 5), ...k.r, userId: m.userId, date: firstSunday, mode: 'office', in: mark(k.ms(firstSunday, '10:02'), 'office', 40), out: mark(k.ms(firstSunday, '15:10'), 'office', 55), note: 'Sunday shoot', regularised: null });
      T.leaveAdjustments.push({ id: k.id('la'), ...k.r, userId: m.userId, typeId: LEAVE.comp, on: firstSunday, days: 1, reason: 'Worked the Sunday shoot', by: uid('divya'), at: k.past(addDays(firstSunday, 1), '11:00') });
    }

    // Today, as far as the day has got.
    if (m.status !== 'active' || m.joinedOn > k.today || (m.leftOn && m.leftOn < k.today)) continue;
    const sh = shift.days[weekday(k.today)];
    if (!sh || cal.holidays.has(k.today) || (away.get(m.userId)?.get(k.today) ?? 0) >= 1) continue;
    if (rng.chance(0.1)) continue; // not in yet
    const start = minutesOf(sh.start);
    const inMin = rng.next() < lateP ? start + rng.int(11, 50) : start + rng.int(-18, 8);
    const inMs = k.ms(k.today, hhmm(inMin));
    if (inMs > k.nowMs - MINUTE) continue;
    const mode: 'office' | 'home' = key === 'amal' && rng.chance(0.3) ? 'home' : 'office';
    const outMs = k.ms(k.today, hhmm(minutesOf(sh.end) + rng.int(0, 25)));
    push({ id: k.id('at', 5), ...k.r, userId: m.userId, date: k.today, mode, in: mark(inMs, mode, mode === 'office' ? rng.int(8, 95) : null), out: outMs <= k.nowMs - MINUTE && rng.chance(0.85) ? mark(outMs, mode, mode === 'office' ? rng.int(8, 95) : null) : null, note: '', regularised: null });
  }

  // ---------- hiring
  T.openings.push({ id: 'op_01', ...k.r, title: 'Motion designer', boardId: bid('video'), desk: null, description: 'Two to four years of motion work for social. A reel of recent pieces matters more than a degree.', slug: 'motion-designer', openedOn: dayInMonth(k.M1, 5), status: 'open', closedOn: null });
  T.openings.push({ id: 'op_02', ...k.r, title: 'Sales executive', boardId: null, desk: 'Sales', description: 'Answer new leads within fifteen minutes, run discovery calls and send proposals.', slug: 'sales-executive', openedOn: minDate(k.today, addDays(k.today, -9)), status: 'open', closedOn: null });
  T.openings.push({ id: 'op_03', ...k.r, title: 'Content writer', boardId: bid('social'), desk: null, description: 'Captions, scripts and blog articles in English and Malayalam.', slug: 'content-writer', openedOn: dayInMonth(k.M2, 10), status: 'closed', closedOn: addDays(monthStart(k.M0), -6) });

  const people: Array<[opening: ID, name: string, stage: CandidateStage, source: 'link' | 'referral' | 'manual', experience: string, rating: number | null, notes: string]> = [
    ['op_01', 'Rithika Suresh', 'applied', 'link', '2 years', null, ''],
    ['op_01', 'Joseph Chacko', 'applied', 'link', '1 year', null, ''],
    ['op_01', 'Aparna Vinod', 'applied', 'referral', '3 years', null, 'Referred by Dev.'],
    ['op_01', 'Nabeel Hassan', 'shortlisted', 'link', '4 years', 4, 'Strong reel: kinetic type and product loops.'],
    ['op_01', 'Sreelakshmi Babu', 'shortlisted', 'link', '2 years', 3, 'Good eye, limited After Effects.'],
    ['op_01', 'Kevin Antony', 'interview', 'manual', '3 years', 4, 'Interview with Vishnu on Friday.'],
    ['op_01', 'Tania Rose', 'rejected', 'link', 'Fresher', 2, 'No motion work in the portfolio.'],
    ['op_02', 'Ameen Shah', 'applied', 'link', '1 year', null, ''],
    ['op_02', 'Gayathri Mohan', 'applied', 'link', '2 years', null, ''],
    ['op_02', 'Sidharth Nair', 'shortlisted', 'referral', '3 years', 4, 'Sold ad space for a radio station.'],
    ['op_02', 'Hridya Paul', 'interview', 'link', '2 years', 4, 'Second round with Rahul.'],
    ['op_02', 'Mohammed Riyas', 'offer', 'link', '4 years', 5, 'Offer sent; joining date to be confirmed.'],
    ['op_03', 'Neha Balan', 'hired', 'link', '2 years', 5, 'Joined this month.'],
    ['op_03', 'Alan Thomas', 'rejected', 'link', '1 year', 2, 'Writing test was thin.'],
    ['op_03', 'Shifa Latheef', 'rejected', 'referral', '3 years', 3, 'Wanted remote only.'],
  ];
  people.forEach(([openingId, name, stage, source, experience, rating, notes], i) => {
    const opening = T.openings.find((o) => o.id === openingId)!;
    const appliedMs = k.pastMs(addDays(opening.openedOn, 2 + (i % 5) * 2), hhmm(10 * 60 + i * 23));
    const slug = name.toLowerCase().replace(/[^a-z]+/g, '-');
    T.candidates.push({
      id: k.id('cd'),
      ...k.r,
      openingId,
      name,
      phone: `91900040${pad(i + 1, 4)}`,
      email: `${slug.replace(/-/g, '.')}@example.com`,
      city: ['Kozhikode', 'Kochi', 'Kannur', 'Thrissur', 'Malappuram'][i % 5],
      experience,
      portfolioUrl: `https://portfolio.example.com/${slug}`,
      resumeUrl: `https://files.example.com/resumes/${slug}.pdf`,
      source,
      stage,
      rating,
      notes,
      appliedAt: k.iso(appliedMs),
      stageSince: k.iso(stage === 'applied' ? appliedMs : Math.min(appliedMs + (2 + (i % 4)) * 24 * HOUR, k.nowMs - MINUTE)),
    });
  });
}

