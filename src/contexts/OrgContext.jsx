import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseClient.js";
import { useAuth } from "./AuthContext.jsx";
import { CATEGORY_OPTIONS } from "../lib/categories.js";
import { isMissingTableError } from "../lib/invoicePhoto.js";
import { applyBrandTheme } from "../lib/brandTheme.js";

// The signed-in user's client (organization): what kind it is, its branding, and its spend
// categories. Works before and after migration 0020: until it has been run, every client is a
// construction client with the standard look and the fixed category list.

const OrgContext = createContext(null);
const DEFAULT_TITLE = "BuildTrack";

export function OrgProvider({ children }) {
  const { organizationId, profileLoaded, user } = useAuth();
  const [org, setOrg] = useState(null);
  // Which client the org row and the category list were loaded for, so a page never sees the
  // previous (or no) client's settings while the signed-in user's are still on the way.
  const [orgLoadedFor, setOrgLoadedFor] = useState(null);
  const [categoryRows, setCategoryRows] = useState([]);
  const [categoriesLoadedFor, setCategoriesLoadedFor] = useState(null);
  const [categoriesReady, setCategoriesReady] = useState(true);
  const [categoriesError, setCategoriesError] = useState("");
  const [logoUrl, setLogoUrl] = useState("");

  const reloadOrg = useCallback(async () => {
    if (!organizationId) {
      setOrg(null);
      setOrgLoadedFor(null);
      return;
    }
    const { data, error } = await supabase
      .from("organizations")
      .select("id,name,kind,brand_title,brand_accent,brand_header,logo_path")
      .eq("id", organizationId)
      .single();
    if (!error && data) {
      setOrg({ ...data, brandingReady: true });
    } else {
      // Before 0020 there are no kind or branding columns: a plain construction client.
      const fallback = await supabase.from("organizations").select("id,name").eq("id", organizationId).single();
      setOrg(fallback.data ? { ...fallback.data, kind: "construction", brandingReady: false } : null);
    }
    setOrgLoadedFor(organizationId);
  }, [organizationId]);

  const reloadCategories = useCallback(async () => {
    if (!organizationId) {
      setCategoryRows([]);
      setCategoriesLoadedFor(null);
      return;
    }
    const query = (columns) =>
      supabase
        .from("spend_categories")
        .select(columns)
        .eq("organization_id", organizationId)
        .order("sort_order")
        .order("name");
    let { data, error } = await query("id,name,sort_order,hidden,time_clock_feed");
    // Before 0023 there is no time_clock_feed column: load the list without it (no category is
    // fed by the time clock yet).
    if (error && (error.code === "42703" || /time_clock_feed/.test(error.message || ""))) ({ data, error } = await query("id,name,sort_order,hidden"));
    if (error && isMissingTableError(error)) {
      setCategoriesReady(false);
      setCategoriesError("");
      setCategoryRows(CATEGORY_OPTIONS.map((name, i) => ({ id: name, name, sort_order: i + 1, hidden: false })));
    } else if (error) {
      setCategoriesReady(true);
      setCategoriesError(error.message);
      setCategoryRows([]);
    } else {
      setCategoriesReady(true);
      setCategoriesError("");
      setCategoryRows(data ?? []);
    }
    setCategoriesLoadedFor(organizationId);
  }, [organizationId]);

  useEffect(() => {
    reloadOrg();
    reloadCategories();
  }, [reloadOrg, reloadCategories]);

  // Branding: header colors and title follow the client; no branding means the standard look.
  useEffect(() => {
    applyBrandTheme({ accent: org?.brand_accent, header: org?.brand_header });
    document.title = org?.brand_title || DEFAULT_TITLE;
  }, [org?.brand_accent, org?.brand_header, org?.brand_title]);

  useEffect(() => {
    let cancelled = false;
    if (!org?.logo_path) {
      setLogoUrl("");
      return;
    }
    supabase.storage
      .from("branding")
      .createSignedUrl(org.logo_path, 60 * 60 * 12)
      .then(({ data }) => {
        if (!cancelled) setLogoUrl(data?.signedUrl ?? "");
      });
    return () => {
      cancelled = true;
    };
  }, [org?.logo_path]);

  const value = useMemo(() => {
    const visible = categoryRows.filter((c) => !c.hidden).map((c) => c.name);
    const categoriesLoaded = !!organizationId && categoriesLoadedFor === organizationId;
    return {
      org,
      // Signed in, but the profile or the client row hasn't arrived yet.
      orgLoading: !!user && (!profileLoaded || (!!organizationId && orgLoadedFor !== organizationId)),
      isBusiness: org?.kind === "business",
      brandTitle: org?.brand_title || DEFAULT_TITLE,
      logoUrl,
      // Names to offer in pickers and to list on the Dashboard, in the client's order.
      categories: visible,
      // Every category the client has, hidden ones included, in order (for Settings and for
      // showing old rows).
      allCategories: categoryRows,
      // The category the helper time clock feeds (General Labor, migration 0023), or null.
      timeClockCategory: categoryRows.find((c) => c.time_clock_feed)?.name ?? null,
      categoriesLoaded,
      // false until migration 0020 has been run (the fixed list is in use).
      categoriesReady,
      categoriesError,
      reloadOrg,
      reloadCategories,
    };
  }, [
    org,
    orgLoadedFor,
    organizationId,
    user,
    profileLoaded,
    logoUrl,
    categoryRows,
    categoriesLoadedFor,
    categoriesReady,
    categoriesError,
    reloadOrg,
    reloadCategories,
  ]);

  return <OrgContext.Provider value={value}>{children}</OrgContext.Provider>;
}

export function useOrg() {
  const ctx = useContext(OrgContext);
  if (!ctx) throw new Error("useOrg must be used within OrgProvider");
  return ctx;
}
