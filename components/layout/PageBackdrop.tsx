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
  // min-height: the global body is 100vh, which on iPhone is the height with the browser
  // bars hidden: taller than the visible screen, so short pages could scroll. Pages using
  // this backdrop size their own surface with dvh instead.
  return <style>{`html,html body{background-color:${color}!important;min-height:0!important}`}</style>;
}

/** Matching theme-color for browsers that still read it (Chrome, older Safari). */
// viewportFit "cover" lets the page run under Safari's floating toolbar (iOS 26) instead of
// stopping above it with a solid strip; these pages pad with env(safe-area-inset-*).
export function lightViewport(color: string): Viewport {
  return { themeColor: color, colorScheme: "light", viewportFit: "cover" };
}

/** Phone background of the login, sign-up and password pages: keep in step with --auth-bg in AuthShell.module.css. */
export const AUTH_BACKDROP = "#080b12";
/** Base colour of the customer dashboard surface. */
export const DASHBOARD_BACKDROP = "#f7f7fb";
