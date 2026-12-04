import { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined); // undefined = still loading
  const [profile, setProfile] = useState(null);
  const [profileUserId, setProfileUserId] = useState(null); // whose profile has finished loading

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
    });

    return () => subscription.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session?.user) {
      setProfile(null);
      setProfileUserId(null);
      return;
    }
    const userId = session.user.id;
    supabase
      .from("profiles")
      .select("role,email,organization_id")
      .eq("id", userId)
      .single()
      .then(({ data }) => {
        setProfile(data);
        setProfileUserId(userId);
      });
  }, [session?.user?.id]);

  const value = {
    session,
    user: session?.user ?? null,
    role: profile?.role ?? null,
    isAdmin: profile?.role === "admin",
    organizationId: profile?.organization_id ?? null,
    loading: session === undefined,
    // True once the signed-in user's profile (role and client) has loaded.
    profileLoaded: !!session?.user && profileUserId === session.user.id,
    signOut: () => supabase.auth.signOut(),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
