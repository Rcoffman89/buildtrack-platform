import { Fragment, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../lib/supabaseClient.js";
import StatusPill from "../components/StatusPill.jsx";
import TaskCreateForm from "../components/TaskCreateForm.jsx";
import { useAuth } from "../contexts/AuthContext.jsx";
import { useOrg } from "../contexts/OrgContext.jsx";
import { laborTotals, loadLaborWeeks } from "../lib/laborCost.js";
import { weekLabel } from "../lib/timeClock.js";
import { commitmentsByCategory, commitmentTotals, isoDate, loadCommitments, upcomingPayments } from "../lib/commitments.js";
import { vendorBreakdown } from "../lib/vendorCategories.js";

const UNCATEGORIZED = "Uncategorized";

function money(n) {
  return `$${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const STATUS_FILTERS = ["All", "Not Started", "In Progress", "Complete", "Blocked"];

export default function Dashboard() {
  const { projectId } = useParams();
  const { isAdmin } = useAuth();
  const { allCategories, timeClockCategory } = useOrg();
  const [tasks, setTasks] = useState(null);
  const [filter, setFilter] = useState("All");
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [actualCost, setActualCost] = useState(0);
  const [categoryTargets, setCategoryTargets] = useState({});
  const [categoryActuals, setCategoryActuals] = useState({});
  const [categoryInvoices, setCategoryInvoices] = useState({});
  // Helper pay from the time clock, per pay week (null until loaded, or before migration 0023).
  const [laborWeeks, setLaborWeeks] = useState(null);
  // Signed contracts (admins only, null before migration 0024). Never counted as spend.
  const [commitments, setCommitments] = useState(null);
  // The client's vendors, each with its usual category (vendors.spend_category, migration 0026),
  // so a category can list its vendors underneath it, including ones with nothing spent yet.
  const [vendorList, setVendorList] = useState([]);
  const [showVendors, setShowVendors] = useState(true);
  const [openCategory, setOpenCategory] = useState(null);
  const [editingCategory, setEditingCategory] = useState(null);
  const [categoryInput, setCategoryInput] = useState("");
  const loadSeq = useRef(0);

  // Budgets (category targets, the total they add up to, and task cost estimates) are for
  // admins only. Members see actual spend: what has been invoiced.
  useEffect(() => {
    load();
  }, [projectId, isAdmin]);

  async function load() {
    // The role arrives a moment after the page opens, so load() can run twice; only the latest
    // run is allowed to set state.
    const seq = ++loadSeq.current;
    const { data, error } = await supabase
      .from("tasks")
      .select(`id,title,category,status,percent_complete,assigned_to,due_date,milestone${isAdmin ? ",estimated_cost" : ""}`)
      .eq("project_id", projectId)
      .order("due_date", { ascending: true });
    if (seq !== loadSeq.current) return;
    if (error) setError(error.message);
    else setTasks(data);

    const { data: invoiceData } = await supabase
      .from("invoices")
      .select("id,amount,category,invoice_date,description,task_id,vendor_id,vendors(name)")
      .eq("project_id", projectId)
      .order("invoice_date", { ascending: false });
    if (seq !== loadSeq.current) return;
    setActualCost((invoiceData ?? []).reduce((sum, inv) => sum + Number(inv.amount), 0));

    // Invoices are the project's expenses: each carries its own category, so a category's
    // Actual is the sum of its invoices, and the same rows are listed when it is expanded.
    const actuals = {};
    const byCategory = {};
    for (const inv of invoiceData ?? []) {
      const cat = inv.category || UNCATEGORIZED;
      actuals[cat] = (actuals[cat] || 0) + Number(inv.amount);
      if (!byCategory[cat]) byCategory[cat] = [];
      byCategory[cat].push(inv);
    }
    setCategoryActuals(actuals);
    setCategoryInvoices(byCategory);

    // "*" so this works before and after 0026 (no spend_category column before it).
    const { data: vendorData } = await supabase.from("vendors").select("*").order("name");
    if (seq !== loadSeq.current) return;
    setVendorList(vendorData ?? []);

    // General Labor: what the helpers' clocked hours cost, worked out live from the time clock.
    const weeks = await loadLaborWeeks(supabase, projectId);
    if (seq !== loadSeq.current) return;
    setLaborWeeks(weeks);

    if (!isAdmin) {
      setCategoryTargets({});
      setCommitments(null);
      return;
    }
    const { data: categoryBudgetData } = await supabase
      .from("project_category_budgets")
      .select("category,target_amount")
      .eq("project_id", projectId);
    if (seq !== loadSeq.current) return;
    setCategoryTargets(Object.fromEntries((categoryBudgetData ?? []).map((c) => [c.category, c.target_amount])));

    const commitmentList = await loadCommitments(supabase, projectId);
    if (seq !== loadSeq.current) return;
    setCommitments(commitmentList);
  }

  async function handleSaveCategoryTarget(category) {
    const value = (categoryInput || "").trim();

    let result;
    if (!value) {
      result = await supabase
        .from("project_category_budgets")
        .delete()
        .eq("project_id", projectId)
        .eq("category", category);
    } else {
      result = await supabase
        .from("project_category_budgets")
        .upsert({ project_id: projectId, category, target_amount: value }, { onConflict: "project_id,category" });
    }

    if (result.error) {
      setError(result.error.message);
      return;
    }
    setEditingCategory(null);
    load();
  }

  const counts = tasks
    ? tasks.reduce((acc, t) => {
        acc[t.status] = (acc[t.status] || 0) + 1;
        return acc;
      }, {})
    : {};

  const visible = tasks?.filter((t) => filter === "All" || t.status === filter) ?? [];

  // Target budget is no longer a manually-entered number — it's the sum of whatever category
  // targets are set, exactly like actual cost is the sum of invoice amounts. Falls back to
  // null (not 0) when no category targets exist at all, so the empty state reads "no budget
  // set yet" instead of misleadingly showing "$0 target".
  const targetBudget =
    isAdmin && Object.keys(categoryTargets).length > 0
      ? Object.values(categoryTargets).reduce((sum, t) => sum + Number(t), 0)
      : null;
  // Time clock pay goes into the client's time clock category (General Labor) on top of any
  // invoices filed there, and into the project total. Clients without that category (business
  // clients, or before 0023) show no labor, as before.
  const labor = laborTotals(laborWeeks);
  const laborPay = timeClockCategory && laborWeeks ? labor.pay : 0;
  const totalActual = actualCost + laborPay;
  const actualOf = (cat) => (categoryActuals[cat] || 0) + (cat === timeClockCategory ? laborPay : 0);

  // Contracts: what's signed and still owed, per category. Shown next to the budget, never added
  // to Actual. Remaining = Target - Actual - still owed on open contracts.
  const showCommitments = isAdmin && !!commitments;
  const committedBy = showCommitments ? commitmentsByCategory(commitments) : {};
  const contractTotals = showCommitments ? commitmentTotals(commitments, isoDate(new Date())) : null;
  const nextPayments = showCommitments ? upcomingPayments(commitments).slice(0, 3) : [];

  // Admin table: Category, Target, [Committed], Actual, [Remaining], progress bar, edit button.
  // Member table: Category, Actual.
  const categoryColumns = isAdmin ? (showCommitments ? 7 : 5) : 2;

  // The client's categories in its own order. A hidden category still shows while it has
  // spend or a target, so no money drops out of the breakdown.
  const listedCategories = allCategories
    .filter((c) => !c.hidden || actualOf(c.name) || categoryTargets[c.name] || committedBy[c.name])
    .map((c) => c.name);
  for (const cat of [...Object.keys(categoryActuals), ...Object.keys(categoryTargets), ...Object.keys(committedBy)]) {
    if (cat !== UNCATEGORIZED && !listedCategories.includes(cat)) listedCategories.push(cat);
  }

  return (
    <div>
      <div className="dash-header">
        <div className="dash-summary">
          {Object.entries(counts).map(([status, count]) => (
            <div className="dash-stat" key={status}>
              <StatusPill status={status} />
              <span className="dash-stat-count">{count}</span>
            </div>
          ))}
        </div>
        <button onClick={() => setShowForm((v) => !v)}>{showForm ? "Cancel" : "+ New Task"}</button>
      </div>

      <div className="budget-card">
        {targetBudget ? (
          <>
            <div className="budget-card-row">
              <span>
                ${totalActual.toLocaleString(undefined, { minimumFractionDigits: 2 })} spent of $
                {Number(targetBudget).toLocaleString(undefined, { minimumFractionDigits: 2 })} budget
              </span>
            </div>
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{
                  width: `${Math.min((totalActual / Number(targetBudget)) * 100, 100)}%`,
                  background: totalActual > Number(targetBudget) ? "var(--blocked-fg)" : undefined,
                }}
              />
            </div>
            {contractTotals && contractTotals.owed > 0 && (
              <p className="task-meta" style={{ margin: "6px 0 0" }}>
                Plus {money(contractTotals.owed)} still owed on signed contracts, which leaves{" "}
                {money(Number(targetBudget) - totalActual - contractTotals.owed)} of the budget uncommitted.
              </p>
            )}
          </>
        ) : isAdmin ? (
          <p className="task-meta">
            ${totalActual.toLocaleString(undefined, { minimumFractionDigits: 2 })} spent so far. No target budget set
            — set targets in the category breakdown below.
          </p>
        ) : (
          <div className="budget-card-row">
            <span>${totalActual.toLocaleString(undefined, { minimumFractionDigits: 2 })} spent so far</span>
          </div>
        )}
      </div>

      {showCommitments && contractTotals.count > 0 && (
        <div className="budget-card upcoming-card">
          <div className="budget-card-row">
            <span>
              {money(contractTotals.owed)} still owed on {contractTotals.count} signed{" "}
              {contractTotals.count === 1 ? "contract" : "contracts"}
            </span>
            <Link to={`/projects/${projectId}/commitments`}>Contracts &amp; payments</Link>
          </div>
          {nextPayments.length > 0 && (
            <ul className="upcoming-list">
              {nextPayments.map((p) => (
                <li key={p.id}>
                  <span>{p.due_date ? p.due_date : "Date not set"}</span>
                  <span>
                    {p.commitment.vendors?.name ?? p.commitment.title}: {p.label}
                  </span>
                  <span>{money(p.amount)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="task-meta" style={{ margin: "6px 0 0" }}>Not counted as spend until the invoice is entered.</p>
        </div>
      )}

      <div style={{ marginBottom: 20 }}>
        <div className="category-heading">
          <h3 style={{ margin: 0 }}>{isAdmin ? "Budget by Category" : "Spend by Category"}</h3>
          <button type="button" className="link-btn" onClick={() => setShowVendors((v) => !v)}>
            {showVendors ? "Hide vendors" : "Show vendors"}
          </button>
        </div>

        <table className="task-table">
          <thead>
            <tr>
              <th>Category</th>
              {isAdmin && <th>Target</th>}
              {showCommitments && <th>Committed</th>}
              <th>Actual</th>
              {showCommitments && <th>Remaining</th>}
              {isAdmin && <th style={{ minWidth: 140 }}></th>}
              {isAdmin && <th></th>}
            </tr>
          </thead>
          <tbody>
            {[...listedCategories, ...(categoryInvoices[UNCATEGORIZED] ? [UNCATEGORIZED] : [])].map((cat) => {
              const target = categoryTargets[cat];
              const actual = actualOf(cat);
              const isLabor = cat === timeClockCategory && !!laborWeeks;
              const pct = target ? Math.min((actual / Number(target)) * 100, 100) : 0;
              const over = target && actual > Number(target);
              const committed = committedBy[cat];
              const owed = committed?.owed ?? 0;
              const owedPct = target ? Math.min((owed / Number(target)) * 100, 100 - pct) : 0;
              const remaining = target ? Number(target) - actual - owed : null;
              const rows = categoryInvoices[cat] ?? [];
              const isOpen = openCategory === cat;
              const isUncategorized = cat === UNCATEGORIZED;
              const vendorRows = showVendors
                ? vendorBreakdown({
                    category: cat,
                    invoices: rows,
                    vendors: isUncategorized ? [] : vendorList,
                    commitments: showCommitments ? commitments : [],
                    laborPay: isLabor ? labor.pay : 0,
                  })
                : [];
              return (
                <Fragment key={cat}>
                <tr>
                  <td data-label="Category">
                    <button
                      type="button"
                      className="link-btn category-toggle"
                      aria-expanded={isOpen}
                      onClick={() => setOpenCategory(isOpen ? null : cat)}
                    >
                      {isOpen ? "▾" : "▸"} {cat}
                      {rows.length > 0 && <span className="task-meta"> ({rows.length})</span>}
                    </button>
                  </td>
                  {isAdmin && (
                  <td data-label="Target">
                    {editingCategory === cat ? (
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={categoryInput}
                        onChange={(e) => setCategoryInput(e.target.value)}
                        style={{ width: 100 }}
                        autoFocus
                      />
                    ) : target ? (
                      `$${Number(target).toLocaleString(undefined, { minimumFractionDigits: 2 })}`
                    ) : (
                      "—"
                    )}
                  </td>
                  )}
                  {showCommitments && (
                    <td data-label="Committed">
                      {committed ? (
                        <>
                          {money(committed.committed)}
                          {owed > 0 && <div className="task-meta">{money(owed)} still owed</div>}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                  )}
                  <td data-label="Actual">{money(actual)}</td>
                  {showCommitments && (
                    <td
                      data-label="Remaining"
                      style={remaining != null && remaining < 0 ? { color: "var(--blocked-fg)" } : undefined}
                    >
                      {remaining != null ? money(remaining) : "—"}
                    </td>
                  )}
                  {isAdmin && (
                  <td data-label="Progress">
                    {target && (
                      <div className="progress-track progress-stack" title={owed > 0 ? "Spent, then still owed on contracts" : undefined}>
                        <div
                          className="progress-fill"
                          style={{ width: `${pct}%`, background: over ? "var(--blocked-fg)" : undefined }}
                        />
                        {owedPct > 0 && <div className="progress-owed" style={{ width: `${owedPct}%` }} />}
                      </div>
                    )}
                  </td>
                  )}
                  {isAdmin && (
                  <td style={{ whiteSpace: "nowrap" }}>
                    {!isUncategorized &&
                      (editingCategory === cat ? (
                        <>
                          <button onClick={() => handleSaveCategoryTarget(cat)}>Save</button>
                          <button onClick={() => setEditingCategory(null)} style={{ marginLeft: 6 }}>
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          className="link-btn"
                          onClick={() => {
                            setCategoryInput(target ?? "");
                            setEditingCategory(cat);
                          }}
                        >
                          {target ? "Edit" : "Set target"}
                        </button>
                      ))}
                  </td>
                  )}
                </tr>
                {vendorRows.map((v) => (
                  <tr key={`${cat}:${v.key}`} className="vendor-row">
                    <td data-label="Vendor">
                      <span className="vendor-name">{v.name}</span>
                      {v.count > 0 && <span className="task-meta"> ({v.count})</span>}
                    </td>
                    {isAdmin && <td data-label="Target"></td>}
                    {showCommitments && (
                      <td data-label="Committed">
                        {v.committed ? (
                          <>
                            {money(v.committed)}
                            {v.owed > 0 && <div className="task-meta">{money(v.owed)} still owed</div>}
                          </>
                        ) : (
                          ""
                        )}
                      </td>
                    )}
                    <td data-label="Actual">{money(v.total)}</td>
                    {showCommitments && <td data-label="Remaining"></td>}
                    {isAdmin && <td></td>}
                    {isAdmin && <td></td>}
                  </tr>
                ))}
                {isOpen && (
                  <tr className="category-detail">
                    <td colSpan={categoryColumns}>
                      {showCommitments && commitments.some((c) => c.open && (c.category || UNCATEGORIZED) === cat) && (
                        <>
                          <h4 style={{ margin: "4px 0 6px" }}>Signed contracts (not spend)</h4>
                          <table className="task-table category-expenses">
                            <thead>
                              <tr>
                                <th>Vendor</th>
                                <th>Value</th>
                                <th>Paid</th>
                                <th>Still owed</th>
                              </tr>
                            </thead>
                            <tbody>
                              {commitments
                                .filter((c) => c.open && (c.category || UNCATEGORIZED) === cat)
                                .map((c) => (
                                  <tr key={c.id}>
                                    <td data-label="Vendor">
                                      <Link to={`/projects/${projectId}/commitments`}>{c.vendors?.name ?? c.title}</Link>
                                    </td>
                                    <td data-label="Value">{money(c.contract)}</td>
                                    <td data-label="Paid">{money(c.paid)}</td>
                                    <td data-label="Still owed">{money(c.owed)}</td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        </>
                      )}
                      {(() => {
                        // Line-item view: the tasks in this category, each with its estimated
                        // cost (set on the task, admins only) against what has been invoiced to it
                        // so far.
                        const catTasks = (tasks ?? []).filter((t) => t.category === cat);
                        if (catTasks.length === 0) return null;
                        const invoicedByTask = {};
                        for (const inv of rows) {
                          if (inv.task_id) invoicedByTask[inv.task_id] = (invoicedByTask[inv.task_id] || 0) + Number(inv.amount);
                        }
                        const estTotal = catTasks.reduce((s, t) => s + Number(t.estimated_cost || 0), 0);
                        return (
                          <>
                            <h4 style={{ margin: "4px 0 6px" }}>Line items (tasks)</h4>
                            <table className="task-table category-expenses">
                              <thead>
                                <tr>
                                  <th>Task</th>
                                  {isAdmin && <th>Estimated</th>}
                                  <th>Invoiced</th>
                                </tr>
                              </thead>
                              <tbody>
                                {catTasks.map((t) => (
                                  <tr key={t.id}>
                                    <td data-label="Task">
                                      <Link to={`/projects/${projectId}/tasks/${t.id}`}>{t.title}</Link>
                                    </td>
                                    {isAdmin && (
                                      <td data-label="Estimated">{t.estimated_cost != null ? money(t.estimated_cost) : "—"}</td>
                                    )}
                                    <td data-label="Invoiced">{money(invoicedByTask[t.id] || 0)}</td>
                                  </tr>
                                ))}
                                {isAdmin && (
                                  <tr>
                                    <td data-label="Task" className="task-meta">Total of task estimates</td>
                                    <td data-label="Estimated">{money(estTotal)}</td>
                                    <td></td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                            <h4 style={{ margin: "10px 0 6px" }}>Expenses</h4>
                          </>
                        );
                      })()}
                      {isLabor && (
                        <>
                          <h4 style={{ margin: "4px 0 6px" }}>Helper pay from the time clock</h4>
                          {laborWeeks.length === 0 ? (
                            <p className="task-meta" style={{ margin: "0 0 8px" }}>
                              No hours on the time clock yet. Pay is added here automatically as helpers clock out.
                            </p>
                          ) : (
                            <table className="task-table category-expenses">
                              <thead>
                                <tr>
                                  <th>Pay week</th>
                                  {isAdmin && <th>Hours</th>}
                                  <th>Pay</th>
                                </tr>
                              </thead>
                              <tbody>
                                {[...laborWeeks].reverse().map((w) => (
                                  <tr key={w.weekStart}>
                                    <td data-label="Pay week">
                                      {weekLabel(w.weekStart)}
                                      {w.openShifts > 0 && (
                                        <span className="task-meta">
                                          {" "}
                                          ({w.openShifts} {w.openShifts === 1 ? "shift" : "shifts"} still clocked in)
                                        </span>
                                      )}
                                    </td>
                                    {isAdmin && <td data-label="Hours">{w.hours != null ? w.hours.toFixed(2) : "—"}</td>}
                                    <td data-label="Pay">{money(w.pay)}</td>
                                  </tr>
                                ))}
                                <tr>
                                  <td data-label="Pay week" className="task-meta">Total from the time clock</td>
                                  {isAdmin && <td data-label="Hours">{labor.hours != null ? labor.hours.toFixed(2) : "—"}</td>}
                                  <td data-label="Pay">{money(labor.pay)}</td>
                                </tr>
                              </tbody>
                            </table>
                          )}
                          <p className="task-meta" style={{ margin: "0 0 8px" }}>
                            Finished shifts at each helper's hourly rate, the same as the weekly pay summary. A shift
                            counts once it's clocked out.
                            {isAdmin && labor.unpricedHours > 0 &&
                              ` ${labor.unpricedHours.toFixed(2)} hours by helpers with no hourly rate aren't priced yet; set a rate on the Crew tab.`}
                            {isAdmin && (
                              <>
                                {" "}
                                <Link to={`/projects/${projectId}/time-clock`}>Open the Time Clock</Link>
                              </>
                            )}
                          </p>
                          <h4 style={{ margin: "10px 0 6px" }}>Other labor expenses</h4>
                        </>
                      )}
                      {rows.length === 0 ? (
                        <p className="task-meta" style={{ margin: "0 0 8px" }}>
                          {isLabor
                            ? "None. Only add labor here that isn't on the time clock, so nothing is counted twice."
                            : `No expenses logged under ${cat} yet.`}
                        </p>
                      ) : (
                        <table className="task-table category-expenses">
                          <thead>
                            <tr>
                              <th>Date</th>
                              <th>Vendor</th>
                              <th>Description</th>
                              <th>Amount</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((inv) => (
                              <tr key={inv.id}>
                                <td data-label="Date">{inv.invoice_date ?? "—"}</td>
                                <td data-label="Vendor">{inv.vendors?.name ?? "—"}</td>
                                <td data-label="Description">
                                  <Link to={`/projects/${projectId}/invoices/${inv.id}`}>{inv.description || "Open"}</Link>
                                </td>
                                <td data-label="Amount">{money(inv.amount)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      <Link
                        to={`/projects/${projectId}/invoices${isUncategorized ? "?category=__none__" : `?category=${encodeURIComponent(cat)}`}`}
                      >
                        {isUncategorized ? "Assign categories on the Invoices tab" : `+ Add expense to ${cat}`}
                      </Link>
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {showForm && (
        <TaskCreateForm
          projectId={projectId}
          existingTasks={tasks}
          onCreated={() => {
            setShowForm(false);
            load();
          }}
        />
      )}

      <div className="dash-filters">
        {STATUS_FILTERS.map((s) => (
          <button
            key={s}
            className={filter === s ? "filter-btn active" : "filter-btn"}
            onClick={() => setFilter(s)}
          >
            {s}
          </button>
        ))}
      </div>

      {error && <p className="auth-error">{error}</p>}
      {!tasks && !error && <p>Loading…</p>}

      {tasks && (
        <table className="task-table">
          <thead>
            <tr>
              <th>Task</th>
              <th>Category</th>
              <th>Status</th>
              <th>% Complete</th>
              <th>Assigned to</th>
              <th>Due</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((t) => (
              <tr key={t.id}>
                <td data-label="Task">
                  <Link to={`/projects/${projectId}/tasks/${t.id}`}>
                    {t.milestone && <span className="milestone-flag">◆ </span>}
                    {t.title}
                  </Link>
                </td>
                <td data-label="Category">{t.category}</td>
                <td data-label="Status">
                  <StatusPill status={t.status} />
                </td>
                <td data-label="% Complete">{t.percent_complete}%</td>
                <td data-label="Assigned to">{t.assigned_to}</td>
                <td data-label="Due">{t.due_date}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
