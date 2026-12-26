"use client";

import { useEffect, useRef } from "react";
import { isSoftwareRenderer } from "@/components/ui/SilkWave/software-renderer";
import { DECK, EDGE, JOIN, buildBridge } from "./bridge";
import styles from "./About.module.css";

/*
 * One bridge of silk threads that leaves Isfahan and arrives in Sydney, over still water.
 *
 * The bridge is drawn once and left on the page as a picture. After that only a small
 * strip of water moves, with the few lights crossing the deck: no 3D scene, a tenth of
 * the pixels. It appears from both shores to the middle when it comes into view; the
 * lights, and the pointer, wake the arches they pass. It only listens to the pointer and
 * never holds up scrolling, rests off screen, and stands still for reduced motion and
 * for browsers without a graphics chip.
 */

const SILK = `#version 300 es
precision highp float;
vec3 silk(float t) {
  vec3 rose = vec3(0.984, 0.443, 0.522), fuchsia = vec3(0.753, 0.149, 0.827);
  vec3 indigo = vec3(0.310, 0.275, 0.898), cyan = vec3(0.024, 0.714, 0.831);
  return mix(mix(mix(rose, fuchsia, smoothstep(0.0, 0.34, t)), indigo, smoothstep(0.34, 0.62, t)), cyan, smoothstep(0.62, 1.0, t));
}
vec3 thread(float x) { return silk((x + 5.6) / 14.6); }`;

// The eye is at the water's level, so the water line is straight and mirrors exactly.
const VIEW = `${SILK}
uniform vec4 uView; // turn, distance, zoom, where the bridges meet across the screen
uniform vec3 uRes;  // width, height, pixels per line width
uniform float uSide; // which way it runs
vec4 project(vec3 v) {
  float c = cos(uView.x), s = sin(uView.x);
  v.x -= ${JOIN.toFixed(2)};
  v = vec3(v.x * c - v.z * s, v.y, v.x * s + v.z * c);
  float w = max(uView.y - v.z, 0.5);
  return vec4(uSide * (v.x * uView.z * uRes.y / uRes.x + uView.w * w), v.y * uView.z - w, 0.0, w);
}`;

const THREADS = [
  `${VIEW}
in vec3 aFrom; in vec3 aTo; in vec2 aLook;
out float vX; out float vSide; flat out vec2 vLook;
void main() {
  vec4 a = project(aFrom), b = project(aTo);
  float end = float(gl_VertexID / 2), side = float(gl_VertexID % 2) * 2.0 - 1.0;
  vec2 along = normalize((b.xy / b.w - a.xy / a.w) * uRes.xy + 1e-5);
  float reach = aLook.x * uRes.z * 0.5 + 1.0;
  gl_Position = mix(a, b, end);
  gl_Position.xy += vec2(-along.y, along.x) * side * reach * 2.0 / uRes.xy * gl_Position.w;
  vX = mix(aFrom.x, aTo.x, end);
  vSide = side * reach;
  vLook = vec2(reach - 0.5, aLook.y);
}`,
  `${SILK}
in float vX; in float vSide; flat in vec2 vLook;
out vec4 colour;
void main() {
  vec3 tint = thread(vX);
  tint = mix(tint, tint * tint * vec3(0.5, 0.45, 0.75), 0.4);
  float a = vLook.y * clamp(vLook.x - abs(vSide), 0.0, 1.0);
  colour = vec4(tint * a, a);
}`,
];

const FACES = [
  `${VIEW}
in vec4 aCorner; out vec2 vCorner;
void main() { vCorner = aCorner.xw; gl_Position = project(aCorner.xyz); }`,
  `${SILK}
in vec2 vCorner; out vec4 colour;
void main() { float a = 0.8 * vCorner.y; colour = vec4(thread(vCorner.x) * a, a); }`,
];

