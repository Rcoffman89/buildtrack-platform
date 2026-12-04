import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabaseClient.js";
import { useAuth } from "../contexts/AuthContext.jsx";
import { addDays, etDate, utcWindow, weekStartFor } from "../lib/timeClock.js";
import TodayView from "../components/timeclock/TodayView.jsx";
import WeekView from "../components/timeclock/WeekView.jsx";
import CrewView from "../components/timeclock/CrewView.jsx";
import SettingsView from "../components/timeclock/SettingsView.jsx";
import "../styles/timeClock.css";

const DEFAULTS = {
  report_emails: [],
  week_starts_on: 1,
  daily_report_hour: 19,
  weekly_report_hour: 6,
  location_mode: "record",
  site_lat: null,
  site_lng: null,
  site_radius_m: 250,
};

const TABS = [
  ["today", "On site"],
  ["week", "Week & pay"],
  ["crew", "Crew"],
  ["settings", "Settings"],
];

// Admin-only page: who's on the clock, the pay week, the helpers and their links, and settings.
// Everything here is admin-only in the database too (0021_time_clock.sql).
export default function TimeClock() {
  const { projectId } = useParams();
  const { isAdmin, organizationId, user, role } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([k]) => k === params.get("tab")) ? params.get("tab") : "today";

  const [crew, setCrew] = useState(null);
  const [settings, setSettings] = useState(DEFAULTS);
  const [todayEntries, setTodayEntries] = useState([]);
  const [weekEntries, setWeekEntries] = useState([]);
  const [openShifts, setOpenShifts] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(Date.now());
  const loadSeq = useRef(0);

  const today = etDate(now);
  const weekParam = params.get("week");
  const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(weekParam || "")
    ? weekStartFor(weekParam, settings.week_starts_on)
    : weekStartFor(today, settings.week_starts_on);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const [crewRes, settingsRes, openRes] = await Promise.all([
      supabase.from("crew_members").select("*").eq("project_id", projectId).order("name"),
      supabase.from("time_clock_settings").select("*").eq("project_id", projectId).maybeSingle(),
      supabase.from("time_entries").select("*").eq("project_id", projectId).is("clock_out_at", null).eq("voided", false),
    ]);
    if (seq !== loadSeq.current) return;
    const firstError = crewRes.error || settingsRes.error || openRes.error;
    if (firstError) {
      const missing = /does not exist|could not find the table|schema cache/i.test(firstError.message);
      setError(
        missing
          ? "The time clock isn't set up in the database yet. Run supabase/migrations/0021_time_clock.sql in the Supabase SQL editor, then reload this page."
          : firstError.message
      );
      setCrew([]);
      return;
    }
    const s = settingsRes.data ? { ...DEFAULTS, ...settingsRes.data, saved: true } : { ...DEFAULTS, saved: false };
    const ws = /^\d{4}-\d{2}-\d{2}$/.test(weekParam || "")
      ? weekStartFor(weekParam, s.week_starts_on)
      : weekStartFor(etDate(), s.week_starts_on);
    const t = etDate();
    const tWin = utcWindow(t, addDays(t, 1));
    const wWin = utcWindow(ws, addDays(ws, 7));
    const [todayRes, weekRes] = await Promise.all([
      supabase.from("time_entries").select("*").eq("project_id", projectId).gte("clock_in_at", tWin.from).lt("clock_in_at", tWin.to).order("clock_in_at"),
      supabase.from("time_entries").select("*").eq("project_id", projectId).gte("clock_in_at", wWin.from).lt("clock_in_at", wWin.to).order("clock_in_at"),
    ]);
    if (seq !== loadSeq.current) return;
    if (todayRes.error || weekRes.error) {
      setError((todayRes.error || weekRes.error).message);
      return;
    }
    setError("");
    setCrew(crewRes.data ?? []);
    setSettings(s);
    setOpenShifts(openRes.data ?? []);
    setTodayEntries(todayRes.data ?? []);
    setWeekEntries(weekRes.data ?? []);
    setNow(Date.now());
  }, [projectId, weekParam]);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  // The On site tab refreshes itself every minute.
  useEffect(() => {
    if (!isAdmin || tab !== "today") return;
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [isAdmin, tab, load]);

  function setTab(next) {
    const p = new URLSearchParams(params);
    p.set("tab", next);
    setParams(p, { replace: true });
    setNotice("");
  }

  function setWeekStart(ws) {
    const p = new URLSearchParams(params);
    p.set("tab", "week");
    p.set("week", ws);
    setParams(p, { replace: true });
  }

  async function sendReport(kind, date) {
    setNotice("");
    if (!settings.saved || !settings.report_emails.length) {
      setNotice("Add who gets the reports on the Settings tab and press Save first.");
      return;
    }
    if (!window.confirm(`Email the ${kind === "daily" ? "daily report" : "weekly pay summary"} now to ${settings.report_emails.join(", ")}?`)) return;
    const {
      data: { session },
    } = await supabase.auth.getSession();
    try {
      const res = await fetch("/api/time-clock-send", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ projectId, kind, date }),
      });
      const body = await res.json().catch(() => ({}));
      setNotice(res.ok ? `Sent to ${body.to.join(", ")}.` : body.error || "Couldn't send.");
    } catch {
      setNotice("Couldn't reach the server to send it.");
    }
  }

  if (!role) return <p>Loading…</p>;
  if (!isAdmin) return <p className="task-meta">Only admins can see the time clock.</p>;

  const ctx = {
    crew: crew ?? [],
    settings,
    now,
    projectId,
    organizationId,
    userId: user?.id,
    userEmail: user?.email,
  };

  return (
    <div>
      <div className="dash-header" style={{ marginBottom: 12 }}>
        <h1>Time Clock</h1>
        <button className="tc-secondary tc-no-print" onClick={load}>
          Refresh
        </button>
      </div>

      <div className="dash-filters tc-tabs">
        {TABS.map(([key, label]) => (
          <button key={key} className={`filter-btn ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>

      {error && <p className="auth-error">{error}</p>}
      {notice && <p className="tc-warning">{notice}</p>}
      {!crew && !error && <p>Loading…</p>}

      {crew && !error && (
        <>
          {crew.length === 0 && tab !== "crew" && tab !== "settings" && (
            <p className="tc-warning">
              No helpers yet. Add them on the{" "}
              <button className="link-btn" onClick={() => setTab("crew")}>
                Crew tab
              </button>{" "}
              to get each one a clock-in link.
            </p>
          )}
          {tab === "today" && <TodayView ctx={ctx} entries={todayEntries} openShifts={openShifts} reload={load} sendReport={sendReport} />}
          {tab === "week" && (
            <WeekView ctx={ctx} weekStart={weekStart} setWeekStart={setWeekStart} entries={weekEntries} reload={load} sendReport={sendReport} />
          )}
          {tab === "crew" && <CrewView ctx={ctx} reload={load} />}
          {tab === "settings" && <SettingsView ctx={ctx} reload={load} key={settings.saved ? "saved" : "new"} />}
        </>
      )}
    </div>
  );
}
