-- 0026: Each vendor gets a usual spend category, and Montego Venue's expenses are grouped the
-- way Adam laid them out (Soft Costs, Footings, Steel, Elevator, Pre-Cast, then the trades).
-- Run once in the Supabase SQL editor (BuildTrack project), never `supabase db push`, after 0024.
-- Add and correct only: nothing is deleted. Running it again is harmless.
--
-- What it does
--   1. vendors.spend_category: the category a vendor's expenses usually go in. Optional, checked
--      against the client's own list (hidden ones included), and renamed along with the category
--      in Settings. The Dashboard lists each category's vendors under it, and the expense form
--      fills the category in from the vendor when none is picked yet. Other clients are untouched:
--      their vendors start with no category and their lists stay as they are.
--   2. Montego Bay Resort only (organization da96c90c-...), done once:
--        a. Adds Adam's 16 categories, in his order, at the top of the list. General Labor (the
--           time clock category) stays visible right after them.
--        b. Hides the 12 standard categories (Design, Approvals/Permits, Sitework, Foundation,
--           Structural, MEP, Interior Finishes, FF&E, Long-lead Equipment, Closeout, Contingency,
--           Other). Hidden is not deleted: tasks, budget targets and any expense still in one keep
--           it, and the Dashboard keeps showing a hidden category while anything is in it.
--        c. Adds the vendors on Adam's page that weren't in BuildTrack yet: DeWeese (lawyer),
--           United Rentals and Action Supply (each only if no vendor with that name exists).
--        d. Sets each vendor on Adam's page to its category:
--             Soft Costs: Garramone Architects, Mode Architecture, Ryan Coffman, City of North
--               Wildwood, DeWeese, Polistina Associates (surveyor), Engineering Design Associates,
--               Underwood Engineering, J. Byrne (builders insurance)
--             Footings: Mitchell Nichols Enterprises, Inc, Joseph Fazzio, United Rentals, Action
--               Supply, South Jersey Fasteners
--             Steel: Mitchell Ironworks    Elevator: TK Elevator    Pre-Cast: Boccella Precast
--             HVAC: F.W. Webb Company, Johnstone Supply
--        e. Moves those vendors' existing expenses and contracts into their new category, plus these
--           expenses from general stores, placed one by one (the store itself gets no category):
--             HVAC: Ace Hardware "HVAC: hardware and supplies", Shaw Crane "HVAC: crane", and
--               "HVAC installation labor" with no vendor
--             Footings: Home Depot "lumber for footing boxes" (Ryan, Dec 15)
--             Soft Costs: the two Staples print runs (Ryan, Dec 15)
--           Every move is written to spend_category_moves first, so the undo file can put each
--           one back. After this, every Montego Venue expense is in one of Adam's categories.
--      Budget targets stay on the standard categories; they can be set on Adam's on the
--      Dashboard (admins only, as before).
--
-- To check it: run 0026_vendor_categories_CHECK.sql (read-only).
-- To undo: run 0026_vendor_categories_UNDO.sql.

begin;

do $$
begin
  if to_regclass('public.commitments') is null then
    raise exception 'Run 0024_commitments.sql first. Nothing was changed.';
  end if;
end $$;

-- 1. vendors.spend_category ---------------------------------------------------------------------

alter table vendors add column if not exists spend_category text;

create or replace function vendors_check_spend_category()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.spend_category is null then
    return new;
  end if;
  if not exists (
    select 1 from spend_categories s where s.organization_id = new.organization_id and s.name = new.spend_category
  ) then
    raise exception 'Category "%" is not one of this client''s spend categories', new.spend_category
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists vendors_check_spend_category on vendors;
create trigger vendors_check_spend_category
  before insert or update of spend_category, organization_id on vendors
  for each row execute function vendors_check_spend_category();

-- Renaming a category in Settings renames it on vendors too (its own trigger, so the 0020/0024
-- rename function is left exactly as it is).
create or replace function spend_categories_after_rename_vendors()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.name is distinct from old.name then
    update vendors set spend_category = new.name
      where organization_id = old.organization_id and spend_category = old.name;
  end if;
  return null;
