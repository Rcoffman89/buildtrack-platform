-- 0024: Contract commitments and upcoming payments.
-- Run once in the Supabase SQL editor (never `supabase db push`), after 0023. Add-only and safe to
-- re-run: every step checks first, and nothing is deleted or rewritten.
--
-- What it does
--   1. commitments: one row per signed vendor contract on a project: vendor, spend category,
--      optional task, full contract value, signed date, status (open / closed / cancelled),
--      where the value came from, and notes.
--   2. commitment_payments: the contract's payment schedule, one line per payment, with an
--      amount and a due date (left blank when the contract gives none). A line counts as paid
--      once an invoice is attached to it.
--   3. invoices.commitment_id: an invoice can be marked as paid against a contract. Paid to date
--      is always the sum of those invoices, so a contract's balance moves only when a real
--      invoice is entered.
--   4. Committed amounts are NOT spend. Nothing here touches invoice amounts, the dashboard's
--      Actual, the weekly spend totals or project_labor_by_week.
--   5. Admins only, like budget targets (members "shouldn't see the budget, just the actual").
--      The super admin is an admin in every client through the client switcher (0022), so
--      it's covered. Commitments can't be deleted from the app: set them to Cancelled instead.
--   6. Renaming a spend category in Settings renames it on commitments too.
--   7. Sets up three contracts on Montego Venue, linked to the deposit invoices already entered:
--        - Boccella Precast, Structural: $392,150.00 (signed proposal 120426-10-R1, Dec 7 2026,
--          tax excluded). 20% deposit $78,430 paid 12/7 (wire). Balance $313,720 is billed
--          monthly as plank is delivered, net 30. No dates in the proposal.
--        - TK Elevator, Long-lead Equipment: $155,000.00 (TKE proposal 2026-4-32685 dated Dec 3,
--          signed Dec 4 2026, tax excluded). 30% initial $46,500 paid 12/4 (check). Then 30%
--          when material is furnished ($46,500) and 40% as progress during installation
--          ($62,000), 5% retainage. No dates in the proposal.
--        - Johnstone Supply, MEP: $47,965.91 (order 266-100662765, Oct 23 2026, COD: the order
--          lines from the order photo Ryan sent Nov 24). $5,000 deposit already entered as an
--          invoice; balance $42,965.91 due on delivery, no date. Added on Ryan's yes, Dec 8.
--      Each is added only if that project has no contract with that vendor yet.
--
-- To check it: run 0024_commitments_CHECK.sql (read-only).
-- To undo: run 0024_commitments_UNDO.sql.

begin;

do $$
begin
  if to_regclass('public.spend_categories') is null then
    raise exception 'Run 0020_business_clients.sql first (spend_categories is missing)';
  end if;
end;
$$;

-- 1. Contracts --------------------------------------------------------------------------------
create table if not exists commitments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  vendor_id uuid references vendors(id) on delete set null,
  task_id uuid references tasks(id) on delete set null,
  category text,
  title text not null check (length(btrim(title)) > 0),
  contract_amount numeric(14,2) not null check (contract_amount >= 0),
  signed_date date,
  status text not null default 'open' check (status in ('open', 'closed', 'cancelled')),
  source text,
  notes text,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists commitments_project_idx on commitments (project_id);
create index if not exists commitments_vendor_idx on commitments (vendor_id);

-- The contract's client must be its project's client; its vendor must be that client's; its
-- task must be on that project.
create or replace function commitments_before_write()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  new.updated_at := now();
  if not exists (select 1 from projects p where p.id = new.project_id and p.organization_id = new.organization_id) then
    raise exception 'A contract must belong to its project''s client' using errcode = '23514';
  end if;
  if new.vendor_id is not null
     and not exists (select 1 from vendors v where v.id = new.vendor_id and v.organization_id = new.organization_id) then
    raise exception 'That vendor is not one of this client''s vendors' using errcode = '23514';
  end if;
  if new.task_id is not null
     and not exists (select 1 from tasks t where t.id = new.task_id and t.project_id = new.project_id) then
    raise exception 'That task is not on this project' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists commitments_before_write on commitments;
create trigger commitments_before_write
  before insert or update on commitments
  for each row execute function commitments_before_write();

-- Same category check as tasks, invoices and budget targets (0020).
drop trigger if exists commitments_check_spend_category on commitments;
create trigger commitments_check_spend_category
  before insert or update of category, project_id on commitments
  for each row execute function check_spend_category();

-- 2. Payment schedule -------------------------------------------------------------------------
create table if not exists commitment_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  commitment_id uuid not null references commitments(id) on delete cascade,
  label text not null check (length(btrim(label)) > 0),
  due_date date,
  amount numeric(14,2) not null check (amount >= 0),
  invoice_id uuid references invoices(id) on delete set null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists commitment_payments_commitment_idx on commitment_payments (commitment_id);
