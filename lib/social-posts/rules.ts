import type { ChannelDirection, ChannelRates } from "./images";

/** When the date sticker goes out, Sydney time. Rates saved earlier that day wait for it. */
export const STICKER_HOUR = 9;
/** Late or repeated calls may still post the sticker until this hour; after that the day is skipped. */
export const STICKER_LATEST_HOUR = 12;
/** A bigger one-day move than this is probably a typing mistake (the largest real one in late 2026 was 4.5%). */
export const MAX_DAILY_MOVE = 0.06;

export function sydneyClock(now: Date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

export function previousDay(date: string) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

export type DayRates = ChannelRates & {
  /** The last saved rates before today, however old, for spotting typing mistakes. */
  last: Record<ChannelDirection, number> | null;
};

/** Identifies exactly what a rate post shows, to spot changes and to tie an approval to the numbers seen. */
export const ratesKey = ({ ir_au, au_ir }: ChannelRates) =>
  [ir_au.rate, ir_au.open ? "on" : "off", au_ir.rate, au_ir.open ? "on" : "off"].join("/");

const toman = (value: number) => value.toLocaleString("en-AU");

/** Why the day's rates must not go out without a second look, or null. */
export function rateWarning({ ir_au, au_ir, last }: DayRates): string | null {
  if (ir_au.rate <= au_ir.rate) return `The sell rate (${toman(ir_au.rate)}) is not higher than the buy rate (${toman(au_ir.rate)}).`;
  for (const [name, direction, rate] of [["sell", "ir_au", ir_au.rate], ["buy", "au_ir", au_ir.rate]] as const) {
    const before = last?.[direction];
    if (before && Math.abs(rate / before - 1) > MAX_DAILY_MOVE) {
      return `The ${name} rate moved ${(Math.abs(rate / before - 1) * 100).toFixed(1)}% from the last one (${toman(before)} to ${toman(rate)}).`;
    }
  }
  return null;
}

/** Why a special rate cannot be announced, or null. */
export function specialError(direction: ChannelDirection, rate: number, rates: ChannelRates): string | null {
  const { rate: daily, open } = rates[direction];
  if (!Number.isInteger(rate) || rate <= 0) return "Enter the special rate in Toman.";
  if (!open) return "This direction is switched off for customers. Turn it on before announcing a special rate.";
  if (direction === "ir_au" ? rate >= daily : rate <= daily) {
    return `A special rate must be ${direction === "ir_au" ? "lower" : "higher"} than the day's rate (${toman(daily)}).`;
  }
  if (Math.abs(rate / daily - 1) > MAX_DAILY_MOVE) return `That is more than ${MAX_DAILY_MOVE * 100}% away from the day's rate (${toman(daily)}). Check the number.`;
  return null;
}
