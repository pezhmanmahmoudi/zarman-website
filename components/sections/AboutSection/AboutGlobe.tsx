"use client";

import { useEffect, useRef, useState } from "react";
import { LANDMASK_BASE64, LANDMASK_COLS, LANDMASK_ROWS } from "./landmask";
import styles from "./About.module.css";

/*
 * The globe between the two countries, drawn straight in WebGL2: a ball lit by the
 * brand silk, evenly spread land dots with Iran and Australia in full colour, and
 * transfers travelling both ways between them. It has no 3D library behind it, never
 * takes over vertical scrolling, and stops whenever nobody can see it.
 */

type Vec3 = [number, number, number];
type Place = { lat: number; lng: number };

const SYDNEY: Place = { lat: -33.87, lng: 151.21 };
const TEHRAN: Place = { lat: 35.69, lng: 51.39 };
const PERTH: Place = { lat: -31.95, lng: 115.86 };
const MELBOURNE: Place = { lat: -37.81, lng: 144.96 };
const BRISBANE: Place = { lat: -27.47, lng: 153.03 };
const SHIRAZ: Place = { lat: 29.59, lng: 52.58 };
const MASHHAD: Place = { lat: 36.3, lng: 59.6 };
const TABRIZ: Place = { lat: 38.08, lng: 46.29 };

const ROUTES: { from: Place; to: Place; lift: number; start: number; main?: boolean }[] = [
  { from: SYDNEY, to: TEHRAN, lift: 0.3, start: 0, main: true },
  { from: SHIRAZ, to: PERTH, lift: 0.19, start: 0.32 },
  { from: MELBOURNE, to: TABRIZ, lift: 0.4, start: 0.58 },
  { from: MASHHAD, to: BRISBANE, lift: 0.24, start: 0.8 },
];
const PINS = [SYDNEY, TEHRAN, PERTH, MELBOURNE, BRISBANE, SHIRAZ, MASHHAD, TABRIZ];

/** A coarse outline of Iran (lng, lat), enough to tell which land dots are in it. */
const IRAN: [number, number][] = [
  [44.5, 39.6], [46, 38.9], [48, 39.5], [48.9, 38.4], [50, 37.4], [52, 36.7], [54, 37.2], [56, 38.1], [58, 37.7], [59.5, 37.3],
  [61.1, 36.5], [60.6, 34.2], [60.9, 31.5], [61.8, 30.9], [60.9, 29.8], [63.2, 27.2], [61.6, 25.1], [58.5, 25.5], [56.9, 27],
  [54.5, 26.5], [52.5, 27.4], [50.8, 29], [49.5, 30], [48.5, 30], [47.7, 31.2], [46, 33], [45.5, 34.2], [46, 35.5], [45, 36.8], [44.3, 38],
];

function inIran(lng: number, lat: number) {
  let inside = false;
  for (let i = 0, j = IRAN.length - 1; i < IRAN.length; j = i++) {
    const [xi, yi] = IRAN[i];
    const [xj, yj] = IRAN[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inAustralia = (lng: number, lat: number) => lat < -10.6 && lat > -44.5 && lng > 112 && lng < 154.5;

function toVec3({ lat, lng }: Place, radius = 1): Vec3 {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lng + 180) * Math.PI) / 180;
  return [-radius * Math.sin(phi) * Math.cos(theta), radius * Math.cos(phi), radius * Math.sin(phi) * Math.sin(theta)];
}
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a: Vec3, b: Vec3, s: number, t: number): Vec3 => [a[0] * s + b[0] * t, a[1] * s + b[1] * t, a[2] * s + b[2] * t];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** x, y, z and whether the dot belongs to one of the two countries. Dots are the same
 *  distance apart everywhere, so the poles don't crowd. */
