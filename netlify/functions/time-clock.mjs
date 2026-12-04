import { createClient } from "@supabase/supabase-js";
import {
  addDays,
  distanceMeters,
  entryMinutes,
  etDate,
  utcWindow,
  weekStartFor,
} from "../../src/lib/timeClock.js";

// The helper clock-in page (/clock/<token>) talks only to this function. Helpers have no
// BuildTrack login, so they never touch the database directly; this uses the service role, but
// every query below is scoped by the crew_members row the token points to, never by anything
// else in the request. It returns the helper's own status and hours only: no pay rate, no other
// helper, no budget or project data beyond the project's name.
const admin = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const TOKEN_PATTERN = /^[a-f0-9]{32,128}$/;

export default async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const body = await req.json().catch(() => null);
  const token = typeof body?.token === "string" ? body.token.trim().toLowerCase() : "";
  const action = body?.action;
  if (!TOKEN_PATTERN.test(token)) return json({ error: "This clock-in link isn't valid. Ask for a new one." }, 404);

  // The token lookup is the whole authorization boundary.
  const { data: member, error: memberErr } = await admin
    .from("crew_members")
    .select("id,organization_id,project_id,name,active")
    .eq("clock_token", token)
    .maybeSingle();
  if (memberErr) {
    console.error("time-clock: member lookup failed", memberErr.message);
    return json({ error: "The time clock isn't available right now. Try again in a minute." }, 500);
  }
  if (!member) return json({ error: "This clock-in link isn't valid. Ask for a new one." }, 404);
  if (!member.active) return json({ error: "This clock-in link has been switched off. Ask for a new one." }, 410);

  const [{ data: project }, { data: settingsRow }] = await Promise.all([
    admin.from("projects").select("id,name").eq("id", member.project_id).single(),
    admin
      .from("time_clock_settings")
      .select("week_starts_on,location_mode,site_lat,site_lng,site_radius_m")
      .eq("project_id", member.project_id)
      .maybeSingle(),
  ]);
  const settings = {
    week_starts_on: settingsRow?.week_starts_on ?? 1,
    location_mode: settingsRow?.location_mode ?? "record",
    site_lat: settingsRow?.site_lat ?? null,
    site_lng: settingsRow?.site_lng ?? null,
    site_radius_m: settingsRow?.site_radius_m ?? 250,
  };

  if (action === "status") {
    return json(await status(member, project, settings));
  }

  if (action === "clock_in" || action === "clock_out") {
    const loc = readLocation(body?.location);
    if (settings.location_mode === "require" && !loc) {
      return json(
        { error: "Your location is needed to clock in or out here. Turn on location for this browser and try again.", needsLocation: true },
        400
      );
    }
    const useLoc = settings.location_mode === "off" ? null : loc;
    const distance = useLoc ? distanceMeters(useLoc.lat, useLoc.lng, settings.site_lat, settings.site_lng) : null;

    const { data: open } = await admin
      .from("time_entries")
      .select("id,clock_in_at")
      .eq("crew_member_id", member.id)
      .is("clock_out_at", null)
      .eq("voided", false)
      .maybeSingle();

    const nowIso = new Date().toISOString();

    if (action === "clock_in") {
      if (open) {
        return json({ ...(await status(member, project, settings)), message: "You're already clocked in." });
      }
      const { error } = await admin.from("time_entries").insert({
        organization_id: member.organization_id,
        project_id: member.project_id,
        crew_member_id: member.id,
        clock_in_at: nowIso,
        in_lat: useLoc?.lat ?? null,
        in_lng: useLoc?.lng ?? null,
        in_accuracy_m: useLoc?.accuracy ?? null,
        in_distance_m: distance,
        in_source: "phone",
      });
      if (error) {
        // 23505 = the one-open-shift index: a second tap raced the first one. They're clocked in.
        if (error.code === "23505") {
          return json({ ...(await status(member, project, settings)), message: "You're already clocked in." });
        }
        console.error("time-clock: clock in failed", error.message);
        return json({ error: "Clock in didn't save. Try again." }, 500);
      }
      return json({ ...(await status(member, project, settings)), message: "You're clocked in." });
    }

    // clock_out
    if (!open) {
      return json({ ...(await status(member, project, settings)), message: "You're not clocked in." });
    }
    if (new Date(nowIso).getTime() - new Date(open.clock_in_at).getTime() < 1000) {
      return json({ error: "You just clocked in. Wait a moment before clocking out." }, 409);
    }
    const { error } = await admin
      .from("time_entries")
      .update({
        clock_out_at: nowIso,
        out_lat: useLoc?.lat ?? null,
        out_lng: useLoc?.lng ?? null,
        out_accuracy_m: useLoc?.accuracy ?? null,
        out_distance_m: distance,
        out_source: "phone",
      })
      .eq("id", open.id)
      .eq("crew_member_id", member.id)
      .is("clock_out_at", null);
    if (error) {
      console.error("time-clock: clock out failed", error.message);
      return json({ error: "Clock out didn't save. Try again." }, 500);
    }
    return json({ ...(await status(member, project, settings)), message: "You're clocked out." });
  }

  return json({ error: "Unknown action" }, 400);
};

// The helper's own picture: on the clock or not, today's shifts, this pay week's hours.
async function status(member, project, settings) {
  const today = etDate();
  const weekStart = weekStartFor(today, settings.week_starts_on);
  const win = utcWindow(weekStart, addDays(weekStart, 7));
  const { data: rows } = await admin
    .from("time_entries")
    .select("clock_in_at,clock_out_at,voided")
    .eq("crew_member_id", member.id)
    .eq("voided", false)
    .gte("clock_in_at", win.from)
    .lt("clock_in_at", win.to)
    .order("clock_in_at");
  const { data: open } = await admin
    .from("time_entries")
    .select("clock_in_at")
    .eq("crew_member_id", member.id)
    .is("clock_out_at", null)
    .eq("voided", false)
    .maybeSingle();

  const weekEnd = addDays(weekStart, 6);
  const inWeek = (rows ?? []).filter((e) => {
    const d = etDate(e.clock_in_at);
    return d >= weekStart && d <= weekEnd;
  });
  const todays = inWeek.filter((e) => etDate(e.clock_in_at) === today);
  const now = Date.now();

  return {
    name: member.name.split(/\s+/)[0],
    project: project?.name ?? "",
    locationMode: settings.location_mode,
    onClockSince: open?.clock_in_at ?? null,
    serverNow: new Date(now).toISOString(),
    todayMinutes: todays.reduce((s, e) => s + entryMinutes(e, now), 0),
    weekMinutes: inWeek.reduce((s, e) => s + entryMinutes(e, now), 0),
    weekStart,
    today: todays.map((e) => ({ in: e.clock_in_at, out: e.clock_out_at })),
  };
}

function readLocation(loc) {
  if (!loc || typeof loc !== "object") return null;
  const lat = Number(loc.lat);
  const lng = Number(loc.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const accuracy = Number(loc.accuracy);
  return { lat, lng, accuracy: Number.isFinite(accuracy) ? Math.round(accuracy) : null };
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export const config = {
  path: "/api/time-clock",
};
