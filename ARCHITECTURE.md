# Workspace app — how it is built

A multi-tenant internal tool for agencies: leads, projects, clients, HR, billing and dashboards.
Reform Media is the first tenant. The same frontend runs two ways: on an in-browser store
(every area, sign in as anyone, nothing leaves the browser), or built with
`VITE_BACKEND=supabase` on the Supabase database, where the Projects area is live and the
other areas wait for their tables. See "The database" below.

```
npm run dev         # http://localhost:4400, the in-browser store
npm run typecheck   # tsc, strict
npm run test        # vitest (the database's rules run in an in-process Postgres)
npm run build:live  # the database-backed build (into dist-live), with the project's own Supabase address
npm run preview:live  # serve that build at http://localhost:4403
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
  Run the checks from a copy outside iCloud instead: `scripts/mirror.sh` brings the copy up to date and
  prints where it is, so `cd "$(scripts/mirror.sh)" && node_modules/.bin/vitest run` (the same for `tsc`
  and `vite build --outDir …`). Edit only this folder: the copy is overwritten each time. Asking iCloud
  for the files back (`find . -path ./.nm.nosync -prune -o -type f -flags +dataless -exec brctl download {} \;`)
  works only while it is not evicting them again as fast.
- Sync activity can make the dev server reload again and again. For a steady look at the app use
  `npm run build && npm run preview` (port 4401).

The screen tests render the whole app, so the time limit per test is 30 seconds (`vite.config.ts`).

## Layout

```
src/lib/        dates, money, util. Pure. No React.
src/domain/     types.ts (every entity) and the rules: permissions, access, months, plans,
                tasks, capacity, attendance, leave, billing, leads. Pure, unit-tested.
src/data/       the data layer: store, session, clock, the role-filtered View, actions,
                jobs, seed. Nothing outside this folder touches the store.
src/data/remote/  the database-backed build: what is synced, the link between the store and
                Postgres, sign-in, and the Supabase client (the only file that imports it).
supabase/       the database itself: migrations (tables, the rules, `pull` and `push`).
src/ui/         the UI kit. See src/ui/API.md. Screens are built only from it.
src/shell/      sidebar, top bar, search, notifications, route guard, favourite views,
                the two global drawers, demo tools.
src/widgets/    pieces more than one module uses (the assignee picker).
src/features/   one folder per module; see "Who draws what" below.
src/app/        the root, the route table, the favourite-view counters.
src/test/       the harness for tests that drive the real app in jsdom, and `pg.ts`, a real
                Postgres in process with the migrations applied.