function buildLand(): Float32Array {
  const STEP = 1.32;
  const bits = Uint8Array.from(atob(LANDMASK_BASE64), (c) => c.charCodeAt(0));
  const out: number[] = [];
  const rows = Math.round(180 / STEP);
  for (let r = 0; r < rows; r++) {
    const lat = 90 - ((r + 0.5) * 180) / rows;
    const count = Math.max(1, Math.round((360 * Math.cos((lat * Math.PI) / 180)) / STEP));
    for (let c = 0; c < count; c++) {
      const lng = ((c + (r % 2 ? 0.5 : 0)) / count) * 360 - 180;
      const row = Math.min(LANDMASK_ROWS - 1, Math.round(90 - lat));
      const col = (Math.round(lng + 180) + LANDMASK_COLS) % LANDMASK_COLS;
      const bit = row * LANDMASK_COLS + col;
      if (!(bits[bit >> 3] & (0x80 >> (bit & 7)))) continue;
      out.push(...toVec3({ lat, lng }, 1.002), inIran(lng, lat) || inAustralia(lng, lat) ? 1 : 0);
    }
  }
  return new Float32Array(out);
}

const ARC_STEPS = 72;

/** Ribbons along the great circles, lifted in the middle: this point, the next one,
 *  which side of the line, how far along, when it starts, and whether it is the main one. */
function buildArcs() {
  const out: number[] = [];
  for (const route of ROUTES) {
    const a = toVec3(route.from);
    const b = toVec3(route.to);
    const angle = Math.acos(dot(a, b));
    const at = (t: number): Vec3 => {
      const p = mix(a, b, Math.sin((1 - t) * angle) / Math.sin(angle), Math.sin(t * angle) / Math.sin(angle));
      const r = 1.006 + route.lift * Math.sin(Math.PI * t);
      return [p[0] * r, p[1] * r, p[2] * r];
    };
    const row = (i: number, side: number) => {
      const t = i / ARC_STEPS;
      out.push(...at(t), ...at(t + 0.004), side, t, route.start, route.main ? 1 : 0);
    };
    for (let i = 0; i < ARC_STEPS; i++) {
      row(i, -1); row(i, 1); row(i + 1, -1);
      row(i + 1, -1); row(i, 1); row(i + 1, 1);
    }
  }
  return new Float32Array(out);
}

/** Two triangles per mark: a city's pin faces the viewer, its pulse lies on the ground.
 *  Centre, offset on the ground, corner of the mark, kind (1 = pulse), size or delay. */
function buildPins() {
  const out: number[] = [];
  const corners = [[-1, -1], [1, -1], [-1, 1], [-1, 1], [1, -1], [1, 1]];
  PINS.forEach((place, i) => {
    const n = toVec3(place);
    const east = unit(cross([0, 1, 0], n));
    const north = cross(n, east);
    const major = i < 2;
    const pulse = 0.2;
    if (major) for (const [x, y] of corners) out.push(...mix(n, mix(east, north, x * pulse, y * pulse), 1.004, 1), x, y, 1, i * 0.5);
    for (const [x, y] of corners) out.push(...mix(n, n, 1.006, 0), x, y, 0, major ? 0.03 : 0.017);
  });
  return new Float32Array(out);
}

const CAMERA = 3.7; // in globe radii
const FILL = 0.76; // the ball's share of the canvas; the rest is room for its glow
const FOCAL = FILL * Math.sqrt(CAMERA * CAMERA - 1);

const COMMON = `#version 300 es
precision highp float;
uniform mat3 uTurn;
uniform vec2 uRes;
uniform float uTime;
const float CAM = ${CAMERA.toFixed(2)}, FOCAL = ${FOCAL.toFixed(5)}, FILL = ${FILL.toFixed(3)};
vec3 silk(float t) {
  vec3 cyan = vec3(0.024, 0.714, 0.831), indigo = vec3(0.310, 0.275, 0.898);
  vec3 fuchsia = vec3(0.753, 0.149, 0.827), rose = vec3(0.984, 0.443, 0.522);
  if (t < 0.38) return mix(cyan, indigo, smoothstep(0.0, 0.38, t));
  if (t < 0.72) return mix(indigo, fuchsia, smoothstep(0.38, 0.72, t));
  return mix(fuchsia, rose, smoothstep(0.72, 1.0, t));
}
// The sweep of colour belongs to the light, not to the ground: it stays while the globe turns.
float sweep(vec2 at) { return clamp(0.5 + 0.42 * at.x - 0.34 * at.y, 0.0, 1.0); }
vec4 project(vec3 v) { return vec4(v.xy * FOCAL, (CAM - v.z) * 0.5, CAM - v.z); }
// 1 in plain sight, 0 behind the ball.
float inSight(vec3 v) {
  vec3 eye = vec3(0.0, 0.0, CAM), ray = v - eye;
  float s = clamp(dot(-eye, ray) / dot(ray, ray), 0.0, 1.0);
  return s >= 1.0 ? 1.0 : smoothstep(0.985, 1.0, length(eye + ray * s));
}`;