// The water is a pile of one-pixel rows. Everything that waves is worked out at a few
// points along each row, so a pixel costs three looks at the mirrored bridge and no more.
const STEPS = 32;
const WATER = [
  `${SILK}
uniform vec4 uLake;   // width in bridge units, time, which way it runs, how far the bridge has come
uniform vec2 uRows;   // how many rows, where the bridges meet
out vec3 vUp; out vec4 vTint; out float vAcross; out float vShown; flat out float vFar;
void main() {
  float deep = (float(gl_InstanceID) + 0.5) / uRows.x, at = float(gl_VertexID / 2) / ${STEPS}.0;
  float x = at * uLake.x, time = uLake.y;
  // Ripples lie close together far out and open up towards the viewer.
  float row = log(0.05 + deep) * 7.0;
  float ripple = 0.6 * sin(row * 2.3 + time * 0.9 + 1.6 * sin(x * 0.28 + time * 0.35))
    + 0.4 * smoothstep(0.0, 0.22, deep) * sin(row * 5.1 - time * 1.3 + 1.3 * sin(x * 0.57 - time * 0.4));
  float fold = 0.5 + 0.5 * sin(row * 1.7 + 2.2 * sin(x * 0.23 + time * 0.22) + time * 0.25);
  float shore = at < uRows.y ? at / uRows.y : (1.0 - at) / (1.0 - uRows.y);
  vAcross = at + ripple * (0.010 + 0.045 * deep) / uLake.x;
  vUp = deep * 0.62 + ripple * 0.035 * (0.15 + deep) + vec3(0.0, 1.0, 2.0) * deep * (0.05 + 0.13 * deep);
  vShown = smoothstep(0.0, 0.16, uLake.w * 1.16 - shore) * pow(1.0 - deep, 1.25);
  vTint = vec4(silk((uLake.z > 0.0 ? at : 1.0 - at) + 0.05 * ripple), 0.07 + 0.16 * fold * fold);
  vFar = 1.5 * deep;
  gl_Position = vec4(at * 2.0 - 1.0, 1.0 - 2.0 * (float(gl_InstanceID) + float(gl_VertexID % 2)) / uRows.x, 0.0, 1.0);
}`,
  `#version 300 es
precision highp float;
uniform sampler2D uBridge; // its foot, as high as the water can mirror
uniform vec4 uLights;      // where two lights are across the screen, and how strong
uniform float uWide;
in vec3 vUp; in vec4 vTint; in float vAcross; in float vShown; flat in float vFar;
out vec4 colour;
void main() {
  vec4 mirror = textureLod(uBridge, vec2(vAcross, vUp.x), vFar) * 0.42 + textureLod(uBridge, vec2(vAcross, vUp.y), vFar) * 0.33 + textureLod(uBridge, vec2(vAcross, vUp.z), vFar) * 0.24;
  vec2 off = (vAcross - uLights.xy) * uWide;
  off = 1.0 / (1.0 + 9.0 * off * off);
  float sheen = vTint.w * (1.0 + 2.2 * dot(uLights.zw, off * off));
  colour = (mirror + vec4(vTint.rgb * sheen, sheen) * (1.0 - mirror.a)) * vShown;
}`,
];

