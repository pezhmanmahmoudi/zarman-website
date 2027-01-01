/* eslint-disable @typescript-eslint/no-require-imports -- Offline accounting regression tests. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
const modules = new Map();
function compile(file) {
  if (modules.has(file)) return modules.get(file);
  const js = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const compiled = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${js}\n})`, { filename: file })(
    id => id.startsWith("@/") ? compile(`${id.slice(2)}.ts`) : require(id), compiled, compiled.exports,
  );
  modules.set(file, compiled.exports);
  return compiled.exports;
}
const {
  buildProfitStatement, buildProfitTrend, canCloseMonth, dateRangePeriod, monthCloseOrder, monthEnd, profitPeriodRange, profitTrendRateDates,
  tradedBuyRateOn, valuationRate,
} = compile("lib/profit-statement.ts");
const { calcAccountingSnapshot } = compile("lib/accounting-engine.ts");
const accounts = [
  { id: "aud", name: "AUD cash", currency: "AUD", type: "bank" },
  { id: "irt", name: "IRT cash", currency: "IRT", type: "bank" },
];
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.000001, `${actual} != ${expected}`);
const capital = { id: "capital", currency: "AUD", amount: 1000, exchange_rate: 100, loan_type: "injection", funding_type: "equity", account_id: "aud", date: "2026-01-02" };
const withdrawal = { ...capital, id: "out", amount: 50, exchange_rate: 150, loan_type: "repayment", date: "2026-02-20" };
const sell = (id, date, aud, rate) => ({ id, type: "sell_aud", entry_type: "trade", amount_aud: aud, amount_toman: aud * rate, exchange_rate: rate, fee_aud: 0,
  date_gregorian: date, payer_account_id: "aud", receiver_account_id: "irt" });
const expense = { id: "exp", currency: "IRT", amount: 3000, exchange_rate: null, status: "paid", date: "2026-02-10", category: "rent", payer_account_id: "irt" };
const adjustment = { id: "adj", type: "buy_aud", entry_type: "adjustment", amount_aud: 10, amount_toman: 0, exchange_rate: 150, fee_aud: 0,
  date_gregorian: "2026-02-15", payer_account_id: null, receiver_account_id: "aud", date_jalali: "1404/11/26", notes: "تطبیق حساب" };
const ledgerRows = [sell("jan", "2026-01-20", 100, 120), sell("feb", "2026-02-12", 200, 150), adjustment];
// The rate each day is valued at: 120 in January, 150 from February.
const dayRate = date => date < "2026-02-01" ? 120 : 150;
const base = { firstDate: "2026-01-02", today: "2026-03-15", ledgerRows, expenses: [expense], ownerLoans: [capital, withdrawal], accounts, serviceFeeIncomeIRT: 0, pendingServiceFeeLiabilityIRT: 0, referenceRate: dayRate };
const build = (period, closingRate, openingRate = 0) => buildProfitStatement({ ...base, range: profitPeriodRange(period, base.firstDate, base.today), closingRate, openingRate });
const engine = (date, rate) => calcAccountingSnapshot(
  ledgerRows.filter(row => row.date_gregorian <= date), [expense].filter(row => row.date <= date),
  [capital, withdrawal].filter(row => row.date <= date), accounts, rate);

function assertStatementAdds(st) {
  const i = st.income;
  near(i.revenue.margin + i.revenue.fees + i.revenue.services, i.revenue.total);
  near(i.revenue.total - i.directCosts, i.grossProfit);
  near(i.grossProfit - i.expenses.total, i.operatingProfit);
  near(i.operatingProfit + i.adjustments + i.revaluation.total, st.net.aud);
  near(i.revaluation.opening + i.revaluation.movements + i.revaluation.other, i.revaluation.total);
  near(i.expenses.categories.reduce((sum, line) => sum + line.aud, 0), i.expenses.total);
  near(i.transactions.reduce((sum, row) => sum + row.revenueAUD, 0), i.revenue.margin + i.revenue.fees);
  near(st.paper.aud, i.revaluation.total);
  for (const unit of ["aud", "irt"]) near(st.realized[unit] + st.paper[unit], st.net[unit]);
  near(st.checks.splitDifferenceAUD, 0);
  near(st.net.aud - st.owner.withdrawn.aud + st.owner.contributed.aud + st.owner.openingNetAssets.aud, st.owner.closingNetAssets.aud);
}

test("the whole-history statement matches the accounting snapshot and adds up in both currencies", () => {
  const st = build("all", 160);
  const snapshot = engine("9999-12-31", 160);
  assertStatementAdds(st);
  near(st.net.aud, snapshot.netProfitAUD);
  near(st.net.irt, snapshot.netProfitAUD * 160);
  near(st.owner.closingNetAssets.aud, snapshot.netAssetsAUD);
  near(st.owner.retained.aud, snapshot.retainedProfitAUD);
  // Both sells were at the rate of their day, so they earned nothing; the rent is
  // valued at the rate of the day it was paid.
  near(st.income.revenue.total, 0);
  near(st.income.expenses.total, 3000 / 150);
  near(st.income.adjustments, 10);
  near(st.income.operatingProfit, -3000 / 150);
  near(st.realized.aud, 10 - 3000 / 150);
  // 39,000 toman is left; each movement is revalued from its day's rate to 160.
  assert.deepEqual(st.heldToman, { irt: 39000, valueAUD: 39000 / 160, costAUD: 9000 / 120 + 200 });
  near(st.paper.aud, 39000 / 160 - (12000 / 120 + 30000 / 150 - 3000 / 150));
  near(st.income.revaluation.other, 0);
  near(st.checks.balancesDifferenceAUD, 0);
  near(st.checks.stockDifferenceAUD, 0);
});

test("a month is the movement between two period-end snapshots at their own rates", () => {
  const st = build("2026-02", 160, 130);
  const opening = engine("2026-01-31", 130);
  const closing = engine("2026-02-28", 160);
  assertStatementAdds(st);
  near(st.net.aud, closing.netProfitAUD - opening.netProfitAUD);
  // The 12,000 toman held at the start moves from 130 to 160; February's toman from 150 to 160.
  near(st.income.revaluation.opening, 12000 / 160 - 12000 / 130);
  near(st.income.revaluation.movements, 27000 / 160 - 27000 / 150);
  near(st.income.revaluation.other, 0);
  near(st.owner.openingNetAssets.aud, opening.netAssetsAUD);
  near(st.owner.withdrawn.aud, 50);
  near(st.owner.contributed.aud, 0);
  assert.equal(st.expenses.categories.length, 1);
  near(st.expenses.categories[0].irt, 3000);
  near(st.expenses.categories[0].aud, 3000 / 150);
  // The monthly cost table values each cost at the same rate as the statement.
  near(st.expenses.months.find(row => row.month === "2026-02").aud, st.income.expenses.total + st.income.directCosts);
  assert.deepEqual(st.adjustmentRows, [{ id: "adj", date: "2026-02-15", account: "AUD cash", aud: 10, irt: 0, notes: "تطبیق حساب" }]);
  near(build("2026-01", 130, 130).adjustmentRows.length, 0);
});

test("the expense trend stops at the first recorded month and the requested period", () => {
  assert.deepEqual(build("2026-02", 160, 130).expenses.months.map(row => row.month), ["2026-02", "2026-01"]);
  assert.deepEqual(build("all", 160).expenses.months.map(row => row.month), ["2026-03", "2026-02", "2026-01"]);
  near(build("all", 160).expenses.months[1].irt, 3000);
});

test("months outside the recorded history fall back to the whole history", () => {
  for (const period of ["all", "2025-12", "2026-04", "1999-01"]) {
    assert.deepEqual(profitPeriodRange(period, base.firstDate, base.today), { period: "all", from: null, to: "9999-12-31", openingDate: null });
  }
  assert.deepEqual(profitPeriodRange("2026-02", base.firstDate, base.today), { period: "2026-02", from: "2026-02-01", to: "2026-02-28", openingDate: "2026-01-31" });
  assert.deepEqual(profitPeriodRange("2026-01", base.firstDate, base.today), { period: "2026-01", from: "2026-01-01", to: "2026-01-31", openingDate: "2025-12-31" });
});

test("toman holdings make the AUD profit fall when the buy rate rises", () => {
  const st = build("all", 160);
  const higher = engine("9999-12-31", 1160);
  near(st.rateSensitivityAUD, higher.netProfitAUD - st.net.aud);
  assert.ok(st.rateSensitivityAUD < 0);
});

test("the stock check flags dollars that moved without entering trading stock", () => {
  const broken = { ...sell("broken", "2026-02-13", 25, 0), amount_toman: 0, exchange_rate: 0 };
  const st = buildProfitStatement({ ...base, ledgerRows: [...ledgerRows, broken], range: profitPeriodRange("all", base.firstDate, base.today), closingRate: 160, openingRate: 0 });
  near(st.checks.stockDifferenceAUD, 25);
});

test("a statement is unavailable without a valid closing rate", () => {
  assert.equal(build("all", 0), null);
  assert.equal(build("all", Number.NaN), null);
});

test("each trend bar equals that month's statement and the line ends at the whole-history profit", () => {
  const rates = { "2026-01-31": 130, "2026-02-28": 160, "2026-03-15": 170 };
  assert.deepEqual(profitTrendRateDates(base.firstDate, base.today), Object.keys(rates));
  const trend = buildProfitTrend({ ...base, rateAt: date => rates[date] ?? 0 });
  assert.deepEqual(trend.map(p => [p.month, p.partial]), [["2026-01", false], ["2026-02", false], ["2026-03", true]]);
  near(trend[0].netAUD, build("2026-01", 130, 130).net.aud);
  near(trend[1].netAUD, build("2026-02", 160, 130).net.aud);
  near(trend[2].netAUD, build("2026-03", 170, 160).net.aud);
  near(trend.at(-1).cumulativeAUD, build("all", 170).net.aud);
  near(trend.reduce((sum, p) => sum + p.netAUD, 0), trend.at(-1).cumulativeAUD);
  near(trend[1].netAssetsAUD, engine("2026-02-28", 160).netAssetsAUD);
  assert.deepEqual(buildProfitTrend({ ...base, rateAt: () => 0 }), []);
});

test("a free date range is the movement between the day before it starts and its end", () => {
  assert.deepEqual(dateRangePeriod(undefined, ""), { period: "all", from: null, to: "9999-12-31", openingDate: null });
  assert.deepEqual(dateRangePeriod("2026-03-01", "bad"), { period: "range", from: "2026-03-01", to: "9999-12-31", openingDate: "2026-02-28" });
  const range = dateRangePeriod("2026-02-01", "2026-02-28");
  const st = buildProfitStatement({ ...base, range, closingRate: 160, openingRate: 130 });
  const month = build("2026-02", 160, 130);
  assertStatementAdds(st);
  near(st.net.aud, month.net.aud);
  near(st.income.expenses.total, month.income.expenses.total);
  near(st.income.revaluation.total, month.income.revaluation.total);
  assert.equal(st.periodLabel, "February 2026", "a range that is exactly one month is named as that month");
  assert.equal(buildProfitStatement({ ...base, range: dateRangePeriod("2026-02-05", "2026-02-20"), closingRate: 160, openingRate: 130 }).periodLabel, "2026-02-05 to 2026-02-20");
  assert.deepEqual(st.expenses.months.map(row => row.month), ["2026-02", "2026-01"]);
  assert.equal(buildProfitStatement({ ...base, range: dateRangePeriod("2026-02-10"), closingRate: 160, openingRate: 130 }).periodLabel, "From 2026-02-10");
});

const buy = (id, date, aud, rate, extra = {}) => ({ id, type: "buy_aud", entry_type: "trade", amount_aud: aud, amount_toman: aud * rate, exchange_rate: rate,
  fee_aud: 0, date_gregorian: date, payer_account_id: "irt", receiver_account_id: "aud", ...extra });

test("a day's buy rate is the volume-weighted rate of the AUD bought that day", () => {
  const rows = [
    buy("a", "2026-11-30", 900, 188000), buy("b", "2026-11-30", 100, 178000),
    sell("s", "2026-11-30", 30000, 189500), buy("other-day", "2026-11-29", 500, 150000),
    buy("adj", "2026-11-30", 1000, 100000, { entry_type: "adjustment" }), buy("no-rate", "2026-11-30", 50, 0, { amount_toman: 0 }),
  ];
  near(tradedBuyRateOn(rows, "2026-11-30"), (900 * 188000 + 100 * 178000) / 1000);
  near(tradedBuyRateOn(rows, "2026-11-29"), 150000);
  assert.equal(tradedBuyRateOn(rows, "2026-11-28"), 0);
});

test("an AUD owner loan keeps its dollar value: its toman revaluation never changes the dollar profit", () => {
  const loan = { id: "loan", currency: "AUD", amount: 500, exchange_rate: 100, loan_type: "injection", funding_type: "loan", account_id: "aud", date: "2026-01-05" };
  const withLoan = buildProfitStatement({ ...base, ownerLoans: [capital, withdrawal, loan], range: profitPeriodRange("2026-02", base.firstDate, base.today), closingRate: 160, openingRate: 130 });
  assertStatementAdds(withLoan);
  near(withLoan.net.aud, build("2026-02", 160, 130).net.aud);
  near(withLoan.paper.aud, build("2026-02", 160, 130).paper.aud);
  near(withLoan.realized.aud, build("2026-02", 160, 130).realized.aud);
});

test("the statement reports the rates it was valued at and where they came from", () => {
  const st = buildProfitStatement({
    ...base, range: profitPeriodRange("2026-02", base.firstDate, base.today), closingRate: 160, openingRate: 130,
    closingRateSource: "trades", openingRateSource: "settings",
  });
  assert.equal(st.openingRate, 130);
  assert.deepEqual(st.rateSources, { opening: "settings", closing: "trades" });
  const all = build("all", 160);
  assert.equal(all.openingRate, null);
  assert.deepEqual(all.rateSources, { opening: null, closing: "settings" });
});

test("a past day is valued at its confirmed close, else its purchases; today always at the Settings rate", () => {
  const rows = [buy("a", "2026-11-30", 400, 188000), buy("b", "2026-11-30", 100, 186000), buy("c", "2026-10-31", 100, 180000)];
  const context = { today: "2026-12-04", currentBuyRate: 189000, ledgerRows: rows, closedRates: new Map([["2026-10-31", 181000]]) };
  assert.deepEqual(valuationRate("2026-12-04", context), { rate: 189000, source: "settings" });
  assert.deepEqual(valuationRate("2026-12-31", context), { rate: 189000, source: "settings" }, "the running month ends at today's rate");
  assert.deepEqual(valuationRate("2026-10-31", context), { rate: 181000, source: "closed" }, "a close outranks that day's purchases");
  near(valuationRate("2026-11-30", context).rate, (400 * 188000 + 100 * 186000) / 500);
  assert.equal(valuationRate("2026-11-30", context).source, "trades");
  assert.equal(valuationRate("2026-11-29", context), null, "no close and no purchases: the caller uses the recorded Settings rate");
});

test("a month can be closed only after its last day", () => {
  assert.equal(monthEnd("2026-02"), "2026-02-28");
  assert.equal(monthEnd("2028-02"), "2028-02-29");
  assert.equal(monthEnd("2026-12"), "2026-12-31");
  assert.equal(canCloseMonth("2026-11", "2026-12-01"), true);
  assert.equal(canCloseMonth("2026-11", "2026-11-30"), false);
  assert.equal(canCloseMonth("2026-13", "2027-02-01"), false);
  assert.equal(canCloseMonth("all", "2027-02-01"), false);
});

test("a finished month offers a close, and a closed month reports any change since closing", () => {
  const range = profitPeriodRange("2026-02", base.firstDate, base.today);
  const open = buildProfitStatement({ ...base, range, closingRate: 160, openingRate: 130, closeSuggestion: { rate: 160, source: "trades" }, closedMonths: ["2026-01"] });
  assert.deepEqual(open.monthClose, { status: "open", month: "2026-02", closingDate: "2026-02-28", suggestedRate: 160, suggestedSource: "trades", closeFirst: null });

  const close = { month: "2026-02", closingDate: "2026-02-28", rate: 160, suggestedRate: 158, suggestedSource: "trades",
    netAUD: open.net.aud, realizedAUD: open.realized.aud, paperAUD: open.paper.aud, note: null, closedAt: "2026-03-01T00:00:00Z", closedByEmail: null };
  const closed = buildProfitStatement({ ...base, range, closingRate: 160, openingRate: 130, closingRateSource: "closed", close });
  assert.equal(closed.monthClose.status, "closed");
  near(closed.monthClose.driftAUD, 0);
  assert.equal(closed.monthClose.reopenFirst, null);

  const edited = buildProfitStatement({ ...base, ledgerRows: [...ledgerRows, sell("late", "2026-02-20", 100, 200)], range, closingRate: 160, openingRate: 130, close });
  near(edited.monthClose.driftAUD, edited.net.aud - open.net.aud);
  assert.ok(Math.abs(edited.monthClose.driftAUD) >= 1, "a later entry in a closed month shows as a change");

  const missing = buildProfitStatement({ ...base, range, closingRate: 160, openingRate: 130, closesAvailable: false });
  assert.deepEqual(missing.monthClose, { status: "unavailable", month: "2026-02" });
  assert.equal(build("2026-03", 160, 150).monthClose, null, "the running month cannot be closed");
  assert.equal(build("all", 160).monthClose, null);
});

test("months close oldest first and reopen newest first", () => {
  const first = "2026-01-02";
  const today = "2026-05-10";
  assert.deepEqual(monthCloseOrder("2026-03", [], first, today).closeFirst.month, "2026-01");
  assert.deepEqual(monthCloseOrder("2026-03", ["2026-01"], first, today).closeFirst.month, "2026-02");
  assert.equal(monthCloseOrder("2026-03", ["2026-01", "2026-02"], first, today).closeFirst, null);
  assert.equal(monthCloseOrder("2026-01", [], first, today).closeFirst, null, "the first month closes first");
  assert.equal(monthCloseOrder("2026-02", ["2026-01", "2026-02", "2026-03"], first, today).reopenFirst.month, "2026-03");
  assert.equal(monthCloseOrder("2026-03", ["2026-01", "2026-02", "2026-03"], first, today).reopenFirst, null);
  const range = profitPeriodRange("2026-02", base.firstDate, base.today);
  const blocked = buildProfitStatement({ ...base, range, closingRate: 160, openingRate: 130, closeSuggestion: { rate: 160, source: "trades" } });
  assert.deepEqual(blocked.monthClose.closeFirst, { month: "2026-01", label: blocked.months.find(m => m.value === "2026-01").label });
});

test("dollars held never revalue: once the toman is spent at the rate it was valued at, all profit is operating", () => {
  // Sell 100 dollars at 150 with a 5 dollar fee, then buy dollars back with all of that toman at 140,
  // which is also the rate both days are valued at.
  const out = { ...sell("out", "2026-01-10", 100, 150), fee_aud: 5, amount_toman: 100 * 150 + 5 * 150 };
  const back = buy("back", "2026-01-20", 15750 / 140, 140);
  for (const rate of [100, 160, 250]) {
    const st = buildProfitStatement({ ...base, referenceRate: () => 140, ledgerRows: [out, back], expenses: [], ownerLoans: [capital],
      range: profitPeriodRange("all", base.firstDate, base.today), closingRate: rate, openingRate: 0 });
    assertStatementAdds(st);
    near(st.paper.aud, 0);
    near(st.heldToman.irt, 0);
    // The fee was paid in toman at the customer's rate of 150.
    near(st.income.revenue.fees, 5 * 150 / 140);
    near(st.income.revenue.total, 15750 / 140 - 100);
    near(st.income.transactions.find(row => row.id === "back").revenueAUD, 0);
    near(st.net.aud, st.realized.aud);
  }
});

test("realized profit does not move with the rate; only the toman still held does", () => {
  const low = build("all", 120);
  const high = build("all", 200);
  near(low.realized.aud, high.realized.aud);
  near(high.net.aud - low.net.aud, high.paper.aud - low.paper.aud);
  near(high.paper.aud - low.paper.aud, 39000 / 200 - 39000 / 120);
});

test("toman owed is a short position: the rate move is revaluation, a later sell earns its own margin", () => {
  const short = buy("short", "2026-01-10", 100, 150);
  const cover = sell("cover", "2026-01-20", 100, 160);
  const settings = { ...base, referenceRate: () => 150, expenses: [], ownerLoans: [capital], range: profitPeriodRange("all", base.firstDate, base.today), closingRate: 160, openingRate: 0 };
  const owed = buildProfitStatement({ ...settings, ledgerRows: [short] });
  assertStatementAdds(owed);
  assert.deepEqual(owed.heldToman, { irt: -15000, valueAUD: -15000 / 160, costAUD: -100 });
  near(owed.income.revenue.total, 0);
  near(owed.paper.aud, 100 - 15000 / 160);
  const covered = buildProfitStatement({ ...settings, ledgerRows: [short, cover] });
  assertStatementAdds(covered);
  near(covered.income.revenue.total, 16000 / 150 - 100);
  near(covered.heldToman.irt, 1000);
  near(covered.paper.aud, 1000 / 160 - 1000 / 150);
});

test("the dollar split adds up to net profit with toman funding, loans, unpaid costs and unearned fees", () => {
  const accts = [...accounts, { id: "cc", name: "Customer credit", currency: "AUD", type: "virtual" }];
  const rows = [
    { ...sell("s1", "2026-01-20", 100, 120), fee_aud: 5, amount_toman: 100 * 120 + 5 * 120 },
    { ...buy("b1", "2026-01-25", 50, 118), fee_aud: 2, amount_toman: 50 * 118 - 2 * 118 },
    sell("s2", "2026-02-12", 200, 150), buy("b2", "2026-02-14", 400, 140),
    adjustment,
    { id: "adj2", type: "sell_aud", entry_type: "adjustment", amount_aud: 0, amount_toman: 7000, exchange_rate: 140, fee_aud: 0,
      date_gregorian: "2026-02-16", payer_account_id: "irt", receiver_account_id: null },
    { id: "tr", type: "transfer", entry_type: "transfer", amount_aud: 20, amount_toman: 0, exchange_rate: 140, fee_aud: 1.5,
      date_gregorian: "2026-02-17", payer_account_id: "aud", receiver_account_id: "cc" },
  ];
  const costs = [expense, { id: "e2", currency: "AUD", amount: 12, exchange_rate: 140, status: "paid", date: "2026-02-11", category: "software", payer_account_id: "aud" },
    { id: "e3", currency: "IRT", amount: 1400, exchange_rate: null, status: "pending", date: "2026-02-18", category: "rent", payer_account_id: null }];
  const funding = [capital, withdrawal,
    { id: "irt-equity", currency: "IRT", amount: 50000, exchange_rate: 125, loan_type: "injection", funding_type: "equity", account_id: "irt", date: "2026-01-03" },
    { id: "aud-loan", currency: "AUD", amount: 300, exchange_rate: 130, loan_type: "injection", funding_type: "loan", account_id: "aud", date: "2026-01-04" }];
  for (const rate of [100, 140, 200]) {
    const snapshot = calcAccountingSnapshot(rows, costs, funding, accts, rate, 0, 500);
    near(snapshot.dollarBookDifferenceAUD, 0);
    const r = snapshot.dollarRealized;
    near(r.trading + r.fees + r.expenses + r.transferFees + r.unpaidExpenses + r.owner + r.adjustments + snapshot.tomanUnrealizedAUD, snapshot.netProfitAUD);
    near(r.transferFees, -1.5);
    near(Object.values(r.expensesByCategory).reduce((sum, value) => sum + value, 0), r.expenses);
    const st = buildProfitStatement({ ...base, ledgerRows: rows, expenses: costs, ownerLoans: funding, accounts: accts, pendingServiceFeeLiabilityIRT: 500,
      range: profitPeriodRange("2026-02", base.firstDate, base.today), closingRate: rate, openingRate: 130 });
    assertStatementAdds(st);
  }
});

test("direct settlement transit rows give the same profit, WAC and bank balances as paying through our accounts", () => {
  // Shaped on the 23-24 Dec 2026 matches: a Toman payer whose AUD payout we made
  // from our bank, AUD payers whose Toman recipients were paid by that Toman payer,
  // and the leftovers moved to or from our own accounts.
  const accts = [...accounts, { id: "dsA", name: "Direct settlement (AUD)", currency: "AUD", type: "transit" },
    { id: "dsI", name: "Direct settlement (IRT)", currency: "IRT", type: "transit" }];
  const row = (id, type, entry, aud, toman, rate, payer, receiver, created) => ({ id, type, entry_type: entry, amount_aud: aud, amount_toman: toman,
    exchange_rate: rate, fee_aud: 0, date_gregorian: "2026-12-23", created_at: `2026-12-23T0${created}:00:00Z`, payer_account_id: payer, receiver_account_id: receiver });
  const opening = { ...capital, amount: 10000, exchange_rate: 180, date: "2026-12-01" };
  const throughSettlement = [
    row("buy1", "buy_aud", "trade", 550, 101200, 184, "dsI", "aud", 1),
    row("sell1", "sell_aud", "trade", 1588.14, 300000, 188.9, "dsA", "dsI", 2),
    row("payout1", "buy_aud", "transfer", 1588.14, 0, 188.9, "aud", "dsA", 2),
    row("deposit1", "buy_aud", "transfer", 0, 198800, 188.9, "dsI", "irt", 2),
    row("buy2", "buy_aud", "trade", 1300, 240500, 185, "dsI", "aud", 3),
    row("buy3", "buy_aud", "trade", 1300, 240500, 185, "dsI", "aud", 4),
    row("payout2", "buy_aud", "transfer", 0, 8500, 185, "irt", "dsI", 4),
    row("sell2", "sell_aud", "trade", 2500, 472500, 189, "dsA", "dsI", 5),
    row("payout3", "buy_aud", "transfer", 2500, 0, 189, "aud", "dsA", 5),
  ];
  const throughOurAccounts = throughSettlement.filter(r => r.entry_type === "trade").map(r => ({ ...r,
    payer_account_id: r.type === "buy_aud" ? "irt" : "aud", receiver_account_id: r.type === "buy_aud" ? "aud" : "irt" }));
  for (const rate of [180, 186, 195]) {
    const a = calcAccountingSnapshot(throughSettlement, [], [opening], accts, rate);
    const b = calcAccountingSnapshot(throughOurAccounts, [], [opening], accts, rate);
    near(a.drawerBalances.dsA.balance, 0);
    near(a.drawerBalances.dsI.balance, 0);
    for (const id of ["aud", "irt"]) near(a.drawerBalances[id].balance, b.drawerBalances[id].balance);
    for (const key of ["audInventory", "wac", "realizedTradingProfit", "realizedFXGainLossIRT", "transferFeesIRT", "netProfitAUD", "totalAssetsAUD", "tomanPositionIRT", "tomanCostAUD"]) {
      near(a[key], b[key]);
    }
    for (const [source, value] of Object.entries(b.dollarRealized)) if (typeof value === "number") near(a.dollarRealized[source], value);
    near(a.dollarRealized.transferFees, 0);
    assert.deepEqual(a.accountingWarnings, b.accountingWarnings);
  }
});

test("a trade whose Toman amount has a digit too many is flagged, real trades are not", () => {
  const { tradeAmountMismatch } = compile("lib/trade-amount-check.ts");
  // ZE43731 (1 Jan 2027): 366.50 AUD + 10 AUD fee at 196,000 was entered as 733,794,000 instead of 73,794,000.
  const typo = tradeAmountMismatch({ aud: 366.5, toman: 733794000, rate: 196000, feeAUD: 10 });
  assert.equal(typo.expectedToman, 73794000);
  assert.equal(tradeAmountMismatch({ aud: 366.5, toman: 73794000, rate: 196000, feeAUD: 10 }), null);
  assert.ok(tradeAmountMismatch({ aud: 366.5, toman: 7379400, rate: 196000, feeAUD: 10 }), "a missing digit is flagged too");
  // The widest real gaps on the live ledger: fee on a tiny transfer, rounding to a round Toman figure.
  assert.equal(tradeAmountMismatch({ aud: 50.38, toman: 9472000, rate: 148000, feeAUD: 10 }), null);
  assert.equal(tradeAmountMismatch({ aud: 2948, toman: 323760000, rate: 120000, feeAUD: 0 }), null);
  assert.equal(tradeAmountMismatch({ aud: 170, toman: 30000000, rate: 173000, feeAUD: 10 }), null);
  // A small payment with fees over 20% is below the 25 AUD floor.
  assert.equal(tradeAmountMismatch({ aud: 40, toman: 60 * 190000, rate: 190000, feeAUD: 0 }), null);
  assert.equal(tradeAmountMismatch({ aud: 100, toman: 0, rate: 190000 }), null);

  const bad = { ...sell("typo", "2026-02-20", 100, 150), amount_toman: 150000, sender: "Test Customer" };
  const st = buildProfitStatement({ ...base, ledgerRows: [...ledgerRows, bad], range: profitPeriodRange("2026-02", base.firstDate, base.today), closingRate: 160, openingRate: 130 });
  assert.equal(st.suspectTrades.length, 1);
  assert.equal(st.suspectTrades[0].id, "typo");
  assert.equal(st.suspectTrades[0].expectedToman, 15000);
  assert.equal(st.suspectTrades[0].sender, "Test Customer");
  near(st.suspectTrades[0].effectAUD, (150000 - 15000) / 160);
  assert.equal(build("2026-02", 160, 130).suspectTrades.length, 0);
  assert.equal(buildProfitStatement({ ...base, ledgerRows: [...ledgerRows, bad], range: profitPeriodRange("2026-01", base.firstDate, base.today), closingRate: 130, openingRate: 100 }).suspectTrades.length, 0);
});

test("an unpaid direct-settlement payout is owed in its own currency from the day the payment was confirmed", () => {
  // Shaped on ZE40702 (Dec 2026): a Toman payer owed 1,500 AUD at 187.91. Their
  // Toman went straight to an AUD payer's recipient and the rest to our account on
  // 26 Dec, but their own trade is only booked when we pay their recipient.
  const { bookSettlementTradesWhenFunded, sydneyDay } = compile("lib/direct-settlement-trades.ts");
  const accts = [...accounts, { id: "dsA", name: "Direct settlement (AUD)", currency: "AUD", type: "transit" },
    { id: "dsI", name: "Direct settlement (IRT)", currency: "IRT", type: "transit" }];
  const row = (id, type, entry, aud, toman, rate, payer, receiver, date, extra = {}) => ({ id, type, entry_type: entry, amount_aud: aud, amount_toman: toman,
    exchange_rate: rate, fee_aud: 0, date_gregorian: date, created_at: `${date}T10:18:30Z`, payer_account_id: payer, receiver_account_id: receiver, ...extra });
  const opening = { ...capital, amount: 10000, exchange_rate: 180, date: "2026-12-01" };
  const funded = [
    row("matched", "buy_aud", "trade", 1000, 183500, 183.5, "dsI", "aud", "2026-12-26"),
    row("toOurs", "buy_aud", "transfer", 0, 98365, 187.91, "dsI", "irt", "2026-12-26"),
  ];
  const completion = [
    row("sellRow", "sell_aud", "trade", 1500, 281865, 187.91, "dsA", "dsI", "2027-01-05", { transaction_id: "tx40702" }),
    row("payout", "buy_aud", "transfer", 1500, 0, 187.91, "aud", "dsA", "2027-01-05"),
  ];
  const owed = [{ transactionId: "tx40702", reference: "ZE40702", fundedAt: "2026-12-26T10:18:20Z", type: "sell_aud", amountAUD: 1500,
    amountToman: 281865, rate: 187.91, feeAUD: 0, collectionAccountId: "dsI", payoutAccountId: "dsA", sender: "Test Customer" }];
  const settings = { firstDate: "2026-12-01", today: "2027-01-10", expenses: [], ownerLoans: [opening], accounts: accts, serviceFeeIncomeIRT: 0, pendingServiceFeeLiabilityIRT: 0 };
  const month = (rows, period, closingRate, openingRate) => buildProfitStatement({ ...settings, ledgerRows: rows,
    range: profitPeriodRange(period, settings.firstDate, settings.today), closingRate, openingRate });

  assert.equal(sydneyDay("2026-12-25T13:30:00Z"), "2026-12-26");
  assert.equal(bookSettlementTradesWhenFunded(funded, []), funded);
  const pending = bookSettlementTradesWhenFunded(funded, owed);
  assert.equal(pending.length, 3);
  const booked = pending.find(r => r.transaction_id === "tx40702");
  assert.equal(booked.date_gregorian, "2026-12-26");
  assert.equal(booked.payer_account_id, "dsA");
  assert.equal(booked.receiver_account_id, "dsI");
  assert.equal(funded.length, 2, "the ledger rows themselves are not changed");
  const dec31 = calcAccountingSnapshot(pending, [], [opening], accts, 192);
  near(dec31.drawerBalances.dsI.balance, 0);
  near(dec31.drawerBalances.dsA.balance, -1500);

  // Before: the 281,865 Toman owed is revalued each day, so December is too high and January takes it back.
  near(month(pending, "2026-12", 192, 180).net.aud - month(funded, "2026-12", 192, 180).net.aud, -(1500 - 281865 / 192));
  near(month(pending, "2027-01", 190, 192).net.aud - month(funded, "2027-01", 190, 192).net.aud, 281865 / 190 - 281865 / 192);

  // Completing the request in January changes nothing: the trade stays on the day
  // the Toman was confirmed and our payout only settles what was owed.
  const completed = bookSettlementTradesWhenFunded([...funded, ...completion], owed);
  assert.equal(completed.length, 4);
  assert.equal(completed.find(r => r.id === "sellRow").date_gregorian, "2026-12-26");
  near(month(completed, "2027-01", 190, 192).net.aud, month(pending, "2027-01", 190, 192).net.aud);
  near(month(completed, "2026-12", 192, 180).net.aud, month(pending, "2026-12", 192, 180).net.aud);
  for (const rate of [185, 195]) near(month(completed, "2027-01", rate, 192).net.aud - month(pending, "2027-01", rate, 192).net.aud, 0);
  assertStatementAdds(month(completed, "2027-01", 190, 192));
  assertStatementAdds(month(pending, "2026-12", 192, 180));
  // Whole history is the same either way once the request is completed.
  near(month(completed, "all", 190).net.aud, month([...funded, ...completion], "all", 190).net.aud);
});

test("a transaction earns its fee plus the spread between the customer's rate and the rate of its day", () => {
  const { transactionRevenue, buildIncomeBreakdown } = compile("lib/income-statement.ts");
  const currencies = new Map(accounts.map(account => [account.id, account.currency]));
  // Shaped on ZE43731 (Jan 2027): 366.50 AUD plus a 10 AUD fee, paid in Toman at 196,000; our rate that day 190,000.
  const toman = { id: "s", type: "sell_aud", entry_type: "trade", amount_aud: 366.5, amount_toman: 376.5 * 196000, exchange_rate: 196000, fee_aud: 10,
    date_gregorian: "2027-01-01", payer_account_id: "aud", receiver_account_id: "irt", sender: "Test Customer" };
  const sold = transactionRevenue(toman, currencies, 190000);
  near(sold.revenueAUD, 376.5 * 196000 / 190000 - 366.5);
  near(sold.feeAUD, 10 * 196000 / 190000);
  near(sold.marginAUD, sold.revenueAUD - sold.feeAUD);
  assert.equal(Math.round(sold.revenueAUD * 100) / 100, 21.89);
  // An AUD payer: 1,010 AUD in, the fee included, and 1,000 AUD worth of Toman out at their rate of 185,000.
  const aud = { id: "b", type: "buy_aud", entry_type: "trade", amount_aud: 1010, amount_toman: 1000 * 185000, exchange_rate: 185000, fee_aud: 10,
    date_gregorian: "2027-01-01", payer_account_id: "irt", receiver_account_id: "aud", sender: "test customer" };
  const bought = transactionRevenue(aud, currencies, 186000);
  near(bought.revenueAUD, 1010 - 185000000 / 186000);
  near(bought.feeAUD, 10);
  // Only completed exchanges earn revenue; adjustments and transfers do not.
  assert.equal(transactionRevenue({ ...aud, entry_type: "adjustment" }, currencies, 186000), null);
  assert.equal(transactionRevenue({ ...aud, type: "transfer" }, currencies, 186000), null);

  const income = buildIncomeBreakdown({ rows: [toman, aud], expenses: [], ownerLoans: [], accounts, inPeriod: () => true,
    referenceRate: date => date === "2027-01-01" ? 190000 : 0, closingRate: 190000, openingRate: null, openingTomanIRT: 0,
    netAUD: 1010 - 366.5 + (376.5 * 196000 - 185000000) / 190000 });
  near(income.revenue.total, income.net);
  near(income.revaluation.total, 0);
  assert.equal(income.kpis.transactions, 2);
  assert.equal(income.kpis.customers, 1, "customers are counted once whatever the letter case");
  near(income.kpis.volumeAUD, 1376.5);
  near(income.kpis.takeRatePct, income.revenue.total / 1376.5 * 100);
  assert.equal(income.byDirection.sell.count, 1);
  assert.equal(income.byDirection.buy.count, 1);
});
