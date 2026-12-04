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
  utcWindow,
  weekLabel,
} from "../../src/lib/timeClock.js";

// Builds and sends the time clock emails (daily report and weekly pay summary). Used by the
// hourly scheduled function and by the admin "Send now" endpoint. Sent with the same Resend
// setup as the weekly spend email and the RFP invites.

export const DEFAULT_SETTINGS = {
  report_emails: [],
  week_starts_on: 1,
  daily_report_hour: 19,
  weekly_report_hour: 6,
  location_mode: "record",
  site_lat: null,
  site_lng: null,
  site_radius_m: 250,
};

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const th = 'style="padding:6px 10px;border-bottom:1px solid #d6dbe1;text-align:left;font-size:12px;color:#57677a"';
const thR = 'style="padding:6px 10px;border-bottom:1px solid #d6dbe1;text-align:right;font-size:12px;color:#57677a"';
const td = 'style="padding:6px 10px;border-bottom:1px solid #e3e6ea;text-align:left;vertical-align:top"';
const tdR = 'style="padding:6px 10px;border-bottom:1px solid #e3e6ea;text-align:right;vertical-align:top;white-space:nowrap"';
const warn = 'style="margin:0 0 12px;padding:10px 12px;background:#fbf0dc;color:#7a4f10;border-radius:6px"';

function wrap(title, body) {
  return `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#16232f;max-width:760px;font-size:14px">
  <h1 style="font-size:20px;margin:0 0 12px">${esc(title)}</h1>
  ${body}
  </div>`;
}

async function loadCrew(admin, projectId) {
  const { data, error } = await admin
    .from("crew_members")
    .select("id,name,hourly_rate,active")
    .eq("project_id", projectId);
  if (error) throw new Error(`crew lookup failed: ${error.message}`);
  return data ?? [];
}

async function loadEntries(admin, projectId, startDate, endDateExclusive) {
  const win = utcWindow(startDate, endDateExclusive);
  const { data, error } = await admin
    .from("time_entries")
    .select("*")
    .eq("project_id", projectId)
    .gte("clock_in_at", win.from)
    .lt("clock_in_at", win.to)
    .order("clock_in_at");
  if (error) throw new Error(`time entries lookup failed: ${error.message}`);
  const last = addDays(endDateExclusive, -1);
  return (data ?? []).filter((e) => {
    const d = etDate(e.clock_in_at);
    return d >= startDate && d <= last;
  });
}

async function loadOpenShifts(admin, projectId) {
  const { data } = await admin
    .from("time_entries")
    .select("*")
    .eq("project_id", projectId)
    .is("clock_out_at", null)
    .eq("voided", false);
  return data ?? [];
}

