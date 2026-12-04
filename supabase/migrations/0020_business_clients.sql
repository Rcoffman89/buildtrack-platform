-- Business clients: lets one BuildTrack organization be a small business (expenses, mileage,
-- reminders) instead of a construction project, with its own spend categories and branding.
-- Built for a photography business that tracks receipts, mileage and tax reminders, but
-- nothing in here is specific to it.
--
-- What it adds (nothing is deleted, and Montego Venue's data and screens stay the same):
--   1. organizations.kind ('construction' for every existing client, 'business' for the new
--      kind) and branding columns: brand_title, brand_accent, brand_header, logo_path. Admins
--      can change their own client's branding, and nothing else on the organizations row.
--   2. A private `branding` storage bucket for logos, at `{organization_id}/...`.
--   3. spend_categories: each client's own category list. Every existing client gets today's
--      12 construction categories in today's order, so the Dashboard, Invoices and the weekly
--      spend email look exactly as they do now. New construction clients get the same 12
--      automatically; a business client starts empty and gets its own list.
--      tasks.category, invoices.category and project_category_budgets.category change from the
--      fixed budget_category list to text, checked against the client's own list instead.
--      Renaming a category renames it on every invoice, task and budget row that uses it.
--      (The budget_category type itself is kept; the undo file uses it.)
--   4. mileage_trips (one row per trip: date, miles, from, to, purpose) and mileage_rates (the
--      per-mile rate for each year, set by an admin; no rate is filled in here).
--   5. tasks.repeat_every ('week', 'month', 'quarter', 'year'): when a repeating task is marked
--      Complete, the next one is created with its dates moved forward. tasks.repeated_from
--      links each one to the task it came from, so completing a task twice can't make two.
--   6. org_invites: lets the invite button put a new person in a client other than the
--      inviting admin's own. Rows are only added from the SQL editor (no app access), so an
--      invite into another client always starts here.
--
-- Run once in the Supabase SQL editor. Running it again is harmless: every step checks first.
-- To check it: run 0020_business_clients_CHECK.sql (read-only).
-- To undo: run 0020_business_clients_UNDO.sql.

begin;

-- ---------------------------------------------------------------------------------------
-- 1. organizations: kind + branding
-- ---------------------------------------------------------------------------------------

alter table organizations add column if not exists kind text not null default 'construction';
alter table organizations add column if not exists brand_title text;
alter table organizations add column if not exists brand_accent text;
alter table organizations add column if not exists brand_header text;
alter table organizations add column if not exists logo_path text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'organizations_kind_check') then
    alter table organizations add constraint organizations_kind_check
      check (kind in ('construction', 'business'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'organizations_brand_title_check') then
    alter table organizations add constraint organizations_brand_title_check
      check (brand_title is null or (length(btrim(brand_title)) between 1 and 60));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'organizations_brand_colors_check') then
    alter table organizations add constraint organizations_brand_colors_check
      check ((brand_accent is null or brand_accent ~ '^#[0-9A-Fa-f]{6}$')
         and (brand_header is null or brand_header ~ '^#[0-9A-Fa-f]{6}$'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'organizations_logo_path_check') then
    alter table organizations add constraint organizations_logo_path_check
      check (logo_path is null or logo_path like id::text || '/%');
  end if;
end $$;

-- Admins may change their own client's branding columns, and only those. Until now nobody
-- could update organizations from the app (there was no update policy), so taking away the
-- table-wide update grant changes nothing that works today.
revoke update on organizations from authenticated;
grant update (brand_title, brand_accent, brand_header, logo_path) on organizations to authenticated;

drop policy if exists "org admins update own branding" on organizations;
create policy "org admins update own branding" on organizations
  for update to authenticated
  using (id = auth_organization_id() and auth_is_admin())
  with check (id = auth_organization_id() and auth_is_admin());

-- ---------------------------------------------------------------------------------------
-- 2. Logo storage: private bucket, `{organization_id}/{file}`. Images only, 2 MB max.
-- ---------------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', false, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "org members read own org branding" on storage.objects;
drop policy if exists "org admins upload own org branding" on storage.objects;

create policy "org members read own org branding" on storage.objects
  for select to authenticated using (
    bucket_id = 'branding' and (storage.foldername(name))[1] = auth_organization_id()::text
  );
create policy "org admins upload own org branding" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'branding' and (storage.foldername(name))[1] = auth_organization_id()::text and auth_is_admin()
  );

