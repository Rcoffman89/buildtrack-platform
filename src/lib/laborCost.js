// General Labor: helper pay from the time clock, added to a project's spend as its own budget
// category. Shared by the Dashboard and the weekly spend email (no browser-only APIs here).
//
// The money comes from the database function project_labor_by_week (migration 0023), which
// works it out live from the time clock the same way the weekly pay summary does: finished,
// non-voided shifts, whole minutes, each helper's week total x their hourly rate. Nothing is
// copied into invoices, so a fixed time or rate shows up straight away and can't be counted
// twice. Members get pay totals only; hours come back for admins.

// Loads the weeks for one project. Returns null when 0023 hasn't been run yet (no function),
// so callers simply show no labor, as before.
export async function loadLaborWeeks(client, projectId) {
  const { data, error } = await client.rpc("project_labor_by_week", { p_project_id: projectId });
  if (error) return null;
  return (data ?? []).map((w) => ({
    weekStart: w.week_start,
    hours: w.hours == null ? null : Number(w.hours),
    pay: Number(w.pay || 0),
    unpricedHours: w.unpriced_hours == null ? null : Number(w.unpriced_hours),
    openShifts: Number(w.open_shifts || 0),
  }));
}

export function laborTotals(weeks) {
  const list = weeks ?? [];
  const sum = (key) => list.reduce((s, w) => s + (w[key] || 0), 0);
  return {
    pay: Math.round(sum("pay") * 100) / 100,
    hours: list.some((w) => w.hours != null) ? Math.round(sum("hours") * 100) / 100 : null,
    unpricedHours: list.some((w) => w.unpricedHours != null) ? Math.round(sum("unpricedHours") * 100) / 100 : null,
    openShifts: sum("openShifts"),
  };
}

// Pay for the pay weeks that start inside [fromDate, toDate] (YYYY-MM-DD, inclusive). On the
// Monday spend email with Monday pay weeks, that is exactly last week's pay.
export function laborPayBetween(weeks, fromDate, toDate) {
  const total = (weeks ?? [])
    .filter((w) => w.weekStart >= fromDate && w.weekStart <= toDate)
    .reduce((s, w) => s + w.pay, 0);
  return Math.round(total * 100) / 100;
}

// The client's time clock category (flagged in spend_categories), or null.
export function timeClockCategory(categoryRows) {
  return (categoryRows ?? []).find((c) => c.time_clock_feed)?.name ?? null;
}
