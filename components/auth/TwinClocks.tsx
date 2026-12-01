"use client";

import { useEffect, useState } from "react";
import styles from "./TwinClocks.module.css";

const CITIES = [
  { name: "Sydney", zone: "Australia/Sydney" },
  { name: "Tehran", zone: "Asia/Tehran" },
] as const;

function read(minute: number, zone: string) {
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    weekday: "short", day: "numeric", month: "short", timeZoneName: "shortOffset",
  }).formatToParts(new Date(minute * 60_000));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    hour: part("hour"),
    minute: part("minute"),
    date: `${part("weekday")} ${part("day")} ${part("month")}`,
    offset: part("timeZoneName").replace("GMT", "UTC"),
  };
}

/** Local time in Sydney and Tehran: two large, quiet clocks side by side. */
export default function TwinClocks() {
  // The current minute; null until mounted so server and client render the same.
  const [minute, setMinute] = useState<number | null>(null);

  useEffect(() => {
    const tick = () => setMinute(Math.floor(Date.now() / 60_000));
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, []);

  return (
    <div className={`${styles.clocks} ${minute === null ? "" : styles.ready}`} role="group" aria-label="Local time in Sydney and Tehran">
      {CITIES.map((city) => {
        const t = minute === null ? null : read(minute, city.zone);
        return (
          <div key={city.name} className={styles.city}>
            <span className={styles.name}>{city.name}</span>
            <span className={styles.time}>
              {t ? t.hour : "00"}<span className={styles.colon}>:</span>{t ? t.minute : "00"}
            </span>
            <span className={styles.meta}>{t ? <>{t.date}<i aria-hidden="true" />{t.offset}</> : " "}</span>
          </div>
        );
      })}
    </div>
  );
}
