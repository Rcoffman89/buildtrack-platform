import { supabase } from "./supabaseClient.js";
import { isMissingTableError } from "./invoicePhoto.js";

// Mileage trips (migration 0020). A trip's dollar value is its miles times the per-mile rate an
// admin set for that trip's year in Settings; with no rate for the year, only miles are shown.

// Today's date as YYYY-MM-DD in the user's own time zone.
export function todayLocal() {
  return new Date().toLocaleDateString("en-CA");
}

// Trips for a project, newest first. Returns { trips, rates, unavailable, error }.
export async function loadMileage(projectId) {
  const { data: trips, error } = await supabase
    .from("mileage_trips")
    .select("id,trip_date,miles,start_place,end_place,purpose,created_at")
    .eq("project_id", projectId)
    .order("trip_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) {
    return isMissingTableError(error) ? { trips: [], rates: {}, unavailable: true } : { trips: [], rates: {}, error };
  }
  const { data: rateRows } = await supabase.from("mileage_rates").select("year,rate_per_mile");
  const rates = Object.fromEntries((rateRows ?? []).map((r) => [r.year, Number(r.rate_per_mile)]));
  return { trips: trips ?? [], rates };
}

export function tripYear(trip) {
  return Number(String(trip.trip_date).slice(0, 4));
}

// Dollar value of one trip, or null when its year has no rate.
export function tripValue(trip, rates) {
  const rate = rates[tripYear(trip)];
  return rate ? Math.round(Number(trip.miles) * rate * 100) / 100 : null;
}

export function tripRoute(trip) {
  if (trip.start_place && trip.end_place) return `${trip.start_place} → ${trip.end_place}`;
  return trip.start_place || trip.end_place || "";
}

// One-line description used in the expenses list.
export function tripSummary(trip) {
  return [`${formatMiles(trip.miles)} mi`, tripRoute(trip), trip.purpose].filter(Boolean).join(" · ");
}

export function formatMiles(miles) {
  return Number(miles).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function money(n) {
  return `$${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// "2026-12" -> "December 2026"
export function monthLabel(ym) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

// Totals per calendar month, newest month first:
// [{ month: "2026-12", trips, miles, value, unpriced }] where value sums the trips that have a
// rate and unpriced counts the trips that don't.
export function monthlyTotals(trips, rates) {
  const byMonth = new Map();
  for (const trip of trips) {
    const month = String(trip.trip_date).slice(0, 7);
    if (!byMonth.has(month)) byMonth.set(month, { month, trips: 0, miles: 0, value: 0, unpriced: 0 });
    const row = byMonth.get(month);
    row.trips += 1;
    row.miles += Number(trip.miles);
    const value = tripValue(trip, rates);
    if (value == null) row.unpriced += 1;
    else row.value += value;
  }
  return [...byMonth.values()].sort((a, b) => (a.month < b.month ? 1 : -1));
}
