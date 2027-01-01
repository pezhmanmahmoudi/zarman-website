import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, CheckCircle2, CircleAlert } from "lucide-react";
import type { ProfitStatement, ProfitTrendPoint, RateSource, SuspectTrade } from "@/lib/profit-statement";
import type { TransactionRevenue } from "@/lib/income-statement";
import { EXPENSE_CATEGORY_FA } from "@/lib/treasury-utils";
import ProfitPeriodPicker from "@/components/admin/treasury/ProfitPeriodPicker";
import ProfitTrendSection from "@/components/admin/treasury/ProfitTrendSection";
import MonthCloseCard from "@/components/admin/treasury/MonthCloseCard";
import s from "@/styles/admin/ProfitStatement.module.css";

const AGREEMENT_TOLERANCE_AUD = 0.01;
const TOP_TRANSACTIONS = 8;

const RATE_SOURCE: Record<RateSource, string> = {
  closed: "نرخ تأییدشده در بستن ماه", trades: "میانگین خریدهای همان روز", settings: "نرخ تنظیمات",
};

// Each number is isolated left to right, so its minus sign or percent stays in place inside Persian text.
const minus = "\u2212";
const iso = (text: string) => `\u2066${text}\u2069`;
const plain = (value: number, digits = 2) => {
  const shown = Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value;
  return `${shown < 0 ? minus : ""}${Math.abs(shown).toLocaleString("en-AU", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
const money = (value: number, digits = 2) => iso(plain(value, digits));
const whole = (value: number) => iso(`${value < 0 ? minus : ""}${Math.round(Math.abs(value)).toLocaleString("en-AU")}`);
const pct = (value: number | null, digits = 2) => value === null ? "—" : iso(`${plain(value, digits)}%`);
const count = (value: number) => value.toLocaleString("en-AU");

/** A money figure; negative results are red, but a cost (`neutral`) keeps the normal ink. */
function Aud({ value, signed, digits = 2, neutral }: { value: number; signed?: boolean; digits?: number; neutral?: boolean }) {
  const positive = signed && value >= 0.5 * 10 ** -digits;
  return <span className={!neutral && value <= -0.5 * 10 ** -digits ? s.negative : undefined}>{iso(`${positive ? "+" : ""}${plain(value, digits)}`)}</span>;
}

function Line({ label, hint, value, revenue, kind, indent, cost }: {
  label: string; hint?: ReactNode; value: number; revenue: number; kind?: "subtotal" | "total"; indent?: boolean; cost?: boolean;
}) {
  const share = revenue > 0 ? value / revenue * 100 : null;
  return (
    <tr className={[kind ? s[kind] : "", indent ? s.indent : ""].join(" ").trim() || undefined}>
      <th scope="row">{label}{hint && <small>{hint}</small>}</th>
      <td><Aud value={value} neutral={cost} /></td>
      <td className={s.dim}>{share === null ? "" : pct(share, 1)}</td>
    </tr>
  );
}

function Section({ label }: { label: string }) {
  return <tr className={s.section}><th scope="rowgroup" colSpan={3}>{label}</th></tr>;
}

// ── Pieces ─────────────────────────────────────────────────────────────────

function SuspectTrades({ trades }: { trades: SuspectTrade[] }) {
  if (!trades.length) return null;
  const totalAUD = trades.reduce((sum, trade) => sum + trade.effectAUD, 0);
  return (
    <div className={s.alert} role="alert">
      <CircleAlert size={18} aria-hidden="true" />
      <div>
        <p>
          مبلغ تومانِ {trades.length === 1 ? "این معامله" : `${count(trades.length)} معامله`} با مبلغ دلار و نرخ آن جور نیست و احتمالاً اشتباه تایپی است.
          {" "}به همین خاطر سود این دوره حدود <strong>{money(Math.abs(totalAUD))} دلار {totalAUD > 0 ? "بیشتر" : "کمتر"}</strong> از مقدار واقعی نشان داده می‌شود.
        </p>
        <ul className={s.suspectList}>
          {trades.map(trade => (
            <li key={trade.id}>
              <span>{trade.date}{trade.sender && <> · <bdi>{trade.sender}</bdi></>}</span>
              <span>ثبت‌شده: {money(trade.aud)} دلار و {whole(trade.toman)} تومان. با نرخ خودش باید حدود {whole(trade.expectedToman)} تومان باشد.</span>
              <Link href={`/admin/ledger?start=${trade.dateGregorian}&end=${trade.dateGregorian}`} prefetch={false} className={s.link}>اصلاح در لجر</Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function previousMonth(trend: ProfitTrendPoint[] | undefined, period: string) {
  const index = trend?.findIndex(point => point.month === period) ?? -1;
  return index > 0 ? trend![index - 1] : null;
}

function Delta({ st, trend }: { st: ProfitStatement; trend?: ProfitTrendPoint[] }) {
  const current = trend?.find(point => point.month === st.period);
  if (!current) return null;
  if (current.partial) return <span className={`${s.delta} ${s.deltaFlat}`}>تا امروز</span>;
  const before = previousMonth(trend, st.period);
  if (!before || Math.abs(before.netAUD) < 1) return null;
  const change = (st.net.aud - before.netAUD) / Math.abs(before.netAUD) * 100;
  const up = change >= 0;
  return (
    <span className={`${s.delta} ${up ? s.deltaUp : s.deltaDown}`}>
      {up ? <ArrowUpRight size={13} aria-hidden="true" /> : <ArrowDownRight size={13} aria-hidden="true" />}
      {pct(Math.abs(change), 0)} {up ? "بیشتر" : "کمتر"} از {before.label.split(" ")[0]}
    </span>
  );
}

function summary(st: ProfitStatement): string {
  const i = st.income;
  const n = i.kpis.transactions;
  if (!n && Math.abs(i.expenses.total) < 0.005 && Math.abs(i.revaluation.total) < 0.005) return "در این دوره معامله، هزینه یا تغییر نرخی ثبت نشده است.";
  const parts: string[] = [];
  parts.push(n
    ? `${count(n)} معامله ${money(i.revenue.total)} دلار درآمد داشت؛ یعنی ${pct(i.kpis.takeRatePct)} از ${whole(i.kpis.volumeAUD)} دلاری که مبادله شد.`
    : "در این دوره معامله‌ای ثبت نشده است.");
  const costs = i.directCosts + i.expenses.total;
  parts.push(costs >= 0.005
    ? `پس از کسر ${money(costs)} دلار هزینه، سود عملیاتی ${money(i.operatingProfit)} دلار شد.`
    : "هزینه‌ای ثبت نشده است، پس همهٔ درآمد سود عملیاتی است.");
  if (Math.abs(i.revaluation.total) >= 0.005) {
    parts.push(`تغییر نرخ، ارزش دلاری تومان‌های در دست را ${money(Math.abs(i.revaluation.total))} دلار ${i.revaluation.total >= 0 ? "افزایش" : "کاهش"} داد.`);
  }
  return parts.join(" ");
}

function SplitRow({ label, hint, value, max, tone }: { label: string; hint: string; value: number; max: number; tone: string }) {
  const width = max > 0 ? Math.max(2, Math.abs(value) / max * 100) : 0;
  return (
    <dl className={s.split}>
      <dt>{label}</dt>
      <dd><Aud value={value} signed /> <span className={s.unit}>دلار</span></dd>
      <div className={s.splitBar} aria-hidden="true"><span className={tone} style={{ width: `${width}%`, insetInlineStart: 0 }} /></div>
      <small>{hint}</small>
    </dl>
  );
}

function Hero({ st, trend }: { st: ProfitStatement; trend?: ProfitTrendPoint[] }) {
  const i = st.income;
  const rateMove = st.openingRate ? `از ${whole(st.openingRate)} به ${whole(st.closingRate)}` : `به ${whole(st.closingRate)}`;
  const max = Math.max(Math.abs(i.operatingProfit), Math.abs(i.revaluation.total), Math.abs(i.adjustments));
  return (
    <section className={s.hero} aria-labelledby="profit-net">
      <div className={s.heroMain}>
        <h2 id="profit-net">سود خالص · {st.periodLabel}</h2>
        <div className={s.heroFigure}>
          <strong className={st.net.aud < 0 ? s.negative : undefined}>{money(st.net.aud)}<span className={s.unit}>دلار</span></strong>
          <Delta st={st} trend={trend} />
        </div>
        <span className={s.heroToman}>معادل {whole(st.net.irt)} تومان با نرخ خرید {whole(st.closingRate)}</span>
        <p className={s.heroSummary}>{summary(st)}</p>
      </div>
      <div className={s.heroSplit}>
        <SplitRow label="سود عملیاتی" value={i.operatingProfit} max={max} tone={s.splitOperating}
          hint="درآمد از مشتری‌ها منهای هزینه‌ها. قطعی است و با تغییر نرخ عوض نمی‌شود." />
        <SplitRow label="اثر تغییر نرخ ارز" value={i.revaluation.total} max={max} tone={s.splitRevaluation}
          hint={`سود یا زیان تومان‌های در دست، وقتی نرخ خرید ${rateMove} رسید. تا وقتی این تومان خرج نشود، باز هم تغییر می‌کند.`} />
        {Math.abs(i.adjustments) >= 0.005 && (
          <SplitRow label="اصلاحات تطبیق حساب" value={i.adjustments} max={max} tone={s.splitOperating}
            hint="سطرهای تطبیق که مانده‌های ما را با بانک یکی می‌کنند." />
        )}
      </div>
    </section>
  );
}

function Kpis({ st }: { st: ProfitStatement }) {
  const { kpis, revenue, byDirection } = st.income;
  return (
    <dl className={s.kpis}>
      <div className={s.kpi}><dt>درآمد</dt><dd>{money(revenue.total)}<span className={s.unit}>دلار</span></dd><small>{money(revenue.margin)} اختلاف نرخ · {money(revenue.fees + revenue.services)} کارمزد</small></div>
      <div className={s.kpi}><dt>حجم مبادله</dt><dd>{whole(kpis.volumeAUD)}<span className={s.unit}>دلار</span></dd><small>{whole(byDirection.sell.volumeAUD)} فروش · {whole(byDirection.buy.volumeAUD)} خرید</small></div>
      <div className={s.kpi}><dt>معامله</dt><dd>{count(kpis.transactions)}</dd><small>{count(kpis.customers)} مشتری</small></div>
      <div className={s.kpi}><dt>نرخ درآمد</dt><dd>{pct(kpis.takeRatePct)}</dd><small>درآمد نسبت به حجم مبادله</small></div>
      <div className={s.kpi}><dt>درآمد هر معامله</dt><dd>{kpis.revenuePerTransaction === null ? "—" : <>{money(kpis.revenuePerTransaction)}<span className={s.unit}>دلار</span></>}</dd><small>اختلاف نرخ و کارمزد با هم</small></div>
      <div className={s.kpi}><dt>حاشیهٔ سود عملیاتی</dt><dd>{pct(kpis.operatingMarginPct, 1)}</dd><small>سود عملیاتی تقسیم بر درآمد</small></div>
    </dl>
  );
}

function IncomeStatement({ st }: { st: ProfitStatement }) {
  const i = st.income;
  const r = i.revenue.total;
  return (
    <section className={s.card} aria-labelledby="pl-title">
      <div className={s.cardHead}>
        <h3 id="pl-title">صورت سود و زیان</h3>
        <p>دلار · سهم هر سطر از درآمد</p>
      </div>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead><tr><th scope="col">شرح</th><th scope="col">دلار</th><th scope="col">سهم از درآمد</th></tr></thead>
          <tbody>
            <Section label="درآمد" />
            <Line label="سود اختلاف نرخ" hint="نرخ مشتری در برابر نرخ خرید ما در همان روز" value={i.revenue.margin} revenue={r} indent />
            <Line label="کارمزد انتقال" value={i.revenue.fees} revenue={r} indent />
            {Math.abs(i.revenue.services) >= 0.005 && <Line label="کارمزد خدمات" hint="انتقال فوری، هتل و بازپرداخت" value={i.revenue.services} revenue={r} indent />}
            <Line label="جمع درآمد" value={r} revenue={r} kind="subtotal" />
            {Math.abs(i.directCosts) >= 0.005 && <>
              <Line label="کارمزد بانکی انتقال" hint="کارمزدی که خودمان برای انتقال‌ها پرداختیم" value={-i.directCosts} revenue={r} indent cost />
              <Line label="سود ناخالص" value={i.grossProfit} revenue={r} kind="subtotal" />
            </>}
            <Section label="هزینه‌های عملیاتی" />
            {i.expenses.categories.length === 0 && <Line label="هزینه‌ای ثبت نشده است" value={0} revenue={r} indent />}
            {i.expenses.categories.map(item => (
              <Line key={item.category} label={EXPENSE_CATEGORY_FA[item.category] ?? item.category} value={-item.aud} revenue={r} indent cost />
            ))}
            <Line label="سود عملیاتی" value={i.operatingProfit} revenue={r} kind="subtotal" />
            <Section label="خارج از معاملات" />
            <Line label="اثر تغییر نرخ ارز" hint="تسعیر تومان‌های در دست با تغییر نرخ خرید" value={i.revaluation.total} revenue={r} indent />
            {Math.abs(i.adjustments) >= 0.005 && <Line label="اصلاحات تطبیق حساب" hint="سطرهای تطبیق با بانک" value={i.adjustments} revenue={r} indent />}
            <Line label="سود خالص" value={st.net.aud} revenue={r} kind="total" />
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── Bridge (waterfall) ─────────────────────────────────────────────────────

type Step = { label: string; value: number; kind: "up" | "down" | "total" };
/** The least height, in chart units, a bar of the bridge is drawn with. */
const MIN_BAR_HEIGHT = 8;

function ProfitBridge({ st }: { st: ProfitStatement }) {
  const i = st.income;
  const steps: Step[] = [{ label: "درآمد", value: i.revenue.total, kind: "total" }];
  if (Math.abs(i.directCosts) >= 0.005) steps.push({ label: "کارمزد بانکی", value: -i.directCosts, kind: "down" });
  if (Math.abs(i.expenses.total) >= 0.005) steps.push({ label: "هزینه‌ها", value: -i.expenses.total, kind: "down" });
  steps.push({ label: "سود عملیاتی", value: i.operatingProfit, kind: "total" });
  if (Math.abs(i.revaluation.total) >= 0.005) steps.push({ label: "تغییر نرخ", value: i.revaluation.total, kind: i.revaluation.total >= 0 ? "up" : "down" });
  if (Math.abs(i.adjustments) >= 0.005) steps.push({ label: "اصلاحات", value: i.adjustments, kind: i.adjustments >= 0 ? "up" : "down" });
  steps.push({ label: "سود خالص", value: st.net.aud, kind: "total" });

  let running = 0;
  const bars = steps.map(step => {
    if (step.kind === "total") { running = step.value; return { ...step, from: 0, to: step.value }; }
    const from = running; running += step.value;
    return { ...step, from, to: running };
  });
  const values = bars.flatMap(bar => [bar.from, bar.to, 0]);
  const top = Math.max(...values), bottom = Math.min(...values);
  const span = top - bottom || 1;
  const W = 560, H = 250, padTop = 22, padBottom = 38, padX = 8;
  const plotH = H - padTop - padBottom;
  const y = (value: number) => padTop + (top - value) / span * plotH;
  const slot = (W - padX * 2) / bars.length;
  const barW = Math.min(56, slot * 0.58);
  const colour = { up: "var(--pl-up)", down: "var(--pl-down)", total: "var(--pl-total)" } as const;
  // The page reads right to left, so the first step sits at the right.
  const xOf = (index: number) => W - padX - slot * (index + 1) + (slot - barW) / 2;

  return (
    <section className={s.card} aria-labelledby="bridge-title">
      <div className={s.cardHead}>
        <h3 id="bridge-title">از درآمد تا سود خالص</h3>
        <p>دلار</p>
      </div>
      <figure className={s.bridge}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={steps.map(step => `${step.label} ${money(step.value)} دلار`).join("، ")}>
          <line className={s.bridgeAxis} x1={padX} x2={W - padX} y1={y(0)} y2={y(0)} />
          {bars.map((bar, index) => {
            const x = xOf(index);
            const rises = bar.to >= bar.from;
            // A small amount next to the revenue bar would be a hairline: it keeps a visible height,
            // grown from where it starts in the direction it moves, and its label gives the amount.
            const height = Math.max(MIN_BAR_HEIGHT, Math.abs(y(bar.from) - y(bar.to)));
            const yTop = rises ? y(bar.from) - height : y(bar.from);
            const next = bars[index + 1];
            const labelY = rises ? yTop - 6 : yTop + height + 13;
            const sign = bar.kind === "total" ? "" : bar.value >= 0 ? "+" : "";
            return (
              <g key={bar.label}>
                <rect className={s.bridgeBar} x={x} y={yTop} width={barW} height={height} rx={Math.min(4, height / 4)} fill={colour[bar.kind]}>
                  <title>{`${bar.label}: ${money(bar.value)} دلار`}</title>
                </rect>
                {next && <line className={s.bridgeConnector} x1={x} x2={xOf(index + 1) + barW} y1={y(bar.to)} y2={y(bar.to)} />}
                <text className={s.bridgeValue} x={x + barW / 2} y={labelY} textAnchor="middle" direction="ltr">{sign}{plain(bar.value, Math.abs(bar.value) >= 1000 ? 0 : 2)}</text>
                <text className={s.bridgeLabel} x={x + barW / 2} y={H - 14} textAnchor="middle">{bar.label}</text>
              </g>
            );
          })}
        </svg>
        <ul className={s.legend}>
          <li><span className={s.swatch} style={{ background: "var(--pl-total)" }} />جمع</li>
          <li><span className={s.swatch} style={{ background: "var(--pl-up)" }} />سود را بیشتر می‌کند</li>
          <li><span className={s.swatch} style={{ background: "var(--pl-down)" }} />سود را کمتر می‌کند</li>
        </ul>
      </figure>
    </section>
  );
}

// ── Revenue by direction, currency position ────────────────────────────────

function Directions({ st }: { st: ProfitStatement }) {
  const { sell, buy } = st.income.byDirection;
  const rows = [
    { key: "sell", title: "مشتری‌هایی که تومان می‌دهند", sub: "ما دلار پرداخت می‌کنیم", side: sell },
    { key: "buy", title: "مشتری‌هایی که دلار می‌دهند", sub: "ما تومان پرداخت می‌کنیم", side: buy },
  ];
  return (
    <section className={s.card} aria-labelledby="direction-title">
      <div className={s.cardHead}>
        <h3 id="direction-title">درآمد به تفکیک جهت معامله</h3>
        <p>دلار</p>
      </div>
      <div className={s.directions}>
        {rows.map(({ key, title, sub, side }) => (
          <div key={key} className={s.direction}>
            <h4>{title}<small>{sub}</small></h4>
            <strong><Aud value={side.revenueAUD} /><span className={s.unit}>دلار</span></strong>
            <dl>
              <div><dt>معامله</dt><dd>{count(side.count)}</dd></div>
              <div><dt>حجم مبادله (دلار)</dt><dd>{whole(side.volumeAUD)}</dd></div>
              <div><dt>سود اختلاف نرخ</dt><dd><Aud value={side.marginAUD} /></dd></div>
              <div><dt>میانگین اختلاف نرخ</dt><dd>{side.volumeAUD > 0 ? pct(side.marginAUD / side.volumeAUD * 100) : "—"}</dd></div>
            </dl>
          </div>
        ))}
      </div>
      <p className={s.note}>
        هر معامله با نرخ خرید همان روز سنجیده می‌شود؛ همان نرخی که تومان‌های ما با آن ارزش‌گذاری می‌شوند. برای همین درآمد خرید دلار بیشتر
        همان کارمزد است و اختلاف نرخ در فروش دلار به دست می‌آید. اختلاف نرخ منفی یعنی مشتری نرخی بهتر از بهای تمام‌شدهٔ دلار برای ما گرفته است.
      </p>
    </section>
  );
}

function Position({ st }: { st: ProfitStatement }) {
  const { revaluation } = st.income;
  const held = st.heldToman.irt;
  const sensitivity = st.rateSensitivityAUD;
  const opening = st.openingRate && st.rateSources.opening
    ? `${whole(st.openingRate)} (${RATE_SOURCE[st.rateSources.opening]})` : null;
  return (
    <section className={s.card} aria-labelledby="position-title">
      <div className={s.cardHead}>
        <h3 id="position-title">وضعیت ارزی</h3>
        <p>پایان دوره</p>
      </div>
      <dl className={s.position}>
        <div><dt>تومان در دست</dt><dd>{whole(held)}</dd><small>معادل {money(held / st.closingRate)} دلار با نرخ {whole(st.closingRate)}</small></div>
        <div><dt>اگر نرخ خرید ۱٬۰۰۰ تومان افزایش یابد</dt><dd><Aud value={sensitivity} signed /><span className={s.unit}>دلار</span></dd><small>تغییر سود از سمت تومان‌ها</small></div>
        <div><dt>اثر نرخ روی تومانِ ابتدای دوره</dt><dd><Aud value={revaluation.opening} signed /></dd><small>{whole(revaluation.openingToman)} تومان{opening ? `؛ نرخ از ${opening} به ${whole(st.closingRate)}` : ""}</small></div>
        <div><dt>اثر نرخ روی تومان‌های جابه‌جاشده در دوره</dt><dd><Aud value={revaluation.movements + revaluation.other} signed /></dd><small>از نرخ روز هر دریافت و پرداخت تا نرخ پایان دوره{Math.abs(revaluation.other) >= 0.5 ? `؛ شامل ${money(revaluation.other)} برای هزینه‌ها و وام‌ها` : ""}</small></div>
      </dl>
      <p className={s.note}>
        نرخ پایان دوره {whole(st.closingRate)} ({RATE_SOURCE[st.rateSources.closing]}){opening ? `، نرخ ابتدای دوره ${opening}` : ""}.
        {" "}مانده‌های دلاری با تغییر نرخ عوض نمی‌شوند، چون سود به دلار سنجیده می‌شود.
      </p>
    </section>
  );
}

// ── Transactions ───────────────────────────────────────────────────────────

function TransactionRows({ rows, ledger }: { rows: TransactionRevenue[]; ledger?: boolean }) {
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <thead>
          <tr>
            <th scope="col">مشتری</th><th scope="col">جهت</th><th scope="col">دلار</th><th scope="col">نرخ مشتری</th>
            <th scope="col">نرخ ما</th><th scope="col">اختلاف نرخ</th><th scope="col">کارمزد</th><th scope="col">درآمد</th>
            {ledger && <th scope="col"><span className={s.srOnly}>لجر</span></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id}>
              <th scope="row"><span className={s.who}><bdi>{row.sender ?? "—"}</bdi><span>{row.dateJalali || row.date}</span></span></th>
              <td><span className={s.badge}>{row.direction === "sell_aud" ? "تومان به دلار" : "دلار به تومان"}</span></td>
              <td>{money(row.aud)}</td>
              <td>{whole(row.customerRate)}</td>
              <td className={s.dim}>{whole(row.referenceRate)}</td>
              <td><Aud value={row.marginAUD} /></td>
              <td><Aud value={row.feeAUD} /></td>
              <td><strong><Aud value={row.revenueAUD} /></strong></td>
              {ledger && <td><Link href={`/admin/ledger?start=${row.date}&end=${row.date}`} prefetch={false} className={s.link}>لجر</Link></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Transactions({ st }: { st: ProfitStatement }) {
  const all = st.income.transactions;
  if (!all.length) return null;
  const top = [...all].sort((a, b) => b.revenueAUD - a.revenueAUD).slice(0, TOP_TRANSACTIONS);
  const below = all.filter(row => row.revenueAUD <= -0.005).sort((a, b) => a.revenueAUD - b.revenueAUD);
  const belowTotal = below.reduce((sum, row) => sum + row.revenueAUD, 0);
  return (
    <section className={s.card} aria-labelledby="tx-title">
      <div className={s.cardHead}>
        <h3 id="tx-title">{all.length > TOP_TRANSACTIONS ? "پردرآمدترین معامله‌ها" : "معامله‌ها"}</h3>
        <p>{count(all.length)} معامله در این دوره</p>
      </div>
      <TransactionRows rows={top} ledger />
      {below.length > 0 && (
        <details>
          <summary>
            <span className={`${s.badge} ${s.badgeLoss}`}>{count(below.length)} معامله زیر بهای ما</span>{" "}
            معامله‌هایی که مشتری نرخی بهتر از بهای دلار برای ما گرفت: {money(belowTotal)} دلار
          </summary>
          <TransactionRows rows={below} ledger />
        </details>
      )}
      {all.length > TOP_TRANSACTIONS && (
        <details>
          <summary>همهٔ {count(all.length)} معامله</summary>
          <TransactionRows rows={all} ledger />
        </details>
      )}
    </section>
  );
}

// ── Balance sheet, expenses ────────────────────────────────────────────────

function Money({ label, hint, value, kind }: { label: string; hint?: string; value: number; kind?: "subtotal" | "total" }) {
  return (
    <tr className={kind ? s[kind] : undefined}>
      <th scope="row">{label}{hint && <small>{hint}</small>}</th>
      <td><Aud value={value} /></td>
    </tr>
  );
}

function NetAssets({ st }: { st: ProfitStatement }) {
  const { owner, balances } = st;
  const isAll = st.period === "all";
  const show = (value: number) => Math.abs(value) >= 0.005;
  return (
    <section className={s.card} aria-labelledby="assets-title">
      <div className={s.cardHead}>
        <h3 id="assets-title">{isAll ? "خالص دارایی الان" : "خالص دارایی پایان دوره"}</h3>
        <p>دلار، با نرخ {whole(st.closingRate)}</p>
      </div>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <tbody>
            <Money label="حساب‌های دلاری" value={balances.audBanks.aud} />
            <Money label="حساب‌های تومانی" hint={`${whole(balances.irtBanks.irt)} تومان`} value={balances.irtBanks.aud} />
            {show(balances.transit.aud) && <Money label="پول در راه" hint="تسویه‌های مستقیمی که هنوز تمام نشده‌اند" value={balances.transit.aud} />}
            {show(balances.customers.aud) && <Money label="مانده حساب مشتری‌ها" value={balances.customers.aud} />}
            {show(balances.ownerLoan.aud) && <Money label="وام مالک" value={balances.ownerLoan.aud} />}
            {show(balances.unpaid.aud) && <Money label="هزینه و کارمزد پرداخت‌نشده" value={balances.unpaid.aud} />}
            <Money label="خالص دارایی" value={owner.closingNetAssets.aud} kind="total" />
          </tbody>
        </table>
      </div>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <tbody>
            {!isAll && <Money label="خالص دارایی ابتدای دوره" value={owner.openingNetAssets.aud} />}
            <Money label="سود خالص" value={st.net.aud} />
            {show(owner.contributed.aud) && <Money label="آورده مالک" value={owner.contributed.aud} />}
            {show(owner.withdrawn.aud) && <Money label="برداشت مالک" hint="هزینه نیست؛ فقط مانده را کم می‌کند" value={-owner.withdrawn.aud} />}
            <Money label={isAll ? "خالص دارایی الان" : "خالص دارایی پایان دوره"} value={owner.closingNetAssets.aud} kind="subtotal" />
          </tbody>
        </table>
      </div>
      <p className={s.note}>دلار آزاد برای فروش: {money(balances.freeAUD)} دلار.</p>
    </section>
  );
}

function Expenses({ st }: { st: ProfitStatement }) {
  const months = st.expenses.months;
  if (!months.length) return null;
  return (
    <section className={s.card} aria-labelledby="expense-trend-title">
      <div className={s.cardHead}>
        <h3 id="expense-trend-title">هزینه‌ها به تفکیک ماه</h3>
        <p>هزینه‌ها و کارمزد بانکی انتقال، به دلار</p>
      </div>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead><tr><th scope="col">ماه</th><th scope="col">دلار</th><th scope="col">تومان پرداخت‌شده</th></tr></thead>
          <tbody>
            {months.map(item => (
              <tr key={item.month}>
                <th scope="row">{item.label}</th>
                <td>{money(item.aud)}</td>
                <td className={s.dim}>{whole(item.irt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────

export default function ProfitabilitySection({ statement: st, trend }: { statement?: ProfitStatement | null; trend?: ProfitTrendPoint[] }) {
  if (!st) {
    return <p className={s.empty}>برای ساختن صورت سود، نرخ خرید معتبر و نرخ ثبت آورده مالک لازم است. بخش هشدارهای خزانه را بررسی کنید.</p>;
  }
  const { checks } = st;
  const agrees = Math.abs(checks.balancesDifferenceAUD) < AGREEMENT_TOLERANCE_AUD && Math.abs(checks.stockDifferenceAUD) < AGREEMENT_TOLERANCE_AUD
    && Math.abs(checks.splitDifferenceAUD) < AGREEMENT_TOLERANCE_AUD;
  const ledgerHref = `/admin/ledger?type=adjustment${st.from ? `&start=${st.from}&end=${st.to}` : ""}`;

  return (
    <div className={s.page}>
      <div className={s.periodBar}>
        <ProfitPeriodPicker period={st.period} months={st.months} from={st.from} to={st.to} />
        <span className={s.ratesNote}>ارزش‌گذاری با نرخ <strong>{whole(st.closingRate)}</strong> تومان برای هر دلار</span>
      </div>

      <SuspectTrades trades={st.suspectTrades ?? []} />
      <Hero st={st} trend={trend} />
      <Kpis st={st} />

      <div className={s.wide}>
        <IncomeStatement st={st} />
        <div className={s.stack}>
          <ProfitBridge st={st} />
          <Directions st={st} />
        </div>
      </div>

      {st.monthClose && <MonthCloseCard key={st.period} state={st.monthClose} netAUD={st.net.aud} />}

      {!agrees && (
        <div className={s.alert} role="alert">
          <CircleAlert size={18} aria-hidden="true" />
          <p>
            عددهای این صفحه با هم نمی‌خوانند:
            {Math.abs(checks.balancesDifferenceAUD) >= AGREEMENT_TOLERANCE_AUD && <> جمع حساب‌ها با خالص دارایی {money(checks.balancesDifferenceAUD)} دلار اختلاف دارد.</>}
            {Math.abs(checks.stockDifferenceAUD) >= AGREEMENT_TOLERANCE_AUD && <> موجودی دلار با حساب‌های دلاری {money(checks.stockDifferenceAUD)} دلار اختلاف دارد.</>}
            {Math.abs(checks.splitDifferenceAUD) >= AGREEMENT_TOLERANCE_AUD && <> جمع سطرهای صورت سود با سود خالص {money(checks.splitDifferenceAUD)} دلار اختلاف دارد.</>}
            {" "}پیش از تکیه بر این عددها، سطرهای لجر را بررسی کنید.
          </p>
        </div>
      )}

      <ProfitTrendSection points={trend} selected={st.period} />

      <div className={s.columns}>
        <Position st={st} />
        <NetAssets st={st} />
      </div>

      <Transactions st={st} />

      <Expenses st={st} />

      {st.adjustmentRows.length > 0 && (
        <details className={s.card}>
          <summary>سطرهای اصلاحی این دوره ({count(st.adjustmentRows.length)})</summary>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th scope="col">تاریخ و توضیح</th><th scope="col">دلار</th><th scope="col">تومان</th></tr></thead>
              <tbody>
                {st.adjustmentRows.map(row => (
                  <tr key={row.id}>
                    <th scope="row">{row.date} · {row.account}{row.notes && <small><bdi>{row.notes}</bdi></small>}</th>
                    <td><Aud value={row.aud} /></td>
                    <td><Aud value={row.irt} digits={0} /></td>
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