const BALL = [
  `${COMMON}
in vec2 aAt; out vec2 vAt;
void main() { vAt = aAt; gl_Position = vec4(aAt, 0.0, 1.0); }`,
  `${COMMON}
in vec2 vAt; out vec4 colour;
void main() {
  vec2 p = vAt * uRes / min(uRes.x, uRes.y);
  float r = length(p);
  vec2 at = p / FILL;
  vec3 light = silk(sweep(at));
  // Glow around the ball, strongest at its foot
  float reach = max(r - FILL, 0.0);
  float glow = exp(-reach * 13.0) * (0.30 + 0.16 * smoothstep(0.4, -0.9, p.y)) * smoothstep(1.0, 0.9, r);
  // The ball itself: white where it faces us, silk along the rim
  vec3 ray = normalize(vec3(p / FOCAL, -1.0));
  float b = CAM * ray.z, d = b * b - (CAM * CAM - 1.0);
  vec3 n = vec3(0.0, 0.0, CAM) + ray * (-b - sqrt(max(d, 0.0)));
  float facing = clamp(dot(n, -ray), 0.0, 1.0);
  vec3 body = mix(vec3(1.0), mix(light, vec3(1.0), 0.72), pow(1.0 - facing, 1.6));
  body = mix(body, mix(light, vec3(1.0), 0.35), pow(1.0 - facing, 5.0));
  body += 0.05 * smoothstep(0.55, 1.0, dot(n, normalize(vec3(-0.45, 0.6, 0.66))));
  float edge = clamp((FILL - r) * min(uRes.x, uRes.y) * 0.5 + 0.5, 0.0, 1.0);
  colour = vec4(light * glow, glow) * (1.0 - edge) + vec4(min(body, 1.0), 1.0) * edge;
}`,
];
const LAND = [
  `${COMMON}
in vec4 aDot; out vec4 vTint;
void main() {
  vec3 v = uTurn * aDot.xyz;
  float facing = dot(v, normalize(vec3(0.0, 0.0, CAM) - v));
  gl_Position = project(v);
  float size = min(uRes.x, uRes.y) * mix(0.0056, 0.0068, aDot.w);
  gl_PointSize = facing < 0.0 ? 0.0 : max(size, 1.5) * smoothstep(-0.05, 0.45, facing);
  vTint = vec4(silk(sweep(v.xy)), smoothstep(0.0, 0.4, facing) * mix(0.58, 1.0, aDot.w));
}`,
  `${COMMON}
in vec4 vTint; out vec4 colour;
void main() {
  float a = vTint.a * (1.0 - smoothstep(0.36, 0.5, length(gl_PointCoord - 0.5)));
  colour = vec4(vTint.rgb * a, a);
}`,
];
const ARC = [
  `${COMMON}
in vec3 aHere; in vec3 aNext; in vec4 aLine; out vec4 vLine; out float vSight;
void main() {
  vec3 v = uTurn * aHere;
  vec4 a = project(v), b = project(uTurn * aNext);
  vec2 along = normalize((b.xy / b.w - a.xy / a.w) * uRes);
  float width = min(uRes.x, uRes.y) * mix(0.0036, 0.0056, aLine.w) + 1.0;
  a.xy += vec2(-along.y, along.x) * aLine.x * width / uRes * a.w;
  vLine = vec4(aLine.x * width, aLine.y, aLine.z, width);
  vSight = inSight(v);
  gl_Position = a;
}`,
  `${COMMON}
in vec4 vLine; in float vSight; out vec4 colour;
void main() {
  float side = clamp(vLine.w - abs(vLine.x), 0.0, 1.0);
  float t = vLine.y;
  // A light runs along the line, then a short rest before the next one.
  float head = fract(uTime / 5.6 + vLine.z) * 1.5;
  float behind = head - t;
  float tail = behind < 0.0 ? 0.0 : exp(-behind * 5.0);
  float spark = exp(-behind * behind * 5000.0);
  float drawn = smoothstep(0.0, 0.03, uTime / 1.6 - vLine.z * 0.6 - t);
  vec3 line = mix(silk(mix(0.95, 0.12, t)), vec3(1.0), spark * 0.75);
  float inside = smoothstep(1.0, 0.86, length(gl_FragCoord.xy / uRes * 2.0 - 1.0));
  float a = side * vSight * drawn * inside * clamp(0.36 + 0.64 * tail + spark, 0.0, 1.0);
  colour = vec4(line * a, a);
}`,
];
const PIN = [
  `${COMMON}
in vec3 aSpot; in vec4 aPin; out vec4 vPin; out float vSight;
void main() {
  vec3 v = uTurn * aSpot;
  vPin = aPin;
  vSight = smoothstep(-0.02, 0.1, dot(normalize(v), normalize(vec3(0.0, 0.0, CAM) - v)));
  gl_Position = project(v);
  if (aPin.z < 0.5) gl_Position.xy += aPin.xy * aPin.w * FILL * min(uRes.x, uRes.y) / uRes * gl_Position.w;
}`,
  `${COMMON}
in vec4 vPin; in float vSight; out vec4 colour;
void main() {
  float r = length(vPin.xy), soft = fwidth(r) * 1.2;
  if (vPin.z > 0.5) {
    float beat = fract(uTime / 2.8 + vPin.w), ring = abs(r - (0.12 + 0.82 * beat));
    float a = (1.0 - smoothstep(0.02, 0.02 + soft + 0.05, ring)) * pow(1.0 - beat, 1.4) * 0.85 * vSight;
    colour = vec4(vec3(0.31, 0.275, 0.898) * a, a);
    return;
  }
  float a = (1.0 - smoothstep(1.0 - soft, 1.0, r)) * vSight;
  vec3 c = mix(vec3(0.043, 0.063, 0.125), vec3(1.0), smoothstep(0.62 - soft, 0.62, r));
  colour = vec4(c * a, a);
}`,
];

