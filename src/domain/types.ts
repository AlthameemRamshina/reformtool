/**
 * Every entity in the workspace. The source of truth for the data layer.
 *
 * Rules that hold for all of it:
 * - Every row except `User` and `Tenant` carries `tenantId`. A tenant never reads another's rows.
 * - Nothing derived is stored. Counts, balances, pace, states and ageing are computed from the rows.
 * - A calendar date is `ISODate` in the tenant's timezone; a moment is `TS` (ISO UTC).
 * - A row written by the sample seed carries `sample: true`, so sample data can be removed in one step.
 */
import type { HHMM, ISODate, MonthKey, TS } from '@/lib/dates';
import type { Currency } from '@/lib/money';
import type { ID } from '@/lib/util';
import type { PermissionMap } from './permissions';

export type { ID, ISODate, MonthKey, TS, HHMM, Currency };

export type Tone = 'blush' | 'butter' | 'lav' | 'mint' | 'lilac' | 'peach' | 'sky';

interface Row {
  id: ID;
  tenantId: ID;
  sample?: boolean;
}

// ============================================================ platform

export interface BrandTheme {
  /** The one primary action on a screen, and anything late. */
  action: string;
  /** Text and strong buttons. */
  ink: string;
  /** Where you are: active navigation. */
  here: string;
  /** Today's focus and chart ink. */
  focus: string;
  /** Soft accent. */
  soft: string;
}

export interface Tenant {
  id: ID;
  slug: string;
  name: string;
  legalName: string;
  /** Two words for the typed wordmark when there is no logo: ["REFORM", "MEDIA"]. */
  wordmark: [string, string];
  logoUrl: string | null;
  brand: BrandTheme;
  timezone: string;
  country: string;
  /** Two-digit GST state code of the tenant's own state; decides CGST+SGST against IGST. */
  stateCode: string | null;
  gstin: string | null;
  address: string;
  phone: string;
  email: string;
  website: string;
  baseCurrency: Currency;
  currencies: Currency[];
  /** What one unit of each other currency is worth in the base currency. Typed in by the tenant. */
  fxRates: Partial<Record<Currency, number>>;
  settings: TenantSettings;
  status: 'active' | 'suspended';
  createdAt: TS;
  sample?: boolean;
}

export interface TenantSettings {
  /** Create each month's tasks from the client plans on the 1st, without asking. */
  autoCreateMonth: boolean;
  /** A retainer that starts, ends or is paused part-way through a month owes a share of the month's deliverables, by working days. */
  prorateMonth: boolean;
  /** A new lead nobody has answered for longer than this is flagged. */
  newLeadSlaMin: number;
  /** A retainer ending within this many days is a renewal to chase. */
  renewalReminderDays: number;
  /** Month the leave year starts in (1 = January, 4 = April). */
  leaveYearStartMonth: number;
  /** Month the financial year starts in. Invoice numbers restart then. */
  fyStartMonth: number;
  /** Minutes a person can be booked for on each weekday, Sunday first. A person can have their own. */
  capacity: [number, number, number, number, number, number, number];
  /** Every N late marks in a month cost this many days of pay. Null switches the rule off. */
  latePenalty: { every: number; lopDays: number } | null;
  office: { label: string; lat: number; lng: number; radiusM: number } | null;
  /**
   * The first day attendance is counted. People were at work before the workspace existed:
   * without this, everyone who joined earlier reads as absent on every day before the first
   * check-in was ever recorded here. Absent or null counts from each person's joining date.
   */
  attendanceFrom?: ISODate | null;
  billing: {
    gstRate: number;
    sac: string;
    quotePrefix: string;
    gstInvoicePrefix: string;
    nonGstInvoicePrefix: string;
    dueDays: number;
    validityDays: number;
    terms: string;
    notes: string;
    bank: string;
    signatory: string;
  };
  /** A client approval link stops working this many days after it is sent. */
  approvalLinkDays: number;
}

