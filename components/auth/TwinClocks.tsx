"use client";

import { useEffect, useState } from "react";
import styles from "./TwinClocks.module.css";

const CITIES = [
  { name: "Sydney", zone: "Australia/Sydney" },
  { name: "Tehran", zone: "Asia/Tehran" },
] as const;

function format(date: Date, zone: string) {
  const time = new Intl.DateTimeFormat("en-AU", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
  const day = new Intl.DateTimeFormat("en-AU", { timeZone: zone, weekday: "short" }).format(date);
  return { time, day };
}

/** Local time in Sydney and Tehran, joined by a line a small light travels along. */
export default function TwinClocks({ compact = false }: { compact?: boolean }) {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 20_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, []);

  return (
    <div className={`${styles.clocks} ${compact ? styles.compact : ""}`} aria-label="Local time in Sydney and Tehran">
      {CITIES.map((city, i) => {
        const value = now ? format(now, city.zone) : null;
        return (
          <div key={city.name} className={`${styles.city} ${i === 1 ? styles.end : ""}`}>
            <span className={styles.name}>{city.name}</span>
            <span className={styles.time}>{value?.time ?? "--:--"}</span>
            <span className={styles.day}>{value?.day ?? " "}</span>
          </div>
        );
      }).reduce<React.ReactNode[]>((acc, node, i) => {
        if (i === 1) acc.push(<div key="route" className={styles.route} aria-hidden="true"><span className={styles.line} /><span className={styles.spark} /></div>);
        acc.push(node);
        return acc;
      }, [])}
    </div>
  );
}
