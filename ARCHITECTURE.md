# Workspace app — how it is built

A multi-tenant internal tool for agencies: leads, projects, clients, HR, billing and dashboards.
Reform Media is the first tenant. This is the frontend; the data layer is a mock that stands
where Supabase will go.

```
npm run dev        # http://localhost:4400
npm run typecheck  # tsc, strict
npm run test       # vitest
```

Use `node_modules/.bin/tsc` and `node_modules/.bin/vitest` directly in scripts; `npx` has hung on this machine.

### This project's own logins

Reform's Supabase, Vercel and git accounts are this project's, not the ones this machine is
signed in to. Their values are in `.env.local` (never committed; `.env.example` lists the
names). `scripts/with-env.sh <command>` runs a tool with them:

```
scripts/with-env.sh vercel whoami
scripts/with-env.sh supabase projects list
scripts/with-env.sh git push
```

It drops any login the shell already carries, reads the file as text, and stops if the tool's
login is blank, so nothing falls back to the machine's. For git it sets who commits are
written as and makes the token the https sign-in, with the keychain switched off. Vite reads
the same file, and passes only the `VITE_` names on to the browser.

Vercel can also be signed in with a link instead of a token: `scripts/with-env.sh vercel login`.
That sign-in is kept in `.logins.nosync/` inside the project (out of iCloud and out of the
repository), never in the machine's own Vercel folder. GitHub's tool has no such option: it
keeps sign-ins in the Mac's keychain, which the whole machine shares, so the project uses a
token (`GH_TOKEN`) and is never signed in with `gh auth login`.

### The preview on Vercel

`scripts/deploy-vercel.sh` typechecks, builds on this machine and uploads the result as static
files to Reform's own Vercel project (team "Reform Media", project `reformtool`:
https://reformtool.vercel.app), signed in as the project. Nothing is installed or built on Vercel. `vercel.json` goes up with it:
every address outside `/assets` opens the app (the router is a `BrowserRouter`), a missing
asset is a 404, and `X-Robots-Tag: noindex` keeps it out of search engines. Run the tests
before it.

What goes up is this build on its mock data layer: no backend and no sign-in. Anyone with the
address can open it as any person, including the platform admin, and each browser keeps its
own copy of the data, so two people never see each other's changes.

An earlier copy, at https://reform-workspace.vercel.app, was put up on 3 December 2026 under a
different Vercel account, before the project's logins were set apart. It is still online, kept
for now at the founder's choice on 4 December 2026, and is not updated by this script.

### The repository

The code in this folder is at https://github.com/AlthameemRamshina/reformtool. `.git` here is a
one-line pointer to `.git.nosync`, so git's own files stay on this machine and out of iCloud,
which otherwise evicts and duplicates them. Use git through the runner, so commits carry the
project's name and email and a push signs in with the project's token:

```
scripts/with-env.sh git status
scripts/with-env.sh git push
```

### This folder is in iCloud Drive

That has three consequences until the project moves out of `~/Documents` or into a repository elsewhere:

- `node_modules` is a link to `.nm.nosync/node_modules`, which iCloud does not sync. **Do not run a bare
  `npm install` here.** To add or remove a dependency: edit `package.json`, then
  `cp package.json package-lock.json .nm.nosync/ && (cd .nm.nosync && npm install) && cp .nm.nosync/package-lock.json .`
- When the disk is nearly full iCloud evicts source files, and `tsc` and `vitest` then hang reading them.
  This asks iCloud for them back: `find . -path ./.nm.nosync -prune -o -type f -flags +dataless -exec brctl download {} \;`
- Sync activity can make the dev server reload again and again. For a steady look at the app use
  `npm run build && npm run preview` (port 4401).

The screen tests render the whole app, so the time limit per test is 30 seconds (`vite.config.ts`).

## Layout

```
src/lib/        dates, money, util. Pure. No React.
src/domain/     types.ts (every entity) and the rules: permissions, access, months, plans,
                tasks, capacity, attendance, leave, billing, leads. Pure, unit-tested.
src/data/       the mock backend: store, session, clock, the role-filtered View, actions,
                jobs, seed. Nothing outside this folder touches the store.
src/ui/         the UI kit. See src/ui/API.md. Screens are built only from it.
src/shell/      sidebar, top bar, search, notifications, route guard, favourite views,
                the two global drawers, demo tools.
src/widgets/    pieces more than one module uses (the assignee picker).
src/features/   one folder per module; see "Who draws what" below.
src/app/        the root, the route table, the favourite-view counters.
src/test/       the harness for tests that drive the real app in jsdom.
```

