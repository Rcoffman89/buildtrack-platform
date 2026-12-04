import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../lib/supabaseClient.js";
import { useOrg } from "../contexts/OrgContext.jsx";
import ReminderForm, { REPEAT_LABELS } from "../components/ReminderForm.jsx";
import { formatMiles, loadMileage, money, monthLabel, todayLocal, tripValue } from "../lib/mileage.js";

// Home page for a business client: reminders (regular business deadlines, which can repeat),
// spend by category, and this month at a glance.

function daysUntil(date, today) {
  return Math.round((new Date(`${date}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000);
}

function dueLabel(task, today) {
  if (!task.due_date) return "No due date";
  const days = daysUntil(task.due_date, today);
  if (days < 0) return `Overdue (was due ${task.due_date})`;
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  return `Due ${task.due_date} (in ${days} days)`;
}

export default function BusinessHome() {
  const { projectId } = useParams();
  const { allCategories } = useOrg();
  const today = todayLocal();
  const thisMonth = today.slice(0, 7);

  const [reminders, setReminders] = useState(null);
  const [completed, setCompleted] = useState([]);
  const [showCompleted, setShowCompleted] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [invoices, setInvoices] = useState([]);
  const [trips, setTrips] = useState([]);
  const [rates, setRates] = useState({});
  const [error, setError] = useState("");

  useEffect(() => {
    load();
  }, [projectId]);

  async function loadReminders() {
    const { data, error } = await supabase
      .from("tasks")
      .select("id,title,due_date,status,repeat_every,notes,actual_finish_date")
      .eq("project_id", projectId)
      .neq("status", "Complete")
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("title");
    if (error) setError(error.message);
    setReminders(data ?? []);

    const { data: done } = await supabase
      .from("tasks")
      .select("id,title,due_date,status,repeat_every,notes,actual_finish_date")
      .eq("project_id", projectId)
      .eq("status", "Complete")
      .order("due_date", { ascending: false, nullsFirst: false })
      .limit(25);
    setCompleted(done ?? []);
  }

  async function load() {
    setError("");
    await loadReminders();
    const { data: invoiceData, error: invoiceError } = await supabase
      .from("invoices")
      .select("amount,category,invoice_date")
      .eq("project_id", projectId);
    if (invoiceError) setError(invoiceError.message);
    setInvoices(invoiceData ?? []);
    const mileage = await loadMileage(projectId);
    setTrips(mileage.trips);
    setRates(mileage.rates);
  }

  async function addReminder(values) {
    setSaving(true);
    const { error } = await supabase.from("tasks").insert({ project_id: projectId, status: "Not Started", ...values });
    setSaving(false);
    if (error) {
      setError(error.message);
      return;
    }
    setAdding(false);
    loadReminders();
  }

  async function saveReminder(id, values) {
    setSaving(true);
    const { error } = await supabase.from("tasks").update(values).eq("id", id);
    setSaving(false);
    if (error) {
      setError(error.message);
      return;
    }
    setEditingId(null);
    loadReminders();
  }

  async function setDone(task, done) {
    setError("");
    const { error } = await supabase
      .from("tasks")
      .update(
        done
          ? { status: "Complete", percent_complete: 100, actual_finish_date: today }
          : { status: "Not Started", percent_complete: 0, actual_finish_date: null }
      )
      .eq("id", task.id);
    if (error) {
      setError(error.message);
      return;
    }
    loadReminders();
  }

  async function deleteReminder(task) {
    const note = task.repeat_every ? " It won't repeat after this." : "";
    if (!window.confirm(`Delete the reminder "${task.title}"?${note}`)) return;
    const { error } = await supabase.from("tasks").delete().eq("id", task.id);
    if (error) {
      setError(error.message);
      return;
    }
    setEditingId(null);
    loadReminders();
  }

  // Spend by category: this month and all time, in the client's category order.
  const byCategory = new Map();
  for (const inv of invoices) {
    const key = inv.category || "Uncategorized";
    if (!byCategory.has(key)) byCategory.set(key, { month: 0, all: 0, count: 0 });
    const row = byCategory.get(key);
    row.all += Number(inv.amount);
    row.count += 1;
    if (inv.invoice_date && inv.invoice_date.startsWith(thisMonth)) row.month += Number(inv.amount);
  }
  const order = allCategories.map((c) => c.name);
  const categoryRows = [...byCategory.entries()].sort(([a], [b]) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia === -1 ? 1e6 : ia) - (ib === -1 ? 1e6 : ib) || a.localeCompare(b);
  });

  const monthTrips = trips.filter((t) => String(t.trip_date).startsWith(thisMonth));
  const sumValue = (list) => list.reduce((sum, t) => sum + (tripValue(t, rates) ?? 0), 0);
  const sumMiles = (list) => list.reduce((sum, t) => sum + Number(t.miles), 0);
  const monthSpend = invoices
    .filter((inv) => inv.invoice_date && inv.invoice_date.startsWith(thisMonth))
    .reduce((sum, inv) => sum + Number(inv.amount), 0);
  const allSpend = invoices.reduce((sum, inv) => sum + Number(inv.amount), 0);
  const monthMileageValue = sumValue(monthTrips);
  const allMileageValue = sumValue(trips);

  function categoryLink(name) {
    const param = name === "Uncategorized" ? "__none__" : name;
    return `/projects/${projectId}/invoices?category=${encodeURIComponent(param)}`;
  }

  return (
    <div>
      {error && <p className="auth-error">{error}</p>}

      <div className="stat-tiles business-tiles">
        <Link className="stat-tile" to={`/projects/${projectId}/invoices`}>
          <span className="stat-tile-value">{money(monthSpend)}</span>
          <span className="stat-tile-label">Expenses in {monthLabel(thisMonth)}</span>
        </Link>
        <Link className="stat-tile" to={`/projects/${projectId}/mileage`}>
          <span className="stat-tile-value">{formatMiles(sumMiles(monthTrips))} mi</span>
          <span className="stat-tile-label">
            Mileage in {monthLabel(thisMonth)}
            {monthMileageValue > 0 ? ` (${money(monthMileageValue)})` : ""}
          </span>
        </Link>
        <div className="stat-tile">
          <span className="stat-tile-value">{reminders ? reminders.length : "…"}</span>
          <span className="stat-tile-label">Open reminders</span>
        </div>
      </div>

      <section className="business-section">
        <div className="dash-header">
          <h2>Reminders</h2>
          {!adding && (
            <button
              onClick={() => {
                setAdding(true);
                setEditingId(null);
              }}
            >
              + New reminder
            </button>
          )}
        </div>

        {adding && (
          <ReminderForm onSave={addReminder} onCancel={() => setAdding(false)} saving={saving} />
        )}

        {!reminders && <p>Loading…</p>}
        {reminders && reminders.length === 0 && !adding && (
          <p className="task-meta">Nothing coming up. Add a reminder for things like tax payments and renewals.</p>
        )}

        {reminders && reminders.length > 0 && (
          <ul className="reminder-list">
            {reminders.map((task) => {
              if (editingId === task.id) {
                return (
                  <li key={task.id}>
                    <ReminderForm
                      initial={task}
                      onSave={(values) => saveReminder(task.id, values)}
                      onCancel={() => setEditingId(null)}
                      onDelete={() => deleteReminder(task)}
                      saving={saving}
                    />
                  </li>
                );
              }
              const days = task.due_date ? daysUntil(task.due_date, today) : null;
              const tone = days == null ? "" : days < 0 ? "overdue" : days <= 7 ? "soon" : "";
              return (
                <li key={task.id} className={`reminder-item ${tone}`}>
                  <div className="reminder-main">
                    <strong>{task.title}</strong>
                    <span className="task-meta">
                      {dueLabel(task, today)}
                      {task.repeat_every ? ` · ${REPEAT_LABELS[task.repeat_every]}` : ""}
                    </span>
                    {task.notes && <span className="task-meta reminder-notes">{task.notes}</span>}
                  </div>
                  <div className="reminder-actions">
                    <button onClick={() => setDone(task, true)}>Done</button>
                    <button
                      className="secondary-btn"
                      onClick={() => {
                        setEditingId(task.id);
                        setAdding(false);
                      }}
                    >
                      Edit
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {completed.length > 0 && (
          <p className="task-meta">
            <button className="link-btn" onClick={() => setShowCompleted((v) => !v)}>
              {showCompleted ? "Hide done reminders" : `Show done reminders (${completed.length})`}
            </button>
          </p>
        )}
        {showCompleted && (
          <ul className="reminder-list done">
            {completed.map((task) => (
              <li key={task.id} className="reminder-item">
                <div className="reminder-main">
                  <span>{task.title}</span>
                  <span className="task-meta">
                    {task.due_date ? `Was due ${task.due_date}` : "No due date"}
                    {task.actual_finish_date ? ` · done ${task.actual_finish_date}` : ""}
                  </span>
                </div>
                <div className="reminder-actions">
                  <button className="secondary-btn" onClick={() => setDone(task, false)}>
                    Not done
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="business-section">
        <h2>Spend by category</h2>
        {categoryRows.length === 0 && trips.length === 0 ? (
          <p className="task-meta">
            No expenses yet. <Link to={`/projects/${projectId}/invoices`}>Add one</Link>
          </p>
        ) : (
          <table className="task-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>{monthLabel(thisMonth)}</th>
                <th>All time</th>
              </tr>
            </thead>
            <tbody>
              {categoryRows.map(([name, row]) => (
                <tr key={name}>
                  <td data-label="Category">
                    <Link to={categoryLink(name)}>{name}</Link>
                  </td>
                  <td data-label={monthLabel(thisMonth)}>{row.month ? money(row.month) : "—"}</td>
                  <td data-label="All time">{money(row.all)}</td>
                </tr>
              ))}
              {trips.length > 0 && (
                <tr>
                  <td data-label="Category">
                    <Link to={`/projects/${projectId}/mileage`}>Mileage</Link>
                  </td>
                  <td data-label={monthLabel(thisMonth)}>
                    {monthTrips.length
                      ? `${formatMiles(sumMiles(monthTrips))} mi${monthMileageValue ? `, ${money(monthMileageValue)}` : ""}`
                      : "—"}
                  </td>
                  <td data-label="All time">
                    {formatMiles(sumMiles(trips))} mi{allMileageValue ? `, ${money(allMileageValue)}` : ""}
                  </td>
                </tr>
              )}
              <tr className="total-row">
                <td data-label="Category">{trips.length > 0 ? "Total with mileage" : "Total"}</td>
                <td data-label={monthLabel(thisMonth)}>{money(monthSpend + monthMileageValue)}</td>
                <td data-label="All time">{money(allSpend + allMileageValue)}</td>
              </tr>
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
