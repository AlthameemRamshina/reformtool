-- The workspace's storage: every row belongs to one tenant, and the app reaches it only through
-- two functions, public.pull and public.push.
--
-- * Tables live in the schema `app`, which the API does not expose. Nobody reads or writes a
--   table directly: not the anonymous role, not a signed-in one.
-- * A row is a document: `data` holds the record exactly as the app knows it (src/domain/types.ts
--   is the schema). The columns beside it are the ones the database itself needs: the tenant, a
--   revision for "someone else changed this", and a few generated from the document so that the
--   links between rows are real (a board with tasks cannot be deleted, whatever a screen thinks).
-- * Who may see and change what is decided here, from the same rules as src/domain/access.ts and
--   the role filter in src/data/view.ts: a person's role, the permissions set for them alone,
--   the boards they are on and the clients they manage.

create schema if not exists app;
revoke all on schema app from public;

-- ============================================================ the permission catalogue
-- The levels each permission can take (src/domain/permissions.ts). A level a permission does
-- not have buys nothing.

create table app.permission_keys (key text primary key, scopes text[] not null);
insert into app.permission_keys (key, scopes) values
  ('leads.view', '{none,own,all}'),
  ('leads.edit', '{none,own,all}'),
  ('leads.assign', '{none,all}'),
  ('leads.delete', '{none,all}'),
  ('leads.value', '{none,all}'),
  ('quotes.view', '{none,own,all}'),
  ('quotes.edit', '{none,own,all}'),
  ('clients.view', '{none,own,team,all}'),
  ('clients.edit', '{none,own,all}'),
  ('clients.create', '{none,all}'),
  ('clients.money', '{none,all}'),
  ('plans.edit', '{none,own,all}'),
  ('approvals.manage', '{none,own,all}'),
  ('tasks.view', '{none,own,team,all}'),
  ('tasks.edit', '{none,own,team,all}'),
  ('tasks.create', '{none,all}'),
  ('tasks.assign', '{none,own,team,all}'),
  ('tasks.cancel', '{none,all}'),
  ('workload.view', '{none,own,team,all}'),
  ('workload.balance', '{none,all}'),
  ('time.view', '{none,own,team,all}'),
  ('pr.view', '{none,all}'),
  ('pr.edit', '{none,all}'),
  ('shoots.view', '{none,all}'),
  ('shoots.edit', '{none,all}'),
  ('attendance.view', '{none,own,team,all}'),
  ('attendance.manage', '{none,all}'),
  ('leave.view', '{none,own,team,all}'),
  ('leave.approve', '{none,team,all}'),
  ('people.view', '{none,own,team,all}'),
  ('people.manage', '{none,all}'),
  ('people.salary', '{none,all}'),
  ('hiring.view', '{none,all}'),
  ('hiring.manage', '{none,all}'),
  ('expenses.view', '{none,own,all}'),
  ('expenses.approve', '{none,all}'),
  ('invoices.view', '{none,own,all}'),
  ('invoices.edit', '{none,own,all}'),
  ('invoices.approve', '{none,all}'),
  ('receipts.record', '{none,all}'),
  ('dash.overview', '{none,all}'),
  ('dash.sales', '{none,all}'),
  ('dash.delivery', '{none,all}'),
  ('dash.team', '{none,all}'),
  ('dash.attendance', '{none,all}'),
  ('dash.clients', '{none,all}'),
  ('dash.money', '{none,all}'),
  ('settings.workspace', '{none,all}'),
  ('settings.roles', '{none,all}'),
  ('settings.boards', '{none,all}'),
  ('settings.catalogue', '{none,all}'),
  ('settings.hr', '{none,all}'),
  ('audit.view', '{none,all}'),
  ('data.export', '{none,all}'),
  ('views.share', '{none,all}');

-- ============================================================ tables

create table app.tenants (
  id text primary key,
  data jsonb not null,
  rev integer not null default 1,
  seq bigint generated always as identity,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by text,
  constraint tenants_doc check (data->>'id' = id)
);

-- One row per human, shared by every workspace they sit in. `auth_id` ties it to the sign-in.
create table app.users (
  id text primary key,
  data jsonb not null,
  auth_id uuid unique,
  email text generated always as (lower(data->>'email')) stored,
  rev integer not null default 1,
  seq bigint generated always as identity,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by text,
  constraint users_doc check (data->>'id' = id)
);
create unique index users_email on app.users (email);

do $$
declare n text;
begin
  foreach n in array array[
    'members', 'roles', 'boards', 'stages', 'services', 'packages', 'shifts', 'holidays', 'company_days',
    'clients', 'retainers', 'plan_versions', 'file_links', 'tasks', 'task_events', 'task_comments', 'time_logs',
    'approvals', 'shoots', 'media_contacts', 'saved_views', 'notifications', 'audit'
  ] loop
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
  end loop;
end $$;

