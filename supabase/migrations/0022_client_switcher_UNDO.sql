-- Undoes 0022_client_switcher.sql. Run in the Supabase SQL editor.
--
-- First puts every super admin back in their home client (as an admin), so nobody is left in a
-- client they can no longer switch out of. Then restores the two profiles policies exactly as
-- 0005 made them, and removes the switcher functions and the platform_admins table.

begin;

update profiles p
set organization_id = pa.home_organization_id, role = 'admin'
from platform_admins pa
where p.id = pa.user_id
  and pa.home_organization_id is not null
  and p.organization_id is distinct from pa.home_organization_id;

drop policy if exists "org members read profiles" on profiles;
create policy "org members read profiles" on profiles
  for select to authenticated using (organization_id = auth_organization_id());

drop policy if exists "org admins update roles" on profiles;
create policy "org admins update roles" on profiles
  for update to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin())
  with check (organization_id = auth_organization_id());

drop function if exists switch_client(uuid);
drop function if exists my_clients();
drop function if exists profile_hidden_in_client(uuid, uuid);
drop function if exists is_platform_admin(uuid);
drop table if exists platform_admins;

commit;
