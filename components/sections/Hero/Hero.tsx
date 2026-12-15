"use client";

import { formatLocalizedNumber } from "@/lib/numbers";

import { useMemo, useRef } from "react";
import { useParams } from "next/navigation";
import Image from "next/image";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import Button from "@/components/ui/Button/Button";
import { Info } from "lucide-react";
import styles from "./Hero.module.css";
import { useRates } from "@/context/RateContext";
import type { ChartDataPoint } from "@/lib/rates-types";
import {
  buildWhatsAppUrl,
  WHATSAPP_MESSAGE_TRANSFER_HELP,
} from "@/lib/constants/contact";
import MessageStrip from "@/components/sections/MessageStrip/MessageStrip";
import SilkWave from "@/components/ui/SilkWave/SilkWave";
import WorldClocks from "./WorldClocks";

// Small trend line under the rates: the last few weeks of sell and buy prices,
// one point per day, both lines on a shared scale.
const SPARK_W = 320;
const SPARK_H = 56;
const SPARK_DAYS = 30;

function smoothPath(pts: [number, number][]) {
  if (pts.length < 2) return "";
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

function buildSpark(data: ChartDataPoint[], isEn: boolean) {
  // One point per day (the latest save of that day), oldest first.
  const byDate = new Map<string, ChartDataPoint>();
  for (const p of data) byDate.set(p.date, p);
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-SPARK_DAYS);
  if (days.length < 4) return null;

  const all = days.flatMap((p) => [p.sell_aud, p.buy_aud]);
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const padTop = 6;
  const padBottom = 6;
  const toY = (v: number) => padTop + (1 - (v - min) / span) * (SPARK_H - padTop - padBottom);
  // Time runs right to left in Persian, left to right in English.
  const toX = (i: number) => {
    const x = (i / (days.length - 1)) * SPARK_W;
    return isEn ? x : SPARK_W - x;
  };

  const sellPts = days.map((p, i) => [toX(i), toY(p.sell_aud)] as [number, number]);
  const buyPts = days.map((p, i) => [toX(i), toY(p.buy_aud)] as [number, number]);
  const sell = smoothPath(sellPts);
  const lastX = sellPts[sellPts.length - 1][0];
  const firstX = sellPts[0][0];
  const sellArea = `${sell} L${lastX.toFixed(1)},${SPARK_H} L${firstX.toFixed(1)},${SPARK_H} Z`;

  const dayLabel = (date: string) =>
    new Date(`${date}T12:00:00`).toLocaleDateString(isEn ? "en-AU" : "fa-IR", { day: "numeric", month: "long" });

  return {
    sell,
    buy: smoothPath(buyPts),
    sellArea,
    from: dayLabel(days[0].date),
    to: dayLabel(days[days.length - 1].date),
  };
}

