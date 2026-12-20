import type { TransferRoute } from "./types";
import type { RoutePolicy, RouteState } from "./route-policy";
import { formatRouteAud, transferRouteName } from "./validation";

/** Customer wording for route status and limits, shared by every page that shows them. */
export function routeStatusLabel(active: boolean, locale: string): string {
  if (locale === "fa") return active ? "فعال" : "موقتاً غیرفعال";
  return active ? "Open" : "Paused for now";
}

/** "Up to AUD 50,000 per transfer", or "AUD 100 to 50,000 per transfer" when a minimum is set. */
export function routeLimitText(state: RouteState, locale: string): string {
  const max = formatRouteAud(state.max_aud, locale), min = formatRouteAud(state.min_aud, locale);
  if (locale === "fa") return state.min_aud > 0
    ? `از ${min} تا ${max} دلار استرالیا در هر انتقال`
    : `تا ${max} دلار استرالیا در هر انتقال`;
  return state.min_aud > 0 ? `AUD ${min} to ${max} per transfer` : `Up to AUD ${max} per transfer`;
}

export type RouteNoticeText = { title: string; body: string; short: string };

/** Null while both routes are open; otherwise what is closed and what still works. */
export function routeNotice(policy: RoutePolicy | null | undefined, locale: string): RouteNoticeText | null {
  if (!policy) return null;
  const fa = locale === "fa";
  const closed = (["sell_aud", "buy_aud"] as TransferRoute[]).filter(route => !policy[route].active);
  if (!closed.length) return null;
  if (closed.length === 2) return fa
    ? { title: "ثبت انتقال جدید موقتاً متوقف است", body: "هر دو مسیر انتقال در حال حاضر بسته است. لطفاً بعداً دوباره سر بزنید یا با پشتیبانی تماس بگیرید.", short: "ثبت انتقال جدید در هر دو مسیر موقتاً متوقف است." }
    : { title: "New transfers are paused for now", body: "Both transfer routes are closed at the moment. Please check back later or contact support.", short: "New transfers are paused on both routes for now." };
  const off = closed[0], on: TransferRoute = off === "sell_aud" ? "buy_aud" : "sell_aud";
  const offName = transferRouteName(off, locale), onName = transferRouteName(on, locale);
  return fa
    ? { title: `انتقال از ${offName} موقتاً غیرفعال است`, body: `در حال حاضر فقط انتقال از ${onName} انجام می‌شود (${routeLimitText(policy[on], locale)}).`, short: `انتقال از ${offName} موقتاً غیرفعال است؛ مسیر ${onName} فعال است.` }
    : { title: `${offName} transfers are paused for now`, body: `Right now only ${onName} transfers are open (${routeLimitText(policy[on], locale).replace(/^Up/, "up")}).`, short: `${offName} transfers are paused; ${onName} is open.` };
}
