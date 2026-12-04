-- Read-only checks for 0022_client_switcher.sql. Changes nothing. Run in the Supabase SQL
-- editor after 0022; each query says what it should show.

-- 1. The new table and functions exist (5 rows: platform_admins plus 4 functions).
select 'table' as kind, table_name as name
from information_schema.tables
where table_schema = 'public' and table_name = 'platform_admins'
union all
select 'function', proname
from pg_proc
where pronamespace = 'public'::regnamespace
  and proname in ('is_platform_admin', 'profile_hidden_in_client', 'my_clients', 'switch_client')
order by kind, name;

-- 2. The two profiles policies (2 rows). The read rule mentions profile_hidden_in_client and
--    the update rule mentions is_platform_admin.
select policyname, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'profiles'
order by policyname;

-- 3. Super admins and their home client. Empty until a super admin is added.
select p.email, home.name as home_client, cur.name as current_client
from platform_admins pa
join profiles p on p.id = pa.user_id
left join organizations home on home.id = pa.home_organization_id
left join organizations cur on cur.id = p.organization_id
order by p.email;

-- 4. Everyone else is still in the client they were in (one row per client with its count).
select o.name as client, count(*) as people
from profiles p
left join organizations o on o.id = p.organization_id
where p.id not in (select user_id from platform_admins)
group by o.name
order by o.name;
