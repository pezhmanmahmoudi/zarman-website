"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/**
 * True while the visitor is looking at one card in particular: under the pointer (or
 * holding keyboard focus) on a computer, and in the middle of the screen on touch
 * devices, which have no hover. Cards use it to play their small change of state.
 */
export function useLive<T extends HTMLElement>(ref: RefObject<T | null>) {
  const [live, setLive] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(hover: hover)").matches) {
      const on = () => setLive(true);
      const off = () => setLive(false);
      el.addEventListener("pointerenter", on);
      el.addEventListener("pointerleave", off);
      el.addEventListener("focusin", on);
      el.addEventListener("focusout", off);
      return () => {
        el.removeEventListener("pointerenter", on);
        el.removeEventListener("pointerleave", off);
        el.removeEventListener("focusin", on);
        el.removeEventListener("focusout", off);
      };
    }
    const io = new IntersectionObserver(([entry]) => setLive(entry.isIntersecting), { rootMargin: "-38% 0px -38% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);

  return live;
}

/** Whether an element is on screen, for pausing motion nobody can see. */
export function useOnScreen<T extends HTMLElement>(ref: RefObject<T | null>, rootMargin = "0px") {
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting), { rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, rootMargin]);
  return onScreen;
}

/** Glides from the value on screen to a new target, for amounts that change on hover. */
export function useGlide(target: number, duration = 520) {
  const [value, setValue] = useState(target);
  const shown = useRef(target);
  const set = useCallback((v: number) => { shown.current = v; setValue(v); }, []);
  useEffect(() => {
    const from = shown.current;
    if (from === target) return;
    const quick = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let start = 0;
    let frame = requestAnimationFrame(function step(now) {
      start ||= now;
      const t = quick ? 1 : Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      set(t === 1 ? target : from + (target - from) * eased);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, duration, set]);
  return value;
}
