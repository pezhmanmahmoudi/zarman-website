"use client";

import { useEffect, useRef } from "react";
import { isSoftwareRenderer } from "@/components/ui/SilkWave/software-renderer";
import styles from "./SilkOrbCanvas.module.css";

/*
 * A glass ball with the site's silk moving inside it.
 *
 * One small WebGL2 canvas, one triangle, no libraries. Four satin ribbons are wrapped
 * around a sphere, shaded as cloth, then seen through a shell of clear glass. It lies
 * over a still of the same picture (public/images/silk/orb.webp, orb-small.webp), which
 * is what the page loads; the live ball starts only when it is close to the screen, rests
 * while it is off it, and is skipped for reduced motion and for browsers without a graphics chip.
 */

export type Rgb = [number, number, number];

const START = 34; // seconds into the motion: the moment the still picture shows

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uTone;   // colour of the service being looked at
uniform float uLive;  // 0 = the silk's own colours, 1 = that service's colour
uniform vec2 uLook;   // where the pointer is, -1 to 1

const vec3 CYAN = vec3(0.024, 0.714, 0.831);
const vec3 INDIGO = vec3(0.310, 0.275, 0.898);
const vec3 FUCHSIA = vec3(0.753, 0.149, 0.827);
const vec3 ROSE = vec3(0.992, 0.643, 0.686);
const vec3 LIGHT = vec3(-0.477, 0.649, 0.592);
const float CORE = 0.94; // the silk's radius inside the glass

float h1(float n) { return fract(sin(n * 127.1 + 31.7) * 43758.5453); }
float vn(float x) {
  float i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(h1(i), h1(i + 1.0), f);
}
// Strands finer than two or three screen pixels would only shimmer: fade them out.
float strand(float x, float freq, float offset, float perPixel) {
  return mix(vn(x * freq + offset), 0.5, smoothstep(0.26, 0.50, freq * perPixel));
}
vec3 palette(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 one = t < 0.5 ? mix(uTone * uTone * vec3(0.86, 0.80, 0.96), uTone, t * 2.0)
                     : mix(uTone, mix(uTone, vec3(1.0), 0.62), t * 2.0 - 1.0);
  float s = t * 2.9999, f = fract(s);
  f = f * f * (3.0 - 2.0 * f);
  vec3 all = s < 1.0 ? mix(CYAN, INDIGO, f) : s < 2.0 ? mix(INDIGO, FUCHSIA, f) : mix(FUCHSIA, ROSE, f);
  return mix(all, one, uLive * 0.86);
}
mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

// One satin ribbon; returns premultiplied colour.
vec4 ribbon(vec2 p, float ph, float width, float c0, float c1, float px) {
  float y = p.x, T = uTime;
  float mid = 0.26 * sin(y * 1.6 + ph * 0.8 + T * 0.30) + 0.08 * sin(y * 3.4 - ph * 1.3 - T * 0.41);
  float w = width * (0.62 + 0.38 * sin(y * 1.5 + ph * 2.1 - T * 0.27)) + 0.02;
  float t = (p.y - mid) / w * 0.5 + 0.5;
  if (t < 0.0 || t > 1.0) return vec4(0.0);

  float u = t + 0.03 * sin(y * 5.0 + ph + T * 0.4), cpp = px / (2.0 * w);
  float s = 0.50 * strand(u, 26.0, ph * 9.0, cpp) + 0.32 * strand(u, 64.0, ph * 3.0, cpp) + 0.18 * strand(u, 140.0, ph * 5.0, cpp);
  float fold = 0.5 + 0.5 * cos(t * 6.6 + ph + y * 2.2 - T * 0.5);

  vec3 col = palette(mix(c0, c1, t) + 0.10 * sin(y * 1.4 + ph - T * 0.2) + 0.05 * (s - 0.5));
  col *= 1.0 + 0.55 * (s - 0.5);
  col = mix(col, col * col, 0.35 * (1.0 - fold));
  col = mix(col, vec3(1.0), 0.42 * pow(fold, 5.0) + 0.25 * pow(s, 6.0));
  float edge = 0.012 / w;
  col = mix(col, vec3(1.0), 0.7 * exp(-0.6 * t / edge)); // the lit edge of the cloth
  float a = 0.97 * smoothstep(0.0, edge, t) * (1.0 - smoothstep(0.65, 1.0, t));
  return vec4(col * a, a);
}

