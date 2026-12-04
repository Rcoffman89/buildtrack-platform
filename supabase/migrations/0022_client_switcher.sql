-- Super admin client switcher: lets a super admin login move between clients from the top bar.
--
-- Every login still belongs to one client at a time (profiles.organization_id), and every
-- policy keeps keying off that, so nothing about what a client can see changes. What this adds:
--   1. platform_admins: the super admin logins, each with its home client. Rows are only added
--      from the SQL editor (no app access to the table at all).
--   2. A super admin is in every client, new ones included, without a row per client:
--      my_clients() lists every client for a super admin (and nothing for anyone else), and
--      switch_client() moves a super admin into any client as an admin.
--   3. A super admin is invisible in every client but their home one: other people there don't
--      see them in Manage Users or anywhere else profiles are listed, and no client admin can
--      change a super admin's role.
--
-- Needs 0020 (organizations.kind). Run once in the Supabase SQL editor. Running it again is
-- harmless. Nothing is deleted; the two profiles policies are replaced with stricter versions.
-- To check it: run 0022_client_switcher_CHECK.sql (read-only).
-- To undo: run 0022_client_switcher_UNDO.sql.

begin;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'organizations' and column_name = 'kind'
  ) then
    raise exception 'Run 0020_business_clients.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- 1. platform_admins

create table if not exists platform_admins (
  user_id uuid primary key references profiles(id) on delete cascade,
  -- The client where this login is a normal, visible member. Everywhere else it's invisible.
  home_organization_id uuid references organizations(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table platform_admins enable row level security;
-- No policies on purpose: the app can't read or change this table. Only the SQL editor and the
-- security definer functions below use it.

-- ---------------------------------------------------------------------------------------
-- 2. Helper checks used by the profiles policies

-- True when this login is a super admin.
create or replace function is_platform_admin(uid uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from platform_admins where user_id = uid);
$$;

-- True when this profile is a super admin visiting a client that isn't their home one.
create or replace function profile_hidden_in_client(uid uuid, org uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from platform_admins
    where user_id = uid and home_organization_id is distinct from org
  );
$$;

revoke all on function is_platform_admin(uuid) from public, anon;
revoke all on function profile_hidden_in_client(uuid, uuid) from public, anon;
grant execute on function is_platform_admin(uuid) to authenticated;
grant execute on function profile_hidden_in_client(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 3. profiles: same rules as 0005, plus the two super admin rules

drop policy if exists "org members read profiles" on profiles;
create policy "org members read profiles" on profiles
  for select to authenticated using (
    organization_id = auth_organization_id()
    and (id = auth.uid() or not profile_hidden_in_client(id, organization_id))
  );

drop policy if exists "org admins update roles" on profiles;
create policy "org admins update roles" on profiles
  for update to authenticated
  using (
    organization_id = auth_organization_id()
    and auth_is_admin()
    and (id = auth.uid() or not is_platform_admin(id))
  )
  with check (organization_id = auth_organization_id());

-- ---------------------------------------------------------------------------------------
-- 4. The switcher

-- Every client, for a super admin (home client first, then by name); nothing for anyone else,
-- so the switcher only ever shows for a super admin.
create or replace function my_clients()
returns table (id uuid, name text, kind text, is_current boolean)
language sql stable security definer
set search_path = public
as $$
  select o.id, o.name, o.kind,
         o.id = (select p.organization_id from profiles p where p.id = auth.uid())
  from organizations o
  join platform_admins pa on pa.user_id = auth.uid()
  order by coalesce(o.id = pa.home_organization_id, false) desc, o.name;
$$;

-- Moves the signed-in super admin into a client, as an admin there.
create or replace function switch_client(target uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first.';
  end if;
  if not exists (select 1 from platform_admins where user_id = auth.uid()) then
    raise exception 'Only a super admin can switch clients.';
  end if;
  if not exists (select 1 from organizations where id = target) then
    raise exception 'That client doesn''t exist.';
  end if;
  update profiles set organization_id = target, role = 'admin' where id = auth.uid();
end;
$$;

revoke all on function my_clients() from public, anon;
revoke all on function switch_client(uuid) from public, anon;
grant execute on function my_clients() to authenticated;
grant execute on function switch_client(uuid) to authenticated;

commit;

-- Ask the API to pick up the new functions now rather than in a few minutes.
notify pgrst, 'reload schema';