/** A person's identity. One per human, across tenants. */
export interface User {
  id: ID;
  email: string;
  name: string;
  tone: Tone;
  /** Runs the platform: may open the tenant console. Says nothing about any tenant's data. */
  platformAdmin?: boolean;
  createdAt: TS;
  sample?: boolean;
}

/** A person's seat in one tenant: their role, their place in the team and their HR record. */
export interface Member extends Row {
  userId: ID;
  roleId: ID;
  status: 'active' | 'invited' | 'deactivated';
  title: string;
  /**
   * Permissions set for this person alone, laid over their role's: higher or lower. Only the
   * ones that differ from the role are kept, so someone without any is exactly their role.
   * Changing the role clears them. Read through `withCustom`, never on its own.
   */
  custom?: PermissionMap;
  /** Boards the person works on. Decides what "my team's work" means. */
  boardIds: ID[];
  /** A desk that is not a board: Sales, Accounts, Management, HR. */
  desk: string | null;
  /** Reporting manager (a userId). Approves leave. */
  managerId: ID | null;
  joinedOn: ISODate;
  leftOn: ISODate | null;
  shiftId: ID | null;
  /** Minutes per weekday, Sunday first, when it differs from the workspace's. */
  capacity: [number, number, number, number, number, number, number] | null;
  hr: {
    employeeCode: string;
    employment: 'full_time' | 'part_time' | 'contract' | 'intern';
    phone: string;
    dob: ISODate | null;
    /** A birthday known without its year, as 'MM-DD'. Once `dob` is on record the birthday is its day and month, and this is not read. */
    birthday?: string | null;
    address: string;
    emergency: { name: string; relation: string; phone: string } | null;
    documents: Array<{ id: ID; name: string; kind: string; url: string; addedOn: ISODate }>;
    /** Monthly pay. Read only by someone holding `people.salary`. */
    salary: { amount: number; currency: Currency } | null;
  };
}

export interface Role extends Row {
  name: string;
  description: string;
  /** The owner role: holds everything, cannot be edited or removed, and at least one person keeps it. */
  system: 'owner' | null;
  permissions: PermissionMap;
  position: number;
}

// ============================================================ configuration

export type StageKind =
  | 'todo' // queued, nobody has started
  | 'active' // someone is doing the work
  | 'review' // internal review
  | 'client' // waiting on the client
  | 'scheduled' // finished and waiting for its publish time; nobody's turn
  | 'done';

/** Whose turn a stage is. A task carries one person per role. */
export type StepRole = 'owner' | 'copy' | 'reviewer' | 'contact';

export interface Board extends Row {
  name: string;
  slug: string;
  color: string;
  tint: string;
  /** Leads the board (a userId). */
  leadId: ID | null;
  position: number;
  archivedAt: TS | null;
}

export interface Stage extends Row {
  boardId: ID;
  name: string;
  kind: StageKind;
  role: StepRole;
  /** The stage where the deliverable itself is made; it takes the task's own estimate. */
  main: boolean;
  /** Minutes a visit to this stage takes when it is not the main one. */
  estimateMin: number;
  position: number;
  archivedAt: TS | null;
}

export interface LeadStage extends Row {
  name: string;
  type: 'open' | 'won' | 'lost';
  tone: 'info' | 'sky' | 'pur' | 'warn' | 'ok' | 'neutral';
  position: number;
  archivedAt: TS | null;
}

export interface NamedOption extends Row {
  name: string;
  position: number;
  archivedAt: TS | null;
}
export type LeadSource = NamedOption;
export type LostReason = NamedOption;
export type Industry = NamedOption;
export type ExpenseCategory = NamedOption;

export interface Service extends Row {
  name: string;
  description: string;
  unit: 'month' | 'item' | 'hour' | 'project';
  rates: Partial<Record<Currency, number>>;
  sac: string | null;
  boardId: ID | null;
  position: number;
  archivedAt: TS | null;
}

export type Rhythm =
  | { kind: 'weekly' } // spread evenly through the month's working days
  | { kind: 'anytime' } // due by the month's last working day
  | { kind: 'with_creative' } // follows the creative it publishes: each unit waits on a task from another line
  | { kind: 'by_day'; day: number } // all due by a day of the month
  | { kind: 'on_day'; day: number }; // due on a day of the month

