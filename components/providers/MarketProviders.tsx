"use client";

import type { ReactNode } from "react";
import { RateProvider } from "@/context/RateContext";
import { FinanceConfigProvider } from "@/context/FinanceConfigContext";
import { RoutePolicyProvider } from "@/context/RoutePolicyContext";
import type { RateSnapshot } from "@/lib/rates-types";
import type { FinanceConfig } from "@/lib/pricing";
import type { RoutePolicy } from "@/lib/requests/route-policy";

export default function MarketProviders({
  children,
  initialData,
  initialFinanceConfig,
  initialRoutePolicy,
}: {
  children: ReactNode;
  initialData: RateSnapshot;
  initialFinanceConfig?: FinanceConfig;
  initialRoutePolicy?: RoutePolicy | null;
}) {
  // Native browser scrolling everywhere (no JS smooth-scroll layer): it follows the
  // trackpad, wheel or finger exactly and never stutters when the page is busy.
  return (
    <RateProvider initialData={initialData}>
      <FinanceConfigProvider initialConfig={initialFinanceConfig}>
        <RoutePolicyProvider policy={initialRoutePolicy}>{children}</RoutePolicyProvider>
      </FinanceConfigProvider>
    </RateProvider>
  );
}
