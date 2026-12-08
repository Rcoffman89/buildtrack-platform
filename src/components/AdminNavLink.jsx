import { NavLink } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext.jsx";

// A sub-nav tab only admins see (members get nothing, not a disabled tab).
export default function AdminNavLink({ to, children }) {
  const { isAdmin } = useAuth();
  if (!isAdmin) return null;
  return <NavLink to={to}>{children}</NavLink>;
}
