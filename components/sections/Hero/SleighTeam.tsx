"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";
import styles from "./Hero.module.css";

/**
 * New Year week only: Santa's sleigh, pulled by two galloping reindeer, rides along the
 * rate board's bottom line (lib/seasonal/summer-new-year.ts). The sprite is a strip of
 * 12 frames of one gallop stride; CSS steps through it and moves the team across.
 *
 * The crossing time follows the line's width so the team always moves one stride
 * (STRIDE of the sprite's width) per gallop cycle, and the hooves don't slide.
 */
const STRIDE = 0.4947;
const GALLOP_SECONDS = 0.5;

export default function SleighTeam() {
  const trackRef = useRef<HTMLSpanElement>(null);
  const rideRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const track = trackRef.current;
    const ride = rideRef.current;
    if (!track || !ride) return;
    const fit = () => {
      const w = ride.offsetWidth;
      if (!w) return;
      const seconds = ((track.offsetWidth + w) * GALLOP_SECONDS) / (STRIDE * w);
      // The run takes half the loop; the team waits off the line for the other half.
      track.style.setProperty("--sleigh-loop", `${(2 * seconds).toFixed(2)}s`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(track);
    return () => ro.disconnect();
  }, []);

  return (
    <span ref={trackRef} className={styles.sleighTrack} aria-hidden="true">
      <span ref={rideRef} className={styles.sleighRide}>
        <span className={styles.sleighTeam}>
          <Image src="/images/seasonal/santa-team.webp" alt="" width={3600} height={134} unoptimized loading="lazy" className={styles.sleighStrip} />
        </span>
      </span>
    </span>
  );
}
