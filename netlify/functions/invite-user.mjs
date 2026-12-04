import { createClient } from "@supabase/supabase-js";

// Runs server-side only — this is the one place in the platform allowed to hold the
// service_role key. The browser never sees it; the client calls this function instead.
const admin = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export default async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const authHeader = req.headers.get("authorization") || "";
  const callerToken = authHeader.replace(/^Bearer\s+/i, "");
  if (!callerToken) {
    return json({ error: "Missing Authorization header" }, 401);
  }

  const { data: callerData, error: callerError } = await admin.auth.getUser(callerToken);
  if (callerError || !callerData?.user) {
    return json({ error: "Invalid session" }, 401);
  }

  const { data: callerProfile, error: profileError } = await admin
    .from("profiles")
    .select("role,organization_id")
    .eq("id", callerData.user.id)
    .single();

  if (profileError || callerProfile?.role !== "admin") {
    return json({ error: "Only admins can invite users" }, 403);
  }
  if (!callerProfile.organization_id) {
    return json({ error: "Your account isn't linked to an organization yet" }, 400);
  }

  const body = await req.json().catch(() => null);
  const email = body?.email?.trim().toLowerCase();
  let role = body?.role === "admin" ? "admin" : "member";

  if (!email || !email.includes("@")) {
    return json({ error: "A valid email is required" }, 400);
  }

  // New invitees join the inviting admin's organization, unless a pending row in org_invites
  // (migration 0020, added only from the SQL editor) names another client for this email: then
  // they join that client with that row's role. This is the boundary that keeps one client's
  // data invisible to another's.
  let organizationId = callerProfile.organization_id;
  let pendingInvite = null;
  const { data: inviteRow, error: inviteRowError } = await admin
    .from("org_invites")
    .select("id,organization_id,role")
    .eq("email", email)
    .is("sent_at", null)
    .maybeSingle();
  if (inviteRowError && !isMissingTableError(inviteRowError)) {
    return json({ error: `Couldn't check for a pending client invite: ${inviteRowError.message}` }, 500);
  }
  if (inviteRow) {
    pendingInvite = inviteRow;
    organizationId = inviteRow.organization_id;
    role = inviteRow.role;
  }

  const { data: org } = await admin.from("organizations").select("name").eq("id", organizationId).maybeSingle();
  const organizationName = org?.name ?? null;

  const siteUrl = process.env.URL || "https://buildtrack-montego-platform.netlify.app";
  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${siteUrl}/set-password`,
  });

  if (inviteError) {
    return json({ error: inviteError.message }, 400);
  }

  const { error: profileUpdateError } = await admin
    .from("profiles")
    .update({ role, organization_id: organizationId })
    .eq("id", invited.user.id);
  if (profileUpdateError) {
    return json({ warning: `Invited, but failed to set org/role: ${profileUpdateError.message}` }, 200);
  }

  if (pendingInvite) {
    const { error: stampError } = await admin
      .from("org_invites")
      .update({ sent_at: new Date().toISOString() })
      .eq("id", pendingInvite.id);
    if (stampError) {
      return json(
        {
          success: true,
          email,
          role,
          organizationName,
          otherOrganization: organizationId !== callerProfile.organization_id,
          warning: `Invited, but couldn't mark the client invite as sent: ${stampError.message}`,
        },
        200
      );
    }
  }

  return json({
    success: true,
    email,
    role,
    organizationName,
    otherOrganization: organizationId !== callerProfile.organization_id,
  });
};

// The table doesn't exist yet (migration 0020 not run).
function isMissingTableError(error) {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const config = {
  path: "/api/invite-user",
};