end;
$$;

drop trigger if exists spend_categories_after_rename_vendors on spend_categories;
create trigger spend_categories_after_rename_vendors
  after update of name on spend_categories
  for each row execute function spend_categories_after_rename_vendors();

-- A record of every expense or contract this script moves, so the undo can move it back.
-- No app access (RLS on, no policies).
create table if not exists spend_category_moves (
  id uuid primary key default gen_random_uuid(),
  migration text not null,
  row_type text not null check (row_type in ('invoice', 'commitment')),
  row_id uuid not null,
  from_category text,
  to_category text not null,
  moved_at timestamptz not null default now()
);

alter table spend_category_moves enable row level security;
revoke all on spend_category_moves from anon, authenticated;

-- 2. Montego Bay Resort: Adam's list ----------------------------------------------------------

do $$
declare
  montego constant uuid := 'da96c90c-506c-47de-af35-328817a9bc36';
  adam text[] := array[
    'Soft Costs', 'Footings', 'Steel', 'Elevator', 'Pre-Cast', 'Electric', 'Plumbing', 'Framing',
    'Block Work', 'Fire Protection', 'HVAC', 'Roof', 'Windows + Doors', 'Flooring', 'Paint',
    'Stucco or Siding'
  ];
  standard text[] := array[
    'Design', 'Approvals/Permits', 'Sitework', 'Foundation', 'Structural', 'MEP',
    'Interior Finishes', 'FF&E', 'Long-lead Equipment', 'Closeout', 'Contingency', 'Other'
  ];
  i int;
