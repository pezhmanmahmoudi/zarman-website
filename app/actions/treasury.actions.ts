"use server";

import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/app/actions/admin.actions";
import { toJalaliStr } from "@/lib/jalali";
import {
  calcAccountingSnapshot,
  type LedgerRowInput,
  type ExpenseRowInput,
  type OwnerLoanRowInput,
  type AccountMeta,
} from "@/lib/accounting-engine";
import {
  calcTreasurySnapshot,
  type TreasurySettingsInput,
  type AccountBalancesInput,
} from "@/lib/treasury-engine";
import {
  generateStrategyOutput,
  type StrategyOutput,
} from "@/lib/strategy-engine";
import { sortBankAccountsByPriority } from "@/lib/bank-account-ordering";
import { calcAccountBalancesAsOf } from "@/lib/reconciliation-engine";
import { readAllFinancialRows } from "@/lib/financial-reads";
import { ownerFundingInput, validateOwnerFunding, changesLinkedOwnerFunding, changesOwnerFundingSettlement, type OwnerFundingPayload } from "@/lib/owner-funding";
import {
  buildProfitStatement, buildProfitTrend, canCloseMonth, dateRangePeriod, firstActivityDate, isProfitMonth, monthCloseOrder, monthEnd,
  profitPeriodRange, profitTrendRateDates, valuationRate,
  type MonthClose, type ProfitStatement, type ProfitStatementLedgerRow, type ProfitTrendPoint, type RateSource,
} from "@/lib/profit-statement";
import { bookSettlementTradesWhenFunded, type FundedSettlementTrade } from "@/lib/direct-settlement-trades";

// ── Private helpers ────────────────────────────────────────────────────────

function makeServiceRoleClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

/** Buy rate in force on a date; dates before the first rate use that first rate. */
async function buyRateAsOf(db: ReturnType<typeof makeServiceRoleClient>, date: string): Promise<number> {
  const before = await db.from("rates_history").select("buy_aud").lte("date", date).order("date", { ascending: false }).limit(1).maybeSingle();
  if (before.error) throw new Error("نرخ پایان دوره دریافت نشد؛ صورت سود محاسبه نشد.");
  if (before.data) return Number(before.data.buy_aud ?? 0);
  const first = await db.from("rates_history").select("buy_aud").order("date", { ascending: true }).limit(1).maybeSingle();
  if (first.error) throw new Error("نرخ پایان دوره دریافت نشد؛ صورت سود محاسبه نشد.");
  return Number(first.data?.buy_aud ?? 0);
}

/**
 * Every posted buy rate up to today, oldest first, as a lookup that gives the
 * rate in force on any date (dates before the first rate use that first rate).
 */
async function readPostedBuyRates(db: ReturnType<typeof makeServiceRoleClient>, today: string): Promise<(date: string) => number> {
  const dates: string[] = [];
  const rates: number[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("rates_history").select("date, buy_aud").lte("date", today)
      .order("date", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error("The posted buy rates could not be read, so the profit statement was not built.");
    const page = (data ?? []) as { date: string; buy_aud: number | string | null }[];
    for (const row of page) {
      const rate = Number(row.buy_aud ?? 0);
      if (rate > 0) { dates.push(String(row.date).slice(0, 10)); rates.push(rate); }
    }
    if (page.length < PAGE) break;
  }
  return (date: string) => {
    let low = 0, high = dates.length - 1, found = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (dates[mid] <= date) { found = mid; low = mid + 1; } else high = mid - 1;
    }
    return found >= 0 ? rates[found] : rates[0] ?? 0;
  };
}

const sydneyToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date());
const MISSING_TABLE_CODES = ["42P01", "PGRST205"];

type MonthCloseRow = {
  month: string; closing_date: string; closing_buy_rate: number | string;
  suggested_rate: number | string | null; suggested_source: "trades" | "settings" | null;
  net_aud: number | string; realized_aud: number | string; paper_aud: number | string;
  note: string | null; closed_at: string; closed_by_email: string | null;
};

const toMonthClose = (row: MonthCloseRow): MonthClose => ({
  month: row.month,
  closingDate: row.closing_date,
  rate: Number(row.closing_buy_rate),
  suggestedRate: row.suggested_rate == null ? null : Number(row.suggested_rate),
  suggestedSource: row.suggested_source,
  netAUD: Number(row.net_aud),
  realizedAUD: Number(row.realized_aud),
  paperAUD: Number(row.paper_aud),
  note: row.note,
  closedAt: row.closed_at,
  closedByEmail: row.closed_by_email,
});

/** Confirmed month-end closes; `available` is false until the month-close migration is applied. */
async function readMonthCloses(db: ReturnType<typeof makeServiceRoleClient>): Promise<{ closes: MonthClose[]; available: boolean }> {
  const { data, error } = await db.from("profit_month_closes").select("*").order("month");
  if (error) {
    if (MISSING_TABLE_CODES.includes(error.code ?? "")) return { closes: [], available: false };
    throw new Error("بستن‌های ماهانه دریافت نشد؛ صورت سود با نرخ ناقص محاسبه نشد.");
  }
  return { closes: (data ?? []).map(row => toMonthClose(row as MonthCloseRow)), available: true };
}

/**
 * Matched customers whose payment went into a direct-settlement account and was
 * confirmed, with the amounts agreed on their transaction. The profit page books
 * their trade on that day (see bookSettlementTradesWhenFunded).
 */
type SettlementMemberRow = { match_id: string; request_id: string; funded_at: string; released?: boolean | null };
type SettlementRequestRow = {
  id: string; reference_code: string | null; status: string; transaction_id: string | null;
  quote: { funding_currency?: string; recipient_currency?: string; company_trade_type?: string; sender_snapshot?: { name?: string | null } | null } | null;
};

async function readFundedSettlementTrades(
  db: ReturnType<typeof makeServiceRoleClient>,
  accounts: { id: unknown; currency: unknown; direct_settlement?: unknown }[],
): Promise<FundedSettlementTrade[]> {
  const settlementAccounts = new Map<string, string>();
  for (const account of accounts) if (account.direct_settlement === true) settlementAccounts.set(String(account.currency), String(account.id));
  if (!settlementAccounts.has("AUD") || !settlementAccounts.has("IRT")) return [];
  const failed = "پرداخت‌های تسویهٔ مستقیم دریافت نشد؛ صورت سود با داده ناقص محاسبه نشد.";
  const members = await db.from("exchange_request_match_members").select("*").not("funded_at", "is", null);
  if (members.error) {
    if (MISSING_TABLE_CODES.includes(members.error.code ?? "")) return [];
    throw new Error(failed);
  }
  const funded = ((members.data ?? []) as SettlementMemberRow[]).filter(member => member.released !== true);
  if (!funded.length) return [];
  const requestIds = [...new Set(funded.map(member => String(member.request_id)))];
  const matchIds = [...new Set(funded.map(member => String(member.match_id)))];
  const [matches, requests, payments] = await Promise.all([
    db.from("exchange_request_matches").select("id, status").in("id", matchIds),
    db.from("exchange_requests").select("id, reference_code, status, transaction_id, quote").in("id", requestIds),
    db.from("exchange_request_current_payments").select("request_id, account_id, excluded").in("request_id", requestIds),
  ]);
  if (matches.error || requests.error || payments.error) throw new Error(failed);
  const liveMatches = new Set((matches.data ?? []).filter(match => match.status === "active" || match.status === "settled").map(match => String(match.id)));
  const paidIntoSettlement = new Set((payments.data ?? [])
    .filter(payment => !payment.excluded && [...settlementAccounts.values()].includes(String(payment.account_id)))
    .map(payment => String(payment.request_id)));
  const requestById = new Map(((requests.data ?? []) as SettlementRequestRow[]).map(request => [String(request.id), request]));
  const candidates = funded.flatMap(member => {
    const request = requestById.get(String(member.request_id));
    if (!request?.transaction_id || !liveMatches.has(String(member.match_id)) || !paidIntoSettlement.has(String(request.id))) return [];
    if (["cancelled", "expired", "rejected", "refunded"].includes(String(request.status))) return [];
    const collection = settlementAccounts.get(String(request.quote?.funding_currency));
    const payout = settlementAccounts.get(String(request.quote?.recipient_currency));
    return collection && payout && collection !== payout ? [{ member, request, collection, payout }] : [];
  });
  if (!candidates.length) return [];
  const transactions = await db.from("transactions")
    .select("id, type, amount_aud, equivalent_toman, applied_rate, ledger_fee_aud")
    .in("id", candidates.map(item => String(item.request.transaction_id)));
  if (transactions.error) throw new Error(failed);
  const transactionById = new Map((transactions.data ?? []).map(row => [String(row.id), row]));
  return candidates.flatMap(({ member, request, collection, payout }) => {
    const transaction = transactionById.get(String(request.transaction_id));
    const type = transaction?.type ?? request.quote?.company_trade_type;
    if (!transaction || (type !== "buy_aud" && type !== "sell_aud")) return [];
    return [{
      transactionId: String(request.transaction_id),
      reference: String(request.reference_code ?? ""),
      fundedAt: String(member.funded_at),
      type,
      amountAUD: Number(transaction.amount_aud),
      amountToman: Number(transaction.equivalent_toman),
      rate: Number(transaction.applied_rate),
      feeAUD: Number(transaction.ledger_fee_aud ?? 0),
      collectionAccountId: collection,
      payoutAccountId: payout,
      sender: request.quote?.sender_snapshot?.name ?? null,
    }];
  });
}

