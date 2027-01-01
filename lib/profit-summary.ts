/**
 * lib/profit-summary.ts
 *
 * The headline of a profit statement, small enough to send to any page that
 * shows profit (Treasury, Ledger, Reports), so every page quotes the same
 * numbers as Treasury › Profitability.
 */

import type { ProfitStatement } from "@/lib/profit-statement";

export type ProfitSummary = {
  period: string;
  periodLabel: string;
  from: string | null;
  to: string;
  closingRate: number;
  revenue: { margin: number; fees: number; services: number; total: number };
  /** Bank transfer fees plus operating expenses, AUD. */
  costs: number;
  directCosts: number;
  expenses: { category: string; aud: number }[];
  operatingProfit: number;
  revaluation: number;
  adjustments: number;
  net: number;
  netAssets: number;
  transactions: number;
  volumeAUD: number;
  customers: number;
  takeRatePct: number | null;
  operatingMarginPct: number | null;
  /** Revenue earned each day (margin and fees), oldest first. */
  daily: { date: string; revenueAUD: number; transactions: number }[];
};

export function profitSummary(st: ProfitStatement): ProfitSummary {
  const i = st.income;
  const days = new Map<string, { revenueAUD: number; transactions: number }>();
  for (const row of i.transactions) {
    const day = days.get(row.date) ?? { revenueAUD: 0, transactions: 0 };
    day.revenueAUD += row.revenueAUD;
    day.transactions += 1;
    days.set(row.date, day);
  }
  return {
    period: st.period, periodLabel: st.periodLabel, from: st.from, to: st.to, closingRate: st.closingRate,
    revenue: { ...i.revenue },
    costs: i.directCosts + i.expenses.total,
    directCosts: i.directCosts,
    expenses: i.expenses.categories.map(item => ({ category: item.category, aud: item.aud })),
    operatingProfit: i.operatingProfit,
    revaluation: i.revaluation.total,
    adjustments: i.adjustments,
    net: st.net.aud,
    netAssets: st.owner.closingNetAssets.aud,
    transactions: i.kpis.transactions,
    volumeAUD: i.kpis.volumeAUD,
    customers: i.kpis.customers,
    takeRatePct: i.kpis.takeRatePct,
    operatingMarginPct: i.kpis.operatingMarginPct,
    daily: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, day]) => ({ date, ...day })),
  };
}

/** The Profitability link for a summary: its month when the range is exactly one month, else all time. */
export function profitSummaryHref(summary: Pick<ProfitSummary, "period" | "from" | "to">): string {
  const base = "/admin/treasury?view=profitability";
  if (/^\d{4}-\d{2}$/.test(summary.period)) return `${base}&period=${summary.period}`;
  const month = summary.from?.slice(0, 7);
  if (month && summary.from === `${month}-01` && summary.to.slice(0, 7) === month) {
    const [year, index] = month.split("-").map(Number);
    const last = new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
    if (summary.to === last || summary.to === "9999-12-31") return `${base}&period=${month}`;
  }
  return base;
}

export const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  it_infrastructure: "IT and infrastructure", office: "Office", rent: "Rent", software: "Software", bank_fees: "Bank fees",
  marketing: "Marketing", salary: "Salaries", tax: "Tax", miscellaneous: "Other expenses",
};
