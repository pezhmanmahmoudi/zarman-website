"use client";

/*
 * A few fireworks of light over the hero's silk for the New Year (see
 * lib/seasonal/summer-new-year.ts). Thin rising trails, then bursts of fine sparks
 * in the summer colours that slow, droop and fade like the real thing.
 *
 * When it plays:
 * - once per device in the New Year week, on the first visit after midnight in Sydney;
 * - live at midnight in Sydney and in Tehran, for anyone on the page then;
 * - with ?fireworks in the address (previews).
 * Never for visitors who ask for reduced motion.
 *
 * Cost: one 2D canvas, about six seconds of drawing, then it is removed. The bursts
 * only open where the silk shows, beside the rate board and away from the words.
 */

import { useEffect, useRef, useState, type RefObject } from "react";
import { NEW_YEAR_MIDNIGHT, SUMMER_NEW_YEAR_ENDS } from "@/lib/seasonal/summer-new-year";

const SEEN_KEY = "zarman:new-year-2027:fireworks";

// Warm gold, coral, turquoise and a pale gold-white: they read on the silk and on white.
const COLOURS = ["#ffc94d", "#ff8a73", "#3fd9c4", "#fff1cc"];

type Spark = {
  x: number; y: number; px: number; py: number;
  vx: number; vy: number;
  age: number; life: number;
  colour: string; width: number; twinkle: boolean;
};
type Rocket = { x: number; y: number; fromY: number; age: number; rise: number; radius: number; colour: string; accent: string };

type Props = {
  /** The hero: the canvas covers it. */
  hostRef: RefObject<HTMLElement | null>;
  /** The silk layer: bursts open only over it. */
  waveRef: RefObject<HTMLElement | null>;
  /** The rate board: bursts may open beside it and hide partly behind it. */
  boardRef: RefObject<HTMLElement | null>;
  /** The words: kept clear. */
  wordsRef: RefObject<HTMLElement | null>;
  /** The silk is mirrored (Persian pages): it sweeps in from the left. */
  mirror: boolean;
};

// Where the silk covers its layer, from the shader's leading edge (SilkWave.tsx):
// the band starts at x = 0.16 + 0.5y + 0.26y² in its own frame.
function onSilk(u: number, v: number, aspect: number, mirror: boolean) {
  const px = mirror ? 1 - u : u;
  const frameX = aspect < 1 ? 0.12 : -0.02;
  const stretch = Math.min(Math.max(aspect, 1), 2.2);
  const qy = v / stretch;
  return px - frameX > 0.16 + 0.5 * qy + 0.26 * qy * qy + 0.06;
}

// Burst points: on the silk, in view, below the header, never on the words, and with
// their centres off the rate board (a burst that opens beside the board half hides
// behind it, like fireworks behind a building). Chosen spread out: each new point is
// the candidate farthest from those already taken.
function pickBursts(host: DOMRect, wave: DOMRect, board: DOMRect | null, words: DOMRect | null, mirror: boolean, count: number) {
  const aspect = wave.height / wave.width;
  const top = Math.max(wave.top, host.top) + 112;
  const bottom = Math.min(wave.bottom, host.bottom, window.innerHeight) - 48;
  const inside = (r: DOMRect | null, x: number, y: number, pad: number) =>
    !!r && x > r.left - pad && x < r.right + pad && y > r.top - pad && y < r.bottom + pad;
  const candidates: { x: number; y: number }[] = [];
  const step = Math.max(24, wave.width / 40);
  for (let y = top; y < bottom; y += step) {
    for (let x = wave.left + step / 2; x < wave.right; x += step) {
      if (!onSilk((x - wave.left) / wave.width, (y - wave.top) / wave.height, aspect, mirror)) continue;
      if (inside(board, x, y, 0) || inside(words, x, y, 36)) continue;
      candidates.push({ x, y });
    }
  }
  if (!candidates.length) return [];
  const picked = [candidates[Math.floor(Math.random() * candidates.length)]];
  while (picked.length < Math.min(count, candidates.length)) {
    let best = candidates[0];
    let bestD = -1;
    for (const c of candidates) {
      const d = Math.min(...picked.map((p) => Math.hypot(p.x - c.x, p.y - c.y)));
      if (d > bestD) { bestD = d; best = c; }
    }
    picked.push(best);
  }
  return picked.map((p) => ({ x: p.x - host.left, y: p.y - host.top }));
}

function shouldPlayOnArrival(now: number) {
  if (now < NEW_YEAR_MIDNIGHT.syd || now >= SUMMER_NEW_YEAR_ENDS) return false;
  try {
    return !window.localStorage.getItem(SEEN_KEY);
  } catch {
    return false;
  }
}

function markSeen() {
  try {
    window.localStorage.setItem(SEEN_KEY, String(Date.now()));
  } catch {
    /* private mode: it may play again, which is harmless */
  }
}

