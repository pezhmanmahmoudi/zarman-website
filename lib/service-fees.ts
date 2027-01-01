import { formatLocalizedNumber } from "@/lib/numbers";
import { calcAppliedFee, feeThresholdFor, type CustomerRequestType, type FinanceConfig } from "@/lib/pricing";

/**
 * Fees for services beyond an ordinary transfer (Pezhman, 26 Dec 2026).
 * - travelBooking: paying for a hotel or flight. Added to the transfer fee; both together never pass maxTotalAud.
 * - refund: money an institution returns for a payment Zarman made. Replaces the transfer fee.
 */
export const SERVICE_FEES = {
  travelBooking: { percent: 2, maxAud: 15, maxTotalAud: 20 },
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

/** Everything the customer pays in fees on this AUD amount, in this direction. */
export function requestFeeAud(amountAud: number, txType: CustomerRequestType, config: FinanceConfig, kind?: ServiceKind | null): number {
  return amountAud > 0 ? totalFeeCents(cents(amountAud), cents(calcAppliedFee(amountAud, config, txType)), kind) / 100 : 0;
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
    if (kind === "refund" || calcAppliedFee(low / 100, config, txType) === transferFee) return { rawCents: low, feeCents };
  }
  return null;
}

/** The rule in the customer's words, on the step where the amount is entered. */
export function serviceFeeNote(kind: ServiceKind, locale: string, config: FinanceConfig): string {
  const n = (value: number) => formatLocalizedNumber(value, locale, { maximumFractionDigits: 2 });
  if (kind === "refund") {
    const rule = SERVICE_FEES.refund;
    return locale === "fa"
      ? `کارمزد بازپرداخت ${n(rule.percent)} درصد مبلغ و حداکثر ${n(rule.maxAud)} دلار استرالیا است و از همان مبلغ کم می‌شود. مابقی مبلغ با نرخ خرید دلار در زمان ثبت درخواست به تومان تبدیل می‌شود و این نرخ تغییر نمی‌کند.`
      : `The refund fee is ${n(rule.percent)}% of the amount, up to AUD ${n(rule.maxAud)}, and is taken from the refund itself. The rest is converted at our AUD buying rate when you submit the request, and that rate does not change.`;
  }
  const rule = SERVICE_FEES.travelBooking;
  const booking = locale === "fa"
    ? `کارمزد رزرو ${n(rule.percent)} درصد مبلغ و حداکثر ${n(rule.maxAud)} دلار استرالیا است.`
    : `The booking fee is ${n(rule.percent)}% of the amount, up to AUD ${n(rule.maxAud)}.`;
  if (!(config.applied_fee > 0)) return booking;
  // A booking is paid in AUD, so it goes Iran to Australia.
  const threshold = feeThresholdFor(config, "buy_aud");
  return locale === "fa"
    ? `${booking} برای مبلغ‌های کمتر از ${n(threshold)} دلار کارمزد انتقال هم اضافه می‌شود، اما جمع کارمزدها از ${n(rule.maxTotalAud)} دلار بیشتر نمی‌شود.`
    : `${booking} Amounts under AUD ${n(threshold)} also have the transfer fee, but the total is never more than AUD ${n(rule.maxTotalAud)}.`;
}