-- ---------------------------------------------------------------------------------------
-- 3. Spend categories per client
-- ---------------------------------------------------------------------------------------

create table if not exists spend_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  sort_order integer not null default 0,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  constraint spend_categories_name_check check (
    name = btrim(name) and length(name) between 1 and 60 and lower(name) <> 'uncategorized'
  ),
  constraint spend_categories_org_name_key unique (organization_id, name)
);

-- Same name with different capitals counts as the same category.
create unique index if not exists spend_categories_org_lower_name_idx
  on spend_categories (organization_id, lower(name));

alter table spend_categories enable row level security;

drop policy if exists "org members read spend_categories" on spend_categories;
drop policy if exists "org admins insert spend_categories" on spend_categories;
drop policy if exists "org admins update spend_categories" on spend_categories;

-- Everyone in the client sees its list; only admins add, rename, reorder or hide. There is no
-- delete: a category nobody wants any more is hidden, so old expenses keep their category.
create policy "org members read spend_categories" on spend_categories
  for select to authenticated using (organization_id = auth_organization_id());
create policy "org admins insert spend_categories" on spend_categories
  for insert to authenticated with check (organization_id = auth_organization_id() and auth_is_admin());
create policy "org admins update spend_categories" on spend_categories
  for update to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin())
  with check (organization_id = auth_organization_id() and auth_is_admin());

-- The three category columns become text. Every existing value is one of the 12 fixed names,
-- so every row keeps exactly the value it has now. (Skipped when already text.)
do $$
declare
  t text;
begin
  foreach t in array array['tasks', 'invoices', 'project_category_budgets'] loop
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = t and column_name = 'category' and udt_name = 'budget_category'
    ) then
      execute format('alter table %I alter column category type text using category::text', t);
    end if;
  end loop;
end $$;

-- Existing clients (all construction today) get the 12 categories in today's order. Only
-- clients with no list yet are filled, so running this again never re-adds a category an
-- admin has since renamed.
insert into spend_categories (organization_id, name, sort_order)
select o.id, e.name::text, e.ord
from organizations o
cross join unnest(enum_range(null::budget_category)) with ordinality as e(name, ord)
where o.kind = 'construction'
  and not exists (select 1 from spend_categories s where s.organization_id = o.id)
on conflict do nothing;

-- Safety net: any category already in use that a client's list doesn't have is added to the
-- end of its list, so no existing row can fail the check below.
insert into spend_categories (organization_id, name, sort_order)
select u.organization_id, u.category, 100 + row_number() over (partition by u.organization_id order by u.category)
from (
  select organization_id, category from invoices where category is not null
  union
  select p.organization_id, t.category from tasks t join projects p on p.id = t.project_id where t.category is not null
  union
  select p.organization_id, b.category from project_category_budgets b join projects p on p.id = b.project_id
) u
where not exists (
  select 1 from spend_categories s where s.organization_id = u.organization_id and lower(s.name) = lower(u.category)
)
on conflict do nothing;

-- New construction clients get the 12 categories automatically (scripts/seed-demo.mjs creates
-- the demo client this way). A business client starts with an empty list.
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

drop trigger if exists organizations_after_insert_seed_categories on organizations;
create trigger organizations_after_insert_seed_categories
  after insert on organizations
  for each row execute function seed_org_spend_categories();

