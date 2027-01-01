import { formatLocalizedNumber } from "@/lib/numbers";
import type { CustomerRequestType } from "@/lib/pricing";
import type { CurrentRates } from "@/lib/rates-types";
import type { RoutePolicy } from "@/lib/requests/route-policy";

/**
 * A special rate (Pezhman, 1 Jan 2027) is better than the day's rate for one direction until he
 * takes it off. It is stored in the day's own rate row, so a forgotten one ends by itself when
 * the next day's rates are saved.
 */
export type SpecialRates = Record<CustomerRequestType, number | null>;

const isBetter = (direction: CustomerRequestType, rate: number, than: number) => direction === "buy_aud" ? rate < than : rate > than;

/** The stored special rate where it counts now: the direction is open and it still beats the day's rate. */
export function activeSpecial(direction: CustomerRequestType, stored: unknown, daily: number | null, open = true): number | null {
  const rate = Number(stored);
  return open && daily && Number.isFinite(rate) && rate > 0 && isBetter(direction, rate, daily) ? rate : null;
}

export function activeSpecials(rates: CurrentRates, routes?: RoutePolicy | null): SpecialRates {
  return {
    buy_aud: activeSpecial("buy_aud", rates.specialSellAUD, rates.sellAUD, routes?.buy_aud.active),
    sell_aud: activeSpecial("sell_aud", rates.specialBuyAUD, rates.buyAUD, routes?.sell_aud.active),
  };
}

/** A special rate replaces the customer's own rate (loyalty and promo code) when it is better; the two never add up. */
export const beatsOwnRate = (direction: CustomerRequestType, special: number | null, own: number): special is number =>
  special !== null && isBetter(direction, special, own);

/** What a special rate is worth per dollar: paying less toman for it, or getting more. */
export function specialSaving(special: number, daily: number, locale: string): string {
  const amount = formatLocalizedNumber(Math.abs(daily - special), locale, { maximumFractionDigits: 0 });
  return locale === "en" ? `${amount} Toman ${special < daily ? "less" : "more"}` : `${amount} تومان ${special < daily ? "ارزان‌تر" : "بیشتر"}`;
}
