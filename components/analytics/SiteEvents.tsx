"use client";

import { useEffect } from "react";
import { cleanLabel, contactChannel, pageGroup } from "@/lib/analytics/attribution";
import { captureAttribution, consumeSignupMarker, trackSiteEvent } from "@/lib/analytics/track";

/**
 * Mounted once in the locale layout: remembers where the visitor came from, reports a
 * Google sign-up that just finished, and counts taps on WhatsApp or Telegram links.
 */
export default function SiteEvents() {
  useEffect(() => {
    captureAttribution();

    const method = cleanLabel(consumeSignupMarker());
    if (method) trackSiteEvent("Signup", { method });

    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]");
      const channel = contactChannel(link?.getAttribute("href"));
      if (channel) trackSiteEvent("Contact click", { channel, page: pageGroup(location.pathname) });
    };
    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, []);

  return null;
}
