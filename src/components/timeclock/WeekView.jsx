import { useState } from "react";
import {
  addDays,
  dayLabel,
  entryFlags,
  entryMinutes,
  etDate,
  etTime,
  formatHours,
  money,
  summarizeWeek,
  weekLabel,
  weekStartFor,
} from "../../lib/timeClock.js";
import EntryTable from "./EntryTable.jsx";
import EntryEditor from "./EntryEditor.jsx";

// The pay week: hours per helper per day, total, rate and pay, ready for writing checks.
export default function WeekView({ ctx, weekStart, setWeekStart, entries, reload, sendReport }) {
  const { crew, settings, now } = ctx;
  const [editing, setEditing] = useState(null);
  const week = summarizeWeek({ entries, crew, weekStart });
  const thisWeek = weekStartFor(etDate(now), settings.week_starts_on);
  const weekEntries = entries
    .filter((e) => week.dates.includes(etDate(e.clock_in_at)))
    .sort((a, b) => a.clock_in_at.localeCompare(b.clock_in_at));
  const flagged = weekEntries.filter((e) => !e.voided && entryFlags(e, settings).length);

  function downloadCsv() {
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [];
    lines.push([q(`Hours for ${weekLabel(weekStart)}`)].join(","));
    lines.push(["Helper", ...week.dates.map((d) => dayLabel(d)), "Total hours", "Rate", "Pay"].map(q).join(","));
    for (const r of week.rows) {
      lines.push(
        [r.member.name, ...r.days.map((m) => formatHours(m)), formatHours(r.minutes), r.member.hourly_rate ?? "", r.pay ?? ""]
          .map(q)
          .join(",")
      );
    }
    lines.push(["Total", ...week.dayTotals.map((m) => formatHours(m)), formatHours(week.totalMinutes), "", week.totalPay].map(q).join(","));
    lines.push("");
    lines.push(["Helper", "Day", "In", "Out", "Hours", "Notes", "Reason"].map(q).join(","));
    for (const e of weekEntries) {
      lines.push(
        [
          crew.find((c) => c.id === e.crew_member_id)?.name ?? "",
          etDate(e.clock_in_at),
          etTime(e.clock_in_at),
          e.clock_out_at ? etTime(e.clock_out_at) : "still on",
          e.voided || !e.clock_out_at ? "0.00" : formatHours(entryMinutes(e)),
          entryFlags(e, settings).join("; "),
          e.edit_reason ?? "",
        ]
          .map(q)
          .join(",")
      );
    }
    const blob = new Blob([lines.join("\r\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `helper-hours-${weekStart}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <div className="tc-week-nav">
        <button className="tc-secondary" onClick={() => setWeekStart(addDays(weekStart, -7))}>
          ← Previous
        </button>
        <strong>{weekLabel(weekStart)}</strong>
        <button className="tc-secondary" onClick={() => setWeekStart(addDays(weekStart, 7))} disabled={weekStart >= thisWeek}>
          Next →
        </button>
        {weekStart !== thisWeek && (
          <button className="link-btn" onClick={() => setWeekStart(thisWeek)}>
            This week
          </button>
        )}
      </div>

      <div className="stat-tiles">
        <div className="stat-tile" style={{ cursor: "default" }}>
          <span className="stat-tile-value">{money(week.totalPay)}</span>
          <span className="stat-tile-label">To pay</span>
        </div>
        <div className="stat-tile" style={{ cursor: "default" }}>
          <span className="stat-tile-value">{formatHours(week.totalMinutes)}</span>
          <span className="stat-tile-label">Hours</span>
        </div>
        <div className="stat-tile" style={{ cursor: "default" }}>
          <span className="stat-tile-value">{week.rows.length}</span>
          <span className="stat-tile-label">Helpers</span>
        </div>
      </div>

      {week.openShifts.length > 0 && (
        <p className="tc-warning">
          {week.openShifts.length === 1 ? "One shift was" : `${week.openShifts.length} shifts were`} never clocked out and{" "}
          {week.openShifts.length === 1 ? "isn't" : "aren't"} counted yet. Fix {week.openShifts.length === 1 ? "it" : "them"} below before
          writing checks.
        </p>
      )}
      {week.missingRate.length > 0 && (
        <p className="tc-warning">
          No pay rate for {week.missingRate.map((r) => r.member.name).join(", ")}. Add it on the Crew tab; until then the total leaves
          them out.
        </p>
      )}

      <div className="tc-actions">
        <button onClick={() => window.print()}>Print</button>
        <button className="tc-secondary" onClick={downloadCsv} disabled={!week.rows.length}>
          Download CSV
        </button>
        <button className="tc-secondary" onClick={() => sendReport("weekly", weekStart)} disabled={!week.rows.length}>
          Email this summary now
        </button>
      </div>

      {week.rows.length === 0 ? (
        <p className="task-meta">No hours this week.</p>
      ) : (
        <table className="task-table tc-section">
          <thead>
            <tr>
              <th>Helper</th>
              {week.dates.map((d) => (
                <th key={d} className="tc-num">
                  {dayLabel(d)}
                </th>
              ))}
              <th className="tc-num">Hours</th>
              <th className="tc-num">Rate</th>
              <th className="tc-num">Pay</th>
            </tr>
          </thead>
          <tbody>
            {week.rows.map((r) => (
              <tr key={r.member.id}>
                <td data-label="Helper">
                  <strong>{r.member.name}</strong>
                </td>
                {r.days.map((m, i) => (
                  <td key={week.dates[i]} data-label={dayLabel(week.dates[i])} className="tc-num">
                    {m ? formatHours(m) : "–"}
                  </td>
                ))}
                <td data-label="Hours" className="tc-num">
                  <strong>{formatHours(r.minutes)}</strong>
                  {r.openShifts.length > 0 && <span className="tc-flag is-bad">+ open shift</span>}
                </td>
                <td data-label="Rate" className="tc-num">
                  {r.member.hourly_rate != null ? money(r.member.hourly_rate) : "No rate"}
                </td>
                <td data-label="Pay" className="tc-num">
                  <strong>{r.pay != null ? money(r.pay) : "–"}</strong>
                </td>
              </tr>
            ))}
            <tr className="tc-total-row">
              <td data-label="">Total</td>
              {week.dayTotals.map((m, i) => (
                <td key={week.dates[i]} data-label={dayLabel(week.dates[i])} className="tc-num">
                  {m ? formatHours(m) : "–"}
                </td>
              ))}
              <td data-label="Hours" className="tc-num">
                {formatHours(week.totalMinutes)}
              </td>
              <td className="tc-num"></td>
              <td data-label="Pay" className="tc-num">
                {money(week.totalPay)}
              </td>
            </tr>
          </tbody>
        </table>
      )}

      <section className="tc-section">
        <h2>Shifts this week</h2>
        {flagged.length > 0 && (
          <p className="task-meta">
            {flagged.length} {flagged.length === 1 ? "shift has a note" : "shifts have notes"}: fixed by hand, or clocked from off site.
          </p>
        )}
        <div className="tc-actions tc-no-print">
          <button className="tc-secondary" onClick={() => setEditing("new")} disabled={!crew.some((c) => c.active)}>
            Add a missed shift
          </button>
        </div>
        {editing && (
          <EntryEditor
            key={editing === "new" ? "new" : editing.id}
            entry={editing === "new" ? null : editing}
            crew={crew}
            projectId={ctx.projectId}
            organizationId={ctx.organizationId}
            userId={ctx.userId}
            defaultDate={weekStart >= thisWeek ? etDate(now) : addDays(weekStart, 6)}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              reload();
            }}
          />
        )}
        <EntryTable entries={weekEntries} crew={crew} settings={settings} now={now} showDay onEdit={(e) => setEditing(e)} />
      </section>
    </div>
  );
}
