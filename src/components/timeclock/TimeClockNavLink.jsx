import { NavLink } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext.jsx";

// The project's Time Clock tab. Admins only: it shows helpers' hours and pay.
export default function TimeClockNavLink({ projectId }) {
  const { isAdmin } = useAuth();
  if (!isAdmin) return null;
  return <NavLink to={`/projects/${projectId}/time-clock`}>Time Clock</NavLink>;
}
