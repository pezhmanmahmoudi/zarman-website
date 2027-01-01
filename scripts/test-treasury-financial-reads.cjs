const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

function loadTypeScript(path, imports = {}) {
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInThisContext(`(function(module,exports,require){${code}\n})`, { filename: path })(module, module.exports, name => {
    assert.ok(name in imports, `Unexpected dependency ${name}`);
    return imports[name];
  });
  return module.exports;
}

const financialReads = loadTypeScript('lib/financial-reads.ts');
const ownerFunding = loadTypeScript('lib/owner-funding.ts');

function harness({ tables = {}, errors = {}, enabled = false, rpcError = null, pageLimit = 73 } = {}) {
  const captured = { calls: [], accounting: null };
  const sources = {
    rates_history: [{ buy_aud: 172000 }],
    exchange_request_settings: [{ settings: { enabled } }],
    ...tables,
  };
  const db = {
    from(table) {
      let from = 0, to = Infinity, single = false;
      const query = {
        select() { return query; },
        order() { return query; },
        eq() { return query; },
        lte() { return query; },
        in() { return query; },
        not() { return query; },
        limit(amount) { to = amount - 1; return query; },
        range(start, end) { from = start; to = end; return query; },
        maybeSingle() { single = true; return query; },
        then(resolve, reject) {
          captured.calls.push({ table, from, to });
          const error = typeof errors[table] === 'function' ? errors[table](from) : errors[table];
          const rows = (sources[table] ?? []).slice(from, Math.min(to + 1, from + pageLimit));
          return Promise.resolve({ data: error ? null : single ? rows[0] ?? null : rows, error: error ?? null }).then(resolve, reject);
        },
      };
      return query;
    },
    rpc() { return Promise.resolve({ data: rpcError ? null : 12345, error: rpcError }); },
  };
  const actions = loadTypeScript('app/actions/treasury.actions.ts', {
    '@supabase/supabase-js': { createClient: () => db },
    '@/app/actions/admin.actions': { requireAdmin: async () => ({ id: 'admin' }) },
    '@/lib/jalali': {},
    '@/lib/accounting-engine': { calcAccountingSnapshot: (...args) => { captured.accounting = args; return { drawerBalances: {} }; } },
    '@/lib/treasury-engine': { calcTreasurySnapshot: () => ({}) },
    '@/lib/strategy-engine': { generateStrategyOutput: () => ({}) },
    '@/lib/bank-account-ordering': { sortBankAccountsByPriority: rows => rows },
    '@/lib/reconciliation-engine': {},
    '@/lib/financial-reads': financialReads,
    '@/lib/owner-funding': ownerFunding,
    '@/lib/direct-settlement-trades': loadTypeScript('lib/direct-settlement-trades.ts'),
    '@/lib/profit-statement': {
      firstActivityDate: () => '2026-01-05',
      profitPeriodRange: period => (period === 'all'
        ? { period, from: null, to: '9999-12-31', openingDate: null }
        : { period, from: `${period}-01`, to: `${period}-31`, openingDate: '2026-02-28' }),
      buildProfitStatement: input => { captured.profitStatement = input; return { period: input.range.period }; },
      buildProfitTrend: () => [],
      profitTrendRateDates: () => [],
      canCloseMonth: () => false,
      valuationRate: () => null,
    },
  });
  return { ...actions, captured };
}

test('the profit statement is only built when requested and uses the period-end rates', async () => {
  const skipped = harness();
  assert.equal((await skipped.getTreasuryFullData()).profitStatement, null);
  assert.equal(skipped.captured.profitStatement, undefined);

  const all = harness();
  await all.getTreasuryFullData({ profitPeriod: 'all' });
  assert.equal(all.captured.profitStatement.closingRate, 172000);
  assert.equal(all.captured.profitStatement.openingRate, 0);

  const month = harness({ tables: { rates_history: [{ buy_aud: 150000 }] } });
  const result = await month.getTreasuryFullData({ profitPeriod: '2026-03' });
  assert.deepEqual(result.profitStatement, { period: '2026-03' });
  assert.equal(month.captured.profitStatement.closingRate, 150000);
  assert.equal(month.captured.profitStatement.openingRate, 150000);

  await assert.rejects(harness({ errors: { rates_history: { code: '57014', message: 'Timed out' } } }).getTreasuryFullData({ profitPeriod: '2026-03' }));
});

