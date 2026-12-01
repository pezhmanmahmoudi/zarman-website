"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** Smoothly animates its height when the content inside changes size. */
export default function AutoHeight({ children, className }: { children: ReactNode; className?: string }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | undefined>(undefined);

  useLayoutEffect(() => {
    const el = inner.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setHeight(entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div className={className} style={{ height, overflow: "hidden", transition: "height 0.38s cubic-bezier(0.22, 1, 0.36, 1)" }}>
      <div ref={inner}>{children}</div>
    </div>
  );
}