async function writeAuditLog(args: {
  actorId: string;
  actorEmail: string;
  action: string;
  targetType?: string;
  targetId?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
}) {
  const db = makeServiceRoleClient();
  await db.from("audit_logs").insert([
    {
      actor_id: args.actorId,
      actor_email: args.actorEmail,
      action: args.action,
      target_type: args.targetType || null,
      target_id: args.targetId || null,
      old_value: args.oldValue ? JSON.stringify(args.oldValue) : null,
      new_value: args.newValue ? JSON.stringify(args.newValue) : null,
    },
  ]);
}

const DEFAULT_SETTINGS = {
  min_aud_inventory: 5000,
  target_aud_inventory: 15000,
  max_aud_inventory: 40000,
  min_irt_liquidity: 200000000,
  max_aud_exposure: 0.7,
  target_exposure_ratio: 0.4,
  inventory_coverage_target_days: 14,
  cash_runway_target_months: 3,
  recommendation_sensitivity: "medium" as const,
};

export type TreasurySettingsRow = {
  min_aud_inventory: number;
  target_aud_inventory: number;
  max_aud_inventory: number;
  min_irt_liquidity: number;
  max_aud_exposure: number;
  target_exposure_ratio: number;
  inventory_coverage_target_days: number;
  cash_runway_target_months: number;
  recommendation_sensitivity: "low" | "medium" | "high";
  kadoos_balance_irt: number;
  pezhman_balance_irt: number;
  updated_at: string | null;
};

export type TreasuryPageData = {
  accounting: any;
  treasury: any;
  strategy: any;
  ownerLoans: any[];
  expenses: any[];
  recurringExpenses: any[];
  bankAccounts: any[];
  allBankAccounts: any[];
  reconciliations: any[];
  settings: TreasurySettingsRow;
  /** Only loaded for the profitability workspace. */
  profitStatement?: ProfitStatement | null;
  /** Month-by-month net profit; only loaded for the profitability workspace. */
  profitTrend?: ProfitTrendPoint[];
  /** The statement of `profitPreviousRange`, for period comparisons (Reports). */
  profitStatementPrevious?: ProfitStatement | null;
};

export type TreasuryDataOptions = {
  /** A month (YYYY-MM) or "all" for the profitability workspace; also loads the monthly trend. */
  profitPeriod?: string;
  /** A free date range, e.g. the ledger's filters; loads the statement only. */
  profitRange?: { start?: string; end?: string };
  /** A second date range built from the same data, e.g. the period before `profitRange`. */
  profitPreviousRange?: { start?: string; end?: string };
};

// ── Server Actions ─────────────────────────────────────────────────────────

/**
 * دریافت پویای کل اطلاعات خزانه‌داری صرافی زرمان بر مبنای دفتر کل دوطرفه (Multi-Pocket)
 */
export async function getTreasuryFullData(options: TreasuryDataOptions = {}): Promise<TreasuryPageData> {
  await requireAdmin();
  return loadTreasuryData(makeServiceRoleClient(), options);
}

/**
 * The treasury data behind getTreasuryFullData. `closingRateOverride` values one
 * date at a given rate, so a month can be measured at the rate an admin is about
 * to confirm before the close is saved. Callers must have checked admin access.
 */