void main() {
  vec2 p = (gl_FragCoord.xy * 2.0 - uRes) / uRes * 1.01;
  float R = length(p), px = 2.02 / uRes.x;
  if (R > 1.0 + px) { o = vec4(0.0); return; }
  vec2 dir = p / max(R, 1e-4);

  // The glass shell bends the silk back on itself at the outline.
  float r = R < CORE ? R / CORE : max(0.0, 1.0 - (R / CORE - 1.0) * 4.2);
  float z = sqrt(max(0.0, 1.0 - r * r));
  vec2 w = dir * asin(r) * 0.86 + uLook * 0.10 * z;
  float wrap = px * 0.95 / max(z, 0.12);

  vec3 col = mix(palette(dot(w, vec2(0.34, -0.38)) + 0.44 + 0.06 * sin(w.x * 2.4 - w.y * 1.8 + uTime * 0.23)), vec3(1.0), 0.22);
  for (int i = 0; i < 4; i++) {
    float k = float(i) / 3.0;
    vec2 u = turn(-0.66 + 0.10 * sin(uTime * 0.13 + k * 2.4)) * w + vec2(0.0, 0.62 - 1.24 * k) + uLook * (k - 0.3) * 0.12;
    vec4 cloth = ribbon(u, 0.9 + k * 3.1, mix(0.62, 0.46, k), 0.60 * k, mix(0.44, 1.0, k), wrap);
    col = cloth.rgb + col * (1.0 - cloth.a);
  }

  // Round it: deeper away from the light, softer towards it.
  float lit = dot(vec3(dir * r, z), LIGHT);
  col = mix(col * col * mix(vec3(0.62, 0.52, 0.88), vec3(0.82), uLive), col, smoothstep(-0.75, 0.42, lit));
  col = mix(col, vec3(1.0), 0.42 * pow(smoothstep(0.25, 1.0, lit), 2.0));
  col = mix(col, col * col, 0.25 * (1.0 - uLive));

  // The glass: a pale shell, one bright line inside its edge, a tinted outline.
  vec3 n = vec3(p, sqrt(max(0.0, 1.0 - R * R)));
  float top = smoothstep(-0.5, 0.9, dot(n, LIGHT));
  vec3 shade = mix(vec3(0.62, 0.58, 0.98), uTone, uLive * 0.5);
  col = mix(col, mix(shade, vec3(0.97, 0.97, 1.0), top), 0.50 * smoothstep(CORE - 0.015, CORE + 0.03, R));
  col = mix(col, vec3(1.0), exp(-pow((R - 0.972) / 0.013, 2.0)) * mix(0.25, 0.95, top));
  col = mix(col, mix(vec3(0.42, 0.36, 0.93), uTone, uLive), smoothstep(0.982, 1.0, R) * 0.42);

  // Reflections: a soft window above, a warm bounce below.
  float window = smoothstep(0.50, 0.98, dot(n, vec3(-0.425, 0.810, 0.405)));
  window *= smoothstep(0.02, 0.10, CORE - 0.02 - R) * smoothstep(0.55, 0.80, length(p - vec2(0.20, -0.38)));
  col = mix(col, vec3(1.0), 0.50 * window);
  float bounce = exp(-pow((R - 0.90) / 0.045, 2.0)) * pow(smoothstep(0.15, 1.0, dot(dir, vec2(0.423, -0.906))), 2.2);
  col = mix(col, vec3(1.0, 0.93, 0.97), 0.8 * bounce);

  float a = 1.0 - smoothstep(1.0 - px, 1.0 + px, R);
  o = vec4(col * a, a);
}`;

const VERTEX_SHADER = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`;

