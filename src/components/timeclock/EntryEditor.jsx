import { useState } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { addDays, etDate, etTimeInput, etWallToIso } from "../../lib/timeClock.js";

// Fix a shift (wrong time, forgot to clock out, void it) or add one a helper missed.
// Every change needs a reason, and the shift keeps what the phone first recorded.
export default function EntryEditor({ entry, crew, projectId, organizationId, userId, defaultDate, onSaved, onCancel }) {
  const isNew = !entry;
  const activeCrew = crew.filter((c) => c.active || c.id === entry?.crew_member_id);
  const [memberId, setMemberId] = useState(entry?.crew_member_id ?? activeCrew[0]?.id ?? "");
  const [date, setDate] = useState(entry ? etDate(entry.clock_in_at) : defaultDate);
  const [inTime, setInTime] = useState(entry ? etTimeInput(entry.clock_in_at) : "07:00");
  const [outTime, setOutTime] = useState(entry?.clock_out_at ? etTimeInput(entry.clock_out_at) : isNew ? "15:30" : "");
  const [reason, setReason] = useState("");
  const [voided, setVoided] = useState(entry?.voided ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // An out time earlier than the in time means the shift ran past midnight.
  const overnight = outTime && inTime && outTime <= inTime;

  async function save(e) {
    e.preventDefault();
    setError("");
    if (!memberId) return setError("Pick a helper.");
    if (!date || !inTime) return setError("Enter the day and the clock-in time.");
    if (!reason.trim()) return setError("Add a short reason, so the change is on record.");

    const clockIn = etWallToIso(date, inTime);
    const clockOut = outTime ? etWallToIso(overnight ? addDays(date, 1) : date, outTime) : null;
    if (clockOut && new Date(clockOut) - new Date(clockIn) > 20 * 3600000) {
      return setError("That shift is over 20 hours. Check the times.");
    }
    if (clockIn > new Date().toISOString()) return setError("The clock-in time is in the future.");

    setSaving(true);
    const now = new Date().toISOString();
    let result;
    if (isNew) {
      result = await supabase.from("time_entries").insert({
        organization_id: organizationId,
        project_id: projectId,
        crew_member_id: memberId,
        clock_in_at: clockIn,
        clock_out_at: clockOut,
        in_source: "admin",
        out_source: clockOut ? "admin" : null,
        edited_by: userId,
        edited_at: now,
        edit_reason: reason.trim(),
      });
    } else {
      const update = {
        clock_in_at: clockIn,
        clock_out_at: clockOut,
        voided,
        edited_by: userId,
        edited_at: now,
        edit_reason: reason.trim(),
      };
      if (clockOut && !entry.clock_out_at) update.out_source = "admin";
      if (!clockOut) update.out_source = null;
      result = await supabase.from("time_entries").update(update).eq("id", entry.id);
    }
    setSaving(false);
    if (result.error) {
      setError(
        result.error.code === "23505"
          ? "That helper already has a shift that's still open. Close it first."
          : result.error.message
      );
      return;
    }
    onSaved();
  }

  return (
    <form className="task-form tc-editor" onSubmit={save}>
      <strong>{isNew ? "Add a missed shift" : "Fix this shift"}</strong>

      {isNew ? (
        <>
          <label htmlFor="tc-e-member">Helper</label>
          <select id="tc-e-member" value={memberId} onChange={(e) => setMemberId(e.target.value)}>
            {activeCrew.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </>
      ) : (
        <p className="task-meta" style={{ margin: "6px 0 0" }}>
          {crew.find((c) => c.id === entry.crew_member_id)?.name}
          {entry.original_clock_in_at || entry.original_clock_out_at ? " · originally recorded times are kept" : ""}
        </p>
      )}

      <div className="tc-editor-row">
        <div>
          <label htmlFor="tc-e-date">Day</label>
          <input id="tc-e-date" type="date" value={date} max={etDate()} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label htmlFor="tc-e-in">Clocked in</label>
          <input id="tc-e-in" type="time" value={inTime} onChange={(e) => setInTime(e.target.value)} />
        </div>
        <div>
          <label htmlFor="tc-e-out">Clocked out</label>
          <input id="tc-e-out" type="time" value={outTime} onChange={(e) => setOutTime(e.target.value)} />
        </div>
      </div>
      {overnight && <p className="task-meta">Clock-out is read as the next morning.</p>}
      {!outTime && <p className="task-meta">Leave clock-out blank only if they're still on site.</p>}

      <label htmlFor="tc-e-reason">Reason</label>
      <input
        id="tc-e-reason"
        value={reason}
        placeholder={isNew ? "e.g. Phone was dead, worked 7 to 3:30" : "e.g. Forgot to clock out, left at 3:30"}
        onChange={(e) => setReason(e.target.value)}
      />

      {!isNew && (
        <label className="tc-check" style={{ marginTop: 14 }}>
          <input type="checkbox" checked={voided} onChange={(e) => setVoided(e.target.checked)} />
          Void this shift (kept on record, left out of hours and pay)
        </label>
      )}

      {error && <p className="auth-error">{error}</p>}

      <div className="tc-actions" style={{ marginTop: 14, marginBottom: 0 }}>
        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" className="tc-secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