async function loadTreasuryData(
  db: ReturnType<typeof makeServiceRoleClient>,
  options: TreasuryDataOptions,
  closingRateOverride?: { date: string; rate: number },
): Promise<TreasuryPageData> {

  // واکشی همزمان تمام داده‌های مالی زنده
  const [ledgerRes, expenseRes, loanRes, settingsRes, rateRes, accountsRes, feePostingRes, serviceFeeRes, reconciliationRes, feeCashRes, feeEarningsRes] = await Promise.all([
    readAllFinancialRows((from, to) => db
      .from("ledger")
      .select("*")
      .order("date_gregorian", { ascending: true })
      .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),

    readAllFinancialRows((from, to) => db.from("expenses").select("*").order("date", { ascending: false }).order("id").range(from, to)),
    readAllFinancialRows((from, to) => db.from("owner_loans").select("*").order("date", { ascending: false }).order("id").range(from, to)),
    db.from("treasury_settings").select("*").eq("id", 1).maybeSingle(),
    db.from("rates_history").select("buy_aud").order("date", { ascending: false }).limit(1).maybeSingle(),
    readAllFinancialRows((from, to) => db.from("bank_accounts").select("*").order("id").range(from, to)),
    readAllFinancialRows((from, to) => db.from("bank_fee_monthly_postings").select("id, fee_month, expense_id").order("id").range(from, to)),
    db.rpc("get_exchange_request_fee_income"),
    db.from("account_reconciliations").select("*").order("created_at", { ascending: false }).limit(300),
    readAllFinancialRows((from, to) => db.from("exchange_request_fee_entries").select("id, request_id, kind, currency, amount").order("id").range(from, to)),
    readAllFinancialRows((from, to) => db.from("exchange_request_fee_earnings").select("request_id").order("request_id").range(from, to), "request_id"),
  ]);

  if ([ledgerRes, expenseRes, loanRes, rateRes, accountsRes].some(result => result.error)) {
    throw new Error("اطلاعات مالی کامل دریافت نشد؛ محاسبه سود با داده ناقص متوقف شد.");
  }
  const hasFeeCash = (ledgerRes.data ?? []).some(row => row.request_fee_entry_id);
  const missingTableCodes = ["42P01", "PGRST205"];
  const feeSourceErrors = [feeCashRes.error, feeEarningsRes.error].filter(error => error != null);
  if (feeSourceErrors.some(error => !missingTableCodes.includes(error.code ?? ""))) {
    throw new Error("اطلاعات کامل تعهد کارمزدها دریافت نشد؛ محاسبه سود با داده ناقص متوقف شد.");
  }
  if (hasFeeCash && feeSourceErrors.length > 0) {
    throw new Error("تعهد کارمزدهای دریافت‌شده قابل محاسبه نیست؛ گزارش دارایی ناقص خواهد بود.");
  }

  // Refuse to report incomplete profit if the deployed request-fee accounting
  // query fails. Missing sources are allowed only before this workflow is used.
  if (serviceFeeRes.error && !["42883", "PGRST202"].includes(serviceFeeRes.error.code)) {
    throw new Error("Priority service fee income could not be loaded.");
  }
  if (serviceFeeRes.error || feeSourceErrors.length > 0) {
    const requests = await db.from("exchange_request_settings").select("settings").eq("id", true).maybeSingle();
    if (hasFeeCash || requests.data?.settings?.enabled ||
      (requests.error && !missingTableCodes.includes(requests.error.code))) {
      throw new Error("Apply the request fee accounting migration before reporting priority service income.");
    }
  }

  // هزینه‌های دوره‌ای را جداگانه واکشی می‌کنیم تا در صورت عدم وجود جدول، صفحه خراب نشود
  let recurringRes: { data: any[] | null } = { data: [] };
  try {
    const result = await db
      .from("recurring_expenses")
      .select("*")
      .order("next_due_date", { ascending: true });
    recurringRes = { data: result.data ?? [] };
  } catch {
    recurringRes = { data: [] };
  }

  // ۱. مپ کردن ساختار کشوها برای پردازش در موتور حسابداری
  const allAccounts = accountsRes.data ?? [];
  const orderedAccounts = sortBankAccountsByPriority(allAccounts);

  const accountsMeta: AccountMeta[] = orderedAccounts.map((a: any) => ({
    id: String(a.id),
    name: String(a.account_name),
    currency: a.currency as "AUD" | "IRT",
    type: a.account_type as "bank" | "virtual" | "transit",
  }));

  // ۲. آماده‌سازی سطرهای لجر با فیلدهای مبدأ و مقصد
  const ledgerRows: ProfitStatementLedgerRow[] = (ledgerRes.data ?? []).map((r: any) => ({
    id: String(r.id),
    date_jalali: r.date_jalali as string | null,
    notes: r.notes as string | null,
    sender: r.sender as string | null,
    transaction_id: r.transaction_id as string | null,
    type: r.type as string,
    entry_type: r.entry_type as string | null,
    amount_aud: Number(r.amount_aud ?? 0),
    amount_toman: Number(r.amount_toman ?? 0),
    exchange_rate: Number(r.exchange_rate ?? 0),
    fee_aud: Number(r.fee_aud ?? 0),
    date_gregorian: r.date_gregorian as string,
    payer_account_id: r.payer_account_id as string | null,
    receiver_account_id: r.receiver_account_id as string | null,
    created_at: r.created_at as string,
    request_fee_entry_id: r.request_fee_entry_id as string | null,
  }));

  const expenseInputs: ExpenseRowInput[] = (expenseRes.data ?? []).map((r: any) => ({
    id: String(r.id),
    currency: r.currency as "AUD" | "IRT",
    amount: Number(r.amount),
    exchange_rate: r.exchange_rate != null ? Number(r.exchange_rate) : null,
    status: r.status as "paid" | "pending",
    date: r.date as string,
    created_at: r.created_at as string,
    category: r.category as string,
    payer_account_id: r.payer_account_id as string | null,
  }));

  const loanInputs: OwnerLoanRowInput[] = (loanRes.data ?? []).map(ownerFundingInput);

  const raw = settingsRes.data;
  const settings: TreasurySettingsRow = {
    min_aud_inventory: Number(raw?.min_aud_inventory ?? DEFAULT_SETTINGS.min_aud_inventory),
    target_aud_inventory: Number(raw?.target_aud_inventory ?? DEFAULT_SETTINGS.target_aud_inventory),
    max_aud_inventory: Number(raw?.max_aud_inventory ?? DEFAULT_SETTINGS.max_aud_inventory),
    min_irt_liquidity: Number(raw?.min_irt_liquidity ?? DEFAULT_SETTINGS.min_irt_liquidity),
    max_aud_exposure: Number(raw?.max_aud_exposure ?? DEFAULT_SETTINGS.max_aud_exposure),
    target_exposure_ratio: Number(raw?.target_exposure_ratio ?? DEFAULT_SETTINGS.target_exposure_ratio),
    inventory_coverage_target_days: Number(raw?.inventory_coverage_target_days ?? DEFAULT_SETTINGS.inventory_coverage_target_days),
    cash_runway_target_months: Number(raw?.cash_runway_target_months ?? DEFAULT_SETTINGS.cash_runway_target_months),
    recommendation_sensitivity: (raw?.recommendation_sensitivity as "low" | "medium" | "high") ?? DEFAULT_SETTINGS.recommendation_sensitivity,
    kadoos_balance_irt: Number(raw?.kadoos_balance_irt ?? 0),
    pezhman_balance_irt: Number(raw?.pezhman_balance_irt ?? 0),
    updated_at: (raw?.updated_at as string | null) ?? null,
  };

  const currentBuyRate = Number(rateRes.data?.buy_aud ?? 0);

  const earnedRequests = new Set((feeEarningsRes.data ?? []).map(row => row.request_id));
  const pendingFeesByRequest = new Map<string, number>();
  for (const entry of feeCashRes.data ?? []) {
    if (earnedRequests.has(entry.request_id)) continue;
    const amountIRT = Number(entry.amount) * (entry.currency === "AUD" ? currentBuyRate : 1);
    pendingFeesByRequest.set(entry.request_id, (pendingFeesByRequest.get(entry.request_id) ?? 0) +
      (entry.kind === "refunded" ? -amountIRT : amountIRT));
  }
  const pendingServiceFeeLiabilityIRT = [...pendingFeesByRequest.values()].reduce((sum, amount) => sum + Math.max(0, amount), 0);

  // ۳. محاسبه ترازنامه‌ها و سودها در موتور پیشرفته V2
  const accounting = calcAccountingSnapshot(
    ledgerRows,
    expenseInputs,
    loanInputs,
    accountsMeta,
    currentBuyRate,
    Number(serviceFeeRes.data ?? 0),
    pendingServiceFeeLiabilityIRT
  );

  // ۴. محاسبه نقدینگی داینامیک کل ایران بر مبنای برآیند کشوها (حذف کامل هاردکد کادوس/پژمان)
  let totalIranLiquidityIRT = 0;
  Object.values(accounting.drawerBalances).forEach((drawer: any) => {
    if (drawer.currency === "IRT" && drawer.type === "bank") {
      totalIranLiquidityIRT += drawer.balance;
    }
  });

  const balancesInput: AccountBalancesInput = {
    kadoosBalanceIRT: totalIranLiquidityIRT,
    pezhmanBalanceIRT: 0,
  };

  const treasury = calcTreasurySnapshot(
    accounting,
    ledgerRows,
    balancesInput,
    settings
  );

  const strategy = generateStrategyOutput(treasury, accounting);

  let profitStatement: ProfitStatement | null = null;
  let profitStatementPrevious: ProfitStatement | null = null;
  let profitTrend: ProfitTrendPoint[] | undefined;
  if (options.profitPeriod || options.profitRange || options.profitPreviousRange) {
    const today = sydneyToday();
    const firstDate = firstActivityDate(ledgerRows, expenseInputs, loanInputs);
    const range = options.profitPeriod
      ? profitPeriodRange(options.profitPeriod, firstDate, today)
      : dateRangePeriod(options.profitRange?.start, options.profitRange?.end);
    // Today is valued at the Settings rate. A past day is valued at its confirmed
    // month-end close, else at the rate its AUD purchases were actually made at;
    // only a day with neither falls back to the Settings rate recorded for it.
    const { closes, available: closesAvailable } = await readMonthCloses(db);
    const closedRates = new Map(closes.map(close => [close.closingDate, close.rate]));
    if (closingRateOverride) closedRates.set(closingRateOverride.date, closingRateOverride.rate);
    const rateOn = async (date: string, locked = closedRates): Promise<{ rate: number; source: RateSource }> =>
      valuationRate(date, { today, currentBuyRate, ledgerRows, closedRates: locked })
        ?? { rate: await buyRateAsOf(db, date), source: "settings" };
    const close = closes.find(item => item.month === range.period) ?? null;
    const trendDates = options.profitPeriod ? profitTrendRateDates(firstDate, today) : [];
    const [closing, opening, trendRates, suggestion, postedRateOn] = await Promise.all([
      rateOn(range.to),
      range.openingDate ? rateOn(range.openingDate) : null,
      Promise.all(trendDates.map(date => rateOn(date))),
      // What a close of this month would start from, ignoring any close already saved.
      canCloseMonth(range.period, today) && !close ? rateOn(range.to, new Map()) : null,
      readPostedBuyRates(db, today),
    ]);
    // Each transaction's revenue is measured against the rate its day is valued at,
    // the same rate as the balances, so revenue and revaluation never overlap.
    const referenceRate = (date: string) =>
      valuationRate(date, { today, currentBuyRate, ledgerRows, closedRates })?.rate ?? postedRateOn(date);
    // An unpaid direct-settlement payout is owed in its own currency at the agreed
    // amount from the day the customer's payment was confirmed.
    const statementRows = bookSettlementTradesWhenFunded(ledgerRows, await readFundedSettlementTrades(db, allAccounts));
    const statementInput = {
      firstDate, today, ledgerRows: statementRows, expenses: expenseInputs, ownerLoans: loanInputs, accounts: accountsMeta,
      serviceFeeIncomeIRT: Number(serviceFeeRes.data ?? 0),
      pendingServiceFeeLiabilityIRT,
    };
    profitStatement = buildProfitStatement({
      ...statementInput, range, referenceRate,
      closingRate: closing.rate, closingRateSource: closing.source,
      openingRate: opening?.rate ?? 0, openingRateSource: opening?.source,
      close, closesAvailable, closedMonths: closes.map(item => item.month),
      closeSuggestion: suggestion && suggestion.source !== "closed" ? { rate: suggestion.rate, source: suggestion.source } : null,
    });
    if (options.profitPreviousRange) {
      const previousRange = dateRangePeriod(options.profitPreviousRange.start, options.profitPreviousRange.end);
      const [previousClosing, previousOpening] = await Promise.all([
        rateOn(previousRange.to),
        previousRange.openingDate ? rateOn(previousRange.openingDate) : null,
      ]);
      profitStatementPrevious = buildProfitStatement({
        ...statementInput, range: previousRange, referenceRate,
        closingRate: previousClosing.rate, closingRateSource: previousClosing.source,
        openingRate: previousOpening?.rate ?? 0, openingRateSource: previousOpening?.source,
        close: null, closesAvailable, closedMonths: closes.map(item => item.month), closeSuggestion: null,
      });
    }
    if (options.profitPeriod) {
      const rates = new Map(trendDates.map((date, index) => [date, trendRates[index].rate]));
      profitTrend = buildProfitTrend({ ...statementInput, referenceRate, rateAt: date => rates.get(date) ?? 0 });
    }
  }

  const accountById = new Map(allAccounts.map((a: any) => [String(a.id), a]));
  const reconciliations = (reconciliationRes.data ?? []).map((r: any) => {
    const account = accountById.get(String(r.account_id));
    return {
      ...r,
      account_name: account?.account_name ?? "—",
    };
  });

  return {
    accounting,
    treasury,
    strategy,
    ownerLoans: loanRes.data ?? [],
    expenses: (expenseRes.data ?? []).map((expense) => ({
      ...expense,
      bank_fee_month: feePostingRes.data?.find((posting) => posting.expense_id === expense.id)?.fee_month ?? null,
    })),
    recurringExpenses: recurringRes.data ?? [],
    bankAccounts: allAccounts.filter((a: any) => a.is_active),
    allBankAccounts: allAccounts,
    reconciliations,
    settings,
    profitStatement,
    profitTrend,
    profitStatementPrevious,
  };
}

