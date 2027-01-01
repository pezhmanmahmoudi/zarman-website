"use client";

import { PauseCircle } from "lucide-react";
import { useRoutePolicy } from "@/context/RoutePolicyContext";
import type { RoutePolicy } from "@/lib/requests/route-policy";
import { routeNotice, routeStatusLabel } from "@/lib/requests/route-copy";
import styles from "./RouteStatus.module.css";

type Tone = "light" | "dark";

/** Green "Open" or amber "Paused for now" with a dot. "solid" fills it for spots that must catch the eye. */
export function RoutePill({ active, locale, tone = "light", variant = "soft", className }: { active: boolean; locale: string; tone?: Tone; variant?: "soft" | "solid"; className?: string }) {
  return <span className={className ? `${styles.pill} ${className}` : styles.pill} data-active={active} data-tone={tone} data-variant={variant}>
    {routeStatusLabel(active, locale)}
  </span>;
}

/** In place of "Open" on a rate that is better than the day's rate for now. */
export function SpecialPill({ locale, className }: { locale: string; className?: string }) {
  return <span className={className ? `${styles.pill} ${className}` : styles.pill} data-variant="solid" data-active="special">
    {locale === "en" ? "Special rate" : "نرخ ویژه"}
  </span>;
}

/** Shown only while a route is closed: says which one, and what still works. */
export function RouteNoticeBanner({ locale, tone = "light", className, policy }: { locale: string; tone?: Tone; className?: string; policy?: RoutePolicy | null }) {
  const contextPolicy = useRoutePolicy();
  const notice = routeNotice(policy === undefined ? contextPolicy : policy, locale);
  if (!notice) return null;
  return <div role="status" dir={locale === "en" ? "ltr" : "rtl"} data-tone={tone} className={className ? `${styles.notice} ${className}` : styles.notice}>
    <PauseCircle size={18} strokeWidth={2} aria-hidden="true" />
    <span><strong>{notice.title}</strong>{notice.body}</span>
  </div>;
}
