-- Undoes 0026_vendor_categories.sql for Montego Bay Resort. Nothing is deleted.
--   - Every expense and contract 0026 moved goes back to the category it had, unless someone has
--     changed its category since (those are left as they are).
--   - The standard 12 categories are shown again in their old order, General Labor after them,
--     and Adam's 16 are hidden (still kept, so anything filed in one since stays valid).
--   - The vendors 0026 gave a category get none again (only where it's still the one 0026 set).
--   - DeWeese, United Rentals and Action Supply stay in the vendor list.
-- The vendors.spend_category column, its checks and the spend_category_moves record stay; with
-- no vendor categories set, the app shows exactly what it showed before.

begin;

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
  if to_regclass('public.spend_category_moves') is null then
    raise exception '0026 has not been run. Nothing was changed.';
  end if;

  update invoices x set category = m.from_category
  from spend_category_moves m
  where m.migration = '0026' and m.row_type = 'invoice' and m.row_id = x.id and x.category = m.to_category;

  update commitments x set category = m.from_category
  from spend_category_moves m
  where m.migration = '0026' and m.row_type = 'commitment' and m.row_id = x.id and x.category = m.to_category;

  for i in 1 .. array_length(standard, 1) loop
    update spend_categories set sort_order = i, hidden = false
      where organization_id = montego and name = standard[i];
  end loop;
  update spend_categories set sort_order = 13, hidden = false
    where organization_id = montego and time_clock_feed;
  for i in 1 .. array_length(adam, 1) loop
    update spend_categories set sort_order = 200 + i, hidden = true
      where organization_id = montego and name = adam[i];
  end loop;

  update vendors v set spend_category = null
  from (values
    ('Garramone Architects', 'Soft Costs'), ('Mode Architecture', 'Soft Costs'),
    ('Ryan Coffman', 'Soft Costs'), ('City of North Wildwood', 'Soft Costs'),
    ('DeWeese', 'Soft Costs'), ('Polistina Associates', 'Soft Costs'),
    ('Engineering Design Associates', 'Soft Costs'), ('Underwood Engineering', 'Soft Costs'),
    ('J. Byrne', 'Soft Costs'), ('South Jersey Fasteners', 'Footings'),
    ('Mitchell Nichols Enterprises, Inc', 'Footings'), ('Joseph Fazzio', 'Footings'),
    ('United Rentals', 'Footings'), ('Action Supply', 'Footings'),
    ('Mitchell Ironworks', 'Steel'), ('TK Elevator', 'Elevator'),
    ('Boccella Precast', 'Pre-Cast'), ('F.W. Webb Company', 'HVAC'), ('Johnstone Supply', 'HVAC')
  ) as m(vendor, cat)
  where v.organization_id = montego and v.name = m.vendor and v.spend_category = m.cat;
end $$;

commit;