/**
 * Closes a finished month: confirms the buy rate its last day is valued at (which
 * is also the next month's opening rate) and records the profit it gives, so a
 * later change to the month can be seen against the closed figure.
 */
export async function closeProfitMonth(payload: { month: string; rate: number; note?: string }): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  const month = String(payload.month ?? "");
  if (!isProfitMonth(month)) return { error: "That month is not valid." };
  const rate = Number(payload.rate);
  if (!Number.isFinite(rate) || rate <= 0) return { error: "The month-end rate must be a positive number." };
  const note = String(payload.note ?? "").trim() || null;
  if (note && note.length > 500) return { error: "The note can be at most 500 characters." };
  if (!canCloseMonth(month, sydneyToday())) return { error: "Only a month that has ended can be closed." };

  const db = makeServiceRoleClient();
  const closingDate = monthEnd(month);
  const data = await loadTreasuryData(db, { profitPeriod: month }, { date: closingDate, rate });
  const statement = data.profitStatement;
  if (!statement || statement.period !== month) return { error: "The profit statement for this month could not be built, so the month was not closed." };
  if (statement.monthClose?.status === "closed") return { error: "This month is already closed." };
  if (statement.monthClose?.status === "unavailable") {
    return { error: "The month-close table does not exist in the database yet. Run its migration file first." };
  }
  if (statement.monthClose?.status === "open" && statement.monthClose.closeFirst) {
    return { error: `Months close in order. Close ${statement.monthClose.closeFirst.label} first.` };
  }
  const suggestion = statement.monthClose?.status === "open" && statement.monthClose.suggestedRate > 0 ? statement.monthClose : null;

  const row = {
    month,
    closing_date: closingDate,
    closing_buy_rate: rate,
    suggested_rate: suggestion?.suggestedRate ?? null,
    suggested_source: suggestion?.suggestedSource ?? null,
    net_aud: Math.round(statement.net.aud * 100) / 100,
    realized_aud: Math.round(statement.realized.aud * 100) / 100,
    paper_aud: Math.round(statement.paper.aud * 100) / 100,
    note,
    closed_by: admin.id,
    closed_by_email: admin.email ?? null,
  };
  const { error } = await db.from("profit_month_closes").insert(row);
  if (error) return { error: error.code === "23505" ? "This month is already closed." : error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "PROFIT_MONTH_CLOSED",
    targetType: "profit_month_closes",
    targetId: month,
    newValue: row,
  }).catch(() => {});

  return { success: true };
}

/** Reopens a closed month: its last day goes back to being valued from that day's purchases. */
export async function reopenProfitMonth(month: string): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  if (!isProfitMonth(String(month ?? ""))) return { error: "That month is not valid." };

  const db = makeServiceRoleClient();
  const { data: before, error: readError } = await db.from("profit_month_closes").select("*").eq("month", month).maybeSingle();
  if (readError) return { error: readError.message };
  if (!before) return { error: "This month is not closed." };
  const { closes } = await readMonthCloses(db);
  const { reopenFirst } = monthCloseOrder(month, closes.map(item => item.month), null, sydneyToday());
  if (reopenFirst) return { error: `Months reopen from the latest back. Reopen ${reopenFirst.label} first.` };
  const { error } = await db.from("profit_month_closes").delete().eq("month", month);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "PROFIT_MONTH_REOPENED",
    targetType: "profit_month_closes",
    targetId: month,
    oldValue: before,
  }).catch(() => {});

  return { success: true };
}

