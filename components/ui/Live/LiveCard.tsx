"use client";

import { useRef, type CSSProperties, type ReactNode } from "react";
import { useLive } from "./useLive";

type Props = { hue?: string; className?: string; children: ReactNode; [data: `data-${string}`]: string | undefined };

/** A card that knows it is being looked at. Its styles read `data-live` and `--hue` (an
 *  "r, g, b" triple); arrows inside it (ui/HoverArrow) follow along. */
export default function LiveCard({ hue, className, children, ...data }: Props) {
  const ref = useRef<HTMLElement>(null);
  const live = useLive(ref);
  return (
    <article ref={ref} className={className} data-arrow-host="" data-live={live || undefined} style={hue ? ({ "--hue": hue } as CSSProperties) : undefined} {...data}>
      {children}
    </article>
  );
}
