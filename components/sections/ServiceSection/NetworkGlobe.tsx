"use client";

import { useEffect, useRef } from "react";
import styles from "./NetworkGlobe.module.css";

/*
 * Rotating wireframe globe, drawn without WebGL.
 *
 * The same geometry three.js used (icosahedron, detail 2) is projected with the
 * same camera (z = 6, 45° fov). The server renders it as a static SVG so the orb
 * is in the very first paint; on the client a 2D canvas takes over on its first
 * frame, at the identical starting pose, and keeps it turning while on screen.
 *
 * The strands take the silk's colours from where they stand on screen, near ones
 * strong and far ones faint. `tone` washes the whole ball in one colour and turns
 * it faster, while the service of that colour is being looked at.
 */

type Vec3 = [number, number, number];

const RADIUS = 2.25;
const CAMERA_Z = 6;
const TAN_HALF_FOV = Math.SQRT2 - 1; // tan(22.5°), exact and identical on server and client
const SPIN_Y = 0.18; // rad/s
const SPIN_X = 0.07; // rad/s
const SPIN_LIVE = 3.2; // times faster while a service is active
/** Cyan, indigo, fuchsia, rose: the silk, from the upper left to the lower right. */
const SILK: Vec3[] = [[6, 182, 212], [79, 70, 229], [192, 38, 211], [251, 113, 133]];
const STOPS = [0.08, 0.4, 0.7, 0.95];
const FAR_ALPHA = 0.2;
const NEAR_ALPHA = 0.95;
const POINT_RADIUS = 1.7;

const T = (1 + Math.sqrt(5)) / 2;
const ICO_VERTICES: Vec3[] = [
  [-1, T, 0], [1, T, 0], [-1, -T, 0], [1, -T, 0],
  [0, -1, T], [0, 1, T], [0, -1, -T], [0, 1, -T],
  [T, 0, -1], [T, 0, 1], [-T, 0, -1], [-T, 0, 1],
];
const ICO_FACES = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Subdivides like three's PolyhedronGeometry, then dedupes shared vertices and edges. */
function buildSphere(detail: number) {
  const vertices: Vec3[] = [];
  const index = new Map<string, number>();
  const edges = new Set<string>();

  const add = (v: Vec3) => {
    const length = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    const p: Vec3 = [(v[0] / length) * RADIUS, (v[1] / length) * RADIUS, (v[2] / length) * RADIUS];
    const key = p.map((n) => n.toFixed(5)).join();
    let i = index.get(key);
    if (i === undefined) {
      i = vertices.push(p) - 1;
      index.set(key, i);
    }
    return i;
  };
  const link = (a: number, b: number) => edges.add(a < b ? `${a}-${b}` : `${b}-${a}`);

  const cols = detail + 1;
  for (const [ia, ib, ic] of ICO_FACES) {
    const [a, b, c] = [ICO_VERTICES[ia], ICO_VERTICES[ib], ICO_VERTICES[ic]];
    const grid: number[][] = [];
    for (let i = 0; i <= cols; i++) {
      const aj = lerp(a, c, i / cols);
      const bj = lerp(b, c, i / cols);
      const rows = cols - i;
      grid[i] = [];
      for (let j = 0; j <= rows; j++) grid[i][j] = add(rows === 0 ? aj : lerp(aj, bj, j / rows));
    }
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < 2 * (cols - i) - 1; j++) {
        const k = Math.floor(j / 2);
        const tri = j % 2 === 0
          ? [grid[i][k + 1], grid[i + 1][k], grid[i][k]]
          : [grid[i][k + 1], grid[i + 1][k + 1], grid[i + 1][k]];
        link(tri[0], tri[1]);
        link(tri[1], tri[2]);
        link(tri[2], tri[0]);
      }
    }
  }

  return {
    vertices,
    edges: Array.from(edges, (e) => e.split("-").map(Number) as [number, number]),
  };
}

const MESH = buildSphere(2);
const POINTS = buildSphere(1).vertices;

/** Euler XYZ rotation (three's default) then perspective; returns [x, y] in [-1, 1], y down, and depth. */
function project(v: Vec3, cosX: number, sinX: number, cosY: number, sinY: number): Vec3 {
  const x1 = v[0] * cosY + v[2] * sinY;
  const z1 = -v[0] * sinY + v[2] * cosY;
  const y2 = v[1] * cosX - z1 * sinX;
  const z2 = v[1] * sinX + z1 * cosX;
  const scale = 1 / ((CAMERA_Z - z2) * TAN_HALF_FOV);
  return [x1 * scale, -y2 * scale, z2];
}