/**
 * به‌روزرسانی تنظیمات حد آستانه صرافی
 */
export async function updateTreasurySettings(
  payload: TreasurySettingsInput
): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();

  const db = makeServiceRoleClient();
  const { error } = await db.from("treasury_settings").upsert({
    id: 1,
    min_aud_inventory: payload.min_aud_inventory,
    target_aud_inventory: payload.target_aud_inventory,
    max_aud_inventory: payload.max_aud_inventory,
    min_irt_liquidity: payload.min_irt_liquidity,
    max_aud_exposure: payload.max_aud_exposure,
    target_exposure_ratio: payload.target_exposure_ratio,
    inventory_coverage_target_days: payload.inventory_coverage_target_days,
    cash_runway_target_months: payload.cash_runway_target_months,
    recommendation_sensitivity: payload.recommendation_sensitivity,
    updated_at: new Date().toISOString(),
  });

  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "TREASURY_SETTINGS_UPDATED",
    targetType: "treasury_settings",
    targetId: "1",
    newValue: payload,
  }).catch(() => {});

  return { success: true };
}

/**
 * ثبت وام جدید یا بازپرداخت به تفکیک کشو
 */
export async function addOwnerLoan(payload: OwnerFundingPayload): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();

  const validation = validateOwnerFunding(payload);
  if (validation) return { error: validation };

  const db = makeServiceRoleClient();
  const { data: account, error: accountError } = await db.from("bank_accounts").select("currency").eq("id", payload.account_id).single();
  if (accountError || !account || (payload.cash_effect !== false && account.currency !== (payload.settlement_currency ?? payload.currency))) {
    return { error: "ارز حساب با ارز تسویه همخوانی ندارد." };
  }
  const { error } = await db.from("owner_loans").insert([
    {
      date: payload.date,
      currency: payload.currency,
      amount: payload.amount,
      exchange_rate: payload.exchange_rate ?? null,
      account_id: payload.account_id,
      loan_type: payload.loan_type,
      funding_type: payload.funding_type ?? "loan",
      cash_effect: payload.cash_effect ?? true,
      settlement_currency: payload.settlement_currency ?? null,
      settlement_amount: payload.settlement_amount ?? null,
      linked_ledger_id: payload.linked_ledger_id ?? null,
      repayment_status: payload.repayment_status,
      notes: payload.notes?.trim() || null,
      created_by: admin.id,
    },
  ]);

  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "OWNER_LOAN_ADDED",
    targetType: "owner_loans",
    newValue: payload,
  }).catch(() => {});

  return { success: true };
}

/**
 * ویرایش کامل تراکنش سرمایه مالک
 */
export async function updateOwnerLoan(payload: OwnerFundingPayload & { id: string }): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();

  if (!payload.id) return { error: "شناسه الزامی است." };
  const validation = validateOwnerFunding(payload);
  if (validation) return { error: validation };

  const db = makeServiceRoleClient();
  const { data: before, error: beforeError } = await db
    .from("owner_loans")
    .select("*")
    .eq("id", payload.id)
    .single();

  if (beforeError || !before) return { error: "ثبت تأمین مالی یافت نشد." };
  if (changesOwnerFundingSettlement(before, payload)) return { error: "تغییر شیوه تسویه باید با سند اصلاحی جداگانه انجام شود." };
  if (changesLinkedOwnerFunding(before, payload)) return { error: "این ثبت به گردش قبلی متصل است؛ تغییر مالی باید با سند اصلاحی انجام شود." };
  const { data: account, error: accountError } = await db.from("bank_accounts").select("currency").eq("id", payload.account_id).single();
  if (accountError || !account || ((payload.cash_effect ?? before.cash_effect) !== false &&
    account.currency !== (payload.settlement_currency ?? before.settlement_currency ?? payload.currency))) {
    return { error: "ارز حساب با ارز تسویه همخوانی ندارد." };
  }

  const { error } = await db
    .from("owner_loans")
    .update({
      date: payload.date,
      currency: payload.currency,
      amount: payload.amount,
      exchange_rate: payload.exchange_rate ?? null,
      account_id: payload.account_id,
      loan_type: payload.loan_type,
      funding_type: payload.funding_type ?? before.funding_type ?? "loan",
      repayment_status: payload.repayment_status,
      notes: payload.notes?.trim() || null,
    })
    .eq("id", payload.id);

  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "OWNER_LOAN_UPDATED",
    targetType: "owner_loans",
    targetId: payload.id,
    oldValue: before,
    newValue: payload,
  }).catch(() => {});

  return { success: true };
}

/**
 * ثبت هزینه جدید صرافی متصل به کشوی پرداخت‌کننده
 */
export async function addExpense(payload: {
  date: string;
  title: string;
  category: string;
  currency: "AUD" | "IRT";
  amount: number;
  exchange_rate?: number | null;
  payer_account_id: string;
  status: "paid" | "pending";
  notes?: string;
}): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();

  if (!payload.title.trim()) return { error: "عنوان هزینه الزامی است." };
  if (!payload.payer_account_id) return { error: "انتخاب کشوی پرداخت‌کننده الزامی است." };
  if (payload.amount <= 0) return { error: "مبلغ هزینه باید بیشتر از صفر باشد." };

  const db = makeServiceRoleClient();
  const { error } = await db.from("expenses").insert([
    {
      date: payload.date,
      title: payload.title.trim(),
      category: payload.category,
      currency: payload.currency,
      amount: payload.amount,
      exchange_rate: payload.currency === "AUD" ? payload.exchange_rate : null,
      payer_account_id: payload.payer_account_id,
      status: payload.status,
      notes: payload.notes?.trim() || null,
      created_by: admin.id,
    },
  ]);

  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "EXPENSE_ADDED",
    targetType: "expenses",
    newValue: payload,
  }).catch(() => {});

  return { success: true };
}

/**
 * ویرایش کامل هزینه
 */
export async function updateExpense(payload: {
  id: string;
  date: string;
  title: string;
  category: string;
  currency: "AUD" | "IRT";
  amount: number;
  exchange_rate?: number | null;
  payer_account_id: string;
  status: "paid" | "pending";
  notes?: string;
}): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();

  if (!payload.id) return { error: "شناسه هزینه الزامی است." };
  if (!payload.date) return { error: "تاریخ الزامی است." };
  if (!payload.title.trim()) return { error: "عنوان هزینه الزامی است." };
  if (!payload.payer_account_id) return { error: "انتخاب کشوی پرداخت‌کننده الزامی است." };
  if (payload.amount <= 0) return { error: "مبلغ هزینه باید بیشتر از صفر باشد." };
  if (payload.currency === "AUD" && (!payload.exchange_rate || payload.exchange_rate <= 0)) {
    return { error: "نرخ تبدیل برای ارز AUD الزامی است." };
  }

  const db = makeServiceRoleClient();
  const { data: before } = await db
    .from("expenses")
    .select("date, title, category, currency, amount, exchange_rate, payer_account_id, status, notes")
    .eq("id", payload.id)
    .single();

  const { error } = await db
    .from("expenses")
    .update({
      date: payload.date,
      title: payload.title.trim(),
      category: payload.category,
      currency: payload.currency,
      amount: payload.amount,
      exchange_rate: payload.currency === "AUD" ? payload.exchange_rate : null,
      payer_account_id: payload.payer_account_id,
      status: payload.status,
      notes: payload.notes?.trim() || null,
    })
    .eq("id", payload.id);

  if (error) return { error: error.message.includes("BANK_FEE_MANAGED_EXPENSE")
    ? "این هزینه را از بخش کارمزد انتقال‌های بانکی ویرایش کنید." : error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "EXPENSE_UPDATED",
    targetType: "expenses",
    targetId: payload.id,
    oldValue: before,
    newValue: payload,
  }).catch(() => {});

  return { success: true };
}

