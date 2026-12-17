"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import type PriceChartPlot from "./PriceChartPlot";

const Plot = dynamic(() => import("./PriceChartPlot"), { ssr: false });

/**
 * Downloads and draws the chart only when the card comes near the screen, so the
 * chart library never delays the first view of the page. The container keeps its
 * height meanwhile, so nothing moves when it appears.
 */
export default function PriceChartLazyPlot(props: ComponentProps<typeof PriceChartPlot>) {
  const holder = useRef<HTMLDivElement>(null);
  // Browsers without IntersectionObserver (very old) just draw it straight away.
  const [near, setNear] = useState(() => typeof window !== "undefined" && !("IntersectionObserver" in window));

  useEffect(() => {
    const el = holder.current;
    if (!el || near) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setNear(true); io.disconnect(); }
    }, { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  return (
    <div ref={holder} style={{ width: "100%", height: "100%" }}>
      {near ? <Plot {...props} /> : null}
    </div>
  );
}
