/**
 * lib/income-statement.ts
 *
 * Profit the way FX and remittance companies report it (Remitly, Wise, Revolut):
 * revenue is earned on each completed transaction, from the fee and from the
 * spread between the customer's rate and the rate we can buy AUD back at that
 * day; direct costs and operating expenses come off it; what is left is the
 * operating profit. Only after that comes currency revaluation: what the Toman
 * we hold gained or lost in AUD because the rate moved (IAS 21 / AASB 121).
 *
 * Pure: the caller passes the period's rows and the reference rate of each day,
 * which must be the same rate the balances are valued at, so a transaction and
 * the Toman it brings in are worth the same on the day they happen.
 */

import { expenseCostAUD, transferFeeAUD, type AccountMeta, type ExpenseRowInput, type LedgerRowInput, type OwnerLoanRowInput } from "@/lib/accounting-engine";

export type IncomeRow = LedgerRowInput & { date_jalali?: string | null; sender?: string | null; notes?: string | null };

/** What one completed exchange earned, in AUD at the reference rate of its day. */
export type TransactionRevenue = {
  id: string;
  date: string;
  dateJalali: string | null;
  /** Our side: buy_aud = we bought AUD (customer paid AUD), sell_aud = we sold AUD (customer paid Toman). */
  direction: "buy_aud" | "sell_aud";
  sender: string | null;
  aud: number;
  toman: number;
  customerRate: number;
  referenceRate: number;
  /** The spread between the customer's rate and the reference rate. Negative when the customer got a better rate than it cost us. */
  marginAUD: number;
  feeAUD: number;
  revenueAUD: number;
};

export type DirectionSummary = { count: number; volumeAUD: number; marginAUD: number; feeAUD: number; revenueAUD: number };

export type IncomeBreakdown = {
  revenue: { margin: number; fees: number; services: number; total: number };
  directCosts: number;
  grossProfit: number;
  expenses: { total: number; categories: { category: string; aud: number; irt: number }[] };
  operatingProfit: number;
  adjustments: number;
  revaluation: {
    total: number;
    /** Toman held at the start of the period, revalued from the opening to the closing rate. */
    opening: number;
    /** Toman received or paid during the period, revalued from its day's rate to the closing rate. */
    movements: number;
    /** Everything else valued in Toman: unpaid bills, owner loans, customer balances. */
    other: number;
    openingToman: number;
  };
  net: number;
  kpis: {
    transactions: number;
    volumeAUD: number;
    customers: number;
    /** Revenue as a share of AUD volume, in percent. */
    takeRatePct: number | null;
    revenuePerTransaction: number | null;
    grossMarginPct: number | null;
    operatingMarginPct: number | null;
  };
  byDirection: { sell: DirectionSummary; buy: DirectionSummary };
  transactions: TransactionRevenue[];
};

type Input = {
  rows: IncomeRow[];
  expenses: ExpenseRowInput[];
  ownerLoans: OwnerLoanRowInput[];
  accounts: AccountMeta[];
  inPeriod: (date: string) => boolean;
  referenceRate: (date: string) => number;
  closingRate: number;
  openingRate: number | null;
  /** Toman in all our accounts (banks, transit, customer balances) at the opening snapshot. */
  openingTomanIRT: number;
  /** Net profit of the period, AUD: the change in net assets less owner capital moves. */
  netAUD: number;
};

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const emptyDirection = (): DirectionSummary => ({ count: 0, volumeAUD: 0, marginAUD: 0, feeAUD: 0, revenueAUD: 0 });

export function isRevenueTrade(row: LedgerRowInput): boolean {
  return (row.entry_type ?? "trade") === "trade" && !row.request_fee_entry_id && (row.type === "buy_aud" || row.type === "sell_aud");
}

/**
 * The revenue of one trade: what came in minus what went out, valued at the
 * reference rate. The fee is what the customer paid on top; for a Toman payer it
 * was paid in Toman at their rate.
 */
export function transactionRevenue(row: IncomeRow, currencies: Map<string, string>, referenceRate: number): TransactionRevenue | null {
  if (!isRevenueTrade(row) || !(referenceRate > 0)) return null;
  const leg = (currency: string, amount: number) =>
    (currencies.get(row.receiver_account_id ?? "") === currency ? amount : 0) - (currencies.get(row.payer_account_id ?? "") === currency ? amount : 0);
  const aud = num(row.amount_aud), toman = num(row.amount_toman);
  const audLeg = leg("AUD", aud), tomanLeg = leg("IRT", toman);
  if (!audLeg && !tomanLeg) return null;
  const customerRate = num(row.exchange_rate) > 0 ? num(row.exchange_rate) : aud > 0 ? toman / aud : 0;
  const revenueAUD = audLeg + tomanLeg / referenceRate;
  const fee = Math.max(0, num(row.fee_aud));
  const feeAUD = row.type === "sell_aud" && customerRate > 0 ? fee * customerRate / referenceRate : fee;
  return {
    id: row.id, date: row.date_gregorian, dateJalali: row.date_jalali ?? null,
    direction: row.type as "buy_aud" | "sell_aud", sender: row.sender?.trim() || null,
    aud, toman, customerRate, referenceRate,
    marginAUD: revenueAUD - feeAUD, feeAUD, revenueAUD,
  };
}