function program(gl: WebGL2RenderingContext, [vertex, fragment]: string[]) {
  const pr = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(pr, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(pr);
  return gl.getProgramParameter(pr, gl.LINK_STATUS) ? pr : null;
}

/** One draw call: a program, its vertices, and how they are laid out. */
function layer(gl: WebGL2RenderingContext, source: string[], data: Float32Array, layout: [string, number][], mode: number) {
  const pr = program(gl, source);
  if (!pr) return null;
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const stride = layout.reduce((sum, [, size]) => sum + size, 0);
  let offset = 0;
  for (const [name, size] of layout) {
    const at = gl.getAttribLocation(pr, name);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride * 4, offset * 4);
    offset += size;
  }
  const uTurn = gl.getUniformLocation(pr, "uTurn");
  const uRes = gl.getUniformLocation(pr, "uRes");
  const uTime = gl.getUniformLocation(pr, "uTime");
  const count = data.length / stride;
  return (turn: Float32Array, w: number, h: number, time: number) => {
    gl.useProgram(pr);
    gl.bindVertexArray(vao);
    gl.uniformMatrix3fv(uTurn, false, turn);
    gl.uniform2f(uRes, w, h);
    gl.uniform1f(uTime, time);
    gl.drawArrays(mode, 0, count);
  };
}

function buildScene(gl: WebGL2RenderingContext) {
  const layers = [
    layer(gl, BALL, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), [["aAt", 2]], gl.TRIANGLE_STRIP),
    layer(gl, LAND, buildLand(), [["aDot", 4]], gl.POINTS),
    layer(gl, ARC, buildArcs(), [["aHere", 3], ["aNext", 3], ["aLine", 4]], gl.TRIANGLES),
    layer(gl, PIN, buildPins(), [["aSpot", 3], ["aPin", 4]], gl.TRIANGLES),
  ];
  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);
  return layers.every(Boolean) ? (layers as NonNullable<(typeof layers)[number]>[]) : null;
}

