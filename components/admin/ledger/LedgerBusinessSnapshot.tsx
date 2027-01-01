import {
  ArrowDownLeft,
  ReceiptText,
  ArrowUpRight,
  Banknote,
  BriefcaseBusiness,
  ChartNoAxesCombined,
  CircleDollarSign,
  Landmark,
  Scale,
  TrendingUp,
  WalletCards,
} from "lucide-react";
import styles from "@/styles/admin/LedgerOverview.module.css";

type LedgerBusinessSnapshotProps = {
  /** AUD, from the profit statement; null when record filters make expenses unassignable. */
  operatingProfit: number | null;
  /** Expenses and bank transfer fees of the date range, AUD; null with record filters or without a statement. */
  periodCosts: number | null;
  /** Revenue of the selected transactions (exchange margin plus fees), AUD. */
  periodRevenue: number;
  periodMargin: number;
  periodFees: number;
  audInventory: number;
  irtLiquidity: number;
  netBusinessValue: number;
  tradeCount: number;
  tradeVolume: number;
  averageBuyRate: number;
  averageSellRate: number;
  wac: number;
  openingInventory: number;
  audPurchased: number;
  audSold: number;
  closingInventory: number;
  otherInventoryMovement: number;
};

const fmtIRT = (value: number) => Math.round(value).toLocaleString("en-AU");
const fmtAUD = (value: number) => value.toLocaleString("en-AU", { maximumFractionDigits: 2 });

function Value({ value, currency }: { value: number | null; currency: "IRT" | "AUD" }) {
  if (value === null) return <bdi className={styles.value} dir="ltr">—</bdi>;
  return (
    <bdi className={styles.value} dir="ltr">
      {currency === "AUD" ? fmtAUD(value) : fmtIRT(value)} <small>{currency}</small>
    </bdi>
  );
}

