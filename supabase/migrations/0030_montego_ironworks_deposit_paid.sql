-- 0030: Montego Venue. The $250,000 Mitchell Ironworks deposit is paid (Ryan, Dec 17): enter it
-- as a Steel expense dated Dec 17 and mark the contract's deposit line paid.
-- Only adds and corrects. Deletes nothing. Safe to run twice.
-- Run in the Supabase SQL editor on "Rcoffman89's Project". If Supabase warns about RLS, press "Run without RLS".

begin;

-- 1. The expense, linked to the structural steel contract.
insert into invoices (organization_id, project_id, vendor_id, amount, invoice_date, description, category, commitment_id)
select 'da96c90c-506c-47de-af35-328817a9bc36', 'e2dc01f2-c655-48a6-92b9-a69087f2ea9b',
       '0ccd25d5-14b7-45b4-94fc-538c0b95df3d', 250000, '2026-12-17', 'Deposit on structural steel, railings and stairs',
       'Steel', '20eddc58-b1c8-4de6-9c9c-189e52adbce9'
where not exists (
  select 1 from invoices
  where commitment_id = '20eddc58-b1c8-4de6-9c9c-189e52adbce9' and amount = 250000);

-- 2. Mark the contract's deposit line paid with that expense.
update commitment_payments
set invoice_id = (select id from invoices
                  where commitment_id = '20eddc58-b1c8-4de6-9c9c-189e52adbce9' and amount = 250000
                  order by created_at limit 1)
where id = '06e69670-cbbf-497f-b2de-9333634ff2f1' and invoice_id is null;

commit;

-- 3. Check: steel_entries 1, steel_total 250000.00, deposit_paid true,
--    all_entries 83, all_total 656407.48.
select
  count(*) filter (where category = 'Steel') steel_entries,
  sum(amount) filter (where category = 'Steel') steel_total,
  (select invoice_id is not null from commitment_payments where id = '06e69670-cbbf-497f-b2de-9333634ff2f1') deposit_paid,
  count(*) all_entries,
  sum(amount) all_total
from invoices where project_id = 'e2dc01f2-c655-48a6-92b9-a69087f2ea9b';