// Starting pose (no rotation), as SVG path data in a 200×200 box. Only exact
// arithmetic is used, so server and client produce the same string.
const POSTER = (() => {
  const at = (v: Vec3) => project(v, 1, 0, 1, 0).slice(0, 2).map((n) => (100 + n * 100).toFixed(1)).join(" ");
  const shown = MESH.vertices.map(at);
  const path = (near: boolean) => MESH.edges
    .filter(([a, b]) => (MESH.vertices[a][2] + MESH.vertices[b][2] > 0) === near)
    .map(([a, b]) => `M${shown[a]}L${shown[b]}`).join("");
  return { far: path(false), near: path(true), points: POINTS.filter((v) => v[2] > 0).map((v) => `M${at(v)}h0`).join("") };
})();

const rgb = (c: Vec3) => `rgb(${c.map(Math.round).join(",")})`;

export default function NetworkGlobe({ tone }: { tone?: Vec3 | null }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const toneRef = useRef<Vec3 | null>(null);

  useEffect(() => { toneRef.current = tone ?? null; }, [tone]);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    // Reduced motion keeps the static poster.
    if (!root || !canvas || !ctx || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let width = 0;
    let height = 0;
    let rotX = 0;
    let rotY = 0;
    let last = 0;
    let frame = 0;
    let onScreen = false;
    let live = 0; // 0 = the silk's own colours, 1 = fully in the active tone
    let wash: Vec3 = SILK[1];

    const draw = () => {
      if (!width || !height) return;
      const half = Math.min(width, height) / 2;
      const cx = width / 2;
      const cy = height / 2;
      const [cosX, sinX, cosY, sinY] = [Math.cos(rotX), Math.sin(rotX), Math.cos(rotY), Math.sin(rotY)];
      const shown = MESH.vertices.map((v) => project(v, cosX, sinX, cosY, sinY));

      const ink = ctx.createLinearGradient(cx - half * 0.75, cy - half * 0.75, cx + half * 0.75, cy + half * 0.75);
      SILK.forEach((c, i) => ink.addColorStop(STOPS[i], rgb(lerp(c, wash, live * 0.82))));

      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = ink;
      ctx.fillStyle = ink;
      ctx.lineWidth = 1.1;
      // Two strokes, far side then near side: depth for the price of one extra path.
      for (const near of [false, true]) {
        ctx.beginPath();
        for (const [a, b] of MESH.edges) {
          if ((shown[a][2] + shown[b][2] > 0) !== near) continue;
          ctx.moveTo(cx + shown[a][0] * half, cy + shown[a][1] * half);
          ctx.lineTo(cx + shown[b][0] * half, cy + shown[b][1] * half);
        }
        ctx.globalAlpha = near ? NEAR_ALPHA : FAR_ALPHA;
        ctx.stroke();
      }

      ctx.beginPath();
      for (const v of POINTS) {
        const [x, y, z] = project(v, cosX, sinX, cosY, sinY);
        if (z <= 0) continue;
        ctx.moveTo(cx + x * half + POINT_RADIUS, cy + y * half);
        ctx.arc(cx + x * half, cy + y * half, POINT_RADIUS, 0, Math.PI * 2);
      }
      ctx.globalAlpha = 1;
      ctx.fill();

      // The canvas now matches the poster; swap without a flash.
      root.dataset.live = "true";
    };

    const tick = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
      last = now;
      if (toneRef.current) wash = toneRef.current;
      live += ((toneRef.current ? 1 : 0) - live) * Math.min(1, dt * 5);
      const speed = 1 + (SPIN_LIVE - 1) * live;
      rotY += dt * SPIN_Y * speed;
      rotX += dt * SPIN_X * speed;
      draw();
      frame = requestAnimationFrame(tick);
    };

    const start = () => {
      if (frame || !onScreen) return;
      last = 0;
      frame = requestAnimationFrame(tick);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw();
    };

    const sizeObserver = new ResizeObserver(resize);
    sizeObserver.observe(canvas);
    // Only spin while visible.
    const viewObserver = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      if (onScreen) start();
      else stop();
    });
    viewObserver.observe(canvas);

    return () => {
      stop();
      sizeObserver.disconnect();
      viewObserver.disconnect();
      delete root.dataset.live;
    };
  }, []);

  return (
    <div ref={rootRef} className={styles.globe} aria-hidden="true">
      <svg className={styles.poster} viewBox="0 0 200 200" fill="none" stroke="url(#zrOrbInk)" focusable="false">
        <defs>
          <linearGradient id="zrOrbInk" gradientUnits="userSpaceOnUse" x1="25" y1="25" x2="175" y2="175">
            {SILK.map((c, i) => <stop key={i} offset={STOPS[i]} stopColor={rgb(c)} />)}
          </linearGradient>
        </defs>
        <path d={POSTER.far} opacity={FAR_ALPHA} strokeWidth={1.1} vectorEffect="non-scaling-stroke" />
        <path d={POSTER.near} opacity={NEAR_ALPHA} strokeWidth={1.1} vectorEffect="non-scaling-stroke" />
        <path d={POSTER.points} strokeWidth={POINT_RADIUS * 2} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <canvas ref={canvasRef} className={styles.canvas} />
    </div>
  );
}
