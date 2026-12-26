import { isPhone } from "./phone";

/*
 * How the chat window opens: the orb leaves its corner and rises to its place in the window's
 * head, drawing a sheet of silk up behind it. The silk then lifts away over the top, and the
 * words come up from under its hem. Closing is the same way back, shorter.
 *
 * Every part is worked out from one clock, so the window's edge follows the orb exactly.
 * Marks in the window: data-motion="orb", "silk", and data-rise on each part that comes up.
 */

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };

const OPEN_MS = 1150;
const CLOSE_MS = 420;
const STEPS = 36;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const mix = (from: number, to: number, part: number) => from + (to - from) * part;
/** The part of the way done between two moments of the clock (0 to 1). */
const span = (t: number, from: number, to: number) => clamp((t - from) / (to - from));
/** Soft start, fast middle, long gentle stop; a higher power leaves sooner. */
const glide = (u: number, power = 4) => 1 - (1 - u) ** power * (1 + power * u);
const bump = (u: number) => Math.sin(Math.PI * clamp(u)) ** 2;

/** Keyframes for one part, read off the clock. */
const frames = (at: (t: number) => Keyframe): Keyframe[] => Array.from({ length: STEPS + 1 }, (_, i) => at(i / STEPS));

const inset = (top: number, right: number, bottom: number, left: number, round: number) =>
  `inset(${top.toFixed(1)}px ${right.toFixed(1)}px ${bottom.toFixed(1)}px ${left.toFixed(1)}px round ${round.toFixed(1)}px)`;

/** Where the orb sits when the window has no corner button to come from. */
function cornerOf(box: Box, rtl: boolean): Box {
  const size = 60, left = rtl ? box.right - size - 2 : box.left + 2, top = box.bottom - size - 2;
  return { left, top, right: left + size, bottom: top + size, width: size, height: size };
}

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let opened = false;

