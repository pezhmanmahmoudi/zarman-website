import { formatLocalizedNumber } from "@/lib/numbers";
import { feeThresholdFor, type FinanceConfig } from "@/lib/pricing";

/**
 * Articles quote the current fee rule with placeholders so published copy cannot drift from the
 * live pricing settings: {{feeThreshold}} is Australia to Iran, {{feeThresholdIranToAu}} is
 * Iran to Australia, and {{appliedFee}} is the flat fee under either threshold.
 */
const LIVE_VALUE = /\{\{(feeThreshold|feeThresholdIranToAu|appliedFee)\}\}/g;

export function fillLiveValues(content: string, locale: string, config: FinanceConfig): string {
  const values: Record<string, number> = {
    feeThreshold: feeThresholdFor(config, "sell_aud"),
    feeThresholdIranToAu: feeThresholdFor(config, "buy_aud"),
    appliedFee: config.applied_fee,
  };
  return content.replace(LIVE_VALUE, (_, key: string) =>
    formatLocalizedNumber(values[key], locale, { maximumFractionDigits: 2 }));
}

export function hasLiveValues(content: string): boolean {
  return new RegExp(LIVE_VALUE.source).test(content);
}