/**
 * حذف هزینه
 */
export async function deleteExpense(id: string): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  if (!id) return { error: "شناسه الزامی است." };

  const db = makeServiceRoleClient();
  const { data: before } = await db.from("expenses").select("title, amount, currency").eq("id", id).single();
  const { error } = await db.from("expenses").delete().eq("id", id);
  if (error) return { error: error.message.includes("BANK_FEE_MANAGED_EXPENSE")
    ? "برای اصلاح یا صفر کردن این هزینه، از بخش کارمزد انتقال‌های بانکی استفاده کنید." : error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "EXPENSE_DELETED",
    targetType: "expenses",
    targetId: id,
    oldValue: before,
  }).catch(() => {});

  return { success: true };
}

/**
 * حذف وام مالک
 */
export async function deleteOwnerLoan(id: string): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  if (!id) return { error: "شناسه الزامی است." };

  const db = makeServiceRoleClient();
  const { data: before } = await db.from("owner_loans").select("amount, currency, loan_type").eq("id", id).single();
  const { error } = await db.from("owner_loans").delete().eq("id", id);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "OWNER_LOAN_DELETED",
    targetType: "owner_loans",
    targetId: id,
    oldValue: before,
  }).catch(() => {});

  return { success: true };
}

// ── Recurring Expenses ──────────────────────────────────────────────────────

/**
 * محاسبه تاریخ سررسید بعدی بر اساس فرکانس
 */
function advanceDueDate(from: string, frequency: "weekly" | "fortnightly" | "monthly" | "quarterly"): string {
  const d = new Date(from);
  switch (frequency) {
    case "weekly":      d.setDate(d.getDate() + 7);   break;
    case "fortnightly": d.setDate(d.getDate() + 14);  break;
    case "monthly":     d.setMonth(d.getMonth() + 1); break;
    case "quarterly":   d.setMonth(d.getMonth() + 3); break;
  }
  return d.toISOString().slice(0, 10);
}

/**
 * ثبت قالب هزینه دوره‌ای جدید
 */
export async function addRecurringExpense(payload: {
  title: string;
  category: string;
  currency: "AUD" | "IRT";
  amount: number;
  exchange_rate?: number | null;
  payer_account_id: string;
  frequency: "weekly" | "fortnightly" | "monthly" | "quarterly";
  start_date: string;
  notes?: string;
}): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();

  if (!payload.title.trim()) return { error: "عنوان هزینه الزامی است." };
  if (!payload.payer_account_id) return { error: "انتخاب کشوی پرداخت‌کننده الزامی است." };
  if (payload.amount <= 0) return { error: "مبلغ هزینه باید بیشتر از صفر باشد." };
  if (!payload.start_date) return { error: "تاریخ شروع الزامی است." };

  const db = makeServiceRoleClient();
  const { error } = await db.from("recurring_expenses").insert([
    {
      title:            payload.title.trim(),
      category:         payload.category,
      currency:         payload.currency,
      amount:           payload.amount,
      exchange_rate:    payload.currency === "AUD" ? payload.exchange_rate : null,
      payer_account_id: payload.payer_account_id,
      frequency:        payload.frequency,
      start_date:       payload.start_date,
      next_due_date:    payload.start_date,
      is_active:        true,
      notes:            payload.notes?.trim() || null,
      created_by:       admin.id,
    },
  ]);

  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "RECURRING_EXPENSE_ADDED",
    targetType: "recurring_expenses",
    newValue: payload,
  }).catch(() => {});

  return { success: true };
}

/**
 * حذف قالب هزینه دوره‌ای
 */
export async function deleteRecurringExpense(id: string): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  if (!id) return { error: "شناسه الزامی است." };

  const db = makeServiceRoleClient();
  const { data: before } = await db.from("recurring_expenses").select("title, amount, currency").eq("id", id).single();
  const { error } = await db.from("recurring_expenses").delete().eq("id", id);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "RECURRING_EXPENSE_DELETED",
    targetType: "recurring_expenses",
    targetId: id,
    oldValue: before,
  }).catch(() => {});

  return { success: true };
}

/**
 * فعال / غیرفعال کردن یک قالب هزینه دوره‌ای
 */
export async function toggleRecurringExpense(id: string, isActive: boolean): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  if (!id) return { error: "شناسه الزامی است." };

  const db = makeServiceRoleClient();
  const { error } = await db.from("recurring_expenses").update({ is_active: isActive }).eq("id", id);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: isActive ? "RECURRING_EXPENSE_ACTIVATED" : "RECURRING_EXPENSE_PAUSED",
    targetType: "recurring_expenses",
    targetId: id,
  }).catch(() => {});

  return { success: true };
}

/**
 * ثبت یک دوره از هزینه دوره‌ای به عنوان هزینه واقعی در جدول expenses
 * و پیشروی next_due_date به دوره بعدی
 */
export async function postRecurringExpense(
  id: string,
  postDate: string,
  exchangeRate?: number | null,
  amountOverride?: number | null,
): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  if (!id) return { error: "شناسه الزامی است." };
  if (amountOverride != null && (!Number.isFinite(amountOverride) || amountOverride <= 0)) {
    return { error: "مبلغ نامعتبر است." };
  }

  const db = makeServiceRoleClient();
  const { data: template, error: fetchErr } = await db
    .from("recurring_expenses")
    .select("*")
    .eq("id", id)
    .single();

  if (fetchErr || !template) return { error: "قالب هزینه یافت نشد." };

  const effectiveRate = template.currency === "AUD"
    ? (exchangeRate ?? template.exchange_rate)
    : null;

  if (template.currency === "AUD" && (!effectiveRate || effectiveRate <= 0)) {
    return { error: "نرخ تبدیل برای ارز AUD الزامی است." };
  }

  // درج هزینه واقعی
  const { error: insertErr } = await db.from("expenses").insert([
    {
      date:             postDate,
      title:            template.title,
      category:         template.category,
      currency:         template.currency,
      amount:           amountOverride ?? template.amount,
      exchange_rate:    effectiveRate,
      payer_account_id: template.payer_account_id,
      status:           "paid",
      notes:            template.notes,
      created_by:       admin.id,
    },
  ]);

  if (insertErr) return { error: insertErr.message };

  // پیشروی سررسید بعدی
  const nextDue = advanceDueDate(postDate, template.frequency);
  // مبلغ جدید به‌عنوان پیش‌فرض دوره‌های بعد در قالب ذخیره می‌شود
  await db
    .from("recurring_expenses")
    .update({ next_due_date: nextDue, amount: amountOverride ?? template.amount })
    .eq("id", id);

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "RECURRING_EXPENSE_POSTED",
    targetType: "recurring_expenses",
    targetId: id,
    oldValue: { amount: template.amount },
    newValue: { postDate, nextDue, amount: amountOverride ?? template.amount },
  }).catch(() => {});

  return { success: true };
}

/**
 * Retained for older clients; posting now requires an explicit account review.
 */
export async function postMonthlyBankTransferFees(): Promise<{ error: string }> {
  await requireAdmin();
  return { error: "ماه، حساب‌ها و مبلغ واقعی را در بخش کارمزد انتقال‌های بانکی بررسی و ثبت کنید." };
}

/**
 * تعریف و ایجاد یک کشو (حساب بانکی یا مجازی) جدید در سیستم زرمان
 */
