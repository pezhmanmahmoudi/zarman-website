"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { RoutePolicy } from "@/lib/requests/route-policy";

const RoutePolicyContext = createContext<RoutePolicy | null>(null);

export function RoutePolicyProvider({ children, policy }: { children: ReactNode; policy?: RoutePolicy | null }) {
  return <RoutePolicyContext.Provider value={policy ?? null}>{children}</RoutePolicyContext.Provider>;
}

/** Route status and limits for customer pages; null when unknown (nothing is shown then). */
export function useRoutePolicy(): RoutePolicy | null {
  return useContext(RoutePolicyContext);
}
