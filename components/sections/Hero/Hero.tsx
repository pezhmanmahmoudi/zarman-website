"use client";

import { formatLocalizedNumber } from "@/lib/numbers";

import { useMemo, useRef } from "react";
import { useParams } from "next/navigation";
import dynamic from "next/dynamic";
import Image from "next/image";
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
import Frame from "@/components/ui/Frame/Frame";
import SilkWave from "@/components/ui/SilkWave/SilkWave";
import WorldClocks from "./WorldClocks";
import SleighTeam from "./SleighTeam";
import { useRoutePolicy } from "@/context/RoutePolicyContext";
import { RoutePill, SpecialPill } from "@/components/ui/RouteStatus/RouteStatus";
import { useSpecialRates } from "@/hooks/useSpecialRates";
import { specialSaving } from "@/lib/special-rate";
import { useSummerNewYear } from "@/hooks/useSummerNewYear";
import { SILK_SUMMER } from "@/lib/seasonal/summer-new-year";

// Loaded only in the New Year week, so other days carry none of its code.
const NewYearFireworks = dynamic(() => import("./NewYearFireworks"), { ssr: false });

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

export default function Hero({ summer: summerFromServer = false, renderedAt }: { summer?: boolean; renderedAt?: number }) {
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";
  // Summer New Year week: warm silk, a Santa hat on the logo, Santa's sleigh on the board,
  // clocks counting to midnight, fireworks of light (lib/seasonal/summer-new-year.ts).
  const summer = useSummerNewYear(summerFromServer);
  const heroRef = useRef<HTMLElement>(null);
  const waveRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const { currentRates, chartDataDaily, isLoading } = useRates();
  const routePolicy = useRoutePolicy();
  const specials = useSpecialRates();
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


  return (
    <section ref={heroRef} id="hero" className={styles.hero} data-summer={summer || undefined} aria-label={isEn ? "Zarman Exchange" : "معرفی زرمان"}>
      {/* The guides come first, so the silk and the message banner pass over them. */}
      <Frame top={false} split="calc(100% - 24px - 440px - 32px)" />
      <div ref={waveRef} className={styles.wave} aria-hidden="true">
        <SilkWave mirror={!isEn} palette={summer ? SILK_SUMMER : undefined} />
      </div>
      {summer && <NewYearFireworks hostRef={heroRef} waveRef={waveRef} boardRef={boardRef} wordsRef={contentRef} mirror={!isEn} />}

      <div className={styles.container}>
        <div className={styles.layout}>

          <div ref={contentRef} className={styles.content}>
            {/* No label above the headline (design rule). The headline is the page's
                h1; its first words stay for search engines and screen readers. The note
                about Uluru stands beside the h1, not in it, so the heading that search
                engines read is only the headline. */}
            <div className={styles.heading}>
            {isEn ? (
              <h1 className={styles.title}>
                <span className="sr-only">Zarman Exchange: </span>
                From{' '}
                <span
                  className={styles.tooltipWrapper}
                  tabIndex={0}
                  aria-describedby="uluru-note"
                >
                  <span>Uluru</span>
                  <Info className={styles.infoIcon} strokeWidth={2.5} aria-hidden="true" />
                </span>{' '}
                <br />
                <span className={styles.titleLineTwo}>to Damavand</span>{' '}
                <br />
                <span className={`${styles.titleAccent} ${styles.titleAccentEn}`}>in just a few hours...</span>
              </h1>
            ) : (
              <h1 className={styles.title}>
                <span className="sr-only">صرافی زرمان، حواله استرالیا به ایران: </span>
                از{' '}
                <span
                  className={styles.tooltipWrapper}
                  tabIndex={0}
                  aria-describedby="uluru-note"
                >
                  اولورو
                  <Info className={styles.infoIcon} strokeWidth={2.5} aria-hidden="true" />
                </span>
                {' '}تا دماوند{' '}
                <br />
                <span className={styles.titleAccent}>تنها در چند ساعت...</span>
              </h1>
            )}
              <span id="uluru-note" role="tooltip" className={styles.tooltipText}>
                {isEn
                  ? "Uluru is a sacred and massive sandstone monolith in the heart of Australia"
                  : <>اولورو (<span className={styles.uluruEnText}>Uluru</span>) صخره‌ایست مقدس و عظیم در قلب استرالیا</>}
              </span>
            </div>
            <p className={styles.subtitle}>
              {isEn
                ? "Fast and hassle-free transfer of your funds is our priority. With continuous support, easily manage and track your remittances from start to finish."
                : "انتقال سریع و بی‌دغدغه سرمایه شما اولویت ماست. با پشتیبانی همیشگی، صفر تا صد ثبت و پیگیری حواله‌های خود را به سادگی انجام دهید."}            
            </p>

            <div className={styles.actions}>
              <Button href={`/${locale}/register`} variant="primary" size="md" className={styles.btn}>
                {isEn ? "Get Started" : "شروع ثبت‌نام"}
              </Button>
              <Button href={whatsappUrl} variant="secondary" size="md" className={styles.btn} target="_blank" rel="noopener noreferrer">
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
            <MessageStrip variant="light" renderedAt={renderedAt} />
          </div>

          <div className={styles.visual}>
            <div ref={boardRef} className={styles.boardStack}>
              <div className={styles.rateWidget} aria-label={isEn ? "Latest exchange rates" : "آخرین نرخ ارز"}>
                {/* The hero's own silk wave runs through the top of the card. */}
                <div className={styles.boardBand} aria-hidden="true">
                  {/* The canvas is larger than the band and offset so the band shows only
                      the dense middle of the sweep, edge to edge, with no white corner. */}
                  <SilkWave
                    mirror={!isEn}
                    palette={summer ? SILK_SUMMER : undefined}
                    maxPixelRatio={1.5}
                    style={{ inset: "auto", top: 0, left: isEn ? "-80%" : 0, width: "180%", height: "500%" }}
                  />
                </div>

                <div className={styles.boardBody}>
                  <span className={styles.boardLogoWrap}>
                    <Image src="/images/brand/zarman-mark.svg" alt="" width={56} height={56} className={styles.boardLogo} />
                    {/* New Year week: the logo wears a Santa hat (a 3D render, velvet and fur). */}
                    {summer && <Image src="/images/seasonal/santa-hat.webp" alt="" width={400} height={362} sizes="96px" className={styles.santaHat} />}
                  </span>

                  <p className={styles.status}>
                    {isLoading
                      ? (isEn ? "Loading..." : "در حال دریافت...")
                      : (isEn ? "Latest AUD rates" : "آخرین نرخ دلار استرالیا")}
                  </p>

                  <div className={styles.ratesData}>
                    {([
                      // We sell AUD on Iran → Australia transfers and buy it on Australia → Iran ones.
                      { key: "sell", label: isEn ? "Sell AUD" : "فروش دلار استرالیا", value: currentRates.sellAUD, route: "buy_aud" },
                      { key: "buy", label: isEn ? "Buy AUD" : "خرید دلار استرالیا", value: currentRates.buyAUD, route: "sell_aud" },
                    ] as const).map((r) => {
                      const closed = routePolicy ? !routePolicy[r.route].active : false;
                      const special = specials[r.route];
                      const shown = special ?? r.value;
                      const toNumber = (rate: number) => isEn ? rate.toLocaleString("en-AU") : formatLocalizedNumber(rate, "fa");
                      return (
                      <div key={r.key} className={styles.rateCol} data-route-closed={closed || undefined} data-special={special !== null || undefined}>
                        <span className={styles.label}>
                          {spark && <span className={`${styles.labelMark} ${r.key === "buy" ? styles.labelMarkBuy : ""}`} aria-hidden="true" />}
                          {r.label}
                        </span>
                        <strong className={styles.value}>
                          {isLoading ? (
                            <span className={styles.valueNote}>{isEn ? "Loading..." : "در حال دریافت..."}</span>
                          ) : shown ? (
                            <span className={styles.number}>{toNumber(shown)}</span>
                          ) : (
                            <span className={styles.valueNote}>{isEn ? "Contact us" : "تماس بگیرید"}</span>
                          )}
                        </strong>
                        {!isLoading && r.value ? (
                          <span className={styles.currency}>
                            {special !== null && <><span className="sr-only">{isEn ? "instead of today's rate of" : "به‌جای نرخ روز"}</span><s className={styles.daily}>{toNumber(r.value)}</s></>}
                            {isEn ? "Toman" : "تومان"}
                          </span>
                        ) : null}
                        {special !== null && r.value
                          ? <><SpecialPill locale={isEn ? "en" : "fa"} className={styles.routePill} /><span className={styles.saving}>{specialSaving(special, r.value, locale)}</span></>
                          : routePolicy && <RoutePill active={!closed} variant="solid" locale={isEn ? "en" : "fa"} className={styles.routePill} />}
                      </div>
                      );
                    })}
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
                    <div className={`${styles.lastUpdated} ${summer ? styles.lastUpdatedSleigh : ""}`} aria-live="polite">
                      {/* New Year week: Santa's sleigh, pulled by two reindeer, rides along this line from the
                          chart's oldest date towards its newest (right to left in Persian, left to right in English). */}
                      {summer && <SleighTeam />}
                      <span className={styles.pulseDot} aria-hidden="true" />
                      <span className={styles.lastUpdatedLabel}>{isEn ? "Updated" : "به‌روزرسانی"}</span>
                      <time className={styles.lastUpdatedTime} dateTime={currentRates.lastUpdated ?? undefined} dir={isEn ? "ltr" : "rtl"}>{formattedLastUpdated}</time>
                    </div>
                  )}
                </div>
              </div>
              <div className={styles.clockSlot}>
                <WorldClocks isEn={isEn} newYear={summer} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
