-- HR in the database: attendance, requests to correct it, leave, and assets.
--
-- The rules mirror src/domain/access.ts (canSeeAttendance, canSeeLeave, canDecideLeave) and
-- src/data/view.ts:
--   * attendance is read by its own person, and as far as `attendance.view` reaches (the people
--     who report to the caller at "team", everyone at "all");
--   * a person checks themselves in and out, and nothing else: the mark is theirs, for today,
--     at the moment it is saved by THIS clock and not their computer's; a day is put right
--     afterwards only by someone else who corrects attendance (`attendance.manage`), or by a
--     request to them (`corrections`) that they approve;
--   * leave is read as far as `leave.view` reaches and by whoever may decide it. That a person
--     is away on a day is open to the workspace, as it is in an office: an approved request
--     reaches everyone else with its dates and nothing more (no reason, and its type only for
--     someone who sees that person's attendance, who has to know whether the day is paid);
--   * nobody decides their own leave or their own correction;
--   * leave types are part of the HR rules; leave adjustments and assets are kept by whoever
--     manages people, and nobody else is handed the assets;
--   * a birthday's day and month are open to the workspace, the year is not.

do $$
declare n text;
begin
  foreach n in array array['attendance', 'corrections', 'leave_requests', 'leave_adjustments', 'leave_types', 'assets'] loop
    execute format(
      'create table app.%I (
         tenant_id text not null references app.tenants (id),
         id text not null,
         data jsonb not null,
         rev integer not null default 1,
         seq bigint generated always as identity,
         updated_at timestamptz not null default clock_timestamp(),
         updated_by text,
         primary key (tenant_id, id),
         constraint %I check (data->>''id'' = id and data->>''tenantId'' = tenant_id)
       )', n, n || '_doc');
    execute format('create index %I on app.%I (tenant_id, updated_at)', n || '_changed', n);
    execute format('alter table app.%I enable row level security', n);
    execute format('create trigger touch before update on app.%I for each row execute function app.touch()', n);
    execute format('create trigger note_gone after delete on app.%I for each row execute function app.note_gone()', n);
  end loop;
end $$;

alter table app.attendance add column user_id text generated always as (data->>'userId') stored;
alter table app.attendance add column day text generated always as (data->>'date') stored;
-- One mark per person and day: two windows cannot both check the same person in.
create unique index attendance_day on app.attendance (tenant_id, user_id, day);
-- One request waits per person and day.
create unique index corrections_waiting on app.corrections (tenant_id, (data->>'userId'), (data->>'date')) where data->>'status' = 'pending';
create index corrections_user on app.corrections (tenant_id, (data->>'userId'));
create index leave_requests_user on app.leave_requests (tenant_id, (data->>'userId'));
create index leave_adjustments_user on app.leave_adjustments (tenant_id, (data->>'userId'));

-- ============================================================ the clock
-- A check-in is stamped by the browser and held to this clock. The table is always empty: it is
-- there so the tests, which run on a pinned date, can say what time it is. Nobody but the
-- database's owner can write to it.

create table app.clock_override (at timestamptz not null);
alter table app.clock_override enable row level security;

create function app.clock() returns timestamptz
language sql stable set search_path = '' as $$
  select coalesce((select o.at from app.clock_override o limit 1), clock_timestamp())
$$;

-- ============================================================ who reads whose

create function app.person_in(c jsonb, uid text, lv text) returns boolean
language sql immutable set search_path = '' as $$
  select case lv
    when 'all' then true
    when 'none' then false
    else uid = c->>'me' or (lv = 'team' and (c->'reports') ? uid)
  end
$$;

create function app.see_attendance(c jsonb, uid text) returns boolean
language sql immutable set search_path = '' as $$
  select app.person_in(c, uid, app.lv(c, 'attendance.view'))
$$;

create function app.see_leave(c jsonb, uid text) returns boolean
language sql immutable set search_path = '' as $$
  select app.person_in(c, uid, app.lv(c, 'leave.view'))
$$;

-- Nobody decides their own leave.
create function app.decide_leave(c jsonb, uid text) returns boolean
language sql immutable set search_path = '' as $$
  select uid is distinct from c->>'me'
     and (app.lv(c, 'leave.approve') = 'all' or (app.lv(c, 'leave.approve') = 'team' and (c->'reports') ? uid))
$$;

-- Someone else's approved leave, for a person who may not read it: when, and nothing of why.
create function app.mask_leave(c jsonb, d jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when app.see_leave(c, d->>'userId') or app.decide_leave(c, d->>'userId') then d
    else jsonb_build_object('id', d->'id', 'tenantId', d->'tenantId', 'userId', d->'userId',
      'typeId', case when app.see_attendance(c, d->>'userId') then d->'typeId' else '""'::jsonb end,
      'from', d->'from', 'to', d->'to', 'half', d->'half', 'reason', '', 'status', d->'status',
      'decidedBy', null, 'decidedAt', null, 'decisionNote', '', 'createdAt', d->'createdAt')
  end
$$;

-- A record the caller may not open still says which day of the year the person's birthday is.
create or replace function app.blank_hr(hr jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('employeeCode', coalesce(hr->'employeeCode', '""'::jsonb), 'employment', coalesce(hr->'employment', '"full_time"'::jsonb),
    'phone', '', 'dob', null, 'address', '', 'emergency', null, 'documents', '[]'::jsonb, 'salary', null,
    'birthday', case when hr->>'dob' ~ '^\d{4}-\d{2}-\d{2}$' then to_jsonb(substr(hr->>'dob', 6, 5))
                     when hr->>'birthday' ~ '^\d{2}-\d{2}$' then hr->'birthday' else null end)
$$;

insert into app.sync_tables (name, tbl, ord, pred, mask) values
  ('leaveTypes', 'leave_types', 95, 'true', 'x.data'),
  ('attendance', 'attendance', 176, 'app.see_attendance($1, x.data->>''userId'')', 'x.data'),
  ('corrections', 'corrections', 177, 'x.data->>''userId'' = $1->>''me'' or (app.has($1, ''attendance.manage'') and app.see_attendance($1, x.data->>''userId''))', 'x.data'),
  ('leaveRequests', 'leave_requests', 178, 'app.see_leave($1, x.data->>''userId'') or app.decide_leave($1, x.data->>''userId'') or x.data->>''status'' = ''approved''', 'app.mask_leave($1, x.data)'),
  ('leaveAdjustments', 'leave_adjustments', 179, 'app.see_leave($1, x.data->>''userId'') or app.decide_leave($1, x.data->>''userId'')', 'x.data'),
  ('assets', 'assets', 185, 'app.has($1, ''people.manage'')', 'x.data');

-- ============================================================ may this change be made

-- A person's own check-in and check-out, and the corrections of whoever looks after attendance.
create function app.may_write_attendance(c jsonb, t text, op text, o jsonb, n jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  me text := c->>'me';
  uid text := coalesce(n, o)->>'userId';
  stamp text;
  tz text;
begin
  if o is not null and n is not null and (o->>'userId' is distinct from n->>'userId' or o->>'date' is distinct from n->>'date') then
    return 'An attendance mark stays with its person and its day.';
  end if;
  -- Someone else who corrects attendance, for a person whose attendance they see. Nobody corrects their own but the owner.
  if app.has(c, 'attendance.manage') and app.see_attendance(c, uid) and (uid is distinct from me or (c->>'owner')::boolean) then return null; end if;
  if uid is distinct from me then return 'You do not have access to do that.'; end if;
  if op = 'delete' or (n->'regularised' is not null and jsonb_typeof(n->'regularised') <> 'null') then
    return 'Someone else has to correct your own attendance.';
  end if;
  if op = 'insert' then
    if jsonb_typeof(n->'out') = 'object' then return 'A check-in comes first, and the check-out when you leave.'; end if;
    stamp := n->'in'->>'at';
  else
    if jsonb_typeof(o->'out') = 'object' then return 'Today is already recorded. Ask for a correction if it is wrong.'; end if;
    -- Only the check-out is added: what was recorded on the way in stays as it is.
    if jsonb_typeof(n->'out') <> 'object' or (n - 'out') is distinct from (o - 'out') then return 'Only the check-out can be added to a check-in.'; end if;
    stamp := n->'out'->>'at';
  end if;
  -- The time is the moment it is saved, by this clock, and a check-in is for the day that moment falls on here.
  if stamp is null or abs(extract(epoch from (app.clock() - stamp::timestamptz))) > 600 then
    return 'Your computer’s clock is more than ten minutes off, so this was not saved. Set its date and time to automatic, then try again.';
  end if;
  if op = 'insert' then
    select tt.data->>'timezone' into tz from app.tenants tt where tt.id = t;
    if to_char(stamp::timestamptz at time zone coalesce(tz, 'UTC'), 'YYYY-MM-DD') is distinct from n->>'date' then return 'A check-in is for today.'; end if;
  end if;
  return null;
end $$;

-- The same function as before, with the rules for attendance, corrections, leave and assets added.

create or replace function app.may_write(c jsonb, t text, tbl text, op text, o jsonb, n jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  me text := c->>'me';
  is_owner boolean := (c->>'owner')::boolean;
  d jsonb := coalesce(n, o);
  task jsonb;
  cid text;
  no constant text := 'You do not have access to do that.';
begin
  case tbl
    when 'boards', 'stages' then
      if not app.has(c, 'settings.boards') then return no; end if;
    when 'shifts', 'holidays', 'companyDays', 'leaveTypes' then
      if not app.has(c, 'settings.hr') then return no; end if;
    when 'services', 'packages' then
      if not app.has(c, 'settings.catalogue') then return no; end if;
    when 'roles' then
      if not app.has(c, 'settings.roles') then return no; end if;
      if op = 'update' and coalesce(o->>'system', '') is distinct from coalesce(n->>'system', '') then return 'A role cannot become, or stop being, the owner role.'; end if;
      if not is_owner then
        if coalesce(o->>'system', '') = 'owner' or coalesce(n->>'system', '') = 'owner' then return 'Only an owner can change the owner role.'; end if;
        if op <> 'delete' and app.reaches_beyond(c, coalesce(n->'permissions', '{}'::jsonb)) then return 'That role would reach beyond your own, so you cannot save it.'; end if;
      end if;
      if op = 'delete' and coalesce(o->>'system', '') = 'owner' then return 'The owner role cannot be deleted.'; end if;
    when 'members' then
      return app.may_write_member(c, t, op, o, n);
    when 'clients' then
      if op = 'insert' then
        if not app.has(c, 'clients.create') then return no; end if;
      elsif op = 'update' then
        if not (app.see_client(c, t, o->>'id') and app.client_in(c, o->>'id', app.lv(c, 'clients.edit'))) then return no; end if;
      else
        return 'A client is archived, never deleted.';
      end if;
    when 'retainers' then
      cid := d->>'clientId';
      if not (app.see_client(c, t, cid) and app.client_in(c, cid, app.lv(c, 'clients.edit'))) then return no; end if;
    when 'planVersions' then
      cid := d->>'clientId';
      if not (app.see_client(c, t, cid) and app.client_in(c, cid, app.lv(c, 'plans.edit'))) then return no; end if;
    when 'tasks' then
      if op = 'insert' then
        if not (app.has(c, 'tasks.create') or app.has(c, 'plans.edit')) then return no; end if;
      elsif op = 'update' then
        if not app.see_task(c, o) then return no; end if;
        if not (app.task_in(c, o, app.lv(c, 'tasks.edit')) or app.assign_task(c, o) or app.run_approval(c, o)
                or app.has(c, 'tasks.cancel') or app.has(c, 'workload.balance')) then return no; end if;
      else
        if not (app.lv(c, 'tasks.edit') = 'all' or app.client_in(c, o->>'clientId', app.lv(c, 'plans.edit'))) then return no; end if;
      end if;
    when 'taskEvents' then
      if op <> 'insert' then return 'A task''s history cannot be changed.'; end if;
      task := app.task_doc(t, n->>'taskId');
      if task is null then return 'That task no longer exists.'; end if;
      if not (app.see_task(c, task) or app.has(c, 'tasks.create') or app.has(c, 'plans.edit')) then return no; end if;
    when 'taskComments' then
      if op = 'insert' then
        if n->>'authorId' is distinct from me then return no; end if;
        if not app.task_visible(c, t, n->>'taskId') then return no; end if;
      else
        if o->>'authorId' is distinct from me then return 'Only its author can change or delete a comment.'; end if;
      end if;
    when 'timeLogs' then
      if op = 'delete' then
        if not (o->>'userId' = me or app.lv(c, 'time.view') = 'all') then return 'Only the person who logged it can remove a time entry.'; end if;
      else
        if d->>'userId' is distinct from me then return no; end if;
        -- An entry is its own person's: nobody takes one over by writing their name on it.
        if o is not null and o->>'userId' is distinct from me then return 'A time entry is changed only by the person whose time it is.'; end if;
        -- Putting time on a task, new or moved from another, takes being on that task. An entry
        -- that stays on its task stays its person's to correct, and its timer theirs to stop.
        if op = 'insert' or o->>'taskId' is distinct from n->>'taskId' then
          task := app.task_doc(t, d->>'taskId');
          if task is null then return 'That task no longer exists.'; end if;
          if not (app.edit_task(c, task) or app.on_task(task - 'createdBy', me)) then return 'You can log time on tasks you are on.'; end if;
        end if;
      end if;
    when 'workReports' then
      -- A report is its writer's: nobody else makes, changes or removes one, whatever they hold.
      if d->>'userId' is distinct from me or (o is not null and o->>'userId' is distinct from me) then return 'A work report is changed only by the person whose day it is.'; end if;
      if op = 'delete' then
        if o->>'submittedAt' is not null then return 'A report that was handed in is kept.'; end if;
      elsif op = 'update' then
        if o->>'date' is distinct from n->>'date' then return 'A report stays with its day.'; end if;
        if o->>'submittedAt' is not null and n->>'submittedAt' is distinct from o->>'submittedAt' then return 'A report that was handed in stays handed in.'; end if;
      end if;
    when 'attendance' then
      return app.may_write_attendance(c, t, op, o, n);
    when 'corrections' then
      if op = 'delete' then return 'A request is answered or taken back, never deleted.'; end if;
      if op = 'insert' then
        if n->>'userId' is distinct from me or n->>'status' is distinct from 'pending' or n->>'decidedBy' is not null then return no; end if;
      else
        if o->>'userId' is distinct from n->>'userId' or o->>'date' is distinct from n->>'date' then return 'A request stays with its person and its day.'; end if;
        if o->>'status' is distinct from 'pending' then return 'This request has already been answered.'; end if;
        if n->>'status' = 'cancelled' then
          if o->>'userId' is distinct from me then return 'Only the person who asked can take a request back.'; end if;
        elsif n->>'status' in ('approved', 'declined') then
          -- Nobody answers their own, as nobody corrects their own attendance; the owner has nobody above them.
          if not (app.has(c, 'attendance.manage') and app.see_attendance(c, o->>'userId') and (o->>'userId' is distinct from me or is_owner)) then
            return 'A correction is answered by someone else who looks after attendance.';
          end if;
          if n->>'decidedBy' is distinct from me then return no; end if;
        else
          return no;
        end if;
        -- What was asked for stays as it was asked.
        if (n - 'status' - 'decidedBy' - 'decidedAt' - 'decisionNote') is distinct from (o - 'status' - 'decidedBy' - 'decidedAt' - 'decisionNote') then
          return 'What was asked for cannot be changed once it is sent.';
        end if;
      end if;
    when 'leaveRequests' then
      if op = 'delete' then return 'A leave request is cancelled, never deleted.'; end if;
      if op = 'insert' then
        if n->>'status' is distinct from 'pending' or n->>'decidedBy' is not null then return no; end if;
        if n->>'userId' is distinct from me and not app.has(c, 'people.manage') then return 'You can request leave for yourself.'; end if;
      else
        if o->>'userId' is distinct from n->>'userId' then return no; end if;
        if app.decide_leave(c, o->>'userId') then
          -- An approver decides it, or cancels it.
          null;
        elsif o->>'userId' = me then
          -- Its own person may only withdraw it.
          if n->>'status' is distinct from 'cancelled' then return 'Nobody decides their own leave.'; end if;
          if o->>'status' not in ('pending', 'approved') then return 'This request has already been answered.'; end if;
          if (n - 'status') is distinct from (o - 'status') then return no; end if;
        else
          return no;
        end if;
      end if;
    when 'leaveAdjustments', 'assets' then
      if not app.has(c, 'people.manage') then return no; end if;
    when 'approvals' then
      task := app.task_doc(t, d->>'taskId');
      if task is null then return 'That task no longer exists.'; end if;
      if not app.run_approval(c, task) then return no; end if;
    when 'fileLinks' then
      if not ((d->>'taskId' is not null and app.task_visible(c, t, d->>'taskId')) or (d->>'clientId' is not null and app.see_client(c, t, d->>'clientId'))) then return no; end if;
    when 'shoots' then
      if not app.has(c, 'shoots.edit') then return no; end if;
    when 'mediaContacts' then
      if not app.has(c, 'pr.edit') then return no; end if;
    when 'savedViews' then
      if d->>'ownerId' is distinct from me or (o is not null and o->>'ownerId' is distinct from me) then return 'Only its owner can change a saved view.'; end if;
      if op <> 'delete' and n->>'visibility' = 'everyone' and not app.has(c, 'views.share') then return 'Sharing a view with everyone takes a permission you do not hold.'; end if;
    when 'notifications' then
      if op = 'insert' then
        if not exists (select 1 from app.members m where m.tenant_id = t and m.user_id = n->>'userId') then return no; end if;
      else
        if o->>'userId' is distinct from me then return no; end if;
      end if;
    when 'audit' then
      if op <> 'insert' then return 'The audit log cannot be changed.'; end if;
      if n->>'actorId' is not null and n->>'actorId' is distinct from me then return no; end if;
    else
      return 'That cannot be changed here yet.';
  end case;
  return null;
end $$;