scripts/        with-env.sh (run a tool with this project's logins), workspace.mjs (the
                database's admin jobs), mirror.sh, deploy-vercel.sh.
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

What a person can do comes from three things, all changed in Settings → People and access:
- **Their role**, a preset: everyone in a role shares what it allows, and changing the role
  changes all of them (Settings → Roles).
- **Permissions of their own** (`Member.custom`), laid over the role for that person alone,
  higher or lower. Only the ones that differ from the role are kept (`customOver`), and
  changing the person's role clears them. Every check reads the two together: the session's
  `role` is already the effective one (`withCustom(role, member.custom)`), so `v.can` and
  `c.need` need nothing extra. For somebody else's seat use `c.accessOf(member)`, never
  `roles.find(member.roleId)` alone.
- **Their boards** (`Member.boardIds`). For a "team" reach, the boards a person is on are what
  their team's work means, so putting someone on a board is giving access.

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
  The same holds one permission at a time (`setPersonAccess`): a permission may be raised or
  lowered for someone only up to the level the actor holds, nobody changes their own, and an
  owner cannot be limited this way (give them another role). Who is on a board is changed by
  whoever manages people, or by someone who runs boards and can see that board's work.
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
- **Boards run across the top; All boards is one kanban by kind of stage.** `/projects` and
  `/projects/board/:slug` both start with `BoardTabs` (`features/projects/parts.tsx`): "All
  boards", then every live board the viewer sees, each a link that keeps the filters and shows
  what is still not done there and how much of it is late. Boards do not share stages, so All
  boards has one column per `StageKind` a live stage has (`KindColumns` in `kanban.tsx`,
  names in `KIND_NAME`), and each card says its board and its real stage. A card dropped on
  a column goes to its own board's first stage of that kind through the usual mover; the same
  kind does nothing, and a board with no such stage refuses in words. A board's own page keeps
  its own stages. `/projects?board=<live board>` redirects to `/projects/board/<slug>`.
  `view=list` reads either page as a list. Dropped work has no stage and is on no kanban, so
  a link to it asks for the list (`state=dropped&view=list`).
- **A task list's `state` is one of** `open, late, soon, waiting, done, dropped, carried,
  pending, unassigned` (`STATES` in `features/projects/filter.ts`). `soon` is not done, not
  in a scheduled stage, and due today or within `SOON_DAYS` (7). `pending` is carried in from
  an earlier month and still open; `carried` is everything carried in, whatever became of it.
  `QuickFilters` puts open, late, soon, pending and unassigned one click away over every list
  and board, with the rest under "More"; there is no State dropdown. `emptyWords` says why a
  state shows nothing.
- **A task list's `stage` is a kind of stage, not a stage** (`todo, active, review, client,
  scheduled, done`: `KIND_ORDER`). Boards name their stages differently, so the kind is what
  can be asked of every board at once; on one board it takes in each of that board's stages
  of the kind, and the Stage dropdown says which (`stageChoices` in `filter.ts`). It is a
  base filter like the client or the person (`matchesBase`), so the month's figures, the
  quick filters' counts and the board tabs are all counted inside it. Work the plans promise
  that is not a task yet is in no stage, so `notCreated` is empty under it. The list's Stage
  column sorts by kind first.
- **The top of a board page is three things.** `BoardTabs` (the boards as underlined tabs,
  with the Kanban/List switch at its end); `FilterPanel` (one card: the month and the filters
  on its first line; the quick filters, saving the view and the export on its second; and as
  its foot, on the kanban, `BoardHead`: the month in one line and the way to unowned work).
  The list view has no foot: `MonthSummary` stands under the panel instead. `TaskFilters` on
  its own is still the calendar's toolbar.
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
- **A work report is a day's time logs, plus what only a report has.** `WorkReport` (one per
  person and day) holds what was on no task (`other`), the remarks, and when it was handed in.
  The time on tasks is not copied into it: it is that person's `TimeLog`s for the day, the same
  entries a task's Time tab shows, so a task's hours and a report cannot disagree. `saveReport`
  writes both in one commit; `domain/reports.ts` adds a day up (`reportDay`, `reportDays`) and
  gathers days by week and month (`reportPeriods`). Everyone but the owner writes one
  (`filesReports` in `features/reports/lib.ts`); nobody writes or changes another person's, the
  owner included. A report that was handed in stays handed in; a later change to it, or to the
  day's time from a task, sets `changedAt`. A draft is its writer's alone.
- **Who reads whose reports is `time.view`** ("See logged time and work reports";
  `canSeeReports` in `access.ts`): one's own always; everyone's with the whole of it; at "team"
  the people who report to you or sit on one of your boards. A report is read whole, so the
  View hands over all the time of a person whose reports you read, also where it went on a
  task you cannot open: the entry is in `v.timeLogs`, the task is not in `v.tasks`, and a
  screen says "A task you cannot open" (`taskWords`). A person's own time is always theirs to
  see, whatever their role says. On the team list a day is "not handed in" when it has time or
  a draft and no report, or when the person was at work and has nothing at all (`expectedOn`);
  days are owed only from the first day anyone handed a report in.
- **A card shows who is on it.** `CardPeople` (`features/projects/parts.tsx`) draws whoever has
  the task now and then its helpers as initials (one letter for one name, two for a first and
  last name), and names them, and whoever holds its other stages, when pointed at. The list
  view says "with …" under the person.
- **The timer is a state of a time entry, not a record of its own.** `TimeLog.timer` is
  `running` since a moment or `paused`; absent, the entry is settled. Start (`startTimer`) puts
  an entry on the person's day, or picks up the one they already have for that task today, so
  a task has one line a day however often its timer is stopped and started; pause and stop
  settle the stretch counted into `minutes`. While it runs, `minutes` hold only what was
  settled before: every screen that shows time reads it through `liveMinutes` / `liveSeconds`
  (`domain/timer.ts`), and `reportDays` counts it when given `now`. So the task's Time tab, the
  day's report and the timer cannot disagree, and what a person corrects in their report is
  the timer's own time. The rules: one timer runs at a time (starting another pauses the
  first); it is for whoever has the task now and the people helping on it, the people the card
  shows (`mayRunTimer`), while pause and stop are always open to whoever's timer it is; a move
  after which the task is no longer the mover's to time closes their own timer on it
  (`closeTimerAfterMove`), and nobody else's; a stop under a minute with nothing written keeps
  nothing. A timer belongs to its entry's day: one left running overnight counts to that day's
  end and no further, reads as `left` (`timerState`), and is closed by the next timer the
  person starts or by saving that day's report at the time they say it took. A day is not
  handed in while a timer on it is still counting, and a running line's time is not typed
  over (`saveReport`). `widgets/TaskTimer.tsx` draws it everywhere from the same entry
  (`timersOf`): the foot of a kanban card, a row of My work, the Time tab, a line of today's
  report, the top bar while one runs, and, for whoever is handed that person's time, a pill on
  the card saying it is being timed now.
- **Time has a length, and may also say when.** `minutes` is the figure everything adds up
  (a task's hours, a report's total, capacity, a client's hours) and stays the only one.
  `TimeLog.spans` and `OtherWork.spans` (`Span { from, to }`, times of day in the workspace's
  timezone; `domain/spans.ts`) say when in the day the work was done, and are never added up
  in place of `minutes`: an hour and a quarter of work inside an hour and a half is a real
  thing to report. They come from three places. Time logged "from – to" (`logTime` with `from`
  and `to`, in the Log time dialog and a task's Time tab through `widgets/TimeEntry`) is as
  long as its stretch unless a length is given, and cannot end later than now. The timer
  writes a stretch each time it is paused or stopped (`settle`), merging ones that touch; a
  timer left overnight ends at `DAY_END`, or, closed in the day's report, as long after its
  start as the time it was given. And the report's writer has From and To on every line:
  typing them sets the time spent to the stretch's length, which can still be corrected, and
  a line the timer worked in several stretches lists them until its times are typed over as
  one (`saveReport`: `spans` left out keeps the entry's, given replaces them, `[]` removes
  them). Work done in two sittings is two lines on the same task: a task already on the day
  stays in the writer's picker, last, to be added again (`taskChoices`). Read back, a day is laid out by the clock (`dayClock` in `domain/reports.ts`: each
  stretch a stamp in the order it happened, a running timer open-ended, and what has a length
  and no time of day counted apart as `loose`), above the same day added up entry by entry.
  The database checks whose a time entry is and not its shape, so stretches needed no
  migration.
- **My dashboard is home for the people who do the work.** `/dashboard/me` (`features/dashboard/Mine.tsx`,
  counted by `myDash` in `mineCalc.ts`) is for anyone whose role opens tasks except the owner
  (`seesMyDashboard`): first what is in their own hands (their turn, helping, or moved on by them to a
  stage nobody is on yet, which `leftWith` in `domain/tasks.ts` answers: `inMyHands`),
  then every other open task they may open ("my team's work", which their boards and role
  already decide), then two cards switched together by one control (`?of=team`): what is
  overdue, and the month's deliverables by client, read as their own (the deliverables they
  are on) or their team's (each client's whole month, from `agencyMonth`). `homeFor` lands a
  person there, unless they have another dashboard and no work in hand and are not a team
  lead: someone who looks after everybody's work lands on the dashboard about everyone's.
- **Today's check-in is in the sidebar,** above the person's name (`shell/CheckIn.tsx`), on every
  page. It writes through `checkIn` / `checkOut`, as the Attendance page does.
- **A person asks for their own attendance to be corrected; someone else answers.** Nobody
  corrects their own day but the owner. `requestCorrection` makes a `Correction` (the day, the
  times it should have, what happened), one waiting per day; whoever holds `attendance.manage`
  and sees that person's attendance approves it (`decideCorrection`), which writes those
  times onto the day through the same code as `regulariseAttendance` with the old times kept,
  or declines it with a reason. A request is read by its own person and by whoever corrects
  attendance (`v.corrections`). On screen: the day's dialog, "Ask for a correction" on a
  person's own Attendance page, and the Corrections tab (`?view=requests`) for whoever answers.
- **Payroll is worked out, never stored.** `payLine` (`domain/payroll.ts`): the monthly salary
  for the calendar days of the month the person was employed, less the days of pay attendance
  says were lost (`summarize`'s `lop`: absences, half days, unpaid leave, the late-mark rule),
  a day being the salary over the month's calendar days. Days before `attendanceFrom` are
  never held against anyone. `/hr/payroll` needs `people.salary` and all of `attendance.view`;
  setting a salary there is `updatePerson`, so it needs `people.manage` as well.
- **Assets are kept by whoever manages people** (`people.manage`): what the company owns, who
  has each thing and since when, what it cost, and its bill as a link (`saveAsset`,
  `removeAsset`, `/hr/assets`). Nobody else is handed the list, the holder included.
- **The Work dashboard counts from the task lists' own readings.** `workDash` in
  `features/dashboard/workCalc.ts`: each open task is in one stage kind and on one row, the row
  of whoever's turn it is (`holderOf`; scheduled and finished work goes to whoever made it),
  by person and by role; overdue, due soon and unowned are the lists' `late`, `soon` and
  `unassigned`; each client's month is `agencyMonth`'s book. It opens for anyone holding one of
  the three dashboards about work (`seesWorkDashboard` in `shell/nav.ts`).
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
- **A plan, month by month.** A client's deliverables are `PlanVersion`s, one per month that
  was given a plan of its own. `planFor(versions, month)` in `@/domain/plans` is the only way
  to ask what a month owes: the latest version that starts on or before it, holding the
  lines that month owes. A line with `once` is owed in the version's own month and in no
  other (`linesIn`), and is owed whole in a part month; every other line is owed each month
  until a later version replaces it. Never read `version.lines` of a stored version to decide
  what a month owes: go through `planFor`.
- A month's tasks are on the boards from its first day (the monthly run), or sooner when
  someone creates them ahead (`createMonth`, up to two months out, from the Plan tab after
  saving or from the month's Deliverables tab). `savePlan` for this month, or for a month
  whose tasks are already on the boards, adds what is missing at once and reports what is
  now beyond the plan; for any other month it changes nothing on the boards.
- The Plan tab (`features/clients/PlanTab.tsx`) plans one month at a time, named in the
  address (`?tab=plan&month=YYYY-MM`, shared with the Deliverables tab). With no month in the
  address it opens on `planStartMonth`: this month when a plan is in force, otherwise the
  month the plan or the retainer starts, so a client who begins next month is planned from
  next month. A month that has passed is not offered.
- Finished work is listed whole on the Deliverables tab ("Everything done for …": the plan's
  and the extras', with who did each), counted from `book.delivered` and
  `extrasBook.delivered`. Extras are never added into the plan's six figures.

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
| Dashboard | `/dashboard/me`, `/dashboard`, `/dashboard/sales`, `/dashboard/delivery`, `/dashboard/team`, `/dashboard/attendance`, `/dashboard/clients`, `/dashboard/work` |
| Leads | `/leads`, `/leads/pipeline`, `/leads/follow-ups`, `/leads/quotations`, `/leads/quotations/:id` |
| Projects | `/projects`, `/projects/board/:slug`, `/projects/my-work`, `/projects/reports`, `/projects/calendar`, `/projects/pr`, `/projects/shoots` |
| Clients | `/clients`, `/clients/:id`, `/clients/plans`, `/clients/approvals`, `/clients/invoices`, `/clients/invoices/:id`, `/clients/receipts` |
| HR | `/hr/people`, `/hr/people/:userId`, `/hr/attendance`, `/hr/leave`, `/hr/payroll`, `/hr/assets`, `/hr/calendar`, `/hr/holidays`, `/hr/hiring`, `/hr/expenses` |
| Settings | `/settings/workspace`, `/settings/people`, `/settings/roles`, `/settings/boards`, `/settings/catalogue`, `/settings/leads`, `/settings/hr`, `/settings/audit` |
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
| `/projects/reports` | `features/reports` (the day's report, my reports, team reports) |
| `/projects/pr`, `/projects/shoots` | `features/desk/PrTracker`, `features/desk/Shoots` |
| `/clients`, `/clients/:id`, `/clients/plans`, `/clients/approvals`, `/a/:token` | `features/clients`, `features/clients/PublicApproval` |
| `/clients/invoices/*`, `/clients/receipts/*` | `features/billing/Invoices`, `features/billing/Receipts` |
| `/hr/people`, `/hr/attendance`, `/hr/leave`, `/hr/payroll`, `/hr/assets`, `/hr/calendar`, `/hr/holidays` | `features/hr` |
| `/hr/hiring/*`, `/hr/expenses/*`, `/apply/:tenantSlug/:openingSlug` | `features/desk/Hiring`, `features/desk/Expenses`, `features/desk/PublicApply` |
| `/settings/*`, `/platform` | `features/settings`, `features/settings/Platform` |
| `?task=<id>`, `?lead=<id>` (drawers) | `features/projects/TaskDrawer`, `features/leads/LeadDrawer`: `({ id, onClose }: GlobalDrawerProps)` |

Shared across modules:

- `features/projects/NewTaskDialog` — `({ open, onOpenChange, defaults?, lockClient?, onCreated? })`.
- `widgets/AssigneePicker` — a person picker sorted by free time on the day, flagging leave
  and overload and who has worked for the client. `assignees(v, ctx)` gives the raw list.
- `widgets/TaskTimer` — the timer on a task: `CardTimer`, `RowTimer`, `TimerPanel`, the bare
  `TimerButtons` with `useTaskTimer(task, entry?)`, `Ticking` (a running entry's clock),
  `WorkingNow` (someone else is timing this) and `LeftTimerNotice`. `timersFor(v)` is every
  timer the viewer needs to know of, worked out once per view.
- `widgets/TimeEntry` — how long, or from when to when: `useTimeEntry()` holds the choice and
  gives `value` (`{ minutes }` or `{ from, to }`, null while it is not sayable) for `logTime`;
  `<TimeEntrySwitch t />` and `<TimeEntryFields t tried />` draw it.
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
  `removePause` `endRetainer` · plans `savePlan` (returns `{version, created, surplus,
  onBoards, later}`: `later` are the months after it that keep a plan of their own),
  `createMonth`, `createMonthForAll`
- **leads.ts** — `leadPhoneTaken` (sync, for the duplicate check) `createLead` `updateLead`
  `setLeadOwner` `setLeadStage` (lost needs a reason) `logLeadActivity` `markLeadAnswered`
  `archiveLead` · follow-ups `addFollowUp` `completeFollowUp` `reopenFollowUp`
  `moveFollowUp` `deleteFollowUp` · `convertLead`
- **tasks.ts** — `createTask` `updateTask` `moveTask` (hands the work on) `moveTasks`
  `assignTask` `setHelpers` `setTaskDue` `scheduleStep` `applyBalance` `cancelTasks`
  `restoreTask` `addTaskComment` `deleteTaskComment` `logTime(taskId, { date, minutes? | from?, to?, note? })`
  `deleteTime` · approvals
  `sendForApproval` `recordApproval` · public `approvalByToken` `openApprovalLink`
  `decideApprovalByToken`
- **reports.ts** — `saveReport(date, { lines, other, remarks }, { submit })`: a day's work report, as a
  draft or handed in. The lines are the whole of the day's time on tasks
- **timer.ts** — `startTimer(taskId)` `pauseTimer(logId)` `stopTimer(logId)` (null when under a
  minute was counted and nothing kept)
- **production.ts** — `saveShoot` `setShootStatus` `saveMediaContact` `archiveMediaContact`
- **hr.ts** — attendance `checkIn` `checkOut` `regulariseAttendance` `removeAttendance` · corrections
  `requestCorrection` `decideCorrection` `cancelCorrection` ·
  leave `requestLeave` `decideLeave` `cancelLeave` `adjustLeave` `removeLeaveAdjustment` ·
  `saveHoliday` `removeHoliday` · company days `saveCompanyDay` `removeCompanyDay` · people `invitePerson` `updatePerson`
  `invitationHolds` (sync: what already names an invited person) `withdrawInvite` (only an
  invitation nothing names; anyone else is deactivated)
  `openWorkFor` (sync) `deactivatePerson` `reactivatePerson` `addPersonDocument`
  `removePersonDocument` · hiring `saveOpening` `setOpeningStatus` `addCandidate`
  `updateCandidate` `deleteCandidate` · public `openingBySlug` `applyToOpening` · expenses
  `submitExpense` `updateExpense` `deleteExpense` `decideExpense` `reimburseExpense`
- **assets.ts** — `saveAsset` `removeAsset`
- **access.ts** — `setPersonAccess` (role, permissions of their own and boards in one step:
  all of it is saved or none) `setPersonRole` `setBoardPeople` (the whole list of who is on
  a board)
- **money.ts** — quotations `createQuote` `updateQuote` `sendQuote` `decideQuote`
  `duplicateQuote` `deleteQuote` · public `quoteByToken` `openQuoteLink`
  `decideQuoteByToken` · invoices `createInvoice` `invoiceFromQuote` `updateInvoice`
  `approveInvoice` (numbers it) `cancelInvoice` `skipInvoice` `deleteInvoice`
  `draftRetainerInvoices` · receipts `recordReceipt` `allocateReceipt` `removeAllocation`
  `deleteReceipt`
- **settings.ts** — `updateWorkspace` `updateHrRules` · roles `saveRole` `deleteRole` ·
  boards `saveBoard` `archiveBoard` `boardUsageFor` (sync: what a board holds, for the
  checks shown before archiving or deleting) `deleteBoard` (only a board that has never held
  a task, a plan line or a package line; otherwise archive) `reorderBoards` · stages `saveStage` `archiveStage`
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

## The database

Where it stands (5 December 2026): the Projects area, and the clients with their retainers
and deliverable plans, run on Reform's Supabase project (Mumbai; its ref and address are in
`.env.local`). The schema is applied, Reform Media is in it as the one tenant (owner Ramshina
Mahmood, 19 people, 9 clients and their plans, the month's tasks, 13 favourite views), and
each person has a sign-in. The other areas (leads, invoices and receipts, the clients' own
approval links, a client's notes, HR, dashboards) are not in the database yet; in the
database-backed build they are left out of the navigation and a link to one says "not
switched on yet". Live since 7 December 2026: the daily work reports (migration
`20261206010000_work_reports.sql`, applied that day before the code was pushed, since the app
saves reports to a table the database must already have) and the Work dashboard, which needed
no migration. A later migration goes out the same way: `scripts/with-env.sh supabase db push`
first, then the push. Live since 24 December 2026 (commit ae2375f): HR in the database
(attendance, corrections, leave, payroll, assets; migration `20261224000000_hr.sql`), My
dashboard and the check-in in the sidebar. Vercel at first refused to build that commit:
every deployment of `reformtool-qxml` failed at once with "Resource provisioning failed",
because the Supabase database connected from Vercel's side on 5 December
(`supabase-rose-brush`, which the app never reads) had been suspended. Its connection to the
project was removed that day, which took the integration's own environment variables with it
and left the two the app reads; the commit was then deployed again. A deployment that fails
in under a second with no build output is Vercel declining to build, not the code. A workspace that was in the database before HR also needed its leave
types and the first day attendance counts from, so nobody reads as absent, and loses pay,
for the days before anyone could check in: `20261224010000_hr_start.sql` gave Reform Media
both that day (5 leave types; attendance from 24 December, where it had been 5 December).
`workspace.mjs start-hr <YYYY-MM-DD>` does the same by hand. Live since 11 December 2026: the
timer on tasks (migration
`20261211000000_own_time_entries.sql`, applied that day before the code was pushed: without
it someone taken off a task while their timer runs could not stop it).

**Two builds, one codebase.** `isRemote()` (`data/remote/config.ts`) is true only in a build
made with `VITE_BACKEND=supabase` (`npm run build:live`). `isLive(path)` says whether a page
works from the database: `/dashboard/me`, `/dashboard/work`, `/projects/**` (work reports
included), `/clients/**` except its invoices, receipts and approvals, HR's attendance, leave,
payroll, people, assets, calendar and holidays (not expenses or hiring), and Settings'
workspace, people, roles, boards, attendance-and-leave rules and audit pages. A page that is
live can still hold a part that is not (a client's Notes and Billing tabs, the billing
fields of the client form): those ask `isLive('/clients/invoices')` and stay away. `visibleNav`, `canOpen`, the settings list and the search all ask it. The demo
tools, "view as", the moved clock, the check-in button and the public links' pages belong to
the in-browser build only. Tests always run the in-browser build unless they call
`setRemoteForTests(true)`.

**The build Vercel makes.** A Vercel project connected to this repository builds every push
to `main`. That build is the database-backed one when the Vercel project has the workspace's
two public Supabase values under the names the app reads, `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY` (the same values as in `.env.local`); `vite.hosted.ts` (run
by `vite.config.ts`) then sets `VITE_BACKEND=supabase`, on Vercel's own builds only (`VERCEL`
is set there). Without the two values the build is the in-browser one, and `VITE_BACKEND=mock`
keeps it so. What Supabase's Vercel integration fills in (`NEXT_PUBLIC_SUPABASE_URL` and the
rest) is deliberately not read: connected from Vercel's side it makes a new, empty database,
and following it gave a sign-in page nobody could get through (5 December 2026).
`scripts/deploy-vercel.sh` builds on this machine and uploads the files, so it is unaffected.

**The shape.** The screens, the View and the actions are unchanged: they still read and write
the in-memory store. With a database behind it the store is filled from Postgres and every
commit is sent on.

- `supabase/migrations/…_workspace.sql` is the whole backend. Tables live in schema `app`,
  which the API does not expose, one per entity, each row the app's own row as `data jsonb`
  (`types.ts` is still the schema) with `tenant_id`, `rev`, `seq` and `updated_at` beside it.
  Row-level security is on with no policy at all, so nothing reads or writes a table
  directly. A few generated columns exist for the database's own checks: a seat's role must
  exist, a task's board and stage must exist, and one planned task per client, plan line,
  month and number (`tasks_plan_unit`), so two browsers creating the same month cannot both
  win.
- The API is two functions, callable only by someone signed in. `pull(since)` answers with
  the caller's id and every row they may see (or what changed since, and what is gone).
  `push(changes)` saves a set of rows, all or none. Both decide from `auth.uid()` alone: the
  person is whoever the sign-in belongs to (`app.users.auth_id`, written only by
  `scripts/workspace.mjs` and by `set_sign_in` below: Supabase will make an account for any
  email anyone asks for, and such an account is nobody until it is tied to a person on
  purpose), their permissions are their
  role with their own laid over it (`app.ctx`), and nothing the browser says about who it is
  counts. The read rules are the SQL twins of `view.ts` and `domain/access.ts`
  (`app.see_task`, `app.see_client`, `app.mask_member`, …; the list per table is
  `app.sync_tables`). The write rules are the walls (`app.may_write`): the tenant, the
  permission each table needs, nobody raising their own access or a role beyond their own,
  the owner role's protection, history that cannot be rewritten, and fields a person could
  not see being kept as they were (`app.keep_hidden`). The finer rules of each action (what
  a move needs, who a stage belongs to) still run in the app's actions before the change is
  sent. A refusal comes back as the sentence for the person with its kind
  (`forbidden | conflict | validation | not_found`), and becomes the same `RepoError` the
  actions throw.
- `…_work_reports.sql` adds the daily work reports: the `work_reports` table (one report per
  person and day, by a unique index), `app.reads_reports_of` and `app.see_report` (the twins of
  `canSeeReports` and the View's rule), `app.see_time` again (a person's own time is always
  theirs, and the whole day of anyone whose reports the caller reads comes with it), and
  `app.may_write` again with the rule for a report: only its writer, it stays with its day, and
  once handed in it is neither taken back nor removed. A migration that changes `may_write`
  restates the whole function.
- `…_hr.sql` puts HR in the database: `attendance`, `corrections`, `leave_requests`,
  `leave_adjustments`, `leave_types` and `assets`. Read rules are the twins of
  `canSeeAttendance`, `canSeeLeave` and `canDecideLeave` (`app.see_attendance`,
  `app.see_leave`, `app.decide_leave`). Two things reach people who may not read a row whole,
  because the View works them out from every row: an approved leave request goes to everyone
  else as its dates alone (`app.mask_leave`: no reason, and its type only for someone who sees
  that person's attendance), which is what `v.away` is made of; and a record that is blanked
  still carries the birthday's day and month (`app.blank_hr`). The write rules: a person
  checks themselves in and out and changes nothing else about the day
  (`app.may_write_attendance`); **the times of a check-in and a check-out are held to the
  database's clock** (`app.clock()`, within ten minutes), and a check-in is for the day that
  moment falls on in the workspace's timezone, so a wrong or wound-back computer clock is
  refused in words; a day is corrected only by someone else who holds `attendance.manage`;
  nobody decides their own leave or answers their own correction, and what was asked for
  cannot be rewritten by whoever answers; leave types go with `settings.hr`; adjustments and
  assets with `people.manage`. One mark per person and day, and one waiting correction per
  person and day, are unique indexes. `app.clock_override` is an always-empty table the tests
  use to tell the database what time it is on their pinned day (`setDbClock` in `test/pg.ts`).
- `…_hr_start.sql` is HR's first day in a workspace that was already here: the leave types the
  app starts every workspace with, where there are none, and attendance counted from the day
  it runs. It does nothing on an empty database, and says what it did.
- `…_own_time_entries.sql` makes a person's time entries their own, which the timer needs: an
  entry is changed only by the person whose time it is (before, anyone on the task could take
  one over by writing their name on it); an entry that stays on its task is its person's to
  change, also after they have left the task, so a timer can always be stopped and logged time
  corrected; putting time on a task, new or moved there, still takes being on it. The timer
  itself needs no column: it is a field of the entry's own row.
- `data/remote/sync.ts` is the link. `start(transport)` loads the person's rows into the
  store; from then on each commit's added, changed and removed rows go to `push` in order,
  one at a time. The screen changes at once and `act()` waits for the database, so "Saved"
  means saved. If the database refuses, the store is put back to what the database holds and
  the action fails with its reason. Every row carries a revision: a change made from a stale
  copy is refused, never merged. Other people's changes arrive by asking again every 20
  seconds and when the window is looked at, and everything afresh every 10 minutes.
- `data/remote/live.ts` is arriving, signing in and signing out. Who the person is comes
  from `pull`, never from what the browser remembers. Signing out empties the store. The
  only system job that runs is the monthly run, and only for someone who plans for the whole
  agency (`mayRunMonth`), since it needs every plan and every task to be right.
- `data/remote/supabase.ts` is the only file that imports the Supabase library, loaded by
  the database-backed build alone. Sign-in is email and password (`shell/SignInLive.tsx`);
  nobody signs up, and a person changes their own password from the menu under their name.
- **Sign-ins are looked after by the owner, in the app** (migration
  `20261206000000_sign_ins_from_people.sql`, `features/settings/SignIn.tsx`). Two more
  functions, for an owner only: `sign_ins(t)` says who in the workspace has a sign-in and who
  has had a password set (never the password), and `set_sign_in(t, person, password)` sets a
  person's password, making their sign-in first if they have none, written the way
  Supabase's admin tool writes one. It is owner-only because setting someone's password is
  signing in as them; it refuses a person who also sits in another workspace, someone who has
  left, and an address somebody else signs in with, and it signs the person out everywhere
  when their password is replaced. The password goes from the dialog to that function and is
  kept nowhere else; `notePasswordSet` writes only that it happened. Nobody but a person
  types a password: not a script by itself, not an assistant.

**Tenancy.** Every table but `tenants` and `users` is keyed by `(tenant_id, id)`, and both
functions work out the caller's seat per tenant. A person in two workspaces is handed both
and the View shows one at a time, as before. Today there is one tenant, Reform Media. The
platform's own login and console are not in the database; a tenant-admin profile is for later.

**Running it, and its admin jobs.** Everything goes through the runner, so it uses this
project's Supabase login and never a machine-wide one:

```
scripts/with-env.sh supabase migration list
scripts/with-env.sh supabase db push                       # apply new migrations
scripts/with-env.sh node scripts/workspace.mjs seed        # first time: Reform's rows, and a sign-in each
scripts/with-env.sh node scripts/workspace.mjs people      # who can sign in, and with which email
scripts/with-env.sh node scripts/workspace.mjs password <email>   # set someone's password (typed at a hidden prompt)
scripts/with-env.sh node scripts/workspace.mjs email <from> <to>  # change someone's sign-in email
scripts/with-env.sh node scripts/workspace.mjs check       # the rules, tested on the real database
scripts/with-env.sh node scripts/workspace.mjs start-hr <YYYY-MM-DD>   # the leave types if there are none, and the day attendance counts from
```

`seed` does nothing to a database that already holds a workspace, and makes a sign-in for
anyone who lacks one. Sign-ins are made with no password: the owner sets each person's from
Settings → People (Manage, then Set password), which also makes the sign-in of someone added
since; `password` here does the same from a terminal.
The emails are `<name>@reformmedia.co`, set by the founder on 6 December 2026 (before that,
placeholders at `reformmedia.example`); `email` changes one person's. `check` signs in as every person (through the project's admin key, with
no password), compares what the database hands each of them with what the app's own rules
would show (`compare` in `data/remote/starting.ts`), tries the writes that must be refused,
saves one comment and removes it, and checks the sign-in functions without setting anyone's
password: who is told and who is refused, and that a sign-in made by the database's own
statements (run for a made-up address, with a password generated inside the database) is one
Supabase accepts. It leaves nothing behind.

**Testing.** `src/test/pg.ts` opens a real Postgres in process (PGlite) with the migrations
applied and the two things Supabase provides stood in for (the roles and `auth.uid()`).
`as(db, userId)` is a transport that runs each call as that person, exactly as a request
through the API does. `data/remote/sync.test.ts` proves that every sample person in both
tenants is handed exactly the View the in-browser store builds for them, and that the walls
hold, and walks a new client from its work period and deliverables to the month's tasks on
their boards; and writes a day's report, reads it as its writer, the owner, a lead and a stranger, and tries
every forged change to one; and checks a person in and out against the database's clock, forges every other change
to a day, asks for a correction and has it answered, asks for leave and reads it as the dates alone from another desk,
and keeps the assets from everyone but who manages people; and runs a timer through start, pause and stop, tries to take over someone's
entry, and stops a timer after its owner was taken off the task; `signins.test.ts` covers the owner's sign-in functions with real password
hashing; `live.test.ts` covers arriving, sign-in, sign-out, the monthly run and the navigation;
`starting.test.ts` loads Reform's real rows the way `seed` does; `supabase.test.ts` runs the
real Supabase library against a stood-in network; `shell/signin-live.test.tsx` walks the
database-backed app's front door on screen (the sign-in form, what a person lands on, signing
out), with `setBackendForTests` in `data/boot.ts` putting a stand-in where Supabase goes. A rule changed in `view.ts` or `access.ts`
must be changed in the migration too (a new migration file), and the first of those tests
fails until it is.

**Not connected yet, in the database-backed build.**

- The pages a client or a candidate opens from a link (`/a/:token`, `/q/:token`,
  `/apply/...`): they need functions that take the token and return only what the page shows.
  The task drawer says so instead of offering the client's link.
- Inviting by email. A person added in Settings exists at once, and the owner sets their
  first password there and tells them; nothing is emailed. Adding someone who already has a seat in
  another tenant by the same email is refused (the browser cannot see the other tenant's
  people); that needs a server-side "find or create".
- Leads, money and the older dashboards, and with them the other system jobs (retainer
  invoices, renewal and lead reminders). Of Clients: invoices, receipts, the approvals page
  and a client's notes. Of HR: expenses and hiring. `clock.ts` is still the browser's clock for
  the times written on rows; a check-in and a check-out are the exception, held to the
  database's own.
- Live updates are by asking every 20 seconds, not pushed.

## Starting data

There are two data sets, and `src/data/boot.ts` picks one.

**What the app starts with: `src/data/reform`.** Reform Media's own workspace, built from two
documents Marketlube shared on 3 December 2026 (the team's job descriptions and the
client-wise monthly deliverables). It holds the 18 people the job descriptions name,
the founder's login, Ramshina Mahmood (id `u_management`; the documents name nobody there, the
founder gave the name on 5 December 2026), 13 favourite views shared with everyone (Overdue,
Coming up, Still not done, Pending from last month, and one per client), the 9 clients, and each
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
