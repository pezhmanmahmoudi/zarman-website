import type { TransferRoute } from "./types";
import { normalizeRequestRoutes } from "./validation";

/** What a customer may see about one route: whether it takes new transfers and its AUD limits. */
export type RouteState = { active: boolean; min_aud: number; max_aud: number };
export type RoutePolicy = Record<TransferRoute, RouteState>;

type SettingsLike = { enabled?: unknown; routes?: unknown; max_amount_aud?: unknown } | null | undefined;

/** A route is open only when online requests are on, the market is not paused and the route itself is on. */
export function toRoutePolicy(settings: SettingsLike, marketActive: unknown = true): RoutePolicy | null {
  if (!settings || typeof settings !== "object") return null;
  const routes = normalizeRequestRoutes(settings.routes, settings.max_amount_aud);
  const open = settings.enabled === true && marketActive !== false;
  const state = (route: TransferRoute): RouteState => ({
    active: open && routes[route].enabled,
    min_aud: routes[route].min_aud,
    max_aud: routes[route].max_aud,
  });
  return { sell_aud: state("sell_aud"), buy_aud: state("buy_aud") };
}

/** The other route, for "use the other direction" hints. */
export function otherRoute(route: TransferRoute): TransferRoute {
  return route === "sell_aud" ? "buy_aud" : "sell_aud";
}
