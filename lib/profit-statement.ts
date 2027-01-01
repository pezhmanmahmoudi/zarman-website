/**
 * lib/profit-statement.ts
 *
 * One profit statement for a month or the whole history, in AUD and toman.
 * Pure function — every total is a difference between two accounting snapshots,
 * so the statement can never disagree with the treasury's own numbers.
 */

import {
  calcAccountingSnapshot,
  executionRate,
  expenseCostAUD,
  transferFeeAUD,
  type AccountingSnapshot,
  type AccountMeta,
  type ExpenseRowInput,
  type LedgerRowInput,
  type OwnerLoanRowInput,
} from "@/lib/accounting-engine";
import { tradeAmountMismatch } from "@/lib/trade-amount-check";
import { buildIncomeBreakdown, type IncomeBreakdown } from "@/lib/income-statement";

export type MoneyLine = { aud: number; irt: number };
export type ProfitStatementLedgerRow = LedgerRowInput & { date_jalali?: string | null; notes?: string | null; sender?: string | null; transaction_id?: string | null };
/** A trade whose Toman amount does not fit its AUD amount and rate: almost always a typo. */
export type SuspectTrade = {
  id: string; date: string; dateGregorian: string; sender: string | null;
  aud: number; toman: number; expectedToman: number;
  /** How much the gap moves this period's profit, in AUD at the closing rate. */
  effectAUD: number;
};
export type ProfitPeriodRange = { period: string; from: string | null; to: string; openingDate: string | null };
/** Where a valuation rate came from: a confirmed month-end close, that day's AUD purchases, or the buy rate in Settings. */
export type RateSource = "closed" | "trades" | "settings";
/** A finished month whose closing buy rate was confirmed and whose profit was recorded at that moment. */
export type MonthClose = {
  month: string;
  closingDate: string;
  rate: number;
  suggestedRate: number | null;
  suggestedSource: "trades" | "settings" | null;
  netAUD: number;
  realizedAUD: number;
  paperAUD: number;
  note: string | null;
  closedAt: string;
  closedByEmail: string | null;
};
export type MonthRef = { month: string; label: string };
/**
 * The close of the month a statement shows; null for the whole history, a free
 * range or the running month. Months close oldest first and reopen newest first,
 * so `closeFirst` and `reopenFirst` name the month that has to go before.
 */
export type MonthCloseState =
  | { status: "closed"; close: MonthClose; driftAUD: number; reopenFirst: MonthRef | null }
  | { status: "open"; month: string; closingDate: string; suggestedRate: number; suggestedSource: "trades" | "settings"; closeFirst: MonthRef | null }
  | { status: "unavailable"; month: string };

export type ProfitStatement = {
  period: string;
  periodLabel: string;
  from: string | null;
  to: string;
  months: { value: string; label: string }[];
  closingRate: number;
  /** Buy rate of the opening snapshot; null for the whole history. */
  openingRate: number | null;
  rateSources: { opening: RateSource | null; closing: RateSource };
  monthClose: MonthCloseState | null;
  net: MoneyLine;
  /** Earned from customers and spent on the business: operating profit plus balance corrections. Does not move with the rate. */
  realized: MoneyLine;
  /** Currency revaluation: what the Toman we hold gained or lost in AUD because the rate moved. */
  paper: MoneyLine;
  /** The period as an FX company reports it: revenue per transaction, costs, operating profit, revaluation. In AUD. */
  income: IncomeBreakdown;
  /** The toman held at the end of the period, its AUD value at the closing rate and its AUD cost. */
  heldToman: { irt: number; valueAUD: number; costAUD: number };
  /** Change in AUD profit if the closing buy rate were 1,000 toman higher. */
  rateSensitivityAUD: number;
  owner: { openingNetAssets: MoneyLine; contributed: MoneyLine; withdrawn: MoneyLine; retained: MoneyLine; closingNetAssets: MoneyLine };
  balances: { audBanks: MoneyLine; irtBanks: MoneyLine; transit: MoneyLine; customers: MoneyLine; ownerLoan: MoneyLine; unpaid: MoneyLine; freeAUD: number };
  expenses: {
    categories: (MoneyLine & { category: string })[];
    transferFees: MoneyLine;
    months: (MoneyLine & { month: string; label: string })[];
  };
  adjustmentRows: { id: string; date: string; account: string; aud: number; irt: number; notes: string | null }[];
  suspectTrades: SuspectTrade[];
  checks: { balancesDifferenceAUD: number; stockDifferenceAUD: number; splitDifferenceAUD: number };
};

