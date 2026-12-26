"use client";

import { useEffect, useRef } from "react";
import { isSoftwareRenderer } from "@/components/ui/SilkWave/software-renderer";
import { buildSilkOrb, type Rgb } from "./silk-orb-shader";
import styles from "./SilkOrb.module.css";

/*
 * The services' glass ball with the silk moving inside it. It lies over a still of the same
 * picture (public/images/silk/orb.webp), which is what the page loads; the live ball starts
 * only when it is close to the screen, rests while it is off it, and is skipped for reduced
 * motion and for browsers without a graphics chip.
 */

const START = 34; // seconds into the motion: the moment the still picture shows

/** `tone` washes the ball in one colour and quickens it, while the service of that colour is being looked at. */
export default function SilkOrbCanvas({ tone }: { tone: Rgb | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const toneRef = useRef<Rgb | null>(null);
  useEffect(() => { toneRef.current = tone; }, [tone]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let gl: WebGL2RenderingContext | null = null;
    let at: ReturnType<typeof buildSilkOrb> = null;
    let tried = false, near = false, frame = 0, last = 0;
    let time = START, live = 0;
    let wash: Rgb = [79, 70, 229];
    const look = [0, 0], aim = [0, 0];
    let density = 2, slow = 0; // a phone or laptop that cannot keep up gets fewer pixels, then a still ball

    const fit = () => {
      const scale = Math.min(window.devicePixelRatio || 1, density);
      const size = Math.max(1, Math.round(canvas.clientWidth * scale));
      if (canvas.width !== size) canvas.width = canvas.height = size;
    };
    const draw = () => {
      if (!gl || !at) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(at.res, canvas.width, canvas.height);
      gl.uniform1f(at.time, time);
      gl.uniform1f(at.live, live);
      gl.uniform3f(at.tone, wash[0] / 255, wash[1] / 255, wash[2] / 255);
      gl.uniform2f(at.look, look[0], look[1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      canvas.dataset.ready = "true";
    };
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const gap = now - last;
      if (gap < 12) return; // 120 Hz screens draw every other refresh
      last = now;
      const dt = Math.min(gap / 1000, 0.05);
      slow = gap > 45 && gap < 400 ? slow + 1 : Math.max(0, slow - 1);
      if (slow > 24) {
        slow = 0;
        if (density > 1) { density = 1; fit(); } else { stop(); near = false; return; }
      }
      if (toneRef.current) {
        const to = toneRef.current, ease = Math.min(1, dt * (live < 0.05 ? 60 : 6));
        wash = [0, 1, 2].map((i) => wash[i] + (to[i] - wash[i]) * ease) as Rgb;
      }
      live += ((toneRef.current ? 1 : 0) - live) * Math.min(1, dt * 4.5);
      for (const i of [0, 1]) look[i] += (aim[i] - look[i]) * Math.min(1, dt * 3);
      time += dt * (1 + live * 0.9);
      draw();
    };
    const stop = () => { cancelAnimationFrame(frame); frame = 0; };
    const run = () => {
      stop();
      if (!near || still.matches) return;
      if (!tried) {
        tried = true;
        gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, powerPreference: "low-power" });
        at = gl && !isSoftwareRenderer(gl) ? buildSilkOrb(gl) : null;
        fit();
      }
      if (!at) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };

    const size = new ResizeObserver(() => { if (at) { fit(); draw(); } });
    size.observe(canvas);
    const seen = new IntersectionObserver(([entry]) => { near = entry.isIntersecting; run(); }, { rootMargin: "120px" });
    seen.observe(canvas);

    // The silk leans a little towards the pointer.
    const lean = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || !near) return;
      const box = canvas.getBoundingClientRect();
      aim[0] = Math.max(-1, Math.min(1, (e.clientX - box.left - box.width / 2) / 640));
      aim[1] = Math.max(-1, Math.min(1, (box.top + box.height / 2 - e.clientY) / 420));
    };
    const lost = (e: Event) => { e.preventDefault(); at = null; stop(); delete canvas.dataset.ready; };
    const restored = () => { at = gl && buildSilkOrb(gl); run(); };
    window.addEventListener("pointermove", lean, { passive: true });
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    still.addEventListener("change", run);
    return () => {
      stop();
      size.disconnect();
      seen.disconnect();
      window.removeEventListener("pointermove", lean);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      still.removeEventListener("change", run);
    };
  }, []);

  return <canvas ref={ref} className={styles.canvas} aria-hidden="true" />;
}
