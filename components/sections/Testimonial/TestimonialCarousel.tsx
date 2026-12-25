"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { Pause, Play, Star } from "lucide-react";
import Frame from "@/components/ui/Frame/Frame";
import { useOnScreen } from "@/components/ui/Live/useLive";
import shared from "@/components/ui/Section/Section.module.css";
import { formatLocalizedNumber } from "@/lib/numbers";
import styles from "./TestimonialSection.module.css";

export interface Review {
  name: string;
  text: string;
  rating: number;
}
type Placed = { review: Review; order: number };

const Stars = ({ value, size }: { value: number; size: number }) => (
  <span className={styles.stars}>
    {[1, 2, 3, 4, 5].map((star) => (
      <Star key={star} size={size} strokeWidth={1.5} fill={star <= value ? "currentColor" : "none"} aria-hidden="true" />
    ))}
  </span>
);

const HUES = ["6, 148, 178", "79, 70, 229", "192, 38, 211", "225, 61, 104"];

/** `copy` repeats a review to close the loop; screen readers only meet the first one. */
function Card({ review, order, copy }: Placed & { copy?: boolean }) {
  return (
    <figure className={styles.review} style={{ "--hue": HUES[order % HUES.length] } as CSSProperties}>
      <Stars value={review.rating} size={16} />
      <blockquote className={styles.quote}><p dir="auto">{review.text}</p></blockquote>
      <figcaption className={styles.author}>
        <span className={styles.initial} aria-hidden="true">{review.name.charAt(0).toUpperCase()}</span>
        {copy ? <span className={styles.name} dir="auto">{review.name}</span> : <h4 className={styles.name} dir="auto">{review.name}</h4>}
      </figcaption>
    </figure>
  );
}

function Stack({ items, copy }: { items: Placed[]; copy?: boolean }) {
  return (
    <div className={styles.stack} aria-hidden={copy || undefined}>
      {items.map((item) => <Card key={item.order} {...item} copy={copy} />)}
    </div>
  );
}

const COLUMNS = 3;

/** About how tall a card will be, in lines. */
const height = (item: Placed) => 5 + Math.ceil(item.review.text.length / 38);
const inOrder = (groups: Placed[][]) => groups
  .map((group) => group.sort((a, b) => a.order - b.order))
  .sort((a, b) => a[0].order - b[0].order);

/** Three columns that end at about the same height, newest first in each. */
function toColumns(items: Placed[]) {
  const columns = Array.from({ length: Math.min(COLUMNS, items.length) }, () => ({ height: 0, items: [] as Placed[] }));
  for (const item of [...items].sort((a, b) => height(b) - height(a))) {
    const shortest = columns.reduce((min, column) => (column.height < min.height ? column : min));
    shortest.items.push(item);
    shortest.height += height(item);
  }
  return inOrder(columns.map((column) => column.items));
}

/** For the single row: short reviews share a stack, none much taller than the longest one. */
function toStacks(items: Placed[]) {
  const limit = Math.max(...items.map(height)) + 1;
  const stacks: { height: number; items: Placed[] }[] = [];
  for (const item of [...items].sort((a, b) => height(b) - height(a))) {
    const open = stacks.find((stack) => stack.height + height(item) <= limit);
    if (open) { open.items.push(item); open.height += height(item); }
    else stacks.push({ height: height(item), items: [item] });
  }
  return inOrder(stacks.map((stack) => stack.items));
}

type Mode = "still" | "columns" | "row";

function subscribe(onChange: () => void) {
  const queries = ["(min-width: 1024px)", "(prefers-reduced-motion: reduce)"].map((q) => window.matchMedia(q));
  queries.forEach((q) => q.addEventListener("change", onChange));
  return () => queries.forEach((q) => q.removeEventListener("change", onChange));
}
function readMode(): Mode {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return "still";
  return window.matchMedia("(min-width: 1024px)").matches ? "columns" : "row";
}