-- A category on a task, invoice or budget row must be on that client's list (hidden ones
-- included, so old rows stay valid). Checked only when the category or the row's project
-- changes.
create or replace function check_spend_category()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  org uuid;
begin
  if new.category is null then
    return new;
  end if;
  if tg_table_name = 'invoices' then
    org := new.organization_id;
  else
    select p.organization_id into org from projects p where p.id = new.project_id;
  end if;
  if org is null then
    return new;
  end if;
  if not exists (select 1 from spend_categories s where s.organization_id = org and s.name = new.category) then
    raise exception 'Category "%" is not one of this client''s spend categories', new.category
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_check_spend_category on tasks;
create trigger tasks_check_spend_category
  before insert or update of category, project_id on tasks
  for each row execute function check_spend_category();

drop trigger if exists invoices_check_spend_category on invoices;
create trigger invoices_check_spend_category
  before insert or update of category, organization_id on invoices
  for each row execute function check_spend_category();

drop trigger if exists project_category_budgets_check_spend_category on project_category_budgets;
create trigger project_category_budgets_check_spend_category
  before insert or update of category, project_id on project_category_budgets
  for each row execute function check_spend_category();

-- Renaming a category renames it everywhere that client uses it. A category can't move to
-- another client.
create or replace function spend_categories_before_update()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.organization_id is distinct from old.organization_id then
    raise exception 'A spend category can''t be moved to another client' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function spend_categories_after_rename()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.name is distinct from old.name then
    update invoices set category = new.name
      where organization_id = old.organization_id and category = old.name;
    update tasks t set category = new.name
      from projects p
      where p.id = t.project_id and p.organization_id = old.organization_id and t.category = old.name;
    update project_category_budgets b set category = new.name
      from projects p
      where p.id = b.project_id and p.organization_id = old.organization_id and b.category = old.name;
  end if;
  return null;
end;
$$;

drop trigger if exists spend_categories_before_update on spend_categories;
create trigger spend_categories_before_update
  before update on spend_categories
  for each row execute function spend_categories_before_update();

drop trigger if exists spend_categories_after_rename on spend_categories;
create trigger spend_categories_after_rename
  after update of name on spend_categories
  for each row execute function spend_categories_after_rename();

-- ---------------------------------------------------------------------------------------
-- 4. Mileage
-- ---------------------------------------------------------------------------------------

create table if not exists mileage_trips (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  trip_date date not null,
  miles numeric(8,1) not null check (miles > 0 and miles < 10000),
  start_place text,
  end_place text,
  purpose text,
  created_by uuid references profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

create index if not exists mileage_trips_project_date_idx on mileage_trips (project_id, trip_date);

alter table mileage_trips enable row level security;

drop policy if exists "org members read mileage_trips" on mileage_trips;
drop policy if exists "org members insert mileage_trips" on mileage_trips;
drop policy if exists "org members update mileage_trips" on mileage_trips;
drop policy if exists "org members delete mileage_trips" on mileage_trips;

-- Same permission shape as invoices, plus a check that the project belongs to the same client.
create policy "org members read mileage_trips" on mileage_trips
  for select to authenticated using (organization_id = auth_organization_id());
create policy "org members insert mileage_trips" on mileage_trips
  for insert to authenticated with check (
    organization_id = auth_organization_id()
    and exists (select 1 from projects p where p.id = mileage_trips.project_id and p.organization_id = auth_organization_id())
  );
create policy "org members update mileage_trips" on mileage_trips
  for update to authenticated
  using (organization_id = auth_organization_id())
  with check (
    organization_id = auth_organization_id()
    and exists (select 1 from projects p where p.id = mileage_trips.project_id and p.organization_id = auth_organization_id())
  );
create policy "org members delete mileage_trips" on mileage_trips
  for delete to authenticated using (organization_id = auth_organization_id());

-- The per-mile rate for each year, set by an admin in Settings. A trip's dollar value is its
-- miles times the rate for its year; with no rate for that year, only miles are shown.
create table if not exists mileage_rates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  year integer not null check (year between 2000 and 2100),
  rate_per_mile numeric(6,4) not null check (rate_per_mile > 0 and rate_per_mile < 10),
  created_at timestamptz not null default now(),
  constraint mileage_rates_org_year_key unique (organization_id, year)
);