export async function addBankAccount(payload: {
  account_name: string;
  currency: "IRT" | "AUD";
  account_type: "bank" | "virtual" | "transit";
  country: "Iran" | "Australia";
}): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();

  if (!payload.account_name.trim()) return { error: "نام حساب الزامی است." };

  const db = makeServiceRoleClient();
  const { error } = await db.from("bank_accounts").insert([
    {
      account_name: payload.account_name.trim(),
      currency:     payload.currency,
      account_type: payload.account_type,
      country:      payload.country,
      is_active:    true,
    },
  ]);

  if (error) return { error: error.message };

  // ثبت در لاگ سیستم
  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "BANK_ACCOUNT_CREATED",
    targetType: "bank_accounts",
    newValue: payload,
  }).catch(() => {});

  return { success: true };
}

/**
 * ویرایش کشو/حساب بانکی
 */
export async function updateBankAccount(payload: {
  id: string;
  account_name: string;
  currency: "IRT" | "AUD";
  account_type: "bank" | "virtual" | "transit";
  country: "Iran" | "Australia";
}): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();

  if (!payload.id) return { error: "شناسه الزامی است." };
  if (!payload.account_name.trim()) return { error: "نام حساب الزامی است." };

  const db = makeServiceRoleClient();
  const { data: before } = await db
    .from("bank_accounts")
    .select("account_name, currency, account_type, country")
    .eq("id", payload.id)
    .single();

  const { error } = await db
    .from("bank_accounts")
    .update({
      account_name: payload.account_name.trim(),
      currency: payload.currency,
      account_type: payload.account_type,
      country: payload.country,
    })
    .eq("id", payload.id);

  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "BANK_ACCOUNT_UPDATED",
    targetType: "bank_accounts",
    targetId: payload.id,
    oldValue: before,
    newValue: payload,
  }).catch(() => {});

  return { success: true };
}

/**
 * بستن یک کشو/حساب بانکی: فقط وقتی موجودی دفتری آن صفر باشد قابل انجام است
 * تا موجودی باقی‌مانده به‌طور پنهانی از دید و امکان تطبیق حذف نشود.
 */
export async function closeBankAccount(id: string): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  if (!id) return { error: "شناسه الزامی است." };

  const db = makeServiceRoleClient();
  const { data: account, error: accountError } = await db
    .from("bank_accounts")
    .select("id, account_name, is_active")
    .eq("id", id)
    .maybeSingle();
  if (accountError) return { error: accountError.message };
  if (!account) return { error: "حساب یافت نشد." };
  if (!account.is_active) return { error: "این حساب از قبل بسته شده است." };

  const today = new Date().toISOString().slice(0, 10);
  const [ledgerRes, expenseRes, loanRes, rateRes, accountsRes] = await Promise.all([
    readAllFinancialRows((from, to) => db.from("ledger").select("*").order("id").range(from, to)),
    readAllFinancialRows((from, to) => db.from("expenses").select("*").order("id").range(from, to)),
    readAllFinancialRows((from, to) => db.from("owner_loans").select("*").order("id").range(from, to)),
    db.from("rates_history").select("buy_aud").order("date", { ascending: false }).limit(1).maybeSingle(),
    readAllFinancialRows((from, to) => db.from("bank_accounts").select("id, account_name, currency, account_type").order("id").range(from, to)),
  ]);

  if ([ledgerRes, expenseRes, loanRes, rateRes, accountsRes].some(result => result.error)) {
    return { error: "اطلاعات مالی کامل دریافت نشد؛ بستن حساب با موجودی ناقص متوقف شد." };
  }

  const accountsMeta: AccountMeta[] = (accountsRes.data ?? []).map((a: any) => ({
    id: String(a.id),
    name: String(a.account_name),
    currency: a.currency as "AUD" | "IRT",
    type: a.account_type as "bank" | "virtual" | "transit",
  }));

  const ledgerRows: LedgerRowInput[] = (ledgerRes.data ?? []).map((r: any) => ({
    id: String(r.id),
    type: r.type as string,
    entry_type: r.entry_type as string | null,
    amount_aud: Number(r.amount_aud ?? 0),
    amount_toman: Number(r.amount_toman ?? 0),
    exchange_rate: Number(r.exchange_rate ?? 0),
    fee_aud: Number(r.fee_aud ?? 0),
    date_gregorian: r.date_gregorian as string,
    payer_account_id: r.payer_account_id as string | null,
    receiver_account_id: r.receiver_account_id as string | null,
    created_at: r.created_at as string,
    request_fee_entry_id: r.request_fee_entry_id as string | null,
  }));

  const expenseInputs: ExpenseRowInput[] = (expenseRes.data ?? []).map((r: any) => ({
    id: String(r.id),
    currency: r.currency as "AUD" | "IRT",
    amount: Number(r.amount),
    exchange_rate: r.exchange_rate != null ? Number(r.exchange_rate) : null,
    status: r.status as "paid" | "pending",
    date: r.date as string,
    created_at: r.created_at as string,
    category: r.category as string,
    payer_account_id: r.payer_account_id as string | null,
  }));

  const loanInputs: OwnerLoanRowInput[] = (loanRes.data ?? []).map(ownerFundingInput);

  const currentBuyRate = Number(rateRes.data?.buy_aud ?? 0);
  const balances = calcAccountBalancesAsOf(ledgerRows, expenseInputs, loanInputs, accountsMeta, today, currentBuyRate);
  const balance = balances[id] ?? 0;

  if (Math.abs(balance) >= 0.01) {
    return { error: `موجودی این حساب صفر نیست (${balance.toLocaleString("en-AU")}). ابتدا از بخش «تطبیق حساب‌ها» موجودی را صفر کنید.` };
  }

  const { error } = await db.from("bank_accounts").update({ is_active: false }).eq("id", id);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "BANK_ACCOUNT_CLOSED",
    targetType: "bank_accounts",
    targetId: id,
    oldValue: { is_active: true },
    newValue: { is_active: false },
  }).catch(() => {});

  return { success: true };
}

/**
 * بازگشایی یک کشو/حساب بانکی که قبلاً بسته شده بود
 */
export async function reopenBankAccount(id: string): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  if (!id) return { error: "شناسه الزامی است." };

  const db = makeServiceRoleClient();
  const { error } = await db.from("bank_accounts").update({ is_active: true }).eq("id", id);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "BANK_ACCOUNT_REOPENED",
    targetType: "bank_accounts",
    targetId: id,
    oldValue: { is_active: false },
    newValue: { is_active: true },
  }).catch(() => {});

  return { success: true };
}

// ── Reconciliation audit ────────────────────────────────────────────────

/**
 * محاسبه موجودی دفتری تمام کشوها در یک تاریخ مشخص (برای تطبیق پایان دوره)
 */
