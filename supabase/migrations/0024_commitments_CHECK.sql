-- Read-only checks for 0024_commitments.sql. Changes nothing. Run in the Supabase SQL editor
-- after 0024; each query says what it should show.

-- 1. The two tables and the invoice link exist, with row level security on (3 rows; rls true
--    for both tables).
select 'table' as kind, c.relname as name, c.relrowsecurity as rls
from pg_class c
where c.relnamespace = 'public'::regnamespace and c.relname in ('commitments', 'commitment_payments')
union all
select 'column', 'invoices.commitment_id', null
from information_schema.columns
where table_schema = 'public' and table_name = 'invoices' and column_name = 'commitment_id';

-- 2. Montego Venue contracts. Expect 3 rows:
--    Boccella Precast | Structural          | 392,150.00 | paid 78,430.00 | still owed 313,720.00 | 2 lines, 1 paid
--    Johnstone Supply | MEP                 |  47,965.91 | paid  5,000.00 | still owed  42,965.91 | 2 lines, 1 paid
--    TK Elevator      | Long-lead Equipment | 155,000.00 | paid 46,500.00 | still owed 108,500.00 | 3 lines, 1 paid
--    Each schedule adds up to its contract (schedule = contract).
select v.name as vendor,
       c.category,
       c.contract_amount as contract,
       coalesce((select sum(i.amount) from invoices i where i.commitment_id = c.id), 0) as paid,
       greatest(c.contract_amount - coalesce((select sum(i.amount) from invoices i where i.commitment_id = c.id), 0), 0) as still_owed,
       (select count(*) from commitment_payments p where p.commitment_id = c.id) as lines,
       (select count(*) from commitment_payments p where p.commitment_id = c.id and p.invoice_id is not null) as paid_lines,
       (select sum(p.amount) from commitment_payments p where p.commitment_id = c.id) as schedule,
       c.status
from commitments c
left join vendors v on v.id = c.vendor_id
where c.project_id = 'e2dc01f2-c655-48a6-92b9-a69087f2ea9b'
order by v.name;

-- 3. Payment schedule. Expect 7 lines; only the three deposits have a date and an invoice.
select v.name as vendor, p.sort_order, p.label, p.due_date, p.amount, p.invoice_id is not null as paid
from commitment_payments p
join commitments c on c.id = p.commitment_id
left join vendors v on v.id = c.vendor_id
where c.project_id = 'e2dc01f2-c655-48a6-92b9-a69087f2ea9b'
order by v.name, p.sort_order;

-- 4. Actual spend is unchanged: Montego Venue invoices still total the same as before 0024
--    (on Dec 8 before 0024: 41 invoices, $285,703.54, unless more were entered since), and only
--    the three deposit invoices are linked to a contract (linked = 3).
select count(*) as invoices,
       sum(amount) as invoice_total,
       count(*) filter (where commitment_id is not null) as linked
from invoices
where project_id = 'e2dc01f2-c655-48a6-92b9-a69087f2ea9b';

-- 5. Policies: admins only. Expect 7 rows, every one using auth_is_admin(); none for delete on
--    commitments.
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public' and tablename in ('commitments', 'commitment_payments')
order by tablename, cmd;
