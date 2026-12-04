/**
 * Reform Media's sample pipeline: three months of leads with their history, follow-ups in
 * every bucket, and quotations in three currencies. Every person and company is invented.
 */
import { addDays, addMonths, dayInMonth, daysInMonth, fmtDayMonth, hhmm, minutesOf, monthEnd, monthStart, parts, timeOfTs, weekday, type ISODate, type MonthKey } from '@/lib/dates';
import type { Currency } from '@/lib/money';
import { docNumber, fyOf, suggestGstMode } from '@/domain/billing';
import { monthElapsed } from '@/domain/months';
import { isWorkingDay, onOrAfter } from '@/domain/plans';
import type { DocItem, FollowUpType, ID, Lead, LeadEventKind, Quotation } from '@/domain/types';
import { CLIENTS, cid } from './clients';
import { LEAD_STAGES, optId, pkgId, PACKAGES, SERVICES, svcId, uid } from './config';
import { DAY, HOUR, makeRng, MINUTE, pad, type Kit } from './kit';

const FIRST = ['Fathima', 'Arun', 'Vivek', 'Suhail', 'Sana', 'Rafi', 'Parvathy', 'Nimisha', 'Lakshmi', 'Irfan', 'Hana', 'Faizal', 'Devika', 'Ashwin', 'Bincy', 'Cyril', 'Dona', 'Eldho', 'Farha', 'Gautham', 'Haritha', 'Ishaan', 'Jasmin', 'Kavya', 'Lijo', 'Manu', 'Naveen', 'Oviya', 'Pranav', 'Riya', 'Sajid', 'Teena', 'Unni', 'Varsha', 'Wasim', 'Yamuna', 'Zara', 'Abin', 'Binu', 'Chitra'];
const LAST = ['Menon', 'Nambiar', 'Abbas', 'Kareem', 'Usman', 'Das', 'Rajan', 'Iyer', 'Sali', 'Siddique', 'Rahim', 'Kurian', 'Pillai', 'Varghese', 'Haneefa', 'Jose', 'Balakrishnan', 'Koya', 'Sebastian', 'Hameed', 'Ravi', 'Antony', 'Shetty'];
const PREFIX = ['Coral', 'Indigo', 'Peppermint', 'Lantern', 'Ember', 'Juniper', 'Monsoon', 'Cinnamon', 'Tamarind', 'Velvet', 'Orbit', 'Pebble', 'Kite', 'Mango', 'Harvest', 'Copper', 'Willow', 'Sapphire', 'Nectar', 'Atlas', 'Lotus', 'Cedar', 'Marigold', 'Breeze', 'Pearl'];
const SUFFIX: Array<[string, string]> = [
  ['Bakes', 'Food & bakery'], ['Dental Care', 'Healthcare'], ['Interiors', 'Interiors'], ['Motors', 'Automotive'], ['Jewels', 'Jewellery'], ['Fitness Club', 'Fitness'], ['Academy', 'Education'], ['Holidays', 'Travel'],
  ['Café', 'Café'], ['Builders', 'Real estate'], ['Boutique', 'Fashion'], ['Clinics', 'Healthcare'], ['Foods', 'Food & bakery'], ['Labs', 'Technology'], ['Resorts', 'Hospitality'], ['Mart', 'Retail'],
];
const CITIES_IN: Array<[string, string]> = [['Kozhikode', '32'], ['Kochi', '32'], ['Kozhikode', '32'], ['Thrissur', '32'], ['Kannur', '32'], ['Malappuram', '32'], ['Kozhikode', '32'], ['Palakkad', '32'], ['Bengaluru', '29'], ['Kochi', '32'], ['Chennai', '33'], ['Wayanad', '32'], ['Mumbai', '27']];
const CITIES_UK = ['London', 'Leicester', 'Manchester'];
const CITIES_AE = ['Dubai', 'Sharjah', 'Abu Dhabi'];
const SOURCE_PICK = ['Instagram', 'Instagram', 'Instagram', 'Website', 'Website', 'Referral', 'Referral', 'Google Ads', 'WhatsApp', 'Meta Ads', 'Instagram', 'Website', 'Walk-in', 'Event', 'Referral', 'Google Ads', 'WhatsApp', 'Instagram', 'Meta Ads', 'Website'];
const OWNER_PICK = ['rahul', 'minha', 'akhil', 'rahul', 'minha', 'akhil', 'rahul', 'nihal', 'rahul', 'akhil', 'minha', 'rahul'];
const NOTES = ['Wants a consistent feed before the new outlet opens.', 'Had an agency before, unhappy with turnaround.', 'Owner decides; the manager is the day-to-day contact.', 'Asked for a three-month trial first.', 'Needs reels more than posters.', 'Comparing two agencies.', 'Wants pricing in writing before a call.', ''];
const CALL_OUTCOMES = ['Wants a proposal for three months.', 'Asked for references in the same industry.', 'Budget is tight; will think it over.', 'The decision maker joins the next call.', 'Wants reels and posters, not ads.'];
const LOST_NOTES: Record<string, string[]> = {
  Budget: ['Liked the plan, could not stretch to the price.', 'Wanted it for half the quote.'],
  'Chose another agency': ['Went with a Kochi agency they knew.', 'A cheaper quote won.'],
  'No response': ['Three calls and two messages, no reply.', 'Stopped answering after the first call.'],
  Timing: ['Launch pushed to next quarter.', 'Asked us to come back after the season.'],
  'Out of scope': ['Wanted print and outdoor only.', 'Needed app development.'],
  'Hired in-house': ['Hired a designer instead.'],
};

