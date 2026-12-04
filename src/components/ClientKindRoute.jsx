import { Navigate } from "react-router-dom";
import { useOrg } from "../contexts/OrgContext.jsx";

// Pages that belong to one kind of client. Layout waits for the client to load before it
// renders any page, so the kind is known here.

export function ConstructionOnly({ children }) {
  const { isBusiness } = useOrg();
  return isBusiness ? <Navigate to="/" replace /> : children;
}

export function BusinessOnly({ children }) {
  const { isBusiness } = useOrg();
  return isBusiness ? children : <Navigate to="/" replace />;
}

export function ForClientKind({ construction, business }) {
  const { isBusiness } = useOrg();
  return isBusiness ? business : construction;
}
