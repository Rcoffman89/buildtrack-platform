-- 0028: Montego Venue. Keep General Labor as its own line: time clock (helper) pay,
-- Joe Obrien, Benjamin Maroquin and Pedro Raxic go under General Labor instead of Footings.
-- Only corrects. Deletes nothing. Safe to run twice.
-- Run in the Supabase SQL editor on "Rcoffman89's Project". If Supabase warns about RLS, press "Run without RLS".

begin;

-- 1. Time clock pay goes back to General Labor, and General Labor shows again (after Adam's list).
update spend_categories set time_clock_feed = false
where organization_id = 'da96c90c-506c-47de-af35-328817a9bc36' and name = 'Footings';
update spend_categories set time_clock_feed = true, hidden = false
where organization_id = 'da96c90c-506c-47de-af35-328817a9bc36' and name = 'General Labor';

-- 2. Labor vendors and their entries move to General Labor.
update vendors set spend_category = 'General Labor'
where organization_id = 'da96c90c-506c-47de-af35-328817a9bc36'
  and name in ('Joe Obrien', 'Benjamin Maroquin', 'Pedro Raxic');

update invoices i set category = 'General Labor'
from vendors v
where i.vendor_id = v.id
  and v.organization_id = 'da96c90c-506c-47de-af35-328817a9bc36'
  and v.name in ('Joe Obrien', 'Benjamin Maroquin', 'Pedro Raxic')
  and i.project_id = 'e2dc01f2-c655-48a6-92b9-a69087f2ea9b';

commit;

-- 3. Check: time_clock_category General Labor, labor_entries 7, labor_total 12876.00,
--    general_labor_hidden false.
select
  (select name from spend_categories where organization_id='da96c90c-506c-47de-af35-328817a9bc36' and time_clock_feed) time_clock_category,
  count(*) labor_entries,
  sum(amount) labor_total,
  (select hidden from spend_categories where organization_id='da96c90c-506c-47de-af35-328817a9bc36' and name='General Labor') general_labor_hidden
from invoices
where project_id='e2dc01f2-c655-48a6-92b9-a69087f2ea9b' and category='General Labor';
