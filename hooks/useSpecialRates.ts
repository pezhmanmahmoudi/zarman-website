"use client";

import { useRates } from "@/context/RateContext";
import { useRoutePolicy } from "@/context/RoutePolicyContext";
import { activeSpecials, type SpecialRates } from "@/lib/special-rate";

/** Today's special rates by direction, null where there is none. */
export const useSpecialRates = (): SpecialRates => activeSpecials(useRates().currentRates, useRoutePolicy());
