-- Undo for 0020_business_clients.sql. Puts the database back the way it was before 0020.
--
-- It refuses to run (and changes nothing) while anything only 0020 can hold is in use: a
-- business client, a mileage trip or rate, a pending or sent invite in org_invites, a
-- repeating task, a category that isn't one of the 12 construction names, or a logo set on a
-- client. Undoing then would throw that data away. The error lists what it found.
--
-- Left in place on purpose: the empty `branding` storage bucket (Supabase blocks deleting
-- storage rows from SQL; delete it from the Storage page if wanted), and the budget_category
-- type, which 0014 created and the columns go back to.
--
-- Run in the Supabase SQL editor. Running it again after it has worked is harmless.

begin;

do $$
declare
  found text := '';
  n bigint;
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'organizations' and column_name = 'kind') then
    execute 'select count(*) from organizations where kind = ''business''' into n;
    if n > 0 then found := found || format(' %s business client(s);', n); end if;
    execute 'select count(*) from organizations where logo_path is not null' into n;
    if n > 0 then found := found || format(' %s client logo(s);', n); end if;
  end if;

  if to_regclass('public.mileage_trips') is not null then
    execute 'select count(*) from mileage_trips' into n;
    if n > 0 then found := found || format(' %s mileage trip(s);', n); end if;
  end if;

  if to_regclass('public.mileage_rates') is not null then
    execute 'select count(*) from mileage_rates' into n;
    if n > 0 then found := found || format(' %s mileage rate(s);', n); end if;
  end if;

  if to_regclass('public.org_invites') is not null then
    execute 'select count(*) from org_invites' into n;
    if n > 0 then found := found || format(' %s invite row(s);', n); end if;
  end if;

  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'tasks' and column_name = 'repeat_every') then
    execute 'select count(*) from tasks where repeat_every is not null or repeated_from is not null' into n;
    if n > 0 then found := found || format(' %s repeating task(s);', n); end if;
  end if;

  select count(*) into n from (
    select category::text as category from tasks where category is not null
    union all select category::text from invoices where category is not null
    union all select category::text from project_category_budgets
  ) c
  where c.category not in (select e::text from unnest(enum_range(null::budget_category)) e);
  if n > 0 then found := found || format(' %s row(s) with a category outside the 12 construction names;', n); end if;

  if found <> '' then
    raise exception 'Undo stopped, nothing changed. Still in use:%', found;
  end if;
end $$;

-- Triggers first (the category columns can't change type while a trigger watches them).
drop trigger if exists tasks_after_complete_repeat on tasks;
drop trigger if exists tasks_check_spend_category on tasks;
drop trigger if exists invoices_check_spend_category on invoices;
drop trigger if exists project_category_budgets_check_spend_category on project_category_budgets;
drop trigger if exists spend_categories_before_update on spend_categories;
drop trigger if exists spend_categories_after_rename on spend_categories;
drop trigger if exists organizations_after_insert_seed_categories on organizations;

-- Category columns back to the fixed list. Every value was checked above.
do $$
declare
  t text;
begin
  foreach t in array array['tasks', 'invoices', 'project_category_budgets'] loop
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = t and column_name = 'category' and udt_name = 'text'
    ) then
      execute format('alter table %I alter column category type budget_category using category::budget_category', t);
    end if;
  end loop;
end $$;

drop function if exists tasks_create_next_repeat();
drop function if exists check_spend_category();
drop function if exists spend_categories_before_update();
drop function if exists spend_categories_after_rename();
drop function if exists seed_org_spend_categories();

drop table if exists mileage_trips;
drop table if exists mileage_rates;
drop table if exists org_invites;
drop table if exists spend_categories;

alter table tasks drop column if exists repeated_from;
alter table tasks drop column if exists repeat_every;

drop policy if exists "org members read own org branding" on storage.objects;
drop policy if exists "org admins upload own org branding" on storage.objects;

drop policy if exists "org admins update own branding" on organizations;
alter table organizations drop column if exists logo_path;
alter table organizations drop column if exists brand_header;
alter table organizations drop column if exists brand_accent;
alter table organizations drop column if exists brand_title;
alter table organizations drop column if exists kind;
-- Before 0020 the authenticated role had the table-wide update grant (with no update policy,
-- so no row could be updated from the app). Put it back as it was.
grant update on organizations to authenticated;

commit;

-- Check: the three category columns should read budget_category again.
select table_name, column_name, udt_name
from information_schema.columns
where table_schema = 'public' and column_name = 'category'
  and table_name in ('tasks', 'invoices', 'project_category_budgets')
order by table_name;
