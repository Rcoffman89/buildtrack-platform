-- 0029: Montego Venue, Johnstone Supply HVAC contract. The Oct 30 $19,000 payment goes on the
-- payment schedule (marked paid), and the balance due on delivery drops to $23,965.91.
-- Schedule then adds up to the $47,965.91 contract: $5,000 + $19,000 + $23,965.91.
-- Only adds and corrects. Deletes nothing. Safe to run twice.
-- Run in the Supabase SQL editor on "Rcoffman89's Project". If Supabase warns about RLS, press "Run without RLS".

begin;

-- 1. The Oct 30 payment, linked to its $19,000 entry so it shows as paid.
insert into commitment_payments (organization_id, commitment_id, label, due_date, amount, invoice_id, sort_order)
select 'da96c90c-506c-47de-af35-328817a9bc36', '8cb1335c-494b-4a1c-8f68-64fee7a674d0',
       'Oct 30 payment', '2026-10-30', 19000, '396e3a84-2aa4-4696-ba6b-bee9ec0192df', 2
where not exists (
  select 1 from commitment_payments
  where commitment_id = '8cb1335c-494b-4a1c-8f68-64fee7a674d0'
    and invoice_id = '396e3a84-2aa4-4696-ba6b-bee9ec0192df');

-- 2. Balance due on delivery: $47,965.91 - $5,000 - $19,000.
update commitment_payments set amount = 23965.91, sort_order = 3
where id = 'dd7c3ae3-23be-4532-9e62-129be19637e8';

commit;

-- 3. Check: three lines, Deposit 5000 (paid), Oct 30 payment 19000 (paid),
--    Balance due on delivery (COD) 23965.91 (not paid).
select label, due_date, amount, invoice_id is not null as paid
from commitment_payments
where commitment_id = '8cb1335c-494b-4a1c-8f68-64fee7a674d0'
order by sort_order;
