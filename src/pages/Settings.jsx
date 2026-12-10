import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient.js";
import { useAuth } from "../contexts/AuthContext.jsx";
import { useOrg } from "../contexts/OrgContext.jsx";
import { isMissingTableError } from "../lib/invoicePhoto.js";

// Admin settings for the signed-in user's own client: its name, branding (title, two colors,
// logo), spend categories, and, for business clients, the mileage rate for each year.

const STANDARD_ACCENT = "#1c6e8c";
const STANDARD_HEADER = "#ffffff";
const LOGO_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const LOGO_MAX_BYTES = 2 * 1024 * 1024;

const CLIENT_NAME_MAX = 80;

// The client's own name, as it shows in the client switcher, on invite emails and at the top of
// this page. Needs migration 0025 (lets admins update organizations.name); until then saving
// says so instead of failing with a database message.
function ClientNameSection() {
  const { org, reloadOrg } = useOrg();
  const [name, setName] = useState(org?.name ?? "");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setName(org?.name ?? "");
  }, [org?.name]);

  const trimmed = name.trim();
  const unchanged = trimmed === (org?.name ?? "");

  async function save(e) {
    e.preventDefault();
    if (!trimmed) {
      setError("The client needs a name.");
      return;
    }
    if (unchanged) return;
    setSaving(true);
    setError("");
    setMessage("");
    const { data, error } = await supabase
      .from("organizations")
      .update({ name: trimmed })
      .eq("id", org.id)
      .select("id,name");
    setSaving(false);
    if (error) {
      setError(
        error.code === "42501" || /permission denied/i.test(error.message || "")
          ? "Renaming needs the database script supabase/migrations/0025_client_name.sql run once in the Supabase SQL editor."
          : error.message
      );
      return;
    }
    if (!data || data.length === 0) {
      setError("The name wasn't saved. Only an admin of this client can rename it.");
      return;
    }
    setMessage("Name saved.");
    reloadOrg();
  }

  return (
    <section className="settings-section">
      <h2>Client name</h2>
      <form onSubmit={save} className="task-form">
        <label htmlFor="client-name">Name</label>
        <input
          id="client-name"
          maxLength={CLIENT_NAME_MAX}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setMessage("");
          }}
        />
        <p className="task-meta">
          Shown in the client list and on invite emails. Projects, people and spend stay as they are.
        </p>
        <button type="submit" disabled={saving || !trimmed || unchanged}>
          {saving ? "Saving…" : "Save name"}
        </button>
      </form>
      {error && <p className="auth-error">{error}</p>}
      {message && <p className="task-meta">{message}</p>}
    </section>
  );
}

