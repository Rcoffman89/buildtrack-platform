import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "./contexts/AuthContext.jsx";
import { OrgProvider } from "./contexts/OrgContext.jsx";
import ProtectedRoute from "./components/ProtectedRoute.jsx";
import { BusinessOnly, ConstructionOnly, ForClientKind } from "./components/ClientKindRoute.jsx";
import Layout from "./components/Layout.jsx";
import ProjectLayout from "./components/ProjectLayout.jsx";
import Login from "./pages/Login.jsx";
import SetPassword from "./pages/SetPassword.jsx";
import Projects from "./pages/Projects.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import TaskDetail from "./pages/TaskDetail.jsx";
import AuditLog from "./pages/AuditLog.jsx";
import Timeline from "./pages/Timeline.jsx";
import AdminUsers from "./pages/AdminUsers.jsx";
import WeeklyBriefing from "./pages/WeeklyBriefing.jsx";
import Vendors from "./pages/Vendors.jsx";
import Invoices from "./pages/Invoices.jsx";
import InvoiceDetail from "./pages/InvoiceDetail.jsx";
import GlCodes from "./pages/GlCodes.jsx";
import Rfps from "./pages/Rfps.jsx";
import RfpDetail from "./pages/RfpDetail.jsx";
import VendorBid from "./pages/VendorBid.jsx";
import ClockIn from "./pages/ClockIn.jsx";
import TimeClock from "./pages/TimeClock.jsx";
import Commitments from "./pages/Commitments.jsx";
import BusinessHome from "./pages/BusinessHome.jsx";
import Mileage from "./pages/Mileage.jsx";
import Settings from "./pages/Settings.jsx";

// Construction clients (Montego) see every page as before. Business clients (a small business
// such as a photography studio) see their expenses, mileage, reminders and settings only.
export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <OrgProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/set-password" element={<SetPassword />} />
            <Route path="/bid/:token" element={<VendorBid />} />
            <Route path="/clock/:token" element={<ClockIn />} />
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <Layout />
                </ProtectedRoute>
              }
            >
              <Route index element={<Projects />} />
              <Route path="settings" element={<Settings />} />
              <Route path="briefing" element={<ConstructionOnly><WeeklyBriefing /></ConstructionOnly>} />
              <Route path="vendors" element={<ConstructionOnly><Vendors /></ConstructionOnly>} />
              <Route path="admin/users" element={<AdminUsers />} />
              <Route path="gl-codes" element={<ConstructionOnly><GlCodes /></ConstructionOnly>} />
              <Route path="projects/:projectId" element={<ProjectLayout />}>
                <Route index element={<ForClientKind construction={<Dashboard />} business={<BusinessHome />} />} />
                <Route path="tasks/:id" element={<ConstructionOnly><TaskDetail /></ConstructionOnly>} />
                <Route path="invoices" element={<Invoices />} />
                <Route path="invoices/:invoiceId" element={<InvoiceDetail />} />
                <Route path="mileage" element={<BusinessOnly><Mileage /></BusinessOnly>} />
                <Route path="rfps" element={<ConstructionOnly><Rfps /></ConstructionOnly>} />
                <Route path="rfps/:id" element={<ConstructionOnly><RfpDetail /></ConstructionOnly>} />
                <Route path="time-clock" element={<ConstructionOnly><TimeClock /></ConstructionOnly>} />
                <Route path="commitments" element={<ConstructionOnly><Commitments /></ConstructionOnly>} />
                <Route path="audit" element={<ConstructionOnly><AuditLog /></ConstructionOnly>} />
                <Route path="timeline" element={<ConstructionOnly><Timeline /></ConstructionOnly>} />
                <Route path="briefing" element={<ConstructionOnly><WeeklyBriefing /></ConstructionOnly>} />
              </Route>
            </Route>
          </Routes>
        </OrgProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
