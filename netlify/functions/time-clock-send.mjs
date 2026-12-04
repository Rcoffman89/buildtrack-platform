import { createClient } from "@supabase/supabase-js";
import { etDate } from "../../src/lib/timeClock.js";
import { buildDailyReport, buildWeeklyReport, cleanEmails, DEFAULT_SETTINGS, sendEmail } from "../lib/timeClockEmail.mjs";

// "Send now" on the Time Clock page: emails a daily report or a weekly pay summary straight
// away to the project's report emails. Admins only, for their own organization's projects.
// Manual sends don't touch time_clock_report_log, so the scheduled email still goes out as usual.
const admin = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export default async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const callerToken = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!callerToken) return json({ error: "Missing Authorization header" }, 401);
  const { data: callerData, error: callerError } = await admin.auth.getUser(callerToken);
  if (callerError || !callerData?.user) return json({ error: "Invalid session" }, 401);
  const { data: caller } = await admin.from("profiles").select("role,organization_id").eq("id", callerData.user.id).single();
  if (caller?.role !== "admin" || !caller.organization_id) return json({ error: "Only admins can send time clock reports" }, 403);

  const body = await req.json().catch(() => null);
  const kind = body?.kind;
  const date = body?.date;
  if (!["daily", "weekly"].includes(kind) || !DATE_PATTERN.test(date || "")) return json({ error: "Bad request" }, 400);

  const { data: project } = await admin
    .from("projects")
    .select("id,name,organization_id")
    .eq("id", body?.projectId)
    .maybeSingle();
  if (!project || project.organization_id !== caller.organization_id) return json({ error: "Project not found" }, 404);

  const { data: row } = await admin.from("time_clock_settings").select("*").eq("project_id", project.id).maybeSingle();
  const settings = { ...DEFAULT_SETTINGS, ...(row ?? {}) };
  const to = cleanEmails(settings.report_emails);
  if (!to.length) return json({ error: "Add a report email on the Settings tab first." }, 400);
  if (!process.env.RESEND_API_KEY) return json({ error: "Email isn't set up on Netlify (RESEND_API_KEY)." }, 500);

  const siteUrl = process.env.URL || "https://buildtrack-montego-platform.netlify.app";
  try {
    const report =
      kind === "daily"
        ? await buildDailyReport({ admin, project, settings, date, siteUrl })
        : await buildWeeklyReport({ admin, project, settings, weekStart: date, siteUrl });
    if (!report) {
      return json({ error: kind === "daily" ? "Nobody clocked in that day, so there's nothing to send." : "Nobody has hours that week, so there's nothing to send." }, 400);
    }
    await sendEmail({ to, subject: report.subject, html: report.html });
    return json({ success: true, to, subject: report.subject, today: etDate() });
  } catch (err) {
    console.error("time-clock-send:", err.message);
    return json({ error: `Couldn't send: ${err.message}` }, 500);
  }
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
}

export const config = {
  path: "/api/time-clock-send",
};
