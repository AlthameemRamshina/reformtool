-- HR's first day in a workspace that was here before it.
--
-- Two things a workspace needs that the tables alone do not give it, for every workspace
-- already in the database when HR joined it (one seeded later brings its own):
--   * the leave types, without which nobody can ask for leave: the ones the app starts every
--     workspace with (src/data/reform), there to be changed in Settings;
--   * the first day attendance is counted from: the day this runs. Nobody could check in
--     before it, so counting from any earlier day would read everyone as absent on it, and
--     take pay for it.
-- It says what it did. On an empty database it does nothing.

do $$
declare
  t record;
  today text;
  n integer;
begin
  for t in select id, data from app.tenants loop
    if not exists (select 1 from app.leave_types x where x.tenant_id = t.id) then
      insert into app.leave_types (tenant_id, id, data)
      select t.id, x->>'id', x || jsonb_build_object('tenantId', t.id)
        from jsonb_array_elements('[
          {"id": "lt_casual", "name": "Casual leave", "code": "CL",  "paid": true,  "allowance": 12, "carryForwardMax": 0,  "allowHalfDay": true,  "prorate": true,  "tone": "lav",    "position": 0, "archivedAt": null},
          {"id": "lt_sick",   "name": "Sick leave",   "code": "SL",  "paid": true,  "allowance": 12, "carryForwardMax": 0,  "allowHalfDay": true,  "prorate": true,  "tone": "blush",  "position": 1, "archivedAt": null},
          {"id": "lt_earned", "name": "Earned leave", "code": "EL",  "paid": true,  "allowance": 15, "carryForwardMax": 10, "allowHalfDay": false, "prorate": true,  "tone": "mint",   "position": 2, "archivedAt": null},
          {"id": "lt_comp",   "name": "Comp off",     "code": "CO",  "paid": true,  "allowance": 0,  "carryForwardMax": 0,  "allowHalfDay": true,  "prorate": false, "tone": "butter", "position": 3, "archivedAt": null},
          {"id": "lt_lop",    "name": "Loss of pay",  "code": "LOP", "paid": false, "allowance": 0,  "carryForwardMax": 0,  "allowHalfDay": true,  "prorate": false, "tone": "peach",  "position": 4, "archivedAt": null}
        ]'::jsonb) x;
      get diagnostics n = row_count;
      raise notice 'HR start: % leave types added for %', n, t.data->>'name';
    else
      raise notice 'HR start: % already has leave types, left as they are', t.data->>'name';
    end if;
    today := to_char(clock_timestamp() at time zone coalesce(t.data->>'timezone', 'UTC'), 'YYYY-MM-DD');
    if coalesce(t.data->'settings'->>'attendanceFrom', '') < today then
      update app.tenants set data = jsonb_set(data, '{settings,attendanceFrom}', to_jsonb(today)) where id = t.id;
      raise notice 'HR start: attendance for % is counted from % (it was %)', t.data->>'name', today, coalesce(t.data->'settings'->>'attendanceFrom', 'not set');
    else
      raise notice 'HR start: attendance for % is already counted from %', t.data->>'name', t.data->'settings'->>'attendanceFrom';
    end if;
  end loop;
end $$;
