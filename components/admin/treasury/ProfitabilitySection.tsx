import type { ReactNode } from "react";
import Link from "next/link";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { fmtAUD, fmtIRT, fmtRate } from "@/lib/accounting-engine";
import { EXPENSE_CATEGORY_FA } from "@/lib/treasury-utils";
import type { MoneyLine, ProfitStatement, ProfitTrendPoint, RateSource, SuspectTrade } from "@/lib/profit-statement";
import ProfitPeriodPicker from "@/components/admin/treasury/ProfitPeriodPicker";
import ProfitTrendSection from "@/components/admin/treasury/ProfitTrendSection";
import MonthCloseCard from "@/components/admin/treasury/MonthCloseCard";
import s from "@/styles/admin/ProfitStatement.module.css";
const AGREEMENT_TOLERANCE_AUD = 0.01;

function Amount({ value, format, min }: { value: number; format: (value: number) => string; min: number }) {
  const shown = Math.abs(value) < min ? 0 : value;
  return <span className={shown < 0 ? s.negative : undefined}>{format(shown)}</span>;
}

const Aud = ({ value }: { value: number }) => <Amount value={value} format={fmtAUD} min={0.005} />;
const Irt = ({ value }: { value: number }) => <Amount value={value} format={fmtIRT} min={0.5} />;

function Row({ label, hint, line, kind }: { label: string; hint?: string; line: MoneyLine; kind?: "subtotal" | "total" }) {
  return (
    <tr className={kind ? s[kind] : undefined}>
      <th scope="row">{label}{hint && <small>{hint}</small>}</th>
      <td><Aud value={line.aud} /></td>
      <td><Irt value={line.irt} /></td>
    </tr>
  );
}