/** Looks at the middle of the route from slightly north of it: Tehran upper left, Sydney
 *  lower right, and Asia's land in between for the lines to cross. */
const VIEW = (() => {
  const s = toVec3(SYDNEY);
  const t = toVec3(TEHRAN);
  let side = unit(cross(s, t));
  if (side[1] < 0) side = [-side[0], -side[1], -side[2]];
  const z = unit(mix(unit(mix(s, t, 1, 1.14)), side, 1, 0.1));
  const x = unit(cross([0, 1, 0], z));
  return { x, y: cross(z, x), z };
})();

/** Turns the globe by `yaw` about its own axis and leans it by `pitch`, as seen from VIEW. */
function turnMatrix(yaw: number, pitch: number) {
  const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const spin = (v: Vec3): Vec3 => [v[0] * c - v[2] * s, v[1], v[0] * s + v[2] * c];
  const x = spin(VIEW.x), y0 = spin(VIEW.y), z0 = spin(VIEW.z);
  const y = mix(y0, z0, cp, -sp), z = mix(y0, z0, sp, cp);
  return new Float32Array([x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]]);
}

export default function AboutGlobe() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [plain, setPlain] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, powerPreference: "low-power" });
    let scene = gl && buildScene(gl);
    if (!gl || !scene) {
      setPlain(true); // eslint-disable-line react-hooks/set-state-in-effect -- only known once the canvas exists
      return;
    }

    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let frame = 0;
    let time = 0; // seconds the globe has been on screen; it picks up where it left off
    let last = 0;
    let yaw = 0, pitch = 0, speed = 0;
    let grabbed: { id: number; x: number; y: number } | null = null;
    let released = -Infinity;

    const draw = () => {
      const w = canvas.width, h = canvas.height;
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT);
      // Sways around the route instead of spinning it out of view.
      const sway = still.matches ? 0 : 0.13 * Math.sin(time / 7) - 0.04;
      const turn = turnMatrix(yaw + sway, pitch);
      const shown = still.matches ? 4.2 : time;
      for (const paint of scene!) paint(turn, w, h, shown);
    };
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      time += dt;
      if (!grabbed) {
        yaw += speed * dt;
        speed *= Math.exp(-dt * 2.6);
        // Two seconds after being let go, it finds its way back to the route.
        if (now - released > 2000) {
          const back = Math.exp(-dt * 1.1);
          yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw)) * back;
          pitch *= back;
        }
      }
      draw();
      frame = requestAnimationFrame(tick);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!visible || !scene) return;
      if (still.matches) { draw(); return; }
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };

    const fit = new ResizeObserver(() => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (scene) draw();
    });
    fit.observe(canvas);
    const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; run(); }, { threshold: 0.08 });
    seen.observe(canvas);

    // Sideways drags turn the globe; up and down stays with the page on touch screens.
    const down = (e: PointerEvent) => {
      if (e.button || still.matches) return;
      grabbed = { id: e.pointerId, x: e.clientX, y: e.clientY };
      speed = 0;
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!grabbed || e.pointerId !== grabbed.id) return;
      const dx = ((e.clientX - grabbed.x) / canvas.clientWidth) * 2.6;
      yaw += dx;
      speed = speed * 0.7 + dx * 60 * 0.3;
      if (e.pointerType === "mouse") pitch = Math.max(-0.5, Math.min(0.5, pitch - ((e.clientY - grabbed.y) / canvas.clientHeight) * 2));
      grabbed = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const up = () => {
      if (!grabbed) return;
      grabbed = null;
      speed = Math.max(-2.5, Math.min(2.5, speed));
      released = performance.now();
    };
    const lost = (e: Event) => { e.preventDefault(); scene = null; run(); };
    const restored = () => { scene = buildScene(gl); run(); };

    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    still.addEventListener("change", run);
    return () => {
      cancelAnimationFrame(frame);
      fit.disconnect();
      seen.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      still.removeEventListener("change", run);
    };
  }, []);

  if (plain) return <div className={styles.plainGlobe} aria-hidden="true" />;
  return <canvas ref={ref} className={styles.canvas} aria-hidden="true" />;
}
