import "server-only";
import { unstable_cache } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import { getRatesSnapshot } from "@/lib/rates";
import { getFinanceConfig } from "@/lib/finance-config";
import { activeSpecials } from "@/lib/special-rate";
import { getRoutePolicy } from "@/lib/requests/route-policy-server";
import { DEFAULT_REQUEST_SETTINGS, normalizeRequestRoutes, publicRequestSettings } from "@/lib/requests/validation";
import { getFeeChangeNotice } from "@/lib/fee-change-notice";
import { SERVICE_FEES } from "@/lib/service-fees";
import { feeThresholdFor, type FinanceConfig } from "@/lib/pricing";
import type { PublicRequestSettings, RequestSettings } from "@/lib/requests/types";
import type { RoutePolicy } from "@/lib/requests/route-policy";
import type { RateSnapshot } from "@/lib/rates-types";

/** Only the public part of the transfer service settings; bank details never leave this function. */
async function fetchPublicRequestSettings(): Promise<PublicRequestSettings | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  try {
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await db.from("exchange_request_settings").select("settings").eq("id", true).single();
    if (error || !data?.settings) return null;
    const settings = { ...DEFAULT_REQUEST_SETTINGS, ...(data.settings as Partial<RequestSettings>) } as RequestSettings;
    settings.routes = normalizeRequestRoutes(settings.routes, settings.max_amount_aud);
    return publicRequestSettings(settings);
  } catch {
    return null;
  }
}

/** Saving the transfer service settings in the admin panel expires this at once, like the route policy. */
export const getPublicRequestSettings = unstable_cache(fetchPublicRequestSettings, ["assistant-request-settings-v1"], {
  tags: ["request-settings"],
  revalidate: 300,
});

export type LiveData = {
  rates: RateSnapshot["currentRates"];
  finance: FinanceConfig;
  routes: RoutePolicy | null;
  service: PublicRequestSettings | null;
};

