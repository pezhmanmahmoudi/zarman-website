"use client";

// The recharts drawing of the price-trend card. Loaded on its own (see
// PriceChartLazyPlot) so the ~100 KB chart library is not part of the page's
// first download.
import React from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatLocalizedNumber } from "@/lib/numbers";
import styles from "./PriceChart.module.css";
import type { PreparedChartPoint, Timeframe } from "./PriceChart";

type CustomTooltipProps = {
  active?: boolean;
  payload?: Array<{ payload: PreparedChartPoint }>;
  isEn: boolean;
};

function formatDateForTooltip(date: string, isEn: boolean) {
  const d = new Date(`${date}T12:00:00Z`);
  return d.toLocaleDateString(isEn ? "en-AU" : "fa-IR", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatDateForXAxis(date: string, timeframe: Timeframe, isEn: boolean) {
  const d = new Date(`${date}T12:00:00Z`);
  const locale = isEn ? "en-AU" : "fa-IR";
  if (timeframe === "1W" || timeframe === "1M") {
    return d.toLocaleDateString(locale, { day: "numeric", month: "short" });
  } else if (timeframe === "3M" || timeframe === "1Y") {
    return d.toLocaleDateString(locale, { month: "short", year: "2-digit" });
  } else {
    return d.toLocaleDateString(locale, { year: "numeric" });
  }
}

function formatPrice(num: number, isEn: boolean) {
  return formatLocalizedNumber(Number(num), isEn ? "en" : "fa");
}

const CustomTooltip: React.FC<CustomTooltipProps> = ({ active, payload, isEn }) => {
  if (active && payload && payload.length > 0) {
    const data = payload[0].payload;
    return (
      <div className={styles.tooltip}>
        <div className={styles.tooltipRow}>
          <span className={styles.tooltipLabel}>{isEn ? "Sell Rate" : "نرخ فروش"}</span>
          <span className={styles.tooltipDate}>
            {formatDateForTooltip(data.date, isEn)}
          </span>
        </div>
        <div className={styles.tooltipValueRow}>
          <span className={styles.tooltipValue}>{formatPrice(data.value, isEn)}</span>
          <span className={styles.tooltipCurrency}>{isEn ? "Toman" : "تومان"}</span>
        </div>
      </div>
    );
  }
  return null;
};

export default function PriceChartPlot({
  data: chartData,
  yAxis: yAxisConfig,
  timeframe,
  isEn,
}: {
  data: PreparedChartPoint[];
  yAxis: { min: number; max: number; ticks: number[] };
  timeframe: Timeframe;
  isEn: boolean;
}) {
  return (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={chartData}
              margin={{ top: 20, right: 0, left: 15, bottom: 5 }}
            >
              <defs>
                <linearGradient id="priceAreaFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#1e49e2" stopOpacity={0.26} />
                  <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.02} />
                </linearGradient>
                {/* userSpaceOnUse: a flat week has a zero-height line, which has no box to fill. */}
                <linearGradient id="priceLineStroke" gradientUnits="userSpaceOnUse" x1="0%" y1="0" x2="88%" y2="0">
                  <stop offset="0%" stopColor="#06b6d4" />
                  <stop offset="60%" stopColor="#1e49e2" />
                </linearGradient>
              </defs>

              <CartesianGrid
                strokeDasharray="4 4"
                vertical={false}
                stroke="rgba(10, 26, 69, 0.08)"
              />

              <XAxis
                dataKey="date"
                tickFormatter={(val) => formatDateForXAxis(val, timeframe, isEn)}
                axisLine={{ stroke: "rgba(10, 26, 69, 0.14)", strokeWidth: 1 }}
                tickLine={false}
                tickMargin={14}
                minTickGap={40}
                padding={{ left: 10, right: 10 }}
                tick={{
                  fill: "#6b7590",
                  fontSize: 11,
                  fontFamily: "var(--font-primary)",
                }}
              />

              <YAxis
                domain={[yAxisConfig.min, yAxisConfig.max]}
                ticks={yAxisConfig.ticks}
                orientation="right"
                width={75}
                tickFormatter={(value) => formatPrice(Number(value), isEn)}
                axisLine={{ stroke: "rgba(10, 26, 69, 0.14)", strokeWidth: 1 }}
                tickLine={false}
                tickMargin={12}
                tick={{
                  fill: "#6b7590",
                  fontSize: 11,
                  fontFamily: "var(--font-primary)",
                }}
              />

              <Tooltip
                content={<CustomTooltip isEn={isEn} />}
                cursor={{
                  stroke: "rgba(10, 26, 69, 0.2)",
                  strokeWidth: 1,
                  strokeDasharray: "4 4",
                }}
              />

              <Area
                type="monotone"
                dataKey="value"
                stroke="url(#priceLineStroke)"
                strokeWidth={3}
                fill="url(#priceAreaFill)"
                fillOpacity={1}
                activeDot={{
                  r: 6,
                  fill: "#1e49e2",
                  stroke: "#ffffff",
                  strokeWidth: 2,
                }}
              />
            </AreaChart>
          </ResponsiveContainer>
  );
}
