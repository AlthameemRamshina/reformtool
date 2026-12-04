/**
 * Three months of work for Reform Media.
 *
 * Every plan task is made by `proposeMonth`, the same function the app's monthly run
 * uses, so the keys (plan line, month, n) match and running the month again adds nothing.
 * Each task is then walked through its board with `moveStage`, one hop at a time, so its
 * steps, its history, its time logs and its approval rounds all agree with each other.
 */
import { addDays, addMonths, dayInMonth, fmtDayMonth, hhmm, maxDate, monthEnd, monthStart, weekday, type ISODate, type MonthKey } from '@/lib/dates';
import { loadFor } from '@/domain/capacity';
import { monthElapsed } from '@/domain/months';
import { buildSteps, isWorkingDay, monthsDue, onOrAfter, onOrBefore, planFor, proposeMonth, workingDaysBefore } from '@/domain/plans';
import { assignStep, moveStage, responsibleId } from '@/domain/tasks';
import type { Approval, Client, ID, Retainer, Stage, Task, TaskEvent, TaskEventKind } from '@/domain/types';
import { cid, clientKey, lineKey } from './clients';
import { bid, sid, uid, type BoardKey } from './config';
import { sharonLeftOn } from './people';
import { DAY, HOUR, makeRng, MINUTE, type Kit } from './kit';

type Fate =
  | { kind: 'todo' }
  | { kind: 'done'; atMs: number; clientChanges?: boolean; notBeforeMs?: number }
  | { kind: 'open'; stage: 'main' | 'review' | 'client' | 'scheduled' | 'first_active'; sinceMs: number; approval?: 'opened' | 'none'; publishMs?: number }
  | { kind: 'sent_back'; from: 'review' | 'client'; sinceMs: number }
  | { kind: 'dropped'; atMs: number; reason: string; started: boolean; actorId?: ID | null };

interface Ix {
  main: number;
  review: number;
  client: number;
  sched: number;
  done: number;
  firstActive: number;
}

/** [done after the month ended, still open today, dropped] among a month's own creatives. */
type Slip = [late: number, open: number, drop: number];
const PAST: Record<string, { m2: Slip; m1: Slip; dropNext?: boolean }> = {
  zay: { m2: [0, 0, 0], m1: [0, 0, 0] },
  kad: { m2: [2, 1, 0], m1: [3, 4, 1], dropNext: true },
  tid: { m2: [0, 0, 0], m1: [0, 0, 0] },
  ory: { m2: [1, 0, 0], m1: [2, 0, 1] },
  nor: { m2: [0, 0, 0], m1: [1, 1, 0] },
  nil: { m2: [0, 0, 1], m1: [1, 0, 0] },
  map: { m2: [1, 0, 0], m1: [0, 3, 1], dropNext: true },
  urb: { m2: [0, 0, 0], m1: [2, 0, 0] },
  lum: { m2: [0, 0, 2], m1: [0, 0, 0] },
  brew: { m2: [0, 0, 0], m1: [0, 0, 0] },
  ver: { m2: [1, 0, 0], m1: [2, 2, 0] },
  har: { m2: [0, 0, 0], m1: [1, 0, 0] },
  mar: { m2: [0, 0, 0], m1: [0, 0, 0] },
};
type PaceWant = 'ahead' | 'on' | 'behind' | 'paused';
const NOW: Record<string, { pace: PaceWant; inflight: number }> = {
  zay: { pace: 'on', inflight: 5 },
  kad: { pace: 'behind', inflight: 4 },
  tid: { pace: 'ahead', inflight: 4 },
  ory: { pace: 'on', inflight: 3 },
  nor: { pace: 'on', inflight: 4 },
  nil: { pace: 'paused', inflight: 0 },
  urb: { pace: 'behind', inflight: 5 },
  brew: { pace: 'ahead', inflight: 2 },
  ver: { pace: 'on', inflight: 6 },
  har: { pace: 'on', inflight: 3 },
  mar: { pace: 'ahead', inflight: 3 },
};

const OPEN_PAST = ['client:5', 'main', 'sent_back:review', 'review', 'client:9', 'main', 'todo'];
const OPEN_NOW = ['main', 'review', 'client:1', 'main', 'client:4', 'sent_back:review', 'first_active', 'client:0', 'sent_back:client', 'review'];

const DROP_REASONS = ['Client cancelled the campaign', 'Replaced by the festival reel', 'The shoot location fell through', 'Offer withdrawn by the client'];
const CLIENT_CHANGES = ['Please make the logo bigger and change the offer line.', 'Wrong price on the second frame.', 'Can we try a warmer background?', 'The music does not fit the brand, please change it.', 'Use the new store address.'];
const CLIENT_OK = ['', '', 'Looks good.', 'Approved, thank you.', 'Go ahead.'];
const REVIEW_NOTES = ['The headline is getting lost: push the contrast.', 'The crop is off on the story size.', 'Typo in the second line.', 'The pacing drags in the middle, trim three seconds.', 'Swap the hero image for the wider shot.'];
const CHATTER = ['Picked up, will share a first cut today.', 'Waiting on the product shots from the client.', 'Used last month’s grid so the feed stays consistent.', 'Two options attached, I prefer the second.', 'Sizes done for feed and story.', 'Caption is in the doc, hashtags trimmed to five.'];

const MEDIA = [
  ['Malabar Chronicle', 'Sreeja Warrier', 'Business'],
  ['Kerala Business Weekly', 'Manoj Pisharody', 'Startups and SMEs'],
  ['Coastline Daily', 'Asha Kurian', 'City and lifestyle'],
  ['The Calicut Ledger', 'Rashid Koya', 'Real estate'],
  ['Spice Route Magazine', 'Elsa Tharakan', 'Food and travel'],
  ['Startup Kerala Review', 'Nived Shankar', 'Technology'],
  ['South Lifestyle', 'Diya Fernandes', 'Fashion and retail'],
  ['Gulf Malayali Post', 'Shameer Bava', 'NRI and diaspora'],
  ['Auto Lane India', 'Kevin Dsouza', 'Automotive'],
  ['Wellness Today South', 'Dr. Geetha Raman', 'Health'],
];

const CHECKLISTS: Partial<Record<BoardKey, string[]>> = {
  video: ['Script signed off', 'Footage backed up', 'Colour and sound pass', 'Subtitles added', 'Cover frame picked'],
  web: ['Keyword brief', 'Draft written', 'Images sourced', 'Meta title and description'],
};

interface Gen {
  client: Client;
  retainer: Retainer;
  month: MonthKey;
  tasks: Task[];
}