export interface PlanLine {
  /** Stable for the life of the line across plan versions. Tasks point at it. */
  key: ID;
  name: string;
  description: string;
  boardId: ID;
  /** What one unit is called on a card: "Poster", "Reel". */
  type: string;
  count: number;
  rhythm: Rhythm;
  ownerId: ID | null;
  reviewerId: ID | null;
  copyId: ID | null;
  /** Minutes one unit takes its owner. */
  estimateMin: number;
  platforms: string[];
  icon: string;
  /**
   * True for a deliverable owed one time: in the month its plan starts and in no other.
   * Absent or false: owed every month the plan is in force.
   */
  once?: boolean;
}

/** A package: a price and the deliverables it promises. Also the plan templates in the plan editor. */
export interface Package extends Row {
  name: string;
  description: string;
  cycle: 'monthly' | 'one_time';
  prices: Partial<Record<Currency, number>>;
  lines: Array<Omit<PlanLine, 'key' | 'ownerId' | 'reviewerId' | 'copyId'>>;
  position: number;
  archivedAt: TS | null;
}

export interface Shift extends Row {
  name: string;
  /** Sunday first. Null is a weekly off. */
  days: Array<{ start: HHMM; end: HHMM } | null>;
  graceMin: number;
  /** A check-in later than this many minutes after the start makes it a half day. */
  halfDayLateMin: number;
  /** Fewer worked minutes than this on a full shift makes it a half day (once checked out). */
  minFullMin: number;
  isDefault: boolean;
  archivedAt: TS | null;
}

export interface LeaveType extends Row {
  name: string;
  code: string;
  paid: boolean;
  /** Days a year. Zero for a type with no allowance, such as loss of pay. */
  allowance: number;
  /** Most unused days that carry into the next year. */
  carryForwardMax: number;
  allowHalfDay: boolean;
  /** A joiner part-way through the year gets a share of the allowance. */
  prorate: boolean;
  tone: Tone;
  position: number;
  archivedAt: TS | null;
}

export interface Holiday extends Row {
  date: ISODate;
  name: string;
}

/**
 * A date the company keeps that is not a holiday: its own birthday, an annual day, a team
 * outing. It is a working day like any other, so it changes nothing in attendance, leave or
 * due dates; it only shows on the HR calendar.
 */
export interface CompanyDay extends Row {
  /** birthday = the day the company was founded: it comes round every year and counts the years. */
  kind: 'birthday' | 'event';
  name: string;
  /** The day itself. For a yearly day, the first time it happened (or any year, if that is not known). */
  date: ISODate;
  /** Comes round on the same day and month every year. Always true for the company's birthday. */
  yearly: boolean;
  note: string;
  createdAt: TS;
  createdBy: ID | null;
}

// ============================================================ leads

export interface Lead extends Row {
  name: string;
  company: string;
  /** Digits with the country code. The key duplicates are caught by. */
  phone: string;
  email: string;
  city: string;
  country: string;
  industryId: ID | null;
  sourceId: ID | null;
  stageId: ID;
  ownerId: ID | null;
  serviceIds: ID[];
  packageId: ID | null;
  /** What the lead is expected to be worth, in its own currency. */
  value: number;
  currency: Currency;
  billing: 'monthly' | 'once';
  score: 'hot' | 'warm' | 'cold';
  note: string;
  createdAt: TS;
  createdBy: ID | null;
  /** First time anyone at the agency answered. Set once. */
  firstResponseAt: TS | null;
  /** When the current stage was entered. */
  stageSince: TS;
  wonAt: TS | null;
  lostAt: TS | null;
  lostReasonId: ID | null;
  lostNote: string;
  /** The client this lead became. */
  clientId: ID | null;
  archivedAt: TS | null;
}

export type FollowUpType = 'call' | 'whatsapp' | 'meeting' | 'email';

