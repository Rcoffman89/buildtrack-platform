-- 0027: Montego Venue. Helper pay from the time clock goes to Footings (General Labor hidden),
-- and the 38 entries from Maureen's Wedding Reno cost sheets that BuildTrack was missing.
-- Only adds and corrects. Deletes nothing. Skips any entry already there, so it's safe to run twice.
-- Run in the Supabase SQL editor on "Rcoffman89's Project".

begin;

do $$ begin
  if not exists (select 1 from projects where id='e2dc01f2-c655-48a6-92b9-a69087f2ea9b' and name='Montego Venue') then
    raise exception 'Montego Venue project not found. Nothing changed. Check this is the BuildTrack database.';
  end if;
end $$;

-- 1. Time clock pay goes to Footings; General Labor is hidden (it has no expenses of its own).
update spend_categories set time_clock_feed = false
where organization_id = 'da96c90c-506c-47de-af35-328817a9bc36' and name = 'General Labor';
update spend_categories set time_clock_feed = true
where organization_id = 'da96c90c-506c-47de-af35-328817a9bc36' and name = 'Footings';
update spend_categories set hidden = true
where organization_id = 'da96c90c-506c-47de-af35-328817a9bc36' and name = 'General Labor'
  and not exists (select 1 from invoices i where i.organization_id = spend_categories.organization_id and i.category = 'General Labor');

-- 2. New vendors, each with its category; Joe Obrien goes under Footings.
with p as (select organization_id org from projects where id='e2dc01f2-c655-48a6-92b9-a69087f2ea9b'),
newv(name, cat) as (values ('Cape 47','Footings'),('B & D Recycling','Footings'),('SJ Welding Supply','Footings'),
  ('Sunbelt Rentals','Footings'),('ABC Supply','Roof'),('Benjamin Maroquin','Footings'),('Pedro Raxic','Footings'),
  ('Tripleseat','Soft Costs'))
insert into vendors (organization_id, name, spend_category)
select p.org, n.name, n.cat from newv n, p
where not exists (select 1 from vendors v where v.organization_id=p.org and lower(v.name)=lower(n.name));

update vendors set spend_category = 'Footings'
where organization_id = 'da96c90c-506c-47de-af35-328817a9bc36' and name = 'Joe Obrien' and spend_category is null;

-- 3. The missing entries. (Your Oct 12 $2,400 is left out: it may be the same payment as the Sep 14 $2,400 already in BuildTrack.)
with p as (select id pid, organization_id org from projects where id='e2dc01f2-c655-48a6-92b9-a69087f2ea9b'),
r(vname, d, amt, cat, cid) as (values
 ('Sunbelt Rentals','2026-09-29',44.14,'Footings',null),
 ('Sunbelt Rentals','2026-09-29',423.98,'Footings',null),
 ('Sunbelt Rentals','2026-09-29',-20.68,'Footings',null),
 ('Cape 47','2026-10-05',4495.01,'Footings',null),
 ('Cape 47','2026-11-16',4905.01,'Footings',null),
 ('SJ Welding Supply','2026-10-09',956.80,'Footings',null),
 ('SJ Welding Supply','2026-10-12',72.16,'Footings',null),
 ('B & D Recycling','2026-10-12',589.47,'Footings',null),
 ('B & D Recycling','2026-10-12',509.50,'Footings',null),
 ('B & D Recycling','2026-10-12',484.31,'Footings',null),
 ('B & D Recycling','2026-10-12',506.31,'Footings',null),
 ('B & D Recycling','2026-10-13',512.25,'Footings',null),
 ('B & D Recycling','2026-10-13',496.63,'Footings',null),
 ('B & D Recycling','2026-10-13',496.30,'Footings',null),
 ('B & D Recycling','2026-10-13',520.06,'Footings',null),
 ('B & D Recycling','2026-10-13',506.42,'Footings',null),
 ('B & D Recycling','2026-10-13',498.72,'Footings',null),
 ('B & D Recycling','2026-10-13',519.40,'Footings',null),
 ('B & D Recycling','2026-10-13',512.80,'Footings',null),
 ('B & D Recycling','2026-10-19',463.74,'Footings',null),
 ('Mitchell Nichols Enterprises, Inc','2026-12-10',12117,'Footings',null),
 ('Johnstone Supply','2026-10-30',19000,'HVAC','8cb1335c-494b-4a1c-8f68-64fee7a674d0'),
 ('Joe Obrien','2026-10-13',1600,'Footings',null),
 ('Joe Obrien','2026-12-04',4768,'Footings',null),
 ('Joe Obrien','2026-12-15',4300,'Footings',null),
 ('Benjamin Maroquin','2026-10-13',368,'Footings',null),
 ('Benjamin Maroquin','2026-12-04',736,'Footings',null),
 ('Pedro Raxic','2026-10-13',368,'Footings',null),
 ('Pedro Raxic','2026-12-04',736,'Footings',null),
 ('ABC Supply','2026-11-20',407.31,'Roof',null),
 ('City of North Wildwood','2026-11-10',22684,'Soft Costs',null),
 ('City of North Wildwood','2026-11-12',3551,'Soft Costs',null),
 ('City of North Wildwood','2026-11-13',1430,'Soft Costs',null),
 ('Mode Architecture','2026-10-13',20600,'Soft Costs',null),
 ('Tripleseat','2026-09-15',600,'Soft Costs',null),
 ('Tripleseat','2026-10-27',400,'Soft Costs',null),
 ('Tripleseat','2026-11-23',516.67,'Soft Costs',null),
 ('Polistina Associates','2026-11-30',517.50,'Soft Costs',null))
insert into invoices (organization_id, project_id, vendor_id, amount, invoice_date, description, category, commitment_id)
select p.org, p.pid, v.id, r.amt, r.d::date,
  case when r.vname='Johnstone Supply' then 'Balance of Oct 30 payment ($24,000 total per Maureen); $5,000 already entered'
       else 'From Maureen''s Wedding Reno cost sheet' end,
  r.cat, r.cid::uuid
from r cross join p
join vendors v on v.organization_id=p.org and v.name=r.vname
where not exists (
  select 1 from invoices i where i.project_id=p.pid and i.vendor_id=v.id
    and i.invoice_date=r.d::date and i.amount=r.amt);

commit;

-- 4. Check: new_entries 38, new_total 112191.81, all_entries 82, all_total 406407.48,
--    time_clock_category Footings.
select
  count(*) filter (where description = 'From Maureen''s Wedding Reno cost sheet' or description like 'Balance of Oct 30 payment%') new_entries,
  sum(amount) filter (where description = 'From Maureen''s Wedding Reno cost sheet' or description like 'Balance of Oct 30 payment%') new_total,
  count(*) all_entries,
  sum(amount) all_total,
  (select name from spend_categories where organization_id='da96c90c-506c-47de-af35-328817a9bc36' and time_clock_feed) time_clock_category
from invoices where project_id='e2dc01f2-c655-48a6-92b9-a69087f2ea9b';