function program(gl: WebGL2RenderingContext, [vertex, fragment]: string[]) {
  const made = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(made, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(made);
  return gl.getProgramParameter(made, gl.LINK_STATUS) ? made : null;
}

/** Where the viewer stands. `unit` is one bridge unit in pixels where the bridges meet; `meet` is that place across the page, 0 to 1. */
type View = { width: number; height: number; lake: number; flip: number; turn: number; distance: number; unit: number; meet: number; line: number };

function build(gl: WebGL2RenderingContext) {
  const programs = [FACES, THREADS, WATER].map((source) => program(gl, source));
  if (!programs.every(Boolean)) return null;
  const [faces, threads, water] = programs as WebGLProgram[];
  const place = (made: WebGLProgram, name: string) => gl.getUniformLocation(made, name);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  const mirror = gl.createTexture(), frame = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, mirror);
  for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
  const [uLake, uLights, uRows, uWide] = ["uLake", "uLights", "uRows", "uWide"].map((name) => place(water, name));

  const shape = buildBridge();

  /** Draws the whole bridge, `h` pixels high from the water up, wherever `into` says. */
  const bridge = (view: View, into: WebGLFramebuffer | null, w: number, h: number, line: number) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, into);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    const unit = (view.unit * w) / view.width;
    const layers = [
      { made: faces, data: shape.faces, layout: [["aCorner", 4]], each: 0 },
      { made: threads, data: shape.lines, layout: [["aFrom", 3], ["aTo", 3], ["aLook", 2]], each: 1 },
    ] as const;
    for (const { made, data, layout, each } of layers) {
      const vao = gl.createVertexArray(), buffer = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const stride = layout.reduce((sum, [, size]) => sum + size, 0);
      let offset = 0;
      for (const [name, size] of layout) {
        const at = gl.getAttribLocation(made, name);
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride * 4, offset * 4);
        gl.vertexAttribDivisor(at, each);
        offset += size;
      }
      gl.useProgram(made);
      gl.uniform4f(place(made, "uView"), view.turn, view.distance, (2 * view.distance * unit) / h, (view.meet * 2 - 1) * view.flip);
      gl.uniform3f(place(made, "uRes"), w, h, line);
      gl.uniform1f(place(made, "uSide"), view.flip);
      if (each) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, data.length / stride);
      else gl.drawArrays(gl.TRIANGLES, 0, data.length / stride);
      gl.deleteVertexArray(vao);
      gl.deleteBuffer(buffer);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  };

  const canvas = gl.canvas as HTMLCanvasElement;
  return {
    /** Leaves the bridge on `picture`, keeps its foot for the water to mirror, and turns to the water. */
    draft(view: View, picture: HTMLCanvasElement) {
      picture.width = canvas.width = view.width;
      picture.height = canvas.height = view.height;
      bridge(view, null, view.width, view.height, view.line);
      picture.getContext("2d")?.drawImage(canvas, 0, 0);

      canvas.width = Math.round(view.width * LAKE);
      canvas.height = Math.round(view.lake * LAKE);
      const foot = Math.round(canvas.height * MIRRORED);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, foot, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mirror, 0);
      bridge(view, frame, canvas.width, foot, view.line * LAKE);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(water);
      gl.uniform2f(uRows, canvas.height, view.meet);
      gl.uniform1f(uWide, view.width / view.unit);
    },
    /** One frame of the water. */
    flow(view: View, time: number, open: number, lights: number[]) {
      gl.uniform4f(uLake, view.width / view.unit, time, view.flip, open);
      gl.uniform4f(uLights, lights[0], lights[1], lights[2], lights[3]);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, STEPS * 2 + 2, canvas.height);
    },
  };
}

const LAKE = 0.5; // the water is soft: it needs a quarter of the bridge's pixels
const MIRRORED = 1.6; // how much of the bridge it mirrors, in heights of the water

/** Where a point of the near edge of the deck is on the picture, in its pixels from the top left. */
function onDeck(x: number, view: View): [number, number] {
  const c = Math.cos(view.turn), s = Math.sin(view.turn), dx = x - JOIN;
  const near = (view.unit * view.distance) / (view.distance - (dx * s + EDGE * c));
  return [view.meet * view.width + view.flip * (dx * c - EDGE * s) * near, view.height - DECK * near];
}

const SILKS = [[251, 113, 133], [192, 38, 211], [79, 70, 229], [6, 182, 212]];
/** The bridge's colour at x, as the shader has it. */
function threadColour(x: number) {
  const t = Math.min(0.999, Math.max(0, (x + 5.6) / 14.6)), stops = [0, 0.34, 0.62, 1];
  const i = t < stops[1] ? 0 : t < stops[2] ? 1 : 2;
  const k = (t - stops[i]) / (stops[i + 1] - stops[i]);
  return SILKS[i].map((c, j) => Math.round(c + (SILKS[i + 1][j] - c) * k)).join(" ");
}

const LOOP = 22; // bridge units a light travels before it starts again
const LANES = [{ way: 1, start: 0.3 }, { way: -1, start: 0.42 }];

