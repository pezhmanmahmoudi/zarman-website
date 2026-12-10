"use client";

import type { ReactNode } from "react";
import { RateProvider } from "@/context/RateContext";
import { FinanceConfigProvider } from "@/context/FinanceConfigContext";
import type { RateSnapshot } from "@/lib/rates-types";
import type { FinanceConfig } from "@/lib/pricing";

export default function MarketProviders({
  children,
  initialData,
  initialFinanceConfig,
}: {
  children: ReactNode;
  initialData: RateSnapshot;
  initialFinanceConfig?: FinanceConfig;
}) {
  // Native browser scrolling everywhere (no JS smooth-scroll layer): it follows the
  // trackpad, wheel or finger exactly and never stutters when the page is busy.
  return (
    <RateProvider initialData={initialData}>
      <FinanceConfigProvider initialConfig={initialFinanceConfig}>
        {children}
      </FinanceConfigProvider>
    </RateProvider>
  );
}
