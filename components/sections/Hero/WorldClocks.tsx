"use client";

import { useEffect, useState } from "react";
import { NEW_YEAR, NEW_YEAR_MIDNIGHT } from "@/lib/seasonal/summer-new-year";
import styles from "./WorldClocks.module.css";

// Sydney and Tehran side by side, like the world clock on a phone: a small
// analogue face (light by day, navy at night), the time and the date. Rendered
// after mount only, so the server's clock never shows.

type City = {
  key: "syd" | "thr";
  zone: string;
  fa: string;
  en: string;
  // Iranian (Solar Hijri) dates for Tehran, Gregorian for Sydney, in both languages.
  calendar: "persian" | "gregory";
};

const CITIES: City[] = [
  { key: "syd", zone: "Australia/Sydney", fa: "سیدنی", en: "Sydney", calendar: "gregory" },
  { key: "thr", zone: "Asia/Tehran", fa: "تهران", en: "Tehran", calendar: "persian" },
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

const DAY = 86_400_000;

// New Year week: the last day of the year counts down to midnight in each city, and
// its first day says "Happy New Year" in place of the date. Null on other days.
function newYearLine(city: City["key"], now: Date, isEn: boolean) {
  const left = NEW_YEAR_MIDNIGHT[city] - now.getTime();
  const nf = new Intl.NumberFormat(isEn ? "en-AU" : "fa-IR", { minimumIntegerDigits: 2, useGrouping: false });
  const year = isEn ? String(NEW_YEAR) : nf.format(NEW_YEAR);
  if (left > 0 && left <= DAY) {
    const total = Math.ceil(left / 1000);
    const hms = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60].map((n) => nf.format(n)).join(":");
    return { kind: "countdown" as const, hms, year };
  }
  if (left <= 0 && left > -DAY) {
    return { kind: "greeting" as const, text: isEn ? "Happy New Year" : `سال ${year} مبارک` };
  }
  return null;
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

export default function WorldClocks({ isEn, newYear = false }: { isEn: boolean; newYear?: boolean }) {
  const [now, setNow] = useState<Date | null>(null);

  // While a city counts down to the New Year the clocks tick every second;
  // otherwise they move every 15 seconds.
  const counting = newYear && now !== null && CITIES.some((c) => {
    const left = NEW_YEAR_MIDNIGHT[c.key] - now.getTime();
    return left > -1000 && left <= DAY;
  });

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const id = window.setInterval(tick, counting ? 1_000 : 15_000);
    return () => window.clearInterval(id);
  }, [counting]);

  return (
    <div className={styles.clocks} aria-label={isEn ? "Time in Sydney and Tehran" : "ساعت سیدنی و تهران"}>
      {CITIES.map((city) => {
        const t = now ? partsIn(city.zone, now) : null;
        const locale = `${isEn ? "en-AU" : "fa-IR"}-u-ca-${city.calendar}`;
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
        const festive = newYear && now ? newYearLine(city.key, now, isEn) : null;
        return (
          <div key={city.key} className={styles.city}>
            <Face h={t?.h ?? 10} m={t?.m ?? 10} s={t?.s ?? 0} night={t ? t.h < 6 || t.h >= 18 : false} />
            <div className={styles.text}>
              <span className={styles.name}>{isEn ? city.en : city.fa}</span>
              <time className={styles.time} suppressHydrationWarning>
                {time || " "}
              </time>
              {festive?.kind === "countdown" ? (
                <span className={`${styles.date} ${styles.festive}`}>
                  <span className={styles.countdown}>{festive.hms}</span>
                  {isEn ? ` to ${festive.year}` : ` مانده به ${festive.year}`}
                </span>
              ) : festive ? (
                <span className={`${styles.date} ${styles.festive}`}>{festive.text}</span>
              ) : (
                <span className={styles.date} suppressHydrationWarning>
                  {date || " "}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
