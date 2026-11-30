-- Budgets are for admins only. Members see actual spend (invoices), not budget targets.
--
-- The app already hides budget numbers from members on screen. This closes the same gap at
-- the database, so a member can't read category targets through the API either.
--
-- Category targets (project_category_budgets) hold the project's budget: the "spent of $X
-- budget" total on the Dashboard is their sum, and they fill the Target column. Admins could
-- already set them; after this, only admins can read them too.
--
-- Changes one existing policy's condition (same name, nothing dropped, no data touched).
-- Run once in the Supabase SQL editor; running it again is harmless.
--
-- Not covered here: tasks.estimated_cost and the older projects.target_budget column. Members
-- read and edit tasks and read projects, so those columns stay readable through the API by a
-- member who goes looking. The app no longer shows them to members.
--
-- To undo: run 0019_hide_budgets_from_members_UNDO.sql.

begin;

alter policy "org members read category_budgets" on project_category_budgets
  using (
    exists (
      select 1 from projects p
      where p.id = project_category_budgets.project_id
        and p.organization_id = auth_organization_id()
        and auth_is_admin()
    )
  );

commit;

-- Check: the read policy's condition should now include auth_is_admin().
select policyname, cmd, qual
from pg_policies
where tablename = 'project_category_budgets'
order by policyname;
