-- A person's time entries are their own.
--
-- The timer on a task (start, pause, stop) is a state of a time entry: `data->'timer'`, which
-- needs no column, since a row is the app's own row. What it needs is that the entry can always
-- be written by the person whose time it is. Until now changing an entry took being on its task
-- at that moment, so someone taken off a task while their timer ran could not stop it, and could
-- not correct what they had logged there. And the check read only the new row, so an entry could
-- be taken over by anyone on the task who wrote their own name on it.
--
--   * an entry is changed only by the person whose time it is;
--   * putting time on a task, new or moved there from another, still takes being on that task
--     (or being able to edit it): the same rule as before, mirrored by `mayLogTime`;
--   * an entry that stays on its task is its person's to change: its time, its remark, its timer.
--
-- The rest of the function is as it was: a migration that changes `may_write` restates it whole.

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