// Daily report for one Eastern date. Returns null when nobody worked and nobody is on the clock.
export async function buildDailyReport({ admin, project, settings, date, siteUrl }) {
  const crew = await loadCrew(admin, project.id);
  const byId = Object.fromEntries(crew.map((c) => [c.id, c]));
  const entries = (await loadEntries(admin, project.id, date, addDays(date, 1))).filter((e) => !e.voided);
  const open = await loadOpenShifts(admin, project.id);
  // Shifts left open from an earlier day still need fixing, so they're listed too.
  const olderOpen = open.filter((e) => etDate(e.clock_in_at) < date);
  if (!entries.length && !olderOpen.length) return null;

  const now = Date.now();
  const closed = entries.filter((e) => e.clock_out_at);
  const running = entries.filter((e) => !e.clock_out_at);
  const people = new Set(entries.map((e) => e.crew_member_id));
  const closedMinutes = closed.reduce((s, e) => s + entryMinutes(e), 0);

  const stillOn = [...running, ...olderOpen];
  const stillOnHtml = stillOn.length
    ? `<p ${warn}><strong>Still clocked in:</strong> ${stillOn
        .map((e) => `${esc(byId[e.crew_member_id]?.name ?? "Unknown")} (since ${esc(etTime(e.clock_in_at))}${etDate(e.clock_in_at) !== date ? ` on ${esc(dayLabel(etDate(e.clock_in_at)))}` : ""})`)
        .join(", ")}. Their hours aren't counted until they clock out or you fix the shift.</p>`
    : "";

  const rows = entries
    .slice()
    .sort((a, b) => (byId[a.crew_member_id]?.name ?? "").localeCompare(byId[b.crew_member_id]?.name ?? "") || a.clock_in_at.localeCompare(b.clock_in_at))
    .map((e) => {
      const flags = entryFlags(e, settings).filter((f) => f !== "Still clocked in");
      return `<tr><td ${td}>${esc(byId[e.crew_member_id]?.name ?? "Unknown")}</td><td ${td}>${esc(etTime(e.clock_in_at))}</td><td ${td}>${
        e.clock_out_at ? esc(etTime(e.clock_out_at)) : "<em>still on</em>"
      }</td><td ${tdR}>${e.clock_out_at ? formatHours(entryMinutes(e)) : `(${formatHours(entryMinutes(e, now))} so far)`}</td><td ${td}>${esc(flags.join("; "))}</td></tr>`;
    })
    .join("");

  const link = `${siteUrl}/projects/${project.id}/time-clock`;
  const title = `${project.name} time clock, ${dayLabel(date, { weekday: "long" })}`;
  const summary = entries.length
    ? `<p style="margin:0 0 12px;font-size:16px">${people.size} ${people.size === 1 ? "helper" : "helpers"} worked, <strong>${formatHours(closedMinutes)} hours</strong> clocked out so far.</p>`
    : `<p style="margin:0 0 12px;font-size:16px">Nobody clocked in today.</p>`;
  const table = entries.length
    ? `<table style="border-collapse:collapse;font-size:14px;margin-bottom:14px;width:100%">
    <tr><th ${th}>Helper</th><th ${th}>In</th><th ${th}>Out</th><th ${thR}>Hours</th><th ${th}>Notes</th></tr>${rows}</table>`
    : "";
  const html = wrap(title, `${summary}${stillOnHtml}${table}<p style="margin:0"><a href="${esc(link)}">Open the time clock in BuildTrack</a></p>`);
  return { subject: title, html };
}