export interface FollowUp extends Row {
  leadId: ID;
  dueAt: TS;
  type: FollowUpType;
  note: string;
  ownerId: ID | null;
  doneAt: TS | null;
  doneBy: ID | null;
  outcome: string;
  /** How many times it has been moved. */
  moved: number;
  createdAt: TS;
  createdBy: ID | null;
}

export type LeadEventKind = 'created' | 'stage' | 'owner' | 'note' | 'call' | 'whatsapp' | 'meeting' | 'email' | 'followup_set' | 'followup_done' | 'followup_moved' | 'quote' | 'won' | 'lost' | 'reopened' | 'edited';

export interface LeadEvent extends Row {
  leadId: ID;
  at: TS;
  actorId: ID | null;
  kind: LeadEventKind;
  text: string;
  /** For a stage change. */
  fromStageId?: ID;
  toStageId?: ID;
}

// ============================================================ clients, retainers and plans

export interface Client extends Row {
  name: string;
  industryId: ID | null;
  city: string;
  country: string;
  tone: Tone;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  accountManagerId: ID | null;
  status: 'onboarding' | 'active' | 'paused' | 'ended';
  since: ISODate;
  leadId: ID | null;
  currency: Currency;
  gstin: string | null;
  /** GST state code when the client is in India. */
  stateCode: string | null;
  billingAddress: string;
  billsWithGst: boolean;
  driveUrl: string | null;
  createdAt: TS;
  archivedAt: TS | null;
}

export interface Retainer extends Row {
  clientId: ID;
  packageId: ID | null;
  name: string;
  amount: number;
  currency: Currency;
  cycle: 'monthly' | 'one_time';
  startOn: ISODate;
  /** The last day it runs: the renewal date. */
  endOn: ISODate;
  /** Day of the month the invoice is raised (1–28). */
  billingDay: number;
  /** Hours sold per month, when the retainer is sold by time. Null uses the plan's own estimates. */
  hoursPerMonth: number | null;
  /** `ended` is final. Paused is not a status: it is a pause that covers the day in question. */
  status: 'active' | 'ended';
  endedOn: ISODate | null;
  /** Stretches the retainer did not run. `to` is the last paused day; null means still paused. */
  pauses: Array<{ from: ISODate; to: ISODate | null; reason: string }>;
  /** Each renewal: when it was renewed and the end date it replaced. */
  renewals: Array<{ at: TS; by: ID | null; previousEndOn: ISODate; previousAmount: number }>;
  createdAt: TS;
}

/**
 * A client's deliverable plan from a month onward. A new version never rewrites an earlier
 * month: the plan for month M is the latest version whose `effectiveMonth` is not after M.
 * Its one-time lines are owed in `effectiveMonth` alone; the rest every month it is in force.
 */
export interface PlanVersion extends Row {
  clientId: ID;
  effectiveMonth: MonthKey;
  lines: PlanLine[];
  /** False for a plan that makes one batch of tasks and does not repeat. */
  repeats: boolean;
  note: string;
  createdAt: TS;
  createdBy: ID | null;
}

export interface ClientNote extends Row {
  clientId: ID;
  body: string;
  authorId: ID | null;
  at: TS;
  pinned: boolean;
}

export interface FileLink extends Row {
  clientId: ID | null;
  taskId: ID | null;
  name: string;
  url: string;
  kind: 'drive' | 'final' | 'reference' | 'screenshot' | 'bill';
  addedBy: ID | null;
  at: TS;
}

// ============================================================ tasks

export interface TaskStep {
  stageId: ID;
  userId: ID | null;
  /** The day this step is planned for. */
  plannedOn: ISODate | null;
  estimateMin: number;
  doneAt: TS | null;
}

