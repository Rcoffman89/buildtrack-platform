import { dayLabel, entryFlags, entryMinutes, etDate, etTime, formatHours } from "../../lib/timeClock.js";

const BAD_FLAGS = ["Still clocked in", "Voided"];

export function Flags({ entry, settings }) {
  const flags = entryFlags(entry, settings);
  if (!flags.length) return null;
  return flags.map((f) => (
    <span key={f} className={`tc-flag ${BAD_FLAGS.includes(f) || f.includes("from site") ? "is-bad" : ""}`}>
      {f}
    </span>
  ));
}

// Shifts as a table (cards on a phone): helper, day, in, out, hours, notes, and Edit.
export default function EntryTable({ entries, crew, settings, showDay = false, onEdit, onClockOut, now }) {
  const byId = Object.fromEntries(crew.map((c) => [c.id, c]));
  if (!entries.length) return <p className="task-meta">No shifts.</p>;
  return (
    <table className="task-table">
      <thead>
        <tr>
          <th>Helper</th>
          {showDay && <th>Day</th>}
          <th>In</th>
          <th>Out</th>
          <th className="tc-num">Hours</th>
          <th>Notes</th>
          <th className="tc-no-print"></th>
        </tr>
      </thead>
      <tbody>
        {entries.map((e) => (
          <tr key={e.id} className={e.voided ? "tc-inactive" : ""}>
            <td data-label="Helper">{byId[e.crew_member_id]?.name ?? "Unknown"}</td>
            {showDay && <td data-label="Day">{dayLabel(etDate(e.clock_in_at))}</td>}
            <td data-label="In">{etTime(e.clock_in_at)}</td>
            <td data-label="Out">{e.clock_out_at ? etTime(e.clock_out_at) : "On site"}</td>
            <td data-label="Hours" className="tc-num">
              {e.voided ? "0.00" : e.clock_out_at ? formatHours(entryMinutes(e)) : `${formatHours(entryMinutes(e, now))} so far`}
            </td>
            <td data-label="Notes">
              <Flags entry={e} settings={settings} />
              {e.edit_reason && <span className="task-meta"> {e.edit_reason}</span>}
            </td>
            <td className="tc-no-print" style={{ whiteSpace: "nowrap" }}>
              {!e.clock_out_at && !e.voided && onClockOut && (
                <button className="tc-secondary" onClick={() => onClockOut(e)} style={{ marginRight: 6 }}>
                  Clock out
                </button>
              )}
              <button className="tc-secondary" onClick={() => onEdit(e)}>
                Fix
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
