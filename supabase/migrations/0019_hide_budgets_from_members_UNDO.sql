-- Undo for 0019_hide_budgets_from_members.sql. Puts the category-targets read policy back the
-- way 0012 made it: every member of the project's organization can read the targets again.
-- The app still hides budget numbers from members on screen either way.

alter policy "org members read category_budgets" on project_category_budgets
  using (
    exists (
      select 1 from projects p
      where p.id = project_category_budgets.project_id
        and p.organization_id = auth_organization_id()
    )
  );
