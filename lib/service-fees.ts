import { formatLocalizedNumber } from "@/lib/numbers";
import { calcAppliedFee, type CustomerRequestType, type FinanceConfig } from "@/lib/pricing";

/**
 * Fees for services beyond an ordinary transfer (Pezhman, 26 Dec 2026).
 * - travelBooking: paying for a hotel or flight. Added to the transfer fee; both together never pass maxTotalAud.
 * - refund: money an institution returns for a payment Zarman made. Replaces the transfer fee.
 */
export const SERVICE_FEES = {
  travelBooking: { percent: 2, maxAud: 15, maxTotalAud: 30 },
  refund: { percent: 3, maxAud: 50 },
} as const;

export type ServiceKind = "travel" | "refund";
export const TRAVEL_INSTITUTION_ID = "travel";

export function isServiceKind(value: unknown): value is ServiceKind {
  return value === "travel" || value === "refund";
}

const cents = (value: number) => Math.round(value * 100);

function serviceFeeCents(amountCents: number, rule: { percent: number; maxAud: number }): number {
  return amountCents > 0 ? Math.min(Math.round(amountCents * rule.percent / 100), cents(rule.maxAud)) : 0;
}

/** A percentage of the amount, rounded to the cent and never above the rule's maximum. */
export function serviceFeeAud(amountAud: number, rule: { percent: number; maxAud: number }): number {
  return serviceFeeCents(cents(amountAud), rule) / 100;
}

function totalFeeCents(amountCents: number, transferFeeCents: number, kind?: ServiceKind | null): number {
  if (kind === "refund") return serviceFeeCents(amountCents, SERVICE_FEES.refund);
  if (kind === "travel") return Math.min(transferFeeCents + serviceFeeCents(amountCents, SERVICE_FEES.travelBooking), cents(SERVICE_FEES.travelBooking.maxTotalAud));
  return transferFeeCents;
}

/** Everything the customer pays in fees on this AUD amount. */
export function requestFeeAud(amountAud: number, config: FinanceConfig, kind?: ServiceKind | null): number {
  return amountAud > 0 ? totalFeeCents(cents(amountAud), cents(calcAppliedFee(amountAud, config)), kind) / 100 : 0;
}

/**
 * The AUD amount and fee behind a fixed Toman side. `netCents` is what the Toman is worth:
 * amount plus fee when the customer buys AUD, amount minus fee when they sell it.
 * Returns null when the amount falls across the transfer-fee threshold.
 */
export function amountFromNet(netCents: number, txType: CustomerRequestType, config: FinanceConfig, kind?: ServiceKind | null): { rawCents: number; feeCents: number } | null {
  // Prefer the fee-free candidate when both sides of the threshold are possible.
  for (const transferFee of [0, config.applied_fee]) {
    const net = (raw: number) => txType === "buy_aud" ? raw + totalFeeCents(raw, cents(transferFee), kind) : raw - totalFeeCents(raw, cents(transferFee), kind);
    // `net` never falls as the amount rises, so the smallest amount that reaches it is found by halving.
    let low = 0, high = netCents + cents(Math.max(transferFee, SERVICE_FEES.travelBooking.maxTotalAud, SERVICE_FEES.refund.maxAud));
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2);
      if (net(middle) >= netCents) high = middle; else low = middle + 1;
    }
    if (low <= 0) continue;
    // Rounding can leave no exact amount; the missing cent then comes off the fee, never onto it.
    const feeCents = txType === "buy_aud" ? netCents - low : low - netCents;
    if (feeCents < 0) continue;
    if (kind === "refund" || calcAppliedFee(low / 100, config) === transferFee) return { rawCents: low, feeCents };
  }
  return null;
}

/** The rule in the customer's words, beside the form field that brings it in. */
export function serviceFeeNote(kind: ServiceKind, locale: string): string {
  const n = (value: number) => formatLocalizedNumber(value, locale, { maximumFractionDigits: 2 });
  if (kind === "refund") {
    const rule = SERVICE_FEES.refund;
    return locale === "fa"
      ? `برای بازپرداخت، به‌جای کارمزد انتقال ${n(rule.percent)} درصد مبلغ و حداکثر ${n(rule.maxAud)} دلار استرالیا کارمزد می‌پردازید.`
      : `For a refund you pay ${n(rule.percent)}% of the amount, up to AUD ${n(rule.maxAud)}, instead of the transfer fee.`;
  }
  const rule = SERVICE_FEES.travelBooking;
  return locale === "fa"
    ? `برای پرداخت هزینهٔ هتل یا پرواز، ${n(rule.percent)} درصد مبلغ و حداکثر ${n(rule.maxAud)} دلار استرالیا کارمزد رزرو به کارمزد انتقال اضافه می‌شود. جمع این دو کارمزد از ${n(rule.maxTotalAud)} دلار بیشتر نمی‌شود.`
    : `Paying for a hotel or flight adds a booking fee of ${n(rule.percent)}% of the amount, up to AUD ${n(rule.maxAud)}, to the transfer fee. The two together are never more than AUD ${n(rule.maxTotalAud)}.`;
}