export async function getComputedBalancesAsOf(
  asOfDate: string
): Promise<{ balances: Record<string, number> } | { error: string }> {
  await requireAdmin();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) return { error: "تاریخ نامعتبر است." };

  const db = makeServiceRoleClient();
  const [ledgerRes, expenseRes, loanRes, rateRes, accountsRes] = await Promise.all([
    readAllFinancialRows((from, to) => db.from("ledger").select("*").lte("date_gregorian", asOfDate)
      .order("date_gregorian", { ascending: true }).order("created_at", { ascending: true }).order("id").range(from, to)),
    readAllFinancialRows((from, to) => db.from("expenses").select("*").lte("date", asOfDate).order("id").range(from, to)),
    readAllFinancialRows((from, to) => db.from("owner_loans").select("*").lte("date", asOfDate).order("id").range(from, to)),
    db.from("rates_history").select("buy_aud").order("date", { ascending: false }).limit(1).maybeSingle(),
    readAllFinancialRows((from, to) => db.from("bank_accounts").select("id, account_name, currency, account_type").order("id").range(from, to)),
  ]);

  if ([ledgerRes, expenseRes, loanRes, rateRes, accountsRes].some(result => result.error)) {
    return { error: "اطلاعات مالی کامل دریافت نشد؛ محاسبه موجودی با داده ناقص متوقف شد." };
  }

  const accountsMeta: AccountMeta[] = (accountsRes.data ?? []).map((a: any) => ({
    id: String(a.id),
    name: String(a.account_name),
    currency: a.currency as "AUD" | "IRT",
    type: a.account_type as "bank" | "virtual" | "transit",
  }));

  const ledgerRows: LedgerRowInput[] = (ledgerRes.data ?? []).map((r: any) => ({
    id: String(r.id),
    type: r.type as string,
    entry_type: r.entry_type as string | null,
    amount_aud: Number(r.amount_aud ?? 0),
    amount_toman: Number(r.amount_toman ?? 0),
    exchange_rate: Number(r.exchange_rate ?? 0),
    fee_aud: Number(r.fee_aud ?? 0),
    date_gregorian: r.date_gregorian as string,
    payer_account_id: r.payer_account_id as string | null,
    receiver_account_id: r.receiver_account_id as string | null,
    created_at: r.created_at as string,
    request_fee_entry_id: r.request_fee_entry_id as string | null,
  }));

  const expenseInputs: ExpenseRowInput[] = (expenseRes.data ?? []).map((r: any) => ({
    id: String(r.id),
    currency: r.currency as "AUD" | "IRT",
    amount: Number(r.amount),
    exchange_rate: r.exchange_rate != null ? Number(r.exchange_rate) : null,
    status: r.status as "paid" | "pending",
    date: r.date as string,
    created_at: r.created_at as string,
    category: r.category as string,
    payer_account_id: r.payer_account_id as string | null,
  }));

  const loanInputs: OwnerLoanRowInput[] = (loanRes.data ?? []).map(ownerFundingInput);

  const currentBuyRate = Number(rateRes.data?.buy_aud ?? 0);
  const balances = calcAccountBalancesAsOf(ledgerRows, expenseInputs, loanInputs, accountsMeta, asOfDate, currentBuyRate);
  return { balances };
}

/**
 * ثبت یک رکورد تطبیق برای یک حساب: مقایسه موجودی دفتری با موجودی واقعی بانک
 */
export async function saveAccountReconciliation(payload: {
  account_id: string;
  as_of_date: string;
  computed_balance: number;
  actual_balance: number;
  notes?: string;
}): Promise<{ success: true; status: string } | { error: string }> {
  const admin = await requireAdmin();

  if (!payload.account_id) return { error: "انتخاب حساب الزامی است." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.as_of_date)) return { error: "تاریخ تطبیق نامعتبر است." };
  if (!Number.isFinite(payload.actual_balance)) return { error: "موجودی واقعی نامعتبر است." };
  if (!Number.isFinite(payload.computed_balance)) return { error: "موجودی محاسبه‌شده نامعتبر است." };

  const db = makeServiceRoleClient();
  const { data: account, error: accountError } = await db
    .from("bank_accounts")
    .select("id, currency, account_type")
    .eq("id", payload.account_id)
    .maybeSingle();
  if (accountError) return { error: accountError.message };
  if (!account) return { error: "حساب یافت نشد." };

  const discrepancy = Math.round((payload.actual_balance - payload.computed_balance) * 100) / 100;
  const status = Math.abs(discrepancy) < 0.01 ? "matched" : "discrepancy";
  const period = payload.as_of_date.slice(0, 7);

  const { data: inserted, error } = await db.from("account_reconciliations").insert([{
    account_id: payload.account_id,
    period,
    as_of_date: payload.as_of_date,
    currency: account.currency,
    computed_balance: payload.computed_balance,
    actual_balance: payload.actual_balance,
    status,
    notes: payload.notes?.trim() || null,
    reconciled_by: admin.id,
    reconciled_by_email: admin.email ?? "",
  }]).select("id").single();

  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "ACCOUNT_RECONCILIATION_SAVED",
    targetType: "account_reconciliations",
    targetId: inserted?.id ? String(inserted.id) : null,
    newValue: { ...payload, discrepancy, status },
  }).catch(() => {});

  return { success: true, status };
}

/**
 * ثبت سند اصلاحی در دفتر کل تا موجودی دفتری برابر با موجودی واقعی بانک شود
 */
export async function postReconciliationAdjustment(
  reconciliationId: string
): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  if (!reconciliationId) return { error: "شناسه الزامی است." };

  const db = makeServiceRoleClient();
  const { data: rec, error: recError } = await db
    .from("account_reconciliations")
    .select("*")
    .eq("id", reconciliationId)
    .maybeSingle();
  if (recError) return { error: recError.message };
  if (!rec) return { error: "رکورد تطبیق یافت نشد." };
  if (rec.status !== "discrepancy") return { error: "فقط رکوردهای دارای مغایرت قابل اصلاح هستند." };

  const gap = Number(rec.discrepancy ?? (rec.actual_balance - rec.computed_balance));
  if (!Number.isFinite(gap) || gap === 0) return { error: "مغایرتی برای اصلاح وجود ندارد." };

  const amount = Math.abs(Math.round(gap * 100) / 100);
  const isCredit = gap > 0; // موجودی بانک بیشتر از دفتر است → باید به حساب اعتبار داده شود

  const { data: rateRow } = await db
    .from("rates_history")
    .select("buy_aud")
    .order("date", { ascending: false })
    .limit(1)
    .maybeSingle();
  const exchangeRate = Number(rateRow?.buy_aud ?? 0);

  const { data: ledgerRow, error: ledgerError } = await db.from("ledger").insert([{
    transaction_id: null,
    date_gregorian: rec.as_of_date,
    date_jalali: toJalaliStr(new Date(`${rec.as_of_date}T00:00:00.000Z`)),
    type: "buy_aud",
    entry_type: "adjustment",
    exchange_rate: exchangeRate,
    amount_aud: rec.currency === "AUD" ? amount : 0,
    amount_toman: rec.currency === "IRT" ? amount : 0,
    sender: "",
    recipient: "",
    fee_aud: 0,
    payer_account_id: isCredit ? null : rec.account_id,
    receiver_account_id: isCredit ? rec.account_id : null,
    notes: `تطبیق حساب ${rec.period} — ${rec.notes?.trim() || "اصلاح مغایرت با موجودی واقعی بانک"}`,
    created_by: admin.id,
  }]).select("id").single();

  if (ledgerError) return { error: ledgerError.message };

  const { error: updateError } = await db.from("account_reconciliations")
    .update({ status: "adjusted", adjustment_ledger_id: ledgerRow.id })
    .eq("id", reconciliationId);
  if (updateError) return { error: updateError.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "ACCOUNT_RECONCILIATION_ADJUSTED",
    targetType: "account_reconciliations",
    targetId: reconciliationId,
    newValue: { ledgerId: ledgerRow.id, amount, isCredit },
  }).catch(() => {});

  return { success: true };
}

/**
 * حذف یک رکورد تطبیق (سند اصلاحی مرتبط، در صورت وجود، حذف نمی‌شود)
 */
export async function deleteAccountReconciliation(id: string): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  if (!id) return { error: "شناسه الزامی است." };

  const db = makeServiceRoleClient();
  const { data: before } = await db.from("account_reconciliations").select("*").eq("id", id).maybeSingle();
  const { error } = await db.from("account_reconciliations").delete().eq("id", id);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "ACCOUNT_RECONCILIATION_DELETED",
    targetType: "account_reconciliations",
    targetId: id,
    oldValue: before,
  }).catch(() => {});

  return { success: true };
}
