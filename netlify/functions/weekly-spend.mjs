import { createClient } from "@supabase/supabase-js";
import { laborPayBetween, laborTotals, loadLaborWeeks } from "../../src/lib/laborCost.js";

// Monday-morning spend update: for each active project, total spend so far and spend by budget
// category, plus what was spent in the past week (expenses dated in the 7 days before the send,
// i.e. last Monday through Sunday). No budget or target numbers (Ryan's call). Sent with the same Resend setup the RFP
// invites use. Helper pay from the time clock is included under the client's time clock
// category (General Labor, migration 0023): past week = the pay week that started last Monday.
// Construction clients only: business clients (organizations.kind = 'business',
// migration 0020) are never in it.
//
// Netlify environment variables:
//   WEEKLY_SPEND_RECIPIENTS  required, comma-separated email addresses
//   WEEKLY_SPEND_ORG_ID      optional, only report this organization's projects
//   RESEND_API_KEY / RESEND_FROM_ADDRESS / VITE_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
//                            already used by the other functions
//
// Schedule: 11:00 UTC Mondays = 6 AM Eastern in winter, 7 AM in summer. Netlify can also run it
// on demand from the Functions page ("Run now") to test.

// Category order before migration 0020. After it, each client's order comes from
// spend_categories.
const CATEGORY_ORDER = [
  "Design",
  "Approvals/Permits",
  "Sitework",
  "Foundation",
  "Structural",
  "MEP",
  "Interior Finishes",
  "FF&E",
  "Long-lead Equipment",
  "Closeout",
  "Contingency",
  "Other",
];