type ProfitStatementInput = {
  range: ProfitPeriodRange;
  firstDate: string | null;
  today: string;
  ledgerRows: ProfitStatementLedgerRow[];
  expenses: ExpenseRowInput[];
  ownerLoans: OwnerLoanRowInput[];
  accounts: AccountMeta[];
  closingRate: number;
  openingRate: number;
  closingRateSource?: RateSource;
  openingRateSource?: RateSource;
  /** The month's confirmed close, if any. */
  close?: MonthClose | null;
  /** The rate a close of this month would start from: the closing day's purchases, else its Settings rate. */
  closeSuggestion?: { rate: number; source: "trades" | "settings" } | null;
  /** False until the month-close table exists. */
  closesAvailable?: boolean;
  /** Every closed month (YYYY-MM), to keep closes in order. */
  closedMonths?: string[];
  serviceFeeIncomeIRT: number;
  pendingServiceFeeLiabilityIRT: number;
  /**
   * The buy rate each day is valued at (month close, that day's purchases, else
   * the Settings rate of that day). A transaction's revenue is measured at it.
   * Defaults to that day's purchases, else the closing rate.
   */
  referenceRate?: (date: string) => number;
};

const MONTHS_FA = ["ژانویه", "فوریه", "مارس", "آوریل", "مه", "ژوئن", "ژوئیه", "اوت", "سپتامبر", "اکتبر", "نوامبر", "دسامبر"];
const EXPENSE_TREND_MONTHS = 6;

function shiftMonth(month: string, by: number): string {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index - 1 + by, 1)).toISOString().slice(0, 7);
}

function monthLabel(month: string): string {
  const [year, index] = month.split("-").map(Number);
  return `${MONTHS_FA[index - 1]} ${year}`;
}

export function firstActivityDate(ledgerRows: LedgerRowInput[], expenses: ExpenseRowInput[], ownerLoans: OwnerLoanRowInput[]): string | null {
  const dates = [...ledgerRows.map(r => r.date_gregorian), ...expenses.map(e => e.date), ...ownerLoans.map(l => l.date)].filter(Boolean);
  return dates.length ? dates.reduce((first, date) => date < first ? date : first) : null;
}

function activityMonths(firstDate: string | null, today: string): string[] {
  const months: string[] = [];
  if (!firstDate) return months;
  for (let month = firstDate.slice(0, 7); month <= today.slice(0, 7); month = shiftMonth(month, 1)) months.unshift(month);
  return months;
}

function shiftDay(date: string, by: number): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + by);
  return day.toISOString().slice(0, 10);
}

function dayBefore(date: string): string {
  return shiftDay(date, -1);
}

const isPurchase = (row: LedgerRowInput) =>
  (row.entry_type ?? "trade") === "trade" && row.type === "buy_aud" && Number(row.amount_aud) > 0 && executionRate(row) > 0;

/**
 * The rate the business actually bought AUD at on a day: the volume-weighted
 * rate of that day's purchases, or 0 when it bought none. Toman held at the end
 * of that day could buy dollars at this rate, so it is the day's real buy rate,
 * whatever the Settings rate said.
 */
export function tradedBuyRateOn(ledgerRows: LedgerRowInput[], date: string): number {
  let aud = 0;
  let irt = 0;
  for (const row of ledgerRows) {
    if (row.date_gregorian !== date || !isPurchase(row)) continue;
    aud += Number(row.amount_aud);
    irt += Number(row.amount_aud) * executionRate(row);
  }
  return aud > 0 ? irt / aud : 0;
}

export const MONTH_CLOSE_DRIFT_AUD = 1;
const ISO_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isProfitMonth(month: string): boolean {
  return ISO_MONTH.test(month);
}

/** Last day of a YYYY-MM month: the date its closing rate belongs to. */
export function monthEnd(month: string): string {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
}

/** A month can be closed once its last day is over in Sydney. */
export function canCloseMonth(month: string, today: string): boolean {
  return isProfitMonth(month) && monthEnd(month) < today;
}

/**
 * The buy rate a balance on `date` is valued at, in order of authority: today's
 * Settings rate; a confirmed month-end close; the rate that day's AUD purchases
 * were actually made at. Null means none applies and the caller falls back to
 * the Settings rate recorded for that day.
 */
