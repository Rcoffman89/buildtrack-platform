-- Read-only checks for 0025_client_name.sql. Changes nothing. Run in the Supabase SQL editor
-- after 0025; each query says what it should show.

-- 1. What the app's signed-in users may update on organizations: 5 rows, the 4 branding
--    columns from 0020 plus name.
select column_name, privilege_type
from information_schema.column_privileges
where table_schema = 'public' and table_name = 'organizations' and grantee = 'authenticated'
  and privilege_type = 'UPDATE'
order by column_name;

-- 2. The rule for which rows can be updated is still the one from 0020 (1 row): own client,
--    admins only.
select policyname, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'organizations' and cmd = 'UPDATE';

-- 3. The name rule (1 row).
select conname, pg_get_constraintdef(oid) as rule
from pg_constraint
where conrelid = 'public.organizations'::regclass and conname = 'organizations_name_check';

-- 4. Every client and its name, unchanged by the script (one row per client).
select name, kind from organizations order by name;