export async function getLiveData(): Promise<LiveData> {
  const [snapshot, finance, routes, service] = await Promise.all([
    getRatesSnapshot(), getFinanceConfig(), getRoutePolicy(), getPublicRequestSettings(),
  ]);
  return { rates: snapshot.currentRates, finance, routes, service };
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const money = (value: number) => new Intl.NumberFormat("en-AU", { maximumFractionDigits: 2 }).format(value);

function hours(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const h = minutes / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} hour${h === 1 ? "" : "s"}`;
}

function sydneyNow(now: Date) {
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Sydney", weekday: "long", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { weekday: get("weekday"), date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), minute: get("minute") };
}

/** Weekday, Iranian and Gregorian date, and time in Tehran: visitors name dates in either calendar. */
function tehranNow(now: Date): string {
  const time = new Intl.DateTimeFormat("en-AU", { timeZone: "Asia/Tehran", weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  const date = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { timeZone: "Asia/Tehran", day: "numeric", month: "long", year: "numeric" }).format(now);
  return `${time} (${date})`;
}

/** When the published rates last changed, in the words a visitor can use. */
function rateTime(lastUpdated: string | null): string {
  const time = lastUpdated ? new Date(lastUpdated) : null;
  if (!time || Number.isNaN(time.getTime())) return "at an unknown time";
  const syd = sydneyNow(time);
  return `${syd.weekday} ${syd.date}, ${String(syd.hour).padStart(2, "0")}:${syd.minute} Sydney time`;
}

/** The next day the team works after today, looking two weeks ahead. */
function nextOpening(service: PublicRequestSettings, today: string): string | null {
  for (let ahead = 1; ahead <= 14; ahead += 1) {
    const day = new Date(Date.parse(`${today}T12:00:00Z`) + ahead * 86_400_000);
    const date = day.toISOString().slice(0, 10);
    if (service.business_days.includes(day.getUTCDay()) && !service.holidays.includes(date)) {
      return `${DAYS[day.getUTCDay()]} ${date} at ${service.opening_hour}:00 Sydney time`;
    }
  }
  return null;
}

/**
 * Today's numbers, written for the model. Everything here comes from the admin settings and the
 * rate table at the moment of the question, so the assistant never repeats a stale figure.
 */
export function describeLiveFacts(data: LiveData, page: { path: string; title?: string }, now = new Date()): string {
  const { rates, finance, routes, service } = data;
  const threshold = Number(feeThresholdFor(finance, "sell_aud"));
  const thresholdIranToAu = Number(feeThresholdFor(finance, "buy_aud"));
  const fee = Number(finance.applied_fee);
  const { travelBooking: travel, refund } = SERVICE_FEES;
  const specials = activeSpecials(rates, routes);
  const syd = sydneyNow(now);
  const lines: string[] = ["# Live facts (from Zarman's admin settings at the time of this question; they override any number in the knowledge base)"];

  lines.push(`- Now in Sydney: ${syd.weekday} ${syd.date}, ${String(syd.hour).padStart(2, "0")}:${syd.minute}. Now in Tehran: ${tehranNow(now)}.`);

  if (rates.buyAUD && rates.sellAUD) {
    lines.push(
      `- Published rates, last updated ${rateTime(rates.lastUpdated)}:`,
      `  - Australia to Iran (customer pays AUD, recipient gets toman): 1 AUD = ${money(rates.buyAUD)} toman. On the rate board this is «خرید دلار استرالیا» / "Buy AUD" (Zarman buys the dollars).`,
      `  - Iran to Australia (customer pays toman, recipient gets AUD): 1 AUD = ${money(rates.sellAUD)} toman. On the rate board this is «فروش دلار استرالیا» / "Sell AUD" (Zarman sells the dollars).`,
      ...([["sell_aud", "Australia to Iran"], ["buy_aud", "Iran to Australia"]] as const).filter(([way]) => specials[way] !== null).map(([way, name]) =>
        `  - Special rate right now for ${name}: 1 AUD = ${money(specials[way] as number)} toman, better for the customer than the day's rate above. Quote this one for that direction; the calculator and the transfer form already use it. It can end at any time, so give no end time. It does not add up with the loyalty benefit or a promo code: the customer gets whichever rate is better. It does not apply to refunds from an institution.`),
      "  - These are the public rates. The final rate is fixed in the dashboard quote before the customer confirms; rates can change during the day.",
    );
  } else {
    lines.push("- Published rates: not available right now. Send the visitor to the rate page or support; do not quote a rate.");
  }

  lines.push(
    threshold === thresholdIranToAu
      ? `- Transfer fee rule now: a transfer under ${money(threshold)} AUD pays a flat ${money(fee)} AUD fee; ${money(threshold)} AUD or more has no transfer fee. Australia to Iran: the fee comes off the AUD amount before conversion. Iran to Australia: the fee is added, so the customer pays toman for the AUD amount plus the fee.`
      : `- Transfer fee rule now, different for each direction: Australia to Iran, a transfer under ${money(threshold)} AUD pays a flat ${money(fee)} AUD fee and ${money(threshold)} AUD or more has none; the fee comes off the AUD amount before conversion. Iran to Australia, a transfer under ${money(thresholdIranToAu)} AUD pays the same ${money(fee)} AUD fee and ${money(thresholdIranToAu)} AUD or more has none; the fee is added, so the customer pays toman for the AUD amount plus the fee.`,
    `- That is the only fee, and it is the same for every ordinary payment: money to a person, tuition, visas, exams, professional registration, insurance and rent. Only two services have a fee of their own:`,
    `  - Booking a hotel or a flight: ${travel.percent} percent of the amount, at most ${travel.maxAud} AUD, on top of the transfer fee. Both together are never above ${travel.maxTotalAud} AUD.`,
    `  - Money an institution pays back for an earlier payment (tuition, accommodation, insurance): ${refund.percent} percent of the amount returned, at most ${refund.maxAud} AUD, in place of the transfer fee and taken from that amount. The rest is converted at the Australia to Iran rate at the time the customer submits the refund request, and that rate then stays fixed.`,
    `  - Never say or hint that any other payment may carry a separate, extra or service fee; where a page says «کارمزد احتمالی» or "any fees", it means these rules.`,
  );
  const notice = getFeeChangeNotice("en", now.getTime());
  if (notice) lines.push(`- Fee change announced on the website: ${notice.title}. ${notice.body} Mention it only when the visitor's amount would pay a different fee after the change, or when they ask about a later date; otherwise it can be one of the two next questions.`);

  lines.push(
    `- Loyalty (personalised rate): for every ${money(Number(finance.discount_step_volume))} AUD of approved transfers, a customer's rate improves by ${money(Number(finance.discount_percent_per_step) * 100)} percent of the gap between the buy and sell rates, up to ${money(Number(finance.max_discount_percent) * 100)} percent of that gap. The customer sees their own rate in the dashboard. Explain this simply; never promise a figure.`,
  );

  if (routes) {
    const route = (key: "sell_aud" | "buy_aud", name: string) => {
      const r = routes[key];
      const limit = r.min_aud > 0 ? `${money(r.min_aud)} to ${money(r.max_aud)} AUD per transfer` : `up to ${money(r.max_aud)} AUD per transfer`;
      return `  - ${name}: ${r.active ? "open for new requests" : "paused for new requests right now"}; ${limit}.`;
    };
    lines.push("- Transfer routes:", route("sell_aud", "Australia to Iran"), route("buy_aud", "Iran to Australia"),
      "  - For a larger amount, the visitor should contact support before submitting a request; never suggest splitting a transfer to stay under a limit.");
  } else {
    lines.push("- Route status and limits: not available right now; say the dashboard shows them.");
  }

  if (service) {
    const days = service.business_days.map((day) => DAYS[day]).join(", ");
    const today = new Date(`${syd.date}T12:00:00Z`).getUTCDay();
    const holiday = service.holidays.includes(syd.date);
    const workday = !holiday && service.business_days.includes(today);
    const open = workday && syd.hour >= service.opening_hour && syd.hour < service.closing_hour;
    const opens = open ? null : workday && syd.hour < service.opening_hour ? `today at ${service.opening_hour}:00 Sydney time` : nextOpening(service, syd.date);
    const coming = service.holidays.filter((day) => day >= syd.date).slice(0, 5);
    lines.push(
      `- Online requests: ${service.enabled ? "open" : "paused right now"}.`,
      `- Business hours (Sydney time): ${days}, ${service.opening_hour}:00 to ${service.closing_hour}:00.${coming.length ? ` Closed on: ${coming.join(", ")}.` : ""} Right now Zarman is ${open ? "within" : "outside"} business hours${opens ? `; it opens again ${opens}` : ""}. Requests can be submitted online at any time; processing times count business hours.`,
      `- Estimated processing time shown to customers: about ${hours(service.standard_minutes)} of business hours. Not a guarantee.`,
      `- A quote (پیش‌فاکتور) stays valid for ${hours(service.quote_minutes)}. After approval the customer has ${hours(service.funding_minutes)} to pay. Processing starts only once the money has actually arrived in Zarman's account (a bank receipt alone is not proof of cleared funds). Payments from an Australian account are usually quick, but a first payment or a bank's security check can take ${hours(service.australian_clearance_minutes)} or more. Toman payments, in and out, follow the Iranian banks' Paya and Satna cycles, banking hours and holidays.`,
      service.priority_enabled
        ? `- Priority service: available for an extra ${money(service.priority_fee_aud)} AUD, target about ${hours(service.priority_minutes)} of business hours.`
        : "- Priority (express) service: not offered right now.",
    );
  }

  if (/^\/(fa|en)\/dashboard(\/|$)/.test(page.path)) {
    lines.push("- The visitor is signed in and using their dashboard. You still cannot see their account, requests, balances or documents: for the status or details of one of their requests, tell them to open that request in their dashboard or message support.");
  }
  lines.push(`- The visitor is reading this page: ${page.path}${page.title ? ` («${page.title}»)` : ""}. Use it to understand short questions such as "how much does this cost?"`);
  return lines.join("\n");
}
