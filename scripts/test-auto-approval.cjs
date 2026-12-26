/* eslint-disable @typescript-eslint/no-require-imports */
// Temporary auto-approval window (lib/requests/auto-approval*.ts): the rules and the sweep,
// run against an in-memory stand-in for the database. Synthetic people only; no network.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");
const vm = require("node:vm");

function compile(file, imports = {}) {
  const source = ts.transpileModule(readFileSync(resolve(__dirname, "..", file), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const output = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`)(id => {
    if (id in imports) return imports[id];
    if (id === "node:crypto") return require("node:crypto");
    throw new Error(`Unexpected dependency ${id}`);
  }, output, output.exports);
  return output.exports;
}

const policy = compile("lib/requests/auto-approval.ts");
const [WINDOW] = policy.AUTO_APPROVAL_WINDOWS;
const inWindow = new Date("2026-12-27T00:30:00Z"); // 11:30 AM Sydney
const hash = text => createHash("sha256").update(text).digest("hex");

const baseRequest = {
  id: "r1", user_id: "u1", status: "submitted", created_at: "2026-12-26T20:00:00Z", payment_approved_at: null,
  funding_status: "unpaid", funding_received: 0, priority_fee_status: "not_applicable", pricing_pending_acceptance: false, service_tier: "standard",
  quote: { company_trade_type: "buy_aud", customer_request_type: "sell_aud", funding_currency: "AUD", recipient_currency: "IRT", raw_amount_aud: 6000 },
};
const verified = { id: "u1", kyc_status: "approved", compliance_customer_flagged: false, compliance_customer_flag_reason: null };
const facts = { customer: verified, hasPayments: false, hasRefund: false, inLiveMatch: false, alreadyAutoApproved: false };

test("the window is Sunday 27 Dec 2026, 6 AM to 2 PM Sydney, Buy AUD up to 6,000", () => {
  assert.equal(WINDOW.buyAudMaxAud, 6000);
  const sydney = value => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", dateStyle: "full", timeStyle: "short" }).format(new Date(value));
  assert.match(sydney(WINDOW.startsAt), /Sunday, 27 December 2026 at 6:00/);
  assert.match(sydney(WINDOW.endsAt), /Sunday, 27 December 2026 at 2:00/);
  assert.equal(policy.activeAutoApprovalWindow(new Date("2026-12-26T18:59:59Z")), null);
  assert.equal(policy.activeAutoApprovalWindow(new Date("2026-12-26T19:00:00Z"))?.id, WINDOW.id);
  assert.equal(policy.activeAutoApprovalWindow(inWindow)?.id, WINDOW.id);
  assert.equal(policy.activeAutoApprovalWindow(new Date("2026-12-27T03:00:00Z")), null);
  assert.equal(policy.activeAutoApprovalWindow(new Date("2027-01-03T00:30:00Z")), null);
});

test("an ordinary Buy AUD request up to the limit from a verified customer is approved", () => {
  assert.equal(policy.requestHoldReason(baseRequest, facts, WINDOW), null);
  assert.equal(policy.requestHoldReason({ ...baseRequest, quote: { ...baseRequest.quote, raw_amount_aud: "250.50" } }, facts, WINDOW), null);
  // Older quotes carry only the customer's side of the trade.
  assert.equal(policy.requestHoldReason({ ...baseRequest, quote: { ...baseRequest.quote, company_trade_type: undefined } }, facts, WINDOW), null);
});

test("everything else waits for an admin", () => {
  const hold = (request, extra = {}) => policy.requestHoldReason({ ...baseRequest, ...request, quote: { ...baseRequest.quote, ...(request.quote || {}) } }, { ...facts, ...extra }, WINDOW);
  assert.match(hold({ quote: { raw_amount_aud: 6000.01 } }), /above 6000/);
  assert.match(hold({ quote: { company_trade_type: "sell_aud", customer_request_type: "buy_aud", funding_currency: "IRT", recipient_currency: "AUD" } }), /not a Buy AUD/);
  assert.match(hold({ quote: { recipient_currency: "AUD" } }), /not a Buy AUD/);
  assert.match(hold({ quote: { raw_amount_aud: null } }), /unreadable/);
  assert.match(hold({ quote: { service_kind: "travel" } }), /special service/);
  assert.match(hold({ quote: { service_kind: "refund" } }), /special service/);
  assert.match(hold({ service_tier: "priority" }), /express/);
  for (const status of ["under_review", "action_required", "awaiting_funds", "rejected"]) assert.match(hold({ status }), /status is/);
  assert.match(hold({ payment_approved_at: "2026-12-26T20:01:00Z" }), /already approved/);
  assert.match(hold({ created_at: "2026-12-26T13:00:00Z" }), /before the auto-approval/);
  assert.match(hold({ pricing_pending_acceptance: true }), /new pricing/);
  assert.match(hold({ funding_received: 10 }), /money already recorded/);
  assert.match(hold({ funding_status: "partial" }), /money already recorded/);
  assert.match(hold({ priority_fee_status: "paid" }), /fee already recorded/);
  assert.match(hold({}, { hasPayments: true }), /payments already recorded/);
  assert.match(hold({}, { hasRefund: true }), /refund/);
  assert.match(hold({}, { inLiveMatch: true }), /direct settlement/);
  assert.match(hold({}, { alreadyAutoApproved: true }), /already handled once/);
  assert.match(hold({}, { customer: null }), /profile not found/);
  assert.match(hold({}, { customer: { ...verified, kyc_status: "pending" } }), /identity is pending/);
  assert.match(hold({}, { customer: { ...verified, compliance_customer_flagged: true } }), /flagged/);
  assert.match(hold({}, { customer: { ...verified, compliance_customer_flag_reason: "[ACCOUNT_SUSPENDED]" } }), /flagged or suspended/);
});

const newCustomer = { id: "u2", kyc_status: "pending", first_name: "Test", last_name: "Person", dob: "1990-05-01", expiry_date: "2030-01-01", pep_self_declared: false, compliance_customer_flagged: false, compliance_customer_flag_reason: null };
const clearFacts = { submittedAt: "2026-12-26T21:00:00Z", sanctions: { outcome: "clear" }, pep: { outcome: "clear" }, listsReady: true };

test("a new customer with documents and clear screening is approved; anything doubtful waits", () => {
  const today = "2026-12-27";
  assert.equal(policy.customerHoldReason(newCustomer, clearFacts, WINDOW, today), null);
  const hold = (profile, extra = {}) => policy.customerHoldReason({ ...newCustomer, ...profile }, { ...clearFacts, ...extra }, WINDOW, today);
  assert.match(hold({ kyc_status: "under_review" }), /identity status/);
  assert.match(hold({ kyc_status: "rejected" }), /identity status/);
  assert.match(hold({ compliance_customer_flagged: true }), /flagged/);
  assert.match(hold({}, { submittedAt: null }), /no identity documents/);
  assert.match(hold({}, { submittedAt: "2026-12-22T01:49:11Z" }), /before the auto-approval/);
  assert.match(hold({ last_name: " " }), /name missing/);
  assert.match(hold({ dob: null }), /date of birth/);
  assert.match(hold({ dob: "2009-01-01" }), /under 18/);
  assert.equal(hold({ dob: "2008-12-27" }), null);
  assert.match(hold({ dob: "2008-12-28" }), /under 18/);
  assert.match(hold({ expiry_date: "2026-12-26" }), /expired/);
  assert.equal(hold({ expiry_date: null }), null);
  assert.match(hold({ pep_self_declared: true }), /declared PEP/);
  assert.match(hold({ pep_self_declared: null }), /PEP declaration missing/);
  assert.match(hold({}, { listsReady: false }), /list not loaded/);
  assert.match(hold({}, { sanctions: { outcome: "potential_match" } }), /sanctions check is potential_match/);
  assert.match(hold({}, { sanctions: null }), /sanctions check is missing/);
  assert.match(hold({}, { pep: { outcome: "potential_match", decision: "false_positive" } }), /PEP check is potential_match/);
  assert.match(policy.customerHoldReason(newCustomer, clearFacts, { ...WINDOW, approveNewCustomers: false }, today), /not approved automatically/);
});

test("each request has one fixed approval key in UUID form", () => {
  const key = policy.autoApprovalCommandKey("r1", hash);
  assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(policy.autoApprovalCommandKey("r1", hash), key);
  assert.notEqual(policy.autoApprovalCommandKey("r2", hash), key);
  assert.equal(policy.sydneyDate(new Date("2026-12-26T19:30:00Z")), "2026-12-27");
});

// ── The sweep, against an in-memory database ──────────────────────────────────

const ACTOR = "42d3b0f3-1476-4e54-92e6-dc6c89c1e41a";
function fakeDatabase(tables, { actor = { id: ACTOR, email: "info@zarman.com.au", app_metadata: { role: "admin" } } } = {}) {
  const calls = { rpc: [], updates: [], inserts: [] };
  class Query {
    constructor(table) { this.table = table; this.filters = []; this.op = "select"; this.head = false; }
    select(_columns, options) { if (this.op === "select") this.head = !!options?.head; this.returning = true; return this; }
    eq(column, value) { this.filters.push(row => row[column] === value); return this; }
    in(column, values) { this.filters.push(row => values.includes(row[column])); return this; }
    is(column, value) { this.filters.push(row => (row[column] ?? null) === value); return this; }
    gte(column, value) { this.filters.push(row => String(row[column]) >= String(value)); return this; }
    order(column, { ascending = true } = {}) { this.sort = { column, ascending }; return this; }
    limit(count) { this.max = count; return this; }
    update(patch) { this.op = "update"; this.patch = patch; return this; }
    insert(rows) { this.op = "insert"; this.rows = rows; return this; }
    rowsNow() {
      let rows = (tables[this.table] ||= []).filter(row => this.filters.every(filter => filter(row)));
      if (this.sort) rows = [...rows].sort((a, b) => (a[this.sort.column] < b[this.sort.column] ? -1 : 1) * (this.sort.ascending ? 1 : -1));
      return this.max ? rows.slice(0, this.max) : rows;
    }
    then(resolveResult, rejectResult) {
      try {
        if (this.op === "insert") { tables[this.table] = [...(tables[this.table] || []), ...this.rows]; calls.inserts.push({ table: this.table, rows: this.rows }); return Promise.resolve({ data: null, error: null }).then(resolveResult, rejectResult); }
        const rows = this.rowsNow();
        if (this.op === "update") { rows.forEach(row => Object.assign(row, this.patch)); calls.updates.push({ table: this.table, ids: rows.map(row => row.id), patch: this.patch }); }
        return Promise.resolve(this.head ? { data: null, count: rows.length, error: null } : { data: rows.map(row => ({ ...row })), error: null }).then(resolveResult, rejectResult);
      } catch (error) { return Promise.reject(error).then(resolveResult, rejectResult); }
    }
  }
  return {
    calls,
    from: table => new Query(table),
    auth: { admin: { getUserById: async id => ({ data: { user: id === actor.id ? actor : null }, error: null }) } },
    rpc: async (name, args) => {
      calls.rpc.push({ name, args });
      const request = tables.exchange_requests.find(row => row.id === args.p_request_id);
      Object.assign(request, { status: "awaiting_funds", payment_approved_at: "2026-12-27T00:30:01Z", version: request.version + 1 });
      tables.exchange_request_commands.push({ request_id: request.id, command_key: args.p_command_key });
      return { data: request, error: null };
    },
  };
}

function loadSweep(db, { gate = async () => null, screening = { outcome: "clear" }, sent }) {
  const imports = {
    "server-only": {},
    "@supabase/supabase-js": { createClient: () => db },
    "@/lib/requests/auto-approval": policy,
    "@/lib/compliance/request-compliance": {
      complianceGateError: gate,
      ensureCustomerCompliance: async () => ({ listsReady: { dfat: true, pep: true }, sanctionsInternal: screening, pepInternal: { outcome: "clear" } }),
    },
    "@/lib/notifications/customer-telegram": { dispatchCustomerTelegramSafely: async id => sent.push(["customer-telegram", id]) },
    "@/lib/notifications/customer-push": { dispatchCustomerPushSafely: async id => sent.push(["push", id]) },
    "@/lib/notifications/telegram": { sendTelegramAdminMessage: async html => sent.push(["admin", html]) },
    "@/lib/admin-transaction-workspace": { transactionRequestHref: id => `/admin/transactions/${id}` },
  };
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://db.invalid"; process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  return compile("lib/requests/auto-approval-run.ts", imports);
}

function world() {
  const request = (id, user, overrides = {}) => ({ ...baseRequest, id, user_id: user, reference_code: `ZE${id}`, version: 3, ...overrides,
    quote: { ...baseRequest.quote, funding_total: 6010, recipient_amount: 420000000, sender_snapshot: { name: "Test Sender" }, recipient_snapshot: { full_name: "Test Recipient" }, ...(overrides.quote || {}) } });
  return {
    profiles: [
      { ...verified, id: "u1", customer_code: "C1" },
      { ...newCustomer, id: "u2", customer_code: "C2" },
      { ...newCustomer, id: "u3", customer_code: "C3" }, // submitted before his ask
      { ...newCustomer, id: "u4", customer_code: "C4", pep_self_declared: true },
    ],
    customer_kyc_submissions: [
      { user_id: "u2", created_at: "2026-12-26T21:00:00Z", document_type: "passport" },
      { user_id: "u3", created_at: "2026-12-22T01:49:11Z", document_type: "passport" },
      { user_id: "u4", created_at: "2026-12-26T22:00:00Z", document_type: "passport" },
    ],
    exchange_requests: [
      request("1", "u1"),
      request("2", "u1", { quote: { raw_amount_aud: 7000 } }),
      request("3", "u1", { created_at: "2026-12-26T10:00:00Z" }),
      request("4", "u1", { quote: { company_trade_type: "sell_aud", funding_currency: "IRT", recipient_currency: "AUD" } }),
      request("5", "u1"),
      request("6", "u1"),
    ],
    exchange_request_payments: [], exchange_request_refunds: [],
    exchange_request_match_members: [{ request_id: "5", match_id: "m1" }, { request_id: "6", match_id: "m2" }],
    exchange_request_matches: [{ id: "m1", status: "active" }, { id: "m2", status: "released" }],
    exchange_request_commands: [], audit_logs: [],
  };
}

test("the sweep approves only eligible requests and customers, once, with the admin's own command", async () => {
  const tables = world(), sent = [];
  const db = fakeDatabase(tables);
  const run = loadSweep(db, { sent });
  assert.equal(await run.runAutoApprovalSweep(new Date("2026-12-26T18:00:00Z")), null, "nothing happens before the window");
  assert.equal(db.calls.rpc.length + db.calls.updates.length + db.calls.inserts.length, 0);

  const summary = await run.runAutoApprovalSweep(inWindow);
  assert.deepEqual(summary.approvedCustomers, ["C2"]);
  assert.deepEqual(summary.approvedRequests, ["ZE1", "ZE6"], "a released match does not count");
  assert.deepEqual(Object.fromEntries(summary.held.map(row => [row.item, row.reason])), {
    "customer C3": "submitted before the auto-approval was set up", "customer C4": "declared PEP status",
    ZE2: "amount 7000 AUD is above 6000 AUD", ZE4: "not a Buy AUD transfer (customer pays AUD, recipient gets Toman)", ZE5: "part of a direct settlement",
  });
  assert.equal(tables.profiles.find(row => row.id === "u2").kyc_status, "approved");
  assert.equal(tables.profiles.find(row => row.id === "u4").kyc_status, "pending");
  assert.deepEqual(db.calls.rpc.map(call => call.name), ["transition_exchange_request", "transition_exchange_request"]);
  const [first] = db.calls.rpc;
  assert.deepEqual({ ...first.args, p_command_key: undefined }, { p_actor_id: ACTOR, p_request_id: "1", p_expected_version: 3, p_command_key: undefined, p_action: "await_funds", p_payload: { transfer_method: "free", send_email: false } });
  assert.equal(first.args.p_command_key, policy.autoApprovalCommandKey("1", hash));
  assert.deepEqual(tables.audit_logs.map(row => [row.action, row.target_id, row.actor_id]), [["KYC_APPROVED", "u2", ACTOR], ["REQUEST_AUTO_APPROVED", "1", ACTOR], ["REQUEST_AUTO_APPROVED", "6", ACTOR]]);
  assert.deepEqual(sent.filter(([kind]) => kind !== "admin"), [["customer-telegram", "1"], ["push", "1"], ["customer-telegram", "6"], ["push", "6"]]);
  assert.equal(sent.filter(([kind]) => kind === "admin").length, 3);

  // A second sweep changes nothing and announces nothing.
  const again = await run.runAutoApprovalSweep(inWindow);
  assert.deepEqual([again.approvedCustomers, again.approvedRequests], [[], []]);
  assert.equal(db.calls.rpc.length, 2);
  assert.equal(sent.filter(([kind]) => kind === "admin").length, 3);

  // An admin undoes ZE1's approval: the request is back to waiting but is never approved again.
  Object.assign(tables.exchange_requests.find(row => row.id === "1"), { status: "submitted", payment_approved_at: null, version: 6 });
  const afterUndo = await run.runAutoApprovalSweep(inWindow);
  assert.equal(afterUndo.held.find(row => row.item === "ZE1").reason, "already handled once");
  assert.equal(db.calls.rpc.length, 2);
});

test("a compliance blocker, a screening hit or a missing admin account stops the approval", async () => {
  {
    const tables = world(), sent = [];
    const db = fakeDatabase(tables);
    const run = loadSweep(db, { sent, gate: async (_db, id) => (id === "1" ? "Compliance check required before this step: Customer sanctions check (DFAT) has a potential match awaiting admin review." : null), screening: { outcome: "potential_match" } });
    const summary = await run.runAutoApprovalSweep(inWindow);
    assert.deepEqual(summary.approvedCustomers, []);
    assert.match(summary.held.find(row => row.item === "customer C2").reason, /sanctions check is potential_match/);
    assert.deepEqual(summary.approvedRequests, ["ZE6"]);
    assert.match(summary.held.find(row => row.item === "ZE1").reason, /potential match/);
  }
  {
    const tables = world(), sent = [];
    const db = fakeDatabase(tables);
    const run = loadSweep(db, { sent, gate: async () => { throw new Error("database down"); } });
    const summary = await run.runAutoApprovalSweep(inWindow);
    assert.deepEqual(summary.approvedRequests, []);
    assert.ok(summary.held.filter(row => row.item.startsWith("ZE")).some(row => row.reason === "compliance status could not be verified"));
  }
  {
    const tables = world(), sent = [];
    const db = fakeDatabase(tables, { actor: { id: ACTOR, email: "info@zarman.com.au", app_metadata: {} } });
    const run = loadSweep(db, { sent });
    const summary = await run.runAutoApprovalSweep(inWindow);
    assert.deepEqual([summary.approvedRequests, summary.approvedCustomers, sent], [[], [], []]);
    assert.equal(db.calls.rpc.length + db.calls.updates.length, 0);
  }
});