/** The part of the bridge under a light wakes up: the same threads once more on top, and for a light its own glow. */
function wake(spot: HTMLCanvasElement, picture: HTMLCanvasElement, view: View, [x, y]: number[], pixel: number, strength: number, light?: { colour: string; lean: number }) {
  const shown = strength > 0.01 && x > -view.unit && x < view.width + view.unit;
  spot.style.opacity = shown ? String(strength) : "0";
  const pen = shown && spot.getContext("2d");
  if (!pen) return;
  const size = spot.width, r = size / 2, left = Math.round(x - r), top = Math.round(y - r);
  spot.style.transform = `translate(${left / pixel}px, ${top / pixel}px)`;
  pen.globalCompositeOperation = "copy";
  pen.drawImage(picture, left, top, size, size, 0, 0, size, size);
  const soft = pen.createRadialGradient(r, r, 0, r, r, r);
  for (const [at, a] of [[0, 1], [0.4, 0.72], [0.75, 0.18], [1, 0]]) soft.addColorStop(at, `rgb(0 0 0 / ${a * (light ? 0.7 : 1)})`);
  pen.globalCompositeOperation = "destination-in";
  pen.fillStyle = soft;
  pen.fillRect(0, 0, size, size);
  if (!light) return;
  pen.globalCompositeOperation = "source-over";
  pen.setTransform(1, light.lean, 0, 1, r, r);
  for (const [w, h, colour, a] of [[0.34, 0.1, light.colour, 0.95], [0.12, 0.045, "255 255 255", 1]] as const) {
    pen.save();
    pen.scale(w * r, h * r);
    const glow = pen.createRadialGradient(0, 0, 0, 0, 0, 1);
    glow.addColorStop(0, `rgb(${colour} / ${a})`);
    glow.addColorStop(0.4, `rgb(${colour} / ${a * 0.55})`);
    glow.addColorStop(1, `rgb(${colour} / 0)`);
    pen.fillStyle = glow;
    pen.fillRect(-1, -1, 2, 2);
    pen.restore();
  }
  pen.setTransform(1, 0, 0, 1, 0, 0);
}

const between = (a: number, b: number, t: number) => a + (b - a) * Math.min(1, Math.max(0, t));