export default function LedgerBusinessSnapshot(props: LedgerBusinessSnapshotProps) {
  return (
    <section className={styles.snapshot} dir="rtl" aria-labelledby="ledger-snapshot-title">
      <header className={styles.header}>
        <div className={styles.headingIntro}>
          <span className={styles.headingIcon} aria-hidden="true">
            <ChartNoAxesCombined size={20} />
          </span>
          <div className={styles.headingCopy}>
            <div className={styles.headingTitleRow}>
              <h2 id="ledger-snapshot-title">نمای مدیریتی دفتر کل</h2>
              <span className={styles.headingBadge}>خلاصه کسب‌وکار</span>
            </div>
            <p>تصویر یکپارچه سودآوری، نقدینگی و موجودی بر اساس داده‌های دفتر کل</p>
          </div>
        </div>
        <div className={styles.periodMeta}>
          <small>حجم معاملات دوره</small>
          <strong dir="ltr">{fmtAUD(props.tradeVolume)} AUD</strong>
          <span>{props.tradeCount.toLocaleString("en-AU")} معامله تاییدشده</span>
        </div>
      </header>

      <div className={styles.primaryGrid}>
        <article className={`${styles.primaryMetric} ${styles.primaryMetricEmphasis}`}>
          <span className={`${styles.icon} ${props.operatingProfit === null ? styles.iconNeutral : props.operatingProfit >= 0 ? styles.iconPositive : styles.iconNegative}`}>
            <TrendingUp size={20} />
          </span>
          <div>
            <span className={styles.label}>سود عملیاتی دوره</span>
            <Value value={props.operatingProfit} currency="AUD" />
            <small className={styles.description}>
              {props.operatingProfit === null
                ? "با فیلتر نوع، حساب یا جستجو محاسبه نمی‌شود؛ هزینه‌ها به سطر خاصی تعلق ندارند"
                : "درآمد منهای هزینه‌های دوره؛ همان عدد خزانه و گزارش‌ها"}
            </small>
          </div>
        </article>

        <article className={styles.primaryMetric}>
          <span className={`${styles.icon} ${props.periodRevenue >= 0 ? styles.iconPositive : styles.iconNegative}`}>
            <CircleDollarSign size={20} />
          </span>
          <div>
            <span className={styles.label}>درآمد دوره</span>
            <Value value={props.periodRevenue} currency="AUD" />
            <small className={styles.description}>اختلاف نرخ و کارمزد معاملات، با نرخ خرید روز هر معامله</small>
          </div>
        </article>

        <article className={styles.primaryMetric}>
          <span className={`${styles.icon} ${styles.iconInfo}`}><WalletCards size={20} /></span>
          <div>
            <span className={styles.label}>موجودی دلار</span>
            <Value value={props.audInventory} currency="AUD" />
            <small className={styles.description}>موجودی واقعی قابل معامله</small>
          </div>
        </article>

        <article className={styles.primaryMetric}>
          <span className={`${styles.icon} ${styles.iconInfo}`}><Landmark size={20} /></span>
          <div>
            <span className={styles.label}>نقدینگی ریالی</span>
            <Value value={props.irtLiquidity} currency="IRT" />
            <small className={styles.description}>موجودی حساب‌های بانکی ایران</small>
          </div>
        </article>

        <article className={styles.primaryMetric}>
          <span className={`${styles.icon} ${styles.iconNeutral}`}><BriefcaseBusiness size={20} /></span>
          <div>
            <span className={styles.label}>ارزش خالص کسب‌وکار</span>
            <Value value={props.netBusinessValue} currency="IRT" />
            <small className={styles.description}>دارایی‌ها پس از کسر بدهی‌ها؛ شامل آورده مالک</small>
          </div>
        </article>
      </div>

      <div className={styles.detailGrid}>
        <div className={styles.detailItem}>
          <span><TrendingUp size={15} /> درآمد از اختلاف نرخ</span>
          <Value value={props.periodMargin} currency="AUD" />
        </div>
        <div className={styles.detailItem}>
          <span><Banknote size={15} /> درآمد کارمزد</span>
          <Value value={props.periodFees} currency="AUD" />
        </div>
        <div className={styles.detailItem}>
          <span><ReceiptText size={15} /> هزینه‌های دوره</span>
          <Value value={props.periodCosts === null ? null : -props.periodCosts} currency="AUD" />
        </div>
        <div className={styles.detailItem}>
          <span><ArrowDownLeft size={15} /> میانگین نرخ خرید</span>
          <bdi className={styles.value} dir="ltr">{fmtIRT(props.averageBuyRate)}</bdi>
        </div>
        <div className={styles.detailItem}>
          <span><ArrowUpRight size={15} /> میانگین نرخ فروش</span>
          <bdi className={styles.value} dir="ltr">{fmtIRT(props.averageSellRate)}</bdi>
        </div>
        <div className={styles.detailItem}>
          <span><Scale size={15} /> {props.audInventory > 0 ? "میانگین موزون خرید" : "آخرین میانگین موزون خرید"}</span>
          <bdi className={styles.value} dir="ltr">{fmtIRT(props.wac)} <small>IRT</small></bdi>
        </div>
      </div>

      <div className={styles.inventoryFlow} aria-label="گردش موجودی دلار در دوره">
        <div className={styles.flowTitle}>
          <WalletCards size={18} />
          <span><strong>گردش موجودی دلار</strong><small>تطبیق موجودی در دوره انتخاب‌شده</small></span>
        </div>
        <div className={styles.flowEquation}>
          <div><span>ابتدای دوره</span><strong dir="ltr">{fmtAUD(props.openingInventory)} AUD</strong></div>
          <i aria-hidden="true">+</i>
          <div className={styles.flowPositive}><span>خرید دوره</span><strong dir="ltr">{fmtAUD(props.audPurchased)} AUD</strong></div>
          <i aria-hidden="true">−</i>
          <div className={styles.flowNegative}><span>فروش دوره</span><strong dir="ltr">{fmtAUD(props.audSold)} AUD</strong></div>
          <i aria-hidden="true">+</i>
          <div><span>سایر گردش‌های موجودی</span><strong dir="ltr">{fmtAUD(props.otherInventoryMovement)} AUD</strong></div>
          <i aria-hidden="true">=</i>
          <div className={styles.flowClosing}><span>موجودی پایان دوره</span><strong dir="ltr">{fmtAUD(props.closingInventory)} AUD</strong></div>
        </div>
      </div>
    </section>
  );
}
