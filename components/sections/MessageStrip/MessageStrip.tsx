"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import { useParams } from "next/navigation";
import {
  BadgePercent,
  CalendarClock,
  CircleCheck,
  Lock,
  Pause,
  PauseCircle,
  Play,
  ShieldCheck,
  Star,
  Sun,
  Users,
  WifiOff,
  Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { PINNED_MESSAGE, stripListSince, stripMessagesAt } from "./messages";
import type { StripIconType, StripMessage } from "./messages";
import { useRoutePolicy } from "@/context/RoutePolicyContext";
import { routeNotice } from "@/lib/requests/route-copy";
import styles from "./MessageStrip.module.css";

// ─── Icon registry ─────────────────────────────────────────────────────────
const ICON_MAP: Record<StripIconType, LucideIcon> = {
  shield: ShieldCheck,
  zap: Zap,
  star: Star,
  percent: BadgePercent,
  lock: Lock,
  users: Users,
  check: CircleCheck,
  calendar: CalendarClock,
  pause: PauseCircle,
  sun: Sun,
  wifiOff: WifiOff,
};

const INTERVAL_MS = 6000;
const SWIPE_THRESHOLD = 40;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

const noSubscription = () => () => {};

function subscribeReducedMotion(onChange: () => void) {
  const mq = window.matchMedia(REDUCED_MOTION);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

export default function MessageStrip({ variant = "dark", renderedAt }: { variant?: "dark" | "light"; renderedAt?: number } = {}) {
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";
  // Dated messages (the fee change, the New Year greeting) follow the clock. The page
  // passes the moment the server drew it, so the first paint matches the server's
  // HTML; once running, the visitor's clock decides. stripListSince only changes
  // when the list does, so this re-renders at most at those moments.
  const listSince = useSyncExternalStore(
    noSubscription,
    () => stripListSince(Date.now()),
    () => stripListSince(renderedAt ?? Date.now()),
  );
  // While a transfer route is closed, that news leads the strip. A pinned notice
  // (the internet outage in Iran) replaces the whole list and stops the rotation.
  const routePolicy = useRoutePolicy();
  const messages = useMemo<StripMessage[]>(() => {
    if (PINNED_MESSAGE) return [PINNED_MESSAGE];
    const dated = stripMessagesAt(listSince);
    const fa = routeNotice(routePolicy, "fa"), en = routeNotice(routePolicy, "en");
    return fa && en ? [{ id: 200, fa: fa.short, en: en.short, icon: "pause" }, ...dated] : dated;
  }, [routePolicy, listSince]);
  const COUNT = messages.length;

  const [{ active, leaving }, setSlides] = useState({ active: 0, leaving: -1 });
  // null = the user hasn't chosen yet, so we follow the OS motion preference.
  const [userPaused, setUserPaused] = useState<boolean | null>(null);
  const [hovered, setHovered] = useState(false);
  const [held, setHeld] = useState(false);
  const [inView, setInView] = useState(true);

  const cardRef = useRef<HTMLDivElement>(null);
  const pointerStartX = useRef<number | null>(null);

  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false
  );
  const paused = userPaused ?? reducedMotion;
  const playing = !paused && !hovered && !held && inView;

  const goTo = useCallback((index: number) => {
    setSlides((s) => (s.active === index ? s : { active: index, leaving: s.active }));
  }, []);

  const step = useCallback((delta: number) => {
    setSlides((s) => ({ active: (s.active + delta + COUNT) % COUNT, leaving: s.active }));
  }, [COUNT]);

  // Stop the clock while the hero is scrolled out of view.
  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { threshold: 0.2 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const handlePointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse") return;
    pointerStartX.current = e.clientX;
    setHeld(true);
  };

  const handlePointerUp = (e: PointerEvent) => {
    if (e.pointerType === "mouse") return;
    setHeld(false);
    if (pointerStartX.current === null) return;
    const dx = e.clientX - pointerStartX.current;
    pointerStartX.current = null;
    if (Math.abs(dx) < SWIPE_THRESHOLD) return;
    // Swiping toward the start of the reading direction advances.
    const forward = isEn ? dx < 0 : dx > 0;
    step(forward ? 1 : -1);
  };

  const handlePointerCancel = () => {
    pointerStartX.current = null;
    setHeld(false);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const forward = (e.key === "ArrowRight") === isEn;
    step(forward ? 1 : -1);
  };

  const activeTone = (messages[active] ?? messages[0]).icon;

  return (
    <div className={`${styles.root} ${variant === "light" ? styles.light : ""}`}>
      <div
        ref={cardRef}
        className={`${styles.card} ${styles[`tone_${activeTone}`]}`}
        dir={isEn ? "ltr" : "rtl"}
        role="region"
        aria-roledescription={isEn ? "carousel" : "نمایشگر پیام"}
        aria-label={isEn ? "Key messages from Zarman" : "پیام‌های کلیدی زرمان"}
        data-playing={playing}
        data-single={COUNT === 1 || undefined}
        style={{ "--duration": `${INTERVAL_MS}ms` } as CSSProperties}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") setHovered(true);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") setHovered(false);
        }}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onKeyDown={handleKeyDown}
      >
        {/* Every slide shares one grid cell, so the card always fits the longest message */}
        <div className={styles.viewport} aria-live={playing ? "off" : "polite"}>
          {messages.map((msg, i) => {
            const Icon = ICON_MAP[msg.icon];
            const state = i === active ? "active" : i === leaving ? "leaving" : "idle";
            return (
              <div
                key={msg.id}
                className={styles.slide}
                data-state={state}
                role="group"
                aria-roledescription={isEn ? "slide" : "پیام"}
                aria-label={isEn ? `${i + 1} of ${COUNT}` : `${i + 1} از ${COUNT}`}
                aria-hidden={i !== active}
              >
                <span
                  className={`${styles.icon} ${styles[`tone_${msg.icon}`]}`}
                  aria-hidden="true"
                >
                  <Icon size={17} strokeWidth={1.9} />
                </span>
                {msg.faSub && msg.enSub ? (
                  <div className={styles.lines}>
                    <p className={styles.text}>{isEn ? msg.en : msg.fa}</p>
                    <p className={styles.sub}>{isEn ? msg.enSub : msg.faSub}</p>
                  </div>
                ) : (
                  <p className={styles.text}>{isEn ? msg.en : msg.fa}</p>
                )}
              </div>
            );
          })}
        </div>

        {COUNT > 1 && (
        <div className={styles.controls}>
          <div
            className={styles.dots}
            role="group"
            aria-label={isEn ? "Choose a message" : "انتخاب پیام"}
          >
            {messages.map((msg, i) => (
              <button
                key={msg.id}
                type="button"
                className={styles.dot}
                onClick={() => goTo(i)}
                aria-label={isEn ? `Show message ${i + 1}` : `نمایش پیام ${i + 1}`}
                aria-current={i === active ? "true" : undefined}
              >
                <span className={styles.dotTrack} aria-hidden="true">
                  {/* The fill's animation is the timer: when it completes, we advance */}
                  {i === active && (
                    <span className={styles.dotFill} onAnimationEnd={() => step(1)} />
                  )}
                </span>
              </button>
            ))}
          </div>

          <button
            type="button"
            className={styles.toggle}
            onClick={() => setUserPaused(!paused)}
            aria-label={
              paused
                ? isEn ? "Play messages" : "پخش خودکار پیام‌ها"
                : isEn ? "Pause messages" : "توقف پیام‌ها"
            }
          >
            {paused ? (
              <Play size={12} fill="currentColor" strokeWidth={0} className={styles.playIcon} />
            ) : (
              <Pause size={12} fill="currentColor" strokeWidth={0} />
            )}
          </button>
        </div>
        )}
      </div>
    </div>
  );
}
