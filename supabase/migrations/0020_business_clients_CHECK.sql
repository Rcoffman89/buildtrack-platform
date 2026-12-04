-- Read-only checks for 0020_business_clients.sql. Changes nothing. Run in the Supabase SQL
-- editor after 0020; each query says what it should show.

-- 1. The three category columns are text now (3 rows, udt_name = text).
select table_name, column_name, udt_name
from information_schema.columns
where table_schema = 'public' and column_name = 'category'
  and table_name in ('tasks', 'invoices', 'project_category_budgets')
order by table_name;

-- 2. Every client and its category list. Hospitality Ops 360 and BuildTrack Demo: kind
--    construction, the 12 categories in today's order (Design first, Other last).
select o.name, o.kind, count(s.id) as categories,
       string_agg(s.name, ', ' order by s.sort_order) as list
from organizations o
left join spend_categories s on s.organization_id = o.id
group by o.name, o.kind
order by o.name;

-- 3. Rows whose category isn't on their client's list. Should return no rows.
select 'invoice' as row_type, i.id, i.category
from invoices i
where i.category is not null
  and not exists (select 1 from spend_categories s where s.organization_id = i.organization_id and s.name = i.category)
union all
select 'task', t.id, t.category
from tasks t join projects p on p.id = t.project_id
where t.category is not null
  and not exists (select 1 from spend_categories s where s.organization_id = p.organization_id and s.name = t.category)
union all
select 'budget', b.id, b.category
from project_category_budgets b join projects p on p.id = b.project_id
where not exists (select 1 from spend_categories s where s.organization_id = p.organization_id and s.name = b.category);

-- 4. Montego Venue spend by category, to compare with the app. On Dec 4 2026 (before 0020)
--    it was: Approvals/Permits 2 / 7,345.00; Design 14 / 73,688.36; Foundation 2 / 9,343.24;
--    MEP 6 / 43,010.15; Other 14 / 13,011.79. Invoices added since then change these.
select i.category, count(*) as invoices, sum(i.amount) as total
from invoices i join projects p on p.id = i.project_id
where p.name = 'Montego Venue'
group by i.category
order by i.category;

-- 5. New tables with row-level security on, and how many policies each has.
--    spend_categories 3, mileage_trips 4, mileage_rates 3, org_invites 0 (no app access).
select c.relname as table_name, c.relrowsecurity as rls_on,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('spend_categories', 'mileage_trips', 'mileage_rates', 'org_invites')
order by c.relname;

-- 6. Triggers added by 0020: 7 triggers, shown as 10 rows (insert and update listed separately).
select event_object_table as table_name, trigger_name, action_timing, event_manipulation
from information_schema.triggers
where trigger_schema = 'public'
  and trigger_name in (
    'tasks_after_complete_repeat', 'tasks_check_spend_category', 'invoices_check_spend_category',
    'project_category_budgets_check_spend_category', 'spend_categories_before_update',
    'spend_categories_after_rename', 'organizations_after_insert_seed_categories'
  )
order by table_name, trigger_name;

-- 7. Logo bucket: one private row, 2 MB limit, png/jpeg/webp.
select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'branding';

-- 8. What the app's signed-in users may update on organizations: only the 4 branding columns.
select column_name, privilege_type
from information_schema.column_privileges
where table_schema = 'public' and table_name = 'organizations' and grantee = 'authenticated'
  and privilege_type = 'UPDATE'
order by column_name;
