// A spend category broken down by vendor, for the Dashboard's "by category" table.
//
// The rows are: every vendor with an expense in the category (what was spent with them, and
// how many expenses), then every vendor whose usual category it is (vendors.spend_category,
// migration 0026) that has nothing spent yet, at $0, so the list reads like the client's own
// cost sheet. Expenses with no vendor are one "No vendor" row, and the time clock category gets
// a "Helper pay (time clock)" row. Vendors with spend come first, largest first; the $0 ones
// follow in name order. Contracts (admins only) add what is committed and still owed per vendor.
// Each row carries its own expenses (invoices, in the order given), so the Dashboard can open a
// vendor to list them. Nothing here changes any total: the rows add up to the category's Actual.

const NO_VENDOR = "__none__";
export const TIME_CLOCK = "__time_clock__";

export function vendorBreakdown({ category, invoices = [], vendors = [], commitments = [], laborPay = 0 }) {
  const rows = new Map();
  const row = (key, name) => {
    if (!rows.has(key)) rows.set(key, { key, name, count: 0, total: 0, committed: 0, owed: 0, invoices: [] });
    return rows.get(key);
  };
  const names = new Map(vendors.map((v) => [v.id, v.name]));

  for (const inv of invoices) {
    const key = inv.vendor_id || NO_VENDOR;
    const r = row(key, inv.vendor_id ? inv.vendors?.name ?? names.get(inv.vendor_id) ?? "Vendor" : "No vendor");
    r.count += 1;
    r.total += Number(inv.amount || 0);
    r.invoices.push(inv);
  }

  for (const c of commitments ?? []) {
    if (!c.open || (c.category || "Uncategorized") !== category || !c.vendor_id) continue;
    const r = row(c.vendor_id, c.vendors?.name ?? names.get(c.vendor_id) ?? "Vendor");
    r.committed += Number(c.contract || 0);
    r.owed += Number(c.owed || 0);
  }

  for (const v of vendors) {
    if (v.spend_category === category) row(v.id, v.name);
  }

  const list = [...rows.values()].map((r) => ({ ...r, total: Math.round(r.total * 100) / 100 }));
  const active = list.filter((r) => r.count > 0 || r.committed > 0).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const idle = list.filter((r) => r.count === 0 && r.committed === 0).sort((a, b) => a.name.localeCompare(b.name));
  const result = [...active, ...idle];
  if (laborPay) {
    result.push({ key: TIME_CLOCK, name: "Helper pay (time clock)", count: 0, total: laborPay, committed: 0, owed: 0, invoices: [] });
  }
  return result;
}