-- The columns the database needs for itself.
alter table app.members add column user_id text generated always as (data->>'userId') stored;
alter table app.members add column role_id text generated always as (data->>'roleId') stored;
alter table app.members add column status text generated always as (data->>'status') stored;
create unique index members_seat on app.members (tenant_id, user_id);
create index members_user on app.members (user_id);
alter table app.members add constraint members_role foreign key (tenant_id, role_id) references app.roles (tenant_id, id) deferrable initially deferred;

alter table app.stages add column board_id text generated always as (data->>'boardId') stored;
alter table app.stages add constraint stages_board foreign key (tenant_id, board_id) references app.boards (tenant_id, id) deferrable initially deferred;

alter table app.tasks add column board_id text generated always as (data->>'boardId') stored;
alter table app.tasks add column stage_id text generated always as (data->>'stageId') stored;
alter table app.tasks add column client_id text generated always as (data->>'clientId') stored;
alter table app.tasks add column work_month text generated always as (data->>'workMonth') stored;
alter table app.tasks add column origin text generated always as (data->>'origin') stored;
alter table app.tasks add column plan_line_key text generated always as (data->>'planLineKey') stored;
alter table app.tasks add column plan_seq integer generated always as ((data->>'seq')::integer) stored;
alter table app.tasks add constraint tasks_board foreign key (tenant_id, board_id) references app.boards (tenant_id, id) deferrable initially deferred;
alter table app.tasks add constraint tasks_stage foreign key (tenant_id, stage_id) references app.stages (tenant_id, id) deferrable initially deferred;
create index tasks_client on app.tasks (tenant_id, client_id);
create index tasks_board_idx on app.tasks (tenant_id, board_id);
-- One task per (client, plan line, month, number): two browsers creating the same month cannot both win.
create unique index tasks_plan_unit on app.tasks (tenant_id, client_id, plan_line_key, work_month, plan_seq)
  where origin = 'plan' and plan_line_key is not null and plan_seq is not null;

create index task_events_task on app.task_events (tenant_id, (data->>'taskId'));
create index task_comments_task on app.task_comments (tenant_id, (data->>'taskId'));
create index time_logs_task on app.time_logs (tenant_id, (data->>'taskId'));
create index approvals_task on app.approvals (tenant_id, (data->>'taskId'));
create index notifications_user on app.notifications (tenant_id, (data->>'userId'));

-- What has been deleted, so a browser that held the row learns it is gone.
create table app.gone (
  tenant_id text,
  tbl text not null,
  id text not null,
  at timestamptz not null default clock_timestamp()
);
create index gone_at on app.gone (at);

-- Row-level security stays on with no policy at all: the only way in is the two functions below.
do $$
declare n text;
begin
  for n in select tablename from pg_catalog.pg_tables where schemaname = 'app' loop
    execute format('alter table app.%I enable row level security', n);
  end loop;
end $$;

-- ============================================================ who is asking

create function app.uid() returns text
language sql stable set search_path = '' as $$
  select u.id from app.users u where u.auth_id = auth.uid()
$$;

-- A sign-in is tied to the person whose email it carries, the first time it is seen.
create function app.link_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update app.users set auth_id = new.id where email = lower(new.email) and auth_id is null;
  return new;
end $$;
create trigger link_app_user after insert or update of email on auth.users
  for each row execute function app.link_auth_user();

create function app.touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.rev := old.rev + 1;
  new.updated_at := clock_timestamp();
  new.updated_by := app.uid();
  return new;
end $$;

create function app.note_gone() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name in ('tenants', 'users') then
    insert into app.gone (tenant_id, tbl, id) values (null, tg_table_name, old.id);
  else
    insert into app.gone (tenant_id, tbl, id) values (old.tenant_id, tg_table_name, old.id);
  end if;
  return old;
end $$;

do $$
declare n text;
begin
  for n in select tablename from pg_catalog.pg_tables where schemaname = 'app' and tablename not in ('permission_keys', 'gone') loop
    execute format('create trigger touch before update on app.%I for each row execute function app.touch()', n);
    execute format('create trigger note_gone after delete on app.%I for each row execute function app.note_gone()', n);
  end loop;
end $$;

-- ============================================================ what a person holds