Import with the `@/` alias (`@/data`, `@/ui`, `@/domain/tasks`).

## The three rules of the data layer

1. **Read from the View.** `const v = useView()` returns everything the signed-in person
   may see in their tenant, already filtered by role, with forbidden fields removed. If a
   row is not in the View, the person may not see it. Never read the store.
2. **Write through actions.** Every change is a function in `@/data/actions`. Each checks
   the permission and the row itself and throws a `RepoError` if refused. Hiding a button
   is a courtesy; the action is the wall. Both use the same predicates from
   `@/domain/access`, so they agree.
3. **Derive, never store.** Counts, pace, balances, ageing, late marks and states are
   computed from rows with the functions in `src/domain` and `@/data/select`. If two screens
   show the same figure, they call the same function.

```tsx
import { useView, useAct, useNow } from '@/data';
import { moveTask } from '@/data/actions';
import { taskInfo } from '@/data/select';
import { canEditTask } from '@/domain/access';

const v = useView();
const run = useAct();
const info = taskInfo(v, task);
const editable = canEditTask(v.access, task);
<Button disabled={!editable} loading={run.pending} onClick={() => run(() => moveTask(task.id, stageId), 'Moved')} />
```

- `useView()` — see `src/data/view.ts` for the full shape: rows (`v.tasks`, `v.leads`,
  `v.clients`, …), configuration (`v.boards`, `v.stages`, `v.leadStages`, …), lookups
  (`v.person(id)`, `v.name(id)`, `v.clientLabel(id)`, `v.board(id)`, `v.stage(id)`,
  `v.stagesOf(boardId)`, `v.kindOf(stageId)`, `v.leadStage(id)`), permissions
  (`v.can('tasks.create')`, `v.scope('leads.view')`, `v.access` for row predicates), and
  time (`v.today`, `v.month`, `v.tz`). Memoise derived lists on `v` (it is a new object
  whenever data, session or the day changes): `useMemo(() => …, [v, filters])`.
- `useAct()` — `run(() => action(...), 'Saved')` shows the toast on success and the
  refusal message on failure. It resolves to the action's result, to `true` for an action
  that returns nothing (a delete, a reorder), and to `undefined` only when it was refused.
  So `if (await run(…)) close()` is right for every action except one whose result can
  itself be `0`, `''` or `null` (a count): compare those with `undefined`. `run.pending` is
  true while anything it started is running.
- `useNow()` — the current moment as a timestamp, ticking; use it for anything that counts
  minutes. For dates use `v.today`. **Never call `Date.now()` or `new Date()` for "now"**:
  the clock can be moved (Dev panel) and everything must follow it.

### Permissions

The catalogue is `PERMISSIONS` in `src/domain/permissions.ts`: flags (`v.can(key)`) and
scopes none → own → team → all (`v.scope(key)`). Row-level questions go to
`src/domain/access.ts` with `v.access`: `canEditTask`, `canAssignTask`, `canRunApproval`,
`canEditLead`, `canSetLeadOwner`, `canEditClient`, `canEditPlan`, `canDecideLeave`,
`canEditInvoice`, `canEditQuote`, …

Screen rules:
- A page a person cannot use shows `<NoAccess />`, not an empty table.
- An action a person cannot take is hidden, or disabled with the reason in a tooltip.
- Money is its own permission: lead values (`leads.value`), client money (`clients.money`),
  salaries (`people.salary`), dashboard money (`dash.money`). The View already zeroes
  these; check the permission and hide the column rather than showing 0.
- A figure that covers only part of the workspace says so ("Your leads", "Your boards").
  A report never silently narrows.

