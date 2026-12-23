/**
 * Where a visitor came from, kept so that a sign-up or transfer request days later can be
 * credited to the channel that brought them (Telegram, Instagram, Google...).
 *
 * Vercel Web Analytics forgets a visitor after one day and its UTM panel needs a paid
 * add-on, so the site keeps the last outside source itself in a small first-party cookie
 * and sends it as a property on its own events. Only a channel label is stored, never
 * anything about the person.
 *
 * Pure functions only: no imports, so the tests can run this file on its own.
 */

/** Last outside source: "<source>|<campaign>", for example "telegram|fee-2027". */
export const SOURCE_COOKIE = "zx_src";
/** Set by the auth callback for one redirect when an account has just been created. */
export const SIGNUP_COOKIE = "zx_signup";
export const SOURCE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
/** An account created this recently, when its first session starts, counts as a new sign-up. */
export const FRESH_SIGNUP_MS = 10 * 60 * 1000;

export type Attribution = { source: string; campaign: string | null };

/** Lower-case letters, digits, dot, dash and underscore; at most 40 characters. */
export function cleanLabel(value: string | null | undefined): string | null {
  const cleaned = (value ?? "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  return cleaned || null;
}

// Hosts that are part of signing in or of the site itself, never a marketing source.
const IGNORED_HOSTS = [/(^|\.)zarman\.com\.au$/, /\.vercel\.app$/, /(^|\.)vercel\.com$/, /^accounts\.google\./, /^accounts\.youtube\.com$/, /\.supabase\.co$/];

// Checked in order: Gmail and the AI assistants on google.com come before Google search.
const SOURCE_RULES: Array<[RegExp, string]> = [
  [/(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai|copilot\.microsoft\.com|gemini\.google\.com)$/, "ai"],
  [/^com\.google\.android\.gm$|(^|\.)(mail\.google\.com|outlook\.live\.com)$/, "email"],
  [/(^|\.)google\.[a-z.]+$/, "google"],
  [/(^|\.)bing\.com$/, "bing"],
  [/(^|\.)(yahoo\.com|duckduckgo\.com|ecosia\.org|yandex\.[a-z]+|baidu\.com)$/, "search_other"],
  [/(^|\.)instagram\.com$|^com\.instagram\.android$/, "instagram"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$|^com\.facebook\.(katana|orca)$/, "facebook"],
  [/(^|\.)(t\.me|telegram\.me|telegram\.org)$|^org\.telegram\.messenger$|^org\.thunderdog\.challegram$/, "telegram"],
  [/(^|\.)(whatsapp\.com|wa\.me|wl\.co)$|^com\.whatsapp(\.w4b)?$/, "whatsapp"],
];

/**
 * The channel a referrer belongs to. null when it is the site itself or part of sign-in.
 * Android apps send "android-app://<package>/" as the referrer; the package is the host.
 */
export function sourceFromReferrer(referrer: string | null | undefined): string | null {
  if (!referrer) return null;
  let host: string;
  try { host = new URL(referrer).hostname.toLowerCase(); } catch { return null; }
  if (!host || IGNORED_HOSTS.some((rule) => rule.test(host))) return null;
  const rule = SOURCE_RULES.find(([pattern]) => pattern.test(host));
  return rule ? rule[1] : "referral";
}

/**
 * The source of this visit, or null when it is direct or internal (then the stored one
 * stays). A utm_source in the link wins over the referrer.
 */
export function attributionFromVisit(search: string, referrer: string | null | undefined): Attribution | null {
  const params = new URLSearchParams(search);
  const utmSource = cleanLabel(params.get("utm_source"));
  if (utmSource) return { source: utmSource, campaign: cleanLabel(params.get("utm_campaign")) ?? cleanLabel(params.get("utm_medium")) };
  const source = sourceFromReferrer(referrer);
  return source ? { source, campaign: null } : null;
}

export function serializeAttribution(value: Attribution): string {
  return value.campaign ? `${value.source}|${value.campaign}` : value.source;
}

export function parseAttribution(raw: string | null | undefined): Attribution | null {
  if (!raw) return null;
  const [source, campaign] = raw.split("|");
  const cleanSource = cleanLabel(source);
  return cleanSource ? { source: cleanSource, campaign: cleanLabel(campaign) } : null;
}

/** Reads one cookie from a document.cookie style string. */
export function readCookie(cookieHeader: string, name: string): string | null {
  for (const part of cookieHeader.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) {
      try { return decodeURIComponent(rest.join("=")); } catch { return null; }
    }
  }
  return null;
}

/** "whatsapp" or "telegram" for a contact link, null for anything else (including bot start links). */
export function contactChannel(href: string | null | undefined): "whatsapp" | "telegram" | null {
  if (!href) return null;
  let url: URL;
  try { url = new URL(href); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (host === "wa.me" || host === "api.whatsapp.com" || host === "whatsapp.com" || host.endsWith(".whatsapp.com")) return "whatsapp";
  if ((host === "t.me" || host === "telegram.me") && !url.searchParams.has("start")) return "telegram";
  return null;
}

/** A page path without request ids, so pages group together in the dashboard. */
export function pageGroup(pathname: string): string {
  return pathname.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id").slice(0, 120);
}

/** Whether a session that is starting now belongs to an account created moments ago. */
export function isFreshSignup(createdAt: string | null | undefined, now: number): boolean {
  const created = createdAt ? Date.parse(createdAt) : NaN;
  return Number.isFinite(created) && now - created >= -60_000 && now - created <= FRESH_SIGNUP_MS;
}
