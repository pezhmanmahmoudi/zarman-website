import "server-only";
import { unstable_cache } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import { toRoutePolicy, type RoutePolicy } from "./route-policy";

/** Reads only the public route status and limits; bank details never leave this function. */
async function fetchRoutePolicy(): Promise<RoutePolicy | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  try {
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const [settings, market] = await Promise.all([
      db.from("exchange_request_settings").select("settings").eq("id", true).single(),
      db.from("rates_history").select("market_active").order("date", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (settings.error || !settings.data?.settings) return null;
    const raw = settings.data.settings as Record<string, unknown>;
    return toRoutePolicy({ enabled: raw.enabled, routes: raw.routes, max_amount_aud: raw.max_amount_aud }, market.data?.market_active ?? true);
  } catch {
    return null;
  }
}

/**
 * Cached for public pages. Saving the transfer service settings ("request-settings")
 * or the market switch ("system-settings") expires it at once.
 */
export const getRoutePolicy = unstable_cache(fetchRoutePolicy, ["route-policy-v1"], {
  tags: ["request-settings", "system-settings"],
  revalidate: 300,
});
