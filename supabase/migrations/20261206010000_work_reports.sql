-- Daily work reports.
--
-- A person's report of one day: what was on no task, and a remark. The time on tasks is not
-- kept here: it is the day's time logs, so a task's hours and a report are the same entries.
-- The rules mirror src/domain/access.ts (canSeeReports, canSeeTime) and src/data/view.ts:
--   * a report is read by its writer, and once handed in by whoever reads that person's
--     reports: everyone's with the whole of `time.view`, and at "team" the people who report
--     to the caller or sit on one of the caller's boards;
--   * a report is read whole, so that person's time comes with it, also where it was spent
--     on a task the reader cannot open (the entry arrives, the task does not);
--   * a person's own time is always theirs to see;
--   * nobody but its writer makes or changes a report.

create table app.work_reports (
  tenant_id text not null references app.tenants (id),
  id text not null,
  data jsonb not null,
  rev integer not null default 1,
  seq bigint generated always as identity,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by text,
  primary key (tenant_id, id),
  constraint work_reports_doc check (data->>'id' = id and data->>'tenantId' = tenant_id)
);
create index work_reports_changed on app.work_reports (tenant_id, updated_at);
alter table app.work_reports add column user_id text generated always as (data->>'userId') stored;
alter table app.work_reports add column day text generated always as (data->>'date') stored;
-- One report per person and day: two windows writing the same day cannot both make one.
create unique index work_reports_day on app.work_reports (tenant_id, user_id, day);
create index time_logs_user on app.time_logs (tenant_id, (data->>'userId'));

alter table app.work_reports enable row level security;
create trigger touch before update on app.work_reports for each row execute function app.touch();
create trigger note_gone after delete on app.work_reports for each row execute function app.note_gone();

-- ============================================================ who reads whose reports

create function app.reads_reports_of(c jsonb, t text, uid text) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from app.members m
     where m.tenant_id = t and m.user_id = uid
       and (uid = c->>'me'
            or app.lv(c, 'time.view') = 'all'
            or (app.lv(c, 'time.view') = 'team'
                and ((c->'reports') ? uid
                     or exists (select 1 from jsonb_array_elements_text(coalesce(m.data->'boardIds', '[]'::jsonb)) b where (c->'boards') ? b)))))
$$;

create function app.see_report(c jsonb, t text, d jsonb) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(d->>'userId' = c->>'me', false)
      or (d->>'submittedAt' is not null and app.reads_reports_of(c, t, d->>'userId'))
$$;

create or replace function app.see_time(c jsonb, t text, d jsonb) returns boolean
language plpgsql stable set search_path = '' as $$
declare
  lv text := app.lv(c, 'time.view');
  task jsonb := app.task_doc(t, d->>'taskId');
  visible boolean := coalesce(app.see_task(c, task), false);
begin
  -- A person's own time is always theirs.
  if d->>'userId' = c->>'me' then return true; end if;
  -- With its task, as far as the level held reaches.
  if visible then
    if lv = 'all' then return true; end if;
    if lv <> 'none' then
      if task->>'clientId' is not null and (c->'managed') ? (task->>'clientId') then return true; end if;
      if lv = 'team' and (c->'boards') ? (task->>'boardId') then return true; end if;
    end if;
  end if;
  -- The whole day of someone whose reports the caller reads, whether or not the task shows.
  return app.reads_reports_of(c, t, d->>'userId');
end $$;

insert into app.sync_tables (name, tbl, ord, pred, mask) values
  ('workReports', 'work_reports', 175, 'app.see_report($1, $2, x.data)', 'x.data');

-- ============================================================ may this change be made
-- The same function as before, with the rule for a work report added.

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
    when 'shifts', 'holidays', 'companyDays' then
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
        task := app.task_doc(t, d->>'taskId');
        if task is null then return 'That task no longer exists.'; end if;
        if not (app.edit_task(c, task) or app.on_task(task - 'createdBy', me)) then return 'You can log time on tasks you are on.'; end if;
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
