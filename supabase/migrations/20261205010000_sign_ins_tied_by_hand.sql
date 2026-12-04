-- A sign-in is tied to a person only by the workspace's admin tooling (scripts/workspace.mjs),
-- never by itself.
--
-- Supabase's sign-in service will make an account for any email anybody asks for. The first
-- migration tied a new account to the person with the same email as soon as it appeared, which
-- would let a stranger become a person who had been added to the workspace but had no sign-in
-- yet. Now an account means nothing until the admin tooling writes its id on the person's row.
drop trigger if exists link_app_user on auth.users;
drop function if exists app.link_auth_user();