export interface Task extends Row {
  title: string;
  description: string;
  clientId: ID | null;
  boardId: ID;
  stageId: ID;
  /** What the unit is: "Poster", "Reel". */
  type: string;
  /** plan = created from a client's plan · extra = asked for outside the plan · manual = anything else. */
  origin: 'plan' | 'extra' | 'manual';
  /** The month this work was promised for. Never changes, however late the work runs. */
  workMonth: MonthKey;
  planLineKey: ID | null;
  /** n of the plan line's count for the month. With `planLineKey` and `workMonth` it is unique, cancelled tasks included. */
  seq: number | null;
  steps: TaskStep[];
  helperIds: ID[];
  dueOn: ISODate;
  dueTime: HHMM | null;
  /** Estimate of the main stage, in minutes. */
  estimateMin: number;
  priority: 'low' | 'normal' | 'high';
  platforms: string[];
  /** When it goes out, for anything that is published. */
  publishAt: TS | null;
  /** Another task this one waits on, usually on another board. */
  dependsOnId: ID | null;
  checklist: Array<{ id: ID; text: string; done: boolean }>;
  /** Internal review asked for changes and the work is back with its owner. */
  changesRequested: boolean;
  /** For an extra: what it is worth and whether it has been billed. */
  extra: { amount: number; currency: Currency; state: 'quoted' | 'approved' | 'billed' } | null;
  /** For a PR feature: where it was pitched and where it ran. */
  pr: { publication: string; journalist: string; pitchedOn: ISODate | null; publishedOn: ISODate | null; url: string; screenshotUrl: string } | null;
  /** How many times the due date has been moved. */
  dueMoves: number;
  /** When the current stage was entered. Waiting time on a client is counted from here. */
  stageSince: TS;
  createdAt: TS;
  createdBy: ID | null;
  /** When it reached a done stage. Cleared if it is reopened. */
  completedAt: TS | null;
  cancelledAt: TS | null;
  cancelReason: string;
}

export type TaskEventKind = 'created' | 'stage' | 'assign' | 'due' | 'schedule' | 'review' | 'approval_sent' | 'approval_opened' | 'approval_decided' | 'cancelled' | 'restored' | 'edited' | 'time';

export interface TaskEvent extends Row {
  taskId: ID;
  at: TS;
  actorId: ID | null;
  kind: TaskEventKind;
  text: string;
  fromStageId?: ID;
  toStageId?: ID;
  fromUserId?: ID | null;
  toUserId?: ID | null;
}

export interface TaskComment extends Row {
  taskId: ID;
  authorId: ID | null;
  /** A client writing through an approval link has no account, only a name. */
  authorName: string | null;
  body: string;
  at: TS;
}

export interface TimeLog extends Row {
  taskId: ID;
  userId: ID;
  date: ISODate;
  /** The time that is settled. While the timer runs, the stretch since it was started is counted on top (`domain/timer.ts`). */
  minutes: number;
  note: string;
  at: TS;
  /**
   * The timer on this entry, while it has one going. `running`: counting since `since`.
   * `paused`: set aside at `since`, to be picked up again. Absent or null on an entry that was
   * typed in, or whose timer was stopped. A timer belongs to the day its entry is for.
   */
  timer?: { state: 'running' | 'paused'; since: TS } | null;
  /**
   * When in its day the time was spent: stretches by the clock, in the workspace's timezone,
   * earliest first. The timer adds one each time it is paused or stopped, and one is typed in
   * when time is logged as "from – to". Absent on time given only as a length. They say when;
   * `minutes` says how long, and is the figure everything adds up (`domain/spans.ts`).
   */
  spans?: Span[];
}

/** A stretch of a day by the clock, in the workspace's timezone: `from` is before `to`. */
export interface Span {
  from: HHMM;
  to: HHMM;
}

/** Work that is on no task, written into a day's report: a meeting, a client call, a recce. */
export interface OtherWork {
  id: ID;
  what: string;
  minutes: number;
  note: string;
  /** When in the day it was, if the person said: see `TimeLog.spans`. */
  spans?: Span[];
}

/**
 * One person's report of one day's work: there is at most one per person and day.
 * The time on tasks is not kept here. It is that person's time logs for the day (`TimeLog`),
 * so a task's hours and a person's report are the same entries and cannot disagree.
 */
