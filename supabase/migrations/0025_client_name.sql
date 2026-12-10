-- Client name box on the Settings page: lets a client's admins rename their own client.
--
-- What this adds:
--   1. The app's signed-in users may update organizations.name. Which rows they may change is
--      still decided by the policy from 0020, "org admins update own branding": only their own
--      client, and only when they're an admin there. A super admin who has switched into a client
--      is an admin there, so they can rename it too. Nobody else can.
--   2. A name has to be 1 to 80 characters, with no spaces at either end (the app trims them).
--
-- Nothing looks a client up by its name, so renaming leaves projects, people, spend and emails
-- as they are. The client switcher and invite emails show the new name.
--
-- Needs 0020. Run once in the Supabase SQL editor (BuildTrack project). Running it again is
-- harmless. Nothing is deleted.
-- To check it: run 0025_client_name_CHECK.sql (read-only).
-- To undo: run 0025_client_name_UNDO.sql.

begin;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'organizations'
      and policyname = 'org admins update own branding'
  ) then
    raise exception 'Run 0020_business_clients.sql first. Nothing was changed.';
  end if;

  if exists (
    select 1 from organizations
    where name <> btrim(name) or length(btrim(name)) not between 1 and 80
  ) then
    raise exception 'A client name is blank, over 80 characters or has spaces at an end. Fix it first. Nothing was changed.';
  end if;

  if not exists (select 1 from pg_constraint where conname = 'organizations_name_check') then
    alter table organizations add constraint organizations_name_check
      check (name = btrim(name) and length(name) between 1 and 80);
  end if;
end $$;

grant update (name) on organizations to authenticated;

commit;
