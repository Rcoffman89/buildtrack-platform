-- Undoes 0024_commitments.sql. Run in the Supabase SQL editor.
--
-- Careful: this removes every contract and payment schedule entered since 0024, and every
-- invoice's "paid against contract" link. Invoices themselves (amounts, dates, categories,
-- vendors, photos) are not touched, so actual spend stays exactly as it was.

begin;

-- Category renames go back to the 0020 version (no commitments).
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
  end if;
  return null;
end;
$$;

drop trigger if exists invoices_after_commitment_change on invoices;
drop trigger if exists invoices_check_commitment on invoices;
drop function if exists invoices_after_commitment_change();
drop function if exists invoices_check_commitment();

drop table if exists commitment_payments;
drop function if exists commitment_payments_before_write();

alter table invoices drop column if exists commitment_id;

drop table if exists commitments;
drop function if exists commitments_before_write();

commit;

notify pgrst, 'reload schema';