export interface WorkReport extends Row {
  userId: ID;
  date: ISODate;
  other: OtherWork[];
  /** What the person wants to say about the day. */
  remarks: string;
  /** When it was handed in. Null while it is a draft, which only its writer sees. */
  submittedAt: TS | null;
  /** When it, or the day's time, last changed after it was handed in. */
  changedAt: TS | null;
  createdAt: TS;
}

/** One round of client approval. Every round is kept. */
export interface Approval extends Row {
  taskId: ID;
  clientId: ID;
  round: number;
  token: string;
  sentAt: TS;
  sentBy: ID | null;
  expiresAt: TS;
  openedAt: TS | null;
  opens: number;
  decidedAt: TS | null;
  decision: 'approved' | 'changes' | null;
  decidedByName: string;
  comment: string;
  /** Marked by the account manager on the client's word (a call, a WhatsApp reply) rather than by the client on the link. */
  recordedBy: ID | null;
}

export interface Shoot extends Row {
  clientId: ID | null;
  title: string;
  date: ISODate;
  start: HHMM;
  end: HHMM;
  location: string;
  crewIds: ID[];
  /** The person on camera. */
  talent: string;
  kit: string[];
  notes: string;
  taskIds: ID[];
  status: 'planned' | 'done' | 'cancelled';
  createdBy: ID | null;
  createdAt: TS;
}

export interface MediaContact extends Row {
  outlet: string;
  name: string;
  beat: string;
  email: string;
  phone: string;
  notes: string;
  archivedAt: TS | null;
}

// ============================================================ money

export interface DocItem {
  id: ID;
  serviceId: ID | null;
  description: string;
  quantity: number;
  rate: number;
  /** A reimbursement passes the client's own money through: no discount, no GST. */
  kind: 'service' | 'reimbursement';
  sac: string | null;
}

export type GstMode = 'none' | 'cgst_sgst' | 'igst';

export interface DocParty {
  name: string;
  company: string;
  address: string;
  phone: string;
  gstin: string | null;
  stateCode: string | null;
  country: string;
}

export interface Quotation extends Row {
  number: string;
  leadId: ID | null;
  clientId: ID | null;
  party: DocParty;
  currency: Currency;
  quoteDate: ISODate;
  validUntil: ISODate;
  items: DocItem[];
  discount: { kind: 'none' | 'percent' | 'amount'; value: number };
  gstMode: GstMode;
  gstRate: number;
  status: 'draft' | 'sent' | 'accepted' | 'rejected';
  token: string;
  sentAt: TS | null;
  opens: TS[];
  decidedAt: TS | null;
  decidedByName: string;
  /** What the client wrote when they answered on the link. Empty when staff recorded the answer. */
  decisionNote: string;
  notes: string;
  terms: string;
  createdBy: ID | null;
  createdAt: TS;
}

export interface Invoice extends Row {
  /** Null while it is a draft. Given at approval and never reused. */
  number: string | null;
  series: 'gst' | 'non_gst';
  /** The financial year label of its number, set at approval. */
  fy: string | null;
  seq: number | null;
  clientId: ID;
  retainerId: ID | null;
  /** The month a retainer invoice bills. One invoice per retainer per month, whatever its status. */
  period: MonthKey | null;
  origin: 'manual' | 'retainer' | 'quotation' | 'extra';
  quotationId: ID | null;
  party: DocParty;
  currency: Currency;
  /** What one unit of `currency` was worth in the base currency when it was approved. */
  fxRate: number;
  items: DocItem[];
  discount: { kind: 'none' | 'percent' | 'amount'; value: number };
  gstMode: GstMode;
  gstRate: number;
  /** Null while a draft: dated on approval. */
  invoiceDate: ISODate | null;
  dueDays: number;
  dueDate: ISODate | null;
  status: 'draft' | 'approved' | 'cancelled' | 'skipped';
  approvedBy: ID | null;
  approvedAt: TS | null;
  cancelledAt: TS | null;
  cancelReason: string;
  notes: string;
  terms: string;
  createdBy: ID | null;
  createdAt: TS;
}

export interface Receipt extends Row {
  clientId: ID;
  receivedOn: ISODate;
  amount: number;
  currency: Currency;
  fxRate: number;
  method: 'bank' | 'upi' | 'cash' | 'cheque' | 'card';
  reference: string;
  note: string;
  recordedBy: ID | null;
  at: TS;
}