type Outcome = 'new' | 'discovery' | 'proposal' | 'negotiation' | 'won' | 'lost';

interface Spec {
  cohort: MonthKey;
  day: number;
  outcome: Outcome;
  /** For a lost lead: the last stage it reached, 0 (New) to 3 (Negotiation). */
  lostAt: number;
  closeNext: boolean;
  linked?: string;
  fresh?: number;
  /** Explicit created day and close day, for the leads that became clients. */
  closeOn?: ISODate;
}

const STAGE_IDS = LEAD_STAGES.map((s) => s.id);
const REACH: Record<Outcome, number> = { new: 0, discovery: 1, proposal: 2, negotiation: 3, won: 3, lost: 0 };

export function seedLeads(k: Kit): void {
  const T = k.t;
  const rng = makeRng('leads');
  const cal = k.cal;
  const tenant = T.tenants.find((t) => t.id === k.tenantId)!;
  const nameOfUser = new Map(T.users.map((u) => [u.id, u.name.split(' ')[0]]));

  // ---------- who came in, and what became of them
  const specs: Spec[] = [];
  const cohort = (month: MonthKey, outcomes: Array<Partial<Spec> & { outcome: Outcome }>, lastDay: number) => {
    const mixed = rng.shuffle(outcomes);
    mixed.forEach((o, i) => specs.push({ cohort: month, day: 1 + Math.floor((i * Math.max(1, lastDay - 1)) / Math.max(1, mixed.length)), lostAt: 0, closeNext: false, ...o }));
  };
  const lost = (n: number, closeNext: boolean) => Array.from({ length: n }, () => ({ outcome: 'lost' as Outcome, lostAt: rng.pick([0, 1, 1, 1, 2, 2, 2, 3, 3]), closeNext }));
  const open = (outcome: Outcome, n: number) => Array.from({ length: n }, () => ({ outcome }));

  cohort(k.M2, [...lost(10, false), ...lost(5, true), ...open('negotiation', 3), ...open('proposal', 3), ...open('discovery', 3)], daysInMonth(k.M2));
  cohort(k.M1, [{ outcome: 'won', closeNext: true }, ...lost(9, false), ...lost(2, true), ...open('new', 1), ...open('discovery', 6), ...open('proposal', 6), ...open('negotiation', 4)], daysInMonth(k.M1));
  const n0 = Math.max(4, Math.round(22 * monthElapsed(k.M0, k.today)));
  const cycle: Outcome[] = ['discovery', 'new', 'discovery', 'proposal', 'new', 'lost', 'discovery', 'negotiation', 'proposal', 'discovery', 'new'];
  cohort(k.M0, Array.from({ length: n0 }, (_, i) => ({ outcome: cycle[i % cycle.length], lostAt: 0 })), parts(k.today).d + 1);
  // The three that became clients, on dates that agree with their retainers.
  specs.push({ cohort: k.M2, day: 3, outcome: 'won', lostAt: 0, closeNext: false, linked: 'mar', closeOn: dayInMonth(k.M2, 11) });
  specs.push({ cohort: k.M2, day: 8, outcome: 'won', lostAt: 0, closeNext: true, linked: 'nor', closeOn: dayInMonth(k.M1, 10) });
  specs.push({ cohort: k.M1, day: 6, outcome: 'won', lostAt: 0, closeNext: false, linked: 'saf', closeOn: dayInMonth(k.M1, 27) });
  // Three that came in minutes ago and nobody has answered.
  [41, 19, 6].forEach((minsAgo) => specs.push({ cohort: k.M0, day: parts(k.today).d, outcome: 'new', lostAt: 0, closeNext: false, fresh: minsAgo }));

  interface Built {
    lead: Lead;
    spec: Spec;
    /** When each stage after New was entered, as far as it got. */
    times: number[];
    closeMs: number | null;
    lastMs: number;
    state: 'open' | 'won' | 'lost';
  }
  const built: Built[] = [];
  const events: Array<{ leadId: ID; atMs: number; actorId: ID | null; kind: LeadEventKind; text: string; fromStageId?: ID; toStageId?: ID }> = [];
  const ev = (leadId: ID, atMs: number, actorId: ID | null, kind: LeadEventKind, text: string, extra: { fromStageId?: ID; toStageId?: ID } = {}) => events.push({ leadId, atMs, actorId, kind, text, ...extra });
  const workTime = (d: ISODate) => k.ms(d, hhmm(10 * 60 + rng.int(0, 420)));

  specs
    .map((s, i) => ({ s, i }))
    .sort((a, b) => (a.s.cohort < b.s.cohort ? -1 : a.s.cohort > b.s.cohort ? 1 : a.s.day - b.s.day || a.i - b.i))
    .forEach(({ s }, n) => {
      const id = `ld_${pad(n + 1, 4)}`;
      const linked = s.linked ? CLIENTS.find((c) => c.key === s.linked)! : null;
      const currency: Currency = linked ? linked.currency : n % 11 === 5 ? 'GBP' : n % 13 === 7 ? 'AED' : 'INR';
      const first = FIRST[n % FIRST.length];
      const last = LAST[(n * 3) % LAST.length];
      const suffix = SUFFIX[(n * 7) % SUFFIX.length];
      const name = linked ? linked.contact : `${first} ${last}`;
      const company = linked ? linked.name : `${PREFIX[n % PREFIX.length]} ${suffix[0]}`;
      const industry = linked ? linked.industry : suffix[1];
      const place = CITIES_IN[n % CITIES_IN.length];
      const city = linked ? linked.city : currency === 'GBP' ? CITIES_UK[n % 3] : currency === 'AED' ? CITIES_AE[n % 3] : place[0];
      const country = linked ? linked.country : currency === 'GBP' ? 'United Kingdom' : currency === 'AED' ? 'United Arab Emirates' : 'India';
      const phone = currency === 'GBP' ? `44700091${pad(n + 1, 4)}` : currency === 'AED' ? `97150001${pad(n + 1, 4)}` : `91900010${pad(n + 1, 4)}`;
      const source = s.fresh != null ? ['Instagram', 'Website', 'Meta Ads'][n % 3] : SOURCE_PICK[n % SOURCE_PICK.length];
      const typedIn = source === 'Walk-in' || source === 'Referral' || source === 'Event';

      // ---- when it came in
      const dim = daysInMonth(s.cohort);
      let createdOn = dayInMonth(s.cohort, Math.min(dim, s.day));
      if (createdOn > k.today) createdOn = k.today;
      let createdMs = k.ms(createdOn, hhmm(8 * 60 + 30 + rng.int(0, 750)));
      if (s.fresh != null) createdMs = k.nowMs - s.fresh * MINUTE;
      else if (createdMs > k.nowMs - 50 * MINUTE) createdMs = k.nowMs - (50 + rng.int(0, 400)) * MINUTE;
      createdOn = k.dateOf(createdMs);

      // ---- who has it
      let ownerKey: string | null = linked ? (linked.key === 'mar' ? 'rahul' : linked.key === 'nor' ? 'akhil' : 'minha') : OWNER_PICK[n % OWNER_PICK.length];
      if (s.fresh != null) ownerKey = [null, 'rahul', 'minha'][n % 3];
      else if (s.outcome === 'new' && n % 2 === 0) ownerKey = null;
      const ownerId = ownerKey ? uid(ownerKey) : null;

      // ---- the first answer
      let firstResponseMs: number | null = null;
      if (s.fresh == null) {
        const mins = minutesOf(timeOfTs(createdMs, k.tz));
        const closes = weekday(createdOn) === 6 ? 13 * 60 + 30 : 18 * 60;
        const inHours = isWorkingDay(createdOn, cal) && mins >= 9 * 60 + 30 && mins <= closes;
        if (inHours) {
          const r = rng.next();
          firstResponseMs = createdMs + (r < 0.68 ? rng.int(2, 13) : r < 0.9 ? rng.int(16, 55) : rng.int(60, 240)) * MINUTE;
        } else {
          const nextDay = onOrAfter(mins < 9 * 60 + 30 && isWorkingDay(createdOn, cal) ? createdOn : addDays(createdOn, 1), cal);
          firstResponseMs = k.ms(nextDay, hhmm(9 * 60 + 35 + rng.int(0, 40)));
        }
        if (firstResponseMs > k.nowMs - 2 * MINUTE) firstResponseMs = Math.max(createdMs + MINUTE, k.nowMs - 2 * MINUTE);
      }

      // ---- how far it got
      const want = s.outcome === 'lost' ? s.lostAt : REACH[s.outcome];
      const times: number[] = [];
      let closeMs: number | null = null;
      let state: Built['state'] = 'open';
      if (firstResponseMs != null) {
        const startOn = k.dateOf(firstResponseMs);
        const closing = s.outcome === 'won' || s.outcome === 'lost';
        let closeOn: ISODate | null = null;
        if (closing) {
          if (s.closeOn) closeOn = s.closeOn;
          else if (s.closeNext) closeOn = addDays(monthStart(addMonths(s.cohort, 1)), rng.int(0, 6));
          else {
            closeOn = addDays(startOn, rng.int(3, 16));
            if (closeOn > monthEnd(s.cohort)) closeOn = addDays(monthEnd(s.cohort), -rng.int(0, 2));
            if (closeOn < startOn) closeOn = startOn;
          }
        }
        let d = startOn;
        let prev = firstResponseMs;
        for (let i = 0; i < want; i++) {
          if (closeOn) {
            const span = Math.max(0, Math.round((k.ms(closeOn, '00:00') - k.ms(startOn, '00:00')) / DAY));
            d = addDays(startOn, Math.floor((span * (i + 1)) / (want + 1)));
          } else d = addDays(d, i === 0 ? rng.int(0, 2) : i === 1 ? rng.int(1, 4) : rng.int(2, 6));
          let at = workTime(d);
          if (at <= prev + 20 * MINUTE) at = prev + (40 + rng.int(0, 90)) * MINUTE;
          if (at > k.nowMs - 5 * MINUTE) break;
          times.push(at);
          prev = at;
        }
        if (closing && closeOn && times.length === want) {
          let at = workTime(closeOn);
          if (at <= prev + 20 * MINUTE) at = prev + (60 + rng.int(0, 120)) * MINUTE;
          if (at <= k.nowMs - 5 * MINUTE) {
            closeMs = at;
            state = s.outcome === 'won' ? 'won' : 'lost';
          }
        }
      }
      const reached = times.length;
      const lastMs = closeMs ?? times[reached - 1] ?? firstResponseMs ?? createdMs;

      // ---- what they want
      const monthly = rng.pick(['social', 'social', 'seo', 'ads']);
      const picks = linked ? ['social'] : rng.chance(0.5) ? [monthly, rng.pick(['posters', 'reel', 'pr'])] : rng.chance(0.5) ? [monthly] : [rng.pick(['brand', 'website', 'shoot', 'strategy'])];
      const serviceKeys = [...new Set(picks)];
      const pkg = !linked && rng.chance(0.25) ? rng.pick(PACKAGES) : null;
      const billing: Lead['billing'] = pkg ? (pkg.cycle === 'monthly' ? 'monthly' : 'once') : serviceKeys.some((s2) => SERVICES.find((x) => x.key === s2)?.unit === 'month') ? 'monthly' : 'once';
      const value = linked ? linked.amount : pkg ? (pkg.prices[currency] ?? 0) : serviceKeys.reduce((sum, key) => sum + (SERVICES.find((x) => x.key === key)?.rates[currency] ?? 0) * (key === 'posters' ? 8 : key === 'reel' ? 4 : 1), 0);

      const reasonName = s.lostAt === 0 ? rng.pick(['No response', 'Out of scope']) : s.lostAt === 1 ? rng.pick(['Timing', 'No response', 'Hired in-house']) : s.lostAt === 2 ? rng.pick(['Budget', 'Budget', 'Timing']) : rng.pick(['Chose another agency', 'Budget']);
      const stageId = state === 'won' ? 'ls_won' : state === 'lost' ? 'ls_lost' : STAGE_IDS[reached];
      const score: Lead['score'] = state === 'won' || reached === 3 ? 'hot' : state === 'lost' ? 'cold' : reached === 2 ? rng.pick<Lead['score']>(['hot', 'warm', 'warm']) : s.fresh === 19 ? 'hot' : rng.pick<Lead['score']>(['warm', 'warm', 'cold', 'hot']);

      const lead: Lead = {
        id,
        ...k.r,
        name,
        company,
        phone,
        email: `${name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')}@example.com`,
        city,
        country,
        industryId: optId('ind', industry),
        sourceId: optId('src', source),
        stageId,
        ownerId,
        serviceIds: serviceKeys.map(svcId),
        packageId: pkg ? pkgId(pkg.key) : linked?.pkg ? pkgId(linked.pkg) : null,
        value,
        currency,
        billing,
        score,
        note: s.fresh != null ? '' : NOTES[n % NOTES.length],
        createdAt: k.iso(createdMs),
        createdBy: typedIn ? ownerId : null,
        firstResponseAt: firstResponseMs != null ? k.iso(firstResponseMs) : null,
        stageSince: k.iso(closeMs ?? times[reached - 1] ?? createdMs),
        wonAt: state === 'won' ? k.iso(closeMs!) : null,
        lostAt: state === 'lost' ? k.iso(closeMs!) : null,
        lostReasonId: state === 'lost' ? optId('lr', reasonName) : null,
        lostNote: state === 'lost' ? rng.pick(LOST_NOTES[reasonName] ?? ['']) : '',
        clientId: null,
        archivedAt: null,
      };
      if (linked && state === 'won') {
        lead.clientId = cid(linked.key);
        const client = T.clients.find((c) => c.id === cid(linked.key));
        if (client) client.leadId = id;
      }
      T.leads.push(lead);
      built.push({ lead, spec: s, times, closeMs, lastMs, state });

      // ---- its history
      ev(id, createdMs, typedIn ? ownerId : null, 'created', typedIn ? `Added by hand: ${source.toLowerCase()}` : `Came in from ${source}`);
      if (ownerId) ev(id, createdMs + MINUTE, typedIn ? ownerId : null, 'owner', typedIn ? `Taken by ${nameOfUser.get(ownerId)}` : `Assigned to ${nameOfUser.get(ownerId)}`);
      if (firstResponseMs != null) ev(id, firstResponseMs, ownerId ?? uid('rahul'), source === 'WhatsApp' || source === 'Instagram' ? 'whatsapp' : 'call', 'First reply: asked about the business and what they need');
      times.forEach((at, i) => ev(id, at, ownerId ?? uid('rahul'), 'stage', `${LEAD_STAGES[i].name} → ${LEAD_STAGES[i + 1].name}`, { fromStageId: STAGE_IDS[i], toStageId: STAGE_IDS[i + 1] }));
      if (state === 'won') ev(id, closeMs!, ownerId, 'won', 'Won', { fromStageId: STAGE_IDS[reached], toStageId: 'ls_won' });
      if (state === 'won' && linked) ev(id, closeMs! + MINUTE, ownerId, 'note', `Became the client ${linked.name}`);
      if (state === 'lost') ev(id, closeMs!, ownerId, 'lost', `Lost: ${reasonName}`, { fromStageId: STAGE_IDS[reached], toStageId: 'ls_lost' });
      if (reached >= 1 && n % 5 === 0) ev(id, times[0] + 35 * MINUTE, ownerId, 'note', 'Shared two case studies from the same industry.');

      // ---- follow-ups already done along the way
      const doneFollow = (dueMs: number, madeMs: number, doneMs: number, type: FollowUpType, note: string, outcome: string) => {
        const fid = k.id('fu');
        T.followUps.push({ id: fid, ...k.r, leadId: id, dueAt: k.iso(dueMs), type, note, ownerId, doneAt: k.iso(doneMs), doneBy: ownerId ?? uid('rahul'), outcome, moved: 0, createdAt: k.iso(Math.min(madeMs, dueMs)), createdBy: ownerId });
        ev(id, doneMs, ownerId ?? uid('rahul'), 'followup_done', `${note}: ${outcome}`);
      };
      if (reached >= 1 && firstResponseMs != null) doneFollow(times[0] - 10 * MINUTE, firstResponseMs + 2 * MINUTE, times[0], 'call', 'Discovery call', rng.pick(CALL_OUTCOMES));
      if (reached >= 2) doneFollow(times[1] - 30 * MINUTE, times[0] + 5 * MINUTE, times[1], rng.pick<FollowUpType>(['email', 'whatsapp']), 'Send the proposal', 'Proposal sent.');
      if (reached >= 3) doneFollow(times[2] - 20 * MINUTE, times[1] + 5 * MINUTE, times[2], 'meeting', 'Walk through the proposal', 'Wants a better price for the first quarter.');
    });

  // ---------- quotations, numbered in the order they were written
  interface QDraft {
    b: Built;
    createdMs: number;
    status: Quotation['status'];
  }
  const qd: QDraft[] = [];
  for (const b of built) {
    if (b.times.length < 2) continue;
    const lostLate = b.state === 'lost' && b.times.length >= 2;
    qd.push({ b, createdMs: Math.max(b.times[0] + 10 * MINUTE, b.times[1] - 40 * MINUTE), status: b.state === 'won' ? 'accepted' : lostLate ? (rng.chance(0.6) ? 'rejected' : 'sent') : 'sent' });
  }
  // Two still being written, for the most recent leads that have had a discovery call.
  built
    .filter((b) => b.state === 'open' && b.times.length === 1)
    .sort((a, b) => b.lastMs - a.lastMs)
    .slice(0, 2)
    .forEach((b) => qd.push({ b, createdMs: Math.min(b.lastMs + 2 * HOUR, k.nowMs - 10 * MINUTE), status: 'draft' }));
  qd.sort((a, b) => a.createdMs - b.createdMs);
  const seqByFy = new Map<string, number>();
  for (const q of qd) {
    const { lead } = q.b;
    const quoteDate = k.dateOf(q.status === 'draft' ? q.createdMs : q.b.times[1]);
    const fy = fyOf(quoteDate, tenant.settings.fyStartMonth);
    const seq = (seqByFy.get(fy) ?? 0) + 1;
    seqByFy.set(fy, seq);
    const number = docNumber(tenant.settings.billing.quotePrefix, fy, seq);
    const id = `qt_${pad(seq, 4)}_${fy.replace(/\D/g, '')}`;
    const linked = q.b.spec.linked ? CLIENTS.find((c) => c.key === q.b.spec.linked)! : null;
    const place = CITIES_IN.find((c) => c[0] === lead.city);
    const stateCode = lead.country === 'India' ? (linked?.state ?? place?.[1] ?? '32') : null;
    const items: DocItem[] = linked
      ? [{ id: `${id}_i1`, serviceId: svcId('social'), description: `${linked.name}: monthly retainer`, quantity: 1, rate: linked.amount, kind: 'service', sac: tenant.settings.billing.sac }]
      : lead.serviceIds.map((sv, i) => {
          const svc = SERVICES.find((x) => svcId(x.key) === sv)!;
          return { id: `${id}_i${i + 1}`, serviceId: sv, description: svc.name, quantity: svc.key === 'posters' ? 8 : svc.key === 'reel' ? 4 : 1, rate: svc.rates[lead.currency], kind: 'service' as const, sac: svc.sac };
        });
    const r = rng.next();
    const discount: Quotation['discount'] = linked || r < 0.6 ? { kind: 'none', value: 0 } : r < 0.85 ? { kind: 'percent', value: rng.pick([5, 10]) } : { kind: 'amount', value: lead.currency === 'INR' ? 2000 : 50 };
    const sentMs = q.status === 'draft' ? null : q.b.times[1];
    const opens: string[] = [];
    if (sentMs != null) {
      const n = q.status === 'sent' ? (q.b.times.length >= 3 ? rng.int(1, 4) : rng.int(0, 2)) : rng.int(1, 3);
      const until = Math.min(k.nowMs - MINUTE, q.b.closeMs ?? sentMs + 5 * DAY);
      for (let i = 0; i < n; i++) {
        const at = sentMs + 20 * MINUTE + Math.floor(((until - sentMs - 20 * MINUTE) * (i + 1)) / (n + 1));
        if (at > sentMs && at < k.nowMs) opens.push(k.iso(at));
      }
    }
    const decided = q.status === 'accepted' || q.status === 'rejected';
    T.quotations.push({
      id,
      ...k.r,
      number,
      leadId: lead.id,
      clientId: lead.clientId,
      party: { name: lead.name, company: lead.company, address: `${lead.city}, ${lead.country}`, phone: lead.phone, gstin: null, stateCode, country: lead.country },
      currency: lead.currency,
      quoteDate,
      validUntil: addDays(quoteDate, tenant.settings.billing.validityDays),
      items,
      discount,
      gstMode: suggestGstMode(tenant, { country: lead.country, stateCode }, lead.currency === 'INR'),
      gstRate: tenant.settings.billing.gstRate,
      status: q.status,
      token: k.token(rng),
      sentAt: sentMs != null ? k.iso(sentMs) : null,
      opens,
      decidedAt: decided && q.b.closeMs ? k.iso(q.b.closeMs) : null,
      decidedByName: decided ? lead.name : '',
      decisionNote: '',
      notes: tenant.settings.billing.notes,
      terms: tenant.settings.billing.terms,
      createdBy: lead.ownerId ?? uid('rahul'),
      createdAt: k.iso(q.createdMs),
    });
    if (sentMs != null) ev(lead.id, sentMs + MINUTE, lead.ownerId ?? uid('rahul'), 'quote', `Quotation ${number} sent`);
    else ev(lead.id, q.createdMs, lead.ownerId ?? uid('rahul'), 'quote', `Quotation ${number} drafted`);
  }

  // ---------- follow-ups still to do, in every bucket
  const SCHEDULE: Array<[number, string, FollowUpType, string]> = [
    [-6, '11:00', 'call', 'Call back about the proposal'],
    [-3, '15:30', 'whatsapp', 'Share the case study'],
    [-2, '10:00', 'call', 'Check if the budget is approved'],
    [-1, '16:00', 'call', 'Second call with the owner'],
    [-1, '12:15', 'email', 'Send the revised quote'],
    [20, '11:00', 'call', 'Check back after their launch'],
    [33, '10:30', 'call', 'Ask again once the season is over'],
    [45, '15:00', 'email', 'Share the new package sheet'],
    [9, '11:30', 'call', 'Follow up after the trade fair'],
    [13, '16:00', 'meeting', 'Visit the store'],
    [17, '10:15', 'whatsapp', 'Send festive offer ideas'],
    [0, '09:30', 'call', 'Confirm the shoot dates'],
    [0, '10:00', 'call', 'Ask why the SEO proposal stalled'],
    [0, '10:30', 'whatsapp', 'Send poster samples'],
    [0, '11:30', 'meeting', 'Walk through the launch campaign proposal'],
    [0, '12:30', 'call', 'Answer the pricing question'],
    [0, '14:00', 'call', 'SEO audit call'],
    [0, '15:15', 'whatsapp', 'Share the branding quote'],
    [0, '16:00', 'call', 'Package options and three sample posters'],
    [0, '16:30', 'call', 'First call back from Instagram'],
    [0, '18:10', 'email', 'Send the contract draft'],
    [1, '09:45', 'call', 'Confirm the start date'],
    [1, '11:00', 'meeting', 'Meet the marketing manager'],
    [1, '14:30', 'whatsapp', 'Send the reel references'],
    [1, '16:15', 'call', 'Negotiate the first-quarter price'],
    [1, '17:30', 'email', 'Send the revised scope'],
    [2, '10:30', 'call', 'Check on the internal approval'],
    [3, '12:00', 'whatsapp', 'Share the content calendar sample'],
    [4, '15:00', 'call', 'Call after their board meeting'],
    [5, '11:15', 'meeting', 'Store visit and shoot recce'],
  ];
  const openLeads = built.filter((b) => b.state === 'open' && b.spec.fresh == null).sort((a, b) => a.lastMs - b.lastMs || (a.lead.id < b.lead.id ? -1 : 1));
  // The stalest leads get the overdue and far-off follow-ups; the freshest get today's and this week's.
  SCHEDULE.forEach(([off, time, type, note], i) => {
    const b = openLeads[i];
    if (!b) return;
    const lead = b.lead;
    const dueMs = k.ms(addDays(k.today, off), time);
    const createdMs = Math.max(Date.parse(lead.createdAt) + 2 * MINUTE, Math.min(b.lastMs + 10 * MINUTE, dueMs - HOUR, k.nowMs - 5 * MINUTE));
    const moved = i % 6 === 2 ? 1 + (i % 4 === 2 ? 1 : 0) : 0;
    let doneMs: number | null = null;
    if (off === 0 && dueMs < k.nowMs - 30 * MINUTE && rng.chance(0.6)) doneMs = Math.min(dueMs + rng.int(4, 25) * MINUTE, k.nowMs - 2 * MINUTE);
    const who = lead.ownerId ?? uid('rahul');
    T.followUps.push({ id: k.id('fu'), ...k.r, leadId: lead.id, dueAt: k.iso(dueMs), type, note, ownerId: lead.ownerId, doneAt: doneMs != null ? k.iso(doneMs) : null, doneBy: doneMs != null ? who : null, outcome: doneMs != null ? rng.pick(CALL_OUTCOMES) : '', moved, createdAt: k.iso(createdMs), createdBy: who });
    ev(lead.id, createdMs, who, 'followup_set', `Follow-up set for ${fmtDayMonth(addDays(k.today, off))}: ${note}`);
    if (moved) ev(lead.id, Math.min(createdMs + DAY, k.nowMs - 4 * MINUTE), who, 'followup_moved', `Follow-up moved to ${fmtDayMonth(addDays(k.today, off))}`);
    if (doneMs != null) ev(lead.id, doneMs, who, 'followup_done', `${note}: done`);
  });

  events
    .sort((a, b) => a.atMs - b.atMs || (a.leadId < b.leadId ? -1 : a.leadId > b.leadId ? 1 : 0))
    .forEach((e) => {
      const { atMs, ...rest } = e;
      T.leadEvents.push({ id: k.id('le', 5), ...k.r, at: k.iso(Math.min(atMs, k.nowMs)), ...rest });
    });
}
