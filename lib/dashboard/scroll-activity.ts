/** Is the page scrolling right now? Cards moving under a still mouse fire pointer events, so
 *  hover animations wait until the scroll ends. One listener, shared by every card. */
const IDLE_MS = 160;
let watchers = 0;
let scrolling = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function onScroll() {
  scrolling = true;
  clearTimeout(timer);
  timer = setTimeout(() => { scrolling = false; }, IDLE_MS);
}

export const isPageScrolling = () => scrolling;

/** Listens while at least one card needs it; returns the clean-up. */
export function watchPageScroll() {
  if (watchers++ === 0) window.addEventListener("scroll", onScroll, { passive: true, capture: true });
  return () => {
    if (--watchers > 0) return;
    window.removeEventListener("scroll", onScroll, { capture: true });
    clearTimeout(timer);
    scrolling = false;
  };
}