/** What a receipt settles. Cash not allocated is the client's money on account. */
export interface Allocation extends Row {
  receiptId: ID;
  invoiceId: ID;
  amount: number;
  /** Tax the client deducted at source against this invoice. Credited like cash. */
  tds: number;
  appliedOn: ISODate;
}

export interface Expense extends Row {
  spentOn: ISODate;
  amount: number;
  currency: Currency;
  categoryId: ID | null;
  clientId: ID | null;
  shootId: ID | null;
  payee: string;
  note: string;
  /** A photo of the bill, kept as a link. */
  billUrl: string | null;
  submittedBy: ID;
  status: 'submitted' | 'approved' | 'rejected' | 'reimbursed';
  decidedBy: ID | null;
  decidedAt: TS | null;
  decisionNote: string;
  at: TS;
}

// ============================================================ attendance, leave, hiring

export interface GeoMark {
  at: TS;
  lat: number | null;
  lng: number | null;
  /** Metres from the office, when both positions are known. */
  distanceM: number | null;
}

/** One person, one day: at most one check-in and one check-out. */
export interface Attendance extends Row {
  userId: ID;
  date: ISODate;
  mode: 'office' | 'home';
  in: GeoMark;
  out: GeoMark | null;
  note: string;
  /** A correction made by HR after the fact, with what it replaced. */
  regularised: { by: ID; at: TS; reason: string; previousIn: TS | null; previousOut: TS | null } | null;
}

/**
 * A person asking for a day of their own attendance to be put right: a check-out they forgot,
 * a wrong time, a day nobody marked. Nothing changes until someone who corrects attendance
 * approves it; approving writes the times asked for onto the day, as a correction.
 */
export interface Correction extends Row {
  userId: ID;
  date: ISODate;
  mode: 'office' | 'home';
  inTime: HHMM;
  /** Null asks for the day to stand with no check-out yet. */
  outTime: HHMM | null;
  reason: string;
  status: 'pending' | 'approved' | 'declined' | 'cancelled';
  decidedBy: ID | null;
  decidedAt: TS | null;
  decisionNote: string;
  createdAt: TS;
}

/**
 * Something the company owns and someone answers for: a laptop, a camera, a licence.
 * The bill is kept as a link to where the file is, like every other file here.
 */
export interface Asset extends Row {
  name: string;
  /** "Laptop", "Camera", "Software". Free text; the list offers what is already in use. */
  category: string;
  /** A serial number, or the company's own tag. */
  tag: string;
  /** Who has it and answers for it. Null when it is in the office's keeping. */
  holderId: ID | null;
  /** The day it came to whoever holds it now. */
  heldSince: ISODate | null;
  status: 'in_use' | 'in_store' | 'repair' | 'retired';
  purchasedOn: ISODate | null;
  amount: number;
  currency: Currency;
  vendor: string;
  billUrl: string | null;
  note: string;
  createdAt: TS;
  createdBy: ID | null;
}

export interface LeaveRequest extends Row {
  userId: ID;
  typeId: ID;
  from: ISODate;
  to: ISODate;
  /** Only for a single day. */
  half: 'first' | 'second' | null;
  reason: string;
  status: 'pending' | 'approved' | 'declined' | 'cancelled';
  decidedBy: ID | null;
  decidedAt: TS | null;
  decisionNote: string;
  createdAt: TS;
}

/** A balance brought into a leave year by hand: an opening balance or a correction. */
export interface LeaveAdjustment extends Row {
  userId: ID;
  typeId: ID;
  /** Any date inside the leave year it applies to. */
  on: ISODate;
  days: number;
  reason: string;
  by: ID | null;
  at: TS;
}

export interface Opening extends Row {
  title: string;
  boardId: ID | null;
  desk: string | null;
  description: string;
  /** The public application link's last segment. */
  slug: string;
  openedOn: ISODate;
  status: 'open' | 'closed';
  closedOn: ISODate | null;
}

