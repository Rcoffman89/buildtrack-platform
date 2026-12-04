-- 0021: Time clock for contractor helpers.
-- Run once in the Supabase SQL editor (never `supabase db push`). Add-only and safe to re-run:
-- it creates new tables and policies and changes nothing that already exists.
--
-- How it fits together
--   crew_members         the helpers. Each one has a secret clock_token; their personal link is
--                        <site>/clock/<clock_token>. Helpers have NO BuildTrack login, so none of
--                        the org-wide "members can read" policies ever apply to them.
--   time_entries         one row per shift: clock in, clock out, where they tapped, and an edit
--                        trail (what the phone recorded before an admin fixed it, who, why).
--   time_clock_settings  per project: who gets the reports, pay week, report times, location rule.
--   time_clock_report_log  one row per scheduled email sent, so a retried run never sends twice.
--
-- Who can see what
--   Every table here is admins-only (org admins of the project's organization). Members can't
--   read helpers, hours or pay rates. Helpers reach their own clock only through the Netlify
--   function netlify/functions/time-clock.mjs, which looks them up by their token and returns
--   their own status and hours, never a rate and never anyone else's data.
--   Nothing here has a delete policy: a helper who leaves is switched off (active = false), and a
--   wrong shift is voided (voided = true), so pay records are never lost.

-- 1. Helpers ---------------------------------------------------------------------------------
create table if not exists crew_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null references projects(id) on delete restrict,
  name text not null check (length(btrim(name)) > 0),
  phone text,
  hourly_rate numeric(8,2) check (hourly_rate is null or hourly_rate >= 0),
  -- 64 hex characters of randomness (two v4 UUIDs). Unguessable; "New link" in the app replaces it.
  clock_token text not null unique
    default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  created_by uuid references profiles(id) on delete set null default auth.uid()
);

create index if not exists crew_members_project_idx on crew_members(project_id);

-- 2. Shifts ----------------------------------------------------------------------------------
create table if not exists time_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null references projects(id) on delete restrict,
  crew_member_id uuid not null references crew_members(id) on delete restrict,
  clock_in_at timestamptz not null,
  clock_out_at timestamptz,
  -- Where the phone was when they tapped (null when location is off or they said no).
  in_lat double precision,
  in_lng double precision,
  in_accuracy_m real,
  in_distance_m real, -- metres from the site point in settings, when one is set
  out_lat double precision,
  out_lng double precision,
  out_accuracy_m real,
  out_distance_m real,
  in_source text not null default 'phone' check (in_source in ('phone', 'admin')),
  out_source text check (out_source in ('phone', 'admin')),
  -- What the phone recorded before an admin changed it (filled in automatically, see trigger).
  original_clock_in_at timestamptz,
  original_clock_out_at timestamptz,
  edited_by uuid references profiles(id) on delete set null,
  edited_at timestamptz,
  edit_reason text,
  voided boolean not null default false,
  created_at timestamptz not null default now(),
  constraint time_entries_out_after_in check (clock_out_at is null or clock_out_at > clock_in_at)
);

-- A helper can only be on the clock once at a time (also stops a double tap making two shifts).
create unique index if not exists time_entries_one_open_shift
  on time_entries(crew_member_id) where clock_out_at is null and not voided;
create index if not exists time_entries_project_in_idx on time_entries(project_id, clock_in_at);
create index if not exists time_entries_member_in_idx on time_entries(crew_member_id, clock_in_at);

-- Keep what the phone first recorded whenever a time is changed afterwards.
create or replace function time_entries_keep_original()
returns trigger
language plpgsql
as $$
begin
  if new.clock_in_at is distinct from old.clock_in_at and old.original_clock_in_at is null then
    new.original_clock_in_at := old.clock_in_at;
  end if;
  if old.clock_out_at is not null
     and new.clock_out_at is distinct from old.clock_out_at
     and old.original_clock_out_at is null then
    new.original_clock_out_at := old.clock_out_at;
  end if;
  return new;
end;
$$;

drop trigger if exists time_entries_before_update on time_entries;
create trigger time_entries_before_update
  before update on time_entries
  for each row execute function time_entries_keep_original();

