import { createClient } from "@supabase/supabase-js";
import { addDays, dayOfWeek, etDate, etHour } from "../../src/lib/timeClock.js";
import { buildDailyReport, buildWeeklyReport, cleanEmails, DEFAULT_SETTINGS, sendEmail } from "../lib/timeClockEmail.mjs";

// Time clock emails. Runs at the top of every hour and, for each project with report emails set
// on its Time Clock > Settings tab:
//   - daily report: at the project's daily report hour (Eastern), for today
//   - weekly pay summary: at the weekly report hour on the first day of a new pay week, for the
//     pay week that just ended
// A day or week with no hours sends nothing.
// Running hourly (rather than one fixed UTC time) keeps the send time right in Eastern time all
// year and lets the times be changed in the app. time_clock_report_log records each send so the
// same report never goes out twice. Netlify can also run it on demand from the Functions page.
//
// Uses RESEND_API_KEY / RESEND_FROM_ADDRESS / VITE_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY,
// which the other functions already use. No new environment variables.

export default async () => {
  if (!process.env.RESEND_API_KEY) {
    console.log("time-clock-reports: RESEND_API_KEY not set, nothing sent");
    return;
  }
  const admin = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const siteUrl = process.env.URL || "https://buildtrack-montego-platform.netlify.app";

  const { data: settingsRows, error } = await admin.from("time_clock_settings").select("*, projects(id,name,status)");
  if (error) {
    console.error("time-clock-reports: settings lookup failed", error.message);
    return;
  }

  const hour = etHour();
  const today = etDate();

  for (const row of settingsRows ?? []) {
    const settings = { ...DEFAULT_SETTINGS, ...row };
    const project = row.projects;
    const to = cleanEmails(settings.report_emails);
    if (!project || !to.length) continue;

    try {
      // From the report hour on (not just at it), so a run that failed or was skipped catches
      // up an hour later. The log keeps it to one send per report.
      if (hour >= settings.daily_report_hour) {
        await sendOnce(admin, { project, settings, to, kind: "daily", periodStart: today }, () =>
          buildDailyReport({ admin, project, settings, date: today, siteUrl })
        );
      }
      if (hour >= settings.weekly_report_hour && dayOfWeek(today) === settings.week_starts_on) {
        const weekStart = addDays(today, -7);
        await sendOnce(admin, { project, settings, to, kind: "weekly", periodStart: weekStart }, () =>
          buildWeeklyReport({ admin, project, settings, weekStart, siteUrl })
        );
      }
    } catch (err) {
      console.error(`time-clock-reports: ${project.name} failed`, err.message);
    }
  }
};

async function sendOnce(admin, { project, settings, to, kind, periodStart }, build) {
  const { data: already, error: logErr } = await admin
    .from("time_clock_report_log")
    .select("id")
    .match({ project_id: project.id, kind, period_start: periodStart })
    .maybeSingle();
  if (logErr) throw new Error(`report log lookup failed: ${logErr.message}`);
  if (already) return;

  const report = await build();
  if (!report) {
    console.log(`time-clock-reports: ${project.name} ${kind} ${periodStart}: no hours yet, nothing sent`);
    return;
  }
  await sendEmail({ to, subject: report.subject, html: report.html });
  const { error: insErr } = await admin.from("time_clock_report_log").insert({
    project_id: project.id,
    organization_id: settings.organization_id,
    kind,
    period_start: periodStart,
    recipients: to,
  });
  if (insErr && insErr.code !== "23505") console.error("time-clock-reports: report log insert failed", insErr.message);
  console.log(`time-clock-reports: ${project.name} ${kind} ${periodStart} sent to ${to.length} recipient(s)`);
}

export const config = {
  schedule: "0 * * * *",
};
