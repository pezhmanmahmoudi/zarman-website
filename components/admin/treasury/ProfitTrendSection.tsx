"use client";

import dynamic from "next/dynamic";
import type { ProfitTrendPoint } from "@/lib/profit-statement";
import s from "@/styles/admin/ProfitStatement.module.css";

const ProfitTrendChart = dynamic(() => import("./ProfitTrendChart"), {
  ssr: false,
  loading: () => <div className={s.chartLoading} role="status">در حال بارگذاری نمودار…</div>,
});

const WINDOW = 3;
const minus = "\u2212";
const iso = (text: string) => `\u2066${text}\u2069`;
const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const money = (value: number, digits = 2) =>
  iso(`${value < 0 ? minus : ""}${Math.abs(value).toLocaleString("en-AU", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`);

/** Recent pace of operating profit: the last three complete months against the three before them. */
export function profitPace(points: ProfitTrendPoint[]) {
  const complete = points.filter(point => !point.partial);
  const recent = average(complete.slice(-WINDOW).map(point => point.operatingAUD));
  const before = complete.length > WINDOW ? average(complete.slice(-2 * WINDOW, -WINDOW).map(point => point.operatingAUD)) : null;
  const change = recent !== null && before !== null && before > 0 ? (recent - before) / before : null;
  const best = complete.reduce<ProfitTrendPoint | null>((top, point) => !top || point.operatingAUD > top.operatingAUD ? point : top, null);
  return { recent, before, change, best, recentMonths: Math.min(WINDOW, complete.length) };
}

function Amount({ value }: { value: number }) {
  return <span className={value < 0 ? s.negative : undefined}>{money(value)}</span>;
}

export default function ProfitTrendSection({ points, selected }: { points?: ProfitTrendPoint[]; selected: string }) {
  if (!points || points.length < 2) return null;
  const pace = profitPace(points);
  const last = points.at(-1)!;
  const changeText = pace.change === null ? null
    : iso(`${pace.change >= 0 ? "+" : minus}${Math.abs(pace.change * 100).toLocaleString("en-AU", { maximumFractionDigits: 0 })}%`);
  const revaluationTotal = points.reduce((sum, point) => sum + point.revaluationAUD, 0);
  const corrections = points.some(point => Math.abs(point.adjustmentsAUD) >= 0.005);

  return (
    <section className={s.card} aria-labelledby="profit-trend-title">
      <div className={s.cardHead}>
        <h3 id="profit-trend-title">سود ماه به ماه</h3>
        <p>دلار · برای دیدن صورت سود هر ماه، روی ستون آن بزنید</p>
      </div>

      <dl className={s.paceGrid}>
        <div className={s.pace}>
          <dt>میانگین سود عملیاتی در {pace.recentMonths} ماه کامل اخیر</dt>
          <dd>{pace.recent === null ? "—" : <><Amount value={pace.recent} /><span className={s.unit}>دلار</span></>}</dd>
          {pace.before !== null && (
            <small>
              {changeText ? <span className={pace.change! >= 0 ? s.paceUp : s.paceDown}>{changeText}</span> : null}
              {" "}نسبت به {WINDOW} ماه قبل از آن ({money(pace.before)} دلار)
            </small>
          )}
        </div>
        <div className={s.pace}>
          <dt>بهترین ماه از نظر سود عملیاتی</dt>
          <dd>{pace.best ? <><Amount value={pace.best.operatingAUD} /><span className={s.unit}>دلار</span></> : "—"}</dd>
          {pace.best && <small>{pace.best.label} · {pace.best.transactions.toLocaleString("en-AU")} معامله</small>}
        </div>
        <div className={s.pace}>
          <dt>سود خالص انباشته تا امروز</dt>
          <dd><Amount value={last.cumulativeAUD} /><span className={s.unit}>دلار</span></dd>
          <small>در {points.length} ماه؛ {money(revaluationTotal)} دلار آن از تغییر نرخ</small>
        </div>
      </dl>

      <ProfitTrendChart points={points} selected={selected} />

      <details className={s.trendTable}>
        <summary>نمایش جدول ماهانه</summary>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col">ماه</th><th scope="col">معامله</th><th scope="col">درآمد</th><th scope="col">سود عملیاتی</th>
                <th scope="col">اثر تغییر نرخ</th>{corrections && <th scope="col">اصلاحات</th>}<th scope="col">سود خالص</th><th scope="col">سود انباشته</th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map(point => (
                <tr key={point.month}>
                  <th scope="row">{point.label}{point.partial && <small>تا امروز؛ با نرخ امروز</small>}</th>
                  <td>{point.transactions.toLocaleString("en-AU")}</td>
                  <td><Amount value={point.revenueAUD} /></td>
                  <td><Amount value={point.operatingAUD} /></td>
                  <td><Amount value={point.revaluationAUD} /></td>
                  {corrections && <td><Amount value={point.adjustmentsAUD} /></td>}
                  <td><strong><Amount value={point.netAUD} /></strong></td>
                  <td><Amount value={point.cumulativeAUD} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