begin
  if not exists (select 1 from organizations where id = montego) then
    raise notice 'Montego Bay Resort is not in this database; only step 1 ran.';
    return;
  end if;
  -- Done once: when Montego already has Soft Costs, this step has run (or an admin set it up),
  -- and running again would undo later changes to the order or to what's hidden.
  if exists (select 1 from spend_categories where organization_id = montego and lower(name) = 'soft costs') then
    raise notice 'Montego already has Soft Costs; its list was left as it is.';
    return;
  end if;

  -- a. Adam's categories, 1 to 16
  for i in 1 .. array_length(adam, 1) loop
    if exists (select 1 from spend_categories where organization_id = montego and lower(name) = lower(adam[i])) then
      update spend_categories set sort_order = i, hidden = false
        where organization_id = montego and lower(name) = lower(adam[i]);
    else
      insert into spend_categories (organization_id, name, sort_order) values (montego, adam[i], i);
    end if;
  end loop;

  -- General Labor (the time clock's category) right after them, still visible
  update spend_categories set sort_order = 17, hidden = false
    where organization_id = montego and time_clock_feed;

  -- b. The standard 12, hidden, after everything else, in their old order
  for i in 1 .. array_length(standard, 1) loop
    update spend_categories set sort_order = 100 + i, hidden = true
      where organization_id = montego and name = standard[i];
  end loop;

  -- c. Vendors from Adam's page that weren't in BuildTrack yet
  if not exists (select 1 from vendors where organization_id = montego and name ilike '%deweese%') then
    insert into vendors (organization_id, name, trade, notes) values (montego, 'DeWeese', 'Other', 'Lawyer');
  end if;
  if not exists (select 1 from vendors where organization_id = montego and name ilike '%united rental%') then
    insert into vendors (organization_id, name, trade, notes) values (montego, 'United Rentals', 'Other', 'Equipment rental');
  end if;
  if not exists (select 1 from vendors where organization_id = montego and name ilike '%action supply%') then
    insert into vendors (organization_id, name, trade) values (montego, 'Action Supply', 'Other');
  end if;

  -- d. Each vendor's category (only vendors with none yet)
  update vendors v set spend_category = m.cat
  from (values
    ('Garramone Architects', 'Soft Costs'),
    ('Mode Architecture', 'Soft Costs'),
    ('Ryan Coffman', 'Soft Costs'),
    ('City of North Wildwood', 'Soft Costs'),
    ('DeWeese', 'Soft Costs'),
    ('Polistina Associates', 'Soft Costs'),
    ('Engineering Design Associates', 'Soft Costs'),
    ('Underwood Engineering', 'Soft Costs'),
    ('J. Byrne', 'Soft Costs'),
    ('Mitchell Nichols Enterprises, Inc', 'Footings'),
    ('South Jersey Fasteners', 'Footings'),
    ('Joseph Fazzio', 'Footings'),
    ('United Rentals', 'Footings'),
    ('Action Supply', 'Footings'),
    ('Mitchell Ironworks', 'Steel'),
    ('TK Elevator', 'Elevator'),
    ('Boccella Precast', 'Pre-Cast'),
    ('F.W. Webb Company', 'HVAC'),
    ('Johnstone Supply', 'HVAC')
  ) as m(vendor, cat)
  where v.organization_id = montego and v.name = m.vendor and v.spend_category is null;

  -- e. Move those vendors' expenses and contracts (only ones still in a standard category),
  --    recording each move first.
  insert into spend_category_moves (migration, row_type, row_id, from_category, to_category)
  select '0026', 'invoice', i.id, i.category, v.spend_category
  from invoices i join vendors v on v.id = i.vendor_id
  where i.organization_id = montego and v.spend_category is not null
    and (i.category is null or i.category = any (standard));

  insert into spend_category_moves (migration, row_type, row_id, from_category, to_category)
  select '0026', 'invoice', i.id, i.category, m.cat
  from invoices i
  join (values
    ('7a51515b-3bca-4aa3-bf2c-fe0ae90bb115'::uuid, 'MEP', 'HVAC'),            -- Shaw Crane, HVAC: crane
    ('a8d1ca1a-0f7b-4d73-9b2e-c993aee1ab0c'::uuid, 'MEP', 'HVAC'),            -- Ace Hardware, HVAC: hardware and supplies
    ('a2c5f082-0e84-4715-9da5-a3c913a054cd'::uuid, 'MEP', 'HVAC'),            -- HVAC installation labor (no vendor)
    ('21d160ee-6223-4f64-a4a7-d063c4c7ca67'::uuid, 'Foundation', 'Footings'), -- Home Depot, lumber for footing boxes
    ('3091e847-2f62-4d41-9803-074301148c87'::uuid, 'Other', 'Soft Costs'),    -- Staples, prints
    ('f92ad653-4b9b-4013-a87c-636c9738b698'::uuid, 'Other', 'Soft Costs')     -- Staples, prints
  ) as m(id, from_cat, cat) on m.id = i.id
  where i.organization_id = montego and i.category = m.from_cat
    and not exists (select 1 from spend_category_moves x where x.migration = '0026' and x.row_id = i.id);

  insert into spend_category_moves (migration, row_type, row_id, from_category, to_category)
  select '0026', 'commitment', c.id, c.category, v.spend_category
  from commitments c join vendors v on v.id = c.vendor_id
  where c.organization_id = montego and v.spend_category is not null
    and (c.category is null or c.category = any (standard));

  update invoices i set category = m.to_category
  from spend_category_moves m
  where m.migration = '0026' and m.row_type = 'invoice' and m.row_id = i.id;

  update commitments c set category = m.to_category
  from spend_category_moves m
  where m.migration = '0026' and m.row_type = 'commitment' and m.row_id = c.id;
end $$;

commit;

-- Quick check (read-only): Montego Venue spend by category, then vendor.
select coalesce(i.category, 'Uncategorized') as category, coalesce(v.name, '(no vendor)') as vendor,
       count(*) as expenses, sum(i.amount) as total
from invoices i
join projects p on p.id = i.project_id
left join vendors v on v.id = i.vendor_id
where p.name = 'Montego Venue'
group by 1, 2
order by 1, 2;
