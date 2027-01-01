import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { profitSummaryHref, type ProfitSummary } from "@/lib/profit-summary";
import s from "@/styles/admin/ProfitStatement.module.css";

type Lang = "fa" | "en";

const minus = "\u2212";
// Each number is isolated left to right, so its sign stays in place inside Persian text.
const iso = (text: string) => `\u2066${text}\u2069`;
const money = (value: number) => {
  const shown = Math.abs(value) < 0.005 ? 0 : value;
  return iso(`${shown < 0 ? minus : ""}${Math.abs(shown).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
};
const pct = (value: number | null, digits = 2) => value === null ? "—"
  : iso(`${value < 0 ? minus : ""}${Math.abs(value).toLocaleString("en-AU", { maximumFractionDigits: digits, minimumFractionDigits: digits })}%`);
const count = (value: number) => value.toLocaleString("en-AU");

const TEXT = {
  fa: {
    unit: "دلار",
    title: (label: string) => `سود · ${label}`,
    open: "صورت سود کامل",
    revenue: "درآمد",
    revenueHint: (margin: string, fees: string) => `${margin} اختلاف نرخ · ${fees} کارمزد`,
    costs: "هزینه‌ها",
    costsHint: "هزینه‌ها و کارمزد بانکی انتقال",
    operating: "سود عملیاتی",
    operatingHint: (margin: string) => `حاشیهٔ سود عملیاتی ${margin}`,
    revaluation: "اثر تغییر نرخ ارز",
    revaluationAndCorrections: "تغییر نرخ و اصلاحات",
    revaluationHint: "تومان‌های در دست، با تغییر نرخ خرید",
    correctionsHint: (revaluation: string, corrections: string) => `${revaluation} تغییر نرخ، ${corrections} اصلاحات تطبیق`,
    net: "سود خالص",
    netHint: (transactions: string, take: string) => `${transactions} معامله · نرخ درآمد ${take}`,
    assets: "خالص دارایی",
    assetsHint: (rate: string) => `پایان دوره، با نرخ ${rate} تومان`,
  },
  en: {
    unit: "AUD",
    title: (label: string) => `Profit, ${label}`,
    open: "Open the full statement",
    revenue: "Revenue",
    revenueHint: (margin: string, fees: string) => `${margin} margin · ${fees} fees`,
    costs: "Costs",
    costsHint: "Expenses and bank transfer fees",
    operating: "Operating profit",
    operatingHint: (margin: string) => `Operating margin ${margin}`,
    revaluation: "Currency revaluation",
    revaluationAndCorrections: "Revaluation and corrections",
    revaluationHint: "Toman held, as the buy rate moved",
    correctionsHint: (revaluation: string, corrections: string) => `${revaluation} revaluation, ${corrections} balance corrections`,
    net: "Net profit",
    netHint: (transactions: string, take: string) => `${transactions} transactions · take rate ${take}`,
    assets: "Net assets",
    assetsHint: (rate: string) => `At the end, at ${rate} Toman per AUD`,
  },
} satisfies Record<Lang, unknown>;

function Value({ value, unit, signed, neutral }: { value: number; unit: string; signed?: boolean; neutral?: boolean }) {
  return (
    <dd>
      <span className={!neutral && value <= -0.005 ? s.negative : undefined}>{signed && value >= 0.005 ? iso("+") : ""}{money(value)}</span>
      <span className={s.unit}>{unit}</span>
    </dd>
  );
}

/**
 * The profit of a period in one row, from the same statement as Treasury ›
 * Profitability: revenue, costs, operating profit, revaluation, net profit.
 * Persian by default (Ledger); Reports shows it in English.
 */
export default function ProfitSummaryCards({ summary, note, lang = "fa", title }: {
  summary: ProfitSummary; note?: string; lang?: Lang; title?: string;
}) {
  const t = TEXT[lang];
  const corrections = Math.abs(summary.adjustments) >= 0.005;
  const Arrow = lang === "fa" ? ArrowLeft : ArrowRight;
  return (
    <section className={`${s.page} ${s.summary}`} dir={lang === "fa" ? "rtl" : "ltr"} lang={lang} aria-labelledby="profit-summary-title">
      <div className={s.summaryHead}>
        <h2 id="profit-summary-title">{title ?? t.title(summary.periodLabel)}</h2>
        <Link href={profitSummaryHref(summary)} prefetch={false} className={s.link}>
          {t.open} <Arrow size={12} aria-hidden="true" style={{ verticalAlign: "-1px" }} />
        </Link>
      </div>
      <dl className={s.kpis}>
        <div className={s.kpi}>
          <dt>{t.revenue}</dt><Value value={summary.revenue.total} unit={t.unit} />
          <small>{t.revenueHint(money(summary.revenue.margin), money(summary.revenue.fees + summary.revenue.services))}</small>
        </div>
        <div className={s.kpi}>
          <dt>{t.costs}</dt><Value value={-summary.costs} unit={t.unit} neutral />
          <small>{t.costsHint}</small>
        </div>
        <div className={s.kpi}>
          <dt>{t.operating}</dt><Value value={summary.operatingProfit} unit={t.unit} />
          <small>{t.operatingHint(pct(summary.operatingMarginPct, 1))}</small>
        </div>
        <div className={s.kpi}>
          <dt>{corrections ? t.revaluationAndCorrections : t.revaluation}</dt><Value value={summary.revaluation + summary.adjustments} unit={t.unit} signed />
          <small>{corrections ? t.correctionsHint(money(summary.revaluation), money(summary.adjustments)) : t.revaluationHint}</small>
        </div>
        <div className={`${s.kpi} ${s.kpiStrong}`}>
          <dt>{t.net}</dt><Value value={summary.net} unit={t.unit} />
          <small>{t.netHint(count(summary.transactions), pct(summary.takeRatePct))}</small>
        </div>
        <div className={s.kpi}>
          <dt>{t.assets}</dt><Value value={summary.netAssets} unit={t.unit} />
          <small>{t.assetsHint(count(Math.round(summary.closingRate)))}</small>
        </div>
      </dl>
      {note && <p className={s.note}>{note}</p>}
    </section>
  );
}