/** Plays the opening from the corner button's place. Returns what stops it. */
export function playOpening(panel: HTMLElement, button: Box | null): () => void {
  if (typeof panel.animate !== "function") return () => {};
  if (reduced()) {
    const fade = panel.animate([{ opacity: 0 }, { opacity: 1 }], 160);
    return () => fade.cancel();
  }
  const box = panel.getBoundingClientRect();
  const from = button ?? cornerOf(box, panel.dir === "rtl");
  const orb = panel.querySelector<HTMLElement>('[data-motion="orb"]');
  const silk = panel.querySelector<HTMLImageElement>('[data-motion="silk"]');
  const home = orb?.getBoundingClientRect();
  const phone = isPhone();
  // After the first time the visitor knows the way: the same movement, quicker.
  const duration = opened ? OPEN_MS * 0.72 : OPEN_MS;
  opened = true;

  const running: Animation[] = [];
  const play = (part: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions = {}) => {
    running.push(part.animate(keyframes, { duration, fill: "backwards", ...options }));
  };

  // The orb: a small dip, then up in one breath, a little past its place and back.
  const rise = (t: number) => glide(span(t, 0.05, 0.62), 4) + 0.022 * bump(span(t, 0.34, 0.72));
  const across = (t: number) => glide(span(t, 0.08, 0.6), 2);
  const grow = (t: number) => glide(span(t, 0.04, 0.5), 3);
  if (orb && home) {
    const dx = from.left + from.width / 2 - (home.left + home.width / 2);
    const dy = from.top + from.height / 2 - (home.top + home.height / 2);
    play(orb, frames((t) => {
      const size = mix(from.width / home.width, 1, glide(span(t, 0.2, 0.66), 2));
      const pull = 0.1 * bump(span(t, 0.05, 0.46)) - 0.07 * bump(span(t, 0, 0.12)) - 0.05 * bump(span(t, 0.46, 0.7));
      const dip = 5 * bump(span(t, 0, 0.14));
      return { transform: `translate(${(dx * (1 - across(t))).toFixed(1)}px, ${(dy * (1 - rise(t)) + dip).toFixed(1)}px) scale(${(size * (1 - pull)).toFixed(3)}, ${(size * (1 + pull)).toFixed(3)})` };
    }));
  }

  // The window: a circle under the orb that opens upwards and sideways, its top edge just above the orb.
  const edge = { top: from.top - box.top, right: box.right - from.right, bottom: box.bottom - from.bottom, left: from.left - box.left };
  play(panel, frames((t) => {
    const up = glide(span(t, 0.03, 0.56), 4), wide = grow(t);
    // Once it is whole, the edge moves out of the way of the window's shadow, which then comes in softly.
    if (up === 1 && wide === 1) return { clipPath: inset(-120, -120, -120, -120, phone ? 0 : 28) };
    return { clipPath: inset(mix(edge.top, 0, up), mix(edge.right, 0, wide), mix(edge.bottom, 0, wide), mix(edge.left, 0, wide), mix(from.width / 2, phone ? 0 : 28, wide)) };
  }));
  if (!phone) {
    const shadow = getComputedStyle(panel).boxShadow;
    const none = unlit(shadow);
    play(panel, [{ boxShadow: none, offset: 0 }, { boxShadow: none, offset: 0.58 }, { boxShadow: shadow, offset: 1 }]);
  }

  // The silk: fills the window as it comes up, then lifts off over the top.
  const covered = !!silk?.complete && silk.naturalWidth > 0;
  if (silk && covered) {
    silk.style.display = "block";
    play(silk, frames((t) => {
      const lift = glide(span(t, 0.26, 0.86), 2);
      return { transform: `translateY(${(mix(9 * (1 - glide(span(t, 0, 0.5), 2)), -106, lift)).toFixed(2)}%) scaleY(${(1 + 0.16 * bump(lift)).toFixed(3)})` };
    }), { fill: "both" });
    running[running.length - 1].onfinish = () => { silk.style.display = ""; };
  }

  // The silk in the window's corner stays behind when the sheet has gone.
  if (panel.hasAttribute("data-welcome")) {
    play(panel, [{ opacity: 0, transform: "translateY(-34px)" }, { opacity: 1, transform: "none" }], { pseudoElement: "::before", delay: duration * 0.56, duration: duration * 0.5, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
  }
  // The words follow the hem: the lowest come first.
  for (const part of panel.querySelectorAll("[data-rise]")) {
    const place = part.getBoundingClientRect();
    if (place.bottom < box.top || place.top > box.bottom) continue;
    const height = clamp((box.bottom - (place.top + place.height / 2)) / box.height);
    play(part, [{ opacity: 0, transform: "translateY(26px)" }, { opacity: 1, transform: "none" }], { delay: duration * ((covered ? 0.4 : 0.16) + 0.26 * height), duration: duration * 0.4, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
  }

  return () => {
    for (const animation of running) animation.cancel();
    if (silk) silk.style.display = "";
  };
}

/** The same shadow with no colour, to fade it in and out. */
const unlit = (shadow: string) => shadow.replace(/(rgba?|color|oklab)\([^)]*\)/g, "transparent");

/** The silk comes down over the window and is drawn back into the corner button; then `done` is called. Returns what stops it. */
export function playClosing(panel: HTMLElement, button: Box | null, done: () => void): () => void {
  if (typeof panel.animate !== "function" || reduced()) { done(); return () => {}; }
  const box = panel.getBoundingClientRect();
  const to = button ?? cornerOf(box, panel.dir === "rtl");
  const silk = panel.querySelector<HTMLImageElement>('[data-motion="silk"]');
  const round = isPhone() ? 0 : 28;
  const options = { duration: CLOSE_MS, fill: "forwards" } as const;
  const running = [...panel.querySelectorAll('[data-rise], [data-motion="orb"]')].map((part) => part.animate([{ opacity: 1 }, { opacity: 0 }], { ...options, duration: CLOSE_MS * 0.4 }));
  if (round) {
    const shadow = getComputedStyle(panel).boxShadow;
    running.push(panel.animate([{ boxShadow: shadow }, { boxShadow: unlit(shadow) }], { ...options, duration: CLOSE_MS * 0.16 }));
  }
  if (silk?.complete && silk.naturalWidth > 0) {
    silk.style.display = "block";
    running.push(silk.animate(frames((t) => ({ transform: `translateY(${(-106 * (1 - glide(span(t, 0, 0.62), 2))).toFixed(2)}%)` })), options));
  }
  const gather = panel.animate(frames((t) => {
    const u = glide(span(t, 0.16, 0.96), 2);
    if (u === 0) return { clipPath: inset(-120, -120, -120, -120, round), opacity: 1 }; // the shadow goes first
    return {
      clipPath: inset(mix(0, to.top - box.top, u), mix(0, box.right - to.right, u), mix(0, box.bottom - to.bottom, u), mix(0, to.left - box.left, u), mix(round, to.width / 2, u)),
      opacity: 1 - span(t, 0.84, 1),
    };
  }), options);
  gather.onfinish = done; // it holds its last picture until the window is hidden
  return () => {
    gather.onfinish = null;
    for (const animation of [gather, ...running]) animation.cancel();
    if (silk) silk.style.display = "";
  };
}
