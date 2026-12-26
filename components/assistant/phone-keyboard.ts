/*
 * The chat window on a phone while the keyboard comes and goes. Nothing above the question box
 * moves: only the window's lower edge, with the box, travels with the keyboard. The page behind
 * stays where it was, whatever is dragged.
 *
 * Left alone, a phone's browser pulls the whole page up to show the box it believes is under the
 * keyboard, and Safari decides that before any "focus" event. So a tap on the box is taken over:
 * the box is first put, unseen, in the place it will have above the keyboard, and only then given
 * the focus. A copy of it makes the way up with the keyboard, and the real one takes over there.
 */

/** Room left above the keyboard, as a part of the screen's height, until the real one is known. Rather too little: a box under the keyboard would be pulled up. */
const FIRST_GUESS = { upright: 0.42, sideways: 0.3 };
/** Less than this part of the window left in sight means a keyboard, not a browser bar. */
const KEYBOARD = 0.8;
/** The way up or down (Assistant.module.css), and how long an announced keyboard may take before the window believes the screen again. */
const GLIDE = 380;
const PATIENCE = 1000;
/** From the box to the keyboard. */
const GAP = 10;
const STORE = "zarman-keyboard";

/** The height the keyboard leaves, by the width of the screen; kept for the next visit. */
function remembered(width: number): number | null {
  try { return Number(localStorage.getItem(`${STORE}-${width}`)) || null; } catch { return null; }
}
function remember(width: number, visible: number) {
  try { localStorage.setItem(`${STORE}-${width}`, String(Math.round(visible))); } catch { /* private browsing */ }
}

type Parts = { panel: HTMLElement; log: HTMLElement; input: HTMLTextAreaElement };

/** Fits the window to the screen until the returned function is called. */
export function followKeyboard({ panel, log, input }: Parts): () => void {
  const viewport = window.visualViewport;
  const box = input.form;
  if (!viewport || !box) return () => {};
  const listeners = new AbortController();
  const { signal } = listeners;
  const pageTop = window.scrollY;
  let width = window.innerWidth;
  let full = Math.max(window.innerHeight, viewport.height);
  let awaited: "up" | "down" | null = null;
  let began = 0;
  let frame = 0;
  let copy: HTMLElement | null = null;

  const place = (visible: number | null) => {
    panel.toggleAttribute("data-keyboard", visible !== null);
    if (visible === null) panel.style.removeProperty("--visible");
    else panel.style.setProperty("--visible", `${Math.round(visible)}px`);
    if (copy && visible !== null) box.style.top = `${Math.round(visible) - GAP - box.offsetHeight}px`;
  };

  /** The copy has arrived: the box itself is shown in its place. */
  const land = () => {
    if (!copy) return;
    copy.remove();
    copy = null;
    box.removeAttribute("data-ahead");
    box.style.top = "";
    // Safari draws no cursor in a box it could not see; asking for it again brings it back.
    if (document.activeElement === input) input.setSelectionRange(input.selectionStart, input.selectionEnd);
  };

  /** Keeps the window on the part of the screen in sight, should the browser move it after all. */
  const hold = () => {
    const zoomed = viewport.scale > 1.05;
    if (!zoomed && Math.abs(window.scrollY - pageTop) > 1) window.scrollTo({ top: pageTop, behavior: "instant" });
    panel.style.setProperty("--slid", `${zoomed ? 0 : Math.max(0, viewport.offsetTop)}px`);
    return zoomed;
  };

  const fit = () => {
    if (window.innerWidth !== width) {
      width = window.innerWidth;
      full = window.innerHeight;
      panel.removeAttribute("data-glide");
    }
    full = Math.max(full, window.innerHeight);
    const up = !hold() && viewport.height < full * KEYBOARD;
    if (awaited && (awaited === "up") !== up) return;
    awaited = null;
    if (up) remember(width, viewport.height);
    place(up ? viewport.height : null);
  };

  const watch = () => {
    hold();
    const gone = performance.now() - began;
    if (gone < GLIDE + 40 || (awaited && gone < PATIENCE)) {
      frame = requestAnimationFrame(watch);
      return;
    }
    awaited = null; // with no keyboard, such as when a separate one is connected, back to what the screen says
    fit();
    land();
  };
  const expect = (what: "up" | "down") => {
    awaited = what;
    began = performance.now();
    panel.setAttribute("data-glide", "");
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(watch);
  };

  const rise = () => {
    const { width: a, height: b } = window.screen; // iPhones don't swap these when turned
    const guess = window.innerHeight > window.innerWidth ? Math.max(a, b) * FIRST_GUESS.upright : Math.min(a, b) * FIRST_GUESS.sideways;
    const visible = Math.min(remembered(width) ?? guess, full);
    copy = box.cloneNode(true) as HTMLElement;
    copy.inert = true;
    copy.setAttribute("aria-hidden", "true");
    copy.setAttribute("data-copy", "");
    copy.querySelector("textarea")!.value = input.value;
    box.after(copy);
    box.setAttribute("data-ahead", "");
    box.style.top = `${Math.round(visible) - GAP - box.offsetHeight}px`;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
    expect("up");
    place(visible);
  };

  let touched: { x: number; y: number; at: number } | null = null;
  input.addEventListener("touchstart", (event) => {
    const [finger] = event.touches;
    touched = event.touches.length === 1 ? { x: finger.clientX, y: finger.clientY, at: event.timeStamp } : null;
  }, { passive: true, signal });
  input.addEventListener("touchend", (event) => {
    const [finger] = event.changedTouches;
    const tap = touched && event.timeStamp - touched.at < 500 && Math.hypot(finger.clientX - touched.x, finger.clientY - touched.y) < 12;
    if (!tap || !event.cancelable || copy || document.activeElement === input) return;
    event.preventDefault();
    rise();
  }, { passive: false, signal });
  input.addEventListener("blur", () => {
    land();
    if (!panel.hasAttribute("data-keyboard")) return;
    expect("down");
    place(null);
  }, { signal });
  viewport.addEventListener("resize", fit, { signal });
  viewport.addEventListener("scroll", fit, { signal });
  fit();

  // A finger moves the answers, or a long question in its box, and nothing else.
  panel.addEventListener("touchmove", (event) => {
    if (event.touches.length > 1 || !event.cancelable) return;
    const target = event.target as Element;
    if (target === input && input.selectionStart !== input.selectionEnd) return; // choosing words
    const area = [log, input].find((part) => part.contains(target));
    if (!area || area.scrollHeight <= area.clientHeight + 1) event.preventDefault();
  }, { passive: false, signal });

  return () => {
    listeners.abort();
    cancelAnimationFrame(frame);
    land();
    panel.removeAttribute("data-glide");
    panel.style.removeProperty("--slid");
    place(null);
  };
}
