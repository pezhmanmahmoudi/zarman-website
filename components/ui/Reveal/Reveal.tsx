"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";

/** True once the element has come within `margin` of the screen (then stays true). */
export function useNearView(ref: RefObject<Element | null>, { amount = 0, margin = "0px" }: { amount?: number; margin?: string } = {}) {
  // Browsers without IntersectionObserver (very old) show everything straight away.
  const [seen, setSeen] = useState(() => typeof window !== "undefined" && !("IntersectionObserver" in window));
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setSeen(true); io.disconnect(); }
    }, { threshold: amount, rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen, amount, margin]);
  return seen;
}

const EASE = "cubic-bezier(0.16, 1, 0.3, 1)";

type RevealProps = {
  as?: "div" | "p" | "span" | "h2" | "article";
  /** Starting offset (px), scale and blur; the element settles to none of these. */
  from?: { x?: number; y?: number; scale?: number; blur?: number };
  duration?: number;
  delay?: number;
  /** Share of the element that must be visible before it animates (0 = any part). */
  amount?: number;
  className?: string;
  id?: string;
  children?: ReactNode;
  [data: `data-${string}`]: string | undefined;
};

/**
 * Fades and slides its content in the first time it scrolls into view. A small
 * stand-in for the animation library these sections used before: same motion,
 * a fraction of the download.
 */
export default function Reveal({ as = "div", from = {}, duration = 0.8, delay = 0, amount = 0, className, children, ...rest }: RevealProps) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useNearView(ref, { amount });
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (mq.matches) setReduce(true); // eslint-disable-line react-hooks/set-state-in-effect -- one-off read of a browser setting after hydration
  }, []);

  const { x = 0, y = 0, scale = 1, blur = 0 } = from;
  const shown = seen || reduce;
  const style: CSSProperties = shown
    ? {
        opacity: 1,
        transform: "none",
        filter: blur ? "blur(0px)" : undefined,
        transition: reduce ? undefined : ["opacity", "transform", ...(blur ? ["filter"] : [])].map((p) => `${p} ${duration}s ${EASE} ${delay}s`).join(", "),
      }
    : {
        opacity: 0,
        transform: `translate(${x}px, ${y}px)${scale !== 1 ? ` scale(${scale})` : ""}`,
        filter: blur ? `blur(${blur}px)` : undefined,
      };

  // One element type for typing purposes; the real tag comes from `as`.
  const Tag = as as "div";
  return <Tag ref={ref} className={className} style={style} {...rest}>{children}</Tag>;
}
