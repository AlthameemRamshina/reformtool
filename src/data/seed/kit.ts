/**
 * The seed's toolbox: a seeded random source, readable ids, and wall-clock helpers for one
 * tenant. Nothing here reads the real clock or Math.random: the same `today` and `now`
 * always build the same rows.
 */
import { addMonths, dateOfTs, minutesOf, monthKey, tsOf, type HHMM, type ISODate, type MonthKey, type TS } from '@/lib/dates';
import type { WorkCalendar } from '@/domain/plans';
import type { ID, Tables } from '@/domain/types';

export function emptyTables(): Tables {
  return {
    tenants: [],
    users: [],
    members: [],
    roles: [],
    boards: [],
    stages: [],
    leadStages: [],
    leadSources: [],
    lostReasons: [],
    industries: [],
    expenseCategories: [],
    services: [],
    packages: [],
    shifts: [],
    leaveTypes: [],
    holidays: [],
    companyDays: [],
    leads: [],
    followUps: [],
    leadEvents: [],
    clients: [],
    retainers: [],
    planVersions: [],
    clientNotes: [],
    fileLinks: [],
    tasks: [],
    taskEvents: [],
    taskComments: [],
    timeLogs: [],
    workReports: [],
    corrections: [],
    assets: [],
    approvals: [],
    shoots: [],
    mediaContacts: [],
    quotations: [],
    invoices: [],
    receipts: [],
    allocations: [],
    expenses: [],
    attendance: [],
    leaveRequests: [],
    leaveAdjustments: [],
    openings: [],
    candidates: [],
    savedViews: [],
    notifications: [],
    audit: [],
  };
}

export interface Rng {
  /** 0 ≤ n < 1 */
  next(): number;
  /** An integer from `lo` to `hi`, both included. */
  int(lo: number, hi: number): number;
  pick<T>(arr: readonly T[]): T;
  chance(p: number): boolean;
  shuffle<T>(arr: readonly T[]): T[];
}

export function makeRng(seed: string): Rng {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  return {
    next,
    int,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    shuffle: (arr) => {
      const out = [...arr];
      for (let i = out.length - 1; i > 0; i--) {
        const j = int(0, i);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}

const MIN = 60_000;

export class Kit {
  readonly nowMs: number;
  /** This month, last month and the month before. */
  readonly M0: MonthKey;
  readonly M1: MonthKey;
  readonly M2: MonthKey;
  /** What every seeded row starts with. */
  readonly r: { tenantId: ID; sample: true };
  cal: WorkCalendar = { off: new Set([0]), holidays: new Set() };
  private counters = new Map<string, number>();
  private dayStart = new Map<ISODate, number>();

  constructor(
    readonly t: Tables,
    readonly tenantId: ID,
    readonly tz: string,
    readonly today: ISODate,
    readonly now: TS,
    private readonly idPrefix = '',
  ) {
    this.nowMs = Date.parse(now);
    this.M0 = monthKey(today);
    this.M1 = addMonths(this.M0, -1);
    this.M2 = addMonths(this.M0, -2);
    this.r = { tenantId, sample: true };
  }

  /** `tk_000042`: a counter per prefix, so ids read in the order rows were made. */
  id(prefix: string, width = 4): ID {
    const n = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, n);
    return `${this.idPrefix}${prefix}_${String(n).padStart(width, '0')}`;
  }

  /** The instant of a wall-clock date and time in the tenant's timezone. */
  ms(date: ISODate, time: HHMM): number {
    let base = this.dayStart.get(date);
    if (base == null) {
      base = Date.parse(tsOf(date, '00:00', this.tz));
      this.dayStart.set(date, base);
    }
    return base + minutesOf(time) * MIN;
  }
  ts(date: ISODate, time: HHMM): TS {
    return new Date(this.ms(date, time)).toISOString();
  }
  iso(ms: number): TS {
    return new Date(ms).toISOString();
  }
  /** As `ms`, but never later than a minute ago: for things that have already happened. */
  pastMs(date: ISODate, time: HHMM): number {
    return Math.min(this.ms(date, time), this.nowMs - MIN);
  }
  past(date: ISODate, time: HHMM): TS {
    return this.iso(this.pastMs(date, time));
  }
  dateOf(ms: number | TS): ISODate {
    return dateOfTs(ms, this.tz);
  }
  /** A link token that looks random and is not. */
  token(rng: Rng): string {
    let s = '';
    for (let i = 0; i < 24; i++) s += Math.floor(rng.next() * 36).toString(36);
    return s;
  }
}

export const MINUTE = MIN;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export const pad = (n: number, width = 2) => String(n).padStart(width, '0');