-- 3. Settings (one row per project) ----------------------------------------------------------
create table if not exists time_clock_settings (
  project_id uuid primary key references projects(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  report_emails text[] not null default '{}',
  week_starts_on smallint not null default 1 check (week_starts_on between 0 and 6), -- 0 Sun, 1 Mon … 6 Sat
  daily_report_hour smallint not null default 19 check (daily_report_hour between 0 and 23),  -- Eastern
  weekly_report_hour smallint not null default 6 check (weekly_report_hour between 0 and 23), -- Eastern
  location_mode text not null default 'record' check (location_mode in ('off', 'record', 'require')),
  site_lat double precision,
  site_lng double precision,
  site_radius_m integer not null default 250 check (site_radius_m between 25 and 5000),
  updated_at timestamptz not null default now(),
  updated_by uuid references profiles(id) on delete set null default auth.uid()
);

-- 4. Sent-report log -------------------------------------------------------------------------
create table if not exists time_clock_report_log (
  id bigint generated always as identity primary key,
  project_id uuid not null references projects(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  kind text not null check (kind in ('daily', 'weekly')),
  period_start date not null,
  recipients text[] not null default '{}',
  sent_at timestamptz not null default now(),
  unique (project_id, kind, period_start)
);

-- 5. Row level security: admins of the project's organization only ---------------------------
alter table crew_members enable row level security;
alter table time_entries enable row level security;
alter table time_clock_settings enable row level security;
alter table time_clock_report_log enable row level security;

-- crew_members
drop policy if exists "org admins read crew_members" on crew_members;
create policy "org admins read crew_members" on crew_members
  for select to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin());

drop policy if exists "org admins insert crew_members" on crew_members;
create policy "org admins insert crew_members" on crew_members
  for insert to authenticated
  with check (
    organization_id = auth_organization_id() and auth_is_admin()
    and exists (select 1 from projects p where p.id = crew_members.project_id and p.organization_id = crew_members.organization_id)
  );

drop policy if exists "org admins update crew_members" on crew_members;
create policy "org admins update crew_members" on crew_members
  for update to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin())
  with check (
    organization_id = auth_organization_id() and auth_is_admin()
    and exists (select 1 from projects p where p.id = crew_members.project_id and p.organization_id = crew_members.organization_id)
  );

-- time_entries
drop policy if exists "org admins read time_entries" on time_entries;
create policy "org admins read time_entries" on time_entries
  for select to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin());

drop policy if exists "org admins insert time_entries" on time_entries;
create policy "org admins insert time_entries" on time_entries
  for insert to authenticated
  with check (
    organization_id = auth_organization_id() and auth_is_admin()
    and exists (
      select 1 from crew_members c
      where c.id = time_entries.crew_member_id
        and c.organization_id = time_entries.organization_id
        and c.project_id = time_entries.project_id
    )
  );

drop policy if exists "org admins update time_entries" on time_entries;
create policy "org admins update time_entries" on time_entries
  for update to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin())
  with check (
    organization_id = auth_organization_id() and auth_is_admin()
    and exists (
      select 1 from crew_members c
      where c.id = time_entries.crew_member_id
        and c.organization_id = time_entries.organization_id
        and c.project_id = time_entries.project_id
    )
  );

-- time_clock_settings
drop policy if exists "org admins read time_clock_settings" on time_clock_settings;
create policy "org admins read time_clock_settings" on time_clock_settings
  for select to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin());

drop policy if exists "org admins insert time_clock_settings" on time_clock_settings;
create policy "org admins insert time_clock_settings" on time_clock_settings
  for insert to authenticated
  with check (
    organization_id = auth_organization_id() and auth_is_admin()
    and exists (select 1 from projects p where p.id = time_clock_settings.project_id and p.organization_id = time_clock_settings.organization_id)
  );

drop policy if exists "org admins update time_clock_settings" on time_clock_settings;
create policy "org admins update time_clock_settings" on time_clock_settings
  for update to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin())
  with check (
    organization_id = auth_organization_id() and auth_is_admin()
    and exists (select 1 from projects p where p.id = time_clock_settings.project_id and p.organization_id = time_clock_settings.organization_id)
  );

-- time_clock_report_log: read-only for admins; only the server (service role) writes it.
drop policy if exists "org admins read time_clock_report_log" on time_clock_report_log;
create policy "org admins read time_clock_report_log" on time_clock_report_log
  for select to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin());

-- 6. Quick check (read-only): should list the four tables, each with RLS on.
select c.relname as table_name, c.relrowsecurity as rls_on,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('crew_members', 'time_entries', 'time_clock_settings', 'time_clock_report_log')
order by c.relname;