alter table mileage_rates enable row level security;

drop policy if exists "org members read mileage_rates" on mileage_rates;
drop policy if exists "org admins insert mileage_rates" on mileage_rates;
drop policy if exists "org admins update mileage_rates" on mileage_rates;

create policy "org members read mileage_rates" on mileage_rates
  for select to authenticated using (organization_id = auth_organization_id());
create policy "org admins insert mileage_rates" on mileage_rates
  for insert to authenticated with check (organization_id = auth_organization_id() and auth_is_admin());
create policy "org admins update mileage_rates" on mileage_rates
  for update to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin())
  with check (organization_id = auth_organization_id() and auth_is_admin());

-- ---------------------------------------------------------------------------------------
-- 5. Repeating tasks (reminders)
-- ---------------------------------------------------------------------------------------

alter table tasks add column if not exists repeat_every text;
alter table tasks add column if not exists repeated_from uuid references tasks(id) on delete set null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tasks_repeat_every_check') then
    alter table tasks add constraint tasks_repeat_every_check
      check (repeat_every is null or repeat_every in ('week', 'month', 'quarter', 'year'));
  end if;
end $$;

create index if not exists tasks_repeated_from_idx on tasks (repeated_from);

-- When a repeating task first reaches Complete, add the next one: same title, category, notes
-- and repeat, status Not Started, start and due dates moved forward by one step (from the due
-- date, or from today when it has none). Only one next task per task, ever.
create or replace function tasks_create_next_repeat()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  step interval;
  base date;
begin
  if new.repeat_every is null
     or new.status is distinct from 'Complete'
     or old.status is not distinct from 'Complete' then
    return null;
  end if;
  if exists (select 1 from tasks t where t.repeated_from = new.id) then
    return null;
  end if;

  step := case new.repeat_every
    when 'week' then interval '7 days'
    when 'month' then interval '1 month'
    when 'quarter' then interval '3 months'
    else interval '1 year'
  end;
  base := coalesce(new.due_date, current_date);

  insert into tasks (
    project_id, title, category, status, milestone, notes, assigned_to, vendor_id,
    estimated_cost, start_date, due_date, repeat_every, repeated_from
  ) values (
    new.project_id, new.title, new.category, 'Not Started', new.milestone, new.notes,
    new.assigned_to, new.vendor_id, new.estimated_cost,
    case when new.start_date is not null then (new.start_date + step)::date end,
    (base + step)::date, new.repeat_every, new.id
  );
  return null;
end;
$$;

drop trigger if exists tasks_after_complete_repeat on tasks;
create trigger tasks_after_complete_repeat
  after update of status on tasks
  for each row execute function tasks_create_next_repeat();

-- ---------------------------------------------------------------------------------------
-- 6. Invites into a specific client
-- ---------------------------------------------------------------------------------------

-- One pending invite per email. The invite function (netlify/functions/invite-user.mjs) reads
-- this with the service key: when an admin invites an email that has a pending row here, the
-- new user joins that row's client with that row's role (not the admin's own client), and the
-- row is stamped sent_at. RLS is on with no policies, so the app can't read or write it.
create table if not exists org_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and position('@' in email) > 1),
  role text not null default 'member' check (role in ('admin', 'member')),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create unique index if not exists org_invites_pending_email_idx
  on org_invites (email) where sent_at is null;

alter table org_invites enable row level security;
revoke all on org_invites from anon, authenticated;

commit;

-- Quick check (read-only): every client's category count, and the kind of each client.
select o.name, o.kind, count(s.id) as categories
from organizations o
left join spend_categories s on s.organization_id = o.id
group by o.name, o.kind
order by o.name;