create function app.level_of(scopes text[], v jsonb) returns text
language sql immutable set search_path = '' as $$
  select case
    when v is null or jsonb_typeof(v) = 'null' then 'none'
    when jsonb_typeof(v) = 'boolean' then case when v = 'true'::jsonb then 'all' else 'none' end
    when jsonb_typeof(v) = 'string' and (v #>> '{}') = any (scopes) then v #>> '{}'
    else 'none'
  end
$$;

create function app.rank(lv text) returns integer
language sql immutable set search_path = '' as $$
  select case lv when 'all' then 3 when 'team' then 2 when 'own' then 1 else 0 end
$$;

-- Everything the rules need to know about the caller in one tenant: null when they hold no
-- active seat there, or the workspace is not running.
create function app.ctx(t text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  me text := app.uid();
  m jsonb;
  r jsonb;
  perms jsonb := '{}';
  is_owner boolean;
begin
  if me is null then return null; end if;
  select mm.data into m
    from app.members mm join app.tenants tt on tt.id = mm.tenant_id
   where mm.tenant_id = t and mm.user_id = me and mm.status = 'active' and tt.data->>'status' = 'active';
  if m is null then return null; end if;
  select rr.data into r from app.roles rr where rr.tenant_id = t and rr.id = m->>'roleId';
  if r is null then return null; end if;
  is_owner := coalesce(r->>'system', '') = 'owner';
  if not is_owner then
    -- The role, with the permissions set for this person alone laid over it.
    select jsonb_object_agg(k.key, app.level_of(k.scopes,
             case when jsonb_typeof(m->'custom') = 'object' and (m->'custom') ? k.key and jsonb_typeof(m->'custom'->k.key) <> 'null'
                  then m->'custom'->k.key else r->'permissions'->k.key end))
      into perms from app.permission_keys k;
  end if;
  return jsonb_build_object(
    'me', me, 'tenant', t, 'owner', is_owner, 'perms', perms,
    'boards', coalesce(m->'boardIds', '[]'::jsonb),
    'desk', m->'desk',
    'managed', (select coalesce(jsonb_agg(c.id), '[]'::jsonb) from app.clients c where c.tenant_id = t and c.data->>'accountManagerId' = me),
    'reports', (select coalesce(jsonb_agg(x.user_id), '[]'::jsonb) from app.members x where x.tenant_id = t and x.data->>'managerId' = me));
end $$;

create function app.lv(c jsonb, key text) returns text
language sql immutable set search_path = '' as $$
  select case when (c->>'owner')::boolean then 'all' else coalesce(c->'perms'->>key, 'none') end
$$;

create function app.has(c jsonb, key text) returns boolean
language sql immutable set search_path = '' as $$
  select app.lv(c, key) <> 'none'
$$;

-- True when a set of permissions reaches further than the caller's own anywhere.
create function app.reaches_beyond(c jsonb, wanted jsonb) returns boolean
language sql stable set search_path = '' as $$
  select case when (c->>'owner')::boolean then false else exists (
    select 1 from app.permission_keys k
     where app.rank(app.level_of(k.scopes, wanted->k.key)) > app.rank(app.lv(c, k.key)))
  end
$$;

-- ============================================================ the rules, row by row
-- Each mirrors a predicate in src/domain/access.ts.

create function app.on_task(d jsonb, me text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(d->>'createdBy' = me, false)
      or coalesce(d->'helperIds' ? me, false)
      or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(d->'steps') = 'array' then d->'steps' else '[]'::jsonb end) s where s->>'userId' = me)
$$;

create function app.task_in(c jsonb, d jsonb, lv text) returns boolean
language sql immutable set search_path = '' as $$
  select case lv
    when 'all' then true
    when 'none' then false
    else app.on_task(d, c->>'me')
      or (d->>'clientId' is not null and (c->'managed') ? (d->>'clientId'))
      or (lv = 'team' and (c->'boards') ? (d->>'boardId'))
  end
$$;

create function app.see_task(c jsonb, d jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select app.task_in(c, d, app.lv(c, 'tasks.view'))
$$;

create function app.edit_task(c jsonb, d jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select app.see_task(c, d) and app.task_in(c, d, app.lv(c, 'tasks.edit'))
$$;

create function app.assign_task(c jsonb, d jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select app.see_task(c, d) and case app.lv(c, 'tasks.assign')
    when 'all' then true
    when 'none' then false
    else coalesce(d->>'createdBy' = c->>'me', false)
      or (d->>'clientId' is not null and (c->'managed') ? (d->>'clientId'))
      or (app.lv(c, 'tasks.assign') = 'team' and (c->'boards') ? (d->>'boardId'))
  end
$$;

create function app.run_approval(c jsonb, d jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select app.see_task(c, d) and case app.lv(c, 'approvals.manage')
    when 'all' then true
    when 'none' then false
    else app.on_task(d, c->>'me') or (d->>'clientId' is not null and (c->'managed') ? (d->>'clientId'))
  end
$$;

create function app.task_doc(t text, task_id text) returns jsonb
language sql stable set search_path = '' as $$
  select k.data from app.tasks k where k.tenant_id = t and k.id = task_id
$$;

create function app.task_visible(c jsonb, t text, task_id text) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(app.see_task(c, app.task_doc(t, task_id)), false)
$$;

-- Clients: the ones a person manages, and for "team" the ones with work on their boards or work they are on.
create function app.see_client(c jsonb, t text, client_id text) returns boolean
language sql stable set search_path = '' as $$
  select client_id is not null and case app.lv(c, 'clients.view')
    when 'all' then true
    when 'none' then false
    when 'own' then (c->'managed') ? client_id
    else (c->'managed') ? client_id
      or exists (select 1 from app.tasks k where k.tenant_id = t and k.client_id = see_client.client_id
                  and ((c->'boards') ? k.board_id or app.on_task(k.data, c->>'me')))
  end
$$;

-- For the levels that only run none / own / all (editing a client, setting its plan).
create function app.client_in(c jsonb, client_id text, lv text) returns boolean
language sql immutable set search_path = '' as $$
  select case lv when 'all' then true when 'none' then false else (c->'managed') ? client_id end
$$;

create function app.see_record(c jsonb, user_id text) returns boolean
language sql immutable set search_path = '' as $$
  select case app.lv(c, 'people.view')
    when 'all' then true
    when 'none' then false
    else user_id = c->>'me' or (app.lv(c, 'people.view') = 'team' and (c->'reports') ? user_id)
  end
$$;

create function app.see_time(c jsonb, t text, d jsonb) returns boolean
language plpgsql stable set search_path = '' as $$
declare
  lv text := app.lv(c, 'time.view');
  task jsonb := app.task_doc(t, d->>'taskId');
  visible boolean := coalesce(app.see_task(c, task), false);
begin
  -- A time entry shows with its task, or to the person who logged it.
  if not (visible or d->>'userId' = c->>'me') then return false; end if;
  if lv = 'all' then return true; end if;
  if lv = 'none' then return false; end if;
  if d->>'userId' = c->>'me' then return true; end if;
  if task->>'clientId' is not null and (c->'managed') ? (task->>'clientId') then return true; end if;
  return lv = 'team' and task is not null and (c->'boards') ? (task->>'boardId');
end $$;

create function app.see_view(c jsonb, t text, d jsonb) returns boolean
language sql stable set search_path = '' as $$
  select d->>'ownerId' = c->>'me'
      or d->>'visibility' = 'everyone'
      or (d->>'visibility' = 'team' and exists (
            select 1 from app.members o
             where o.tenant_id = t and o.user_id = d->>'ownerId'
               and ((o.data->>'desk' is not null and o.data->>'desk' = c->>'desk')
                 or exists (select 1 from jsonb_array_elements_text(coalesce(o.data->'boardIds', '[]'::jsonb)) b where (c->'boards') ? b))))
$$;

create function app.see_prices(c jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select app.has(c, 'leads.value') or app.has(c, 'quotes.view') or app.has(c, 'clients.money') or app.has(c, 'invoices.view') or app.has(c, 'settings.catalogue')
$$;

-- ============================================================ what is left out of a row

create function app.blank_hr(hr jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('employeeCode', coalesce(hr->'employeeCode', '""'::jsonb), 'employment', coalesce(hr->'employment', '"full_time"'::jsonb),
    'phone', '', 'dob', null, 'address', '', 'emergency', null, 'documents', '[]'::jsonb, 'salary', null)
$$;

create function app.mask_member(c jsonb, d jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when not app.see_record(c, d->>'userId') then d || jsonb_build_object('hr', app.blank_hr(d->'hr'))
    when not app.has(c, 'people.salary') then jsonb_set(d, '{hr,salary}', 'null'::jsonb)
    else d
  end
$$;

-- A task of a client the person can see but may not open: what a count reads, and nothing else.
create function app.count_only(d jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select d || jsonb_build_object('title', '', 'description', '', 'type', '', 'steps', '[]'::jsonb, 'helperIds', '[]'::jsonb, 'dueTime', null,
    'estimateMin', 0, 'platforms', '[]'::jsonb, 'publishAt', null, 'dependsOnId', null, 'checklist', '[]'::jsonb, 'extra', null, 'pr', null,
    'createdBy', null, 'cancelReason', '')
$$;

create function app.mask_task(c jsonb, d jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when not app.see_task(c, d) then app.count_only(d)
    when jsonb_typeof(d->'extra') = 'object' and not app.has(c, 'clients.money') then jsonb_set(d, '{extra,amount}', '0'::jsonb)
    else d
  end
$$;

create function app.mask_retainer(c jsonb, d jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case when app.has(c, 'clients.money') then d else
    d || jsonb_build_object('amount', 0, 'renewals', (
      select coalesce(jsonb_agg(x || jsonb_build_object('previousAmount', 0)), '[]'::jsonb)
        from jsonb_array_elements(case when jsonb_typeof(d->'renewals') = 'array' then d->'renewals' else '[]'::jsonb end) x))
  end
$$;

create function app.mask_prices(c jsonb, d jsonb, field text) returns jsonb
language sql immutable set search_path = '' as $$
  select case when app.see_prices(c) then d else d || jsonb_build_object(field, '{}'::jsonb) end
$$;

create function app.mask_contact(c jsonb, d jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case when app.has(c, 'pr.edit') then d else d || jsonb_build_object('email', '', 'phone', '', 'notes', '') end
$$;

-- What a person could not see, they cannot overwrite: it is put back before the row is saved.
create function app.keep_hidden(c jsonb, tbl text, o jsonb, n jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
begin
  if o is null then return n; end if;
  case tbl
    when 'members' then
      if not app.has(c, 'people.manage') or not app.see_record(c, o->>'userId') then
        return n || jsonb_build_object('hr', o->'hr');
      elsif not app.has(c, 'people.salary') and jsonb_typeof(n->'hr') = 'object' then
        return jsonb_set(n, '{hr,salary}', coalesce(o->'hr'->'salary', 'null'::jsonb));
      end if;
    when 'retainers' then
      if not app.has(c, 'clients.money') then
        return n || jsonb_build_object('amount', o->'amount', 'renewals', o->'renewals');
      end if;
    when 'services' then
      if not app.see_prices(c) then return n || jsonb_build_object('rates', o->'rates'); end if;
    when 'packages' then
      if not app.see_prices(c) then return n || jsonb_build_object('prices', o->'prices'); end if;
    when 'tasks' then
      if not app.has(c, 'clients.money') and jsonb_typeof(o->'extra') = 'object' and jsonb_typeof(n->'extra') = 'object' then
        return jsonb_set(n, '{extra,amount}', o->'extra'->'amount');
      end if;
    else
      null;
  end case;
  return n;
end $$;

-- ============================================================ which tables the app holds, and who sees which rows
-- `pred` and `mask` are SQL over a row `x`; $1 is the caller's context, $2 the tenant, $4 the
-- ids of the clients the caller can see.

create table app.sync_tables (
  name text primary key,  -- the app's name for the table
  tbl text not null,      -- its table here
  ord integer not null,
  pred text not null,
  mask text not null default 'x.data'
);
alter table app.sync_tables enable row level security;

insert into app.sync_tables (name, tbl, ord, pred, mask) values
  ('members', 'members', 10, 'true', 'app.mask_member($1, x.data)'),
  ('roles', 'roles', 20, 'true', 'x.data'),
  ('boards', 'boards', 30, 'true', 'x.data'),
  ('stages', 'stages', 40, 'true', 'x.data'),
  ('services', 'services', 50, 'true', 'app.mask_prices($1, x.data, ''rates'')'),
  ('packages', 'packages', 60, 'true', 'app.mask_prices($1, x.data, ''prices'')'),
  ('shifts', 'shifts', 70, 'true', 'x.data'),
  ('holidays', 'holidays', 80, 'true', 'x.data'),
  ('companyDays', 'company_days', 90, 'true', 'x.data'),
  ('clients', 'clients', 100, 'x.id = any ($4)', 'x.data'),
  ('retainers', 'retainers', 110, 'x.data->>''clientId'' = any ($4)', 'app.mask_retainer($1, x.data)'),
  ('planVersions', 'plan_versions', 120, 'x.data->>''clientId'' = any ($4)', 'x.data'),
  ('fileLinks', 'file_links', 130, '(x.data->>''taskId'' is not null and app.task_visible($1, $2, x.data->>''taskId'')) or (x.data->>''clientId'' is not null and x.data->>''clientId'' = any ($4))', 'x.data'),
  ('tasks', 'tasks', 140, 'app.see_task($1, x.data) or (x.client_id is not null and x.client_id = any ($4))', 'app.mask_task($1, x.data)'),
  ('taskEvents', 'task_events', 150, 'app.task_visible($1, $2, x.data->>''taskId'')', 'x.data'),
  ('taskComments', 'task_comments', 160, 'app.task_visible($1, $2, x.data->>''taskId'')', 'x.data'),
  ('timeLogs', 'time_logs', 170, 'app.see_time($1, $2, x.data)', 'x.data'),
  ('approvals', 'approvals', 180, 'app.task_visible($1, $2, x.data->>''taskId'')', 'x.data'),
  ('shoots', 'shoots', 190, 'app.has($1, ''shoots.view'') or coalesce(x.data->''crewIds'' ? ($1->>''me''), false)', 'x.data'),
  ('mediaContacts', 'media_contacts', 200, 'app.has($1, ''pr.view'')', 'app.mask_contact($1, x.data)'),
  ('savedViews', 'saved_views', 210, 'app.see_view($1, $2, x.data)', 'x.data'),
  ('notifications', 'notifications', 220, 'x.data->>''userId'' = $1->>''me''', 'x.data'),
  ('audit', 'audit', 230, 'app.has($1, ''audit.view'')', 'x.data');

-- ============================================================ may this change be made
-- Returns null when it may, or the sentence to show when it may not. The app's own actions make
-- the finer checks (which stage a task may leave, what a plan may hold); these are the walls.

create function app.may_write_member(c jsonb, t text, op text, o jsonb, n jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  me text := c->>'me';
  is_owner boolean := (c->>'owner')::boolean;
  no constant text := 'You do not have access to do that.';
  old_role jsonb;
  new_role jsonb;
  access_changed boolean;
  rest_o jsonb;
  rest_n jsonb;
begin
  if op = 'delete' then
    if not app.has(c, 'people.manage') then return no; end if;
    if o->>'status' <> 'invited' then return 'Only an invitation can be withdrawn. Deactivate the person instead.'; end if;
    return null;
  end if;
  select r.data into new_role from app.roles r where r.tenant_id = t and r.id = n->>'roleId';
  if new_role is null then return 'That role no longer exists.'; end if;
  if op = 'insert' then
    if not app.has(c, 'people.manage') then return no; end if;
    if coalesce(new_role->>'system', '') = 'owner' and not is_owner then return 'Only an owner can make someone an owner.'; end if;
    return null;
  end if;
  -- update
  if o->>'userId' is distinct from n->>'userId' then return 'A seat cannot be handed to another person.'; end if;
  select r.data into old_role from app.roles r where r.tenant_id = t and r.id = o->>'roleId';
  access_changed := (o->>'roleId' is distinct from n->>'roleId') or (coalesce(o->'custom', '{}'::jsonb) is distinct from coalesce(n->'custom', '{}'::jsonb));
  if access_changed then
    if not app.has(c, 'settings.roles') then return no; end if;
    if (coalesce(old_role->>'system', '') = 'owner' or coalesce(new_role->>'system', '') = 'owner') and not is_owner then
      return 'Only an owner can give or take away the owner role.';
    end if;
    if o->>'userId' = me and not is_owner then return 'You cannot change your own access. Ask someone else who manages roles.'; end if;
    if not is_owner and app.reaches_beyond(c, coalesce(new_role->'permissions', '{}'::jsonb) || coalesce(n->'custom', '{}'::jsonb)) then
      return 'That is beyond what you hold yourself, so you cannot give it.';
    end if;
  end if;
  if (o->'boardIds') is distinct from (n->'boardIds') and not (app.has(c, 'people.manage') or app.has(c, 'settings.boards')) then return no; end if;
  if o->>'status' is distinct from n->>'status' then
    -- An invited person takes their own seat the first time they sign in.
    if not (app.has(c, 'people.manage') or (o->>'userId' = me and o->>'status' = 'invited' and n->>'status' = 'active')) then return no; end if;
  end if;
  rest_o := o - 'roleId' - 'custom' - 'boardIds' - 'status' - 'hr';
  rest_n := n - 'roleId' - 'custom' - 'boardIds' - 'status' - 'hr';
  if rest_o is distinct from rest_n and not app.has(c, 'people.manage') then return no; end if;
  return null;
end $$;

create function app.may_write(c jsonb, t text, tbl text, op text, o jsonb, n jsonb) returns text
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

-- ============================================================ refusing, in the app's own terms

create function app.refuse(kind text, message text) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'P0001', message = message, detail = kind;
end $$;

-- ============================================================ pull: everything the caller may see
-- With `since`, only what changed after it (and the ids that went away). When something that
-- decides what the caller sees has changed (their seat, a role, a client, a workspace), the
-- answer is everything again and says so.

create function public.pull(since timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me text := app.uid();
  started timestamptz := clock_timestamp();
  full_ boolean := since is null;
  seats text[];
  t text;
  c jsonb;
  cfg record;
  vis text[];
  rows_ jsonb;
  hidden jsonb;
  acc jsonb := '{}';
  gone_ jsonb := '{}';
  live text[] := '{}';
  seat record;
begin
  if me is null then
    perform app.refuse('forbidden', 'This sign-in is not linked to a person in any workspace. Ask your admin to add you.');
  end if;

  -- An invited person takes their seat the first time they arrive.
  for seat in select m.tenant_id, m.id, m.data from app.members m where m.user_id = me and m.status = 'invited' loop
    update app.members set data = seat.data || jsonb_build_object('status', 'active') where tenant_id = seat.tenant_id and id = seat.id;
    insert into app.audit (tenant_id, id, data)
    select seat.tenant_id, x.id, jsonb_build_object('id', x.id, 'tenantId', seat.tenant_id, 'at', to_char(started at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
             'actorId', me, 'actorName', coalesce((select u.data->>'name' from app.users u where u.id = me), 'Someone'), 'area', 'auth', 'entityId', seat.id,
             'action', 'accepted', 'summary', coalesce((select u.data->>'name' from app.users u where u.id = me), 'Someone') || ' accepted the invitation')
      from (select 'au_' || replace(gen_random_uuid()::text, '-', '') as id) x;
  end loop;

  select coalesce(array_agg(m.tenant_id), '{}') into seats from app.members m where m.user_id = me and m.status = 'active';

  if not full_ then
    full_ := exists (select 1 from app.members m where m.user_id = me and m.updated_at > since)
          or exists (select 1 from app.roles r where r.tenant_id = any (seats) and r.updated_at > since)
          or exists (select 1 from app.clients k where k.tenant_id = any (seats) and k.updated_at > since)
          or exists (select 1 from app.tenants tt where tt.id = any (seats) and tt.updated_at > since)
          or exists (select 1 from app.gone g where g.tbl in ('members', 'roles', 'clients') and g.tenant_id = any (seats) and g.at > since);
    if full_ then since := null; end if;
  end if;

  foreach t in array seats loop
    c := app.ctx(t);
    -- A workspace that is not running shows its name and nothing else.
    continue when c is null;
    live := live || t;
    select coalesce(array_agg(k.id), '{}') into vis from app.clients k where k.tenant_id = t and app.see_client(c, t, k.id);
    for cfg in select * from app.sync_tables order by ord loop
      execute format(
        'select coalesce(jsonb_agg(jsonb_build_object(''id'', x.id, ''rev'', x.rev, ''data'', %s) order by x.seq) filter (where %s), ''[]''::jsonb),
                coalesce(jsonb_agg(x.id) filter (where not (%s)), ''[]''::jsonb)
           from app.%I x
          where x.tenant_id = $2 and ($3 is null or x.updated_at > $3)',
        cfg.mask, cfg.pred, cfg.pred, cfg.tbl)
        into rows_, hidden using c, t, since, vis;
      acc := acc || jsonb_build_object(cfg.name, coalesce(acc->cfg.name, '[]'::jsonb) || rows_);
      if since is not null then
        -- Gone for this person: deleted, or changed into something they may not see.
        hidden := hidden || (select coalesce(jsonb_agg(g.id), '[]'::jsonb) from app.gone g where g.tenant_id = t and g.tbl = cfg.tbl and g.at > since);
        if jsonb_array_length(hidden) > 0 then
          gone_ := gone_ || jsonb_build_object(cfg.name, coalesce(gone_->cfg.name, '[]'::jsonb) || hidden);
        end if;
      end if;
    end loop;
  end loop;

  -- The workspaces themselves (a suspended one still shows, so the app can say so), and the people in them.
  acc := acc || jsonb_build_object('tenants', (
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'rev', x.rev, 'data', x.data) order by x.seq), '[]'::jsonb)
      from app.tenants x where x.id = any (seats) and (since is null or x.updated_at > since)));
  acc := acc || jsonb_build_object('users', (
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'rev', x.rev, 'data', x.data) order by x.seq), '[]'::jsonb)
      from app.users x
     where (x.id = me or exists (select 1 from app.members m where m.user_id = x.id and m.tenant_id = any (live)))
       and (since is null or x.updated_at > since)));
  if since is not null then
    select coalesce(jsonb_agg(g.id), '[]'::jsonb) into hidden from app.gone g where g.tbl = 'users' and g.at > since;
    if jsonb_array_length(hidden) > 0 then gone_ := gone_ || jsonb_build_object('users', hidden); end if;
  end if;

  return jsonb_build_object('me', me, 'at', started, 'full', full_, 'tables', acc, 'gone', gone_);
end $$;

-- ============================================================ push: a set of changes, all or none
-- changes: [{ "t": "tasks", "op": "put" | "del", "tenant": "…", "id": "…", "data": {…}, "rev": 3 }]
-- `rev` is the revision the change was made from; none means the row is new.

create function public.push(changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me text := app.uid();
  ch jsonb;
  name_ text;
  op text;
  t text;
  id_ text;
  n jsonb;
  o jsonb;
  o_rev integer;
  expect integer;
  new_rev integer;
  cfg record;
  c jsonb;
  ctxs jsonb := '{}';
  why text;
  revs jsonb := '[]';
  no constant text := 'You do not have access to do that.';
  moved constant text := 'Someone else changed this while you were working. It has been brought up to date: check it and try again.';
begin
  if me is null then
    perform app.refuse('forbidden', 'This sign-in is not linked to a person in any workspace.');
  end if;
  if jsonb_typeof(changes) <> 'array' then
    perform app.refuse('validation', 'Nothing to save.');
  end if;

  for ch in select * from jsonb_array_elements(changes) loop
    name_ := ch->>'t';
    op := ch->>'op';
    id_ := ch->>'id';
    n := ch->'data';
    expect := (ch->>'rev')::integer;
    if op not in ('put', 'del') or id_ is null then perform app.refuse('validation', 'That change is not one this workspace understands.'); end if;
    if op = 'put' and (jsonb_typeof(n) <> 'object' or n->>'id' is distinct from id_) then perform app.refuse('validation', 'That change is not one this workspace understands.'); end if;

    -- ---- a person's own account
    if name_ = 'users' then
      select u.data, u.rev into o, o_rev from app.users u where u.id = id_ for update;
      if op = 'del' then
        continue when o is null;
        if not exists (select 1 from app.members m where m.status = 'active' and m.user_id = me and app.has(app.ctx(m.tenant_id), 'people.manage'))
           or exists (select 1 from app.members m where m.user_id = id_)
           or exists (select 1 from app.users u where u.id = id_ and u.auth_id is not null) then
          perform app.refuse('forbidden', no);
        end if;
        delete from app.users where id = id_;
      elsif o is null then
        if not exists (select 1 from app.members m where m.status = 'active' and m.user_id = me and app.has(app.ctx(m.tenant_id), 'people.manage')) then
          perform app.refuse('forbidden', no);
        end if;
        insert into app.users (id, data, updated_by) values (id_, n - 'platformAdmin', me);
        revs := revs || jsonb_build_object('t', name_, 'id', id_, 'rev', 1);
      else
        if expect is not null and expect <> o_rev then perform app.refuse('conflict', moved); end if;
        if not (id_ = me or exists (
                  select 1 from app.members mine join app.members theirs on theirs.tenant_id = mine.tenant_id
                   where mine.user_id = me and mine.status = 'active' and theirs.user_id = id_ and app.has(app.ctx(mine.tenant_id), 'people.manage'))) then
          perform app.refuse('forbidden', no);
        end if;
        -- Who someone is to the sign-in does not change from here: the email and the platform flag stay.
        n := (n - 'platformAdmin') || jsonb_build_object('email', o->'email');
        if o ? 'platformAdmin' then n := n || jsonb_build_object('platformAdmin', o->'platformAdmin'); end if;
        update app.users set data = n where id = id_ returning rev into new_rev;
        revs := revs || jsonb_build_object('t', name_, 'id', id_, 'rev', new_rev);
      end if;
      continue;
    end if;

    -- ---- the workspace's own settings
    if name_ = 'tenants' then
      if op <> 'put' then perform app.refuse('forbidden', no); end if;
      select x.data, x.rev into o, o_rev from app.tenants x where x.id = id_ for update;
      c := app.ctx(id_);
      if o is null or c is null or not app.has(c, 'settings.workspace') then perform app.refuse('forbidden', no); end if;
      if expect is not null and expect <> o_rev then perform app.refuse('conflict', moved); end if;
      update app.tenants set data = n || jsonb_build_object('status', o->'status', 'slug', o->'slug') where id = id_ returning rev into new_rev;
      revs := revs || jsonb_build_object('t', name_, 'id', id_, 'rev', new_rev);
      continue;
    end if;

    -- ---- everything that belongs to a tenant
    select * into cfg from app.sync_tables s where s.name = name_;
    if not found then perform app.refuse('validation', 'That cannot be saved here yet.'); end if;
    t := ch->>'tenant';
    if t is null then perform app.refuse('validation', 'That change does not say which workspace it is for.'); end if;
    if not ctxs ? t then ctxs := ctxs || jsonb_build_object(t, coalesce(app.ctx(t), 'null'::jsonb)); end if;
    c := ctxs->t;
    if c is null or jsonb_typeof(c) = 'null' then perform app.refuse('forbidden', 'You are not an active member of that workspace.'); end if;

    execute format('select x.data, x.rev from app.%I x where x.tenant_id = $1 and x.id = $2 for update', cfg.tbl) into o, o_rev using t, id_;

    if op = 'del' then
      continue when o is null;
      why := app.may_write(c, t, name_, 'delete', o, null);
      if why is not null then perform app.refuse('forbidden', why); end if;
      execute format('delete from app.%I where tenant_id = $1 and id = $2', cfg.tbl) using t, id_;
    elsif o is null then
      if expect is not null then perform app.refuse('not_found', 'That record no longer exists.'); end if;
      if n->>'tenantId' is distinct from t then perform app.refuse('forbidden', 'A row for another workspace was refused.'); end if;
      why := app.may_write(c, t, name_, 'insert', null, n);
      if why is not null then perform app.refuse('forbidden', why); end if;
      execute format('insert into app.%I (tenant_id, id, data, updated_by) values ($1, $2, $3, $4)', cfg.tbl) using t, id_, n, me;
      revs := revs || jsonb_build_object('t', name_, 'id', id_, 'rev', 1);
    else
      if expect is null or expect <> o_rev then perform app.refuse('conflict', moved); end if;
      if n->>'tenantId' is distinct from t then perform app.refuse('forbidden', 'A row for another workspace was refused.'); end if;
      why := app.may_write(c, t, name_, 'update', o, n);
      if why is not null then perform app.refuse('forbidden', why); end if;
      n := app.keep_hidden(c, name_, o, n);
      execute format('update app.%I set data = $3 where tenant_id = $1 and id = $2 returning rev', cfg.tbl) into new_rev using t, id_, n;
      revs := revs || jsonb_build_object('t', name_, 'id', id_, 'rev', new_rev);
    end if;

    -- A change to a seat, a role or a client can change what the caller holds: work it out again.
    if name_ in ('members', 'roles', 'clients') then ctxs := ctxs - t; end if;
  end loop;

  -- The links between rows are checked now, so a broken one is refused here in plain words and not at commit.
  set constraints all immediate;
  return jsonb_build_object('at', clock_timestamp(), 'revs', revs);
exception
  when unique_violation then
    raise exception using errcode = 'P0001', message = 'That already exists: someone else added it a moment ago. It has been brought up to date.', detail = 'conflict';
  when foreign_key_violation then
    raise exception using errcode = 'P0001', message = 'Something else still depends on that, so it was not changed.', detail = 'conflict';
end $$;

revoke all on function public.pull(timestamptz) from public, anon;
revoke all on function public.push(jsonb) from public, anon;
grant execute on function public.pull(timestamptz) to authenticated;
grant execute on function public.push(jsonb) to authenticated;
