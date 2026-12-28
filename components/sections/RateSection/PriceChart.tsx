"use client";

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import LazyPlot from "./PriceChartLazyPlot";
import styles from "./PriceChart.module.css";
import { useRates } from "@/context/RateContext";
import type { ChartDataPoint } from "@/lib/rates-types";

export type Timeframe = "1W" | "1M" | "3M" | "1Y" | "3Y" | "ALL";

/** Which published rate the line shows: Zarman buying AUD or selling it. */
export type ChartRate = "buy_aud" | "sell_aud";

export type PreparedChartPoint = ChartDataPoint & {
  timestamp: number;
  value: number;
};


const TABS_FA: Array<{ id: Timeframe; label: string }> = [
  { id: "1W", label: "۱ هفته" },
  { id: "1M", label: "۱ ماه" },
  { id: "3M", label: "۳ ماه" },
  { id: "1Y", label: "۱ سال" },
  { id: "3Y", label: "۳ سال" },
  { id: "ALL", label: "همه" },
];

const TABS_EN: Array<{ id: Timeframe; label: string }> = [
  { id: "1W", label: "1W" },
  { id: "1M", label: "1M" },
  { id: "3M", label: "3M" },
  { id: "1Y", label: "1Y" },
  { id: "3Y", label: "3Y" },
  { id: "ALL", label: "All" },
];

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDateToTimestamp(date: string) {
  return new Date(`${date}T12:00:00Z`).getTime();
}




// 🚀 جادوی ریاضی برای حل مشکل نمودار هفتگی
function calculateNiceTicks(rawMin: number, rawMax: number, maxTicks = 6) {
  if (rawMin === rawMax) {
    return { 
      min: rawMin - 1000, 
      max: rawMax + 1000, 
      ticks: [rawMin - 1000, rawMin, rawMax + 1000] 
    };
  }
  
  const range = rawMax - rawMin;
  
  // ایجاد حاشیه امن (Buffer): 
  // ۱۵ درصد حاشیه می‌دهیم اما حداقل ۲۰۰ تومان بالا و پایین آزاد می‌گذاریم تا به هیچ وجه نچسبد
  const buffer = Math.max(range * 0.15, 200); 
  
  const paddedMin = rawMin - buffer;
  const paddedMax = rawMax + buffer;
  const paddedRange = paddedMax - paddedMin;

  const roughStep = paddedRange / (maxTicks - 1);
  
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const normalizedStep = roughStep / magnitude;
  
  let step;
  if (normalizedStep < 1.5) step = 1;
  else if (normalizedStep < 3.5) step = 2;
  else if (normalizedStep < 7.5) step = 5;
  else step = 10;
  
  step *= magnitude;
  
  const niceMin = Math.floor(paddedMin / step) * step;
  const niceMax = Math.ceil(paddedMax / step) * step;
  
  const ticks = [];
  for (let i = niceMin; i <= niceMax + (step / 2); i += step) {
    ticks.push(i);
  }
  
  return { min: niceMin, max: niceMax, ticks };
}


export default function PriceChart({ rate }: { rate: ChartRate }) {
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";
  const tabs = isEn ? TABS_EN : TABS_FA;
  const [timeframe, setTimeframe] = useState<Timeframe>("1W");
  const { chartDataDaily, isLoading } = useRates();

  const chartData = useMemo<PreparedChartPoint[]>(() => {
    if (!chartDataDaily || chartDataDaily.length === 0) return [];

    const timeSeriesData = chartDataDaily
      .map((item) => ({
        ...item,
        timestamp: parseDateToTimestamp(item.date),
        value: item[rate],
      }))
      .sort((a, b) => a.timestamp - b.timestamp);

    if (timeframe === "ALL") return timeSeriesData;

    const lastDataDate = timeSeriesData[timeSeriesData.length - 1].timestamp;

    let filterMs = 0;
    switch (timeframe) {
      case "1W": filterMs = 7 * DAY_MS; break;
      case "1M": filterMs = 30 * DAY_MS; break;
      case "3M": filterMs = 90 * DAY_MS; break;
      case "1Y": filterMs = 365 * DAY_MS; break;
      case "3Y": filterMs = 3 * 365 * DAY_MS; break;
    }

    const cutoff = lastDataDate - filterMs;
    return timeSeriesData.filter((d) => d.timestamp >= cutoff);
  }, [chartDataDaily, timeframe, rate]);

  const yAxisConfig = useMemo(() => {
    if (chartData.length === 0) return { min: 0, max: 100, ticks: [0, 50, 100] };
    const vals = chartData.map((d) => d.value);
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals);
    
    return calculateNiceTicks(rawMin, rawMax, 6); 
  }, [chartData]);

  if (isLoading) {
    return (
      <div className={styles.card}>
        <div className={styles.loadingContainer}>
          <div className={styles.spinner} />
          <span>{isEn ? "Loading data..." : "در حال دریافت اطلاعات..."}</span>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <div className={styles.titleWrapper}>
          <h3 className={styles.mainTitle}>{isEn ? "AUD Price Trend" : "روند قیمت دلار استرالیا"}</h3>
          <p className={styles.subTitle}>{isEn ? "Market volatility history" : "تاریخچه نوسانات بازار"}</p>
        </div>

        <div className={styles.tabs}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={timeframe === tab.id}
              className={`${styles.tab} ${timeframe === tab.id ? styles.activeTab : ""}`}
              onClick={() => setTimeframe(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.chartContainer}>
        {chartData.length === 0 ? (
          <div className={styles.emptyState}>{isEn ? "No data available for this range." : "داده‌ای برای این بازه یافت نشد."}</div>
        ) : (
          <div className={styles.plot}>
            <LazyPlot data={chartData} yAxis={yAxisConfig} rate={rate} timeframe={timeframe} isEn={isEn} />
          </div>
        )}
      </div>
    </div>
  );
}