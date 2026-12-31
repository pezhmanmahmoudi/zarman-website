"use client";

/*
 * Zarman silk wave: a diagonal band of fine, silk-like strands that flows,
 * ripples and catches light. Drawn by our own WebGL2 fragment shader (no
 * third-party gradient code).
 *
 * Motion is calibrated to the calm pace of Stripe's homepage gradient: the
 * band drifts about 3–4% of its width per second and its large ripples take
 * 10–20 s per cycle.
 *
 * Performance:
 * - WebGL starts only after the page has loaded and the browser is idle, then
 *   fades in, so it never competes with page load.
 * - Browsers that render WebGL on the CPU (no graphics chip) get a pre-rendered
 *   still of the wave (public/images/silk, made from this shader); devices that
 *   stay under ~20 fps even at the lowest quality keep their current frame still.
 * - Pixels outside the band skip all noise work (most of the canvas is white).
 * - Fibre detail finer than ~3 screen pixels is filtered out (it would only
 *   shimmer), which also saves work.
 * - Pixel density is capped (2 on touch devices, whose screens are 3x and showed
 *   jagged, stripy strands at 1x; 1.25 elsewhere) and the
 *   render scale drops automatically if frames get slow.
 * - On 120 Hz+ screens it draws every other refresh (still 60+ fps).
 * - Pauses while the tab is hidden, the canvas is off-screen or the page is
 *   scrolling (so glass panels above it don't re-blur every frame mid-scroll);
 *   one still frame for users who prefer reduced motion.
 * - Without WebGL2: the same pre-rendered still, or a CSS band where none fits.
 */

import React, { useEffect, useRef, useState } from "react";
import { isSoftwareRenderer } from "./software-renderer";
import { SILK_SUMMER } from "@/lib/seasonal/summer-new-year";

// The site's original gradient colours: cyan, indigo, fuchsia, rose.
export const SILK_PALETTE = ["#06b6d4", "#4f46e5", "#c026d3", "#fda4af"];

const VERTEX_SHADER = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 uRes;
uniform float uTime;
uniform float uMirror;
uniform vec2 uFrame;   // x offset of the sweep, vertical stretch
uniform vec3 uC[4];
uniform float uSparkle; // 0: none; 1: sun glitter on the silk (summer New Year)
uniform float uDpr;     // device pixels per CSS pixel on this canvas

float h1(float n) { return fract(sin(n * 127.1 + 31.7) * 43758.5453); }
float vn(float x) {
  float i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(h1(i), h1(i + 1.0), f);
}
// One octave of fibre noise, faded to its average once its strands get thinner
// than ~3 screen pixels. Sub-pixel strands only shimmer, so skipping them keeps
// the motion smooth and saves work where the band is narrow.
float oct(float x, float f, float o, float cpp) {
  float k = 1.0 - smoothstep(0.18, 0.40, f * cpp);
  return k > 0.0 ? mix(0.5, vn(x * f + o), k) : 0.5;
}
// Multi-scale 1D noise: reads as combed fibres across the band.
// cpp: screen cycles per pixel for frequency 1.
// (A finer 4th octave would always be sub-pixel at our capped density, so its
// average, 0.05, stands in for it.)
float strands(float x, float cpp) {
  return 0.42 * vn(x * 38.0) + 0.30 * oct(x, 96.0, 3.0, cpp) + 0.18 * oct(x, 240.0, 7.0, cpp) + 0.05;
}
vec3 pal(float t) {
  t = pow(clamp(t, 0.0, 1.0), 0.8) * 3.0; // more room for the warm rose end
  float f = fract(t);
  f = f * f * (3.0 - 2.0 * f);
  int i = int(floor(t));
  vec3 a = uC[0], b = uC[1];
  if (i == 1) { a = uC[1]; b = uC[2]; }
  else if (i >= 2) { a = uC[2]; b = uC[3]; }
  return mix(a, b, f);
}

