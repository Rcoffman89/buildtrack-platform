import { useState } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { money } from "../../lib/timeClock.js";

export function clockLink(member) {
  return `${window.location.origin}/clock/${member.clock_token}`;
}

function newToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// Opens the admin's own Messages app with the link filled in; nothing is sent until they send it.
function smsHref(member) {
  const text = `Your clock-in link for the job site. Tap it to clock in and out, and save it to your home screen: ${clockLink(member)}`;
  const phone = (member.phone || "").replace(/[^\d+]/g, "");
  return `sms:${phone}?&body=${encodeURIComponent(text)}`;
}

// The helpers: add them with a pay rate, give each their personal clock-in link, switch off
// anyone who's finished. Rates show here and in the reports only (admins only).
export default function CrewView({ ctx, reload }) {
  const { crew } = ctx;
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [rate, setRate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [justAdded, setJustAdded] = useState(null);
  const [copied, setCopied] = useState("");
  const [editing, setEditing] = useState({});

  async function add(e) {
    e.preventDefault();
    setError("");
    if (!name.trim()) return setError("Enter the helper's name.");
    if (rate !== "" && !(Number(rate) >= 0)) return setError("Enter the hourly rate as a number, like 22.50.");
    setSaving(true);
    const { data, error } = await supabase
      .from("crew_members")
      .insert({
        organization_id: ctx.organizationId,
        project_id: ctx.projectId,
        name: name.trim(),
        phone: phone.trim() || null,
        hourly_rate: rate === "" ? null : Number(rate),
      })
      .select()
      .single();
    setSaving(false);
    if (error) return setError(error.message);
    setJustAdded(data);
    setName("");
    setPhone("");
    setRate("");
    reload();
  }

  async function copy(member) {
    try {
      await navigator.clipboard.writeText(clockLink(member));
      setCopied(member.id);
      setTimeout(() => setCopied(""), 2000);
    } catch {
      window.prompt("Copy this link:", clockLink(member));
    }
  }

  async function update(member, fields, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setError("");
    const { error } = await supabase.from("crew_members").update(fields).eq("id", member.id);
    if (error) setError(error.message);
    reload();
  }

  async function saveEdit(member) {
    const draft = editing[member.id];
    if (!draft.name.trim()) return setError("Name can't be blank.");
    if (draft.hourly_rate !== "" && draft.hourly_rate != null && !(Number(draft.hourly_rate) >= 0)) {
      return setError("Enter the hourly rate as a number, like 22.50.");
    }
    await update(member, {
      name: draft.name.trim(),
      phone: draft.phone?.trim() || null,
      hourly_rate: draft.hourly_rate === "" || draft.hourly_rate == null ? null : Number(draft.hourly_rate),
    });
    const next = { ...editing };
    delete next[member.id];
    setEditing(next);
  }

  const sorted = crew.slice().sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));

  return (
    <div>
      <form className="task-form tc-section" onSubmit={add}>
        <strong>Add a helper</strong>
        <label htmlFor="tc-c-name">Name</label>
        <input id="tc-c-name" value={name} onChange={(e) => setName(e.target.value)} />
        <label htmlFor="tc-c-phone">Cell phone (to text their link)</label>
        <input id="tc-c-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        <label htmlFor="tc-c-rate">Hourly rate ($)</label>
        <input id="tc-c-rate" type="number" inputMode="decimal" min="0" step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} />
        <p className="task-meta" style={{ margin: "6px 0 0" }}>
          Only admins see rates. Helpers see their own hours, never a rate.
        </p>
        {error && <p className="auth-error">{error}</p>}
        <button type="submit" disabled={saving} style={{ marginTop: 14 }}>
          {saving ? "Adding…" : "Add helper"}
        </button>

        {justAdded && (
          <div className="tc-link-box">
            <strong>{justAdded.name}'s clock-in link</strong>
            <code>{clockLink(justAdded)}</code>
            <div className="tc-actions" style={{ margin: 0 }}>
              {justAdded.phone && (
                <a href={smsHref(justAdded)} className="tc-btn-link">
                  Text it to {justAdded.name.split(" ")[0]}
                </a>
              )}
              <button type="button" className="tc-secondary" onClick={() => copy(justAdded)}>
                {copied === justAdded.id ? "Copied" : "Copy link"}
              </button>
            </div>
          </div>
        )}
      </form>

      {sorted.length === 0 ? (
        <p className="task-meta">No helpers yet. Add one above.</p>
      ) : (
        <table className="task-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Phone</th>
              <th className="tc-num">Rate</th>
              <th>Clock-in link</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((m) => {
              const draft = editing[m.id];
              if (draft) {
                return (
                  <tr key={m.id}>
                    <td data-label="Name">
                      <input value={draft.name} onChange={(e) => setEditing({ ...editing, [m.id]: { ...draft, name: e.target.value } })} />
                    </td>
                    <td data-label="Phone">
                      <input
                        type="tel"
                        value={draft.phone ?? ""}
                        onChange={(e) => setEditing({ ...editing, [m.id]: { ...draft, phone: e.target.value } })}
                      />
                    </td>
                    <td data-label="Rate">
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        value={draft.hourly_rate ?? ""}
                        onChange={(e) => setEditing({ ...editing, [m.id]: { ...draft, hourly_rate: e.target.value } })}
                      />
                    </td>
                    <td data-label="Clock-in link"></td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <button onClick={() => saveEdit(m)}>Save</button>
                      <button
                        className="tc-secondary"
                        style={{ marginLeft: 6 }}
                        onClick={() => {
                          const next = { ...editing };
                          delete next[m.id];
                          setEditing(next);
                        }}
                      >
                        Cancel
                      </button>
                    </td>
                  </tr>
                );
              }
              return (
                <tr key={m.id} className={m.active ? "" : "tc-inactive"}>
                  <td data-label="Name">
                    <strong>{m.name}</strong>
                    {!m.active && <span className="tc-flag">Off</span>}
                  </td>
                  <td data-label="Phone">{m.phone}</td>
                  <td data-label="Rate" className="tc-num">
                    {m.hourly_rate != null ? money(m.hourly_rate) : <span className="tc-flag">No rate</span>}
                  </td>
                  <td data-label="Clock-in link">
                    {m.active ? (
                      <span style={{ display: "inline-flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                        {m.phone && (
                          <a href={smsHref(m)} className="link-btn">
                            Text it
                          </a>
                        )}
                        <button className="link-btn" onClick={() => copy(m)}>
                          {copied === m.id ? "Copied" : "Copy"}
                        </button>
                        <button
                          className="link-btn"
                          onClick={() =>
                            update(m, { clock_token: newToken() }, `Make a new link for ${m.name}? Their old link stops working right away.`)
                          }
                        >
                          New link
                        </button>
                      </span>
                    ) : (
                      <span className="task-meta">Switched off</span>
                    )}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="tc-secondary" onClick={() => setEditing({ ...editing, [m.id]: { ...m } })}>
                      Edit
                    </button>
                    {m.active ? (
                      <button
                        className="tc-secondary"
                        style={{ marginLeft: 6 }}
                        onClick={() =>
                          update(m, { active: false }, `Switch off ${m.name}? Their link stops working. Their past hours stay on record.`)
                        }
                      >
                        Switch off
                      </button>
                    ) : (
                      <button className="tc-secondary" style={{ marginLeft: 6 }} onClick={() => update(m, { active: true })}>
                        Switch on
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
