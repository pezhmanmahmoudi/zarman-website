"use client";

import { useEffect, useState } from "react";
import styles from "./WorldClocks.module.css";

// Sydney and Tehran side by side, like the world clock on a phone: a small
// analogue face (light by day, navy at night), the time and the date. Rendered
// after mount only, so the server's clock never shows.

type City = {
  key: string;
  zone: string;
  fa: string;
  en: string;
  // Calendar for the Persian page: Iranian dates for Tehran, Gregorian for Sydney.
  faCalendar: "persian" | "gregory";
};

const CITIES: City[] = [
  { key: "syd", zone: "Australia/Sydney", fa: "سیدنی", en: "Sydney", faCalendar: "gregory" },
  { key: "thr", zone: "Asia/Tehran", fa: "تهران", en: "Tehran", faCalendar: "persian" },
];

function partsIn(zone: string, now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { h: get("hour"), m: get("minute"), s: get("second") };
}

function Face({ h, m, s, night }: { h: number; m: number; s: number; night: boolean }) {
  const hourDeg = ((h % 12) + m / 60) * 30;
  const minuteDeg = (m + s / 60) * 6;
  return (
    <svg viewBox="0 0 40 40" className={`${styles.face} ${night ? styles.night : ""}`} aria-hidden="true">
      <circle cx="20" cy="20" r="19" className={styles.dial} />
      {[0, 90, 180, 270].map((deg) => (
        <line key={deg} x1="20" y1="3.5" x2="20" y2="6" className={styles.tick} transform={`rotate(${deg} 20 20)`} />
      ))}
      <line x1="20" y1="20" x2="20" y2="11" className={styles.hour} transform={`rotate(${hourDeg} 20 20)`} />
      <line x1="20" y1="20" x2="20" y2="6.5" className={styles.minute} transform={`rotate(${minuteDeg} 20 20)`} />
      <g className={styles.secondHand} style={{ animationDelay: `-${s}s` }}>
        <line x1="20" y1="23.5" x2="20" y2="5" className={styles.second} />
      </g>
      <circle cx="20" cy="20" r="1.6" className={styles.pin} />
    </svg>
  );
}

export default function WorldClocks({ isEn }: { isEn: boolean }) {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const id = window.setInterval(tick, 15_000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className={styles.clocks} aria-label={isEn ? "Time in Sydney and Tehran" : "ساعت سیدنی و تهران"}>
      {CITIES.map((city) => {
        const t = now ? partsIn(city.zone, now) : null;
        const locale = isEn ? "en-AU" : `fa-IR-u-ca-${city.faCalendar}`;
        const time = now
          ? now.toLocaleTimeString(isEn ? "en-AU" : "fa-IR", {
              timeZone: city.zone,
              hour: "numeric",
              minute: "2-digit",
              hourCycle: "h23",
            })
          : "";
        const date = now
          ? now.toLocaleDateString(locale, {
              timeZone: city.zone,
              weekday: isEn ? "short" : "long",
              day: "numeric",
              month: isEn ? "short" : "long",
            })
          : "";
        return (
          <div key={city.key} className={styles.city}>
            <Face h={t?.h ?? 10} m={t?.m ?? 10} s={t?.s ?? 0} night={t ? t.h < 6 || t.h >= 18 : false} />
            <div className={styles.text}>
              <span className={styles.name}>{isEn ? city.en : city.fa}</span>
              <time className={styles.time} dir="ltr" suppressHydrationWarning>
                {time || " "}
              </time>
              <span className={styles.date} suppressHydrationWarning>
                {date || " "}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