// One translucent sheet of strands; returns premultiplied colour.
// spd: how fast this sheet moves; amp: how far it ripples sideways.
vec4 sheet(vec2 p, float l0, float l1, float l2, float w0, float w1, float c0, float c1,
           float fib, float ph, float alpha, float soft, float spd, float amp) {
  float T = uTime * spd;
  float y = p.y;

  // Slow travelling ripples along the band: the sheet undulates like cloth.
  float sway = amp * (0.050 * sin(y * 2.3 - T * 0.32 + ph)
                    + 0.028 * sin(y * 5.4 + T * 0.45 + ph * 1.7)
                    + 0.012 * sin(y * 11.0 - T * 0.60 + ph * 3.1));
  float xl = l0 + l1 * y + l2 * y * y + sway;

  // The band gently breathes: its width pinches and swells as waves pass.
  float w = mix(w0, w1, pow(clamp(y, 0.0, 1.0), 0.85));
  w *= 1.0 + 0.10 * amp * sin(y * 3.1 - T * 0.28 + ph * 2.0);

  float t = (p.x - xl) / w;
  // Outside this sheet: nothing to draw, skip all the noise work.
  if (t < 0.0 || t > 1.0) return vec4(0.0);
  float px = 1.5 / uRes.x / w;

  // Fibres flow along the band and bend with the ripples.
  float tw = t + 0.040 * sin(y * 4.2 + ph - T * 0.22)
               + 0.016 * sin(y * 11.0 + ph * 2.3 + t * 5.0 + T * 0.35)
               + 0.008 * sin(y * 23.0 - T * 0.60 + t * 9.0);
  float cpp = 1.0 / (uRes.x * w);
  float s = strands(tw + ph * 3.0, cpp);
  float s2 = strands(tw * 2.3 + ph * 7.0 + 4.0, cpp * 2.3);

  // Satin folds that roll slowly across the band.
  float fold = 0.5 + 0.5 * cos(t * 7.2 + ph + y * 1.7 - T * 0.50);
  float fold2 = 0.5 + 0.5 * cos(t * 17.0 - ph * 1.3 + y * 3.1 + T * 0.38);

  // Colour drifts slowly along the band so the hues travel.
  float hueShift = 0.06 * sin(y * 1.6 - T * 0.18 + ph);
  vec3 col = pal(mix(c0, c1, t) + hueShift + 0.05 * (s - 0.5) + 0.04 * (fold - 0.5));
  col *= 1.0 + fib * (s - 0.5) * 0.6;
  col = mix(col, vec3(1.0), fib * 0.5 * pow(s2, 5.0) + 0.18 * pow(fold, 6.0) + 0.08 * pow(fold2, 10.0));
  col = mix(col, col * col * 1.05, 0.24 * (1.0 - fold) * fib);

  // A soft glint of light that slides down the band about every 30 s.
  float gy = fract(T * 0.035 + ph * 0.13) * 1.8 - 0.4;
  float glint = exp(-pow((y - gy) * 3.2, 2.0)) * pow(fold, 3.0);
  col = mix(col, vec3(1.0), 0.32 * glint);

  // Bright, crisp leading edge.
  float edge = exp(-t * w * uRes.x / 2.2);
  col = mix(col, vec3(1.0), 0.55 * edge);

  float a = smoothstep(0.0, px, t) * (1.0 - smoothstep(1.0 - soft, 1.0, t)) * alpha;
  return vec4(col * a, a);
}
vec4 over(vec4 d, vec4 s) { return s + d * (1.0 - s.a); }