export default function NewYearFireworks({ hostRef, waveRef, boardRef, wordsRef, mirror }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Each show gets a new number, so the canvas mounts fresh for it.
  const [show, setShow] = useState(0);

  // Decide when to play.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timers: number[] = [];
    const play = (delay: number) => timers.push(window.setTimeout(() => setShow((n) => n + 1), delay));

    const forced = new URLSearchParams(window.location.search).has("fireworks");
    const now = Date.now();
    // After the hero's own entrance has settled.
    if (forced || shouldPlayOnArrival(now)) {
      if (!forced) markSeen();
      play(1600);
    }

    // Midnight in Sydney, then in Tehran, while the page is open. A hidden tab
    // waits until it is shown again (within ten minutes of midnight).
    for (const at of [NEW_YEAR_MIDNIGHT.syd, NEW_YEAR_MIDNIGHT.thr]) {
      const wait = at - now;
      if (wait <= 0 || wait > 86_400_000) continue;
      timers.push(window.setTimeout(() => {
        const go = () => {
          if (Date.now() - at > 600_000) return;
          markSeen();
          setShow((n) => n + 1);
        };
        if (!document.hidden) go();
        else document.addEventListener("visibilitychange", function once() {
          if (document.hidden) return;
          document.removeEventListener("visibilitychange", once);
          go();
        });
      }, wait));
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  // Play one show.
  useEffect(() => {
    if (!show) return;
    const canvas = canvasRef.current;
    const host = hostRef.current;
    const wave = waveRef.current;
    if (!canvas || !host || !wave) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const hostRect = host.getBoundingClientRect();
    const narrow = hostRect.width < 700;
    const bursts = pickBursts(
      hostRect,
      wave.getBoundingClientRect(),
      boardRef.current?.getBoundingClientRect() ?? null,
      wordsRef.current?.getBoundingClientRect() ?? null,
      mirror,
      narrow ? 4 : 5,
    );
    if (!bursts.length) {
      setShow(0);
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(hostRect.width * dpr);
    canvas.height = Math.round(hostRect.height * dpr);
    ctx.scale(dpr, dpr);
    ctx.lineCap = "round";

    const scale = narrow ? 0.72 : 1;
    const rockets: Rocket[] = [];
    const sparks: Spark[] = [];
    // Launch times (s): a loose rhythm, not a metronome.
    const launches = [0, 0.55, 1.25, 1.75, 2.6].slice(0, bursts.length);
    let next = 0;
    let t = 0;
    let last = 0;
    let frame = 0;

    const burst = (r: Rocket) => {
      const n = Math.round((narrow ? 64 : 96) + Math.random() * 20);
      const k = 2.4; // drag: a spark travels about v0 / k before it hangs
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.12;
        const speed = r.radius * k * (0.82 + Math.random() * 0.22);
        sparks.push({
          x: r.x, y: r.y, px: r.x, py: r.y,
          vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
          age: 0, life: 1.5 + Math.random() * 0.7,
          colour: Math.random() < 0.22 ? r.accent : r.colour,
          width: 1.5 + Math.random() * 0.7,
          twinkle: Math.random() < 0.35,
        });
      }
    };

    const step = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 1 / 60;
      last = now;
      t += dt;

      while (next < launches.length && t >= launches[next]) {
        const b = bursts[next];
        const colour = COLOURS[next % 3];
        rockets.push({
          x: b.x, y: b.y, fromY: b.y + (narrow ? 120 : 190), age: 0, rise: 0.5 + Math.random() * 0.15,
          radius: (108 + Math.random() * 40) * scale, colour, accent: COLOURS[3],
        });
        next++;
      }

      // Fade what is already drawn, so every spark leaves a short trail.
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = `rgba(0, 0, 0, ${(1 - Math.pow(0.8, dt * 60)).toFixed(3)})`;
      ctx.fillRect(0, 0, hostRect.width, hostRect.height);
      ctx.globalCompositeOperation = "source-over";

      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        const p0 = Math.min(r.age / r.rise, 1);
        r.age += dt;
        const p1 = Math.min(r.age / r.rise, 1);
        const ease = (p: number) => 1 - (1 - p) * (1 - p);
        ctx.strokeStyle = r.accent;
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(r.x, r.fromY + (r.y - r.fromY) * ease(p0));
        ctx.lineTo(r.x, r.fromY + (r.y - r.fromY) * ease(p1));
        ctx.stroke();
        if (p1 >= 1) {
          burst(r);
          rockets.splice(i, 1);
        }
      }

      const drag = Math.exp(-2.4 * dt);
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.age += dt;
        if (s.age >= s.life) {
          sparks.splice(i, 1);
          continue;
        }
        s.px = s.x;
        s.py = s.y;
        s.vx *= drag;
        s.vy = s.vy * drag + 70 * scale * dt; // gravity: the sparks droop as they slow
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const fade = Math.pow(1 - s.age / s.life, 1.5);
        const flicker = s.twinkle && s.age > s.life * 0.55 ? 0.35 + 0.65 * Math.random() : 1;
        // A soft halo, then the bright core.
        ctx.strokeStyle = s.colour;
        ctx.beginPath();
        ctx.moveTo(s.px, s.py);
        ctx.lineTo(s.x, s.y);
        ctx.globalAlpha = 0.28 * fade * flicker;
        ctx.lineWidth = s.width * 3.2;
        ctx.stroke();
        ctx.globalAlpha = fade * flicker;
        ctx.lineWidth = s.width * (0.6 + 0.4 * fade);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      if (next < launches.length || rockets.length || sparks.length || t < 0.4) {
        frame = requestAnimationFrame(step);
      } else {
        // Let the last trails fade, then remove the canvas.
        frame = window.setTimeout(() => setShow(0), 400) as unknown as number;
      }
    };
    frame = requestAnimationFrame(step);

    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(frame);
    };
  }, [show, hostRef, waveRef, boardRef, wordsRef, mirror]);

  if (!show) return null;
  return (
    <canvas
      key={show}
      ref={canvasRef}
      aria-hidden="true"
      // Screen blending: the sparks add light to the silk under them, like fireworks
      // over water, and fade out over plain white.
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 0, mixBlendMode: "screen" }}
    />
  );
}
