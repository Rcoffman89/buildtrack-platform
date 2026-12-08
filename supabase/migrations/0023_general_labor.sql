-- 0023: General Labor budget category, fed by the helper time clock.
-- Run once in the Supabase SQL editor (never `supabase db push`). Add-only and safe to re-run:
-- every step checks first, and nothing is deleted or rewritten.
--
-- What it does
--   1. spend_categories.time_clock_feed: marks the one category per client that the time clock
--      feeds. The app finds it by this flag, not by its name, so renaming or reordering it in
--      Settings keeps it working.
--   2. Adds "General Labor" (flagged) to the end of every construction client's category list
--      (Hospitality Ops 360 and BuildTrack Demo today). Business clients don't get it: they have
--      no time clock. Its target is left unset.
--   3. New construction clients get it automatically, after the usual 12.
--   4. project_labor_by_week(project_id): helper pay per pay week, worked out live from the time
--      clock, the same way the weekly pay summary does it:
--        - finished shifts only (a shift still clocked in counts once it's clocked out),
--        - voided shifts left out,
--        - whole minutes per shift, then each helper's week total x their hourly rate, rounded
--          to the cent, then added up.
--      Nothing is copied into invoices, so fixing a time or a rate in the Time Clock tab changes
--      the actual straight away and nothing can be counted twice.
--      Any signed-in person in the project's client can call it (members see Actuals), but only
--      admins get hours back: members get pay totals only, never hours or rates.
--
-- To check it: run 0023_general_labor_CHECK.sql (read-only).
-- To undo: run 0023_general_labor_UNDO.sql.

begin;

-- 1. The flag ---------------------------------------------------------------------------------
alter table spend_categories add column if not exists time_clock_feed boolean not null default false;

-- At most one time clock category per client.
create unique index if not exists spend_categories_one_time_clock_feed
  on spend_categories (organization_id) where time_clock_feed;

-- 2. General Labor for existing construction clients ------------------------------------------
-- A construction client that already has a category called General Labor (none today) gets that
-- one flagged instead of a second one added.
update spend_categories s
set time_clock_feed = true
from organizations o
where o.id = s.organization_id
  and o.kind = 'construction'
  and lower(s.name) = 'general labor'
  and not exists (select 1 from spend_categories x where x.organization_id = s.organization_id and x.time_clock_feed);

insert into spend_categories (organization_id, name, sort_order, time_clock_feed)
select o.id,
       'General Labor',
       coalesce((select max(s.sort_order) from spend_categories s where s.organization_id = o.id), 0) + 1,
       true
from organizations o
where o.kind = 'construction'
  and not exists (select 1 from spend_categories s where s.organization_id = o.id and s.time_clock_feed)
  and not exists (select 1 from spend_categories s where s.organization_id = o.id and lower(s.name) = 'general labor')
on conflict do nothing;

-- 3. New construction clients: the 12 standard categories (as before), then General Labor -----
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

    insert into spend_categories (organization_id, name, sort_order, time_clock_feed)
    select new.id, 'General Labor',
           coalesce((select max(s.sort_order) from spend_categories s where s.organization_id = new.id), 0) + 1,
           true
    where not exists (select 1 from spend_categories s where s.organization_id = new.id and s.time_clock_feed)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

-- 4. Labor cost per pay week -------------------------------------------------------------------
create or replace function project_labor_by_week(p_project_id uuid)
returns table (
  week_start date,       -- first day of the pay week (time clock settings; Monday by default)
  hours numeric,         -- finished hours that week (admins only; null for members)
  pay numeric,           -- what those hours cost at each helper's hourly rate
  unpriced_hours numeric,-- hours by helpers with no rate set, not in pay (admins only)
  open_shifts integer    -- shifts started that week and still clocked in (not in hours or pay)
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_org uuid;
  v_admin boolean;
  v_week smallint;
begin
  select p.organization_id into v_org from projects p where p.id = p_project_id;
  if v_org is null then
    return;
  end if;

  if auth.uid() is not null then
    -- A signed-in person: only their own client's projects.
    if v_org is distinct from auth_organization_id() then
      return;
    end if;
    v_admin := coalesce(auth_is_admin(), false);
  else
    -- The server (service role, e.g. the weekly spend email) or the SQL editor.
    v_admin := true;
  end if;

  select s.week_starts_on into v_week from time_clock_settings s where s.project_id = p_project_id;
  v_week := coalesce(v_week, 1);

  return query
  with shifts as (
    select e.crew_member_id,
           (e.clock_in_at at time zone 'America/New_York')::date as work_date,
           e.clock_out_at is null as is_open,
           case when e.clock_out_at is null then 0
                else greatest(0, round(extract(epoch from (e.clock_out_at - e.clock_in_at)) / 60))
           end as mins
    from time_entries e
    where e.project_id = p_project_id
      and not e.voided
  ),
  weeks as (
    select sh.*,
           sh.work_date - ((extract(dow from sh.work_date)::int - v_week + 7) % 7) as ws
    from shifts sh
  ),
  per_helper as (
    select w.ws, w.crew_member_id, c.hourly_rate,
           sum(w.mins) as mins,
           count(*) filter (where w.is_open) as open_n
    from weeks w
    join crew_members c on c.id = w.crew_member_id
    group by w.ws, w.crew_member_id, c.hourly_rate
  )
  select ph.ws,
         case when v_admin then round(sum(ph.mins) / 60.0, 2) end,
         round(sum(case when ph.hourly_rate is not null then round(ph.mins / 60.0 * ph.hourly_rate, 2) else 0 end), 2),
         case when v_admin then round(sum(case when ph.hourly_rate is null then ph.mins else 0 end) / 60.0, 2) end,
         sum(ph.open_n)::integer
  from per_helper ph
  group by ph.ws
  order by ph.ws;
end;
$$;

revoke all on function project_labor_by_week(uuid) from public;
revoke all on function project_labor_by_week(uuid) from anon;
grant execute on function project_labor_by_week(uuid) to authenticated, service_role;

commit;

-- Quick look (read-only): each client's time clock category, then Montego Venue's labor by week.
select o.name as client, s.name as category, s.sort_order, s.time_clock_feed
from spend_categories s join organizations o on o.id = s.organization_id
where s.time_clock_feed
order by o.name;

select * from project_labor_by_week('e2dc01f2-c655-48a6-92b9-a69087f2ea9b');
