/** Is the page scrolling right now? Cards moving under a still mouse fire pointer events, so
 *  pointer lighting and hover animations wait until the scroll ends. One shared listener. */
const IDLE_MS = 160;
const starts = new Set<() => void>();
let scrolling = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function onScroll() {
  if (!scrolling) {
    scrolling = true;
    starts.forEach(start => start());
  }
  clearTimeout(timer);
  timer = setTimeout(() => { scrolling = false; }, IDLE_MS);
}

export const isPageScrolling = () => scrolling;

/** Calls `onStart` when a scroll begins; returns the clean-up. */
export function watchPageScroll(onStart: () => void) {
  if (!starts.size) window.addEventListener("scroll", onScroll, { passive: true, capture: true });
  starts.add(onStart);
  return () => {
    starts.delete(onStart);
    if (starts.size) return;
    window.removeEventListener("scroll", onScroll, { capture: true });
    clearTimeout(timer);
    scrolling = false;
  };
}
