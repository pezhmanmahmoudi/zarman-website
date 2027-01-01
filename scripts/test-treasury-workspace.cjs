/* eslint-disable @typescript-eslint/no-require-imports -- Offline server-component rendering harness. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const ts = require("typescript");
const postcss = require("postcss");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const root = path.resolve(__dirname, "..");

function compile(file, mocks = {}) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  const compiled = { exports: {} };
  const localRequire = id => {
    if (id in mocks) return mocks[id];
    if (id.endsWith(".module.css")) {
      const cssPath = id.startsWith("@/") ? path.join(root, id.slice(2)) : path.resolve(root, path.dirname(file), id);
      const css = fs.readFileSync(cssPath, "utf8");
      const classes = {};
      postcss.parse(css).walkRules(rule => {
        for (const match of rule.selector.matchAll(/\.([a-zA-Z_][\w-]*)/g)) classes[match[1]] = match[1];
      });
      return { __esModule: true, default: new Proxy(classes, { get: (target, key) => {
        if (typeof key !== "string" || key in target) return target[key];
        throw new Error(`Missing CSS class ${id}: ${key}`);
      } }) };
    }
    if (id === "next/link") return { __esModule: true, default: props => {
      const linkProps = { ...props };
      delete linkProps.prefetch;
      return React.createElement("a", linkProps);
    } };
    if (id === "next/navigation") return { useRouter: () => ({ push() {}, refresh() {} }) };
    if (id === "next/dynamic") return { __esModule: true, default: () => function DynamicChart() { return React.createElement("div", { "data-chart": "lazy" }); } };
    if (id.startsWith("@/lib/")) return compile(`${id.slice(2)}.ts`, mocks);
    if (id.startsWith("@/") || id.startsWith(".")) {
      const base = id.startsWith("@/") ? path.join(root, id.slice(2)) : path.resolve(root, path.dirname(file), id);
      const canonical = "@/" + path.relative(root, base).replaceAll("\\", "/");
      if (canonical in mocks) return mocks[canonical];
      const dependency = [base + ".tsx", base + ".ts"].find(candidate => fs.existsSync(candidate));
      if (dependency) return compile(path.relative(root, dependency), mocks);
    }
    return require(id);
  };
  vm.runInThisContext(`(function(require,module,exports){${js}\n})`, { filename: file })(localRequire, compiled, compiled.exports);
  return compiled.exports;
}

const navigation = compile("lib/treasury-navigation.ts");
const snapshot = {
  accounting: { operatingProfit: 100, ownerLoanBalanceIRT: 300, netBusinessValueIRT: 200, drawerBalances: {} },
  treasury: { audInventory: 500, totalIranLiquidityIRT: 10000 },
  strategy: {
    alerts: [], accountingWarnings: [], criticalAlertCount: 0,
    healthScore: { score: 72 }, recommendation: { titleFA: "وضعیت خزانه" },
  },
  bankAccounts: [], allBankAccounts: [], expenses: [], recurringExpenses: [], ownerLoans: [], reconciliations: [], settings: {},
};
const paneNames = ["AlertsSection", "StrategyCenter", "MarketInventory", "LiquidityAccounts", "ReconciliationGrid", "ReconciliationAudit", "ExposureSection", "ProfitabilitySection", "BankAccountManager", "BankTransferFees", "ExpenseForm", "RecurringExpenseForm", "OwnerLoanForm", "TreasurySettings"];

function createWorkspace() {
  const mounted = [];
  const mocks = Object.fromEntries(paneNames.map(name => [`@/components/admin/treasury/${name}`, {
    __esModule: true,
    default: props => {
      mounted.push({ name, props });
      return React.createElement("div", { "data-pane": name });
    },
  }]));
  const Workspace = compile("components/admin/treasury/TreasuryWorkspace.tsx", mocks).default;
  return { Workspace, mounted };
}

test("treasury URLs accept known views and reject arrays and prototype properties", () => {
  for (const view of Object.keys(navigation.TREASURY_VIEWS)) {
    assert.equal(navigation.resolveTreasuryView(view), view);
    assert.equal(navigation.treasuryViewHref(view), `/admin/treasury?view=${view}`);
  }
  for (const value of [undefined, "", "missing", "__proto__", "constructor", ["expenses"], ["expenses", "capital"]]) {
    assert.equal(navigation.resolveTreasuryView(value), "overview");
  }
});

test("overview exposes compact metrics and direct task destinations without mounting management forms", () => {
  const { Workspace, mounted } = createWorkspace();
  const html = renderToStaticMarkup(React.createElement(Workspace, { view: "overview", data: snapshot }));
  assert.deepEqual(mounted, []);
  assert.equal((html.match(/class="metric"/g) || []).length, 4);
  assert.match(html, /No treasury alerts/);
  assert.match(html, /Health score 72\/100/);
  for (const view of ["reconciliation", "audit", "expenses", "recurring", "bank-fees", "capital", "bank-accounts", "inventory", "profitability", "alerts", "strategy"]) {
    assert.ok(html.includes(`href="/admin/treasury?view=${view}"`), `Missing ${view} link`);
  }
  assert.doesNotMatch(html, /<main[ >]/);
});

test("each treasury workspace mounts only its selected pane and keeps its section links reachable", () => {
  const expected = {
    accounts: "LiquidityAccounts", reconciliation: "ReconciliationGrid", audit: "ReconciliationAudit", "bank-accounts": "BankAccountManager",
    expenses: "ExpenseForm", recurring: "RecurringExpenseForm", "bank-fees": "BankTransferFees", capital: "OwnerLoanForm",
    strategy: "StrategyCenter", inventory: "MarketInventory", exposure: "ExposureSection", profitability: "ProfitabilitySection", settings: "TreasurySettings",
  };
  for (const [view, name] of Object.entries(expected)) {
    const { Workspace, mounted } = createWorkspace();
    const html = renderToStaticMarkup(React.createElement(Workspace, { view, data: snapshot }));
    assert.deepEqual(mounted.map(item => item.name), [name], `${view} hydrated an unrelated form`);
    assert.equal((html.match(/aria-current="location"/g) || []).length, 1);
    const group = navigation.TREASURY_VIEWS[view].group;
    const siblings = Object.keys(navigation.TREASURY_VIEWS).filter(key => navigation.TREASURY_VIEWS[key].group === group);
    for (const sibling of siblings) assert.ok(html.includes(`href="/admin/treasury?view=${sibling}"`));
    if (siblings.length > 1) assert.match(html, new RegExp(`href="/admin/treasury\\?view=${view}" aria-current="page"`));
    if (["BankAccountManager", "ExpenseForm", "RecurringExpenseForm", "OwnerLoanForm"].includes(name)) assert.equal(mounted[0].props.defaultOpen, true);
  }
});

test("all alerts remain accessible from every workspace and empty alerts have a clear state", () => {
  const data = { ...snapshot, strategy: { ...snapshot.strategy, criticalAlertCount: 1, alerts: [{ severity: "critical", titleFA: "هشدار" }], accountingWarnings: ["warning"] } };
  for (const view of Object.keys(navigation.TREASURY_VIEWS)) {
    const { Workspace, mounted } = createWorkspace();
    const html = renderToStaticMarkup(React.createElement(Workspace, { view, data }));
    assert.ok(html.includes('href="/admin/treasury?view=alerts"'));
    if (view === "overview") assert.match(html, /2 items need your attention/);
    if (view === "alerts") {
      assert.equal(mounted[0].name, "AlertsSection");
      assert.equal(mounted[0].props.alerts, data.strategy.alerts);
      assert.equal(mounted[0].props.accountingWarnings, data.strategy.accountingWarnings);
    }
  }
  const { Workspace, mounted } = createWorkspace();
  const html = renderToStaticMarkup(React.createElement(Workspace, { view: "alerts", data: snapshot }));
  assert.match(html, /No treasury alerts/);
  assert.deepEqual(mounted, []);
});

test("treasury page resolves URL state on the server and retrieves one shared snapshot", async () => {
  for (const [requested, expected] of [["bank-fees", "bank-fees"], ["unknown", "overview"], [undefined, "overview"]]) {
    let requests = 0;
    let selected;
    const Page = compile("app/(panel)/admin/(protected)/treasury/page.tsx", {
      "@/app/actions/treasury.actions": { getTreasuryFullData: async () => { requests++; return snapshot; } },
      "@/components/admin/treasury/TreasuryWorkspace": { __esModule: true, default: props => { selected = props; return null; } },
      "@/components/admin/ui/AdminRefreshButton": { AdminRefreshButton: () => React.createElement("button", null, "Refresh") },
    }).default;
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ view: requested }) }));
    assert.equal(requests, 1);
    assert.equal(selected.view, expected);
    assert.equal(selected.data, snapshot);
    assert.match(html, /<h1 class="pageTitle">Treasury<\/h1>/);
  }
});

test("treasury URLs keep only well-formed profit periods", () => {
  for (const value of [undefined, "", "2026-13", "2026-1", "__proto__", ["2026-10"]]) assert.equal(navigation.resolveProfitPeriod(value), "all");
  assert.equal(navigation.resolveProfitPeriod("2026-10"), "2026-10");
  assert.equal(navigation.profitPeriodHref("all"), "/admin/treasury?view=profitability");
  assert.equal(navigation.profitPeriodHref("2026-10"), "/admin/treasury?view=profitability&period=2026-10");
});

test("profitability leads with AUD profit and lists every period", () => {
  const line = (aud, irt = aud * 100) => ({ aud, irt });
  const trade = (id, direction, sender, aud, marginAUD, feeAUD) => ({ id, date: "2026-10-05", dateJalali: null, direction, sender, aud, toman: aud * 100,
    customerRate: direction === "sell_aud" ? 101 : 99, referenceRate: 100, marginAUD, feeAUD, revenueAUD: marginAUD + feeAUD });
  const direction = (count, volumeAUD, marginAUD, feeAUD) => ({ count, volumeAUD, marginAUD, feeAUD, revenueAUD: marginAUD + feeAUD });
  const statement = {
    period: "2026-10", periodLabel: "October 2026", from: "2026-10-01", to: "2026-10-31", closingRate: 100,
    months: [{ value: "2026-11", label: "November 2026" }, { value: "2026-10", label: "October 2026" }, { value: "2026-09", label: "September 2026" }],
    openingRate: 95, rateSources: { opening: "closed", closing: "trades" }, monthClose: null,
    net: line(1234.5), realized: line(1200), paper: line(34.5), rateSensitivityAUD: -86,
    heldToman: { irt: 150000000, valueAUD: 1500000, costAUD: 1499965.5 },
    income: {
      revenue: { margin: 1650, fees: 100, services: 0, total: 1750 }, directCosts: 0, grossProfit: 1750,
      expenses: { total: 500, categories: [{ category: "rent", aud: 500, irt: 50000 }] },
      operatingProfit: 1250, adjustments: -50,
      revaluation: { total: 34.5, opening: 30, movements: 4, other: 0.5, openingToman: 140000000 },
      net: 1234.5,
      kpis: { transactions: 2, volumeAUD: 100000, customers: 2, takeRatePct: 1.75, revenuePerTransaction: 875, grossMarginPct: 100, operatingMarginPct: 71.43 },
      byDirection: { sell: direction(1, 60000, 1700, 60), buy: direction(1, 40000, -50, 40) },
      transactions: [trade("t1", "sell_aud", "Sara Example", 60000, 1700, 60), trade("t2", "buy_aud", "Ali Example", 40000, -50, 40)],
    },
    owner: { openingNetAssets: line(1000), contributed: line(200), withdrawn: line(50), retained: line(1184.5), closingNetAssets: line(2384.5) },
    balances: { audBanks: line(1000), irtBanks: line(1500), transit: line(0), customers: line(-115.5), ownerLoan: line(0), unpaid: line(0), freeAUD: 884.5 },
    expenses: { categories: [{ category: "rent", ...line(500) }], transferFees: line(0), months: [{ month: "2026-10", label: "October 2026", ...line(500) }] },
    adjustmentRows: [{ id: "a", date: "2026-09-20", account: "NAB_PM", aud: 331.31, irt: 0, notes: "تطبیق حساب" }],
    checks: { balancesDifferenceAUD: 0, stockDifferenceAUD: 0, splitDifferenceAUD: 0 },
  };
  const Section = compile("components/admin/treasury/ProfitabilitySection.tsx").default;
  const point = (month, label, partial, netAUD, operatingAUD, cumulativeAUD) => ({ month, label, partial, netAUD, operatingAUD,
    revaluationAUD: netAUD - operatingAUD, adjustmentsAUD: 0, revenueAUD: operatingAUD + 100, transactions: 3, volumeAUD: 5000, cumulativeAUD, netAssetsAUD: 1000 + cumulativeAUD });
  const trend = [
    point("2026-09", "September 2026", false, 100, 90, 100),
    point("2026-10", "October 2026", false, 1234.5, 1250, 1334.5),
    point("2026-11", "November 2026", true, -20, 5, 1314.5),
  ];
  const html = renderToStaticMarkup(React.createElement(Section, { statement, trend }));
  assert.match(html, /Net profit, October 2026/);
  assert.ok(html.indexOf("1,234.50") < html.indexOf("Income statement"), "AUD profit must lead the page");
  assert.match(html, /2 transactions brought in 1,750.00 AUD of revenue/);
  // Revenue, costs and the rate move are separate lines that add up to net profit.
  for (const label of ["Exchange margin", "Transfer fees", "Total revenue", "Rent", "Operating profit", "Currency revaluation", "Balance corrections"]) assert.match(html, new RegExp(label));
  assert.match(html, /From revenue to net profit/);
  assert.match(html, /Customers paying Toman/);
  assert.match(html, /Sara Example/);
  assert.match(html, /1 below our cost/);
  assert.ok(html.includes('href="/admin/treasury?view=profitability"'));
  // Monthly mode: step to the neighbouring months, newest-first list.
  assert.ok(html.includes('href="/admin/treasury?view=profitability&amp;period=2026-09"'), "previous month link");
  assert.ok(html.includes('href="/admin/treasury?view=profitability&amp;period=2026-11"'), "next month link");
  assert.match(html, /aria-current="page"[^>]*>Monthly</);
  // Growth trend: pace tiles, lazy chart and an accessible table view.
  assert.match(html, /Profit by month/);
  assert.match(html, /Best month for operating profit/);
  assert.match(html, /data-chart="lazy"/);
  assert.match(html, /Month to date, at today/);
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(Section, { statement })), /Profit by month/);

  const all = renderToStaticMarkup(React.createElement(Section, { statement: { ...statement, period: "all", periodLabel: "All time", from: null, to: "9999-12-31" } }));
  assert.match(all, /aria-current="page"[^>]*>All time</);
  assert.ok(all.includes('href="/admin/treasury?view=profitability&amp;period=2026-11"'), "monthly switch opens the latest month");
  assert.doesNotMatch(all, /Choose a month/);
  assert.ok(html.includes("href=\"/admin/ledger?type=adjustment&amp;start=2026-10-01&amp;end=2026-10-31\""));
  assert.match(html, /NAB_PM/);
  assert.match(html, /The accounts add up to net assets/);
  assert.doesNotMatch(html, /role="alert"/);

  const mismatch = renderToStaticMarkup(React.createElement(Section, { statement: { ...statement, checks: { balancesDifferenceAUD: 0, stockDifferenceAUD: 25, splitDifferenceAUD: 0 } } }));
  assert.match(mismatch, /role="alert"/);
  // A trade with a digit too many in its Toman amount is named with its ledger day, the amount it should be and its effect.
  const suspect = renderToStaticMarkup(React.createElement(Section, { statement: { ...statement, suspectTrades: [{ id: "typo", date: "1405/10/11", dateGregorian: "2027-01-01",
    sender: "Test Customer", aud: 366.5, toman: 733794000, expectedToman: 73794000, effectAUD: 3473.68 }] } }));
  assert.match(suspect, /role="alert"/);
  assert.match(suspect, /most likely a typo/);
  assert.match(suspect, /73,794,000/);
  assert.match(suspect, /3,473.68 AUD too much/);
  assert.ok(suspect.includes('href="/admin/ledger?start=2027-01-01&amp;end=2027-01-01"'));
  // Only Toman revalues: the position names the Toman still held.
  assert.match(html, /150,000,000/);
  assert.match(html, /AUD balances never revalue/);
  // The Settings rate is kept current, so the page never warns about it.
  const settingsRated = { ...statement, rateSources: { ...statement.rateSources, closing: "settings" } };
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(Section, { statement: settingsRated })), /role="alert"/);
  assert.match(renderToStaticMarkup(React.createElement(Section, { statement: null })), /needs a valid buy rate/);
});
