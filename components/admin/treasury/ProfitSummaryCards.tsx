import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { profitSummaryHref, type ProfitSummary } from "@/lib/profit-summary";
import s from "@/styles/admin/ProfitStatement.module.css";

const minus = "\u2212";
const money = (value: number) => {
  const shown = Math.abs(value) < 0.005 ? 0 : value;
  return `${shown < 0 ? minus : ""}${Math.abs(shown).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const pct = (value: number | null, digits = 2) => value === null ? "—" : `${value.toLocaleString("en-AU", { maximumFractionDigits: digits, minimumFractionDigits: digits })}%`;

function Value({ value, signed, neutral }: { value: number; signed?: boolean; neutral?: boolean }) {
  return (
    <dd>
      <span className={!neutral && value <= -0.005 ? s.negative : undefined}>{signed && value >= 0.005 ? "+" : ""}{money(value)}</span>
      <span className={s.unit}>AUD</span>
    </dd>
  );
}

/**
 * The profit of a period in one row, from the same statement as Treasury ›
 * Profitability: revenue, costs, operating profit, revaluation, net profit.
 */
export default function ProfitSummaryCards({ summary, note }: { summary: ProfitSummary; note?: string }) {
  const corrections = Math.abs(summary.adjustments) >= 0.005;
  return (
    <section className={`${s.page} ${s.summary}`} dir="ltr" lang="en" aria-labelledby="profit-summary-title">
      <div className={s.summaryHead}>
        <h2 id="profit-summary-title">Profit, {summary.periodLabel}</h2>
        <Link href={profitSummaryHref(summary)} prefetch={false} className={s.link}>
          Open the full statement <ArrowRight size={12} aria-hidden="true" style={{ verticalAlign: "-1px" }} />
        </Link>
      </div>
      <dl className={s.kpis}>
        <div className={s.kpi}>
          <dt>Revenue</dt><Value value={summary.revenue.total} />
          <small>{money(summary.revenue.margin)} margin · {money(summary.revenue.fees + summary.revenue.services)} fees</small>
        </div>
        <div className={s.kpi}>
          <dt>Costs</dt><Value value={-summary.costs} neutral />
          <small>Expenses and bank transfer fees</small>
        </div>
        <div className={s.kpi}>
          <dt>Operating profit</dt><Value value={summary.operatingProfit} />
          <small>Operating margin {pct(summary.operatingMarginPct, 1)}</small>
        </div>
        <div className={s.kpi}>
          <dt>{corrections ? "Revaluation and corrections" : "Currency revaluation"}</dt><Value value={summary.revaluation + summary.adjustments} signed />
          <small>{corrections ? `${money(summary.revaluation)} revaluation, ${money(summary.adjustments)} balance corrections` : "Toman held, as the buy rate moved"}</small>
        </div>
        <div className={`${s.kpi} ${s.kpiStrong}`}>
          <dt>Net profit</dt><Value value={summary.net} />
          <small>{summary.transactions.toLocaleString("en-AU")} transactions · take rate {pct(summary.takeRatePct)}</small>
        </div>
        <div className={s.kpi}>
          <dt>Net assets</dt><Value value={summary.netAssets} />
          <small>At the end, at {Math.round(summary.closingRate).toLocaleString("en-AU")} Toman per AUD</small>
        </div>
      </dl>
      {note && <p className={s.note}>{note}</p>}
    </section>
  );
}
