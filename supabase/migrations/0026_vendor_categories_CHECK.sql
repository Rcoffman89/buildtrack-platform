-- Read-only checks for 0026_vendor_categories.sql. Changes nothing. Run in the Supabase SQL
-- editor after 0026; each query says what it should show.

-- 1. Montego's category list: Adam's 16 first (Soft Costs to Stucco or Siding), General Labor
--    17th, then the standard 12 hidden (29 rows).
select s.sort_order, s.name, s.hidden, s.time_clock_feed
from spend_categories s join organizations o on o.id = s.organization_id
where o.id = 'da96c90c-506c-47de-af35-328817a9bc36'
order by s.sort_order, s.name;

-- 2. Vendors with a category (16 rows at Montego; none at the other clients).
select o.name as client, v.spend_category, v.name as vendor
from vendors v join organizations o on o.id = v.organization_id
where v.spend_category is not null
order by o.name, v.spend_category, v.name;

-- 3. Montego Venue spend by category and vendor. On Dec 15 2026 (before 0026) this was expected
--    to come out as: Soft Costs 83,133.36 (25 expenses); Footings 15,012.13 (4); Elevator
--    46,500.00 (1); Pre-Cast 78,430.00 (1); HVAC 43,010.15 (6); and, still to place: Design
--    6,900.00 (Underwood), Foundation 2,843.24 (Home Depot), Other 18,386.79 (J. Byrne,
--    South Jersey Fasteners, Staples). Total 294,215.67, the same as before 0026.
select coalesce(i.category, 'Uncategorized') as category, coalesce(v.name, '(no vendor)') as vendor,
       count(*) as expenses, sum(i.amount) as total
from invoices i
join projects p on p.id = i.project_id
left join vendors v on v.id = i.vendor_id
where p.name = 'Montego Venue'
group by rollup (1, 2)
order by 1 nulls last, 2 nulls last;

-- 4. Contracts' categories: Boccella Precast Pre-Cast, TK Elevator Elevator, Johnstone Supply HVAC.
select v.name as vendor, c.category, c.contract_amount
from commitments c left join vendors v on v.id = c.vendor_id
join projects p on p.id = c.project_id
where p.name = 'Montego Venue'
order by v.name;

-- 5. Rows whose category isn't on their client's list. Should return no rows.
select 'invoice' as row_type, i.id, i.category from invoices i
where i.category is not null
  and not exists (select 1 from spend_categories s where s.organization_id = i.organization_id and s.name = i.category)
union all
select 'vendor', v.id, v.spend_category from vendors v
where v.spend_category is not null
  and not exists (select 1 from spend_categories s where s.organization_id = v.organization_id and s.name = v.spend_category);

-- 6. What 0026 moved (40 expenses and 3 contracts).
select row_type, from_category, to_category, count(*)
from spend_category_moves where migration = '0026'
group by 1, 2, 3 order by 1, 2, 3;