function money(n) {
  return `$${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const cell = 'style="padding:4px 10px;border-bottom:1px solid #e3e6ea;text-align:left"';
const cellR = 'style="padding:4px 10px;border-bottom:1px solid #e3e6ea;text-align:right"';

// Eastern-time calendar date (YYYY-MM-DD), shifted by `days`.
function easternDate(days = 0) {
  const d = new Date(Date.now() + days * 86400000);
  return d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

function projectSection(project, invoices, siteUrl, weekStart, weekEnd, categoryOrder, labor) {
  const byCat = {};
  const weekByCat = {};
  for (const inv of invoices) {
    const cat = inv.category || "Uncategorized";
    byCat[cat] = (byCat[cat] || 0) + Number(inv.amount);
    if (inv.invoice_date && inv.invoice_date >= weekStart && inv.invoice_date <= weekEnd) {
      weekByCat[cat] = (weekByCat[cat] || 0) + Number(inv.amount);
    }
  }
  // Time clock pay, on top of any invoices filed under the same category.
  if (labor && labor.total) byCat[labor.category] = (byCat[labor.category] || 0) + labor.total;
  if (labor && labor.week) weekByCat[labor.category] = (weekByCat[labor.category] || 0) + labor.week;
  const totalSpent = Object.values(byCat).reduce((s, v) => s + v, 0);
  const weekSpent = Object.values(weekByCat).reduce((s, v) => s + v, 0);
  // The client's own order, then any category not on its list (none expected), then Uncategorized.
  const extras = Object.keys(byCat)
    .filter((c) => c !== "Uncategorized" && !categoryOrder.includes(c))
    .sort();
  const cats = [...categoryOrder, ...extras, "Uncategorized"].filter((c) => byCat[c] || weekByCat[c]);
  const catRows = cats
    .map(
      (c) =>
        `<tr><td ${cell}>${esc(c)}</td><td ${cellR}>${weekByCat[c] ? money(weekByCat[c]) : "&ndash;"}</td><td ${cellR}>${money(byCat[c])}</td></tr>`
    )
    .join("");

  const link = `${siteUrl}/projects/${project.id}`;
  return `
  <h2 style="margin:24px 0 4px">${esc(project.name)}</h2>
  <p style="margin:0 0 4px;font-size:16px">Spent this past week: <strong>${money(weekSpent)}</strong></p>
  <p style="margin:0 0 12px;font-size:16px">Total spent so far: <strong>${money(totalSpent)}</strong></p>
  <table style="border-collapse:collapse;font-size:14px;margin-bottom:12px">
    <tr><th ${cell}>Category</th><th ${cellR}>Past week</th><th ${cellR}>Total spent</th></tr>
    ${catRows}</table>
  <p style="margin:0"><a href="${esc(link)}">Open ${esc(project.name)} in BuildTrack</a></p>`;
}

export default async () => {
  const recipients = (process.env.WEEKLY_SPEND_RECIPIENTS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!recipients.length) {
    console.log("weekly-spend: WEEKLY_SPEND_RECIPIENTS not set, nothing sent");
    return;
  }
  if (!process.env.RESEND_API_KEY) {
    console.log("weekly-spend: RESEND_API_KEY not set, nothing sent");
    return;
  }

  const admin = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const siteUrl = process.env.URL || "https://buildtrack-montego-platform.netlify.app";

  let projectQuery = admin.from("projects").select("id,name,status,organization_id").neq("status", "Complete").order("name");
  if (process.env.WEEKLY_SPEND_ORG_ID) {
    projectQuery = projectQuery.eq("organization_id", process.env.WEEKLY_SPEND_ORG_ID);
  } else {
    // No org set: report every org except the demo one (seeded by scripts/seed-demo.mjs).
    // Uses .or() rather than .neq() so projects with no organization are still included.
    const { data: demoOrg, error: demoErr } = await admin
      .from("organizations")
      .select("id")
      .eq("name", "BuildTrack Demo")
      .maybeSingle();
    if (demoErr) {
      console.error("weekly-spend: demo org lookup failed", demoErr.message);
      return;
    }
    if (demoOrg) projectQuery = projectQuery.or(`organization_id.is.null,organization_id.neq.${demoOrg.id}`);
  }
  const { data: allProjects, error: projErr } = await projectQuery;
  if (projErr) {
    console.error("weekly-spend: projects query failed", projErr.message);
    return;
  }

  // Leave out business clients. Before migration 0020 there's no kind column and every client
  // is a construction client.
  const { data: businessOrgs, error: kindErr } = await admin.from("organizations").select("id").eq("kind", "business");
  if (kindErr && kindErr.code !== "42703") {
    console.error("weekly-spend: organization kind lookup failed", kindErr.message);
    return;
  }
  const businessIds = new Set((businessOrgs ?? []).map((o) => o.id));
  const projects = (allProjects ?? []).filter((p) => !businessIds.has(p.organization_id));

  // Each client's category order (spend_categories, migration 0020); the fixed order before it.
  const orgIds = [...new Set(projects.map((p) => p.organization_id).filter(Boolean))];
  // The time clock category of each client (time_clock_feed, migration 0023).
  const orderByOrg = {};
  const laborCategoryByOrg = {};
  if (orgIds.length) {
    const catQuery = (columns) =>
      admin.from("spend_categories").select(columns).in("organization_id", orgIds).order("sort_order").order("name");
    let { data: catRows, error: catErr } = await catQuery("organization_id,name,sort_order,time_clock_feed");
    if (catErr) ({ data: catRows, error: catErr } = await catQuery("organization_id,name,sort_order"));
    if (!catErr) {
      for (const row of catRows ?? []) {
        (orderByOrg[row.organization_id] ??= []).push(row.name);
        if (row.time_clock_feed) laborCategoryByOrg[row.organization_id] = row.name;
      }
    }
  }

  // Past week = the 7 days before today (Eastern): last Monday through Sunday on a Monday send.
  const weekStart = easternDate(-7);
  const weekEnd = easternDate(-1);

  const sections = [];
  for (const project of projects ?? []) {
    const { data: invoices } = await admin.from("invoices").select("amount,category,invoice_date").eq("project_id", project.id);
    let labor = null;
    const laborCategory = laborCategoryByOrg[project.organization_id];
    if (laborCategory) {
      const weeks = await loadLaborWeeks(admin, project.id);
      if (weeks) {
        labor = { category: laborCategory, total: laborTotals(weeks).pay, week: laborPayBetween(weeks, weekStart, weekEnd) };
      }
    }
    // Skip projects with no spend yet: nothing to report.
    if (!(invoices ?? []).length && !labor?.total) continue;
    const categoryOrder = orderByOrg[project.organization_id] ?? CATEGORY_ORDER;
    sections.push(projectSection(project, invoices ?? [], siteUrl, weekStart, weekEnd, categoryOrder, labor));
  }
  if (!sections.length) {
    console.log("weekly-spend: no projects with spend yet, nothing sent");
    return;
  }

  const today = new Date().toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" });
  const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#16232f;max-width:720px">
  <h1 style="font-size:20px;margin:0">Weekly spend update, ${esc(today)}</h1>
  ${sections.join("")}
  </div>`;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_ADDRESS || "BuildTrack <onboarding@resend.dev>",
      to: recipients,
      subject: `BuildTrack weekly spend, ${today}`,
      html,
    }),
  });
  if (!res.ok) console.error("weekly-spend: send failed", res.status, await res.text());
  else console.log(`weekly-spend: sent to ${recipients.length} recipient(s)`);
};

export const config = {
  schedule: "0 11 * * 1",
};