export default function Hero() {
  const heroRef = useRef<HTMLElement | null>(null);
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";
  const { currentRates, chartDataDaily, isLoading } = useRates();
  const spark = useMemo(() => buildSpark(chartDataDaily, isEn), [chartDataDaily, isEn]);

  const whatsappUrl = buildWhatsAppUrl(isEn
    ? "Hello, I found Zarman online and would like help with a money transfer."
    : WHATSAPP_MESSAGE_TRANSFER_HELP);

  const formattedLastUpdated = (() => {
    if (!currentRates.lastUpdated) return null;
    try {
      const d = new Date(currentRates.lastUpdated);
      if (isNaN(d.getTime())) return null;

      // فقط استخراج و نمایش تاریخ
      return d.toLocaleDateString(isEn ? "en-AU" : "fa-IR", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Australia/Sydney",
      });

    } catch {
      return null;
    }
  })();

  useGSAP(
    () => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      // استفاده از autoAlpha به جای opacity برای کنترل هوشمند رندر در مرورگر
      const tl = gsap.timeline({ defaults: { ease: "power3.out", duration: 0.8 } });

      tl.fromTo(`.${styles.eyebrow}`,
          { autoAlpha: 0, y: 20 },
          { autoAlpha: 1, y: 0 }
        )
        .fromTo(`.${styles.title}`,
          { autoAlpha: 0, y: 25 },
          { autoAlpha: 1, y: 0 },
          "-=0.6"
        )
        .fromTo(`.${styles.subtitle}`,
          { autoAlpha: 0, y: 20 },
          { autoAlpha: 1, y: 0 },
          "-=0.6"
        )
        .fromTo(`.${styles.actions} > *`,
          { autoAlpha: 0, y: 15 },
          { autoAlpha: 1, y: 0, stagger: 0.15 },
          "-=0.6"
        )
        .fromTo(`.${styles.stripContainer}`,
          { autoAlpha: 0, y: 15 },
          { autoAlpha: 1, y: 0 },
          "-=0.6"
        )
        .fromTo(`.${styles.rateWidget}`,
          { autoAlpha: 0, x: -20, scale: 0.96 },
          { autoAlpha: 1, x: 0, scale: 1, duration: 1.2 },
          "-=0.5"
        )
        .fromTo(`.${styles.clockSlot}`,
          { autoAlpha: 0, y: 12 },
          { autoAlpha: 1, y: 0, duration: 0.8 },
          "-=0.8"
        )
        .fromTo(`.${styles.meta} > span`,
          { autoAlpha: 0, y: 10 },
          { autoAlpha: 1, y: 0, stagger: 0.08 },
          "-=0.6"
        );
    },
    { scope: heroRef }
  );

  return (
    <section id="hero" ref={heroRef} className={styles.hero} aria-label={isEn ? "Zarman Exchange" : "معرفی زرمان"}>
      <noscript><style>{`
        .${styles.hero} .${styles.eyebrow}, .${styles.hero} .${styles.title},
        .${styles.hero} .${styles.subtitle}, .${styles.hero} .${styles.actions} > *,
        .${styles.hero} .${styles.meta} > span, .${styles.hero} .${styles.stripContainer},
        .${styles.hero} .${styles.rateWidget}, .${styles.hero} .${styles.clockSlot} {
          visibility: visible !important; opacity: 1 !important; animation: none !important;
        }
      `}</style></noscript>
      <div className={styles.wave} aria-hidden="true">
        <SilkWave mirror={!isEn} portraitStretch={0.75} />
      </div>

      <div className={styles.container}>
        <div className={styles.layout}>

          <div className={styles.content}>
            <h1 className={styles.eyebrow}>
              {isEn ? "Zarman Exchange" : "صرافی زرمان · حواله استرالیا به ایران"}
            </h1>
            {isEn ? (
              <h2 className={styles.title}>
                From{' '}
                <span
                  className={styles.tooltipWrapper}
                  tabIndex={0}
                  aria-label="Uluru is a sacred and massive sandstone monolith in the heart of Australia"
                >
                  <span>Uluru</span>
                  <Info className={styles.infoIcon} strokeWidth={2.5} aria-hidden="true" />
                  <span className={styles.tooltipText}>
                    Uluru is a sacred and massive sandstone monolith in the heart of Australia
                  </span>
                </span>
                <br />
                <span className={styles.titleLineTwo}>to Damavand</span>
                <br />
                <span className={`${styles.titleAccent} ${styles.titleAccentEn}`}>in just a few hours...</span>
              </h2>
            ) : (
              <h2 className={styles.title}>
                از{' '}
                <span
                  className={styles.tooltipWrapper}
                  tabIndex={0}
                  aria-label="اولورو صخره‌ایست مقدس و عظیم در قلب استرالیا"
                >
                  اولورو
                  <Info className={styles.infoIcon} strokeWidth={2.5} />
                  <span className={styles.tooltipText}>
                    اولورو (<span className={styles.uluruEnText}>Uluru</span>) صخره‌ایست مقدس و عظیم در قلب استرالیا
                  </span>
                </span>
                {' '}تا دماوند
                <br />
                <span className={styles.titleAccent}>تنها در چند ساعت...</span>
              </h2>
            )}
            <p className={styles.subtitle}>
              {isEn
                ? "Fast and hassle-free transfer of your funds is our priority. With continuous support, easily manage and track your remittances from start to finish."
                : "انتقال سریع و بی‌دغدغه سرمایه شما اولویت ماست. با پشتیبانی همیشگی، صفر تا صد ثبت و پیگیری حواله‌های خود را به سادگی انجام دهید."}            
            </p>

            <div className={styles.actions}>
              <Button href={`/${locale}/register`} variant="primary" size="md" className={styles.btn}>
                {isEn ? "Get Started" : "شروع ثبت‌نام"}
              </Button>
              <Button href={whatsappUrl} variant="secondary" size="md" className={`${styles.btn} ${styles.btnSecondary}`} target="_blank" rel="noopener noreferrer">
                {isEn ? "Contact Us" : "تماس با ما"}
              </Button>
            </div>

            <div className={styles.meta}>
              {isEn ? (
                <>
                  <span>Fast</span><span className={styles.dot} />
                  <span>Transparent</span><span className={styles.dot} />
                  <span>Personalised Rate</span><span className={styles.dot} />
                  <span>Trusted</span>
                </>
              ) : (
                <>
                  <span>سریع</span><span className={styles.dot} />
                  <span>شفاف</span><span className={styles.dot} />
                  <span>شخصی سازی قیمت</span><span className={styles.dot} />
                  <span>قابل اعتماد</span>
                </>
              )}
            </div>
          </div>

          <div className={styles.stripContainer}>
            <MessageStrip variant="light" />
          </div>

          <div className={styles.visual}>
            <div className={styles.boardStack}>
              <div className={styles.rateWidget} aria-label={isEn ? "Latest exchange rates" : "آخرین نرخ ارز"}>
                {/* The hero's own silk wave runs through the top of the card. */}
                <div className={styles.boardBand} aria-hidden="true">
                  {/* The canvas is larger than the band and offset so the band shows only
                      the dense middle of the sweep, edge to edge, with no white corner. */}
                  <SilkWave
                    mirror={!isEn}
                    maxPixelRatio={1.5}
                    style={{ inset: "auto", top: 0, left: isEn ? "-80%" : 0, width: "180%", height: "500%" }}
                  />
                </div>

                <div className={styles.boardBody}>
                  <Image src="/images/brand/zarman-mark.svg" alt="" width={56} height={56} className={styles.boardLogo} />

                  <p className={styles.status}>
                    {isLoading
                      ? (isEn ? "Loading..." : "در حال دریافت...")
                      : (isEn ? "Latest AUD rates" : "آخرین نرخ دلار استرالیا")}
                  </p>

                  <div className={styles.ratesData}>
                    {([
                      { key: "sell", label: isEn ? "Sell AUD" : "فروش دلار استرالیا", value: currentRates.sellAUD },
                      { key: "buy", label: isEn ? "Buy AUD" : "خرید دلار استرالیا", value: currentRates.buyAUD },
                    ] as const).map((r) => (
                      <div key={r.key} className={styles.rateCol}>
                        <span className={styles.label}>
                          {spark && <span className={`${styles.labelMark} ${r.key === "buy" ? styles.labelMarkBuy : ""}`} aria-hidden="true" />}
                          {r.label}
                        </span>
                        <strong className={styles.value}>
                          {isLoading ? (
                            <span className={styles.valueNote}>{isEn ? "Loading..." : "در حال دریافت..."}</span>
                          ) : r.value ? (
                            isEn ? r.value.toLocaleString("en-AU") : formatLocalizedNumber(r.value, "fa")
                          ) : (
                            <span className={styles.valueNote}>{isEn ? "Contact us" : "تماس بگیرید"}</span>
                          )}
                        </strong>
                        {!isLoading && r.value ? (
                          <span className={styles.currency}>{isEn ? "Toman" : "تومان"}</span>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  {spark && (
                    <div className={styles.spark}>
                      <svg viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} className={`${styles.sparkSvg} ${isEn ? styles.sparkLtr : ""}`} aria-hidden="true">
                        <defs>
                          <linearGradient id="zrSparkFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#1e49e2" stopOpacity="0.12" />
                            <stop offset="100%" stopColor="#1e49e2" stopOpacity="0" />
                          </linearGradient>
                        </defs>
                        <path d={spark.sellArea} fill="url(#zrSparkFill)" />
                        <path d={spark.buy} className={styles.sparkBuy} />
                        <path d={spark.sell} className={styles.sparkSell} />
                      </svg>
                      {/* Oldest date where the line starts: right in Persian, left in English. */}
                      <div className={styles.sparkEnds}>
                        <span>{spark.from}</span>
                        <span>{spark.to}</span>
                      </div>
                    </div>
                  )}

                  {!isLoading && formattedLastUpdated && (
                    <div className={styles.lastUpdated} aria-live="polite">
                      <span className={styles.pulseDot} aria-hidden="true" />
                      <span className={styles.lastUpdatedLabel}>{isEn ? "Updated" : "به‌روزرسانی"}</span>
                      <time className={styles.lastUpdatedTime} dateTime={currentRates.lastUpdated ?? undefined} dir={isEn ? "ltr" : "rtl"}>{formattedLastUpdated}</time>
                    </div>
                  )}
                </div>
              </div>
              <div className={styles.clockSlot}>
                <WorldClocks isEn={isEn} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
