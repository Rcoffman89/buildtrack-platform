// Time clock helpers shared by the browser pages and the Netlify functions (no browser-only APIs
// here). Everything is shown in Eastern time, and a shift belongs to the day it started on.

export const TZ = "America/New_York";

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Eastern calendar date (YYYY-MM-DD) of an instant.
export function etDate(value = Date.now()) {
  return new Date(value).toLocaleDateString("en-CA", { timeZone: TZ });
}

// "7:02 AM"
export function etTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
}

// "HH:MM" (24-hour) in Eastern time, for <input type="time">.
export function etTimeInput(value) {
  if (!value) return "";
  const parts = etParts(new Date(value).getTime());
  return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

// "Fri Dec 4" for a YYYY-MM-DD date.
export function dayLabel(dateStr, { weekday = "short" } = {}) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday,
    month: "short",
    day: "numeric",
  });
}

// "Mon Nov 30 – Sun Dec 6"
export function weekLabel(weekStart) {
  return `${dayLabel(weekStart)} – ${dayLabel(addDays(weekStart, 6))}`;
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// 0 = Sunday … 6 = Saturday
export function dayOfWeek(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// First day of the pay week that contains dateStr.
export function weekStartFor(dateStr, weekStartsOn = 1) {
  const back = (dayOfWeek(dateStr) - weekStartsOn + 7) % 7;
  return addDays(dateStr, -back);
}

export function weekDates(weekStart) {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

function etParts(ts) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ts));
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute"), second: get("second") };
}

// Minutes Eastern time is ahead of UTC at an instant (-300 in winter, -240 in summer).
function etOffsetMinutes(ts) {
  const p = etParts(ts);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(ts / 1000) * 1000) / 60000);
}

// Eastern wall-clock date + "HH:MM" -> ISO instant. Used when an admin types a time.
export function etWallToIso(dateStr, timeStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [h, mi] = timeStr.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, h, mi);
  let ts = wall - etOffsetMinutes(wall) * 60000;
  ts = wall - etOffsetMinutes(ts) * 60000;
  return new Date(ts).toISOString();
}

// The Eastern hour (0-23) right now, for the scheduled report checks.
export function etHour(value = Date.now()) {
  return etParts(new Date(value).getTime()).hour;
}

// A UTC window wide enough to hold every shift that starts on the Eastern dates from startDate
// up to (not including) endDate. Results still need filtering with etDate().
export function utcWindow(startDate, endDateExclusive) {
  return {
    from: `${addDays(startDate, -1)}T00:00:00Z`,
    to: `${addDays(endDateExclusive, 1)}T12:00:00Z`,
  };
}

// Whole minutes a shift has lasted (running shifts count up to `now`).
export function entryMinutes(entry, now = Date.now()) {
  const start = new Date(entry.clock_in_at).getTime();
  const end = entry.clock_out_at ? new Date(entry.clock_out_at).getTime() : now;
  return Math.max(0, Math.round((end - start) / 60000));
}

export function minutesToHours(minutes) {
  return Math.round((minutes / 60) * 100) / 100;
}

// "8.25"
export function formatHours(minutes) {
  return minutesToHours(minutes).toFixed(2);
}

// "8 h 15 m"
export function formatDuration(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} m`;
  return m ? `${h} h ${m} m` : `${h} h`;
}

export function money(n) {
  return `$${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function payFor(minutes, rate) {
  if (rate == null || rate === "") return null;
  return Math.round((minutes / 60) * Number(rate) * 100) / 100;
}

// Great-circle distance in metres.
export function distanceMeters(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => v == null || Number.isNaN(Number(v)))) return null;
  const rad = (x) => (Number(x) * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

// Short warnings for one shift, for the dashboard and the emails.
export function entryFlags(entry, settings) {
  const flags = [];
  if (entry.voided) flags.push("Voided");
  if (!entry.clock_out_at) flags.push("Still clocked in");
  const radius = settings?.site_radius_m ?? 250;
  const mode = settings?.location_mode ?? "record";
  if (mode !== "off") {
    if (entry.in_source === "phone" && entry.in_lat == null) flags.push("No location at clock-in");
    if (entry.in_distance_m != null && entry.in_distance_m > radius) flags.push(`Clocked in ${formatDistance(entry.in_distance_m)} from site`);
    if (entry.clock_out_at && entry.out_source === "phone" && entry.out_lat == null) flags.push("No location at clock-out");
    if (entry.out_distance_m != null && entry.out_distance_m > radius) flags.push(`Clocked out ${formatDistance(entry.out_distance_m)} from site`);
  }
  if (entry.in_source === "admin" && entry.out_source === "admin") flags.push("Added by admin");
  else if (entry.edited_at || entry.in_source === "admin" || entry.out_source === "admin") flags.push("Fixed by admin");
  return flags;
}

export function formatDistance(m) {
  if (m == null) return "";
  return m >= 1000 ? `${(m / 1609.34).toFixed(1)} mi` : `${Math.round(m * 3.281).toLocaleString("en-US")} ft`;
}

// Weekly totals per helper. `entries` may include other weeks and voided shifts; both are left
// out. Running shifts are left out of hours and pay (they're listed in `openShifts` instead) so
// nobody gets paid for a shift that was never clocked out.
export function summarizeWeek({ entries, crew, weekStart }) {
  const dates = weekDates(weekStart);
  const inWeek = (e) => dates.includes(etDate(e.clock_in_at));
  const rows = new Map();
  for (const member of crew) {
    rows.set(member.id, {
      member,
      days: dates.map(() => 0),
      minutes: 0,
      pay: null,
      shifts: [],
      openShifts: [],
    });
  }
  for (const e of entries) {
    if (e.voided || !inWeek(e)) continue;
    const row = rows.get(e.crew_member_id);
    if (!row) continue;
    if (!e.clock_out_at) {
      row.openShifts.push(e);
      continue;
    }
    const mins = entryMinutes(e);
    row.days[dates.indexOf(etDate(e.clock_in_at))] += mins;
    row.minutes += mins;
    row.shifts.push(e);
  }
  const list = [...rows.values()].filter((r) => r.minutes > 0 || r.openShifts.length > 0);
  for (const r of list) {
    r.pay = payFor(r.minutes, r.member.hourly_rate);
    r.shifts.sort((a, b) => a.clock_in_at.localeCompare(b.clock_in_at));
  }
  list.sort((a, b) => a.member.name.localeCompare(b.member.name));
  const totalMinutes = list.reduce((s, r) => s + r.minutes, 0);
  const totalPay = Math.round(list.reduce((s, r) => s + (r.pay || 0), 0) * 100) / 100;
  const dayTotals = dates.map((_, i) => list.reduce((s, r) => s + r.days[i], 0));
  return {
    dates,
    rows: list,
    totalMinutes,
    totalPay,
    dayTotals,
    missingRate: list.filter((r) => r.minutes > 0 && (r.member.hourly_rate == null || r.member.hourly_rate === "")),
    openShifts: list.flatMap((r) => r.openShifts),
  };
}
