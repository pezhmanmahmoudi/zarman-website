/**
 * lib/trade-amount-check.ts
 *
 * Catches a mistyped Toman or AUD amount on a trade, such as a missing or extra
 * digit. On the live ledger (Jan 2027), 611 of 612 trades had a Toman amount
 * within 9% of AUD × rate, with or without the AUD fee; the one outlier was a
 * typo ten times too large. So a gap of more than 20% (and more than 25 AUD,
 * so fees on a small transfer never trip it) is treated as a typo.
 */

export const TRADE_AMOUNT_TOLERANCE = 0.2;
export const TRADE_AMOUNT_MIN_GAP_AUD = 25;

export type TradeAmountMismatch = {
  /** The Toman amount the rate expects: AUD × rate, with the fee added or not, whichever is closer. */
  expectedToman: number;
  /** Toman per AUD that the two amounts imply. */
  impliedRate: number;
};

/** Null when the amounts fit the rate (or cannot be checked); otherwise what the rate expects. */
export function tradeAmountMismatch(input: { aud: number; toman: number; rate: number; feeAUD?: number }): TradeAmountMismatch | null {
  const aud = Number(input.aud), toman = Number(input.toman), rate = Number(input.rate);
  const fee = Math.max(0, Number(input.feeAUD) || 0);
  if (![aud, toman, rate].every(value => Number.isFinite(value) && value > 0)) return null;
  const candidates = [aud, aud + fee, aud - fee].filter(value => value > 0).map(value => value * rate);
  const expectedToman = candidates.reduce((best, value) => Math.abs(value - toman) < Math.abs(best - toman) ? value : best);
  const gap = Math.abs(toman - expectedToman);
  if (gap <= expectedToman * TRADE_AMOUNT_TOLERANCE || gap / rate <= TRADE_AMOUNT_MIN_GAP_AUD) return null;
  return { expectedToman: Math.round(expectedToman), impliedRate: toman / aud };
}

/** The AUD and Toman sides of a request whose two amounts are in different currencies. */
export function requestTradeSides(funding: { amount: number; currency: string }, recipient: { amount: number; currency: string }): { aud: number; toman: number } | null {
  if (funding.currency === "IRT" && recipient.currency === "AUD") return { aud: recipient.amount, toman: funding.amount };
  if (funding.currency === "AUD" && recipient.currency === "IRT") return { aud: funding.amount, toman: recipient.amount };
  return null;
}
