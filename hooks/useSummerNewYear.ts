"use client";

import { useSyncExternalStore } from "react";
import { isSummerNewYear } from "@/lib/seasonal/summer-new-year";

const noSubscription = () => () => {};

// The browser's answer: its own clock, unless the address says otherwise.
function inBrowser(): boolean {
  const param = new URLSearchParams(window.location.search).get("summer");
  return param === null ? isSummerNewYear() : param !== "off";
}

/**
 * True while the summer New Year look is on (see lib/seasonal/summer-new-year.ts).
 *
 * `initial` is the server's answer (the home page is rebuilt every few minutes),
 * so the first paint already has the right colours. Once the page is running the
 * visitor's own clock has the last word, which only matters in the minutes around
 * the end date. `?summer` turns the look on outside the week (previews),
 * `?summer=off` turns it off.
 */
export function useSummerNewYear(initial: boolean): boolean {
  return useSyncExternalStore(noSubscription, inBrowser, () => initial);
}