export type CandidateStage = 'applied' | 'shortlisted' | 'interview' | 'offer' | 'hired' | 'rejected';

export interface Candidate extends Row {
  openingId: ID;
  name: string;
  phone: string;
  email: string;
  city: string;
  experience: string;
  portfolioUrl: string;
  resumeUrl: string;
  source: 'link' | 'referral' | 'manual';
  stage: CandidateStage;
  rating: number | null;
  notes: string;
  appliedAt: TS;
  stageSince: TS;
}

// ============================================================ across the tool

export interface SavedView extends Row {
  ownerId: ID;
  name: string;
  /** The page it opens: "/leads". */
  path: string;
  /** Its filters and sort, as the page's own query string. */
  query: string;
  color: string;
  visibility: 'private' | 'team' | 'everyone';
  pinned: boolean;
  showCount: boolean;
  position: number;
  createdAt: TS;
}

export interface Notification extends Row {
  userId: ID;
  type: 'handoff' | 'assigned' | 'review' | 'approval' | 'lead' | 'followup' | 'leave' | 'expense' | 'renewal' | 'invoice' | 'mention' | 'system';
  title: string;
  body: string;
  link: string;
  at: TS;
  readAt: TS | null;
}

/** Who changed what, and when. Written for every change, read by whoever holds `audit.view`. */
export interface AuditEntry extends Row {
  at: TS;
  /** Null when the system did it (the monthly task run, a client on a public link). */
  actorId: ID | null;
  actorName: string;
  area: 'lead' | 'client' | 'plan' | 'task' | 'approval' | 'quotation' | 'invoice' | 'receipt' | 'expense' | 'attendance' | 'leave' | 'people' | 'role' | 'settings' | 'hiring' | 'shoot' | 'view' | 'auth';
  entityId: ID | null;
  action: string;
  summary: string;
  before?: unknown;
  after?: unknown;
}

// ============================================================ the database

export interface Tables {
  tenants: Tenant[];
  users: User[];
  members: Member[];
  roles: Role[];
  boards: Board[];
  stages: Stage[];
  leadStages: LeadStage[];
  leadSources: LeadSource[];
  lostReasons: LostReason[];
  industries: Industry[];
  expenseCategories: ExpenseCategory[];
  services: Service[];
  packages: Package[];
  shifts: Shift[];
  leaveTypes: LeaveType[];
  holidays: Holiday[];
  companyDays: CompanyDay[];
  leads: Lead[];
  followUps: FollowUp[];
  leadEvents: LeadEvent[];
  clients: Client[];
  retainers: Retainer[];
  planVersions: PlanVersion[];
  clientNotes: ClientNote[];
  fileLinks: FileLink[];
  tasks: Task[];
  taskEvents: TaskEvent[];
  taskComments: TaskComment[];
  timeLogs: TimeLog[];
  workReports: WorkReport[];
  corrections: Correction[];
  assets: Asset[];
  approvals: Approval[];
  shoots: Shoot[];
  mediaContacts: MediaContact[];
  quotations: Quotation[];
  invoices: Invoice[];
  receipts: Receipt[];
  allocations: Allocation[];
  expenses: Expense[];
  attendance: Attendance[];
  leaveRequests: LeaveRequest[];
  leaveAdjustments: LeaveAdjustment[];
  openings: Opening[];
  candidates: Candidate[];
  savedViews: SavedView[];
  notifications: Notification[];
  audit: AuditEntry[];
}

export type TableName = keyof Tables;

/** The signed-in person in one tenant. Everything a repository needs to decide what they may see. */
export interface Session {
  user: User;
  tenant: Tenant;
  member: Member;
  role: Role;
}

export class RepoError extends Error {
  code: 'forbidden' | 'not_found' | 'conflict' | 'validation';
  /** For a conflict: the row that already exists. */
  existing?: unknown;
  constructor(code: RepoError['code'], message: string, existing?: unknown) {
    super(message);
    this.name = 'RepoError';
    this.code = code;
    this.existing = existing;
  }
}
