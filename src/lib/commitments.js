// Contract commitments: signed vendor contracts with a payment schedule (migration 0024).
// Shared by the Commitments page, the Dashboard and the weekly spend email (no browser-only
// APIs here).
//
// The rules, in one place:
//   - A commitment is NOT spend. Actual stays the sum of invoices (plus time clock pay), so the
//     weekly and project-to-date numbers don't move when a contract is signed.
//   - Paid to date is the sum of the invoices marked as paid against the contract, so the
//     balance only moves when a real invoice is entered.
//   - Still owed = contract value - paid to date (never below 0), for open contracts only.
//     Closed and cancelled contracts owe nothing.
//   - A payment line is paid once an invoice is attached to it. A contract's next payment is its
//     first unpaid line in schedule order. The upcoming list is the unpaid lines of open
//     contracts, soonest first; a line with no date sorts just before the next dated line on its
//     own contract (it has to be paid before that one), or last if nothing after it has a date.
//   - Admins only (like budget targets). Members' requests come back empty.

const round = (n) => Math.round(n * 100) / 100;

// Loads a project's contracts with their schedule and linked invoices. Returns null when 0024
// hasn't been run yet (no table), so callers simply show nothing, as before.
export async function loadCommitments(client, projectId) {
  const { data, error } = await client
    .from("commitments")
    .select(
      "id,project_id,vendor_id,task_id,category,title,contract_amount,signed_date,status,source,notes,created_at," +
        "vendors(name),tasks(title)," +
        "commitment_payments(id,label,due_date,amount,invoice_id,sort_order)",
    )
    .eq("project_id", projectId)
    .order("created_at", { ascending: true });
  if (error) return null;

  const ids = (data ?? []).map((c) => c.id);
  let invoices = [];
  if (ids.length > 0) {
    const { data: invoiceData, error: invoiceError } = await client
      .from("invoices")
      .select("id,amount,invoice_date,description,commitment_id")
      .in("commitment_id", ids)
      .order("invoice_date", { ascending: true });
    if (invoiceError) return null;
    invoices = invoiceData ?? [];
  }
  return (data ?? []).map((c) => summarizeCommitment(c, invoices.filter((i) => i.commitment_id === c.id)));
}

export function summarizeCommitment(c, invoices) {
  const contract = Number(c.contract_amount || 0);
  const paid = round(invoices.reduce((s, i) => s + Number(i.amount || 0), 0));
  const open = c.status === "open";
  const owed = open ? round(Math.max(contract - paid, 0)) : 0;
  const payments = [...(c.commitment_payments ?? [])]
    .map((p) => ({ ...p, amount: Number(p.amount || 0), paid: !!p.invoice_id }))
    .sort((a, b) => a.sort_order - b.sort_order || String(a.label).localeCompare(String(b.label)));
  const scheduled = round(payments.reduce((s, p) => s + p.amount, 0));
  const unpaid = open ? payments.filter((p) => !p.paid) : [];
  return {
    ...c,
    contract,
    paid,
    owed,
    open,
    payments,
    scheduled,
    // Schedule lines that don't add up to the contract are worth a look (a missed line, or a
    // change order not added yet).
    scheduleGap: round(contract - scheduled),
    invoices,
    nextPayment: unpaid[0] ?? null,
    unpaid,
  };
}

// Every unpaid line of the project's open contracts, with its contract alongside, soonest
// first. An undated line takes the date of the next dated line after it on the same contract
// for sorting only (sortDate); its own due_date stays empty.
export function upcomingPayments(commitments) {
  const lines = [];
  (commitments ?? []).forEach((c, ci) => {
    let later = null;
    const withDates = [...c.unpaid].reverse().map((p) => {
      if (p.due_date && (!later || p.due_date < later)) later = p.due_date;
      return { ...p, commitment: c, sortDate: p.due_date || later, contractIndex: ci };
    });
    lines.push(...withDates.reverse());
  });
  return lines.sort((a, b) => {
    if (a.sortDate && b.sortDate && a.sortDate !== b.sortDate) return a.sortDate.localeCompare(b.sortDate);
    if (a.sortDate && !b.sortDate) return -1;
    if (!a.sortDate && b.sortDate) return 1;
    return a.contractIndex - b.contractIndex || a.sort_order - b.sort_order;
  });
}

export function commitmentTotals(commitments, today, days = 30) {
  const list = (commitments ?? []).filter((c) => c.open);
  const sum = (key) => round(list.reduce((s, c) => s + c[key], 0));
  const horizon = addDays(today, days);
  const dueSoon = round(
    upcomingPayments(list)
      .filter((p) => p.due_date && p.due_date <= horizon)
      .reduce((s, p) => s + p.amount, 0),
  );
  return { committed: sum("contract"), paid: sum("paid"), owed: sum("owed"), dueSoon, count: list.length };
}

// Per spend category: what open contracts commit and what is still owed on them.
export function commitmentsByCategory(commitments) {
  const out = {};
  for (const c of commitments ?? []) {
    if (!c.open) continue;
    const cat = c.category || "Uncategorized";
    if (!out[cat]) out[cat] = { committed: 0, owed: 0 };
    out[cat].committed = round(out[cat].committed + c.contract);
    out[cat].owed = round(out[cat].owed + c.owed);
  }
  return out;
}

// YYYY-MM-DD in local time.
export function isoDate(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d + days));
}

export const COMMITMENT_STATUSES = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed (paid in full)" },
  { value: "cancelled", label: "Cancelled" },
];
