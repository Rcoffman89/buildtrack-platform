import { useState } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { dayLabel, entryMinutes, etDate, etTime, formatDuration, formatHours } from "../../lib/timeClock.js";
import EntryTable, { Flags } from "./EntryTable.jsx";
import EntryEditor from "./EntryEditor.jsx";

// Who's on site right now, and today's shifts.
export default function TodayView({ ctx, entries, openShifts, reload, sendReport }) {
  const { crew, settings, now } = ctx;
  const [editing, setEditing] = useState(null); // entry, "new", or null
  const [error, setError] = useState("");
  const today = etDate(now);
  const byId = Object.fromEntries(crew.map((c) => [c.id, c]));

  const todays = entries.filter((e) => etDate(e.clock_in_at) === today && !e.voided);
  const olderOpen = openShifts.filter((e) => etDate(e.clock_in_at) < today);
  const onNow = openShifts.slice().sort((a, b) => a.clock_in_at.localeCompare(b.clock_in_at));
  const minutesToday = todays.reduce((s, e) => s + entryMinutes(e, now), 0);
  const peopleToday = new Set(todays.map((e) => e.crew_member_id)).size;

  async function clockOut(entry) {
    const name = byId[entry.crew_member_id]?.name ?? "this helper";
    if (!window.confirm(`Clock ${name} out now? If they left earlier, use Fix instead and enter the time they left.`)) return;
    setError("");
    const { error } = await supabase
      .from("time_entries")
      .update({
        clock_out_at: new Date().toISOString(),
        out_source: "admin",
        edited_by: ctx.userId,
        edited_at: new Date().toISOString(),
        edit_reason: "Clocked out by admin",
      })
      .eq("id", entry.id)
      .is("clock_out_at", null);
    if (error) setError(error.message);
    reload();
  }

  const editorProps = {
    crew,
    projectId: ctx.projectId,
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    defaultDate: today,
    onCancel: () => setEditing(null),
    onSaved: () => {
      setEditing(null);
      reload();
    },
  };

  return (
    <div>
      <div className="stat-tiles">
        <div className="stat-tile" style={{ cursor: "default" }}>
          <span className="stat-tile-value">{onNow.length}</span>
          <span className="stat-tile-label">On the clock now</span>
        </div>
        <div className="stat-tile" style={{ cursor: "default" }}>
          <span className="stat-tile-value">{peopleToday}</span>
          <span className="stat-tile-label">Worked today</span>
        </div>
        <div className="stat-tile" style={{ cursor: "default" }}>
          <span className="stat-tile-value">{formatHours(minutesToday)}</span>
          <span className="stat-tile-label">Hours today</span>
        </div>
      </div>

      {error && <p className="auth-error">{error}</p>}

      {editing && <EntryEditor {...editorProps} entry={editing === "new" ? null : editing} key={editing === "new" ? "new" : editing.id} />}

      {olderOpen.length > 0 && (
        <p className="tc-warning">
          {olderOpen.length === 1 ? "One shift from an earlier day was" : `${olderOpen.length} shifts from earlier days were`} never
          clocked out ({olderOpen.map((e) => `${byId[e.crew_member_id]?.name ?? "Unknown"}, ${dayLabel(etDate(e.clock_in_at))}`).join("; ")}). Fix
          {olderOpen.length === 1 ? " it" : " them"} below so the hours count.
        </p>
      )}

      <section className="tc-section">
        <h2>On the clock now</h2>
        {onNow.length === 0 ? (
          <p className="task-meta">Nobody is clocked in.</p>
        ) : (
          <table className="task-table">
            <thead>
              <tr>
                <th>Helper</th>
                <th>Since</th>
                <th className="tc-num">So far</th>
                <th>Notes</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {onNow.map((e) => (
                <tr key={e.id}>
                  <td data-label="Helper">
                    <strong>{byId[e.crew_member_id]?.name ?? "Unknown"}</strong>
                  </td>
                  <td data-label="Since">
                    {etTime(e.clock_in_at)}
                    {etDate(e.clock_in_at) !== today ? `, ${dayLabel(etDate(e.clock_in_at))}` : ""}
                  </td>
                  <td data-label="So far" className="tc-num">
                    {formatDuration(entryMinutes(e, now))}
                  </td>
                  <td data-label="Notes">
                    <Flags entry={{ ...e, clock_out_at: "open" }} settings={settings} />
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="tc-secondary" onClick={() => clockOut(e)} style={{ marginRight: 6 }}>
                      Clock out
                    </button>
                    <button className="tc-secondary" onClick={() => setEditing(e)}>
                      Fix
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="tc-section">
        <h2>Today, {dayLabel(today, { weekday: "long" })}</h2>
        <div className="tc-actions">
          <button className="tc-secondary" onClick={() => setEditing("new")} disabled={!crew.some((c) => c.active)}>
            Add a missed shift
          </button>
          <button className="tc-secondary" onClick={() => sendReport("daily", today)}>
            Email today's report now
          </button>
        </div>
        <EntryTable
          entries={entries.filter((e) => etDate(e.clock_in_at) === today)}
          crew={crew}
          settings={settings}
          now={now}
          onEdit={(e) => setEditing(e)}
          onClockOut={clockOut}
        />
      </section>

      {olderOpen.length > 0 && (
        <section className="tc-section">
          <h2>Open shifts from earlier days</h2>
          <EntryTable entries={olderOpen} crew={crew} settings={settings} now={now} showDay onEdit={(e) => setEditing(e)} />
        </section>
      )}
    </div>
  );
}