function MoneyTable({ first, children }: { first: string; children: ReactNode }) {
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <thead><tr><th scope="col">{first}</th><th scope="col">دلار (AUD)</th><th scope="col">تومان</th></tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function DollarRow({ label, hint, aud, kind }: { label: string; hint?: string; aud: number; kind?: "subtotal" | "total" }) {
  return (
    <tr className={kind ? s[kind] : undefined}>
      <th scope="row">{label}{hint && <small>{hint}</small>}</th>
      <td><Aud value={aud} /></td>
    </tr>
  );
}

function DollarTable({ children }: { children: ReactNode }) {
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <thead><tr><th scope="col">شرح</th><th scope="col">دلار (AUD)</th></tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Fact({ label, hint, line }: { label: string; hint: string; line: MoneyLine }) {
  return (
    <div className={s.fact}>
      <dt>{label}</dt>
      <dd><strong><Aud value={line.aud} /> <span className={s.unit}>AUD</span></strong><span className={s.factToman}><Irt value={line.irt} /> تومان</span></dd>
      <small>{hint}</small>
    </div>
  );
}

const hasValue = (line: MoneyLine) => Math.abs(line.aud) >= 0.005 || Math.abs(line.irt) >= 0.5;
const HELD_TOMAN_MIN_IRT = 1_000_000;

/** What the paper line is about: the toman still held (or owed) at the end of the period. */
function heldTomanHint(st: ProfitStatement): string {
  const { irt, valueAUD, costAUD } = st.heldToman;
  const rate = fmtRate(st.closingRate);
  if (Math.abs(irt) < HELD_TOMAN_MIN_IRT) return "تومانی در حساب‌ها نمانده؛ پس چیزی هم روی کاغذ نیست.";
  if (irt > 0) {
    return `${fmtIRT(irt)} تومان در حساب‌ها مانده که با نرخ ${rate} ${fmtAUD(valueAUD)} دلار می‌ارزد و ${fmtAUD(costAUD)} دلار برایتان تمام شده بود. تا به دلار تبدیل نشود، قطعی نیست.`;
  }
  return `${fmtIRT(-irt)} تومان بدهکارید که پرداختش با نرخ ${rate} ${fmtAUD(-valueAUD)} دلار می‌شود و بابتش ${fmtAUD(-costAUD)} دلار گرفته‌اید. تا پرداخت نشود، قطعی نیست.`;
}

const RATE_SOURCE_FA: Record<RateSource, string> = { closed: "نرخ تأییدشده در بستن ماه", trades: "میانگین خریدهای همان روز", settings: "نرخ تنظیمات" };

/** Names the buy rates the period was valued at, so the paper line can be traced. */
function ratesUsed(st: ProfitStatement): string {
  const closing = `نرخ پایان دوره ${fmtRate(st.closingRate)} (${RATE_SOURCE_FA[st.rateSources.closing]})`;
  if (st.openingRate === null || !st.rateSources.opening) return `${closing}.`;
  return `نرخ ابتدای دوره ${fmtRate(st.openingRate)} (${RATE_SOURCE_FA[st.rateSources.opening]})، ${closing}.`;
}

/** Trades whose Toman amount does not fit AUD × rate: a digit too many or too few moves the whole month's profit. */
function SuspectTrades({ trades }: { trades: SuspectTrade[] }) {
  if (!trades.length) return null;
  const totalAUD = trades.reduce((sum, trade) => sum + trade.effectAUD, 0);
  return (
    <div className={s.alert} role="alert">
      <CircleAlert size={18} aria-hidden="true" />
      <div>
        <p>
          {trades.length === 1 ? "مبلغ تومانِ این معامله" : `مبلغ تومانِ ${trades.length} معامله`} با دلار و نرخش جور نیست و احتمالاً اشتباه تایپی است.
          {" "}به همین خاطر سود این دوره حدود <Aud value={Math.abs(totalAUD)} /> دلار {totalAUD > 0 ? "بیشتر" : "کمتر"} از واقع نشان داده می‌شود.
        </p>
        <ul className={s.suspectList}>
          {trades.map(trade => (
            <li key={trade.id}>
              <span>{trade.date}{trade.sender && <> · <bdi dir="auto">{trade.sender}</bdi></>}</span>
              <span>ثبت‌شده: <Aud value={trade.aud} /> دلار و <Irt value={trade.toman} /> تومان. با نرخش باید حدود <Irt value={trade.expectedToman} /> تومان باشد.</span>
              <Link href={`/admin/ledger?start=${trade.dateGregorian}&end=${trade.dateGregorian}`} prefetch={false} className={s.link}>اصلاح در لجر</Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function ProfitabilitySection({ statement: st, trend }: { statement?: ProfitStatement | null; trend?: ProfitTrendPoint[] }) {
  if (!st) {
    return <p className={s.empty}>برای ساختن صورت سود، نرخ خرید معتبر و نرخ ثبت آورده مالک لازم است. بخش هشدارهای خزانه را بررسی کنید.</p>;
  }
  const { lines, owner, balances, expenses, checks } = st;
  const isAll = st.period === "all";
  const totalExpenses = { aud: -lines.expenses.aud, irt: -lines.expenses.irt };
  const categoryTotal = [...expenses.categories, expenses.transferFees].reduce((sum, line) => ({ aud: sum.aud + line.aud, irt: sum.irt + line.irt }), { aud: 0, irt: 0 });
  const agrees = Math.abs(checks.balancesDifferenceAUD) < AGREEMENT_TOLERANCE_AUD && Math.abs(checks.stockDifferenceAUD) < AGREEMENT_TOLERANCE_AUD
    && Math.abs(checks.splitDifferenceAUD) < AGREEMENT_TOLERANCE_AUD;
  const ledgerHref = `/admin/ledger?type=adjustment${st.from ? `&start=${st.from}&end=${st.to}` : ""}`;

  return (
    <div className={s.page}>
      <ProfitPeriodPicker period={st.period} months={st.months} from={st.from} to={st.to} />

      <section className={s.hero} aria-labelledby="profit-net">
        <div className={s.headline}>
          <span id="profit-net" className={s.headlineLabel}>سود خالص · {st.periodLabel}</span>
          <strong className={st.net.aud < 0 ? s.headlineLoss : s.headlineGain}>{fmtAUD(st.net.aud)} <span className={s.unit}>AUD</span></strong>
          <span className={s.headlineToman}>معادل <Irt value={st.net.irt} /> تومان، با نرخ خرید {fmtRate(st.closingRate)}</span>
          {Math.abs(st.rateSensitivityAUD) >= 1 && (
            <p>هر {fmtRate(1000)} تومان بالا رفتن نرخ، این سود را حدود {fmtRate(Math.abs(st.rateSensitivityAUD))} دلار {st.rateSensitivityAUD < 0 ? "کم" : "زیاد"} می‌کند؛ چون بخشی از دارایی‌ها تومانی است.</p>
          )}
        </div>
        <dl className={s.facts}>
          <Fact label="سود محقق‌شده" hint="قطعی؛ معامله‌های بسته‌شده، کارمزد و هزینه‌ها. با تغییر نرخ عوض نمی‌شود" line={st.realized} />
          <Fact label="سود محقق‌نشده" hint={heldTomanHint(st)} line={st.paper} />
          <Fact label="هزینه‌ها" hint="پرداخت‌شده در این دوره" line={totalExpenses} />
          <Fact label="مانده پس از برداشت مالک" hint="سود خالص منهای برداشت‌ها" line={owner.retained} />
        </dl>
      </section>

      <SuspectTrades trades={st.suspectTrades ?? []} />

      {st.monthClose && (
        <MonthCloseCard key={st.period} state={st.monthClose} netAUD={st.net.aud} />
      )}

      {!agrees && (
        <div className={s.alert} role="alert">
          <CircleAlert size={18} aria-hidden="true" />
          <p>
            عددهای این صفحه با هم نمی‌خوانند:
            {Math.abs(checks.balancesDifferenceAUD) >= AGREEMENT_TOLERANCE_AUD && <> اختلاف جمع حساب‌ها با خالص دارایی <Aud value={checks.balancesDifferenceAUD} /> دلار.</>}
            {Math.abs(checks.stockDifferenceAUD) >= AGREEMENT_TOLERANCE_AUD && <> اختلاف موجودی دلار با حساب‌های دلاری <Aud value={checks.stockDifferenceAUD} /> دلار.</>}
            {Math.abs(checks.splitDifferenceAUD) >= AGREEMENT_TOLERANCE_AUD && <> اختلاف جمع سطرهای سود با سود محقق‌شده <Aud value={checks.splitDifferenceAUD} /> دلار.</>}
            {" "}قبل از تصمیم‌گیری، سطرهای لجر را بررسی کنید.
          </p>
        </div>
      )}

      <ProfitTrendSection points={trend} selected={st.period} />

      <section className={s.card}>
        <h3>این سود از کجا آمده؟</h3>
        <DollarTable>
          <DollarRow label="سود معاملات" hint="خرید و فروش‌های بسته‌شده: دلاری که گرفتید منهای دلاری که تومانِ پرداختی برایتان تمام شده بود" aud={lines.trading.aud} />
          <DollarRow label="کارمزد دریافتی" aud={lines.fees.aud} />
          <DollarRow label="هزینه‌ها و کارمزد انتقال" hint="هزینه تومانی به اندازه دلاری که همان تومان‌ها برایتان تمام شده بود" aud={lines.expenses.aud} />
          <DollarRow label="سود عملیاتی" aud={lines.operating.aud} kind="subtotal" />
          {hasValue(lines.ownerFx) && <DollarRow label="تفاوت نرخ در پول مالک" hint="وقتی تومان به مالک داده یا از او گرفته شده و نرخ ثبت‌شده با بهای آن تومان فرق داشته" aud={lines.ownerFx.aud} />}
          {hasValue(lines.unpaidExpenses) && <DollarRow label="هزینه‌های پرداخت‌نشده" hint="ثبت شده ولی هنوز پرداخت نشده" aud={lines.unpaidExpenses.aud} />}
          {hasValue(lines.adjustments) && <DollarRow label="اصلاحات دستی و سایر" hint="سطرهای تطبیق حساب و اصلاحی؛ نه معامله‌اند نه آورده" aud={lines.adjustments.aud} />}
          <DollarRow label="سود محقق‌شده" aud={st.realized.aud} kind="subtotal" />
          <DollarRow label="سود محقق‌نشده" hint={heldTomanHint(st)} aud={st.paper.aud} />
          <DollarRow label="سود خالص" aud={st.net.aud} kind="total" />
        </DollarTable>
        <p className={s.note}>سود به دلار سنجیده می‌شود. پس دلارهای موجود همیشه همان مبلغ‌اند و سود یا زیان کاغذی ندارند؛ فقط تومانی که هنوز در دست است با تغییر نرخ ارزش دلاری‌اش عوض می‌شود. {ratesUsed(st)}</p>
      </section>

      <div className={s.columns}>
        <section className={s.card}>
          <h3>سود کجا رفته؟</h3>
          <MoneyTable first="شرح">
            <Row label="سود خالص" line={st.net} />
            <Row label="برداشت مالک" hint="برداشت هزینه نیست؛ فقط مانده را کم می‌کند" line={{ aud: -owner.withdrawn.aud, irt: -owner.withdrawn.irt }} />
            <Row label="مانده پس از برداشت" line={owner.retained} kind="subtotal" />
            <Row label="آورده مالک" line={owner.contributed} />
            {!isAll && <Row label="خالص دارایی ابتدای دوره" line={owner.openingNetAssets} />}
            <Row label="خالص دارایی پایان دوره" line={owner.closingNetAssets} kind="total" />
          </MoneyTable>
          <p className={s.note}>ستون تومان در این جدول با نرخ {fmtRate(st.closingRate)} تبدیل شده است.</p>
        </section>

        <section className={s.card}>
          <h3>{isAll ? "پول الان کجاست؟" : "پول در پایان دوره کجا بود؟"}</h3>
          <MoneyTable first="حساب">
            <Row label="بانک‌های دلاری" line={balances.audBanks} />
            <Row label="بانک‌های تومانی" line={balances.irtBanks} />
            {hasValue(balances.transit) && <Row label="پول در راه" line={balances.transit} />}
            <Row label="مانده حساب مشتری‌ها" line={balances.customers} />
            {hasValue(balances.ownerLoan) && <Row label="وام مالک" line={balances.ownerLoan} />}
            {hasValue(balances.unpaid) && <Row label="هزینه و کارمزد پرداخت‌نشده" line={balances.unpaid} />}
            <Row label="خالص دارایی" line={owner.closingNetAssets} kind="total" />
          </MoneyTable>
          <p className={s.note}>دلار آزاد برای فروش: <Aud value={balances.freeAUD} /> دلار.</p>
        </section>
      </div>

      <div className={s.columns}>
        <section className={s.card}>
          <h3>هزینه‌ها به تفکیک دسته</h3>
          <MoneyTable first="دسته">
            {expenses.categories.map(item => <Row key={item.category} label={EXPENSE_CATEGORY_FA[item.category] ?? item.category} line={item} />)}
            {hasValue(expenses.transferFees) && <Row label="کارمزد انتقال" line={expenses.transferFees} />}
            <Row label="جمع" line={categoryTotal} kind="total" />
          </MoneyTable>
        </section>

        <section className={s.card}>
          <h3>روند ماهانه هزینه‌ها</h3>
          <MoneyTable first="ماه">
            {expenses.months.map(item => <Row key={item.month} label={item.label} line={item} />)}
          </MoneyTable>
        </section>
      </div>

      {st.adjustmentRows.length > 0 && (
        <details className={s.card}>
          <summary>سطرهای اصلاحی این دوره ({st.adjustmentRows.length})</summary>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th scope="col">تاریخ و توضیح</th><th scope="col">دلار (AUD)</th><th scope="col">تومان</th></tr></thead>
              <tbody>
                {st.adjustmentRows.map(row => (
                  <tr key={row.id}>
                    <th scope="row">{row.date} · {row.account}{row.notes && <small dir="auto">{row.notes}</small>}</th>
                    <td><Aud value={row.aud} /></td>
                    <td><Irt value={row.irt} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Link href={ledgerHref} prefetch={false} className={s.link}>مشاهده در لجر</Link>
        </details>
      )}

      {agrees && <p className={s.agreement}><CheckCircle2 size={15} aria-hidden="true" />جمع حساب‌ها با خالص دارایی و موجودی دلار با حساب‌های دلاری می‌خواند.</p>}
    </div>
  );
}
