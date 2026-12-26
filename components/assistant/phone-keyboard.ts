/*
 * The chat window on a phone while the keyboard comes and goes. The top of the window never
 * moves: only its lower edge, with the question box, travels with the keyboard. The page behind
 * stays where it was, whatever is dragged.
 *
 * iPhones report the keyboard only once it is up, and slide the whole page to show the box.
 * So there the window leaves together with the keyboard, for the height it had last time, and
 * the page is kept from sliding. Other phones report it in time, and are simply followed.
 */

/** Room above the keyboard on an iPhone held upright, as a part of the screen, until the real one is known. */
const FIRST_GUESS = 0.46;
/** Less than this part of the window left in sight means a keyboard, not a browser bar. */
const KEYBOARD = 0.8;
/** How long an announced keyboard may take before the window believes the screen again. */
const PATIENCE = 900;

/** The height left by the keyboard, by the width of the screen. */
const known = new Map<number, number>();

type Parts = { panel: HTMLElement; log: HTMLElement; input: HTMLTextAreaElement };

/** Fits the window to the screen until the returned function is called. */
export function followKeyboard({ panel, log, input }: Parts): () => void {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  const apple = CSS.supports("-webkit-touch-callout", "none");
  const listeners = new AbortController();
  const { signal } = listeners;
  const pageTop = window.scrollY;
  let width = window.innerWidth;
  let full = Math.max(window.innerHeight, viewport.height);
  let awaited: "up" | "down" | null = null;
  let timer = 0;

  const place = (visible: number | null) => {
    panel.toggleAttribute("data-keyboard", visible !== null);
    if (visible === null) panel.style.removeProperty("--visible");
    else panel.style.setProperty("--visible", `${Math.round(visible)}px`);
  };

  const fit = () => {
    const zoomed = viewport.scale > 1.05;
    if (window.innerWidth !== width) {
      width = window.innerWidth;
      full = window.innerHeight;
    }
    full = Math.max(full, window.innerHeight);
    if (apple && !zoomed && Math.abs(window.scrollY - pageTop) > 1) window.scrollTo({ top: pageTop, behavior: "instant" });
    panel.style.setProperty("--slid", `${zoomed ? 0 : Math.max(0, viewport.offsetTop)}px`);
    const up = !zoomed && viewport.height < full * KEYBOARD;
    if (awaited && (awaited === "up") !== up) return;
    awaited = null;
    if (up) known.set(width, viewport.height);
    place(up ? viewport.height : null);
  };

  const expect = (what: "up" | "down") => {
    awaited = what;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      awaited = null;
      panel.removeAttribute("data-glide");
      fit(); // no keyboard came, such as with a separate one: back to what the screen says
    }, PATIENCE);
  };

  if (apple) {
    input.addEventListener("focus", () => {
      // Safari does not slide the page towards a box it cannot see at this moment.
      input.style.opacity = "0";
      window.setTimeout(() => { input.style.opacity = ""; });
      const upright = window.innerHeight > window.innerWidth;
      const visible = known.get(width) ?? (upright ? window.screen.height * FIRST_GUESS : null);
      if (visible === null || panel.hasAttribute("data-keyboard")) return;
      panel.setAttribute("data-glide", "");
      expect("up");
      place(Math.min(visible, full));
    }, { signal });
    input.addEventListener("blur", () => {
      if (!panel.hasAttribute("data-keyboard")) return;
      panel.setAttribute("data-glide", "");
      expect("down");
      place(null);
    }, { signal });
  }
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
    window.clearTimeout(timer);
    input.style.opacity = "";
    panel.removeAttribute("data-glide");
    panel.style.removeProperty("--slid");
    place(null);
  };
}
