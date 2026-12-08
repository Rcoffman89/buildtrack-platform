import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useParams } from "react-router-dom";
import TimeClockNavLink from "./timeclock/TimeClockNavLink.jsx";
import AdminNavLink from "./AdminNavLink.jsx";
import { supabase } from "../lib/supabaseClient.js";
import { useOrg } from "../contexts/OrgContext.jsx";

export default function ProjectLayout() {
  const { projectId } = useParams();
  const { isBusiness } = useOrg();
  const [project, setProject] = useState(null);
  // A business client usually has a single workspace; then there's no list to go back to.
  const [projectCount, setProjectCount] = useState(null);

  useEffect(() => {
    supabase
      .from("projects")
      .select("id,name,client_name")
      .eq("id", projectId)
      .single()
      .then(({ data }) => setProject(data));
  }, [projectId]);

  useEffect(() => {
    if (!isBusiness) return;
    supabase
      .from("projects")
      .select("id", { count: "exact", head: true })
      .then(({ count }) => setProjectCount(count ?? 0));
  }, [isBusiness]);

  if (isBusiness) {
    return (
      <div>
        {projectCount > 1 && (
          <Link to="/" className="back-link">
            ← All workspaces
          </Link>
        )}
        <div className="project-header">
          <h1>{project?.name ?? "…"}</h1>
        </div>

        <nav className="sub-nav">
          <NavLink to={`/projects/${projectId}`} end>
            Overview
          </NavLink>
          <NavLink to={`/projects/${projectId}/invoices`}>Expenses</NavLink>
          <NavLink to={`/projects/${projectId}/mileage`}>Mileage</NavLink>
        </nav>

        <Outlet context={{ projectId }} />
      </div>
    );
  }

  return (
    <div>
      <Link to="/" className="back-link">
        ← All projects
      </Link>
      <div className="project-header">
        <h1>{project?.name ?? "…"}</h1>
        {project?.client_name && <p className="task-meta">{project.client_name}</p>}
      </div>

      <nav className="sub-nav">
        <NavLink to={`/projects/${projectId}`} end>
          Dashboard
        </NavLink>
        <NavLink to={`/projects/${projectId}/timeline`}>Timeline</NavLink>
        <NavLink to={`/projects/${projectId}/invoices`}>Invoices</NavLink>
        <NavLink to={`/projects/${projectId}/rfps`}>RFPs</NavLink>
        <AdminNavLink to={`/projects/${projectId}/commitments`}>Contracts</AdminNavLink>
        <TimeClockNavLink projectId={projectId} />
        <NavLink to={`/projects/${projectId}/audit`}>Audit Log</NavLink>
        <NavLink to={`/projects/${projectId}/briefing`}>Briefing</NavLink>
      </nav>

      <Outlet context={{ projectId }} />
    </div>
  );
}