function build(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, FRAGMENT_SHADER]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, "a");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const place = (name: string) => gl.getUniformLocation(program, name);
  return { res: place("uRes"), time: place("uTime"), tone: place("uTone"), live: place("uLive"), look: place("uLook") };
}

type SilkOrbCanvasProps = {
  /** Washes the ball in one colour and quickens it, while the service of that colour is being looked at. */
  tone?: Rgb | null;
  /**
   * The chat button's ball: the silk streams faster, with a gust now and then, so the motion
   * reads at thumbnail size. It draws 30 times a second and holds still while the page scrolls.
   */
  small?: boolean;
  /** The small ball streams steadily while an answer is being written. */
  busy?: boolean;
};

const GUST_EVERY = 7; // seconds between two gusts in the small ball
const GUST_LASTS = 2.4;

/** How fast the small ball's silk streams, `age` seconds after it came to life. */
function smallPace(age: number, busy: boolean) {
  if (busy) return 5;
  const at = (age + GUST_EVERY - 1.2) % GUST_EVERY; // the first gust comes after 1.2 seconds
  return 1.9 + (at < GUST_LASTS ? 5.5 * Math.sin((at / GUST_LASTS) * Math.PI) ** 2 : 0);
}

export default function SilkOrbCanvas({ tone = null, small = false, busy = false }: SilkOrbCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const toneRef = useRef<Rgb | null>(null);
  const busyRef = useRef(busy);
  useEffect(() => { toneRef.current = tone; }, [tone]);
  useEffect(() => { busyRef.current = busy; }, [busy]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let gl: WebGL2RenderingContext | null = null;
    let at: ReturnType<typeof build> = null;
    let tried = false, near = false, frame = 0, last = 0;
    let time = START, live = 0;
    let wash: Rgb = [79, 70, 229];
    const look = [0, 0], aim = [0, 0];
    let age = 0, scrolled = -1e9;
    const shortest = small ? 30 : 12, late = small ? 80 : 45; // milliseconds between two pictures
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
      if (gap < shortest) return; // 120 Hz screens draw every other refresh
      last = now;
      if (small && now - scrolled < 160) return;
      const dt = Math.min(gap / 1000, 0.05);
      slow = gap > late && gap < 400 ? slow + 1 : Math.max(0, slow - 1);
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
      if (small) {
        // The ball also sways a little, so it looks round and not like a picture of silk.
        age += dt;
        aim[0] = 0.9 * Math.sin(age * 0.9);
        aim[1] = 0.7 * Math.sin(age * 0.63 + 1);
        time += dt * smallPace(age, busyRef.current);
      } else {
        time += dt * (1 + live * 0.9);
      }
      draw();
    };
    const stop = () => { cancelAnimationFrame(frame); frame = 0; };
    const run = () => {
      stop();
      if (!near || still.matches) return;
      if (!tried) {
        tried = true;
        gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, powerPreference: "low-power" });
        at = gl && !isSoftwareRenderer(gl) ? build(gl) : null;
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
    const restored = () => { at = gl && build(gl); run(); };
    const onScroll = () => { scrolled = performance.now(); };
    if (small) window.addEventListener("scroll", onScroll, { passive: true });
    else window.addEventListener("pointermove", lean, { passive: true });
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    still.addEventListener("change", run);
    return () => {
      stop();
      size.disconnect();
      seen.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", lean);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      still.removeEventListener("change", run);
      // The chat button comes and goes: hand its graphics memory back at once instead of waiting for the browser.
      window.setTimeout(() => { if (!canvas.isConnected) gl?.getExtension("WEBGL_lose_context")?.loseContext(); });
    };
  }, [small]);

  return <canvas ref={ref} className={styles.canvas} aria-hidden="true" />;
}