export function seedWork(k: Kit): void {
  const T = k.t;
  const rng = makeRng('work');
  const cal = k.cal;
  const mine = <R extends { tenantId: ID }>(rows: R[]) => rows.filter((r) => r.tenantId === k.tenantId);

  // ---------- lookups
  const stagesByBoard = new Map<ID, Stage[]>();
  for (const s of mine(T.stages)) {
    const list = stagesByBoard.get(s.boardId) ?? [];
    list.push(s);
    stagesByBoard.set(s.boardId, list);
  }
  for (const list of stagesByBoard.values()) list.sort((a, b) => a.position - b.position);
  const stagesOf = (boardId: ID): Stage[] => stagesByBoard.get(boardId) ?? [];
  const stageById = new Map(mine(T.stages).map((s) => [s.id, s]));
  const boardKeyOf = (boardId: ID) => boardId.slice(2) as BoardKey;
  const ixCache = new Map<ID, Ix>();
  const ixOf = (boardId: ID): Ix => {
    let ix = ixCache.get(boardId);
    if (!ix) {
      const l = stagesOf(boardId);
      ix = {
        main: l.findIndex((s) => s.main),
        review: l.findIndex((s) => s.kind === 'review'),
        client: l.findIndex((s) => s.kind === 'client'),
        sched: l.findIndex((s) => s.kind === 'scheduled'),
        done: l.findIndex((s) => s.kind === 'done'),
        firstActive: l.findIndex((s) => s.kind === 'active'),
      };
      ixCache.set(boardId, ix);
    }
    return ix;
  };
  const clients = mine(T.clients);
  const clientById = new Map(clients.map((c) => [c.id, c]));
  const nameOf = new Map(T.users.map((u) => [u.id, u.name.split(' ')[0]]));

  // ---------- media list
  MEDIA.forEach(([outlet, name, beat], i) => {
    T.mediaContacts.push({ id: k.id('mc'), ...k.r, outlet, name, beat, email: `${name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')}@press.example`, phone: `91900030${String(i + 1).padStart(4, '0')}`, notes: i % 3 === 0 ? 'Prefers a two-line pitch on WhatsApp before email.' : '', archivedAt: null });
  });

  // ---------- the simulator
  const tasks = new Map<ID, Task>();
  const draws = new Map<ID, [number, number, number]>();
  const pending = new Map<ID, Approval>();
  const U = (t: Task): [number, number, number] => draws.get(t.id) ?? [0.5, 0.5, 0.5];
  // History is noted as it is worked out, which is not always the order it happened in; it is
  // put in order, and numbered, once every task has been walked.
  const history: Array<Omit<TaskEvent, 'id'>> = [];
  const event = (taskId: ID, atMs: number, actorId: ID | null, kind: TaskEventKind, text: string, extra: { fromStageId?: ID; toStageId?: ID; fromUserId?: ID | null; toUserId?: ID | null } = {}) => {
    history.push({ ...k.r, taskId, at: k.iso(atMs), actorId, kind, text, ...extra });
  };
  const roundsOf = new Map<ID, number>();
  const approvalDays = T.tenants.find((x) => x.id === k.tenantId)!.settings.approvalLinkDays;
  const comment = (taskId: ID, atMs: number, authorId: ID | null, authorName: string | null, body: string) => {
    T.taskComments.push({ id: k.id('tc', 5), ...k.r, taskId, authorId, authorName, body, at: k.iso(atMs) });
  };
  const clampPast = (ms: number, u: number): number => (ms <= k.nowMs - 3 * MINUTE ? ms : k.nowMs - (3 + Math.floor(u * 150)) * MINUTE);

  /** `n` rising moments ending at `endMs`, a working day apart where there is room, none before the task existed. */
  const timeline = (createdMs: number, endMs: number, n: number): number[] | null => {
    if (n <= 0) return [];
    if (endMs - createdMs < (n + 1) * MINUTE) return null;
    const out = new Array<number>(n);
    out[n - 1] = endMs;
    const endDate = k.dateOf(endMs);
    const createdDate = k.dateOf(createdMs);
    for (let i = n - 2; i >= 0; i--) {
      let d = workingDaysBefore(endDate, n - 1 - i, cal);
      if (d < createdDate) d = createdDate;
      out[i] = k.ms(d, hhmm(9 * 60 + 40 + Math.round((i / n) * 400) + rng.int(0, 20)));
    }
    for (let i = n - 2; i >= 0; i--) if (out[i] > out[i + 1] - 5 * MINUTE) out[i] = out[i + 1] - (5 + rng.int(0, 30)) * MINUTE;
    if (out[0] <= createdMs + MINUTE) {
      const span = endMs - createdMs;
      for (let i = 0; i < n; i++) out[i] = createdMs + Math.round((span * (i + 1)) / n);
    }
    return out;
  };

  /**
   * Move a task one stage, writing what the app writes when it happens there: the history
   * line, the time the step took, the approval round on the way into the client's stage and
   * the client's answer on the way out.
   */
  const hop = (t: Task, toIdx: number, atMs: number, o: { changes?: boolean; actorId?: ID | null } = {}): Task => {
    const list = stagesOf(t.boardId);
    const from = list.find((s) => s.id === t.stageId)!;
    const to = list[toIdx];
    const client = t.clientId ? clientById.get(t.clientId) : undefined;
    const actor = o.actorId !== undefined ? o.actorId : (responsibleId(t, from.kind) ?? client?.accountManagerId ?? null);
    const at = k.iso(atMs);
    const next = moveStage(t, to, list, at, { changes: o.changes }).task;
    let note = '';
    // Who the history says moved it. A client deciding on the link moves it with nobody signed in.
    let mover = actor;

    // The client's answer comes first; the move is what it causes.
    if (from.kind === 'client' && client) {
      const ap = pending.get(t.id);
      if (ap) {
        const sent = Date.parse(ap.sentAt);
        const who = client.contactName;
        const opened = (share: number) => {
          const openedMs = Math.min(atMs - MINUTE, sent + Math.max(1, Math.round(((atMs - sent) * share) / MINUTE)) * MINUTE);
          ap.openedAt = k.iso(Math.max(sent, openedMs));
          ap.opens = rng.int(1, 3);
          event(t.id, Date.parse(ap.openedAt), null, 'approval_opened', `The client opened round ${ap.round}`);
        };
        ap.decidedAt = at;
        ap.decidedByName = who;
        if (o.changes) {
          ap.decision = 'changes';
          ap.comment = rng.pick(CLIENT_CHANGES);
          opened(0.5);
          event(t.id, atMs, null, 'approval_decided', `Round ${ap.round}: ${who} asked for changes`);
        } else if (rng.chance(0.08)) {
          // Said on a call, and marked by the account manager.
          ap.decision = 'approved';
          ap.recordedBy = client.accountManagerId;
          ap.comment = 'Approved over a call.';
          event(t.id, atMs, client.accountManagerId, 'approval_decided', `Round ${ap.round}: ${who} approved it (recorded by the account manager)`);
        } else {
          ap.decision = 'approved';
          opened(0.2 + rng.next() * 0.6);
          ap.comment = rng.chance(0.3) ? rng.pick(CLIENT_OK) : '';
          event(t.id, atMs, null, 'approval_decided', `Round ${ap.round}: ${who} approved it`);
        }
        if (ap.comment) comment(t.id, atMs, null, `${who} (client)`, ap.comment);
        if (o.actorId === undefined) mover = ap.recordedBy;
        pending.delete(t.id);
      }
    } else if (o.changes && from.kind === 'review') {
      // A reviewer has to say what needs to change; it is kept as a comment too.
      note = rng.pick(REVIEW_NOTES);
      comment(t.id, atMs, actor, null, note);
    }

    const round = to.kind === 'client' && client ? (roundsOf.get(t.id) ?? 0) + 1 : 0;
    if (round) event(t.id, atMs, actor, 'approval_sent', `Round ${round} sent to the client`);
    event(t.id, atMs, mover, o.changes ? 'review' : 'stage', `${from.name} → ${to.name}${o.changes ? ' · changes asked for' : ''}${note ? ` · ${note}` : ''}`, { fromStageId: from.id, toStageId: to.id });

    for (const s of next.steps) {
      if (s.doneAt !== at || !s.userId) continue;
      if (t.steps.find((x) => x.stageId === s.stageId)?.doneAt) continue;
      const st = stageById.get(s.stageId);
      if (!st || (st.kind !== 'active' && st.kind !== 'review') || s.estimateMin < 10) continue;
      const minutes = Math.max(5, Math.round((s.estimateMin * (0.75 + rng.next() * 0.5)) / 5) * 5);
      T.timeLogs.push({ id: k.id('tl', 6), ...k.r, taskId: t.id, userId: s.userId, date: k.dateOf(atMs), minutes, note: '', at });
    }

    if (round && client) {
      const ap: Approval = { id: k.id('ap', 5), ...k.r, taskId: t.id, clientId: client.id, round, token: k.token(rng), sentAt: at, sentBy: actor, expiresAt: k.iso(atMs + approvalDays * DAY), openedAt: null, opens: 0, decidedAt: null, decision: null, decidedByName: '', comment: '', recordedBy: null };
      T.approvals.push(ap);
      pending.set(t.id, ap);
      roundsOf.set(t.id, round);
    }
    return next;
  };

  const apply = (t: Task, f: Fate): Task => {
    const list = stagesOf(t.boardId);
    const ix = ixOf(t.boardId);
    const createdMs = Date.parse(t.createdAt);
    const hasClient = !!t.clientId;
    const client = t.clientId ? clientById.get(t.clientId) : undefined;
    // Stages to pass through to reach `to`; a task with no client skips the client's turn.
    const fwd = (to: number, from = 1): Array<{ to: number; changes?: boolean; actorId?: ID | null }> => {
      const p: Array<{ to: number; changes?: boolean; actorId?: ID | null }> = [];
      for (let i = from; i <= to; i++) {
        if (i !== to && list[i].kind === 'client' && !hasClient) continue;
        p.push({ to: i });
      }
      return p;
    };
    let cur = t;
    const run = (path: Array<{ to: number; changes?: boolean; actorId?: ID | null }>, times: number[]) => {
      path.forEach((h, i) => {
        cur = hop(cur, h.to, times[i], { changes: h.changes, ...(h.actorId !== undefined ? { actorId: h.actorId } : {}) });
      });
    };

    switch (f.kind) {
      case 'todo':
        return t;

      case 'done': {
        let endMs = Math.min(f.atMs, k.nowMs - 2 * MINUTE);
        let scheduledMs: number | null = null;
        if (ix.sched >= 0) {
          // Anything that is published goes out at 6 PM on its day, and only after what it waits on is finished.
          let day = k.dateOf(f.atMs);
          let pub = k.ms(day, '18:00');
          if (f.notBeforeMs != null && pub < f.notBeforeMs + 30 * MINUTE) {
            day = addDays(day, 1);
            pub = k.ms(day, '18:00');
          }
          if (pub > k.nowMs - MINUTE) {
            // Not out yet: it is approved and sitting in the schedule.
            const base = f.notBeforeMs != null ? f.notBeforeMs + (25 + rng.int(0, 180)) * MINUTE : pub - 6 * HOUR;
            return apply(t, { kind: 'open', stage: 'scheduled', sinceMs: Math.min(k.nowMs - 3 * MINUTE, base), publishMs: pub });
          }
          endMs = pub;
          scheduledMs = Math.max((f.notBeforeMs ?? 0) + 20 * MINUTE, pub - (60 + rng.int(0, 90)) * MINUTE);
          if (scheduledMs >= pub) scheduledMs = pub - 5 * MINUTE;
        }
        let path = fwd(ix.done);
        if (f.clientChanges && hasClient && ix.client > 0 && ix.main > 0 && ix.main < ix.client) path = [...fwd(ix.client), { to: ix.main, changes: true }, ...fwd(ix.done, ix.main + 1)];
        let times: number[] | null;
        if (scheduledMs != null) {
          const head = timeline(createdMs, scheduledMs, path.length - 1);
          times = head ? [...head, endMs] : null;
          path[path.length - 1].actorId = null;
        } else times = timeline(createdMs, endMs, path.length);
        if (!times) return t;
        run(path, times);
        if (ix.sched >= 0) cur = { ...cur, publishAt: k.iso(endMs) };
        return cur;
      }

      case 'open': {
        let to = f.stage === 'main' ? ix.main : f.stage === 'review' ? ix.review : f.stage === 'client' ? ix.client : f.stage === 'scheduled' ? ix.sched : ix.firstActive;
        if (to < 0 || (f.stage === 'client' && !hasClient)) to = ix.main;
        const path = fwd(to);
        const times = timeline(createdMs, Math.min(f.sinceMs, k.nowMs - 2 * MINUTE), path.length);
        if (!times) return t;
        run(path, times);
        if (list[to].kind === 'scheduled') {
          let pub = f.publishMs ?? k.ms(maxDate(cur.dueOn, k.today), '18:00');
          if (pub <= k.nowMs) pub = k.ms(addDays(k.today, 1), '18:00');
          cur = { ...cur, publishAt: k.iso(pub) };
        }
        if (list[to].kind === 'client' && f.approval === 'opened') {
          const ap = pending.get(cur.id);
          if (ap) {
            const sent = Date.parse(ap.sentAt);
            ap.openedAt = k.iso(sent + Math.min(3 * HOUR, Math.floor((k.nowMs - sent) / 2)));
            ap.opens = rng.int(1, 3);
            event(cur.id, Date.parse(ap.openedAt), null, 'approval_opened', `The client opened round ${ap.round}`);
          }
        }
        return cur;
      }

      case 'sent_back': {
        const from = f.from === 'client' && hasClient && ix.client > 0 ? ix.client : ix.review;
        if (from < 0 || ix.main < 0 || ix.main >= from) return apply(t, { kind: 'open', stage: 'main', sinceMs: f.sinceMs });
        const path = [...fwd(from), { to: ix.main, changes: true }];
        const times = timeline(createdMs, Math.min(f.sinceMs, k.nowMs - 2 * MINUTE), path.length);
        if (!times) return t;
        run(path, times);
        return cur;
      }

      case 'dropped': {
        const atMs = Math.min(f.atMs, k.nowMs - MINUTE);
        if (atMs <= createdMs + MINUTE) return t;
        if (f.started && ix.main > 0) {
          const path = fwd(ix.main);
          const times = timeline(createdMs, atMs - 26 * HOUR, path.length);
          if (times) run(path, times);
        }
        cur = { ...cur, cancelledAt: k.iso(atMs), cancelReason: f.reason };
        event(cur.id, atMs, f.actorId !== undefined ? f.actorId : (client?.accountManagerId ?? null), 'cancelled', `Dropped: ${f.reason}`);
        return cur;
      }
    }
  };

  const fateOf = (pat: string, t: Task): Fate => {
    const u = U(t);
    const yesterday = workingDaysBefore(addDays(k.today, -1), 0, cal);
    if (pat === 'todo') return { kind: 'todo' };
    if (pat.startsWith('client:')) {
      const n = Number(pat.slice(7));
      const since = clampPast(k.ms(addDays(k.today, -n), hhmm(10 * 60 + 20 + Math.floor(u[1] * 300))), u[2]);
      return { kind: 'open', stage: 'client', sinceMs: since, approval: n >= 1 && n < 9 ? 'opened' : 'none' };
    }
    if (pat === 'review' || pat.startsWith('sent_back')) {
      const since = clampPast(k.ms(u[0] < 0.5 ? k.today : yesterday, hhmm(10 * 60 + Math.floor(u[1] * 360))), u[2]);
      if (pat === 'review') return { kind: 'open', stage: 'review', sinceMs: since };
      return { kind: 'sent_back', from: pat === 'sent_back:client' ? 'client' : 'review', sinceMs: since };
    }
    const since = clampPast(k.ms(u[0] < 0.6 ? k.today : yesterday, hhmm(9 * 60 + 50 + Math.floor(u[1] * 300))), u[2]);
    return { kind: 'open', stage: pat === 'first_active' ? 'first_active' : 'main', sinceMs: since };
  };

  const mainUser = (t: Task): ID | null => {
    const ix = ixOf(t.boardId);
    const st = stagesOf(t.boardId)[ix.main];
    return t.steps.find((s) => s.stageId === st?.id)?.userId ?? null;
  };
  const byDue = (a: Task, b: Task) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : a.id < b.id ? -1 : 1);

  // ---------- 1. create each month from the plans
  const gens: Gen[] = [];
  const shootStage = sid('video', 'Shoot');
  for (const client of clients) {
    const retainer = mine(T.retainers).find((r) => r.clientId === client.id);
    if (!retainer) continue;
    const versions = mine(T.planVersions).filter((v) => v.clientId === client.id);
    const due = monthsDue(retainer, k.today);
    for (const month of [k.M2, k.M1, k.M0]) {
      if (!due.includes(month)) continue;
      const version = planFor(versions, month);
      if (!version) continue;
      const midMonth = retainer.startOn > monthStart(month);
      const genDate = midMonth ? retainer.startOn : monthStart(month);
      if (genDate > k.today) continue;
      const createdMs = Math.min(k.ms(genDate, midMonth ? '11:20' : '06:00'), k.nowMs - 5 * MINUTE);
      const proposal = proposeMonth({ client, retainer, version, month, existing: [], stagesOf, cal, prorate: true, today: genDate, now: k.iso(createdMs), tz: k.tz, actorId: midMonth ? client.accountManagerId : null, newId: () => k.id('tk', 6) });
      const made: Task[] = [];
      for (let t of proposal.tasks) {
        t = { ...t, sample: true };
        draws.set(t.id, [rng.next(), rng.next(), rng.next()]);
        const board = boardKeyOf(t.boardId);
        // What is published goes out on the day it is now due, which a "with the creative" line may have moved.
        if (t.publishAt) t.publishAt = k.ts(t.dueOn, '18:00');
        if (board === 'pr') {
          const m = MEDIA[rng.int(0, MEDIA.length - 1)];
          t.pr = { publication: m[0], journalist: m[1], pitchedOn: null, publishedOn: null, url: '', screenshotUrl: '' };
        }
        const items = CHECKLISTS[board];
        if (items) t.checklist = items.map((text, i) => ({ id: `${t.id}_c${i + 1}`, text, done: false }));
        event(t.id, createdMs, midMonth ? client.accountManagerId : null, 'created', midMonth ? 'Created from the plan when the retainer started' : 'Created from the plan by the monthly run');
        // The video lead hands every shoot to the videographer.
        const shoot = t.steps.find((s) => s.stageId === shootStage);
        if (shoot?.userId && shoot.userId !== uid('shaan')) {
          const from = shoot.userId;
          t = assignStep(t, shootStage, uid('shaan'), false, false);
          event(t.id, Math.min(createdMs + 3 * HOUR + rng.int(0, 40) * MINUTE, Math.max(createdMs + MINUTE, k.nowMs - 4 * MINUTE)), uid('vishnu'), 'assign', 'Shoot handed to Shaan', { fromUserId: from, toUserId: uid('shaan') });
        }
        // Sharon was serving notice: what fell due around or after her last day went to Liya from the start.
        const hers = t.steps.find((s) => s.userId === uid('sharon'));
        if (hers && t.dueOn > addDays(sharonLeftOn(k), -5)) {
          t = assignStep(t, hers.stageId, uid('liya'), true, false);
          event(t.id, Math.min(createdMs + 5 * MINUTE, k.nowMs - 4 * MINUTE), uid('sneha'), 'assign', 'Moved from Sharon to Liya: Sharon leaves on the 20th', { fromUserId: uid('sharon'), toUserId: uid('liya') });
        }
        tasks.set(t.id, t);
        made.push(t);
      }
      gens.push({ client, retainer, month, tasks: made });
    }
  }

  // ---------- 2. decide what became of each task, then walk it there
  const set = (t: Task, f: Fate): Task => {
    const next = apply(tasks.get(t.id) ?? t, f);
    tasks.set(next.id, next);
    return next;
  };

  const followerFate = (ft: Task, dep: Task): Fate => {
    const u = U(ft);
    if (dep.cancelledAt) return { kind: 'dropped', atMs: Date.parse(dep.cancelledAt) + MINUTE, reason: 'The creative it was to go with was dropped', started: false };
    if (dep.completedAt) {
      const depMs = Date.parse(dep.completedAt);
      return { kind: 'done', atMs: k.ms(maxDate(ft.dueOn, k.dateOf(depMs)), '12:00'), notBeforeMs: depMs, clientChanges: u[2] < 0.04 };
    }
    const depStage = stageById.get(dep.stageId);
    if (depStage && depStage.kind !== 'todo' && u[0] < 0.5) return { kind: 'open', stage: 'first_active', sinceMs: clampPast(Date.parse(dep.stageSince) + HOUR, u[2]) };
    return { kind: 'todo' };
  };

  // Sharon did nothing after her last day. Whatever of hers would have moved later than that
  // was left where it stood when she went, and waits for someone to pick it up.
  const lastDay = sharonLeftOn(k);
  const lastDayMs = k.ms(lastDay, '16:30');
  const whileSheWasHere = (t: Task, f: Fate): Fate => {
    if (!t.steps.some((s) => s.userId === uid('sharon'))) return f;
    const when = f.kind === 'done' ? f.atMs : f.kind === 'open' || f.kind === 'sent_back' ? f.sinceMs : f.kind === 'dropped' && f.started ? f.atMs : null;
    if (when == null || when <= lastDayMs) return f;
    if (f.kind === 'dropped') return { ...f, started: false };
    return { kind: 'open', stage: 'main', sinceMs: k.ms(workingDaysBefore(lastDay, 1 + Math.floor(U(t)[0] * 3), cal), '11:00') };
  };

  for (const g of gens) {
    const key = clientKey(g.client.id);
    const followers = g.tasks.filter((t) => t.dependsOnId);
    const independents = g.tasks.filter((t) => !t.dependsOnId);
    // A line with nobody to do the work stays where it was made, waiting for an owner.
    const mains = independents.filter((t) => mainUser(t)).sort(byDue);
    const fates = new Map<ID, Fate>();

    if (g.month < k.M0) {
      const slip = PAST[key]?.[g.month === k.M1 ? 'm1' : 'm2'] ?? [0, 0, 0];
      const [late, open, drop] = slip;
      // One piece Sharon started and did not finish before she left: it is still open, with nobody on it.
      const abandoned = g.month === k.M1 ? mains.find((t) => t.planLineKey === lineKey('map', 'newsletter') && mainUser(t) === uid('sharon')) : undefined;
      if (abandoned) fates.set(abandoned.id, { kind: 'open', stage: 'main', sinceMs: k.ms(workingDaysBefore(abandoned.dueOn, 1, cal), '11:00') });
      const desc = mains.filter((t) => t !== abandoned).reverse();
      const picks: Task[] = [];
      for (let i = 0; picks.length < late + open + drop && i < desc.length; i += 2) picks.push(desc[i]);
      for (let i = 1; picks.length < late + open + drop && i < desc.length; i += 2) picks.push(desc[i]);
      const last = onOrBefore(monthEnd(g.month), cal);
      const next = addMonths(g.month, 1);
      for (const t of mains) {
        if (t === abandoned) continue;
        const u = U(t);
        const created = k.dateOf(t.createdAt);
        const at = picks.indexOf(t);
        if (at >= 0 && at < open) {
          const pat = g.month === k.M2 ? 'client:11' : OPEN_PAST[at % OPEN_PAST.length];
          fates.set(t.id, fateOf(pat, t));
        } else if (at >= open && at < open + late) {
          let d = onOrAfter(addDays(monthStart(next), Math.floor(u[0] * (g.month === k.M1 ? 6 : 9))), cal);
          if (d > k.today) d = k.today;
          fates.set(t.id, { kind: 'done', atMs: clampPast(k.ms(d, hhmm(10 * 60 + 30 + Math.floor(u[1] * 330))), u[2]), clientChanges: u[2] < 0.3 });
        } else if (at >= open + late) {
          const i = at - open - late;
          let atMs: number;
          let reason = DROP_REASONS[(i + key.length) % DROP_REASONS.length];
          if (key === 'lum' && g.retainer.endedOn) {
            atMs = k.ms(g.retainer.endedOn, '17:00');
            reason = 'The retainer ended before this was started';
          } else if (PAST[key]?.dropNext && g.month === k.M1) {
            let d = onOrAfter(addDays(monthStart(next), 1), cal);
            if (d > k.today) d = k.today;
            atMs = clampPast(k.ms(d, '11:10'), u[2]);
          } else atMs = k.ms(onOrBefore(dayInMonth(g.month, 21 + i * 2), cal), '16:20');
          fates.set(t.id, { kind: 'dropped', atMs, reason, started: key !== 'lum' && u[0] < 0.6 });
        } else {
          let d = u[0] < 0.5 ? t.dueOn : u[0] < 0.8 ? workingDaysBefore(t.dueOn, u[1] < 0.4 ? 2 : 1, cal) : onOrAfter(addDays(t.dueOn, 1 + Math.floor(u[1] * 3)), cal);
          if (d > last) d = last;
          if (d < created) d = created;
          fates.set(t.id, { kind: 'done', atMs: k.ms(d, hhmm(11 * 60 + Math.floor(u[2] * 300))), clientChanges: u[1] > 0.94 });
        }
      }
    } else {
      const want = NOW[key] ?? { pace: 'on' as PaceWant, inflight: 3 };
      const elapsed = monthElapsed(k.M0, k.today);
      const doneMs = (t: Task): number => {
        const u = U(t);
        const created = k.dateOf(t.createdAt);
        let d = t.dueOn <= k.today ? (u[0] < 0.6 ? t.dueOn : workingDaysBefore(t.dueOn, 1, cal)) : u[0] < 0.55 ? k.today : workingDaysBefore(addDays(k.today, -1), 0, cal);
        if (d > k.today) d = k.today;
        if (d < created) d = created;
        return clampPast(k.ms(d, hhmm(11 * 60 + Math.floor(u[1] * 300))), u[2]);
      };
      // How many would count as delivered if the first `n` creatives were done.
      const delivered = (n: number): number => {
        let c = n;
        for (const ft of followers) {
          const i = mains.findIndex((m) => m.id === ft.dependsOnId);
          if (i < 0 || i >= n) continue;
          const depMs = doneMs(mains[i]);
          let pub = k.ms(maxDate(ft.dueOn, k.dateOf(depMs)), '18:00');
          if (pub < depMs + 30 * MINUTE) pub += DAY;
          if (pub <= k.nowMs - MINUTE) c++;
        }
        return c;
      };
      const total = g.tasks.length;
      const rank = { behind: 0, on: 1, ahead: 2 } as const;
      const paceAt = (n: number) => {
        const delta = delivered(n) / Math.max(1, total) - elapsed;
        return delta >= 0.06 ? 'ahead' : delta <= -0.1 ? 'behind' : 'on';
      };
      let n = 0;
      if (want.pace === 'paused') {
        const pause = g.retainer.pauses[0];
        n = mains.filter((t) => !pause || t.dueOn < pause.from).length;
      } else {
        const bias = want.pace === 'ahead' ? 0.14 : want.pace === 'behind' ? -0.24 : -0.01;
        n = Math.max(0, Math.min(mains.length, Math.round((elapsed + bias) * mains.length)));
        for (let i = 0; i < mains.length + 2; i++) {
          const got = paceAt(n);
          if (got === want.pace) break;
          if (rank[got] < rank[want.pace]) {
            if (n >= mains.length) break;
            n++;
          } else {
            if (n <= 0) break;
            n--;
          }
        }
      }
      const offset = key.length + key.charCodeAt(0);
      mains.forEach((t, i) => {
        if (i < n) fates.set(t.id, { kind: 'done', atMs: doneMs(t), clientChanges: U(t)[2] > 0.95 });
        else if (i < n + want.inflight) fates.set(t.id, fateOf(OPEN_NOW[(i - n + offset) % OPEN_NOW.length], t));
      });
    }

    for (const t of mains) set(t, whileSheWasHere(t, fates.get(t.id) ?? { kind: 'todo' }));
    for (const ft of followers.sort(byDue)) {
      const dep = ft.dependsOnId ? tasks.get(ft.dependsOnId) : undefined;
      set(ft, dep ? followerFate(ft, dep) : { kind: 'todo' });
    }
  }

  // ---------- 3. work outside the plans: extras, and tasks nobody is billed for
  interface Custom {
    title: string;
    type: string;
    board: BoardKey;
    client: string | null;
    origin: 'extra' | 'manual';
    owner: string | null;
    reviewer: string | null;
    createdOn: ISODate;
    by: string;
    dueOn: ISODate;
    est: number;
    extra?: Task['extra'];
    priority?: Task['priority'];
    description?: string;
    fate: (t: Task) => Fate;
  }
  const custom = (c: Custom): Task => {
    const client = c.client ? clientById.get(cid(c.client)) : undefined;
    const createdOn = c.createdOn > k.today ? k.today : c.createdOn;
    const createdMs = Math.min(k.ms(createdOn, '15:10'), k.nowMs - 10 * MINUTE);
    const stages = stagesOf(bid(c.board));
    const dueOn = onOrAfter(c.dueOn, cal);
    const id = k.id('tk', 6);
    let t: Task = {
      id,
      ...k.r,
      title: c.title,
      description: c.description ?? '',
      clientId: client?.id ?? null,
      boardId: bid(c.board),
      stageId: stages[0].id,
      type: c.type,
      origin: c.origin,
      workMonth: dueOn.slice(0, 7),
      planLineKey: null,
      seq: null,
      steps: buildSteps(stages, { owner: c.owner ? uid(c.owner) : null, copy: null, reviewer: c.reviewer ? uid(c.reviewer) : null, contact: client?.accountManagerId ?? null }, c.est, dueOn, cal, k.dateOf(createdMs)),
      helperIds: [],
      dueOn,
      dueTime: null,
      estimateMin: c.est,
      priority: c.priority ?? 'normal',
      platforms: c.board === 'social' || c.board === 'posters' ? ['IG'] : [],
      publishAt: stages.some((s) => s.kind === 'scheduled') ? k.ts(dueOn, '18:00') : null,
      dependsOnId: null,
      checklist: [],
      changesRequested: false,
      extra: c.extra ?? null,
      pr: null,
      dueMoves: 0,
      stageSince: k.iso(createdMs),
      createdAt: k.iso(createdMs),
      createdBy: uid(c.by),
      completedAt: null,
      cancelledAt: null,
      cancelReason: '',
    };
    draws.set(id, [rng.next(), rng.next(), rng.next()]);
    event(id, createdMs, uid(c.by), 'created', c.origin === 'extra' ? 'Added as an extra, outside the plan' : 'Created by hand');
    tasks.set(id, t);
    t = set(t, c.fate(t));
    return t;
  };
  const soon = (n: number) => addDays(k.today, n);
  const m1 = (day: number) => onOrBefore(dayInMonth(k.M1, day), cal);

  custom({ title: 'Festival hoarding, 20 × 10 ft', type: 'Hoarding', board: 'posters', client: 'zay', origin: 'extra', owner: 'anjali', reviewer: 'sneha', createdOn: soon(-2), by: 'nihal', dueOn: soon(3), est: 240, extra: { amount: 18000, currency: 'INR', state: 'approved' }, priority: 'high', fate: (t) => fateOf('main', t) });
  custom({ title: 'Showroom launch reel', type: 'Reel', board: 'video', client: 'ver', origin: 'extra', owner: 'dev', reviewer: 'vishnu', createdOn: m1(16), by: 'kiran', dueOn: m1(26), est: 240, extra: { amount: 25000, currency: 'INR', state: 'billed' }, fate: () => ({ kind: 'done', atMs: k.ms(m1(27), '15:40') }) });
  custom({ title: 'Menu redesign', type: 'Menu', board: 'design', client: 'brew', origin: 'extra', owner: 'sneha', reviewer: 'meera', createdOn: soon(-1), by: 'nihal', dueOn: soon(8), est: 300, extra: { amount: 12000, currency: 'INR', state: 'quoted' }, fate: () => ({ kind: 'todo' }) });
  custom({ title: 'Landing page for the winter offer', type: 'Landing page', board: 'web', client: 'har', origin: 'extra', owner: 'gokul', reviewer: 'arjun', createdOn: soon(-3), by: 'kiran', dueOn: soon(5), est: 480, extra: { amount: 650, currency: 'GBP', state: 'approved' }, fate: (t) => fateOf('main', t) });
  custom({ title: 'Agency showreel update', type: 'Reel', board: 'video', client: null, origin: 'manual', owner: null, reviewer: 'vishnu', createdOn: soon(-6), by: 'aisha', dueOn: soon(10), est: 360, fate: () => ({ kind: 'todo' }) });
  custom({ title: 'Hiring post: motion designer', type: 'Post', board: 'social', client: null, origin: 'manual', owner: null, reviewer: 'faris', createdOn: soon(-1), by: 'divya', dueOn: soon(1), est: 30, fate: () => ({ kind: 'todo' }) });
  custom({ title: 'Office wall poster series', type: 'Poster', board: 'posters', client: null, origin: 'manual', owner: null, reviewer: 'sneha', createdOn: soon(-4), by: 'meera', dueOn: soon(2), est: 180, fate: () => ({ kind: 'todo' }) });
  custom({ title: 'Portfolio page refresh', type: 'Web page', board: 'web', client: null, origin: 'manual', owner: 'gokul', reviewer: 'arjun', createdOn: soon(-8), by: 'arjun', dueOn: soon(12), est: 420, fate: (t) => fateOf('main', t) });
  const deck = custom({ title: 'Pitch deck template', type: 'Deck', board: 'strategy', client: null, origin: 'manual', owner: 'joel', reviewer: 'aisha', createdOn: soon(-12), by: 'aisha', dueOn: soon(-2), est: 300, priority: 'low', fate: (t) => fateOf('main', t) });
  custom({ title: 'Kick-off workshop', type: 'Workshop', board: 'strategy', client: 'saf', origin: 'manual', owner: 'joel', reviewer: 'aisha', createdOn: soon(-2), by: 'tara', dueOn: soon(4), est: 240, fate: () => ({ kind: 'todo' }) });
  custom({ title: 'Collect brand assets and references', type: 'Onboarding', board: 'design', client: 'saf', origin: 'manual', owner: 'meera', reviewer: null, createdOn: soon(-2), by: 'tara', dueOn: soon(2), est: 60, fate: (t) => fateOf('main', t) });
  custom({ title: 'Read the brand guides for Zaytoon and Tidal', type: 'Onboarding', board: 'social', client: null, origin: 'manual', owner: 'neha', reviewer: 'faris', createdOn: soon(-1), by: 'faris', dueOn: soon(1), est: 120, fate: (t) => fateOf('first_active', t) });
  custom({ title: 'Refresh the media list', type: 'Media list', board: 'pr', client: null, origin: 'manual', owner: 'irene', reviewer: null, createdOn: soon(-5), by: 'nandita', dueOn: soon(6), est: 180, fate: () => ({ kind: 'todo' }) });
  custom({ title: 'Store-opening standee', type: 'Standee', board: 'posters', client: 'kad', origin: 'extra', owner: null, reviewer: 'sneha', createdOn: soon(-1), by: 'nihal', dueOn: soon(3), est: 150, extra: { amount: 6000, currency: 'INR', state: 'quoted' }, fate: () => ({ kind: 'todo' }) });

  // Two people are handed something for today on top of what they already have, so the
  // sample always has a day that does not fit: My work and the assignee picker have it to show.
  if (isWorkingDay(k.today, cal)) {
    const cap = T.tenants.find((x) => x.id === k.tenantId)!.settings.capacity[weekday(k.today)];
    const sized = (who: string): number => {
      const open = loadFor(uid(who), tasks.values(), [], k.today, k.today, k.today, k.tz).get(k.today)?.openMinutes ?? 0;
      return Math.min(300, Math.max(90, Math.ceil((cap - open + 75) / 30) * 30));
    };
    custom({ title: 'Event recap reel, same-day edit', type: 'Reel', board: 'video', client: 'ver', origin: 'extra', owner: 'dev', reviewer: 'vishnu', createdOn: soon(-1), by: 'kiran', dueOn: k.today, est: sized('dev'), extra: { amount: 9000, currency: 'INR', state: 'approved' }, priority: 'high', description: 'The client wants it out tonight, while the event is still being talked about.', fate: (t) => fateOf('main', t) });
    custom({ title: 'Caption bank for the year-end offer', type: 'Captions', board: 'social', client: 'urb', origin: 'extra', owner: 'hiba', reviewer: 'faris', createdOn: soon(-1), by: 'tara', dueOn: k.today, est: sized('hiba'), extra: { amount: 4000, currency: 'INR', state: 'quoted' }, priority: 'high', fate: (t) => fateOf('main', t) });
  }

  // ---------- 4. the details a real month leaves behind
  // Sharon left on the 20th of last month: anything of hers still unfinished is taken off her and waits for an owner.
  const leftMs = Math.min(k.ms(sharonLeftOn(k), '17:40'), k.nowMs - 6 * MINUTE);
  for (const t0 of [...tasks.values()]) {
    if (t0.completedAt || t0.cancelledAt) continue;
    const s = t0.steps.find((x) => x.userId === uid('sharon') && !x.doneAt);
    if (!s) continue;
    const t = assignStep(t0, s.stageId, null, true, false);
    event(t.id, Math.max(leftMs, Date.parse(t.stageSince) + MINUTE), uid('sneha'), 'assign', 'Taken off Sharon, who has left: needs an owner', { fromUserId: uid('sharon'), toUserId: null });
    tasks.set(t.id, t);
  }

  // Due dates that were moved, each with its line in the history.
  let moved = 0;
  for (const t0 of [...tasks.values()]) {
    if (t0.completedAt || t0.cancelledAt || t0.workMonth >= k.M0 || t0.dependsOnId) continue;
    const st = stageById.get(t0.stageId);
    if (!st?.main) continue;
    const u = U(t0);
    const future = moved % 2 === 0;
    const newDue = future ? onOrAfter(addDays(k.today, 1 + Math.floor(u[0] * 3)), cal) : onOrAfter(addDays(t0.dueOn, 2 + Math.floor(u[0] * 3)), cal);
    if (newDue <= t0.dueOn) continue;
    const atMs = Math.max(Date.parse(t0.stageSince) + 5 * MINUTE, Math.min(k.nowMs - (20 + moved * 7) * MINUTE, k.ms(addDays(k.today, -1), '17:20')));
    if (atMs >= k.nowMs) continue;
    const client = t0.clientId ? clientById.get(t0.clientId) : undefined;
    event(t0.id, atMs, client?.accountManagerId ?? uid('aisha'), 'due', `Due date moved from ${fmtDayMonth(t0.dueOn)} to ${fmtDayMonth(newDue)}`);
    tasks.set(t0.id, { ...t0, dueOn: newDue, dueMoves: 1 + (u[1] < 0.35 ? 1 : 0) });
    moved++;
  }
  {
    const t0 = tasks.get(deck.id)!;
    const newDue = t0.dueOn;
    const oldDue = onOrBefore(addDays(newDue, -5), cal);
    event(t0.id, Math.max(Date.parse(t0.createdAt) + 2 * MINUTE, Math.min(k.nowMs - 30 * MINUTE, k.ms(addDays(k.today, -6), '12:00'))), uid('aisha'), 'due', `Due date moved from ${fmtDayMonth(oldDue)} to ${fmtDayMonth(newDue)}`);
    tasks.set(t0.id, { ...t0, dueMoves: 1 });
  }

  for (const t0 of [...tasks.values()]) {
    let t = t0;
    const u = U(t);
    const list = stagesOf(t.boardId);
    const ix = ixOf(t.boardId);
    const at = list.findIndex((s) => s.id === t.stageId);
    // Checklists follow the work.
    if (t.checklist.length) {
      const share = t.completedAt ? 1 : Math.max(0, at) / Math.max(1, ix.done);
      const n = Math.round(share * t.checklist.length);
      t = { ...t, checklist: t.checklist.map((c, i) => ({ ...c, done: i < n })) };
    }
    // A PR feature records where it was pitched and where it ran.
    if (t.pr) {
      const drafted = t.steps.find((s) => s.stageId === sid('pr', 'Pitch drafted'));
      const pitchedOn = drafted?.doneAt ? k.dateOf(drafted.doneAt) : null;
      const publishedOn = t.completedAt ? k.dateOf(t.completedAt) : null;
      t = { ...t, pr: { ...t.pr, pitchedOn, publishedOn, url: publishedOn ? `https://press.example.com/features/${t.id}` : '', screenshotUrl: publishedOn ? `https://files.example.com/press/${t.id}.png` : '' } };
      if (publishedOn) T.fileLinks.push({ id: k.id('fl'), ...k.r, clientId: t.clientId, taskId: t.id, name: `${t.pr!.publication}: published feature`, url: `https://files.example.com/press/${t.id}.png`, kind: 'screenshot', addedBy: mainUser(t), at: t.completedAt! });
    }
    // A second pair of hands on some of the video work.
    const owner = mainUser(t);
    if (boardKeyOf(t.boardId) === 'video' && owner === uid('dev') && u[1] < 0.12) t = { ...t, helperIds: [uid('amal')] };
    if (boardKeyOf(t.boardId) === 'posters' && owner === uid('anjali') && u[1] < 0.06) t = { ...t, helperIds: [uid('liya')] };
    // Talk on the card.
    const lastMs = Date.parse(t.stageSince);
    const createdMs = Date.parse(t.createdAt);
    if (owner && u[2] < 0.12 && lastMs > createdMs + 10 * MINUTE) {
      const mid = createdMs + Math.floor((lastMs - createdMs) * 0.5);
      comment(t.id, mid, owner, null, CHATTER[Math.floor(u[0] * CHATTER.length)]);
      const client = t.clientId ? clientById.get(t.clientId) : undefined;
      if (client?.accountManagerId && u[0] < 0.4) comment(t.id, mid + 25 * MINUTE, client.accountManagerId, null, 'Thanks. The client wants this before the weekend if we can.');
    }
    // Final files for a share of what was delivered.
    if (t.completedAt && t.clientId && u[0] < 0.07) T.fileLinks.push({ id: k.id('fl'), ...k.r, clientId: t.clientId, taskId: t.id, name: `${t.title}: final files`, url: `https://drive.example.com/finals/${t.id}`, kind: 'final', addedBy: owner, at: t.completedAt });
    tasks.set(t.id, t);
  }

  // Priorities: late work for a client that is behind is marked high.
  for (const t of [...tasks.values()]) {
    if (!t.completedAt && !t.cancelledAt && t.origin === 'plan' && t.dueOn < k.today && U(t)[0] < 0.3) tasks.set(t.id, { ...t, priority: 'high' });
  }

  for (const t of tasks.values()) T.tasks.push(t);
  const seenAt = history.map((e, i) => ({ e, i, ms: Date.parse(e.at) }));
  seenAt.sort((a, b) => a.ms - b.ms || a.i - b.i);
  for (const { e } of seenAt) T.taskEvents.push({ id: k.id('te', 6), ...e });

  // ---------- 5. shoots
  const videoTasks = (key: string, month: MonthKey, n: number): ID[] =>
    T.tasks.filter((t) => t.tenantId === k.tenantId && t.clientId === cid(key) && t.boardId === bid('video') && t.workMonth === month).slice(0, n).map((t) => t.id);
  const shoot = (title: string, key: string, date: ISODate, start: string, end: string, location: string, crew: string[], talent: string, kit: string[], status: 'planned' | 'done' | 'cancelled', month: MonthKey, notes = '') => {
    T.shoots.push({ id: k.id('sh'), ...k.r, clientId: cid(key), title, date, start, end, location, crewIds: crew.map(uid), talent, kit, notes, taskIds: videoTasks(key, month, 3), status, createdBy: uid('vishnu'), createdAt: k.past(addDays(date, -6), '12:40') });
  };
  const cam = ['Sony FX3', '24–70 mm', 'Gimbal', 'Two LED panels', 'Lapel mics'];
  shoot('Festive range shoot', 'zay', onOrBefore(dayInMonth(k.M2, 9), cal), '09:00', '13:00', 'Zaytoon Bakes, main outlet (sample address)', ['shaan', 'dev'], 'Head baker', cam, 'done', k.M2);
  shoot('Resort walkthrough', 'kad', onOrBefore(dayInMonth(k.M1, 12), cal), '08:00', '14:00', 'Kadavu Resorts, lakeside block (sample address)', ['shaan', 'dev'], 'Resort manager', [...cam, 'Drone'], 'done', k.M1, 'Drone permission taken from the resort.');
  shoot('Showroom launch', 'ver', onOrBefore(dayInMonth(k.M1, 22), cal), '16:00', '20:00', 'Verve Motors showroom (sample address)', ['shaan', 'dev', 'amal'], 'Sales head', cam, 'done', k.M1);
  shoot('Trainer reels batch', 'tid', k.today, '10:30', '13:30', 'Tidal Fitness studio (sample address)', ['shaan', 'amal'], 'Two trainers', cam, 'planned', k.M0, 'Four reels in one session: warm-up, strength, mobility, member story.');
  shoot('Bakery reels batch', 'zay', soon(2), '09:00', '12:00', 'Zaytoon Bakes, main outlet (sample address)', ['shaan', 'dev'], 'Head baker', cam, 'planned', k.M0);
  shoot('Winter lookbook', 'urb', soon(6), '10:00', '17:00', 'Studio hire (sample address)', ['shaan', 'amal', 'hiba'], 'Two models', [...cam, 'Backdrop', 'Steamer'], 'planned', k.M0, 'Outfits arrive the evening before.');
  shoot('Property stills and walkthrough', 'mar', soon(11), '09:30', '12:30', 'Remote: shot by the client’s local crew, directed on call', ['shaan'], 'None', ['Shot list', 'Reference frames'], 'planned', k.M0);
  shoot('Bridal reel', 'nil', soon(1), '11:00', '15:00', 'Nila Jewels showroom (sample address)', ['shaan', 'vishnu'], 'Model', cam, 'cancelled', k.M0, 'Cancelled: the client paused all work.');

}