// Weekly pay summary for the pay week starting weekStart. Returns null when nobody worked.
export async function buildWeeklyReport({ admin, project, settings, weekStart, siteUrl }) {
  const crew = await loadCrew(admin, project.id);
  const entries = await loadEntries(admin, project.id, weekStart, addDays(weekStart, 7));
  const week = summarizeWeek({ entries, crew, weekStart });
  if (!week.rows.length) return null;

  const dayHeads = week.dates.map((d) => `<th ${thR}>${esc(dayLabel(d).split(",")[0])}</th>`).join("");
  const bodyRows = week.rows
    .map((r) => {
      const days = r.days.map((m) => `<td ${tdR}>${m ? formatHours(m) : "&ndash;"}</td>`).join("");
      return `<tr><td ${td}><strong>${esc(r.member.name)}</strong></td>${days}<td ${tdR}><strong>${formatHours(r.minutes)}</strong></td><td ${tdR}>${
        r.member.hourly_rate != null ? money(r.member.hourly_rate) : "<em>no rate</em>"
      }</td><td ${tdR}><strong>${r.pay != null ? money(r.pay) : "&ndash;"}</strong></td></tr>`;
    })
    .join("");
  const totalsRow = `<tr><td ${td}><strong>Total</strong></td>${week.dayTotals
    .map((m) => `<td ${tdR}>${m ? formatHours(m) : "&ndash;"}</td>`)
    .join("")}<td ${tdR}><strong>${formatHours(week.totalMinutes)}</strong></td><td ${tdR}></td><td ${tdR}><strong>${money(week.totalPay)}</strong></td></tr>`;

  const warnings = [];
  if (week.openShifts.length) {
    const names = [...new Set(week.openShifts.map((e) => crew.find((c) => c.id === e.crew_member_id)?.name ?? "Unknown"))];
    warnings.push(`${week.openShifts.length} ${week.openShifts.length === 1 ? "shift was" : "shifts were"} never clocked out (${esc(names.join(", "))}) and ${week.openShifts.length === 1 ? "isn't" : "aren't"} counted. Fix ${week.openShifts.length === 1 ? "it" : "them"} on the time clock before writing checks.`);
  }
  if (week.missingRate.length) {
    warnings.push(`No pay rate set for ${esc(week.missingRate.map((r) => r.member.name).join(", "))}, so the total leaves them out.`);
  }
  const flagged = week.rows.flatMap((r) => r.shifts).filter((e) => entryFlags(e, settings).length);
  const warnHtml = warnings.map((w) => `<p ${warn}>${w}</p>`).join("");

  const detail = week.rows
    .map((r) => {
      const lines = r.shifts
        .map((e) => {
          const flags = entryFlags(e, settings);
          return `<li>${esc(dayLabel(etDate(e.clock_in_at)))}: ${esc(etTime(e.clock_in_at))} – ${esc(etTime(e.clock_out_at))}, ${formatHours(entryMinutes(e))} h${
            flags.length ? ` <span style="color:#96631a">(${esc(flags.join("; "))})</span>` : ""
          }</li>`;
        })
        .join("");
      const openLines = r.openShifts
        .map((e) => `<li>${esc(dayLabel(etDate(e.clock_in_at)))}: clocked in ${esc(etTime(e.clock_in_at))}, <span style="color:#96631a">never clocked out (not counted)</span></li>`)
        .join("");
      return `<p style="margin:12px 0 4px"><strong>${esc(r.member.name)}</strong></p><ul style="margin:0;padding-left:18px">${lines}${openLines}</ul>`;
    })
    .join("");

  const link = `${siteUrl}/projects/${project.id}/time-clock?tab=week&week=${weekStart}`;
  const title = `${project.name} hours for checks, ${weekLabel(weekStart)}`;
  const html = wrap(
    title,
    `<p style="margin:0 0 12px;font-size:16px">Total to pay: <strong>${money(week.totalPay)}</strong> for ${formatHours(week.totalMinutes)} hours across ${week.rows.length} ${
      week.rows.length === 1 ? "helper" : "helpers"
    }.</p>
  ${warnHtml}
  <table style="border-collapse:collapse;font-size:13px;margin-bottom:14px">
    <tr><th ${th}>Helper</th>${dayHeads}<th ${thR}>Hours</th><th ${thR}>Rate</th><th ${thR}>Pay</th></tr>
    ${bodyRows}${totalsRow}</table>
  ${flagged.length ? `<p style="margin:0 0 8px;color:#57677a">${flagged.length} ${flagged.length === 1 ? "shift has a note" : "shifts have notes"} below (fixed by hand, or clocked from off site).</p>` : ""}
  <h2 style="font-size:16px;margin:18px 0 4px">Shifts</h2>
  ${detail}
  <p style="margin:16px 0 0"><a href="${esc(link)}">Open this week in BuildTrack</a> (print or download it there)</p>`
  );
  return { subject: title, html };
}

export async function sendEmail({ to, subject, html }) {
  if (!process.env.RESEND_API_KEY) throw new Error("RESEND_API_KEY isn't set on Netlify");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_ADDRESS || "BuildTrack <onboarding@resend.dev>",
      to,
      subject,
      html,
    }),
  });
  if (!res.ok) throw new Error(`Resend refused the email (${res.status}): ${await res.text()}`);
}

export function cleanEmails(list) {
  return (list ?? []).map((s) => String(s).trim()).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
}
