import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext.jsx";
import { useOrg } from "../contexts/OrgContext.jsx";
import NotificationBell from "./NotificationBell.jsx";
import ClientSwitcher from "./ClientSwitcher.jsx";

export default function Layout() {
  const { user, isAdmin, signOut } = useAuth();
  const { orgLoading, isBusiness, brandTitle, logoUrl } = useOrg();
  const [navOpen, setNavOpen] = useState(false);
  const location = useLocation();

  // Collapse the mobile nav drawer automatically whenever the route changes, so picking a
  // link doesn't leave the drawer sitting open over the new page.
  useEffect(() => {
    setNavOpen(false);
  }, [location.pathname]);

  // Until the user's client has loaded, show a plain header and no page, so nobody sees
  // another client's links or look for a moment.
  if (orgLoading) {
    return (
      <div className="app-shell">
        <header className="app-nav">
          <div className="app-nav-brand" />
        </header>
        <main className="app-content">
          <p>Loading…</p>
        </main>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="app-nav">
        <div className="app-nav-brand">
          {logoUrl && <img className="app-nav-logo" src={logoUrl} alt="" />}
          <span>{brandTitle}</span>
        </div>
        <button className="nav-toggle" onClick={() => setNavOpen((v) => !v)} aria-label="Toggle navigation">
          {navOpen ? "✕" : "☰"}
        </button>
        <nav className={navOpen ? "open" : ""}>
          {isBusiness ? (
            <>
              <NavLink to="/" end>
                Home
              </NavLink>
              {isAdmin && <NavLink to="/settings">Settings</NavLink>}
              {isAdmin && <NavLink to="/admin/users">Manage Users</NavLink>}
            </>
          ) : (
            <>
              <NavLink to="/" end>
                Projects
              </NavLink>
              <NavLink to="/briefing">Weekly Briefing</NavLink>
              <NavLink to="/vendors">Vendors</NavLink>
              <NavLink to="/gl-codes">GL Codes</NavLink>
              {isAdmin && <NavLink to="/admin/users">Manage Users</NavLink>}
              {isAdmin && <NavLink to="/settings">Settings</NavLink>}
            </>
          )}
          {/* On phones the email moves out of the crowded top row into this menu. */}
          <span className="nav-email">Signed in as {user?.email}</span>
        </nav>
        <div className="app-nav-user">
          <ClientSwitcher />
          {!isBusiness && <NotificationBell />}
          <span className="app-nav-email">{user?.email}</span>
          <button onClick={signOut}>Sign out</button>
        </div>
      </header>
      <main className="app-content">
        <Outlet />
      </main>
    </div>
  );
}
