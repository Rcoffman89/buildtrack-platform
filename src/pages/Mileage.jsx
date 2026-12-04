import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../lib/supabaseClient.js";
import { useAuth } from "../contexts/AuthContext.jsx";
import {
  formatMiles,
  loadMileage,
  money,
  monthLabel,
  monthlyTotals,
  todayLocal,
  tripRoute,
  tripValue,
  tripYear,
} from "../lib/mileage.js";

const MAX_MILES = 9999.9;

function parseMiles(value, roundTrip) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * (roundTrip ? 2 : 1) * 10) / 10;
}

export default function Mileage() {
  const { projectId } = useParams();
  const { organizationId, isAdmin } = useAuth();
  const [trips, setTrips] = useState(null);
  const [rates, setRates] = useState({});
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState("");

  const [tripDate, setTripDate] = useState(todayLocal());
  const [miles, setMiles] = useState("");
  const [roundTrip, setRoundTrip] = useState(false);
  const [startPlace, setStartPlace] = useState("");
  const [endPlace, setEndPlace] = useState("");
  const [purpose, setPurpose] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [justSaved, setJustSaved] = useState(null);
  const [editing, setEditing] = useState({});

  useEffect(() => {
    load();
  }, [projectId]);

  async function load() {
    const result = await loadMileage(projectId);
    if (result.error) setError(result.error.message);
    setUnavailable(!!result.unavailable);
    setTrips(result.trips);
    setRates(result.rates);
  }

  async function handleCreate(e) {
    e.preventDefault();
    setError("");
    setJustSaved(null);
    const total = parseMiles(miles, roundTrip);
    if (total == null || total > MAX_MILES) {
      setError(`Miles must be more than 0 and at most ${MAX_MILES.toLocaleString()} for one trip.`);
      return;
    }
    setSubmitting(true);
    const { data, error } = await supabase
      .from("mileage_trips")
      .insert({
        organization_id: organizationId,
        project_id: projectId,
        trip_date: tripDate,
        miles: total,
        start_place: startPlace.trim() || null,
        end_place: endPlace.trim() || null,
        purpose: purpose.trim() || null,
      })
      .select("id,trip_date,miles")
      .single();
    setSubmitting(false);
    if (error) {
      setError(error.message);
      return;
    }
    setMiles("");
    setRoundTrip(false);
    setStartPlace("");
    setEndPlace("");
    setPurpose("");
    setTripDate(todayLocal());
    setJustSaved(data);
    load();
  }

  function startEdit(trip) {
    setEditing({
      ...editing,
      [trip.id]: {
        trip_date: trip.trip_date,
        miles: String(trip.miles),
        start_place: trip.start_place || "",
        end_place: trip.end_place || "",
        purpose: trip.purpose || "",
      },
    });
  }

  function cancelEdit(id) {
    const next = { ...editing };
    delete next[id];
    setEditing(next);
  }

  function updateEditField(id, field, value) {
    setEditing({ ...editing, [id]: { ...editing[id], [field]: value } });
  }

  async function saveEdit(id) {
    const draft = editing[id];
    const total = parseMiles(draft.miles, false);
    if (total == null || total > MAX_MILES) {
      setError(`Miles must be more than 0 and at most ${MAX_MILES.toLocaleString()} for one trip.`);
      return;
    }
    setError("");
    const { error } = await supabase
      .from("mileage_trips")
      .update({
        trip_date: draft.trip_date,
        miles: total,
        start_place: draft.start_place.trim() || null,
        end_place: draft.end_place.trim() || null,
        purpose: draft.purpose.trim() || null,
      })
      .eq("id", id);
    if (error) {
      setError(error.message);
      return;
    }
    cancelEdit(id);
    load();
  }

  async function handleDelete(trip) {
    if (!window.confirm(`Delete the ${formatMiles(trip.miles)} mile trip on ${trip.trip_date}? This can't be undone.`)) return;
    const { error } = await supabase.from("mileage_trips").delete().eq("id", trip.id);
    if (error) {
      setError(error.message);
      return;
    }
    load();
  }

  if (unavailable) {
    return (
      <div>
        <h1>Mileage</h1>
        <p className="task-meta">
          Mileage tracking needs the database script supabase/migrations/0020_business_clients.sql run once in the
          Supabase SQL editor.
        </p>
      </div>
    );
  }

  const months = monthlyTotals(trips ?? [], rates);
  const missingRateYears = [...new Set((trips ?? []).filter((t) => !rates[tripYear(t)]).map(tripYear))].sort();
  const preview = parseMiles(miles, roundTrip);

  return (
    <div>
      <h1>Mileage</h1>

      <form onSubmit={handleCreate} className="task-form quick-add" style={{ marginBottom: 28 }}>
        <h3 style={{ margin: "0 0 4px" }}>Log a trip</h3>

        <label htmlFor="trip-date">Date</label>
        <input id="trip-date" type="date" required value={tripDate} onChange={(e) => setTripDate(e.target.value)} />

        <label htmlFor="trip-miles">Miles</label>
        <input
          id="trip-miles"
          type="number"
          inputMode="decimal"
          required
          min="0.1"
          step="0.1"
          value={miles}
          onChange={(e) => setMiles(e.target.value)}
        />
        <label className="checkbox-row" htmlFor="trip-round">
          <input id="trip-round" type="checkbox" checked={roundTrip} onChange={(e) => setRoundTrip(e.target.checked)} />
          Round trip (counts the miles twice)
          {roundTrip && preview != null ? `: ${formatMiles(preview)} mi` : ""}
        </label>

        <label htmlFor="trip-from">From</label>
        <input id="trip-from" value={startPlace} onChange={(e) => setStartPlace(e.target.value)} />

        <label htmlFor="trip-to">To</label>
        <input id="trip-to" value={endPlace} onChange={(e) => setEndPlace(e.target.value)} />

        <label htmlFor="trip-purpose">Business purpose</label>
        <input
          id="trip-purpose"
          placeholder="e.g. Smith wedding shoot"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
        />

        {error && <p className="auth-error">{error}</p>}

        <button type="submit" disabled={submitting}>
          {submitting ? "Saving…" : "Save trip"}
        </button>
        {justSaved && (
          <p className="task-meta" style={{ margin: "8px 0 0" }}>
            Saved {formatMiles(justSaved.miles)} miles on {justSaved.trip_date}.
          </p>
        )}
      </form>

      {missingRateYears.length > 0 && (
        <p className="task-meta">
          No mileage rate is set for {missingRateYears.join(", ")}, so those trips show miles only.{" "}
          {isAdmin ? <Link to="/settings">Set the rate in Settings</Link> : "An admin can set it in Settings."}
        </p>
      )}

      {!trips && !error && <p>Loading…</p>}
      {trips && trips.length === 0 && <p className="task-meta">No trips yet — log one above.</p>}

      {months.length > 0 && (
        <>
          <h3>By month</h3>
          <table className="task-table">
            <thead>
              <tr>
                <th>Month</th>
                <th>Trips</th>
                <th>Miles</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month}>
                  <td data-label="Month">{monthLabel(m.month)}</td>
                  <td data-label="Trips">{m.trips}</td>
                  <td data-label="Miles">{formatMiles(m.miles)}</td>
                  <td data-label="Value">
                    {m.unpriced === m.trips ? "—" : money(m.value)}
                    {m.unpriced > 0 && m.unpriced < m.trips ? ` (${m.unpriced} trip${m.unpriced === 1 ? "" : "s"} with no rate)` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {trips && trips.length > 0 && (
        <>
          <h3 style={{ marginTop: 28 }}>Trips</h3>
          <table className="task-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Miles</th>
                <th>Route</th>
                <th>Purpose</th>
                <th>Value</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {trips.map((trip) => {
                const draft = editing[trip.id];
                if (draft) {
                  return (
                    <tr key={trip.id}>
                      <td data-label="Date">
                        <input
                          type="date"
                          value={draft.trip_date}
                          onChange={(e) => updateEditField(trip.id, "trip_date", e.target.value)}
                        />
                      </td>
                      <td data-label="Miles">
                        <input
                          type="number"
                          min="0.1"
                          step="0.1"
                          value={draft.miles}
                          onChange={(e) => updateEditField(trip.id, "miles", e.target.value)}
                          style={{ width: 90 }}
                        />
                      </td>
                      <td data-label="Route">
                        <input
                          placeholder="From"
                          value={draft.start_place}
                          onChange={(e) => updateEditField(trip.id, "start_place", e.target.value)}
                        />
                        <input
                          placeholder="To"
                          value={draft.end_place}
                          onChange={(e) => updateEditField(trip.id, "end_place", e.target.value)}
                          style={{ marginTop: 4 }}
                        />
                      </td>
                      <td data-label="Purpose">
                        <input value={draft.purpose} onChange={(e) => updateEditField(trip.id, "purpose", e.target.value)} />
                      </td>
                      <td data-label="Value">—</td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <button onClick={() => saveEdit(trip.id)}>Save</button>
                        <button onClick={() => cancelEdit(trip.id)} style={{ marginLeft: 6 }}>
                          Cancel
                        </button>
                      </td>
                    </tr>
                  );
                }
                const value = tripValue(trip, rates);
                return (
                  <tr key={trip.id}>
                    <td data-label="Date">{trip.trip_date}</td>
                    <td data-label="Miles">{formatMiles(trip.miles)}</td>
                    <td data-label="Route">{tripRoute(trip) || "—"}</td>
                    <td data-label="Purpose">{trip.purpose || "—"}</td>
                    <td data-label="Value">{value == null ? "—" : money(value)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <button onClick={() => startEdit(trip)}>Edit</button>
                      <button onClick={() => handleDelete(trip)} style={{ marginLeft: 6 }}>
                        Delete
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
