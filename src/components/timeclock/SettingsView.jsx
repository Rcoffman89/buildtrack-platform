import { useState } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { DAY_NAMES } from "../../lib/timeClock.js";

function hourLabel(h) {
  const suffix = h < 12 ? "AM" : "PM";
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}:00 ${suffix}`;
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);

// Who gets the reports and when, the pay week, and the location rule for clocking in.
export default function SettingsView({ ctx, reload }) {
  const s = ctx.settings;
  const [emails, setEmails] = useState(
    (s.saved ? s.report_emails : s.report_emails.length ? s.report_emails : [ctx.userEmail].filter(Boolean)).join(", ")
  );
  const [weekStartsOn, setWeekStartsOn] = useState(s.week_starts_on);
  const [dailyHour, setDailyHour] = useState(s.daily_report_hour);
  const [weeklyHour, setWeeklyHour] = useState(s.weekly_report_hour);
  const [mode, setMode] = useState(s.location_mode);
  const [siteLat, setSiteLat] = useState(s.site_lat);
  const [siteLng, setSiteLng] = useState(s.site_lng);
  const [radiusFt, setRadiusFt] = useState(Math.round((s.site_radius_m ?? 250) * 3.281));
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  function takeCurrentLocation() {
    setError("");
    if (!navigator.geolocation) return setError("This browser can't share its location.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setSiteLat(Math.round(pos.coords.latitude * 1e6) / 1e6);
        setSiteLng(Math.round(pos.coords.longitude * 1e6) / 1e6);
        setSaved("");
      },
      (err) => {
        setLocating(false);
        setError(err.code === 1 ? "Location is blocked for this browser. Allow it, then try again." : "Couldn't get your location. Try again outside.");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }

  async function save(e) {
    e.preventDefault();
    setError("");
    setSaved("");
    const list = emails
      .split(/[\s,;]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    const bad = list.filter((x) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
    if (bad.length) return setError(`These don't look like email addresses: ${bad.join(", ")}`);
    const radiusM = Math.round(Number(radiusFt) / 3.281);
    if (!(radiusM >= 25 && radiusM <= 5000)) return setError("Site radius must be between 100 and 16,000 feet.");

    setSaving(true);
    const { error } = await supabase.from("time_clock_settings").upsert(
      {
        project_id: ctx.projectId,
        organization_id: ctx.organizationId,
        report_emails: list,
        week_starts_on: Number(weekStartsOn),
        daily_report_hour: Number(dailyHour),
        weekly_report_hour: Number(weeklyHour),
        location_mode: mode,
        site_lat: siteLat ?? null,
        site_lng: siteLng ?? null,
        site_radius_m: radiusM,
        updated_at: new Date().toISOString(),
        updated_by: ctx.userId,
      },
      { onConflict: "project_id" }
    );
    setSaving(false);
    if (error) return setError(error.message);
    setSaved("Saved.");
    reload();
  }

  const lastDay = DAY_NAMES[(Number(weekStartsOn) + 6) % 7];

  return (
    <form className="task-form" onSubmit={save}>
      {!s.saved && (
        <p className="tc-warning">
          These settings aren't saved yet, so no emails go out. Check them and press Save.
        </p>
      )}

      <label htmlFor="tc-s-emails">Send the reports to</label>
      <textarea id="tc-s-emails" rows={2} value={emails} onChange={(e) => setEmails(e.target.value)} />
      <p className="task-meta" style={{ margin: "4px 0 0" }}>
        Separate addresses with commas. The weekly summary shows pay rates, so keep this to people who should see them.
      </p>

      <label htmlFor="tc-s-week">Pay week starts on</label>
      <select id="tc-s-week" value={weekStartsOn} onChange={(e) => setWeekStartsOn(e.target.value)}>
        {DAY_NAMES.map((d, i) => (
          <option key={d} value={i}>
            {d} (ends {DAY_NAMES[(i + 6) % 7]})
          </option>
        ))}
      </select>

      <label htmlFor="tc-s-daily">Daily report, every day at (Eastern)</label>
      <select id="tc-s-daily" value={dailyHour} onChange={(e) => setDailyHour(e.target.value)}>
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {hourLabel(h)}
          </option>
        ))}
      </select>

      <label htmlFor="tc-s-weekly">Weekly pay summary, the morning after {lastDay} at (Eastern)</label>
      <select id="tc-s-weekly" value={weeklyHour} onChange={(e) => setWeeklyHour(e.target.value)}>
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {hourLabel(h)}
          </option>
        ))}
      </select>
      <p className="task-meta" style={{ margin: "4px 0 0" }}>
        Days with no hours send nothing.
      </p>

      <label>Location when clocking in and out</label>
      <label className="tc-radio">
        <input type="radio" name="tc-mode" checked={mode === "record"} onChange={() => setMode("record")} />
        <span>Save it and flag anyone off site, but let them clock in either way</span>
      </label>
      <label className="tc-radio">
        <input type="radio" name="tc-mode" checked={mode === "require"} onChange={() => setMode("require")} />
        <span>Require it: no clocking in or out with location turned off (off-site taps are still flagged, not blocked)</span>
      </label>
      <label className="tc-radio">
        <input type="radio" name="tc-mode" checked={mode === "off"} onChange={() => setMode("off")} />
        <span>Don't use location</span>
      </label>

      {mode !== "off" && (
        <>
          <label>Job site location</label>
          {siteLat != null && siteLng != null ? (
            <p style={{ margin: "4px 0" }}>
              Set ({siteLat}, {siteLng}).{" "}
              <a href={`https://www.google.com/maps?q=${siteLat},${siteLng}`} target="_blank" rel="noreferrer">
                Check it on a map
              </a>
            </p>
          ) : (
            <p className="task-meta" style={{ margin: "4px 0" }}>
              Not set yet. Without it, locations are saved but nobody is flagged as off site.
            </p>
          )}
          <button type="button" className="tc-secondary" onClick={takeCurrentLocation} disabled={locating}>
            {locating ? "Getting location…" : "Use where I'm standing as the site"}
          </button>
          <p className="task-meta" style={{ margin: "4px 0 0" }}>Do this while you're at the site.</p>

          <label htmlFor="tc-s-radius">Flag taps farther than (feet)</label>
          <input id="tc-s-radius" type="number" inputMode="numeric" min="100" step="50" value={radiusFt} onChange={(e) => setRadiusFt(e.target.value)} />
          <p className="task-meta" style={{ margin: "4px 0 0" }}>
            Phone GPS can be off by a few hundred feet, so leave some room.
          </p>
        </>
      )}

      {error && <p className="auth-error">{error}</p>}
      {saved && <p className="tc-ok">{saved}</p>}

      <button type="submit" disabled={saving} style={{ marginTop: 16 }}>
        {saving ? "Saving…" : "Save"}
      </button>
    </form>
  );
}
