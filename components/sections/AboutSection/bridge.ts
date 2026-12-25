/*
 * The lines of the bridge between the two countries. It starts as Si-o-se-pol, the
 * bridge of thirty-three arches in Isfahan, and arrives as the Sydney Harbour Bridge;
 * one deck runs through both. Drawn from the bridges' own proportions (two rows of
 * pointed arches; a 28-panel steel arch, 18 m deep at its crown and 57 m at its feet),
 * with the heights stretched a little.
 *
 * x runs from Isfahan (negative) to Sydney (positive), y is the height above the water,
 * z the depth. The two bridges meet at JOIN.
 */

type P = [number, number, number];

export const JOIN = -0.86;
export const DECK = 0.95;
export const EDGE = 0.42; // half the width of the deck
const WEST = -15, EAST = 21;
const FOOT = -0.03; // everything stands a hair below the water line, so nothing floats

export function buildBridge() {
  const lines: number[] = []; // from (3), to (3), width, strength
  const faces: number[] = []; // corner (3), strength

  const line = (a: P, b: P, width: number, strength: number) => lines.push(...a, ...b, width, strength);
  const path = (points: P[], width: number, strength: number) => {
    for (let i = 1; i < points.length; i++) line(points[i - 1], points[i], width, strength);
  };
  /** A flat face, `low` strong along a-b and `high` along c-d. */
  const face = (a: P, b: P, c: P, d: P, low: number, high: number) =>
    faces.push(...a, low, ...b, low, ...c, high, ...a, low, ...c, high, ...d, high);

  /** A Persian pointed arch standing on `base`. */
  const arch = (x: number, z: number, half: number, base: number, spring: number, rise: number, steps: number) => {
    const points: P[] = [[x - half, base, z]];
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * 2 - 1;
      points.push([x + half * t, spring + rise * (Math.sqrt(1 - t * t) * 0.7 + (1 - Math.abs(t)) * 0.3), z]);
    }
    points.push([x + half, base, z]);
    return points;
  };
  /** The light standing in an opening. */
  const glow = (points: P[], base: number, low: number, high: number) => {
    for (let i = 2; i < points.length - 1; i++) {
      const a = points[i - 1], b = points[i];
      face([a[0], base, a[2]], [b[0], base, b[2]], b, a, low, high);
    }
  };

  // Isfahan
  const BAY = 0.84;
  for (let x = JOIN - BAY / 2; x > WEST; x -= BAY) {
    const lower = arch(x, EDGE, 0.3, FOOT, 0.36, 0.42, 26);
    const upper = arch(x, EDGE, 0.25, DECK + 0.04, 1.16, 0.24, 20);
    glow(lower, FOOT, 0.95, 0.16);
    glow(upper, DECK + 0.04, 0.6, 0.1);
    path(lower, 1.3, 1);
    path(upper, 1.15, 0.95);
    path(arch(x, EDGE, 0.345, FOOT, 0.36, 0.475, 26), 0.8, 0.45);
    // The vault runs back to the far side.
    for (const [z, strength] of [[0.5, 0.42], [0, 0.34], [-0.5, 0.28], [-1, 0.26]]) path(arch(x, EDGE * z, 0.3, FOOT, 0.36, 0.42, 14), 0.8, strength);
    path(arch(x, -EDGE, 0.25, DECK + 0.04, 1.16, 0.24, 12), 0.8, 0.26);
    path(arch(x + BAY / 2, EDGE, 0.055, 0.56, 0.72, 0.09, 8), 0.8, 0.6);
    path(arch(x + BAY / 2, EDGE, 0.05, DECK + 0.1, 1.2, 0.09, 8), 0.8, 0.5);
  }
  for (const [y, width, strength] of [[1.5, 1.4, 1], [1.545, 0.8, 0.6], [DECK - 0.06, 0.8, 0.55]]) {
    line([WEST, y, EDGE], [JOIN, y, EDGE], width, strength);
    line([WEST, y, -EDGE], [JOIN, y, -EDGE], width, strength * 0.4);
  }
  face([WEST, FOOT, EDGE], [JOIN, FOOT, EDGE], [JOIN, 1.5, EDGE], [WEST, 1.5, EDGE], 0.05, 0.12);

  // Sydney
  const START = 0.02, SPAN = 9.6, PANELS = 28;
  const panel = (i: number) => {
    const s = (i / PANELS) * 2 - 1, q = Math.abs(s);
    return { x: START + (SPAN * (s + 1)) / 2, low: 0.02 + 3.24 * (1 - s * s), high: 3.72 - 1.74 * q * q - 0.36 * q ** 6 };
  };
  for (const z of [EDGE, -EDGE]) {
    const near = z > 0 ? 1 : 0.42;
    for (let i = 0; i <= PANELS; i++) {
      const a = panel(i);
      line([a.x, a.low, z], [a.x, a.high, z], 0.9, 0.75 * near);
      line([a.x, a.low, z], [a.x, DECK, z], 0.8, 0.5 * near); // hangers in the middle, posts at the feet
      if (i === PANELS) break;
      const b = panel(i + 1);
      line([a.x, a.low, z], [b.x, b.low, z], 1.9, near);
      line([a.x, a.high, z], [b.x, b.high, z], 1.9, near);
      if (i < PANELS / 2) line([a.x, a.high, z], [b.x, b.low, z], 0.9, 0.6 * near);
      else line([a.x, a.low, z], [b.x, b.high, z], 0.9, 0.6 * near);
      face([a.x, a.low, z], [b.x, b.low, z], [b.x, b.high, z], [a.x, a.high, z], 0.3 * near, 0.06);
      if (z > 0) line([a.x, a.high, i % 2 ? z : -z], [b.x, b.high, i % 2 ? -z : z], 0.7, 0.3);
    }
  }
  for (let i = 0; i <= PANELS; i++) {
    const { x, low, high } = panel(i);
    line([x, high, EDGE], [x, high, -EDGE], 0.8, 0.5);
    if (low > DECK) line([x, low, EDGE], [x, low, -EDGE], 0.8, 0.35);
  }

  // Its four stone pylons
  for (const x of [START - 0.42, START + SPAN + 0.42]) for (const z of [-EDGE - 0.24, EDGE + 0.24]) {
    const near = z > 0 ? 1 : 0.45;
    const ring = ([y, w, d]: number[]): P[] => [[x - w, y, z - d], [x + w, y, z - d], [x + w, y, z + d], [x - w, y, z + d], [x - w, y, z - d]];
    const rings = [[FOOT, 0.25, 0.13], [DECK, 0.225, 0.124], [2, 0.19, 0.117], [2, 0.22, 0.13], [2.22, 0.22, 0.13], [2.29, 0.16, 0.1]].map(ring);
    rings.forEach((points, i) => {
      path(points, 1, 0.85 * near);
      if (i) for (let k = 0; k < 4; k++) line(rings[i - 1][k], points[k], 1.2, 0.95 * near);
    });
    face(rings[0][3], rings[0][2], rings[2][2], rings[2][3], 0.55 * near, 0.18 * near);
  }

  // Its approach, on slim piers
  const LAND = START + SPAN + 0.7;
  for (const z of [EDGE, -EDGE]) {
    const near = z > 0 ? 1 : 0.42;
    for (let x = LAND + 1; x < EAST; x += 1.15) for (const dx of [0, 0.1]) line([x + dx, FOOT, z], [x + dx, DECK - 0.2, z], 1.2, 0.75 * near);
    line([LAND, DECK - 0.2, z], [EAST, DECK - 0.2, z], 0.9, 0.7 * near);
  }
  for (let x = LAND, up = 0; x < EAST; x += 0.23, up ^= 1) line([x, DECK - (up ? 0.2 : 0), EDGE], [x + 0.23, DECK - (up ? 0 : 0.2), EDGE], 0.8, 0.5);

  // One deck for both
  for (const z of [EDGE, -EDGE]) line([JOIN, FOOT, z], [JOIN, 1.5, z], 1.2, z > 0 ? 1 : 0.4);
  for (const [z, width, strength] of [[1, 2, 1], [0.4, 0.9, 0.5], [-0.4, 0.9, 0.5], [-1, 1.4, 0.6]]) line([WEST, DECK, EDGE * z], [EAST, DECK, EDGE * z], width, strength);
  for (let x = JOIN; x < EAST; x += SPAN / PANELS / 2) line([x, DECK, EDGE], [x, DECK, -EDGE], 0.7, 0.28);

  return { lines: new Float32Array(lines), faces: new Float32Array(faces) };
}