export function valuationRate(date: string, context: {
  today: string; currentBuyRate: number; ledgerRows: LedgerRowInput[]; closedRates: Map<string, number>;
}): { rate: number; source: RateSource } | null {
  if (date >= context.today) return { rate: context.currentBuyRate, source: "settings" };
  const closed = context.closedRates.get(date);
  if (closed && closed > 0) return { rate: closed, source: "closed" };
  const traded = tradedBuyRateOn(context.ledgerRows, date);
  return traded > 0 ? { rate: traded, source: "trades" } : null;
}

/**
 * Months close in order, oldest first, and reopen newest first. Each month opens
 * at the previous month's closing rate, so closing out of order would move the
 * profit of a month that is already closed.
 */
export function monthCloseOrder(month: string, closedMonths: Iterable<string>, firstDate: string | null, today: string): {
  closeFirst: MonthRef | null; reopenFirst: MonthRef | null;
} {
  const closed = new Set(closedMonths);
  const earliestOpen = activityMonths(firstDate, today).filter(item => item < month && !closed.has(item)).sort()[0];
  const next = shiftMonth(month, 1);
  return {
    closeFirst: earliestOpen ? { month: earliestOpen, label: monthLabel(earliestOpen) } : null,
    reopenFirst: closed.has(next) ? { month: next, label: monthLabel(next) } : null,
  };
}

