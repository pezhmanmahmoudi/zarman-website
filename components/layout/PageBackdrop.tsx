import type { Viewport } from "next";

/**
 * Paints <html> and <body> in a page's own background colour.
 *
 * The site-wide body is dark (#080B12) for the marketing footer. Mobile Safari
 * fills the status-bar area, the strip behind its floating toolbar and the
 * overscroll bounce with that body colour (iOS 26 Safari no longer reads
 * theme-color), so light pages showed solid black bars at the top and bottom.
 * Rendered inside a route's layout, this plain <style> is removed again when the
 * person leaves that route, so the other pages keep their own colour.
 */
export function PageBackdrop({ color }: { color: string }) {
  return <style>{`html,html body{background-color:${color}!important}`}</style>;
}

/** Matching theme-color for browsers that still read it (Chrome, older Safari). */
export function lightViewport(color: string): Viewport {
  return { themeColor: color, colorScheme: "light" };
}

/** Background of the login, sign-up and password pages (AuthShell). */
export const AUTH_BACKDROP = "#ffffff";
/** Base colour of the customer dashboard surface. */
export const DASHBOARD_BACKDROP = "#f7f7fb";