test('treasury reads every financial source beyond API limits and preserves funding metadata', async () => {
  const count = 1207;
  const rows = fn => Array.from({ length: count }, (_, i) => fn(i));
  const { getTreasuryFullData, captured } = harness({ tables: {
    ledger: rows(i => ({ id: `ledger-${i}`, type: 'buy', entry_type: 'trade', amount_aud: '1', amount_toman: '172000', exchange_rate: '172000', date_gregorian: '2026-10-13', request_fee_entry_id: i === 0 ? 'fee-0' : null })),
    expenses: rows(i => ({ id: `expense-${i}`, currency: 'AUD', amount: '1', status: 'paid' })),
    owner_loans: rows(i => ({ id: `funding-${i}`, currency: 'AUD', amount: '1', loan_type: 'repayment', funding_type: 'equity', cash_effect: false, settlement_currency: 'IRT', settlement_amount: '172000', account_id: 'bank', date: '2026-10-13' })),
    bank_accounts: [{ id: 'bank', currency: 'AUD', account_type: 'bank', account_name: 'Bank', is_active: true }],
    bank_fee_monthly_postings: rows(i => ({ id: `posting-${i}`, expense_id: `expense-${i}`, fee_month: '2026-10-01' })),
    exchange_request_fee_entries: Array.from({ length: 1101 }, (_, i) => ({ id: `fee-${i}`, request_id: `request-${i}`, kind: 'collected', currency: 'AUD', amount: '1' })),
    exchange_request_fee_earnings: Array.from({ length: 1001 }, (_, i) => ({ request_id: `request-${i}` })),
  } });
  const result = await getTreasuryFullData();
  assert.equal(captured.accounting[0].length, count);
  assert.equal(captured.accounting[1].length, count);
  assert.equal(captured.accounting[2].length, count);
  assert.equal(captured.accounting[2].at(-1).funding_type, 'equity');
  assert.equal(captured.accounting[2].at(-1).cash_effect, false);
  assert.equal(captured.accounting[2].at(-1).settlement_amount, 172000);
  assert.equal(captured.accounting[5], 12345);
  assert.equal(captured.accounting[6], 100 * 172000);
  assert.equal(result.ownerLoans.length, count);
  assert.equal(result.expenses.at(-1).bank_fee_month, '2026-10-01');
});

test('fee source failures stop reporting even without fee ledger evidence, including later pages', async () => {
  for (const table of ['exchange_request_fee_entries', 'exchange_request_fee_earnings']) {
    const { getTreasuryFullData, captured } = harness({ errors: { [table]: { code: '42501', message: 'Denied' } } });
    await assert.rejects(getTreasuryFullData());
    assert.equal(captured.accounting, null);
  }
  const { getTreasuryFullData, captured } = harness({
    tables: { exchange_request_fee_entries: [{ id: 'fee', request_id: 'request', kind: 'collected', amount: 1, currency: 'AUD' }] },
    errors: { exchange_request_fee_entries: from => from > 0 ? { code: '57014', message: 'Timed out' } : null },
  });
  await assert.rejects(getTreasuryFullData());
  assert.equal(captured.accounting, null);
});