/** `mirrored` puts Isfahan on the right, where a Persian line starts. */
export default function AboutBridge({ mirrored }: { mirrored: boolean }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    const [picture, water, ...spots] = root ? [...root.querySelectorAll("canvas")] : [];
    if (!root || !water) return;
    const gl = water.getContext("webgl2", { alpha: true, antialias: false, depth: false, powerPreference: "low-power" });
    let bridge = gl && build(gl);
    if (!gl || !bridge) { root.closest("section")?.setAttribute("data-plain", ""); return; }

    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const software = isSoftwareRenderer(gl);
    const resting = () => still.matches || software;
    let visible = false, frame = 0, last = 0;
    let time = 0, grow = 0, slow = 0, odd = false;
    const aim = [0, 0, 0], point = [0, 0, 0]; // the pointer and how present it is, and where its light has got to
    let view: View | null = null, pixel = 1;

    const fit = () => {
      const w = picture.clientWidth, h = picture.clientHeight;
      if (!w || !h) return;
      pixel = Math.min(window.devicePixelRatio || 1, w > 800 ? 1.5 : 2);
      const wide = (w - 390) / 1050; // 0 on a phone, 1 on a desktop
      const page = Math.min(w, 1200);
      const meet = w >= 1024 ? ((w - page) / 2 + page * 0.415) / w : between(0.36, 0.42, wide * 2);
      view = {
        width: Math.round(w * pixel),
        height: Math.round(h * pixel),
        lake: water.clientHeight * pixel,
        flip: mirrored ? -1 : 1,
        turn: between(-0.74, -0.42, wide),
        distance: between(9.6, 9.8, wide),
        unit: between(50, 112, wide) * pixel,
        meet: mirrored ? 1 - meet : meet,
        line: pixel * between(0.74, 1.12, wide),
      };
      bridge?.draft(view, picture);
      spots.forEach((spot, i) => {
        const size = between(140, i ? 250 : 380, wide);
        spot.style.width = spot.style.height = `${size}px`;
        spot.width = spot.height = Math.round(size * pixel);
      });
    };
    const draw = () => {
      if (!bridge || !view) return;
      const { width } = view;
      const now = resting() ? 3 : time, open = resting() ? 1 : grow * grow * (3 - 2 * grow);
      // It appears from both shores and closes where the two bridges meet.
      const edge = open * 1.16, m = view.meet * 100, n = 100 - m;
      picture.style.maskImage = open < 1
        ? `linear-gradient(90deg, #000 ${(edge - 0.16) * m}%, transparent ${edge * m}%, transparent ${100 - edge * n}%, #000 ${100 - (edge - 0.16) * n}%)`
        : "";
      const strength = Math.max(0, open * 6 - 5);
      const lights = LANES.map(({ way, start }, i) => {
        const x = ((((way * now * 1.35) / LOOP + start) % 1) + 1) % 1 * LOOP - 9;
        const at = onDeck(x, view!), next = onDeck(x + 0.1, view!);
        wake(spots[i + 1], picture, view!, at, pixel, strength, { colour: threadColour(x), lean: (next[1] - at[1]) / (next[0] - at[0]) });
        return at[0] / width;
      });
      wake(spots[0], picture, view, point, pixel, point[2] * open);
      // The water is slow enough for every other frame.
      odd = !odd;
      if (odd || open < 1 || resting()) bridge.flow(view, now, open, [...lights, strength, strength]);
    };
    const stop = () => { cancelAnimationFrame(frame); frame = 0; };
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const gap = now - last;
      if (gap < 12) return; // 120 Hz screens draw every other refresh
      last = now;
      // A device that cannot keep up even with this gets the still picture.
      slow = gap > 45 && gap < 400 ? slow + 1 : Math.max(0, slow - 1);
      if (slow > 30) { stop(); visible = false; grow = 1; draw(); return; }
      const dt = Math.min(gap / 1000, 0.05);
      time += dt;
      grow = Math.min(1, grow + dt / 2.4);
      const pull = 1 - Math.exp(-dt * 7);
      for (const i of [0, 1, 2]) point[i] += (aim[i] - point[i]) * (i < 2 && point[2] < 0.02 ? 1 : pull);
      draw();
    };
    const run = () => {
      stop();
      if (!visible || !bridge) return;
      if (resting()) { draw(); return; }
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };

    const size = new ResizeObserver(() => { fit(); draw(); });
    size.observe(picture);
    const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; run(); }, { threshold: 0.12 });
    seen.observe(root);

    const follow = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || !visible) return;
      const box = picture.getBoundingClientRect();
      aim[0] = (e.clientX - box.left) * pixel;
      aim[1] = (e.clientY - box.top) * pixel;
      aim[2] = e.clientY > box.top && e.clientY < box.bottom ? 1 : 0;
    };
    const lost = (e: Event) => { e.preventDefault(); bridge = null; stop(); };
    const restored = () => { bridge = build(gl); fit(); run(); };
    window.addEventListener("pointermove", follow, { passive: true });
    water.addEventListener("webglcontextlost", lost);
    water.addEventListener("webglcontextrestored", restored);
    still.addEventListener("change", run);
    return () => {
      stop();
      size.disconnect();
      seen.disconnect();
      window.removeEventListener("pointermove", follow);
      water.removeEventListener("webglcontextlost", lost);
      water.removeEventListener("webglcontextrestored", restored);
      still.removeEventListener("change", run);
    };
  }, [mirrored]);

  return (
    <div ref={ref} className={styles.scene} aria-hidden="true">
      <canvas className={styles.picture} />
      <canvas className={styles.water} />
      <canvas className={styles.spot} />
      <canvas className={styles.spot} />
      <canvas className={styles.spot} />
    </div>
  );
}
