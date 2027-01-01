import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, CheckCircle2, CircleAlert } from "lucide-react";
import type { ProfitStatement, ProfitTrendPoint, RateSource, SuspectTrade } from "@/lib/profit-statement";
import type { TransactionRevenue } from "@/lib/income-statement";
import { EXPENSE_CATEGORY_LABELS } from "@/lib/profit-summary";
import ProfitPeriodPicker from "@/components/admin/treasury/ProfitPeriodPicker";
import ProfitTrendSection from "@/components/admin/treasury/ProfitTrendSection";
import MonthCloseCard from "@/components/admin/treasury/MonthCloseCard";
import s from "@/styles/admin/ProfitStatement.module.css";

const AGREEMENT_TOLERANCE_AUD = 0.01;
const TOP_TRANSACTIONS = 8;

const RATE_SOURCE: Record<RateSource, string> = { closed: "month close", trades: "that day's purchases", settings: "Settings rate" };

const minus = "\u2212";
const money = (value: number, digits = 2) => {
  const shown = Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value;
  return `${shown < 0 ? minus : ""}${Math.abs(shown).toLocaleString("en-AU", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
const whole = (value: number) => `${value < 0 ? minus : ""}${Math.round(Math.abs(value)).toLocaleString("en-AU")}`;
const pct = (value: number | null, digits = 2) => value === null ? "—" : `${money(value, digits)}%`;

/** A money figure; negative results are red, but a cost (`neutral`) keeps the normal ink. */
function Aud({ value, signed, digits = 2, neutral }: { value: number; signed?: boolean; digits?: number; neutral?: boolean }) {
  const text = money(value, digits);
  const positive = signed && value >= 0.5 * 10 ** -digits;
  return <span className={!neutral && value <= -0.5 * 10 ** -digits ? s.negative : undefined}>{positive ? "+" : ""}{text}</span>;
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
          The Toman amount of {trades.length === 1 ? "this trade does" : `${trades.length} trades do`} not fit the AUD amount and rate, most likely a typo.
          {" "}Because of it, this period&apos;s profit shows about <strong>{money(Math.abs(totalAUD))} AUD {totalAUD > 0 ? "too much" : "too little"}</strong>.
        </p>
        <ul className={s.suspectList}>
          {trades.map(trade => (
            <li key={trade.id}>
              <span>{trade.dateGregorian}{trade.sender && <> · <bdi>{trade.sender}</bdi></>}</span>
              <span>Recorded {money(trade.aud)} AUD and {whole(trade.toman)} Toman. At its rate it should be about {whole(trade.expectedToman)} Toman.</span>
              <Link href={`/admin/ledger?start=${trade.dateGregorian}&end=${trade.dateGregorian}`} prefetch={false} className={s.link}>Fix in the ledger</Link>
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
  if (current.partial) return <span className={`${s.delta} ${s.deltaFlat}`}>Month to date</span>;
  const before = previousMonth(trend, st.period);
  if (!before || Math.abs(before.netAUD) < 1) return null;
  const change = (st.net.aud - before.netAUD) / Math.abs(before.netAUD) * 100;
  const up = change >= 0;
  return (
    <span className={`${s.delta} ${up ? s.deltaUp : s.deltaDown}`}>
      {up ? <ArrowUpRight size={13} aria-hidden="true" /> : <ArrowDownRight size={13} aria-hidden="true" />}
      {money(Math.abs(change), 0)}% vs {before.label.split(" ")[0]}
    </span>
  );
}

function summary(st: ProfitStatement): string {
  const i = st.income;
  const n = i.kpis.transactions;
  if (!n && Math.abs(i.expenses.total) < 0.005 && Math.abs(i.revaluation.total) < 0.005) return "No transactions, costs or rate moves in this period.";
  const parts: string[] = [];
  parts.push(n
    ? `${n.toLocaleString("en-AU")} ${n === 1 ? "transaction" : "transactions"} brought in ${money(i.revenue.total)} AUD of revenue, ${pct(i.kpis.takeRatePct)} of ${whole(i.kpis.volumeAUD)} AUD exchanged.`
    : "No transactions in this period.");
  const costs = i.directCosts + i.expenses.total;
  parts.push(costs >= 0.005
    ? `After ${money(costs)} AUD of costs the business made ${money(i.operatingProfit)} AUD.`
    : `There were no costs, so all of it is operating profit.`);
  if (Math.abs(i.revaluation.total) >= 0.005) {
    parts.push(`Rate moves ${i.revaluation.total >= 0 ? "added" : "took away"} ${money(Math.abs(i.revaluation.total))} AUD on the Toman we held.`);
  }
  return parts.join(" ");
}

function SplitRow({ label, hint, value, max, tone }: { label: string; hint: string; value: number; max: number; tone: string }) {
  const width = max > 0 ? Math.max(2, Math.abs(value) / max * 100) : 0;
  return (
    <dl className={s.split}>
      <dt>{label}</dt>
      <dd><Aud value={value} signed /> <span className={s.unit}>AUD</span></dd>
      <div className={s.splitBar} aria-hidden="true"><span className={tone} style={{ width: `${width}%`, insetInlineStart: 0 }} /></div>
      <small>{hint}</small>
    </dl>
  );
}

function Hero({ st, trend }: { st: ProfitStatement; trend?: ProfitTrendPoint[] }) {
  const i = st.income;
  const rateMove = st.openingRate ? `from ${whole(st.openingRate)} to ${whole(st.closingRate)}` : `to ${whole(st.closingRate)}`;
  const max = Math.max(Math.abs(i.operatingProfit), Math.abs(i.revaluation.total), Math.abs(i.adjustments));
  return (
    <section className={s.hero} aria-labelledby="profit-net">
      <div className={s.heroMain}>
        <h2 id="profit-net">Net profit, {st.periodLabel}</h2>
        <div className={s.heroFigure}>
          <strong className={st.net.aud < 0 ? s.negative : undefined}>{money(st.net.aud)}<span className={s.unit}>AUD</span></strong>
          <Delta st={st} trend={trend} />
        </div>
        <span className={s.heroToman}>{whole(st.net.irt)} Toman at the buy rate of {whole(st.closingRate)}</span>
        <p className={s.heroSummary}>{summary(st)}</p>
      </div>
      <div className={s.heroSplit}>
        <SplitRow label="Operating profit" value={i.operatingProfit} max={max} tone={s.splitOperating}
          hint="Revenue from customers less costs. Earned: it does not change with the rate." />
        <SplitRow label="Currency revaluation" value={i.revaluation.total} max={max} tone={s.splitRevaluation}
          hint={`What the Toman we hold gained or lost as the buy rate moved ${rateMove}. It keeps changing until the Toman is used.`} />
        {Math.abs(i.adjustments) >= 0.005 && (
          <SplitRow label="Balance corrections" value={i.adjustments} max={max} tone={s.splitOperating}
            hint="Reconciliation rows that match our balances to the bank." />
        )}
      </div>
    </section>
  );
}

function Kpis({ st }: { st: ProfitStatement }) {
  const { kpis, revenue, byDirection } = st.income;
  return (
    <dl className={s.kpis}>
      <div className={s.kpi}><dt>Revenue</dt><dd>{money(revenue.total)}<span className={s.unit}>AUD</span></dd><small>{money(revenue.margin)} margin · {money(revenue.fees + revenue.services)} fees</small></div>
      <div className={s.kpi}><dt>AUD exchanged</dt><dd>{whole(kpis.volumeAUD)}<span className={s.unit}>AUD</span></dd><small>{whole(byDirection.sell.volumeAUD)} sold · {whole(byDirection.buy.volumeAUD)} bought</small></div>
      <div className={s.kpi}><dt>Transactions</dt><dd>{kpis.transactions.toLocaleString("en-AU")}</dd><small>{kpis.customers.toLocaleString("en-AU")} {kpis.customers === 1 ? "customer" : "customers"}</small></div>
      <div className={s.kpi}><dt>Take rate</dt><dd>{pct(kpis.takeRatePct)}</dd><small>Revenue as a share of AUD exchanged</small></div>
      <div className={s.kpi}><dt>Revenue per transaction</dt><dd>{kpis.revenuePerTransaction === null ? "—" : <>{money(kpis.revenuePerTransaction)}<span className={s.unit}>AUD</span></>}</dd><small>Margin and fees together</small></div>
      <div className={s.kpi}><dt>Operating margin</dt><dd>{pct(kpis.operatingMarginPct, 1)}</dd><small>Operating profit ÷ revenue</small></div>
    </dl>
  );
}

function IncomeStatement({ st }: { st: ProfitStatement }) {
  const i = st.income;
  const r = i.revenue.total;
  return (
    <section className={s.card} aria-labelledby="pl-title">
      <div className={s.cardHead}>
        <h3 id="pl-title">Income statement</h3>
        <p>AUD · share of revenue</p>
      </div>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead><tr><th scope="col">Line</th><th scope="col">AUD</th><th scope="col">% of revenue</th></tr></thead>
          <tbody>
            <Section label="Revenue" />
            <Line label="Exchange margin" hint="Customer rate against our buy rate that day" value={i.revenue.margin} revenue={r} indent />
            <Line label="Transfer fees" value={i.revenue.fees} revenue={r} indent />
            {Math.abs(i.revenue.services) >= 0.005 && <Line label="Service fees" hint="Priority, hotel and refund services" value={i.revenue.services} revenue={r} indent />}
            <Line label="Total revenue" value={r} revenue={r} kind="subtotal" />
            {Math.abs(i.directCosts) >= 0.005 && <>
              <Line label="Bank transfer fees" hint="Paid by us on outgoing transfers" value={-i.directCosts} revenue={r} indent cost />
              <Line label="Gross profit" value={i.grossProfit} revenue={r} kind="subtotal" />
            </>}
            <Section label="Operating expenses" />
            {i.expenses.categories.length === 0 && <Line label="No expenses recorded" value={0} revenue={r} indent />}
            {i.expenses.categories.map(item => (
              <Line key={item.category} label={EXPENSE_CATEGORY_LABELS[item.category] ?? item.category} value={-item.aud} revenue={r} indent cost />
            ))}
            <Line label="Operating profit" value={i.operatingProfit} revenue={r} kind="subtotal" />
            <Section label="Not from customers" />
            <Line label="Currency revaluation" hint="Toman held, revalued as the buy rate moved" value={i.revaluation.total} revenue={r} indent />
            {Math.abs(i.adjustments) >= 0.005 && <Line label="Balance corrections" hint="Reconciliation rows" value={i.adjustments} revenue={r} indent />}
            <Line label="Net profit" value={st.net.aud} revenue={r} kind="total" />
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── Bridge (waterfall) ─────────────────────────────────────────────────────

type Step = { label: string; value: number; kind: "up" | "down" | "total" };

function ProfitBridge({ st }: { st: ProfitStatement }) {
  const i = st.income;
  const steps: Step[] = [{ label: "Revenue", value: i.revenue.total, kind: "total" }];
  if (Math.abs(i.directCosts) >= 0.005) steps.push({ label: "Bank fees", value: -i.directCosts, kind: "down" });
  if (Math.abs(i.expenses.total) >= 0.005) steps.push({ label: "Expenses", value: -i.expenses.total, kind: "down" });
  steps.push({ label: "Operating", value: i.operatingProfit, kind: "total" });
  if (Math.abs(i.revaluation.total) >= 0.005) steps.push({ label: "Revaluation", value: i.revaluation.total, kind: i.revaluation.total >= 0 ? "up" : "down" });
  if (Math.abs(i.adjustments) >= 0.005) steps.push({ label: "Corrections", value: i.adjustments, kind: i.adjustments >= 0 ? "up" : "down" });
  steps.push({ label: "Net profit", value: st.net.aud, kind: "total" });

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

  return (
    <section className={s.card} aria-labelledby="bridge-title">
      <div className={s.cardHead}>
        <h3 id="bridge-title">From revenue to net profit</h3>
        <p>AUD</p>
      </div>
      <figure className={s.bridge}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={steps.map(step => `${step.label} ${money(step.value)} AUD`).join(", ")}>
          <line className={s.bridgeAxis} x1={padX} x2={W - padX} y1={y(0)} y2={y(0)} />
          {bars.map((bar, index) => {
            const x = padX + slot * index + (slot - barW) / 2;
            const yTop = y(Math.max(bar.from, bar.to));
            const height = Math.max(1.5, Math.abs(y(bar.from) - y(bar.to)));
            const next = bars[index + 1];
            const labelY = bar.to >= bar.from ? yTop - 6 : yTop + height + 13;
            return (
              <g key={bar.label}>
                <rect className={s.bridgeBar} x={x} y={yTop} width={barW} height={height} rx={4} fill={colour[bar.kind]}>
                  <title>{`${bar.label}: ${money(bar.value)} AUD`}</title>
                </rect>
                {next && <line className={s.bridgeConnector} x1={x + barW} x2={x + slot} y1={y(bar.to)} y2={y(bar.to)} />}
                <text className={s.bridgeValue} x={x + barW / 2} y={labelY} textAnchor="middle">{money(bar.value, Math.abs(bar.value) >= 1000 ? 0 : 2)}</text>
                <text className={s.bridgeLabel} x={x + barW / 2} y={H - 14} textAnchor="middle">{bar.label}</text>
              </g>
            );
          })}
        </svg>
        <ul className={s.legend}>
          <li><span className={s.swatch} style={{ background: "var(--pl-total)" }} />Total</li>
          <li><span className={s.swatch} style={{ background: "var(--pl-up)" }} />Adds to profit</li>
          <li><span className={s.swatch} style={{ background: "var(--pl-down)" }} />Takes away</li>
        </ul>
      </figure>
    </section>
  );
}

// ── Revenue by direction, currency position ────────────────────────────────

function Directions({ st }: { st: ProfitStatement }) {
  const { sell, buy } = st.income.byDirection;
  const rows = [
    { key: "sell", title: "Customers paying Toman", sub: "We pay out AUD", side: sell },
    { key: "buy", title: "Customers paying AUD", sub: "We pay out Toman", side: buy },
  ];
  return (
    <section className={s.card} aria-labelledby="direction-title">
      <div className={s.cardHead}>
        <h3 id="direction-title">Revenue by direction</h3>
        <p>AUD</p>
      </div>
      <div className={s.directions}>
        {rows.map(({ key, title, sub, side }) => (
          <div key={key} className={s.direction}>
            <h4>{title}<small>{sub}</small></h4>
            <strong><Aud value={side.revenueAUD} /><span className={s.unit}>AUD</span></strong>
            <dl>
              <div><dt>Transactions</dt><dd>{side.count.toLocaleString("en-AU")}</dd></div>
              <div><dt>AUD exchanged</dt><dd>{whole(side.volumeAUD)}</dd></div>
              <div><dt>Margin</dt><dd><Aud value={side.marginAUD} /></dd></div>
              <div><dt>Average spread</dt><dd>{side.volumeAUD > 0 ? pct(side.marginAUD / side.volumeAUD * 100) : "—"}</dd></div>
            </dl>
          </div>
        ))}
      </div>
      <p className={s.note}>
        Each transaction is measured against the buy rate of its day, the same rate our Toman is valued at. So AUD we buy earns
        mainly the fee, and the spread is earned when we sell AUD. A negative margin means the customer got a better rate than the AUD cost us.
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
        <h3 id="position-title">Currency position</h3>
        <p>End of period</p>
      </div>
      <dl className={s.position}>
        <div><dt>Toman held</dt><dd>{whole(held)}</dd><small>Worth {money(held / st.closingRate)} AUD at {whole(st.closingRate)}</small></div>
        <div><dt>If the buy rate rises by 1,000</dt><dd><Aud value={sensitivity} signed /><span className={s.unit}>AUD</span></dd><small>Change in profit from the Toman side</small></div>
        <div><dt>Revaluation on Toman held at the start</dt><dd><Aud value={revaluation.opening} signed /></dd><small>{whole(revaluation.openingToman)} Toman{opening ? `, rate ${opening} to ${whole(st.closingRate)}` : ""}</small></div>
        <div><dt>Revaluation on Toman moved in the period</dt><dd><Aud value={revaluation.movements + revaluation.other} signed /></dd><small>From each day&apos;s rate to the closing rate{Math.abs(revaluation.other) >= 0.5 ? `, incl. ${money(revaluation.other)} on bills and loans` : ""}</small></div>
      </dl>
      <p className={s.note}>
        Closing rate {whole(st.closingRate)} ({RATE_SOURCE[st.rateSources.closing]}){opening ? `, opening rate ${opening}` : ""}.
        {" "}AUD balances never revalue, because profit is measured in AUD.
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
            <th scope="col">Customer</th><th scope="col">Direction</th><th scope="col">AUD</th><th scope="col">Customer rate</th>
            <th scope="col">Our rate</th><th scope="col">Margin</th><th scope="col">Fee</th><th scope="col">Revenue</th>
            {ledger && <th scope="col"><span className={s.srOnly}>Ledger</span></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id}>
              <th scope="row"><span className={s.who}><bdi>{row.sender ?? "—"}</bdi><span>{row.date}</span></span></th>
              <td><span className={s.badge}>{row.direction === "sell_aud" ? "Toman → AUD" : "AUD → Toman"}</span></td>
              <td>{money(row.aud)}</td>
              <td>{whole(row.customerRate)}</td>
              <td className={s.dim}>{whole(row.referenceRate)}</td>
              <td><Aud value={row.marginAUD} /></td>
              <td><Aud value={row.feeAUD} /></td>
              <td><strong><Aud value={row.revenueAUD} /></strong></td>
              {ledger && <td><Link href={`/admin/ledger?start=${row.date}&end=${row.date}`} prefetch={false} className={s.link}>Ledger</Link></td>}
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
        <h3 id="tx-title">{all.length > TOP_TRANSACTIONS ? "Top transactions by revenue" : "Transactions"}</h3>
        <p>{all.length.toLocaleString("en-AU")} in this period</p>
      </div>
      <TransactionRows rows={top} ledger />
      {below.length > 0 && (
        <details>
          <summary>
            <span className={`${s.badge} ${s.badgeLoss}`}>{below.length} below our cost</span>{" "}
            Transactions where the customer got a better rate than the AUD cost us: {money(belowTotal)} AUD
          </summary>
          <TransactionRows rows={below} ledger />
        </details>
      )}
      {all.length > TOP_TRANSACTIONS && (
        <details>
          <summary>All {all.length.toLocaleString("en-AU")} transactions</summary>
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
        <h3 id="assets-title">{isAll ? "Net assets now" : "Net assets at the end of the period"}</h3>
        <p>AUD at {whole(st.closingRate)}</p>
      </div>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <tbody>
            <Money label="AUD bank accounts" value={balances.audBanks.aud} />
            <Money label="Toman bank accounts" hint={`${whole(balances.irtBanks.irt)} Toman`} value={balances.irtBanks.aud} />
            {show(balances.transit.aud) && <Money label="Money in transit" hint="Direct settlements not finished yet" value={balances.transit.aud} />}
            {show(balances.customers.aud) && <Money label="Customer balances" value={balances.customers.aud} />}
            {show(balances.ownerLoan.aud) && <Money label="Owner loans" value={balances.ownerLoan.aud} />}
            {show(balances.unpaid.aud) && <Money label="Unpaid bills and fees" value={balances.unpaid.aud} />}
            <Money label="Net assets" value={owner.closingNetAssets.aud} kind="total" />
          </tbody>
        </table>
      </div>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <tbody>
            {!isAll && <Money label="Net assets at the start" value={owner.openingNetAssets.aud} />}
            <Money label="Net profit" value={st.net.aud} />
            {show(owner.contributed.aud) && <Money label="Owner capital added" value={owner.contributed.aud} />}
            {show(owner.withdrawn.aud) && <Money label="Owner withdrawals" hint="Not an expense; they reduce what is kept" value={-owner.withdrawn.aud} />}
            <Money label={isAll ? "Net assets now" : "Net assets at the end"} value={owner.closingNetAssets.aud} kind="subtotal" />
          </tbody>
        </table>
      </div>
      <p className={s.note}>AUD free to sell: {money(balances.freeAUD)} AUD.</p>
    </section>
  );
}

function Expenses({ st }: { st: ProfitStatement }) {
  const months = st.expenses.months;
  if (!months.length) return null;
  return (
    <section className={s.card} aria-labelledby="expense-trend-title">
      <div className={s.cardHead}>
        <h3 id="expense-trend-title">Costs by month</h3>
        <p>Expenses and bank transfer fees, AUD</p>
      </div>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead><tr><th scope="col">Month</th><th scope="col">AUD</th><th scope="col">Toman paid</th></tr></thead>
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
    return <p className={s.empty}>The profit statement needs a valid buy rate and the owner capital rate. Check Treasury › Alerts.</p>;
  }
  const { checks } = st;
  const agrees = Math.abs(checks.balancesDifferenceAUD) < AGREEMENT_TOLERANCE_AUD && Math.abs(checks.stockDifferenceAUD) < AGREEMENT_TOLERANCE_AUD
    && Math.abs(checks.splitDifferenceAUD) < AGREEMENT_TOLERANCE_AUD;
  const ledgerHref = `/admin/ledger?type=adjustment${st.from ? `&start=${st.from}&end=${st.to}` : ""}`;

  return (
    <div className={s.page}>
      <div className={s.periodBar}>
        <ProfitPeriodPicker period={st.period} months={st.months} from={st.from} to={st.to} />
        <span className={s.ratesNote}>Valued at <strong>{whole(st.closingRate)}</strong> Toman per AUD</span>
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
            The numbers on this page do not agree:
            {Math.abs(checks.balancesDifferenceAUD) >= AGREEMENT_TOLERANCE_AUD && <> the accounts differ from net assets by {money(checks.balancesDifferenceAUD)} AUD.</>}
            {Math.abs(checks.stockDifferenceAUD) >= AGREEMENT_TOLERANCE_AUD && <> AUD stock differs from the AUD accounts by {money(checks.stockDifferenceAUD)} AUD.</>}
            {Math.abs(checks.splitDifferenceAUD) >= AGREEMENT_TOLERANCE_AUD && <> the statement lines differ from net profit by {money(checks.splitDifferenceAUD)} AUD.</>}
            {" "}Check the ledger rows before relying on them.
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
          <summary>Balance corrections in this period ({st.adjustmentRows.length})</summary>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th scope="col">Date and note</th><th scope="col">AUD</th><th scope="col">Toman</th></tr></thead>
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
          <Link href={ledgerHref} prefetch={false} className={s.link}>Open in the ledger</Link>
        </details>
      )}

      {agrees && <p className={s.agreement}><CheckCircle2 size={15} aria-hidden="true" />The accounts add up to net assets, and AUD stock matches the AUD accounts.</p>}
    </div>
  );
}