Rules the actions enforce, whatever a screen offers:
- **Working a task is not signing it off.** Anyone who can work a task may move it forward,
  except out of an internal review (the step's reviewer, or someone who may assign the task)
  and out of client approval (whoever runs approvals for it). `canPassStage` and
  `moveBlockedBy` in `access.ts` decide; `moveTask`, `moveTasks` and `sendForApproval` refuse
  a move that would jump one. A review or client step nobody holds cannot be picked up by
  someone who only works the task.
- **Nobody grants what they do not hold.** `saveRole` and `setPersonRole` refuse a role that
  reaches beyond the actor's own (`reachesBeyond` in `permissions.ts`); the owner role is fixed.
  Inviting a person needs `people.manage`, and may put them in a role whose work the inviter
  does not do (HR adds a designer or an accountant: that is what HR is for). It may not put
  them in the owner role, or in a role that runs more of the workspace than the inviter's own
  (the Workspace permissions, managing people, salaries: `adminBeyond`), since a second
  login in such a role would be a way round every other wall.
- **Counts are the client's; rows follow task access.** `v.ledger` holds every task of the
  clients the viewer can see, cut down to counting fields where they may not open the task.
  `clientMonth` adds its books up from the ledger, so a designer and the founder read the same
  "delivered of planned"; its task lists hold only what the viewer may open, and `hidden`
  says how many more were counted. Never take a number from the length of a list of rows,
  and never list ledger rows.
- **Leave shows on attendance without showing the request.** `v.attendanceLeave` carries, for
  the people whose attendance the viewer may see, that a day is approved leave, which half and
  whether it is paid; the type and the reason stay with `leave.view`.
- **A link is typed by one person and clicked by another.** Every link an action stores goes
  through `isWebLink` (`@/lib/util`): full http or https addresses only.
- One board-visibility rule, `canSeeBoard(v, board)` in `@/data/select`, serves the sidebar,
  the route and the board pages.
- A favourite view shared with everyone is listed only for people who can open its page
  (`canOpen` in `shell/nav.ts`), so it is never a link to a refusal.
- **Attendance starts when the workspace says it does.** People were at work before the
  workspace existed. `settings.attendanceFrom` (Settings, Attendance and leave rules) is the
  first day that counts; `attendanceDays` in `@/data/select` treats every earlier day as
  outside the count, and the calendar says "Not counted". Empty counts from each person's
  joining date.
- **All boards is a kanban of lanes, one per board.** `/projects` opens as a kanban (`view=list`
  for the list, the same key the single-board page uses). Boards do not share stages, so each
  lane holds its own board's stages and a card moves only between those: a drop on another
  board's column is refused in words. The shared pieces are in `features/projects/kanban.tsx`.
  Dropped work has no stage and is on no kanban, so a link to it asks for the list
  (`state=dropped&view=list`).
- **The HR calendar is open to everyone and gives nothing away.** `/hr/calendar` shows
  holidays, company days, birthdays and leave, built by `calendarEntries` in
  `features/hr/calendarDays.ts` from the View alone. A birthday is a day and a month
  (`v.birthdays`, `MM-DD`): it comes from the date of birth where the record has one, else
  from `hr.birthday`, which holds no year. The year of birth stays in the record, behind
  `canSeeRecord`. A person sets their own birthday; `people.manage` sets anyone's
  (`updatePerson`). Leave on the calendar is who is away (`v.away`); the type shows only with
  `canSeeLeave`, and a request not yet decided only to those `v.leaveRequests` already gives it
  to. Company days (`companyDays`, the company's birthday and its other dates) are changed
  with `settings.hr`, like holidays, and never change a working day. The yearly arithmetic
  (29 February, how many years) is in `domain/calendar.ts`.
- **A retainer with no fee bills nothing.** `periodsDue` in `domain/billing.ts` returns no
  period for an amount of 0, so neither the billing job nor "Retainer invoices to draft"
  makes a ₹0 invoice. The screens say "Fee not set".

### Months and carry-over

- A task's `workMonth` is the month it was promised for and never changes.
- `clientMonth(v, clientId, month)` and `agencyMonth(v, month)` in `@/data/select` give the
  month's book (`planned = done + doneLate + inProgress + notStarted + dropped`), pace,
  extras, and `carriedIn`: earlier months' work that was still open when this month began,
  with what became of each (`cleared`, `dropped`, `still_open`).
- Carried-in work is always shown beside a month's own promise, never inside it.
- The books (`book`, `extrasBook`, `carry`, each line's `book`) count every task of the client;
  the lists beside them (`tasks`, `extras`, `carriedIn`) are the rows this person may open.
- Any screen with a month picker works for past, current and future months.

### Dates, money, text

- Calendar dates are `YYYY-MM-DD` strings in the tenant's timezone; moments are ISO UTC
  timestamps. Convert with `dateOfTs(ts, v.tz)` / `tsOf(date, 'HH:MM', v.tz)`. Format with
  the `fmt*` helpers in `@/lib/dates`; durations with `fmtDuration(minutes)`.
- Money: `fmtMoney(amount, currency)`; totals across currencies convert with
  `toBase(amount, currency, v.tenant.baseCurrency, v.tenant.fxRates)` and say so.
- Counts: `plural(3, 'lead')` is already `"3 leads"`. Do not put the number in front of it.
- Weeks start on Monday. Colour is never the only signal: a state always has words.
- Copy is plain and specific. Empty states say what the thing is and how to add one.

## Routes

| Area | Routes |
|---|---|
| Dashboard | `/dashboard`, `/dashboard/sales`, `/dashboard/delivery`, `/dashboard/team`, `/dashboard/attendance`, `/dashboard/clients` |
| Leads | `/leads`, `/leads/pipeline`, `/leads/follow-ups`, `/leads/quotations`, `/leads/quotations/:id` |
| Projects | `/projects`, `/projects/board/:slug`, `/projects/my-work`, `/projects/calendar`, `/projects/pr`, `/projects/shoots` |
| Clients | `/clients`, `/clients/:id`, `/clients/plans`, `/clients/approvals`, `/clients/invoices`, `/clients/invoices/:id`, `/clients/receipts` |
| HR | `/hr/people`, `/hr/people/:userId`, `/hr/attendance`, `/hr/leave`, `/hr/calendar`, `/hr/holidays`, `/hr/hiring`, `/hr/expenses` |
| Settings | `/settings/workspace`, `/settings/roles`, `/settings/boards`, `/settings/catalogue`, `/settings/leads`, `/settings/hr`, `/settings/audit` |
| Platform | `/platform` |
| Public (no sign-in) | `/a/:token` client approval, `/q/:token` quotation, `/apply/:tenantSlug/:openingSlug` job application |

- Filters, sort, tab and the chosen month live in the URL query string, so a view can be
  linked, saved as a favourite and restored. Use `useQuery()` from `@/shell/params`
  (`q.get('stage')`, `q.list('owner')`, `q.set({ stage: 'won' })`, `q.clear()`).
- The task drawer and the lead drawer are mounted once in the shell and open from any page
  with `?task=<id>` and `?lead=<id>`. To open one call `useOpenTask()` / `useOpenLead()`
  from `@/shell/drawers`; do not mount your own. `task` and `lead` are therefore reserved
  query keys: a page that needs to name a lead or a client in its own URL uses `leadId` /
  `clientId` (`/leads/quotations/new?leadId=…`, `/clients/invoices/new?clientId=…`).
- Lead list and pipeline parameters (`features/leads/filter.ts`): `stage`, `q`, `source`,
  `service`, `owner` (userIds, `me`, `none`), `score`, `preset` or `from`/`to` (created),
  `waiting=1`, `follow` (`none` | `overdue` | `today`), `archived=1`, `sort`. Several values
  are comma-separated. Follow-ups: `/leads/follow-ups/<overdue|today|tomorrow|week|month>`
  with `owner` and `type`.

### Who draws what

`src/app/routes.tsx` maps each path to one lazily loaded module. A module's default export
renders its own nested `<Routes>`, relative to where it is mounted.

| Path | Module (default export) |
|---|---|
| `/dashboard/*` | `features/dashboard` |
| `/leads`, `/leads/pipeline`, `/leads/follow-ups` | `features/leads` |
| `/leads/quotations/*`, `/q/:token` | `features/billing/Quotes`, `features/billing/PublicQuote` |
| `/projects`, `/projects/board/:slug`, `/projects/calendar` | `features/projects` |
| `/projects/my-work` | `features/work/MyWork` |
| `/projects/pr`, `/projects/shoots` | `features/desk/PrTracker`, `features/desk/Shoots` |
| `/clients`, `/clients/:id`, `/clients/plans`, `/clients/approvals`, `/a/:token` | `features/clients`, `features/clients/PublicApproval` |
| `/clients/invoices/*`, `/clients/receipts/*` | `features/billing/Invoices`, `features/billing/Receipts` |
| `/hr/people`, `/hr/attendance`, `/hr/leave`, `/hr/calendar`, `/hr/holidays` | `features/hr` |
| `/hr/hiring/*`, `/hr/expenses/*`, `/apply/:tenantSlug/:openingSlug` | `features/desk/Hiring`, `features/desk/Expenses`, `features/desk/PublicApply` |
| `/settings/*`, `/platform` | `features/settings`, `features/settings/Platform` |
| `?task=<id>`, `?lead=<id>` (drawers) | `features/projects/TaskDrawer`, `features/leads/LeadDrawer`: `({ id, onClose }: GlobalDrawerProps)` |

Shared across modules:

- `features/projects/NewTaskDialog` — `({ open, onOpenChange, defaults?, lockClient?, onCreated? })`.
- `widgets/AssigneePicker` — a person picker sorted by free time on the day, flagging leave
  and overload and who has worked for the client. `assignees(v, ctx)` gives the raw list.
- `shell/views` — `<SaveViewButton />` saves the page's filters as a favourite view. A list
  that wants its views counted in the sidebar exports `counters` from its `filter.ts`
  (`{ '/leads': (v, params, now) => number }`, no React in that file) and
  `src/app/counters.ts` gathers them.
- The shell refuses a path the person's role does not open (`shell/nav.ts`), so a page can
  assume its section's permission. It still hides each button and field the person may not
  use, and the action refuses regardless.

### Testing a screen

`src/test/app.tsx` renders the whole app in jsdom on the invented demo sample (see "Starting
data" below) with a pinned clock (Wednesday 2 December 2026, 11:30 in Kozhikode):

```tsx
// @vitest-environment jsdom
beforeAll(installDom); beforeEach(freshData); afterEach(closeApp);
it('a designer cannot see lead values', async () => {
  const { user, url } = await openApp('/projects/my-work', 'u_anjali');
  …
});
```

`tables()` reads the store, `currentView()` is what the signed-in person's screens see, and
`signInAs(userId)` changes seat. `src/shell/shell.test.tsx` is the example.

## Actions by module (`@/data/actions`)

Each returns a promise and rejects with a `RepoError` (`forbidden`, `not_found`,
`conflict`, `validation`) whose message is written for the person. Open the file for the
exact input types.

- **clients.ts** — `createClient` `updateClient` `archiveClient` · notes `addClientNote`
  `updateClientNote` `deleteClientNote` · files `addFileLink` `removeFileLink` · retainers
  `addRetainer` `updateRetainer` `renewRetainer` `pauseRetainer` `resumeRetainer`
  `removePause` `endRetainer` · plans `savePlan` (returns `{created, surplus}`),
  `createMonth`, `createMonthForAll`
- **leads.ts** — `leadPhoneTaken` (sync, for the duplicate check) `createLead` `updateLead`
  `setLeadOwner` `setLeadStage` (lost needs a reason) `logLeadActivity` `markLeadAnswered`
  `archiveLead` · follow-ups `addFollowUp` `completeFollowUp` `reopenFollowUp`
  `moveFollowUp` `deleteFollowUp` · `convertLead`
- **tasks.ts** — `createTask` `updateTask` `moveTask` (hands the work on) `moveTasks`
  `assignTask` `setHelpers` `setTaskDue` `scheduleStep` `applyBalance` `cancelTasks`
  `restoreTask` `addTaskComment` `deleteTaskComment` `logTime` `deleteTime` · approvals
  `sendForApproval` `recordApproval` · public `approvalByToken` `openApprovalLink`
  `decideApprovalByToken`
- **production.ts** — `saveShoot` `setShootStatus` `saveMediaContact` `archiveMediaContact`
- **hr.ts** — attendance `checkIn` `checkOut` `regulariseAttendance` `removeAttendance` ·
  leave `requestLeave` `decideLeave` `cancelLeave` `adjustLeave` `removeLeaveAdjustment` ·
  `saveHoliday` `removeHoliday` · company days `saveCompanyDay` `removeCompanyDay` · people `invitePerson` `updatePerson` `setPersonRole`
  `openWorkFor` (sync) `deactivatePerson` `reactivatePerson` `addPersonDocument`
  `removePersonDocument` · hiring `saveOpening` `setOpeningStatus` `addCandidate`
  `updateCandidate` `deleteCandidate` · public `openingBySlug` `applyToOpening` · expenses
  `submitExpense` `updateExpense` `deleteExpense` `decideExpense` `reimburseExpense`
- **money.ts** — quotations `createQuote` `updateQuote` `sendQuote` `decideQuote`
  `duplicateQuote` `deleteQuote` · public `quoteByToken` `openQuoteLink`
  `decideQuoteByToken` · invoices `createInvoice` `invoiceFromQuote` `updateInvoice`
  `approveInvoice` (numbers it) `cancelInvoice` `skipInvoice` `deleteInvoice`
  `draftRetainerInvoices` · receipts `recordReceipt` `allocateReceipt` `removeAllocation`
  `deleteReceipt`
- **settings.ts** — `updateWorkspace` `updateHrRules` · roles `saveRole` `deleteRole` ·
  boards `saveBoard` `archiveBoard` `reorderBoards` · stages `saveStage` `archiveStage`
  `reorderStages` · pipeline `saveLeadStage` `archiveLeadStage` `reorderLeadStages` · lists
  `saveOption` `archiveOption` `reorderOptions` · `saveService` `archiveService`
  `savePackage` `archivePackage` · `saveShift` `archiveShift` `saveLeaveType`
  `archiveLeaveType`
- **workspace.ts** — views `saveView` `deleteView` `reorderViews` · notifications
  `markNotificationRead` `markAllNotificationsRead` `clearReadNotifications` · platform
  `listTenants` (sync) `createTenant` `setTenantStatus`

## Shared calculations (`@/data/select`)

`clientMonth` `agencyMonth` `previewMonth` `retainerInfo` `currentRetainer` `taskInfo`
`capacityFor` `loadMap` `leadInfo` `invoiceInfo` `attendanceDays` `attendanceMonth`
`leaveBalances`. Domain functions used directly by screens include `proposeBalance`,
`loadTone`, `fitOf` (capacity), `pipelineFlow`, `cohortOf`, `inFollowTab`, `partOfDay`
(leads), `docTotals`, `periodMoney`, `outstanding`, `AGE_BUCKETS` (billing),
`rhythmLabel`, `planLoad` (plans), `nextStage`, `reworkStage`, `ROLE_LABEL` (tasks),
`coverOf` (leave), `STATUS_LABEL`, `summarize` (attendance).

## Multi-tenancy

Every row except `User` and `Tenant` carries `tenantId`. A write context is bound to one
tenant and cannot name another; the View is built from one tenant's rows. Each tenant has
its own brand colours (CSS variables set at sign-in), timezone, currencies, roles, boards,
stages, lists and rules. The platform console lists tenants with counts only: running the
platform gives no access to a tenant's work.

## When Supabase goes in

- `store.ts` is replaced by Postgres tables of the same shape (`types.ts` is the schema).
- `view.ts` becomes row-level security on `select`, one policy per table, written from the
  predicates in `access.ts`. The client loads the tables it needs and builds the same View.
- Each action becomes an RPC (or an RLS-guarded write) with the same checks.
- `jobs.ts` becomes scheduled functions; `clock.ts` becomes the server clock.
- Public links (`/a/:token`, `/q/:token`, `/apply/...`) become edge functions that take the
  token and return only what the page shows.

## Starting data

There are two data sets, and `src/data/boot.ts` picks one.

**What the app starts with: `src/data/reform`.** Reform Media's own workspace, built from two
documents Marketlube shared on 3 December 2026 (the team's job descriptions and the
client-wise monthly deliverables). It holds the 18 people the job descriptions name, an
owner's login called "Management" (the documents name nobody there), the 9 clients, and each
client's monthly plan. `team.ts` and `clients.ts` say at the top what is real and what was
left empty. Nothing is invented around them: there are no leads, quotations, invoices,
receipts, expenses, shoots, press features, candidates, leave or attendance, and no second
tenant. What the documents do not give is blank: phones, salaries, joining dates (set to
the first day of the leave year), fees (0, shown as "Fee not set"), contacts, account
managers, who does which deliverable and when in the month it is due. On the first start
the monthly job creates the month's tasks from the plans, unassigned and due by the month's
last working day. Two roles exist only in this workspace, "Operations manager" and "HR &
accounts" (`REFORM_ROLES`). `src/data/reform/reform.test.ts` holds all of this to account.

**What the tests run against: `src/data/seed`.** Two tenants around today's date, with three
months of history, every name in it invented. It is a fixture: the screens' tests need
late work, lapsed retainers, unpaid invoices and a second tenant to prove the rules. The
app loads it only when built with `VITE_SAMPLE=demo` (`DEMO_SAMPLE` in `boot.ts`); a test
run always gets it.

Every row either set writes is flagged `sample: true`. The store's `SCHEMA` number
(`store.ts`) is bumped whenever the starting data or the shape of a table changes, so a
browser holding an older snapshot drops it and starts again.

Demo tools (the account menu at the bottom of the sidebar, or `Ctrl+.`) can view the
workspace as any member, move the clock, and build the starting data again. The sign-in page
lists every person by role.