// Sun glitter: short glints of light that flash along the silk's threads and fade,
// like the sun catching a summer sea. One candidate glint per screen cell (~16 CSS
// px); about one cell in twelve holds one, each on its own slow rhythm. A glint is
// a soft streak a few pixels long that lies along the threads (the band's own
// direction at that height), sized in CSS pixels so it looks the same on any screen.
float glitter(vec2 frag, float qy, float t) {
  float cell = 16.0 * uDpr;
  vec2 g = frag / cell;
  vec2 id = floor(g);
  float r = fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453);
  if (r < 0.92) return 0.0;
  float r2 = fract(r * 91.7);
  float r3 = fract(r * 317.3);
  float tw = pow(max(0.0, sin(t * (0.5 + r2 * 0.7) + r3 * 6.2832)), 18.0);
  if (tw < 0.002) return 0.0;
  vec2 d = (fract(g) - 0.5 - (vec2(r2, r3) - 0.5) * 0.5) * cell / uDpr; // CSS px
  // The threads' direction on screen: the band's edge slope, mirrored with it.
  vec2 dir = normalize(vec2((0.5 + 0.52 * qy) * uRes.x * (uMirror > 0.5 ? -1.0 : 1.0), -uFrame.y * uRes.y));
  float along = dot(d, dir) / (2.6 + 1.6 * r2);
  float across = dot(d, vec2(-dir.y, dir.x)) / 0.75;
  return tw * exp(-along * along - across * across);
}
void main() {
  vec2 p = gl_FragCoord.xy / uRes;
  p.y = 1.0 - p.y;
  if (uMirror > 0.5) p.x = 1.0 - p.x;
  vec2 q = vec2(p.x - uFrame.x, p.y / uFrame.y);
  vec4 c = vec4(0.0);
  // Base sheet under the whole band (from the first sheet's leading edge to the last
  // sheet's far edge), so the gaps that open between the sheets as they ripple and
  // diverge show silk instead of the white page.
  c = over(c, sheet(q, 0.16, 0.48, 0.30, 1.08, 1.26, 0.50, 0.92, 0.45, 5.3, 1.00, 0.16, 0.85, 0.7));
  c = over(c, sheet(q, 0.16, 0.50, 0.26, 0.62, 0.30, 0.00, 0.62, 0.55, 0.3, 0.96, 0.02, 0.85, 0.7));
  c = over(c, sheet(q, 0.30, 0.52, 0.22, 0.50, 0.26, 0.28, 0.74, 0.70, 1.7, 0.78, 0.25, 1.15, 0.9));
  c = over(c, sheet(q, 0.50, 0.62, 0.34, 0.70, 0.70, 0.55, 1.00, 1.00, 2.9, 0.97, 0.02, 1.00, 0.8));
  c = over(c, sheet(q, 0.66, 0.66, 0.42, 0.56, 0.36, 0.88, 1.00, 1.00, 4.4, 0.55, 0.50, 1.35, 1.1));
  if (uSparkle > 0.0 && c.a > 0.6) {
    // Brighter silk catches more light; warm white, kept inside the silk's own alpha.
    float lum = dot(c.rgb / c.a, vec3(0.30, 0.55, 0.15));
    float s = glitter(gl_FragCoord.xy, q.y, uTime) * uSparkle * smoothstep(0.6, 0.95, c.a) * (0.5 + 0.6 * lum);
    c.rgb = min(c.rgb + s * vec3(1.0, 0.96, 0.86) * c.a, vec3(c.a));
  }
  o = c;
}`;

function hexToRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  ];
}

function compile(gl: WebGL2RenderingContext, type: number, src: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

// Run once the page has finished loading and the browser is idle, so WebGL setup
// never competes with the page's own scripts, images and first paint.
function whenIdle(cb: () => void): () => void {
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  let idleId = 0;
  let timer = 0;
  const schedule = () => {
    if (w.requestIdleCallback) idleId = w.requestIdleCallback(cb, { timeout: 1500 });
    else timer = window.setTimeout(cb, 200);
  };
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
  return () => {
    window.removeEventListener("load", schedule);
    if (idleId) w.cancelIdleCallback?.(idleId);
    window.clearTimeout(timer);
  };
}

// Pre-rendered stills of this shader (first frame), used where the live wave can't
// run: the default palette, and the summer one for the New Year week. Landscape
// canvases all share one composition; portrait ones match it only with the hero's
// portraitStretch of 0.75.
const STILL_SETS: Record<string, string> = {
  [SILK_PALETTE.join(",")]: "",
  [SILK_SUMMER.join(",")]: "-summer",
};

function stillImageFor(canvas: HTMLCanvasElement, mirror: boolean, palette: string, narrowShift: number, portraitStretch?: number) {
  const set = STILL_SETS[palette];
  if (set === undefined) return undefined;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h || (narrowShift && w < 700)) return undefined;
  const dir = mirror ? "-rtl" : "";
  if (h < w) return `/images/silk/landscape${dir}${set}.webp`;
  if (h > w && portraitStretch === 0.75) return `/images/silk/portrait${dir}${set}.webp`;
  return undefined;
}

type SilkWaveProps = {
  /** Flip the sweep horizontally (for RTL layouts). */
  mirror?: boolean;
  /** Four colour stops, cool -> warm. */
  palette?: string[];
  /** Extra sideways shift on narrow (<700px) canvases; negative pulls the wave into view. */
  narrowShift?: number;
  /** Vertical stretch of the sweep on portrait (taller than wide) canvases. Lower values
      tilt the band further, so it crosses a phone or tablet screen diagonally and leaves
      through a side edge instead of filling the screen. Unset: the canvas's aspect ratio
      (1 to 2.2). */
  portraitStretch?: number;
  /** Animation speed multiplier (1 = calibrated default). */
  speed?: number;
  /** Optional lower cap on pixel density, for small or secondary canvases. */
  maxPixelRatio?: number;
  /** Sun glitter on the silk, 0 (none, the default) to 1. */
  sparkle?: number;
  className?: string;
  style?: React.CSSProperties;
};

export default function SilkWave({ mirror = false, palette = SILK_PALETTE, narrowShift = 0, portraitStretch, speed = 1, maxPixelRatio, sparkle = 0, className, style }: SilkWaveProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stillRef = useRef<HTMLCanvasElement>(null);
  // false: live WebGL. Otherwise a static stand-in: a pre-rendered still of the
  // wave when one fits this canvas, else a CSS gradient band.
  const [fallback, setFallback] = useState<false | { image?: string }>(false);
  const [ready, setReady] = useState(false);
  const paletteKey = palette.join(",");
  const stillImage = useRef<HTMLImageElement | null>(null);

  // Paint the pre-rendered still into a plain 2D canvas: as cheap as an image, and
  // like the live wave it stays a decoration (browsers don't treat canvases as the
  // page's main content when timing how fast it loads).
  useEffect(() => {
    const canvas = stillRef.current;
    const img = stillImage.current;
    if (!fallback || !canvas || !img) return;
    const paint = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    paint();
    const ro = new ResizeObserver(paint);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [fallback]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let disposed = false;
    let teardown: (() => void) | null = null;

    // Swap the canvas for the static stand-in once its image has loaded, then fade
    // it in like the live wave.
    const showStill = () => {
      const image = stillImageFor(canvas, mirror, paletteKey, narrowShift, portraitStretch);
      // A still that failed to load falls back to the CSS band.
      const reveal = (img?: HTMLImageElement) => {
        if (disposed) return;
        stillImage.current = img ?? null;
        setFallback({ image: img ? image : undefined });
        requestAnimationFrame(() => requestAnimationFrame(() => { if (!disposed) setReady(true); }));
      };
      if (!image) return reveal();
      const img = new Image();
      img.onload = () => reveal(img);
      img.onerror = () => reveal();
      img.src = image;
    };

    const start = () => {
      if (disposed) return;
      const gl = canvas.getContext("webgl2", {
        premultipliedAlpha: true,
        antialias: false,
        alpha: true,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
      });
      if (!gl) {
        showStill();
        return;
      }
      if (isSoftwareRenderer(gl)) {
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        showStill();
        return;
      }

      const vs = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
      const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      const program = gl.createProgram();
      if (!vs || !fs || !program) {
        showStill();
        return;
      }
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        showStill();
        return;
      }
      gl.useProgram(program);

      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(program, "a");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      const uRes = gl.getUniformLocation(program, "uRes");
      const uTime = gl.getUniformLocation(program, "uTime");
      const uFrame = gl.getUniformLocation(program, "uFrame");
      const uDpr = gl.getUniformLocation(program, "uDpr");
      gl.uniform1f(gl.getUniformLocation(program, "uMirror"), mirror ? 1 : 0);
      gl.uniform3fv(gl.getUniformLocation(program, "uC"), new Float32Array(paletteKey.split(",").flatMap(hexToRgb)));
      gl.uniform1f(gl.getUniformLocation(program, "uSparkle"), sparkle);
      gl.clearColor(0, 0, 0, 0);

      // Reduced motion: one still frame, no animation loop.
      let still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const coarse = window.matchMedia("(pointer: coarse)").matches;
      const maxDpr = Math.min(coarse ? 2 : 1.25, maxPixelRatio ?? Infinity);
      let renderScale = 1; // lowered automatically if frames are slow
      let frame = 0;
      let visible = !document.hidden;
      let onScreen = true;
      let scrolling = false;
      let scrollTimer = 0;
      let running = false;
      let elapsed = 6; // small head start so the first frame is mid-motion
      let last = 0;
      let lastTick = 0;
      let refresh = 16.7; // measured screen refresh interval (ms)
      let skip = false;
      let slowFrames = 0;
      let verySlow = 0;
      let sampled = 0;

      const resize = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, maxDpr) * renderScale;
        const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
        const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        gl.viewport(0, 0, w, h);
        gl.uniform2f(uRes, w, h);
        gl.uniform1f(uDpr, w / Math.max(1, canvas.clientWidth));
        // Keep the sweep's angle and position sensible from wide desktops to tall phones.
        const aspect = h / w;
        const shift = canvas.clientWidth < 700 ? narrowShift : 0;
        const stretch = aspect > 1 && portraitStretch ? portraitStretch : Math.min(Math.max(aspect, 1), 2.2);
        gl.uniform2f(uFrame, (aspect < 1 ? 0.12 : -0.02) + shift, stretch);
      };

      const draw = () => {
        gl.uniform1f(uTime, elapsed);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };

      const loop = (now: number) => {
        if (!running) return;
        frame = requestAnimationFrame(loop);
        if (lastTick) refresh = refresh * 0.9 + Math.min(now - lastTick, 50) * 0.1;
        lastTick = now;
        // On 120 Hz+ screens draw every other refresh: a slow wave stays perfectly
        // smooth at 60+ fps, and the GPU does half the work.
        if (refresh < 11) {
          skip = !skip;
          if (skip) return;
        }
        if (last) {
          const dt = now - last;
          elapsed += (Math.min(dt, 100) / 1000) * speed;
          // Adaptive quality: if most recent frames miss ~40 fps, render fewer pixels.
          if (sampled < 600) {
            sampled++;
            slowFrames = dt > 25 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
            // Under ~20 fps (phones in low-power mode run at 30 fps and are fine).
            verySlow = dt > 50 ? verySlow + 1 : Math.max(0, verySlow - 1);
            if (slowFrames > 20 && renderScale > 0.55) {
              renderScale = Math.max(0.55, renderScale - 0.15);
              slowFrames = 0;
              resize();
            } else if (verySlow > 20 && renderScale <= 0.55) {
              // Still too slow at the lowest quality: this device can't animate it
              // without making the page sluggish, so keep the current frame still.
              still = true;
              update();
              return;
            }
          }
        }
        last = now;
        draw();
      };

      const update = () => {
        const shouldRun = !still && visible && onScreen && !scrolling;
        if (shouldRun && !running) {
          running = true;
          last = 0;
          lastTick = 0;
          frame = requestAnimationFrame(loop);
        } else if (!shouldRun && running) {
          running = false;
          cancelAnimationFrame(frame);
        }
      };

      const resizeObserver = new ResizeObserver(() => {
        resize();
        if (!running) draw();
      });
      resizeObserver.observe(canvas);

      const intersection = new IntersectionObserver(([entry]) => {
        onScreen = entry.isIntersecting;
        update();
      });
      intersection.observe(canvas);

      const onVisibility = () => {
        visible = !document.hidden;
        update();
      };
      document.addEventListener("visibilitychange", onVisibility);

      // Hold the wave still while the page scrolls. Redrawing it during a scroll makes
      // every glass panel above it re-blur each frame, which made phone scrolling
      // stutter. The slow wave picks up where it left off once scrolling stops.
      const onScroll = () => {
        if (!scrolling) {
          scrolling = true;
          update();
        }
        window.clearTimeout(scrollTimer);
        scrollTimer = window.setTimeout(() => {
          scrolling = false;
          update();
        }, 200);
      };
      window.addEventListener("scroll", onScroll, { passive: true });

      resize();
      draw();
      setReady(true);
      update();

      teardown = () => {
        running = false;
        cancelAnimationFrame(frame);
        resizeObserver.disconnect();
        intersection.disconnect();
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("scroll", onScroll);
        window.clearTimeout(scrollTimer);
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
      };
    };

    const cancelIdle = whenIdle(start);
    return () => {
      disposed = true;
      cancelIdle();
      teardown?.();
    };
  }, [mirror, paletteKey, speed, narrowShift, portraitStretch, maxPixelRatio, sparkle]);

  if (fallback && fallback.image) {
    return (
      <canvas
        // A new element: the live canvas already holds a (lost) WebGL context, and a
        // canvas can't switch to 2D drawing.
        key="still"
        ref={stillRef}
        aria-hidden="true"
        className={className}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          display: "block",
          pointerEvents: "none",
          opacity: ready ? 1 : 0,
          transition: "opacity 0.8s ease",
          ...style,
        }}
      />
    );
  }

  if (fallback) {
    const p = paletteKey.split(",");
    return (
      <div
        aria-hidden="true"
        className={className}
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          opacity: ready ? 1 : 0,
          transition: "opacity 0.8s ease",
          background: `linear-gradient(${mirror ? 245 : 115}deg, transparent 38%, ${p[0]}cc 48%, ${p[1]}cc 60%, ${p[2]}cc 72%, ${p[3]}cc 80%, transparent 88%)`,
          ...style,
        }}
      />
    );
  }

  return (
    <canvas
      key="live"
      ref={canvasRef}
      aria-hidden="true"
      className={className}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        display: "block",
        pointerEvents: "none",
        opacity: ready ? 1 : 0,
        transition: "opacity 0.8s ease",
        ...style,
      }}
    />
  );
}
