import { useEffect, useState } from "react";
import { useAuth } from "../contexts/AuthContext.jsx";
import { useOrg } from "../contexts/OrgContext.jsx";
import { loadMyClients, switchClient } from "../lib/clients.js";

// A picker in the top bar that moves a super admin between clients. It renders nothing for
// anyone else (they only ever have their own client).
export default function ClientSwitcher() {
  const { user, organizationId } = useAuth();
  const userId = user?.id ?? null;
  // The current client's name: when it's renamed in Settings, the list loads again so the
  // picker shows the new name without a page reload.
  const { org } = useOrg();
  const orgName = org?.name ?? null;
  const [clients, setClients] = useState([]);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    if (!userId) {
      setClients([]);
      return;
    }
    loadMyClients().then((rows) => {
      if (!cancelled) setClients(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, orgName]);

  if (clients.length < 2) return null;

  async function onChange(e) {
    const target = e.target.value;
    if (!target || target === organizationId) return;
    setSwitching(true);
    setError("");
    try {
      await switchClient(target);
      // A full reload, so every page, the menu and the branding load fresh for the new client
      // and nothing from the last one is left on screen.
      window.location.assign("/");
    } catch (err) {
      setError(err.message);
      setSwitching(false);
    }
  }

  return (
    <span className="client-switcher">
      <select
        value={organizationId ?? ""}
        onChange={onChange}
        disabled={switching}
        aria-label="Switch client"
        title={error || "Switch client"}
      >
        {clients.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      {error && <span className="client-switcher-error">Couldn't switch: {error}</span>}
    </span>
  );
}