create index if not exists commitment_payments_invoice_idx on commitment_payments (invoice_id);

-- A line takes its client from its contract, and the invoice that pays it must be one already
-- marked as paid against that same contract.
create or replace function commitment_payments_before_write()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  select c.organization_id into new.organization_id from commitments c where c.id = new.commitment_id;
  if new.invoice_id is not null
     and not exists (select 1 from invoices i where i.id = new.invoice_id and i.commitment_id = new.commitment_id) then
    raise exception 'Link the invoice to this contract before marking the payment paid' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- 3. Invoices paid against a contract ---------------------------------------------------------
alter table invoices add column if not exists commitment_id uuid references commitments(id) on delete set null;
create index if not exists invoices_commitment_idx on invoices (commitment_id);

-- (The payment-line trigger reads invoices.commitment_id, so it's created after that column.)
drop trigger if exists commitment_payments_before_write on commitment_payments;
create trigger commitment_payments_before_write
  before insert or update on commitment_payments
  for each row execute function commitment_payments_before_write();

-- An invoice can only be paid against a contract on its own project, and only admins can set
-- or change that link (members can't see contracts). The SQL editor and the server (no signed-in
-- user) are not limited.
create or replace function invoices_check_commitment()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and not coalesce(auth_is_admin(), false)
     and ((tg_op = 'INSERT' and new.commitment_id is not null)
          or (tg_op = 'UPDATE' and new.commitment_id is distinct from old.commitment_id)) then
    raise exception 'Only admins can link an invoice to a contract' using errcode = '42501';
  end if;
  if new.commitment_id is not null
     and not exists (select 1 from commitments c where c.id = new.commitment_id and c.project_id = new.project_id) then
    raise exception 'That contract is not on this invoice''s project' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists invoices_check_commitment on invoices;
create trigger invoices_check_commitment
  before insert or update of commitment_id, project_id on invoices
  for each row execute function invoices_check_commitment();

-- When an invoice is moved off a contract, its payment lines on that contract go back to unpaid.
create or replace function invoices_after_commitment_change()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.commitment_id is distinct from old.commitment_id then
    update commitment_payments
      set invoice_id = null
      where invoice_id = new.id
        and commitment_id is distinct from new.commitment_id;
  end if;
  return null;
end;
$$;

drop trigger if exists invoices_after_commitment_change on invoices;
create trigger invoices_after_commitment_change
  after update of commitment_id on invoices
  for each row execute function invoices_after_commitment_change();

-- 4. Admins only ------------------------------------------------------------------------------
alter table commitments enable row level security;
alter table commitment_payments enable row level security;

drop policy if exists "admins read commitments" on commitments;
create policy "admins read commitments" on commitments
  for select to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin());

drop policy if exists "admins add commitments" on commitments;
create policy "admins add commitments" on commitments
  for insert to authenticated
  with check (organization_id = auth_organization_id() and auth_is_admin());

drop policy if exists "admins update commitments" on commitments;
create policy "admins update commitments" on commitments
  for update to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin())
  with check (organization_id = auth_organization_id() and auth_is_admin());

drop policy if exists "admins read commitment payments" on commitment_payments;
create policy "admins read commitment payments" on commitment_payments
  for select to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin());

drop policy if exists "admins add commitment payments" on commitment_payments;
create policy "admins add commitment payments" on commitment_payments
  for insert to authenticated
  with check (auth_is_admin()
              and exists (select 1 from commitments c
                          where c.id = commitment_payments.commitment_id and c.organization_id = auth_organization_id()));

drop policy if exists "admins update commitment payments" on commitment_payments;
create policy "admins update commitment payments" on commitment_payments
  for update to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin())
  with check (organization_id = auth_organization_id() and auth_is_admin());

drop policy if exists "admins remove commitment payments" on commitment_payments;
create policy "admins remove commitment payments" on commitment_payments
  for delete to authenticated
  using (organization_id = auth_organization_id() and auth_is_admin());

grant select, insert, update on commitments to authenticated;
grant select, insert, update, delete on commitment_payments to authenticated;

-- 5. Renaming a category renames it on contracts too (the 0020 function, plus commitments) ----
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
    update commitments c set category = new.name
      where c.organization_id = old.organization_id and c.category = old.name;
  end if;
  return null;
end;
$$;

-- 6. Montego Venue: Boccella Precast and TK Elevator ------------------------------------------
-- Built from the deposit invoices already in BuildTrack (their project, vendor, task and
-- category). Skipped if that invoice isn't there or the project already has a contract with
-- that vendor.
do $$
declare
  inv record;
  cid uuid;