function BrandingSection() {
  const { org, logoUrl, reloadOrg } = useOrg();
  const [title, setTitle] = useState(org?.brand_title ?? "");
  const [accent, setAccent] = useState(org?.brand_accent ?? "");
  const [header, setHeader] = useState(org?.brand_header ?? "");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setTitle(org?.brand_title ?? "");
    setAccent(org?.brand_accent ?? "");
    setHeader(org?.brand_header ?? "");
  }, [org?.brand_title, org?.brand_accent, org?.brand_header]);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    const { error } = await supabase
      .from("organizations")
      .update({ brand_title: title.trim() || null, brand_accent: accent || null, brand_header: header || null })
      .eq("id", org.id);
    setSaving(false);
    if (error) {
      setError(error.message);
      return;
    }
    setMessage("Saved.");
    reloadOrg();
  }

  async function uploadLogo(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    setMessage("");
    const ext = LOGO_TYPES[file.type];
    if (!ext) {
      setError("The logo has to be a PNG, JPG or WebP picture.");
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      setError("The logo has to be 2 MB or smaller.");
      return;
    }
    setUploading(true);
    const path = `${org.id}/logo-${crypto.randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from("branding").upload(path, file, { contentType: file.type });
    if (uploadError) {
      setUploading(false);
      setError(uploadError.message);
      return;
    }
    const { error: updateError } = await supabase.from("organizations").update({ logo_path: path }).eq("id", org.id);
    setUploading(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    setMessage("Logo updated.");
    reloadOrg();
  }

  async function removeLogo() {
    setError("");
    setMessage("");
    const { error } = await supabase.from("organizations").update({ logo_path: null }).eq("id", org.id);
    if (error) {
      setError(error.message);
      return;
    }
    setMessage("Logo removed.");
    reloadOrg();
  }

  return (
    <section className="settings-section">
      <h2>Look</h2>
      <form onSubmit={save} className="task-form">
        <label htmlFor="brand-title">Title in the header</label>
        <input
          id="brand-title"
          maxLength={60}
          placeholder="BuildTrack"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />

        <label htmlFor="brand-accent">Button and link color</label>
        <div className="color-row">
          <input
            id="brand-accent"
            type="color"
            value={accent || STANDARD_ACCENT}
            onChange={(e) => setAccent(e.target.value)}
          />
          <span className="task-meta">{accent ? accent : "Standard"}</span>
          {accent && (
            <button type="button" className="link-btn" onClick={() => setAccent("")}>
              Use standard
            </button>
          )}
        </div>

        <label htmlFor="brand-header">Header color</label>
        <div className="color-row">
          <input
            id="brand-header"
            type="color"
            value={header || STANDARD_HEADER}
            onChange={(e) => setHeader(e.target.value)}
          />
          <span className="task-meta">{header ? header : "Standard"}</span>
          {header && (
            <button type="button" className="link-btn" onClick={() => setHeader("")}>
              Use standard
            </button>
          )}
        </div>

        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save look"}
        </button>
      </form>

      <div className="task-form" style={{ marginTop: 16 }}>
        <label>Logo</label>
        {logoUrl ? (
          <div className="logo-preview">
            <img src={logoUrl} alt="Current logo" />
          </div>
        ) : (
          <p className="task-meta">No logo yet.</p>
        )}
        <label className="file-btn">
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={uploadLogo} disabled={uploading} hidden />
          <span className="button-like">{uploading ? "Uploading…" : logoUrl ? "Replace logo" : "Upload logo"}</span>
        </label>
        {logoUrl && (
          <button type="button" className="link-btn" onClick={removeLogo} style={{ marginTop: 8 }}>
            Remove logo
          </button>
        )}
        <p className="task-meta">PNG, JPG or WebP, up to 2 MB. A wide logo with a clear background looks best.</p>
      </div>

      {error && <p className="auth-error">{error}</p>}
      {message && <p className="task-meta">{message}</p>}
    </section>
  );
}

function CategoriesSection() {
  const { org, allCategories, reloadCategories, isBusiness } = useOrg();
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(promise) {
    setBusy(true);
    setError("");
    const { error } = await promise;
    setBusy(false);
    if (error) {
      setError(
        error.code === "23505" ? "There's already a category with that name." : error.message
      );
      return false;
    }
    await reloadCategories();
    return true;
  }

  async function add(e) {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    const nextOrder = allCategories.reduce((max, c) => Math.max(max, c.sort_order), 0) + 1;
    const ok = await run(
      supabase.from("spend_categories").insert({ organization_id: org.id, name, sort_order: nextOrder })
    );
    if (ok) setNewName("");
  }

  async function rename(cat) {
    const name = (renaming[cat.id] ?? "").trim();
    if (!name || name === cat.name) {
      cancelRename(cat.id);
      return;
    }
    const ok = await run(supabase.from("spend_categories").update({ name }).eq("id", cat.id));
    if (ok) cancelRename(cat.id);
  }

  function cancelRename(id) {
    const next = { ...renaming };
    delete next[id];
    setRenaming(next);
  }

  // Moving a category swaps its place with the one next to it. Places are renumbered 1, 2, 3…
  // first, so two categories that share a number still move.
  async function move(index, direction) {
    const list = [...allCategories];
    const other = index + direction;
    if (other < 0 || other >= list.length) return;
    [list[index], list[other]] = [list[other], list[index]];
    setBusy(true);
    setError("");
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].sort_order === i + 1) continue;
      const { error } = await supabase.from("spend_categories").update({ sort_order: i + 1 }).eq("id", list[i].id);
      if (error) {
        setError(error.message);
        break;
      }
    }
    setBusy(false);
    reloadCategories();
  }

  return (
    <section className="settings-section">
      <h2>Spend categories</h2>
      <p className="task-meta">
        These are the choices on every expense{isBusiness ? "" : ", task and budget"}, in this order. Renaming one
        changes it everywhere it's already used. A category can't be deleted, so old expenses keep theirs: hide it
        instead and it stops being offered.
      </p>

      {allCategories.length === 0 && <p className="task-meta">No categories yet. Add the first one below.</p>}

      {allCategories.length > 0 && (
        <table className="task-table settings-categories">
          <tbody>
            {allCategories.map((cat, i) => (
              <tr key={cat.id} className={cat.hidden ? "hidden-category" : ""}>
                <td data-label="Category">
                  {renaming[cat.id] !== undefined ? (
                    <input
                      value={renaming[cat.id]}
                      maxLength={60}
                      onChange={(e) => setRenaming({ ...renaming, [cat.id]: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") rename(cat);
                        if (e.key === "Escape") cancelRename(cat.id);
                      }}
                      autoFocus
                    />
                  ) : (
                    <>
                      {cat.name}
                      {cat.time_clock_feed && <span className="task-meta"> (time clock pay adds here)</span>}
                      {cat.hidden && <span className="task-meta"> (hidden)</span>}
                    </>
                  )}
                </td>
                <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                  {renaming[cat.id] !== undefined ? (
                    <>
                      <button onClick={() => rename(cat)} disabled={busy}>
                        Save
                      </button>
                      <button className="secondary-btn" onClick={() => cancelRename(cat.id)} style={{ marginLeft: 6 }}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className="secondary-btn"
                        onClick={() => move(i, -1)}
                        disabled={busy || i === 0}
                        aria-label={`Move ${cat.name} up`}
                      >
                        ↑
                      </button>
                      <button
                        className="secondary-btn"
                        onClick={() => move(i, 1)}
                        disabled={busy || i === allCategories.length - 1}
                        aria-label={`Move ${cat.name} down`}
                        style={{ marginLeft: 4 }}
                      >
                        ↓
                      </button>
                      <button
                        className="secondary-btn"
                        onClick={() => setRenaming({ ...renaming, [cat.id]: cat.name })}
                        style={{ marginLeft: 6 }}
                      >
                        Rename
                      </button>
                      <button
                        className="secondary-btn"
                        onClick={() => run(supabase.from("spend_categories").update({ hidden: !cat.hidden }).eq("id", cat.id))}
                        disabled={busy}
                        style={{ marginLeft: 6 }}
                      >
                        {cat.hidden ? "Show" : "Hide"}
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <form onSubmit={add} className="inline-form">
        <input
          aria-label="New category"
          placeholder="New category"
          maxLength={60}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <button type="submit" disabled={busy || !newName.trim()}>
          Add
        </button>
      </form>
      {error && <p className="auth-error">{error}</p>}
    </section>
  );
}

function MileageRateSection() {
  const { org } = useOrg();
  const [rates, setRates] = useState(null);
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [rate, setRate] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    const { data, error } = await supabase.from("mileage_rates").select("id,year,rate_per_mile").order("year", {
      ascending: false,
    });
    if (error && !isMissingTableError(error)) setError(error.message);
    setRates(data ?? []);
  }

  async function save(e) {
    e.preventDefault();
    const y = Number(year);
    const r = Number(rate);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) {
      setError("Enter a year such as 2026.");
      return;
    }
    if (!(r > 0 && r < 10)) {
      setError("Enter the rate in dollars per mile, such as 0.70.");
      return;
    }
    setSaving(true);
    setError("");
    const { error } = await supabase
      .from("mileage_rates")
      .upsert({ organization_id: org.id, year: y, rate_per_mile: r }, { onConflict: "organization_id,year" });
    setSaving(false);
    if (error) {
      setError(error.message);
      return;
    }
    setRate("");
    load();
  }

  return (
    <section className="settings-section">
      <h2>Mileage rate</h2>
      <p className="task-meta">
        Dollars per mile for each year. Trips are valued at the rate for the year they were taken. Use the rate your
        accountant tells you, for example the IRS standard business rate for that year.
      </p>
      {rates && rates.length > 0 && (
        <table className="task-table">
          <thead>
            <tr>
              <th>Year</th>
              <th>Rate per mile</th>
            </tr>
          </thead>
          <tbody>
            {rates.map((r) => (
              <tr key={r.id}>
                <td data-label="Year">{r.year}</td>
                <td data-label="Rate per mile">${Number(r.rate_per_mile).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rates && rates.length === 0 && <p className="task-meta">No rate set yet, so trips show miles only.</p>}
      <form onSubmit={save} className="inline-form">
        <input
          aria-label="Year"
          type="number"
          min="2000"
          max="2100"
          step="1"
          value={year}
          onChange={(e) => setYear(e.target.value)}
          style={{ maxWidth: 100 }}
        />
        <input
          aria-label="Rate per mile in dollars"
          type="number"
          inputMode="decimal"
          min="0.0001"
          step="0.0001"
          placeholder="Rate, e.g. 0.70"
          value={rate}
          onChange={(e) => setRate(e.target.value)}
          style={{ maxWidth: 160 }}
        />
        <button type="submit" disabled={saving || !rate}>
          {saving ? "Saving…" : "Save rate"}
        </button>
      </form>
      <p className="task-meta">Saving a year that already has a rate replaces it.</p>
      {error && <p className="auth-error">{error}</p>}
    </section>
  );
}

export default function Settings() {
  const { isAdmin } = useAuth();
  const { org, isBusiness, categoriesReady, categoriesLoaded } = useOrg();

  if (!isAdmin) {
    return (
      <div>
        <h1>Settings</h1>
        <p className="task-meta">Only an admin can change these settings.</p>
      </div>
    );
  }

  if (!org?.brandingReady || !categoriesReady) {
    return (
      <div>
        <h1>Settings</h1>
        <p className="task-meta">
          Settings need the database script supabase/migrations/0020_business_clients.sql run once in the Supabase SQL
          editor.
        </p>
      </div>
    );
  }

  return (
    <div className="settings-page">
      <h1>Settings</h1>
      <p className="task-meta">For {org.name}. Changes here apply to everyone in this account.</p>
      <ClientNameSection />
      <BrandingSection />
      {categoriesLoaded && <CategoriesSection />}
      {isBusiness && <MileageRateSection />}
    </div>
  );
}
