import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { etTime, formatDuration } from "../lib/timeClock.js";
import "../styles/timeClock.css";

// A helper's own clock-in page, opened from their personal link. No login: the link's token is
// the key, and the server only ever returns this helper's own status and hours.
export default function ClockIn() {
  const { token } = useParams();
  const [state, setState] = useState("loading"); // loading | ready | error
  const [info, setInfo] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(""); // "" | "locating" | "saving"
  const [, setTick] = useState(0);
  const loadedAt = useRef(Date.now());

  useEffect(() => {
    document.title = "Time clock";
    call("status");
  }, [token]);

  // Keep the running time moving without asking the server every second.
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  async function call(action, location) {
    try {
      const res = await fetch("/api/time-clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, token, location }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (action === "status") {
          setError(body.error || "This link isn't working right now.");
          setState("error");
        } else {
          setError(body.error || "That didn't save. Try again.");
        }
        return false;
      }
      setInfo(body);
      loadedAt.current = Date.now();
      setError("");
      setState("ready");
      if (body.message && action !== "status") setMessage(body.message);
      return true;
    } catch {
      if (action === "status") {
        setError("Couldn't reach the time clock. Check your signal and try again.");
        setState("error");
      } else {
        setError("Couldn't reach the time clock. Check your signal and try again.");
      }
      return false;
    }
  }

  function getLocation() {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve({ location: null, reason: "unsupported" });
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            location: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy },
          }),
        (err) => resolve({ location: null, reason: err.code === 1 ? "denied" : "unavailable" }),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
      );
    });
  }

  async function punch(action) {
    setMessage("");
    setError("");
    let location = null;
    if (info?.locationMode !== "off") {
      setBusy("locating");
      const got = await getLocation();
      location = got.location;
      if (!location && info?.locationMode === "require") {
        setBusy("");
        setError(
          got.reason === "denied"
            ? "Location is turned off for this browser. Allow location for this site in your phone's settings, then try again."
            : "Couldn't get your location. Step outside or turn on location services, then try again."
        );
        return;
      }
    }
    setBusy("saving");
    await call(action, location);
    setBusy("");
  }

  // Minutes since the last server answer, added to running totals.
  const drift = info?.onClockSince ? Math.max(0, Math.round((Date.now() - loadedAt.current) / 60000)) : 0;
  const onClock = !!info?.onClockSince;

  return (
    <div className="clock-screen">
      <div className="clock-card">
        {state === "loading" && <p>Loading…</p>}

        {state === "error" && (
          <>
            <h1>Time clock</h1>
            <p className="auth-error">{error}</p>
          </>
        )}

        {state === "ready" && info && (
          <>
            <p className="clock-project">{info.project}</p>
            <h1>Hi, {info.name}</h1>

            <div className={`clock-status ${onClock ? "is-on" : "is-off"}`}>
              {onClock ? (
                <>
                  <strong>You're on the clock</strong>
                  <span>
                    since {etTime(info.onClockSince)} · {formatDuration(minutesSince(info.onClockSince, info.serverNow) + drift)}
                  </span>
                </>
              ) : (
                <strong>You're off the clock</strong>
              )}
            </div>

            <button
              className={`clock-btn ${onClock ? "clock-btn-out" : "clock-btn-in"}`}
              onClick={() => punch(onClock ? "clock_out" : "clock_in")}
              disabled={!!busy}
            >
              {busy === "locating" ? "Checking location…" : busy === "saving" ? "Saving…" : onClock ? "Clock out" : "Clock in"}
            </button>

            {message && <p className="clock-message">{message}</p>}
            {error && <p className="auth-error">{error}</p>}

            <div className="clock-totals">
              <div>
                <span className="clock-total-value">{formatDuration(info.todayMinutes + drift)}</span>
                <span className="clock-total-label">Today</span>
              </div>
              <div>
                <span className="clock-total-value">{formatDuration(info.weekMinutes + drift)}</span>
                <span className="clock-total-label">This week</span>
              </div>
            </div>

            {info.today.length > 0 && (
              <ul className="clock-shifts">
                {info.today.map((s) => (
                  <li key={s.in}>
                    {etTime(s.in)} – {s.out ? etTime(s.out) : "now"}
                  </li>
                ))}
              </ul>
            )}

            <p className="clock-hint">
              {info.locationMode !== "off" && "Your location is saved when you clock in and out. "}
              Save this page to your home screen so it's one tap next time: on iPhone tap Share, then Add to Home Screen;
              on Android tap ⋮, then Add to Home screen. Keep this link to yourself.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function minutesSince(iso, serverNowIso) {
  return Math.max(0, Math.round((new Date(serverNowIso).getTime() - new Date(iso).getTime()) / 60000));
}
