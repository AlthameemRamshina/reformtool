-- Sign-ins looked after from the app, by the workspace's owner.
--
-- Until now a person's sign-in was made, and their first password set, only by the admin script
-- on somebody's machine. These two functions let the owner do both from Settings → People:
--
--   sign_ins(t)                       who in the workspace has a sign-in, and who has had a password set
--   set_sign_in(t, person, password)  set a person's password, making their sign-in first if they have none
--
-- Only an owner may call either. Setting someone's password is signing in as them, so it is
-- kept to the one role nobody can be given by anyone else. A person who also sits in another
-- workspace is left alone: one workspace's owner must not open another's door.
--
-- A sign-in made here is written the way Supabase's own admin tool writes one (the same
-- columns, the empty strings where it leaves empty strings), with the email already
-- confirmed: the owner vouches for the address, and nothing is emailed.

create function public.sign_ins(t text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c jsonb := app.ctx(t);
begin
  if c is null or not (c->>'owner')::boolean then
    perform app.refuse('forbidden', 'Only an owner can look at people''s sign-ins.');
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'userId', m.user_id,
             'account', a.id is not null,
             'password', a.id is not null and coalesce(a.raw_app_meta_data ? 'password_set_at', false)) order by m.user_id), '[]'::jsonb)
      from app.members m
      join app.users u on u.id = m.user_id
      left join auth.users a on a.id = u.auth_id
     where m.tenant_id = t);
end $$;

create function public.set_sign_in(t text, person text, new_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c jsonb := app.ctx(t);
  me text;
  seat jsonb;
  target app.users%rowtype;
  mail text;
  account uuid;
  made boolean := false;
  now_ timestamptz := now();
begin
  if c is null or not (c->>'owner')::boolean then
    perform app.refuse('forbidden', 'Only an owner can set someone''s password.');
  end if;
  me := c->>'me';
  select m.data into seat from app.members m where m.tenant_id = t and m.user_id = person;
  if seat is null then
    perform app.refuse('not_found', 'That person is not in this workspace.');
  end if;
  if seat->>'status' = 'deactivated' then
    perform app.refuse('validation', 'This person has left. Reactivate them before giving them a way in.');
  end if;
  if exists (select 1 from app.members m where m.user_id = person and m.tenant_id <> t) then
    perform app.refuse('forbidden', 'This person also belongs to another workspace, so only they can set their password.');
  end if;
  select * into target from app.users u where u.id = person for update;
  if coalesce((target.data->>'platformAdmin')::boolean, false) then
    perform app.refuse('forbidden', 'This account is not a workspace''s to change.');
  end if;
  mail := target.email;
  if mail is null or mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    perform app.refuse('validation', 'Give this person an email address first: it is what they sign in with.');
  end if;
  if new_password is null or length(new_password) < 10 then
    perform app.refuse('validation', 'Use at least 10 characters.');
  end if;
  if length(new_password) > 72 then
    perform app.refuse('validation', 'Use 72 characters at most.');
  end if;

  -- An account on this address that is tied to nobody is a stranger's (anyone can ask Supabase
  -- for one): it goes. One that is tied to somebody else is theirs, and stops this.
  delete from auth.users a
   where lower(a.email) = mail and a.id is distinct from target.auth_id
     and not exists (select 1 from app.users u where u.auth_id = a.id);
  if exists (select 1 from auth.users a where lower(a.email) = mail and a.id is distinct from target.auth_id) then
    perform app.refuse('conflict', 'Somebody else already signs in with that email address.');
  end if;

  account := target.auth_id;
  if account is null then
    account := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values ('00000000-0000-0000-0000-000000000000', account, 'authenticated', 'authenticated', mail,
            extensions.crypt(new_password, extensions.gen_salt('bf', 10)), now_,
            '', '', '', '',
            jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'password_set_at', now_),
            jsonb_build_object('email_verified', true), now_, now_);
    insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
    values (account::text, account,
            jsonb_build_object('sub', account::text, 'email', mail, 'email_verified', false, 'phone_verified', false),
            'email', now_, now_);
    update app.users set auth_id = account where id = person;
    made := true;
  else
    update auth.users a
       set encrypted_password = extensions.crypt(new_password, extensions.gen_salt('bf', 10)),
           email = mail,
           email_confirmed_at = coalesce(a.email_confirmed_at, now_),
           raw_app_meta_data = coalesce(a.raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('password_set_at', now_),
           updated_at = now_
     where a.id = account;
    update auth.identities i
       set identity_data = i.identity_data || jsonb_build_object('email', mail), updated_at = now_
     where i.user_id = account and i.provider = 'email';
    -- Whoever was signed in with the old password is signed out; the owner changing their own stays in.
    if person <> me then
      delete from auth.sessions s where s.user_id = account;
    end if;
  end if;
  return jsonb_build_object('created', made, 'email', mail);
end $$;

revoke all on function public.sign_ins(text) from public, anon;
revoke all on function public.set_sign_in(text, text, text) from public, anon;
grant execute on function public.sign_ins(text) to authenticated;
grant execute on function public.set_sign_in(text, text, text) to authenticated;
