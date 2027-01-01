/**
 * Profit on the Reports page comes from the same statement as Treasury ›
 * Profitability (AUD, fees plus exchange margin, revaluation apart), not from
 * the Toman figures of reports_daily, so every page quotes one profit.
 */

import { profitSummaryHref, type ProfitSummary } from "@/lib/profit-summary";
import type { ReportDashboard, ReportKpi } from "./types";

const PROFIT_KEYS = new Set(["revenue", "trading-profit", "fee-income", "expenses", "net-profit"]);

function changePercent(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export function statementProfitKpis(current: ProfitSummary, previous: ProfitSummary | null): ReportKpi[] {
  const href = profitSummaryHref(current);
  const metric = (key: string, label: string, value: number, previousValue: number, format: ReportKpi["format"], positiveIsGood = true): ReportKpi => ({
    key, label, value, previousValue, changePercent: changePercent(value, previousValue), format, positiveIsGood, drilldownHref: href,
  });
  return [
    metric("revenue", "Revenue", current.revenue.total, previous?.revenue.total ?? 0, "aud"),
    metric("operating-profit", "Operating Profit", current.operatingProfit, previous?.operatingProfit ?? 0, "aud"),
    metric("expenses", "Costs", current.costs, previous?.costs ?? 0, "aud", false),
    metric("net-profit", "Net Profit", current.net, previous?.net ?? 0, "aud"),
    metric("take-rate", "Take Rate", current.takeRatePct ?? 0, previous?.takeRatePct ?? 0, "percent"),
  ];
}

/** The dashboard with its Toman profit KPIs replaced by the statement's, in the same place. */
export function withStatementProfit(dashboard: ReportDashboard, current: ProfitSummary | null, previous: ProfitSummary | null): ReportDashboard {
  if (!current) return dashboard;
  const profit = statementProfitKpis(current, previous);
  const first = dashboard.kpis.findIndex(kpi => PROFIT_KEYS.has(kpi.key));
  const rest = dashboard.kpis.filter(kpi => !PROFIT_KEYS.has(kpi.key));
  const at = first < 0 ? 0 : first;
  return { ...dashboard, kpis: [...rest.slice(0, at), ...profit, ...rest.slice(at)] };
}
