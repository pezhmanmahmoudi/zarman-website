"use client";

import { useEffect, useState } from "react";
import styles from "./AuthArtwork.module.css";

export type Scene = "day" | "dusk" | "ulu-off" | "ulu-on";

const FILES: Record<Scene, string> = {
  day: "dmv-day",
  dusk: "dmv-dusk",
  "ulu-off": "ulu-off",
  "ulu-on": "ulu-on",
};

/**
 * Zarman's own paper-model artwork behind the sign-in card:
 * Damavand by day, Damavand at dusk (while the password is typed),
 * and Uluru whose lanterns light up once the customer is signed in.
 * Only the day scene loads up front; the others load after it.
 */
export default function AuthArtwork({ scene }: { scene: Scene }) {
  const [extras, setExtras] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setExtras(true), 600);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <div className={styles.stack} aria-hidden="true">
      {(Object.keys(FILES) as Scene[]).map((key) => {
        if (key !== "day" && !extras) return null;
        const base = `/images/auth/${FILES[key]}`;
        return (
          <picture key={key} className={`${styles.layer} ${scene === key ? styles.on : ""} ${styles[key.replace("-", "_")] ?? ""}`}>
            <source media="(max-aspect-ratio: 4/5)" srcSet={`${base}-p.webp`} />
            <img src={`${base}-l.webp`} alt="" decoding="async" fetchPriority={key === "day" ? "high" : "low"} />
          </picture>
        );
      })}
      <div className={styles.shade} />
    </div>
  );
}