test('missing fee sources are tolerated only for a disabled unused workflow', async () => {
  const missing = { code: 'PGRST205', message: 'Missing relation' };
  const errors = { exchange_request_fee_entries: missing, exchange_request_fee_earnings: missing };
  const disabled = harness({ errors, rpcError: { code: 'PGRST202', message: 'Missing function' } });
  await disabled.getTreasuryFullData();
  assert.equal(disabled.captured.accounting[6], 0);
  assert.equal(disabled.captured.calls.filter(call => call.table === 'exchange_request_settings').length, 1);
  await assert.rejects(harness({ errors, enabled: true }).getTreasuryFullData());
  await assert.rejects(harness({ errors, tables: { ledger: [{ id: 'ledger', request_fee_entry_id: 'fee' }] } }).getTreasuryFullData());
  await assert.rejects(harness({ errors: { ...errors, exchange_request_settings: { code: '42501', message: 'Denied' } } }).getTreasuryFullData());
});

test('the profit page books an unpaid direct-settlement payout on the day the payment was confirmed', async () => {
  const tables = (overrides = {}) => ({
    bank_accounts: [
      { id: 'bank', currency: 'AUD', account_type: 'bank', account_name: 'Bank', is_active: true },
      { id: 'dsA', currency: 'AUD', account_type: 'transit', account_name: 'Direct settlement (AUD)', is_active: true, direct_settlement: true },
      { id: 'dsI', currency: 'IRT', account_type: 'transit', account_name: 'Direct settlement (IRT)', is_active: true, direct_settlement: true },
    ],
    exchange_request_match_members: [{ match_id: 'm1', request_id: 'r1', role: 'anchor', funded_at: '2026-12-26T10:18:20Z', released: false }],
    exchange_request_matches: [{ id: 'm1', status: 'active' }],
    exchange_requests: [{ id: 'r1', reference_code: 'ZE40702', status: 'ready', transaction_id: 't1',
      quote: { funding_currency: 'IRT', recipient_currency: 'AUD', company_trade_type: 'sell_aud', sender_snapshot: { name: 'Test Customer' } } }],
    exchange_request_current_payments: [{ request_id: 'r1', account_id: 'dsI', excluded: false }],
    transactions: [{ id: 't1', type: 'sell_aud', amount_aud: '1500', equivalent_toman: '281865000', applied_rate: '187910', ledger_fee_aud: '0' }],
    ...overrides,
  });
  const owed = harness({ tables: tables() });
  await owed.getTreasuryFullData({ profitPeriod: '2026-12' });
  const booked = owed.captured.profitStatement.ledgerRows.filter(row => row.transaction_id === 't1');
  assert.equal(booked.length, 1);
  assert.equal(booked[0].date_gregorian, '2026-12-26');
  assert.equal(booked[0].type, 'sell_aud');
  assert.equal(booked[0].amount_aud, 1500);
  assert.equal(booked[0].amount_toman, 281865000);
  assert.equal(booked[0].payer_account_id, 'dsA');
  assert.equal(booked[0].receiver_account_id, 'dsI');
  assert.equal(owed.captured.accounting[0].length, 0, 'the ledger and the other treasury cards are unchanged');

  for (const overrides of [
    { exchange_request_matches: [{ id: 'm1', status: 'released' }] },
    { exchange_request_match_members: [{ match_id: 'm1', request_id: 'r1', role: 'anchor', funded_at: '2026-12-26T10:18:20Z', released: true }] },
    { exchange_request_current_payments: [{ request_id: 'r1', account_id: 'bank', excluded: false }] },
  ]) {
    const none = harness({ tables: tables(overrides) });
    await none.getTreasuryFullData({ profitPeriod: '2026-12' });
    assert.equal(none.captured.profitStatement.ledgerRows.length, 0);
  }
  await assert.rejects(harness({ tables: tables(), errors: { transactions: { code: '57014', message: 'Timed out' } } }).getTreasuryFullData({ profitPeriod: '2026-12' }));
  const before = harness({ tables: tables(), errors: { exchange_request_match_members: { code: '42P01', message: 'missing' } } });
  await before.getTreasuryFullData({ profitPeriod: '2026-12' });
  assert.equal(before.captured.profitStatement.ledgerRows.length, 0);
});
