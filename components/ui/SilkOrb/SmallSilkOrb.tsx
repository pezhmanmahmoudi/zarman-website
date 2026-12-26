"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { isSoftwareRenderer } from "@/components/ui/SilkWave/software-renderer";
import { buildSilkOrb } from "./silk-orb-shader";
import styles from "./SilkOrb.module.css";

/*
 * The chat's silk ball. There is one live ball on the page: its canvas moves from the corner
 * button into the chat window and back, so the silk never jumps and the graphics chip is set up
 * once. It lies over a still of the same picture (public/images/silk/orb-small.webp), which is
 * all that shows for reduced motion and in browsers without a graphics chip.
 */

const START = 43; // seconds into the motion: the moment the still picture shows
const FRAME = 30; // milliseconds between two pictures, at least
const GUST_EVERY = 7; // seconds between two gusts
const GUST_LASTS = 2.4;

/** How fast the silk streams, `age` seconds after the ball came to life. */
function pace(age: number, busy: boolean) {
  if (busy) return 5;
  const at = (age + GUST_EVERY - 1.2) % GUST_EVERY; // the first gust comes after 1.2 seconds
  return 1.9 + (at < GUST_LASTS ? 5.5 * Math.sin((at / GUST_LASTS) * Math.PI) ** 2 : 0);
}

function createLiveOrb() {
  const canvas = document.createElement("canvas");
  canvas.className = styles.canvas;
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl || isSoftwareRenderer(gl)) return null;
  let at = buildSilkOrb(gl, true);
  if (!at) return null;

  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let host: HTMLElement | null = null;
  let busy = false, frame = 0, last = 0, scrolled = -1e9;
  let time = START, age = 0, slow = 0;
  let sharpness = 2; // twice the screen's own dots, so the edge and the folds stay crisp at this size

  const draw = () => {
    if (!at) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(at.res, canvas.width, canvas.height);
    gl.uniform1f(at.time, time);
    // The ball sways a little too, so it looks round and not like a picture of silk.
    gl.uniform2f(at.look, 0.8 * Math.sin(age * 0.9), 0.6 * Math.sin(age * 0.63));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    canvas.dataset.ready = "true";
  };
  const fit = () => {
    const size = Math.max(1, Math.min(256, Math.round(canvas.clientWidth * (window.devicePixelRatio || 1) * sharpness)));
    if (canvas.width !== size) canvas.width = canvas.height = size;
  };
  const stop = () => { cancelAnimationFrame(frame); frame = 0; };
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    const gap = now - last;
    if (gap < FRAME) return;
    last = now;
    if (now - scrolled < 160) return; // the page's scrolling comes first
    slow = gap > 80 && gap < 400 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 24) {
      slow = 0;
      if (sharpness > 1) { sharpness = 1; fit(); } else { stop(); return; }
    }
    const dt = Math.min(gap / 1000, 0.05);
    age += dt;
    time += dt * pace(age, busy);
    draw();
  };
  const run = () => {
    stop();
    canvas.hidden = still.matches;
    if (!host || !at || still.matches) return;
    fit();
    draw();
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };

  window.addEventListener("scroll", () => { scrolled = performance.now(); }, { passive: true });
  still.addEventListener("change", run);
  canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); at = null; stop(); delete canvas.dataset.ready; });
  canvas.addEventListener("webglcontextrestored", () => { at = buildSilkOrb(gl, true); run(); });

  return {
    /** Puts the ball in this place; it leaves the place it was in. */
    moveTo(place: HTMLElement) { host = place; place.append(canvas); run(); },
    leave(place: HTMLElement) { if (host === place) { host = null; stop(); canvas.remove(); } },
    setBusy(next: boolean) { busy = next; },
  };
}

let live: ReturnType<typeof createLiveOrb> | undefined;

/** `active`: the live ball is here (of two places, the last one to ask has it). `busy`: the silk streams faster while an answer is written. */
export default function SmallSilkOrb({ active = true, busy = false }: { active?: boolean; busy?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const place = ref.current;
    if (!active || !place) return;
    if (live === undefined) live = createLiveOrb();
    live?.moveTo(place);
    return () => live?.leave(place);
  }, [active]);
  useEffect(() => {
    if (!active || !busy) return;
    live?.setBusy(true);
    return () => live?.setBusy(false);
  }, [active, busy]);
  return <span ref={ref} aria-hidden="true" />;
}