const SPEED = 26; // px a second

type LoopProps = { groups: Placed[][]; across?: boolean; back?: boolean; playing: boolean };

/**
 * An endless, unhurried run of cards. The browser's compositor moves it, so it costs the
 * page nothing while it plays. It slows to a stop when `playing` turns false, and a
 * horizontal run can be pushed along with a finger.
 */
function Loop({ groups, across, back, playing }: LoopProps) {
  const ref = useRef<HTMLDivElement>(null);
  const run = useRef<Animation | null>(null);
  const wanted = useRef(playing);
  const copies = across ? 2 : 3;

  // Eases the run's pace towards a target, so it never jerks to a halt.
  const pace = useRef(0);
  const easeTo = useCallback((target: number) => {
    cancelAnimationFrame(pace.current);
    const step = () => {
      const animation = run.current;
      if (!animation) return;
      const next = animation.playbackRate + (target - animation.playbackRate) * 0.12;
      const done = Math.abs(target - next) < 0.02;
      animation.playbackRate = done ? target : next;
      if (!done) pace.current = requestAnimationFrame(step);
      else if (target === 0) animation.pause();
    };
    if (target !== 0) run.current?.play();
    pace.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => {
    const track = ref.current;
    if (!track?.animate) return;
    const start = () => {
      const size = (across ? track.scrollWidth : track.scrollHeight) / copies;
      if (!size) return;
      const progress = run.current?.effect?.getComputedTiming().progress ?? 0;
      run.current?.cancel();
      const sign = across && getComputedStyle(track).direction === "rtl" ? 1 : -1;
      const end = across ? `translate3d(${sign * size}px, 0, 0)` : `translate3d(0, ${-size}px, 0)`;
      const frames = [{ transform: "translate3d(0, 0, 0)" }, { transform: end }];
      const duration = (size / SPEED) * 1000;
      const animation = track.animate(back ? frames.reverse() : frames, { duration, iterations: Infinity });
      animation.currentTime = progress * duration;
      if (!wanted.current) { animation.playbackRate = 0; animation.pause(); }
      run.current = animation;
    };
    const resize = new ResizeObserver(start);
    resize.observe(track);
    return () => { resize.disconnect(); cancelAnimationFrame(pace.current); run.current?.cancel(); run.current = null; };
  }, [across, back, copies]);

  useEffect(() => { wanted.current = playing; easeTo(playing ? 1 : 0); }, [playing, easeTo]);

  // Swiping: the run follows the finger, then glides back to its own pace.
  useEffect(() => {
    const track = ref.current;
    if (!across || !track) return;
    const sign = getComputedStyle(track).direction === "rtl" ? 1 : -1;
    let held: { id: number; x: number; at: number } | null = null;
    let flick = 0;
    const down = (e: PointerEvent) => {
      if (e.button || !run.current) return;
      cancelAnimationFrame(pace.current);
      held = { id: e.pointerId, x: e.clientX, at: e.timeStamp };
      flick = 0;
      run.current.playbackRate = 0;
    };
    const move = (e: PointerEvent) => {
      const animation = run.current;
      if (!held || e.pointerId !== held.id || !animation) return;
      const moved = (e.clientX - held.x) * sign;
      const duration = (animation.effect?.getComputedTiming().duration as number) || 1;
      const next = (Number(animation.currentTime) || 0) + (moved / SPEED) * 1000;
      animation.currentTime = ((next % duration) + duration) % duration;
      const dt = Math.max(e.timeStamp - held.at, 1);
      flick = flick * 0.6 + ((moved / dt) * 1000 / SPEED) * 0.4;
      held = { id: e.pointerId, x: e.clientX, at: e.timeStamp };
      if (e.pointerType !== "touch" || Math.abs(moved) > 2) track.setPointerCapture(e.pointerId);
    };
    const up = () => {
      if (!held || !run.current) return;
      held = null;
      run.current.playbackRate = Math.max(-60, Math.min(60, flick));
      easeTo(wanted.current ? 1 : 0);
    };
    track.addEventListener("pointerdown", down);
    track.addEventListener("pointermove", move);
    track.addEventListener("pointerup", up);
    track.addEventListener("pointercancel", up);
    return () => {
      track.removeEventListener("pointerdown", down);
      track.removeEventListener("pointermove", move);
      track.removeEventListener("pointerup", up);
      track.removeEventListener("pointercancel", up);
    };
  }, [across, easeTo]);

  return (
    <div className={styles.lane}>
      <div ref={ref} className={styles.track}>
        {Array.from({ length: copies }, (_, copy) => groups.map((group) => (
          <Stack key={`${copy}-${group[0].order}`} items={group} copy={copy > 0} />
        )))}
      </div>
    </div>
  );
}

/**
 * Every approved review. They drift past in three columns on a computer and in one row
 * on phones, and wait under the pointer, on request, or off screen. Without scripts, with
 * reduced motion or with only a few reviews they simply stand side by side.
 */
export default function TestimonialCarousel({ locale, reviews }: { locale: string; reviews: Review[] }) {
  const isEn = locale === "en";
  const total = reviews.length;
  const avg = total ? Number((reviews.reduce((sum, review) => sum + review.rating, 0) / total).toFixed(1)) : 0;
  const items = reviews.map((review, order) => ({ review, order }));

  const windowRef = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(windowRef, "80px 0px");
  const [held, setHeld] = useState(false);
  const [paused, setPaused] = useState(false);
  const wide = useSyncExternalStore<Mode>(subscribe, readMode, () => "still");
  const mode: Mode = total < (wide === "columns" ? COLUMNS * 2 : 3) ? "still" : wide;
  const playing = onScreen && !held && !paused;

  return (
    <section className={`${shared.section} ${styles.section}`} aria-labelledby="test-title">
      <Frame />
      <div className={shared.container}>
        <div className={shared.head}>
          <h2 id="test-title" className={shared.title}>{isEn ? "Trust We've Built" : "اعتمادی که ساخته‌ایم"}</h2>
          <div className={styles.aside}>
            <div className={styles.score}>
              <Stars value={Math.round(avg)} size={22} />
              <span>
                {isEn
                  ? <><strong>{avg.toLocaleString("en-AU")} out of 5</strong> (based on {total.toLocaleString("en-AU")} reviews)</>
                  : <><strong>{formatLocalizedNumber(avg, "fa")} از ۵</strong> (بر اساس {formatLocalizedNumber(total, "fa")} نظر ثبت شده)</>}
              </span>
            </div>
            {mode !== "still" && (
              <button
                type="button"
                className={styles.pause}
                onClick={() => setPaused((value) => !value)}
                aria-label={paused ? (isEn ? "Play the reviews" : "ادامه حرکت نظرها") : (isEn ? "Pause the reviews" : "توقف حرکت نظرها")}
              >
                {paused ? <Play size={17} fill="currentColor" aria-hidden="true" /> : <Pause size={17} fill="currentColor" strokeWidth={1} aria-hidden="true" />}
              </button>
            )}
          </div>
        </div>

        <div
          ref={windowRef}
          className={styles.reviews}
          data-mode={mode}
          data-count={Math.min(total, COLUMNS)}
          onPointerEnter={(e) => { if (e.pointerType === "mouse") setHeld(true); }}
          onPointerLeave={() => setHeld(false)}
        >
          {mode === "row" && <Loop groups={toStacks(items)} across playing={playing} />}
          {mode === "columns" && toColumns(items).map((column, i) => (
            <Loop key={column[0].order} groups={[column]} back={i % 2 === 1} playing={playing} />
          ))}
          {mode === "still" && toColumns(items).map((column) => (
            <Stack key={column[0].order} items={column} />
          ))}
        </div>
      </div>
    </section>
  );
}
