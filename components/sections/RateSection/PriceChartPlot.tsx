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
import type { ChartRate, PreparedChartPoint, Timeframe } from "./PriceChart";

type CustomTooltipProps = {
  active?: boolean;
  payload?: Array<{ payload: PreparedChartPoint }>;
  rate: ChartRate;
  isEn: boolean;
};

function formatDateForTooltip(date: string) {
  const d = new Date(`${date}T12:00:00Z`);
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatDateForXAxis(date: string, timeframe: Timeframe) {
  const d = new Date(`${date}T12:00:00Z`);
  if (timeframe === "1W" || timeframe === "1M") {
    return d.toLocaleDateString("en-US", { day: "numeric", month: "short" });
  } else if (timeframe === "3M" || timeframe === "1Y") {
    return d.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
  } else {
    return d.toLocaleDateString("en-US", { year: "numeric" });
  }
}

function formatPrice(num: number, isEn: boolean) {
  return formatLocalizedNumber(Number(num), isEn ? "en" : "fa");
}

const CustomTooltip: React.FC<CustomTooltipProps> = ({ active, payload, rate, isEn }) => {
  if (active && payload && payload.length > 0) {
    const data = payload[0].payload;
    return (
      <div className={styles.tooltip}>
        <div className={styles.tooltipRow}>
          <span className={styles.tooltipLabel}>{rate === "buy_aud" ? (isEn ? "Buy Rate" : "نرخ خرید") : (isEn ? "Sell Rate" : "نرخ فروش")}</span>
          <span className={styles.tooltipDate}>
            {formatDateForTooltip(data.date)}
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
  rate,
  timeframe,
  isEn,
}: {
  data: PreparedChartPoint[];
  yAxis: { min: number; max: number; ticks: number[] };
  rate: ChartRate;
  timeframe: Timeframe;
  isEn: boolean;
}) {
  return (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={chartData}
              margin={{ top: 12, right: 0, left: 8, bottom: 4 }}
            >
              <defs>
                <linearGradient id="priceAreaFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6d5cf0" stopOpacity={0.2} />
                  <stop offset="100%" stopColor="#6d5cf0" stopOpacity={0} />
                </linearGradient>
                {/* The silk's own colours along the line. userSpaceOnUse: a flat week has a
                    zero-height line, which has no box of its own to fill. */}
                <linearGradient id="priceLineStroke" gradientUnits="userSpaceOnUse" x1="0%" y1="0" x2="88%" y2="0">
                  <stop offset="0%" stopColor="#06b6d4" />
                  <stop offset="42%" stopColor="#4f46e5" />
                  <stop offset="100%" stopColor="#c026d3" />
                </linearGradient>
              </defs>

              <CartesianGrid vertical={false} stroke="rgba(11, 16, 32, 0.07)" />

              <XAxis
                dataKey="date"
                tickFormatter={(val) => formatDateForXAxis(val, timeframe)}
                axisLine={false}
                tickLine={false}
                tickMargin={14}
                minTickGap={40}
                padding={{ left: 10, right: 10 }}
                tick={{
                  fill: "#6b7385",
                  fontSize: 12,
                  fontFamily: "var(--font-primary)",
                }}
              />

              <YAxis
                domain={[yAxisConfig.min, yAxisConfig.max]}
                ticks={yAxisConfig.ticks}
                orientation="right"
                width={75}
                tickFormatter={(value) => formatPrice(Number(value), isEn)}
                axisLine={false}
                tickLine={false}
                tickMargin={12}
                tick={{
                  fill: "#6b7385",
                  fontSize: 12,
                  fontFamily: "var(--font-primary)",
                }}
              />

              <Tooltip
                content={<CustomTooltip rate={rate} isEn={isEn} />}
                cursor={{
                  stroke: "rgba(11, 16, 32, 0.24)",
                  strokeWidth: 1,
                }}
              />

              <Area
                type="monotone"
                dataKey="value"
                stroke="url(#priceLineStroke)"
                strokeWidth={3}
                strokeLinecap="round"
                fill="url(#priceAreaFill)"
                fillOpacity={1}
                activeDot={{
                  r: 6,
                  fill: "#0b1020",
                  stroke: "#ffffff",
                  strokeWidth: 3,
                }}
              />
            </AreaChart>
          </ResponsiveContainer>
  );
}
