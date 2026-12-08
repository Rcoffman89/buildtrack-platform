import { Fragment, useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../lib/supabaseClient.js";
import { useAuth } from "../contexts/AuthContext.jsx";
import { useOrg } from "../contexts/OrgContext.jsx";
import { categoryChoices } from "../lib/categories.js";
import { isMissingTableError } from "../lib/invoicePhoto.js";
import {
  COMMITMENT_STATUSES,
  commitmentTotals,
  isoDate,
  loadCommitments,
  upcomingPayments,
} from "../lib/commitments.js";

function money(n) {
  return `$${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function shortDate(d) {
  if (!d) return "Date not set";
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

const STATUS_LABEL = Object.fromEntries(COMMITMENT_STATUSES.map((s) => [s.value, s.label]));

const EMPTY_FORM = { vendor_id: "", category: "", task_id: "", title: "", contract_amount: "", signed_date: "", source: "", notes: "" };

// Signed contracts and what is still to be paid on them. Admins only, like budget targets:
// none of this is spend until an invoice is entered and marked as paid against the contract.
export default function Commitments() {
  const { projectId } = useParams();
  const { isAdmin, organizationId } = useAuth();
  const { categories } = useOrg();
  const [commitments, setCommitments] = useState(null);
  const [missing, setMissing] = useState(false);
  const [invoices, setInvoices] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const today = isoDate(new Date());

  const load = useCallback(async () => {
    const list = await loadCommitments(supabase, projectId);
    if (list === null) {
      const { error: probe } = await supabase.from("commitments").select("id").limit(1);
      if (probe && isMissingTableError(probe)) setMissing(true);
      else if (probe) setError(probe.message);
      setCommitments([]);
      return;
    }
    setCommitments(list);
    const [{ data: inv }, { data: ven }, { data: tk }] = await Promise.all([
      supabase
        .from("invoices")
        .select("id,amount,invoice_date,description,vendor_id,commitment_id,vendors(name)")
        .eq("project_id", projectId)
        .order("invoice_date", { ascending: false }),
      supabase.from("vendors").select("id,name").order("name"),
      supabase.from("tasks").select("id,title,category").eq("project_id", projectId).order("title"),
    ]);
    setInvoices(inv ?? []);
    setVendors(ven ?? []);
    setTasks(tk ?? []);
  }, [projectId]);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  if (!isAdmin) return <p className="task-meta">Only admins can see contracts and upcoming payments.</p>;
  if (missing)
    return (
      <p className="task-meta">
        Contracts aren't set up yet. Run 0024_commitments.sql in the Supabase SQL editor, then reload this page.
      </p>
    );
  if (!commitments) return <p>Loading…</p>;

  const totals = commitmentTotals(commitments, today);
  const upcoming = upcomingPayments(commitments);

  async function run(promise) {
    setError("");
    const { error: e } = await promise;
    if (e) {
      setError(e.message);
      return false;
    }
    await load();
    return true;
  }

  async function handleCreate(e) {
    e.preventDefault();
    setSaving(true);
    const ok = await run(
      supabase.from("commitments").insert({
        organization_id: organizationId,
        project_id: projectId,
        vendor_id: form.vendor_id || null,
        task_id: form.task_id || null,
        category: form.category || null,
        title: form.title.trim(),
        contract_amount: form.contract_amount,
        signed_date: form.signed_date || null,
        source: form.source.trim() || null,
        notes: form.notes.trim() || null,
      }),
    );
    setSaving(false);
    if (ok) {
      setForm(EMPTY_FORM);
      setShowForm(false);
    }
  }

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <div>
      <div className="dash-header">
        <div>
          <h2 style={{ margin: 0 }}>Contracts &amp; upcoming payments</h2>
          <p className="task-meta" style={{ margin: "4px 0 0" }}>
            What's signed and still to be paid. None of this counts as spend: a payment shows in Actual once its
            invoice is entered on the Invoices tab.
          </p>
        </div>
        <button onClick={() => setShowForm((v) => !v)}>{showForm ? "Cancel" : "+ Add contract"}</button>
      </div>

      {error && <p className="auth-error">{error}</p>}

      {showForm && (
        <form onSubmit={handleCreate} className="task-form" style={{ marginBottom: 24 }}>
          <h3 style={{ margin: "0 0 4px" }}>Add a contract</h3>
          <p className="task-meta" style={{ margin: "0 0 8px" }}>
            Enter the full signed value. Add the payment schedule after saving.
          </p>
          <label htmlFor="c-title">What it's for</label>
          <input id="c-title" required value={form.title} onChange={set("title")} placeholder="e.g. Steel, fabricate and erect" />
          <label htmlFor="c-vendor">Vendor</label>
          <select id="c-vendor" value={form.vendor_id} onChange={set("vendor_id")}>
            <option value="">— None —</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
          <label htmlFor="c-category">Category</label>
          <select id="c-category" required value={form.category} onChange={set("category")}>
            <option value="">— Pick a category —</option>
            {categoryChoices(categories, form.category).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <label htmlFor="c-task">Task (optional)</label>
          <select id="c-task" value={form.task_id} onChange={set("task_id")}>
            <option value="">— None —</option>
            {tasks
              .filter((t) => !form.category || t.category === form.category)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
          </select>
          <label htmlFor="c-amount">Contract value ($)</label>
          <input
            id="c-amount"
            type="number"
            inputMode="decimal"
            required
            min="0"
            step="0.01"
            value={form.contract_amount}
            onChange={set("contract_amount")}
          />
          <label htmlFor="c-signed">Signed</label>
          <input id="c-signed" type="date" value={form.signed_date} onChange={set("signed_date")} />
          <label htmlFor="c-source">Where the value comes from</label>
          <input id="c-source" value={form.source} onChange={set("source")} placeholder="e.g. signed proposal no. and date" />
          <label htmlFor="c-notes">Notes</label>
          <textarea id="c-notes" rows={2} value={form.notes} onChange={set("notes")} />
          <button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save contract"}
          </button>
        </form>
      )}

      <div className="stat-tiles">
        <div className="stat-tile">
          <span className="stat-tile-value">{money(totals.committed)}</span>
          <span className="stat-tile-label">Committed ({totals.count} open)</span>
        </div>
        <div className="stat-tile">
          <span className="stat-tile-value">{money(totals.paid)}</span>
          <span className="stat-tile-label">Paid to date</span>
        </div>
        <div className="stat-tile">
          <span className="stat-tile-value">{money(totals.owed)}</span>
          <span className="stat-tile-label">Still owed</span>
        </div>
        <div className="stat-tile">
          <span className="stat-tile-value">{money(totals.dueSoon)}</span>
          <span className="stat-tile-label">Due in the next 30 days</span>
        </div>
      </div>

      <h3 style={{ margin: "0 0 8px" }}>Upcoming payments</h3>
      {upcoming.length === 0 ? (
        <p className="task-meta">Nothing scheduled.</p>
      ) : (
        <table className="task-table" style={{ marginBottom: 24 }}>
          <thead>
            <tr>
              <th>Due</th>
              <th>Vendor</th>
              <th>Payment</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {upcoming.map((p) => {
              const late = p.due_date && p.due_date < today;
              return (
                <tr key={p.id}>
                  <td data-label="Due" style={late ? { color: "var(--blocked-fg)" } : undefined}>
                    {shortDate(p.due_date)}
                    {late && " (past due)"}
                  </td>
                  <td data-label="Vendor">{p.commitment.vendors?.name ?? p.commitment.title}</td>
                  <td data-label="Payment">{p.label}</td>
                  <td data-label="Amount">{money(p.amount)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <h3 style={{ margin: "0 0 8px" }}>Contracts</h3>
      {commitments.length === 0 ? (
        <p className="task-meta">No contracts yet.</p>
      ) : (
        <table className="task-table">
          <thead>
            <tr>
              <th>Contract</th>
              <th>Category</th>
              <th>Value</th>
              <th>Paid</th>
              <th>Still owed</th>
              <th>Next payment</th>
            </tr>
          </thead>
          <tbody>
            {commitments.map((c) => {
              const isOpen = openId === c.id;
              return (
                <Fragment key={c.id}>
                  <tr>
                    <td data-label="Contract">
                      <button
                        type="button"
                        className="link-btn category-toggle"
                        aria-expanded={isOpen}
                        onClick={() => setOpenId(isOpen ? null : c.id)}
                      >
                        {isOpen ? "▾" : "▸"} {c.vendors?.name ?? "No vendor"}
                      </button>
                      <div className="task-meta">
                        {c.title}
                        {!c.open && ` · ${STATUS_LABEL[c.status]}`}
                      </div>
                    </td>
                    <td data-label="Category">{c.category ?? "—"}</td>
                    <td data-label="Value">{money(c.contract)}</td>
                    <td data-label="Paid">
                      {money(c.paid)}
                      {c.contract > 0 && (
                        <div className="progress-track" style={{ marginTop: 4 }}>
                          <div className="progress-fill" style={{ width: `${Math.min((c.paid / c.contract) * 100, 100)}%` }} />
                        </div>
                      )}
                    </td>
                    <td data-label="Still owed">{c.open ? money(c.owed) : "—"}</td>
                    <td data-label="Next payment">
                      {c.nextPayment ? (
                        <>
                          {money(c.nextPayment.amount)}
                          <div className="task-meta">{shortDate(c.nextPayment.due_date)}</div>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="category-detail">
                      <td colSpan={6}>
                        <CommitmentDetail
                          commitment={c}
                          invoices={invoices}
                          tasks={tasks}
                          categories={categories}
                          projectId={projectId}
                          run={run}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function CommitmentDetail({ commitment: c, invoices, tasks, categories, projectId, run }) {
  const [editing, setEditing] = useState(false);
  const [fields, setFields] = useState(null);
  const [newLine, setNewLine] = useState({ label: "", due_date: "", amount: "" });
  const [linkId, setLinkId] = useState("");

  const linked = invoices.filter((i) => i.commitment_id === c.id);
  // Invoices on this project not yet paid against any contract, this contract's vendor first.
  const linkable = invoices
    .filter((i) => !i.commitment_id)
    .sort((a, b) => (b.vendor_id === c.vendor_id) - (a.vendor_id === c.vendor_id));
  // An invoice pays at most one line; a line can be marked paid only by an invoice already
  // linked to this contract.
  const usedInvoiceIds = new Set(c.payments.filter((p) => p.invoice_id).map((p) => p.invoice_id));

  function startEdit() {
    setFields({
      title: c.title,
      category: c.category ?? "",
      task_id: c.task_id ?? "",
      contract_amount: c.contract_amount,
      signed_date: c.signed_date ?? "",
      status: c.status,
      source: c.source ?? "",
      notes: c.notes ?? "",
    });
    setEditing(true);
  }

  async function saveEdit(e) {
    e.preventDefault();
    const ok = await run(
      supabase
        .from("commitments")
        .update({
          title: fields.title.trim(),
          category: fields.category || null,
          task_id: fields.task_id || null,
          contract_amount: fields.contract_amount,
          signed_date: fields.signed_date || null,
          status: fields.status,
          source: fields.source.trim() || null,
          notes: fields.notes.trim() || null,
        })
        .eq("id", c.id),
    );
    if (ok) setEditing(false);
  }

  const setField = (key) => (e) => setFields((f) => ({ ...f, [key]: e.target.value }));

  const updateLine = (line, patch) => run(supabase.from("commitment_payments").update(patch).eq("id", line.id));

  async function addLine(e) {
    e.preventDefault();
    const ok = await run(
      supabase.from("commitment_payments").insert({
        commitment_id: c.id,
        label: newLine.label.trim(),
        due_date: newLine.due_date || null,
        amount: newLine.amount,
        sort_order: (c.payments.reduce((m, p) => Math.max(m, p.sort_order), 0) || 0) + 1,
      }),
    );
    if (ok) setNewLine({ label: "", due_date: "", amount: "" });
  }

  function removeLine(line) {
    if (!window.confirm(`Remove "${line.label}" from the schedule?`)) return;
    run(supabase.from("commitment_payments").delete().eq("id", line.id));
  }

  async function linkInvoice(e) {
    e.preventDefault();
    if (!linkId) return;
    const ok = await run(supabase.from("invoices").update({ commitment_id: c.id }).eq("id", linkId));
    if (ok) setLinkId("");
  }

  function unlinkInvoice(inv) {
    if (!window.confirm("Take this invoice off the contract? It stays in spend; only the link is removed.")) return;
    run(supabase.from("invoices").update({ commitment_id: null }).eq("id", inv.id));
  }

  return (
    <div>
      {editing ? (
        <form onSubmit={saveEdit} className="task-form" style={{ maxWidth: 520, marginBottom: 12 }}>
          <label htmlFor={`t-${c.id}`}>What it's for</label>
          <input id={`t-${c.id}`} required value={fields.title} onChange={setField("title")} />
          <label htmlFor={`cat-${c.id}`}>Category</label>
          <select id={`cat-${c.id}`} value={fields.category} onChange={setField("category")}>
            <option value="">— None —</option>
            {categoryChoices(categories, fields.category).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <label htmlFor={`task-${c.id}`}>Task</label>
          <select id={`task-${c.id}`} value={fields.task_id} onChange={setField("task_id")}>
            <option value="">— None —</option>
            {tasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
          <label htmlFor={`amt-${c.id}`}>Contract value ($)</label>
          <input
            id={`amt-${c.id}`}
            type="number"
            min="0"
            step="0.01"
            required
            value={fields.contract_amount}
            onChange={setField("contract_amount")}
          />
          <label htmlFor={`sd-${c.id}`}>Signed</label>
          <input id={`sd-${c.id}`} type="date" value={fields.signed_date} onChange={setField("signed_date")} />
          <label htmlFor={`st-${c.id}`}>Status</label>
          <select id={`st-${c.id}`} value={fields.status} onChange={setField("status")}>
            {COMMITMENT_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <label htmlFor={`src-${c.id}`}>Where the value comes from</label>
          <input id={`src-${c.id}`} value={fields.source} onChange={setField("source")} />
          <label htmlFor={`n-${c.id}`}>Notes</label>
          <textarea id={`n-${c.id}`} rows={3} value={fields.notes} onChange={setField("notes")} />
          <div className="inline-form">
            <button type="submit">Save</button>
            <button type="button" className="secondary-btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="commitment-facts">
          {c.signed_date && <p className="task-meta">Signed {shortDate(c.signed_date)}</p>}
          {c.tasks?.title && (
            <p className="task-meta">
              Task: <Link to={`/projects/${projectId}/tasks/${c.task_id}`}>{c.tasks.title}</Link>
            </p>
          )}
          {c.source && <p className="task-meta">Source: {c.source}</p>}
          {c.notes && <p className="task-meta">{c.notes}</p>}
          <button type="button" className="link-btn" onClick={startEdit}>
            Edit contract
          </button>
        </div>
      )}

      <h4 style={{ margin: "12px 0 6px" }}>Payment schedule</h4>
      {c.scheduleGap !== 0 && c.payments.length > 0 && (
        <p className="task-meta" style={{ color: "var(--pending-fg)" }}>
          The schedule adds up to {money(c.scheduled)}, {money(Math.abs(c.scheduleGap))}{" "}
          {c.scheduleGap > 0 ? "less" : "more"} than the contract.
        </p>
      )}
      <table className="task-table category-expenses">
        <thead>
          <tr>
            <th>Payment</th>
            <th>Due</th>
            <th>Amount</th>
            <th>Paid by invoice</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {c.payments.map((p) => (
            <tr key={p.id}>
              <td data-label="Payment">{p.label}</td>
              <td data-label="Due">
                <input
                  type="date"
                  defaultValue={p.due_date ?? ""}
                  aria-label={`Due date for ${p.label}`}
                  onBlur={(e) => {
                    const v = e.target.value || null;
                    if (v !== (p.due_date ?? null)) updateLine(p, { due_date: v });
                  }}
                />
              </td>
              <td data-label="Amount">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={p.amount}
                  style={{ width: 120 }}
                  aria-label={`Amount for ${p.label}`}
                  onBlur={(e) => {
                    if (e.target.value !== "" && Number(e.target.value) !== p.amount) updateLine(p, { amount: e.target.value });
                  }}
                />
              </td>
              <td data-label="Paid by invoice">
                <select
                  value={p.invoice_id ?? ""}
                  onChange={(e) => updateLine(p, { invoice_id: e.target.value || null })}
                  aria-label={`Invoice that paid ${p.label}`}
                >
                  <option value="">Not paid yet</option>
                  {linked
                    .filter((i) => i.id === p.invoice_id || !usedInvoiceIds.has(i.id))
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.invoice_date ?? "no date"} · {money(i.amount)}
                      </option>
                    ))}
                </select>
              </td>
              <td>
                <button type="button" className="link-btn" onClick={() => removeLine(p)}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form onSubmit={addLine} className="inline-form">
        <input
          required
          placeholder="Payment (e.g. 30% on delivery)"
          value={newLine.label}
          onChange={(e) => setNewLine((l) => ({ ...l, label: e.target.value }))}
        />
        <input
          type="date"
          value={newLine.due_date}
          aria-label="Due date (optional)"
          onChange={(e) => setNewLine((l) => ({ ...l, due_date: e.target.value }))}
        />
        <input
          type="number"
          required
          min="0"
          step="0.01"
          placeholder="Amount"
          style={{ width: 120 }}
          value={newLine.amount}
          onChange={(e) => setNewLine((l) => ({ ...l, amount: e.target.value }))}
        />
        <button type="submit">Add payment</button>
      </form>

      <h4 style={{ margin: "16px 0 6px" }}>Invoices paid against this contract</h4>
      {linked.length === 0 ? (
        <p className="task-meta">None yet.</p>
      ) : (
        <table className="task-table category-expenses">
          <thead>
            <tr>
              <th>Date</th>
              <th>Description</th>
              <th>Amount</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {linked.map((i) => (
              <tr key={i.id}>
                <td data-label="Date">{i.invoice_date ?? "—"}</td>
                <td data-label="Description">
                  <Link to={`/projects/${projectId}/invoices/${i.id}`}>{i.description || "Open"}</Link>
                </td>
                <td data-label="Amount">{money(i.amount)}</td>
                <td>
                  <button type="button" className="link-btn" onClick={() => unlinkInvoice(i)}>
                    Unlink
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form onSubmit={linkInvoice} className="inline-form">
        <select value={linkId} onChange={(e) => setLinkId(e.target.value)} aria-label="Invoice to link">
          <option value="">— Link an invoice from this project —</option>
          {linkable.map((i) => (
            <option key={i.id} value={i.id}>
              {i.invoice_date ?? "no date"} · {i.vendors?.name ?? "no vendor"} · {money(i.amount)}
              {i.description ? ` · ${i.description.slice(0, 40)}` : ""}
            </option>
          ))}
        </select>
        <button type="submit" disabled={!linkId}>
          Link
        </button>
      </form>
    </div>
  );
}