function monthCloseState(input: ProfitStatementInput, net: MoneyLine): MonthCloseState | null {
  const month = input.range.period;
  if (!canCloseMonth(month, input.today)) return null;
  const order = monthCloseOrder(month, input.closedMonths ?? [], input.firstDate, input.today);
  if (input.close) return { status: "closed", close: input.close, driftAUD: net.aud - input.close.netAUD, reopenFirst: order.reopenFirst };
  if (input.closesAvailable === false) return { status: "unavailable", month };
  return {
    status: "open", month, closingDate: monthEnd(month),
    suggestedRate: input.closeSuggestion?.rate ?? 0, suggestedSource: input.closeSuggestion?.source ?? "settings",
    closeFirst: order.closeFirst,
  };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A free date range (the ledger's filters). No bounds means the whole history. */
export function dateRangePeriod(start?: string | null, end?: string | null): ProfitPeriodRange {
  const from = start && ISO_DATE.test(start) ? start : null;
  const to = end && ISO_DATE.test(end) ? end : null;
  if (!from && !to) return { period: "all", from: null, to: "9999-12-31", openingDate: null };
  return { period: "range", from, to: to ?? "9999-12-31", openingDate: from ? dayBefore(from) : null };
}

function rangeLabel(range: ProfitPeriodRange): string {
  if (range.period === "all") return "کل دوره";
  if (/^\d{4}-\d{2}$/.test(range.period)) return monthLabel(range.period);
  const month = range.from?.slice(0, 7);
  if (month && range.from === `${month}-01` && range.to === monthEnd(month)) return monthLabel(month);
  if (range.from && range.to !== "9999-12-31") return `${range.from} تا ${range.to}`;
  return range.from ? `از ${range.from}` : `تا ${range.to}`;
}

/** A month outside the recorded history falls back to the whole history. */
export function profitPeriodRange(requested: string, firstDate: string | null, today: string): ProfitPeriodRange {
  if (!activityMonths(firstDate, today).includes(requested)) return { period: "all", from: null, to: "9999-12-31", openingDate: null };
  const from = `${requested}-01`;
  const [year, index] = requested.split("-").map(Number);
  return {
    period: requested,
    from,
    to: new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10),
    openingDate: new Date(Date.UTC(year, index - 1, 0)).toISOString().slice(0, 10),
  };
}

function sumLines(...lines: MoneyLine[]): MoneyLine {
  return lines.reduce((total, line) => ({ aud: total.aud + line.aud, irt: total.irt + line.irt }), { aud: 0, irt: 0 });
}

function minusLine(line: MoneyLine, other: MoneyLine): MoneyLine {
  return { aud: line.aud - other.aud, irt: line.irt - other.irt };
}

export function buildProfitStatement(input: ProfitStatementInput): ProfitStatement | null {
  const { range, ledgerRows, expenses, ownerLoans, accounts, closingRate: rate, openingRate, pendingServiceFeeLiabilityIRT } = input;
  if (!(rate > 0)) return null;

  // Service-fee income and liability are undated lifetime totals, so holding them
  // constant keeps them out of a month's movement.
  const snapshotThrough = (date: string, snapshotRate: number) => calcAccountingSnapshot(
    ledgerRows.filter(row => row.date_gregorian <= date),
    expenses.filter(expense => expense.date <= date),
    ownerLoans.filter(loan => loan.date <= date),
    accounts, snapshotRate, input.serviceFeeIncomeIRT, pendingServiceFeeLiabilityIRT,
  );
  const closing = snapshotThrough(range.to, rate);
  const opening = range.openingDate ? snapshotThrough(range.openingDate, openingRate) : null;
  if (closing.netProfitAUD === null || closing.netAssetsAUD === null || (opening && opening.netProfitAUD === null)) return null;

  const change = (pick: (snapshot: AccountingSnapshot) => number | null) => (pick(closing) ?? 0) - (opening ? pick(opening) ?? 0 : 0);
  const fromIRT = (irt: number): MoneyLine => ({ aud: irt / rate, irt });
  const fromAUD = (aud: number): MoneyLine => ({ aud, irt: aud * rate });
  const inPeriod = (date: string) => (!range.from || date >= range.from) && date <= range.to;
  const accountById = new Map(accounts.map(account => [account.id, account]));
  const currencies = new Map(accounts.map(account => [account.id, account.currency as string]));
  const signedLeg = (row: LedgerRowInput, currency: "AUD" | "IRT", amount: number) =>
    (currencies.get(row.receiver_account_id ?? "") === currency ? amount : 0) - (currencies.get(row.payer_account_id ?? "") === currency ? amount : 0);

  // Every AUD amount of the period is valued at the rate of its own day, the same
  // rate the balances are valued at: the period's last day at the closing rate.
  const baseReference = input.referenceRate ?? ((date: string) => tradedBuyRateOn(ledgerRows, date) || rate);
  const referenceRate = (date: string) => date === range.to ? rate
    : range.openingDate && date === range.openingDate && openingRate > 0 ? openingRate
    : baseReference(date) || rate;

  // ── Expenses ─────────────────────────────────────────────────────────────
  const expenseIRT = (expense: ExpenseRowInput) => expense.currency === "AUD"
    ? Number(expense.amount) * (Number(expense.exchange_rate) > 0 ? Number(expense.exchange_rate) : rate)
    : Number(expense.amount);
  const feeRows = ledgerRows.map(row => ({ row, fee: transferFeeAUD(row, currencies) })).filter(item => item.fee > 0);
  const feeIRT = (row: LedgerRowInput, fee: number) => fee * (executionRate(row) || rate);
  const paid = expenses.filter(expense => expense.status === "paid");

  const transferFees = fromAUD(feeRows.filter(item => inPeriod(item.row.date_gregorian)).reduce((sum, item) => sum + item.fee, 0));

  const lastMonth = (range.to < input.today ? range.to : input.today).slice(0, 7);
  const firstMonth = input.firstDate?.slice(0, 7) ?? lastMonth;
  const monthExpenses = (month: string) => sumLines(
    ...paid.filter(e => e.date.slice(0, 7) === month).map(e => ({ aud: expenseCostAUD(e, currencies, referenceRate(e.date)), irt: expenseIRT(e) })),
    ...feeRows.filter(item => item.row.date_gregorian.slice(0, 7) === month).map(item => ({ aud: item.fee, irt: feeIRT(item.row, item.fee) })),
  );
  const trend = Array.from({ length: EXPENSE_TREND_MONTHS }, (_, index) => shiftMonth(lastMonth, -index))
    .filter(month => month >= firstMonth)
    .map(month => ({ month, label: monthLabel(month), ...monthExpenses(month) }));

  // ── Statement ────────────────────────────────────────────────────────────
  // Revenue is earned on each transaction at the rate of its day; costs come
  // off it; the rest of the change in net assets is currency revaluation.
  const net = fromAUD(change(a => a.netProfitAUD));
  const tomanIn = (snapshot: AccountingSnapshot | null) => snapshot
    ? Object.values(snapshot.drawerBalances).filter(d => d.currency === "IRT").reduce((sum, d) => sum + d.balance, 0) : 0;
  const income = buildIncomeBreakdown({
    rows: ledgerRows.filter(row => row.date_gregorian <= range.to),
    expenses, ownerLoans, accounts, inPeriod, referenceRate,
    closingRate: rate, openingRate: opening ? openingRate : null,
    openingTomanIRT: tomanIn(opening), netAUD: net.aud,
  });
  const paper = fromAUD(income.revaluation.total);
  const realized = minusLine(net, paper);

  // ── Owner and balances ───────────────────────────────────────────────────
  const contributed = fromAUD(change(a => a.ownerCapitalContributedAUD));
  const withdrawn = fromAUD(change(a => a.ownerCapitalWithdrawnAUD));
  const drawers = Object.values(closing.drawerBalances);
  const drawerTotal = (currency: "AUD" | "IRT", type: AccountMeta["type"]) =>
    drawers.filter(d => d.currency === currency && d.type === type).reduce((sum, d) => sum + d.balance, 0);
  const balances = {
    audBanks: fromAUD(drawerTotal("AUD", "bank")),
    irtBanks: fromIRT(drawerTotal("IRT", "bank")),
    transit: sumLines(fromAUD(drawerTotal("AUD", "transit")), fromIRT(drawerTotal("IRT", "transit"))),
    customers: fromAUD(closing.customerAccountPositionAUD ?? 0),
    ownerLoan: fromAUD(-(closing.ownerLoanBalanceAUD ?? 0)),
    unpaid: fromIRT(-(closing.pendingExpensesCurrentIRT + pendingServiceFeeLiabilityIRT)),
  };

  // Request fees and internal adjustment transfers stay out of trading stock by design.
  const outsideStockAUD = ledgerRows
    .filter(r => r.date_gregorian <= range.to && r.entry_type === "adjustment" && (r.request_fee_entry_id || r.type === "transfer"))
    .reduce((sum, r) => sum + signedLeg(r, "AUD", Number(r.amount_aud)), 0);
  const audDrawers = drawers.filter(d => d.currency === "AUD").reduce((sum, d) => sum + d.balance, 0);

  return {
    period: range.period,
    periodLabel: rangeLabel(range),
    from: range.from,
    to: range.to,
    months: activityMonths(input.firstDate, input.today).map(month => ({ value: month, label: monthLabel(month) })),
    closingRate: rate,
    openingRate: opening ? openingRate : null,
    rateSources: { opening: opening ? input.openingRateSource ?? "settings" : null, closing: input.closingRateSource ?? "settings" },
    monthClose: monthCloseState(input, net),
    net, realized, paper,
    heldToman: { irt: closing.tomanPositionIRT, valueAUD: closing.tomanPositionIRT / rate, costAUD: closing.tomanCostAUD },
    rateSensitivityAUD: (snapshotThrough(range.to, rate + 1000).netProfitAUD ?? 0) - closing.netProfitAUD,
    income,
    owner: {
      openingNetAssets: fromAUD(opening?.netAssetsAUD ?? 0),
      contributed, withdrawn,
      retained: minusLine(net, withdrawn),
      closingNetAssets: fromAUD(closing.netAssetsAUD),
    },
    balances: { ...balances, freeAUD: closing.audInventory },
    expenses: {
      categories: income.expenses.categories,
      transferFees,
      months: trend,
    },
    adjustmentRows: ledgerRows
      .filter(r => r.entry_type === "adjustment" && !r.request_fee_entry_id && inPeriod(r.date_gregorian))
      .sort((a, b) => b.date_gregorian.localeCompare(a.date_gregorian))
      .map(r => ({
        id: r.id,
        date: r.date_jalali || r.date_gregorian,
        account: (accountById.get(r.receiver_account_id ?? "") ?? accountById.get(r.payer_account_id ?? ""))?.name ?? "—",
        aud: signedLeg(r, "AUD", Number(r.amount_aud)),
        irt: signedLeg(r, "IRT", Number(r.amount_toman)),
        notes: r.notes ?? null,
      }))
      .filter(r => r.aud !== 0 || r.irt !== 0),
    suspectTrades: ledgerRows
      .filter(r => (r.entry_type ?? "trade") === "trade" && !r.request_fee_entry_id && inPeriod(r.date_gregorian))
      .flatMap(r => {
        const mismatch = tradeAmountMismatch({ aud: Number(r.amount_aud), toman: Number(r.amount_toman), rate: Number(r.exchange_rate), feeAUD: Number(r.fee_aud) });
        return mismatch ? [{
          id: r.id, date: r.date_jalali || r.date_gregorian, dateGregorian: r.date_gregorian, sender: r.sender ?? null,
          aud: Number(r.amount_aud), toman: Number(r.amount_toman), expectedToman: mismatch.expectedToman,
          effectAUD: signedLeg(r, "IRT", Number(r.amount_toman) - mismatch.expectedToman) / rate,
        }] : [];
      }),
    checks: {
      balancesDifferenceAUD: sumLines(...Object.values(balances)).aud - closing.netAssetsAUD,
      stockDifferenceAUD: closing.audInventory - (audDrawers - outsideStockAUD),
      splitDifferenceAUD: income.revenue.total - income.directCosts - income.expenses.total + income.adjustments + income.revaluation.total - net.aud,
    },
  };
}

export type ProfitTrendPoint = {
  month: string;
  label: string;
  /** True for the month still in progress; it is valued at today's rate. */
  partial: boolean;
  /** Net profit earned in the month, AUD (closing minus opening snapshot). */
  netAUD: number;
  /** Revenue from customers (spread, fees, service fees), AUD. */
  revenueAUD: number;
  /** Revenue less direct costs and operating expenses, AUD. */
  operatingAUD: number;
  /** Currency revaluation and balance corrections: net minus operating, AUD. */
  revaluationAUD: number;
  /** Balance corrections (reconciliation rows); net = operating + revaluation + corrections. */
  adjustmentsAUD: number;
  transactions: number;
  volumeAUD: number;
  /** Net profit since the first recorded day, AUD, at the month-end rate. */
  cumulativeAUD: number;
  netAssetsAUD: number;
};

type ProfitTrendInput = Omit<ProfitStatementInput, "range" | "closingRate" | "openingRate" | "referenceRate"> & {
  /** The rate each day is valued at; defaults to that day's purchases, else the month-end rate. */
  referenceRate?: (date: string) => number;
  /** Buy rate in force on a date; month ends use the rate recorded on or before that day. */
  rateAt: (date: string) => number;
};

/** The dates whose buy rate values each trend month: its last day, or today for the month in progress. */
export function profitTrendRateDates(firstDate: string | null, today: string): string[] {
  return activityMonths(firstDate, today).reverse().map(month => monthEnd(month) >= today ? today : monthEnd(month));
}

/**
 * Month-by-month net profit for the whole history. Each month is the same
 * snapshot difference the monthly statement uses, so a bar always equals the
 * headline of that month's statement.
 */
export function buildProfitTrend(input: ProfitTrendInput): ProfitTrendPoint[] {
  const months = activityMonths(input.firstDate, input.today).reverse();
  const points: ProfitTrendPoint[] = [];
  let previous = 0;
  let previousSnapshot: AccountingSnapshot | null = null;
  let previousRate = 0;
  let previousEnd = "";
  for (const month of months) {
    const end = monthEnd(month);
    const partial = end >= input.today;
    const rate = input.rateAt(partial ? input.today : end);
    if (!(rate > 0)) return [];
    const snapshot = calcAccountingSnapshot(
      input.ledgerRows.filter(row => row.date_gregorian <= end),
      input.expenses.filter(expense => expense.date <= end),
      input.ownerLoans.filter(loan => loan.date <= end),
      input.accounts, rate, input.serviceFeeIncomeIRT, input.pendingServiceFeeLiabilityIRT,
    );
    if (snapshot.netProfitAUD === null || snapshot.netAssetsAUD === null) return [];
    const from = `${month}-01`;
    const dayRate = (date: string) => date === end || (partial && date === input.today) ? rate
      : date === previousEnd && previousRate > 0 ? previousRate
      : (input.referenceRate?.(date) || tradedBuyRateOn(input.ledgerRows, date) || rate);
    const income = buildIncomeBreakdown({
      rows: input.ledgerRows.filter(row => row.date_gregorian <= end),
      expenses: input.expenses, ownerLoans: input.ownerLoans, accounts: input.accounts,
      inPeriod: date => date >= from && date <= end, referenceRate: dayRate,
      closingRate: rate, openingRate: previousSnapshot ? previousRate : null,
      openingTomanIRT: previousSnapshot ? Object.values(previousSnapshot.drawerBalances).filter(d => d.currency === "IRT").reduce((sum, d) => sum + d.balance, 0) : 0,
      netAUD: snapshot.netProfitAUD - previous,
    });
    points.push({
      month, label: monthLabel(month), partial,
      revenueAUD: income.revenue.total,
      operatingAUD: income.operatingProfit,
      revaluationAUD: income.revaluation.total,
      adjustmentsAUD: income.adjustments,
      transactions: income.kpis.transactions,
      volumeAUD: income.kpis.volumeAUD,
      netAUD: snapshot.netProfitAUD - previous,
      cumulativeAUD: snapshot.netProfitAUD,
      netAssetsAUD: snapshot.netAssetsAUD,
    });
    previous = snapshot.netProfitAUD;
    previousSnapshot = snapshot;
    previousRate = rate;
    previousEnd = end;
  }
  return points;
}
