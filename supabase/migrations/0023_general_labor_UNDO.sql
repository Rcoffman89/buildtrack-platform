-- Undoes 0023_general_labor.sql. Run in the Supabase SQL editor.
--
-- Takes the General Labor category away only where nothing uses it (no invoice, task or budget
-- target filed under it). If anything does, the category stays as an ordinary category so those
-- rows keep a valid category, and only the time clock link is removed. Time clock shifts and pay
-- are not touched by this file or by 0023.

begin;

drop function if exists project_labor_by_week(uuid);

-- New construction clients go back to the 12 standard categories only (as 0020 made it).
create or replace function seed_org_spend_categories()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.kind = 'construction' then
    insert into spend_categories (organization_id, name, sort_order)
    select new.id, e.name::text, e.ord
    from unnest(enum_range(null::budget_category)) with ordinality as e(name, ord)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

delete from spend_categories s
where s.time_clock_feed
  and not exists (select 1 from invoices i where i.organization_id = s.organization_id and i.category = s.name)
  and not exists (
    select 1 from tasks t join projects p on p.id = t.project_id
    where p.organization_id = s.organization_id and t.category = s.name
  )
  and not exists (
    select 1 from project_category_budgets b join projects p on p.id = b.project_id
    where p.organization_id = s.organization_id and b.category = s.name
  );

drop index if exists spend_categories_one_time_clock_feed;
alter table spend_categories drop column if exists time_clock_feed;

commit;
