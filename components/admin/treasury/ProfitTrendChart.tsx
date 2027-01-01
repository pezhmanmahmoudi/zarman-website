"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import type { ProfitTrendPoint } from "@/lib/profit-statement";
import { profitPeriodHref } from "@/lib/treasury-navigation";
import s from "@/styles/admin/ProfitStatement.module.css";

// Categorical slots 1 and 2 (validated as an adjacent pair for colour-vision deficiency).
const OPERATING = "#257de0";
const REVALUATION = "#f47230";
const CORRECTIONS = "#94a3b8";
const NET = "#172238";
const SURFACE = "#ffffff";
const GRID = "var(--border-soft, #e3e8f0)";
const INK_DIM = "var(--text-dim, #64748b)";

const minus = "\u2212";
const aud = (value: number) => `\u2066${value < 0 ? minus : ""}${Math.abs(value).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u2069`;
const compact = (value: number) => {
  const abs = Math.abs(value);
  const text = abs >= 1000 ? `${(abs / 1000).toLocaleString("en-AU", { maximumFractionDigits: 1 })}k` : Math.round(abs).toString();
  return `${value < 0 ? minus : ""}${text}`;
};
/** "نوامبر 2026" → "نوامبر 26" keeps ticks short while a long history stays unambiguous. */
const tick = (label: string) => label.replace(/ (\d{2})(\d{2})$/, " $2");

type Row = ProfitTrendPoint & { tick: string };

function TrendTooltip({ active, payload, corrections }: { active?: boolean; payload?: { payload: Row }[]; corrections: boolean }) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className={s.chartTooltip} dir="rtl">
      <strong>{row.label}{row.partial ? " · تا امروز" : ""}</strong>
      <span><span><i style={{ color: OPERATING }}>●</i> سود عملیاتی</span><b>{aud(row.operatingAUD)}</b></span>
      <span><span><i style={{ color: REVALUATION }}>●</i> اثر تغییر نرخ</span><b>{aud(row.revaluationAUD)}</b></span>
      {corrections && Math.abs(row.adjustmentsAUD) >= 0.005 && <span><span><i style={{ color: CORRECTIONS }}>●</i> اصلاحات تطبیق</span><b>{aud(row.adjustmentsAUD)}</b></span>}
      <span><span><i style={{ color: NET }}>●</i> سود خالص</span><b>{aud(row.netAUD)} دلار</b></span>
      <span><span>درآمد از {row.transactions.toLocaleString("en-AU")} معامله</span><b>{aud(row.revenueAUD)}</b></span>
    </div>
  );
}

/** Room one month label needs on the axis, in pixels. */
const TICK_WIDTH = 64;
const axisProps = { tick: { fontSize: 11, fill: INK_DIM }, axisLine: false, tickLine: false } as const;

export default function ProfitTrendChart({ points, selected }: { points: ProfitTrendPoint[]; selected: string }) {
  const router = useRouter();
  const rows: Row[] = points.map(point => ({ ...point, tick: tick(point.label) }));
  const corrections = rows.some(row => Math.abs(row.adjustmentsAUD) >= 1);
  const selectedTick = rows.find(row => row.month === selected)?.tick;
  // Persian month names are long: show every month while they fit the width, else every few months.
  const area = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = area.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const tickEvery = width > 0 ? Math.max(1, Math.ceil(rows.length * TICK_WIDTH / Math.max(width - 56, 1))) : 1;
  // The month in progress is lighter; the month on screen is named in bold on the axis.
  const opacity = (row: Row) => row.partial ? 0.5 : 1;
  const open = (data: { payload?: Row }) => data.payload && router.push(profitPeriodHref(data.payload.month));
  const series = [
    { key: "operatingAUD", colour: OPERATING },
    { key: "revaluationAUD", colour: REVALUATION },
    ...(corrections ? [{ key: "adjustmentsAUD", colour: CORRECTIONS }] : []),
  ] as const;

  return (
    <figure className={s.bridge}>
      <div className={s.chartArea} dir="ltr" ref={area}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="22%" stackOffset="sign">
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="tick" {...axisProps} interval={0}
              tick={({ x, y, payload }: { x: number | string; y: number | string; payload: { value: string; index: number } }) => {
                const selected = payload.value === selectedTick;
                // Every month while they fit; on a long history every few months, but always the selected one.
                if (!selected && payload.index % tickEvery !== 0 && payload.index !== rows.length - 1) return <g />;
                return (
                  <text x={Number(x)} y={Number(y) + 12} textAnchor="middle" fontSize={11} fill={selected ? "var(--text-main, #172238)" : INK_DIM}
                    fontWeight={selected ? 700 : 400}>{payload.value}</text>
                );
              }} />
            {selectedTick && <ReferenceArea x1={selectedTick} x2={selectedTick} fill="rgba(79, 70, 229, .06)" strokeOpacity={0} />}
            <YAxis {...axisProps} tickFormatter={compact} width={48} />
            <ReferenceLine y={0} stroke={INK_DIM} strokeWidth={1} />
            <Tooltip cursor={{ fill: "rgba(79, 70, 229, .06)" }} content={<TrendTooltip corrections={corrections} />} />
            {series.map(({ key, colour }) => (
              <Bar key={key} dataKey={key} stackId="profit" fill={colour} stroke={SURFACE} strokeWidth={1} radius={2}
                maxBarSize={34} cursor="pointer" onClick={open} isAnimationActive={false}>
                {rows.map(row => <Cell key={row.month} fillOpacity={opacity(row)} />)}
              </Bar>
            ))}
            <Line type="linear" dataKey="netAUD" stroke={NET} strokeWidth={2} isAnimationActive={false}
              dot={{ r: 4, fill: NET, stroke: SURFACE, strokeWidth: 2 }}
              activeDot={{ r: 6, fill: NET, stroke: SURFACE, strokeWidth: 2 }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <ul className={s.legend}>
        <li><span className={s.swatch} style={{ background: OPERATING }} />سود عملیاتی</li>
        <li><span className={s.swatch} style={{ background: REVALUATION }} />اثر تغییر نرخ</li>
        {corrections && <li><span className={s.swatch} style={{ background: CORRECTIONS }} />اصلاحات تطبیق</li>}
        <li><span className={s.swatch} style={{ background: NET, borderRadius: 999 }} />سود خالص</li>
      </ul>
    </figure>
  );
}
