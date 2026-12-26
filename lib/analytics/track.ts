"use client";

import { track } from "@vercel/analytics";
import {
  SIGNUP_COOKIE, SOURCE_COOKIE, SOURCE_MAX_AGE_SECONDS,
  attributionFromVisit, parseAttribution, readCookie, serializeAttribution,
  type Attribution,
} from "./attribution";

/** The custom events the site sends to Vercel Web Analytics (Analytics > Events). */
export type SiteEvent = "Signup" | "Transfer request" | "Contact click" | "Assistant question" | "Assistant feedback";
type EventProps = Record<string, string | number | boolean | null>;

function cookies(): string {
  try { return document.cookie; } catch { return ""; }
}

function writeCookie(name: string, value: string, maxAgeSeconds: number) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAgeSeconds}; Path=/; SameSite=Lax${secure}`;
}

/** Stores this visit's source if it came from outside; a direct visit keeps the stored one. */
export function captureAttribution() {
  try {
    const visit = attributionFromVisit(location.search, document.referrer);
    if (visit) writeCookie(SOURCE_COOKIE, serializeAttribution(visit), SOURCE_MAX_AGE_SECONDS);
  } catch { /* cookies blocked: events go out as direct */ }
}

export function currentAttribution(): Attribution {
  return parseAttribution(readCookie(cookies(), SOURCE_COOKIE)) ?? { source: "direct", campaign: null };
}

/** Sends a custom event with the visitor's source attached. Never throws. */
export function trackSiteEvent(name: SiteEvent, props: EventProps = {}) {
  try {
    const { source, campaign } = currentAttribution();
    track(name, { source, ...(campaign ? { campaign } : {}), ...props });
  } catch { /* analytics must never break the page */ }
}

/** The auth callback leaves a one-time cookie when a Google account was just created. */
export function consumeSignupMarker(): string | null {
  try {
    const method = readCookie(cookies(), SIGNUP_COOKIE);
    if (method) writeCookie(SIGNUP_COOKIE, "", 0);
    return method;
  } catch {
    return null;
  }
}