export function buildIncomeBreakdown(input: Input): IncomeBreakdown {
  const { rows, expenses, ownerLoans, accounts, inPeriod, referenceRate, closingRate: rate } = input;
  const currencies = new Map(accounts.map(account => [account.id, account.currency as string]));
  const leg = (row: LedgerRowInput, currency: string, amount: number) =>
    (currencies.get(row.receiver_account_id ?? "") === currency ? amount : 0) - (currencies.get(row.payer_account_id ?? "") === currency ? amount : 0);
  const valueAUD = (row: LedgerRowInput) => leg(row, "AUD", num(row.amount_aud)) + leg(row, "IRT", num(row.amount_toman)) / referenceRate(row.date_gregorian);
  const periodRows = rows.filter(row => inPeriod(row.date_gregorian));

  const transactions: TransactionRevenue[] = [];
  const byDirection = { sell: emptyDirection(), buy: emptyDirection() };
  let margin = 0, fees = 0, services = 0, directCosts = 0, adjustments = 0, volumeAUD = 0;
  const customers = new Set<string>();
  for (const row of periodRows) {
    const entry = row.entry_type ?? "trade";
    if (entry === "expense" || entry === "owner_loan") continue;
    directCosts += transferFeeAUD(row, currencies);
    if (row.request_fee_entry_id) { services += valueAUD(row); continue; }
    if (entry === "adjustment") { adjustments += valueAUD(row); continue; }
    const trade = transactionRevenue(row, currencies, referenceRate(row.date_gregorian));
    if (!trade) continue;
    transactions.push(trade);
    margin += trade.marginAUD;
    fees += trade.feeAUD;
    volumeAUD += trade.aud;
    if (trade.sender) customers.add(trade.sender.toLocaleLowerCase());
    const side = trade.direction === "sell_aud" ? byDirection.sell : byDirection.buy;
    side.count += 1; side.volumeAUD += trade.aud; side.marginAUD += trade.marginAUD; side.feeAUD += trade.feeAUD; side.revenueAUD += trade.revenueAUD;
  }

  const categories = new Map<string, { aud: number; irt: number }>();
  let expenseTotal = 0;
  for (const expense of expenses.filter(item => inPeriod(item.date))) {
    const aud = expenseCostAUD(expense, currencies, referenceRate(expense.date));
    if (!aud) continue;
    expenseTotal += aud;
    const line = categories.get(expense.category) ?? { aud: 0, irt: 0 };
    line.aud += aud;
    line.irt += expense.currency === "IRT" ? num(expense.amount) : num(expense.amount) * rate;
    categories.set(expense.category, line);
  }

  const revenueTotal = margin + fees + services;
  const grossProfit = revenueTotal - directCosts;
  const operatingProfit = grossProfit - expenseTotal;
  const revaluationTotal = input.netAUD - operatingProfit - adjustments;

  // The part of the revaluation that comes from Toman we hold: the opening
  // balance moved from the opening to the closing rate, and each Toman movement
  // from the rate of its day to the closing rate.
  const toClose = (amountIRT: number, from: number) => from > 0 && rate > 0 ? amountIRT * (1 / rate - 1 / from) : 0;
  const opening = input.openingRate ? toClose(input.openingTomanIRT, input.openingRate) : 0;
  let movements = 0;
  for (const row of periodRows) {
    const entry = row.entry_type ?? "trade";
    if (entry === "expense" || entry === "owner_loan") continue;
    const toman = leg(row, "IRT", num(row.amount_toman));
    if (toman) movements += toClose(toman, referenceRate(row.date_gregorian));
  }
  for (const expense of expenses) {
    if (expense.status !== "paid" || expense.currency !== "IRT" || !inPeriod(expense.date) || currencies.get(expense.payer_account_id ?? "") !== "IRT") continue;
    movements += toClose(-num(expense.amount), referenceRate(expense.date));
  }
  for (const loan of ownerLoans) {
    if (!inPeriod(loan.date) || loan.cash_effect === false || currencies.get(loan.account_id ?? "") !== "IRT") continue;
    const currency = loan.settlement_currency ?? loan.currency;
    const amount = num(loan.settlement_amount ?? (currency === loan.currency ? loan.amount : 0));
    if (currency !== "IRT" || !amount) continue;
    movements += toClose(loan.loan_type === "injection" ? amount : -amount, referenceRate(loan.date));
  }

  const pct = (part: number, whole: number) => whole > 0 ? part / whole * 100 : null;
  transactions.sort((a, b) => b.date.localeCompare(a.date) || b.revenueAUD - a.revenueAUD);
  return {
    revenue: { margin, fees, services, total: revenueTotal },
    directCosts,
    grossProfit,
    expenses: {
      total: expenseTotal,
      categories: [...categories.entries()].map(([category, line]) => ({ category, ...line })).sort((a, b) => b.aud - a.aud),
    },
    operatingProfit,
    adjustments,
    revaluation: { total: revaluationTotal, opening, movements, other: revaluationTotal - opening - movements, openingToman: input.openingTomanIRT },
    net: input.netAUD,
    kpis: {
      transactions: transactions.length,
      volumeAUD,
      customers: customers.size,
      takeRatePct: pct(revenueTotal, volumeAUD),
      revenuePerTransaction: transactions.length ? revenueTotal / transactions.length : null,
      grossMarginPct: revenueTotal > 0 ? grossProfit / revenueTotal * 100 : null,
      operatingMarginPct: revenueTotal > 0 ? operatingProfit / revenueTotal * 100 : null,
    },
    byDirection,
    transactions,
  };
}