begin
  -- Boccella Precast
  select * into inv from invoices where id = '211a6314-f6fc-4121-892a-440c590dffd8';
  if found and inv.vendor_id is not null
     and not exists (select 1 from commitments c where c.project_id = inv.project_id and c.vendor_id = inv.vendor_id) then
    insert into commitments (organization_id, project_id, vendor_id, task_id, category, title,
                             contract_amount, signed_date, status, source, notes, created_by)
    values (inv.organization_id, inv.project_id, inv.vendor_id, inv.task_id, 'Structural',
            'Hollowcore plank, furnish and deliver',
            392150.00, '2026-12-07', 'open',
            'Signed Boccella Precast proposal 120426-10-R1 dated Dec 7 2026 (signed by Adam Youschak 12/7/2026)',
            'About 11,350 SF of 8" and 5,700 SF of 12" plank, delivered. Tax excluded (proposal: add $25,979.94 if taxable). Progress payments follow each delivery, billed monthly, net 30. 0% retainage.',
            null)
    returning id into cid;

    insert into commitment_payments (organization_id, commitment_id, label, due_date, amount, invoice_id, sort_order)
    values (inv.organization_id, cid, '20% deposit on award', '2026-12-07', 78430.00, null, 1),
           (inv.organization_id, cid, 'Progress payments as plank is delivered (billed monthly, net 30)', null, 313720.00, null, 2);

    update invoices set commitment_id = cid where id = inv.id and commitment_id is null;
    update commitment_payments set invoice_id = inv.id
      where commitment_id = cid and sort_order = 1
        and exists (select 1 from invoices i where i.id = inv.id and i.commitment_id = cid);
  end if;

  -- TK Elevator
  select * into inv from invoices where id = '6880306c-cd94-4cf6-a86e-cdd8b74cf220';
  if found and inv.vendor_id is not null
     and not exists (select 1 from commitments c where c.project_id = inv.project_id and c.vendor_id = inv.vendor_id) then
    insert into commitments (organization_id, project_id, vendor_id, task_id, category, title,
                             contract_amount, signed_date, status, source, notes, created_by)
    values (inv.organization_id, inv.project_id, inv.vendor_id, inv.task_id, 'Long-lead Equipment',
            'Elevator, furnish and install',
            155000.00, '2026-12-04', 'open',
            'TK Elevator proposal 2026-4-32685 dated Dec 3 2026, signed and sent back Dec 4 2026',
            'Tax excluded (ST-13 exemption form needed). 5% retainage on the project. Equipment to ship by 9/1/2027; TK is aiming at a July or August 2027 install.',
            null)
    returning id into cid;

    insert into commitment_payments (organization_id, commitment_id, label, due_date, amount, invoice_id, sort_order)
    values (inv.organization_id, cid, '30% initial, within 30 days of the signed proposal', '2026-12-04', 46500.00, null, 1),
           (inv.organization_id, cid, '30% when material is furnished', null, 46500.00, null, 2),
           (inv.organization_id, cid, '40% progress payments during installation (5% retainage)', null, 62000.00, null, 3);

    update invoices set commitment_id = cid where id = inv.id and commitment_id is null;
    update commitment_payments set invoice_id = inv.id
      where commitment_id = cid and sort_order = 1
        and exists (select 1 from invoices i where i.id = inv.id and i.commitment_id = cid);
  end if;

  -- Johnstone Supply
  select * into inv from invoices where id = '1e3150ae-87e3-4eca-a093-d0c55a1126d8';
  if found and inv.vendor_id is not null
     and not exists (select 1 from commitments c where c.project_id = inv.project_id and c.vendor_id = inv.vendor_id) then
    insert into commitments (organization_id, project_id, vendor_id, task_id, category, title,
                             contract_amount, signed_date, status, source, notes, created_by)
    values (inv.organization_id, inv.project_id, inv.vendor_id, inv.task_id, 'MEP',
            'HVAC: 14 water-source heat pumps and 14 hose kits',
            47965.91, '2026-10-23', 'open',
            'Johnstone Supply order 266-100662765 dated Oct 23 2026 (order lines total $47,965.91)',
            'COD order: balance due on delivery.',
            null)
    returning id into cid;

    insert into commitment_payments (organization_id, commitment_id, label, due_date, amount, invoice_id, sort_order)
    values (inv.organization_id, cid, 'Deposit', '2026-10-23', 5000.00, null, 1),
           (inv.organization_id, cid, 'Balance due on delivery (COD)', null, 42965.91, null, 2);

    update invoices set commitment_id = cid where id = inv.id and commitment_id is null;
    update commitment_payments set invoice_id = inv.id
      where commitment_id = cid and sort_order = 1
        and exists (select 1 from invoices i where i.id = inv.id and i.commitment_id = cid);
  end if;
end;
$$;

commit;

notify pgrst, 'reload schema';
