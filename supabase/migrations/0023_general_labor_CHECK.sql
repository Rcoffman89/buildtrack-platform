-- Read-only checks for 0023_general_labor.sql. Changes nothing. Run in the Supabase SQL editor
-- after 0023; each query says what it should show.

-- 1. The flag column and the labor function exist (2 rows).
select 'column' as kind, column_name as name
from information_schema.columns
where table_schema = 'public' and table_name = 'spend_categories' and column_name = 'time_clock_feed'
union all
select 'function', proname
from pg_proc
where pronamespace = 'public'::regnamespace and proname = 'project_labor_by_week';

-- 2. One time clock category per construction client, none for business clients.
--    Expect: Hospitality Ops 360 and BuildTrack Demo, each "General Labor", sort_order 13.
select o.name as client, o.kind, s.name as category, s.sort_order, s.hidden
from spend_categories s
join organizations o on o.id = s.organization_id
where s.time_clock_feed
order by o.name;

-- 3. No construction client is missing it (expect 0 rows).
select o.name
from organizations o
where o.kind = 'construction'
  and not exists (select 1 from spend_categories s where s.organization_id = o.id and s.time_clock_feed);

-- 4. Everything else in the category lists is unchanged: 12 per construction client, plus 1 for
--    General Labor = 13; the photography client keeps its 28.
select o.name as client, count(*) as categories
from spend_categories s join organizations o on o.id = s.organization_id
group by o.name
order by o.name;

-- 5. Montego Venue labor by pay week. With the shifts on the clock as of Dec 8 this shows
--    Nov 30 (the 10-minute test shift, $1.67) and Dec 7 (Pedro and Benjamin, 17.93 h, $412.46,
--    2 shifts still running). Pay should match the Week view on the Time Clock tab.
select * from project_labor_by_week('e2dc01f2-c655-48a6-92b9-a69087f2ea9b');

-- 6. Who can run the function: authenticated and service_role yes, anon no.
select has_function_privilege('authenticated', 'project_labor_by_week(uuid)', 'execute') as authenticated,
       has_function_privilege('service_role', 'project_labor_by_week(uuid)', 'execute') as service_role,
       has_function_privilege('anon', 'project_labor_by_week(uuid)', 'execute') as anon;
