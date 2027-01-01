// Direct settlement between customers: real migrations in an isolated PostgreSQL
// runtime, synthetic people and accounts only. No network or notifications.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { before, after, beforeEach, afterEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
const require = createRequire(import.meta.url);
const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const REMATCH = "supabase/migrations/20261226_83_rematch_released_requests.APPLY_MANUALLY.sql";
function compile(file, imports = {}) {
  const output = { exports: {} };
  const code = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${code}\n})`)(id => imports[id] ?? require(id), output, output.exports);
  return output.exports;
}
const pricing = compile("lib/pricing.ts");
const { calculateQuoteMoney } = compile("lib/requests/quote-money.ts", { "@/lib/pricing": pricing, "@/lib/service-fees": compile("lib/service-fees.ts", { "@/lib/pricing": pricing, "@/lib/numbers": compile("lib/numbers.ts") }) });
const matching = compile("lib/requests/matching.ts");

const ADMIN = "00000000-0000-4000-8000-000000000003";
const ALI = "00000000-0000-4000-8000-000000000011", SARA = "00000000-0000-4000-8000-000000000012", HAMED = "00000000-0000-4000-8000-000000000013";
const SARA_AUD = "20000000-0000-4000-8000-000000000014", NEDA = "20000000-0000-4000-8000-000000000011", REZA = "20000000-0000-4000-8000-000000000012", MINA = "20000000-0000-4000-8000-000000000013", NEDA_H = "20000000-0000-4000-8000-000000000015";
const AUD = "10000000-0000-4000-8000-000000000001", IRT = "10000000-0000-4000-8000-000000000002";
const config = { discount_step_volume: 1000, discount_percent_per_step: 0, max_discount_percent: 0, fee_threshold: 1000, applied_fee: 10 };
let db;
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const rpc = async (sql, args) => (await one(sql, args)).result;
const get = id => one("SELECT * FROM exchange_requests WHERE id=$1", [id]);
async function rejected(work, pattern) {
  await db.exec("SAVEPOINT rejected_command"); await assert.rejects(work, pattern); await db.exec("ROLLBACK TO SAVEPOINT rejected_command");
}
async function submit(customer, recipientId, { txType, amount, currency = "AUD", rate, priority = 0, institution = false }) {
  const money = calculateQuoteMoney({ currency, amount, rate, txType, config, priorityFeeAud: priority });
  const policy = await one("SELECT version,settings FROM exchange_request_settings WHERE id");
  const recipient = await one("SELECT * FROM recipients WHERE id=$1", [recipientId]);
  const q = { raw_amount_aud: money.rawAmountAud, equivalent_toman: money.equivalentToman, applied_rate: rate, base_fee_aud: money.baseFeeAud,
    priority_fee_aud: priority, priority_fee_amount: money.priorityFeeAmount,
    funding_currency: txType === "buy_aud" ? "IRT" : "AUD", funding_total: money.fundingTotal,
    recipient_amount: money.recipientAmount, recipient_currency: txType === "buy_aud" ? "AUD" : "IRT",
    service_tier: priority ? "priority" : "standard", locale: "fa", customer_request_type: txType,
    company_trade_type: txType === "buy_aud" ? "sell_aud" : "buy_aud", source_of_funds: "Savings", reason_for_transfer: "Family support",
    recipient_id: recipientId, recipient_snapshot: recipient, sender_snapshot: { name: `Synthetic ${customer.slice(-2)}` },
    policy_version: policy.version, policy_snapshot: policy.settings, loyalty_discount: 0, discount_amount: 0, promo_code: null,
    locked_amount_currency: currency, locked_amount_value: amount, rounding_adjustment_toman: money.roundingAdjustmentToman };
  if (institution) Object.assign(q, { recipient_id: null, recipient_snapshot: { institution_name: "Synthetic School" }, institution_name: "Synthetic School", payment_link: "https://example.invalid/invoice" });
  const quote = await one("INSERT INTO exchange_request_quotes(user_id,snapshot,expires_at) VALUES($1,$2,now()+interval '1 hour') RETURNING id", [customer, q]);
  return rpc("SELECT submit_exchange_request($1,$2,$3) AS result", [customer, quote.id, randomUUID()]);
}
const ali = (amount = 2000) => submit(ALI, NEDA, { txType: "buy_aud", amount, rate: 176000 });
const sara = (amount = 2000, customer = SARA, recipient = REZA) => submit(customer, recipient, { txType: "sell_aud", amount, rate: 174000 });
const legsFor = (anchor, counterparts) => matching.computeMatchLegs(anchor, counterparts).legs
  .map(leg => ({ payer: leg.payerRequestId, payee: leg.payeeRequestId, currency: leg.currency, amount: leg.amount }));
const approveWithMatch = (anchor, counterparts, { key = randomUUID(), expected = legsFor(anchor, counterparts), version = anchor.version } = {}) => rpc(
  "SELECT approve_exchange_request_with_match($1,$2,$3,$4,$5) AS result",
  [ADMIN, anchor.id, version, key, { send_email: false, counterpart_ids: counterparts.map(r => r.id), expected_legs: expected }]);
const approve = r => rpc("SELECT transition_exchange_request($1,$2,$3,$4,'await_funds',$5) AS result", [ADMIN, r.id, r.version, randomUUID(), { send_email: false }]);
const finalizeMatched = (r, extra = {}, key = randomUUID()) => rpc("SELECT finalize_matched_request_funds($1,$2,$3,$4,$5) AS result",
  [ADMIN, r.id, r.version, key, { send_email: false, date_jalali: "1405/10/01", ...extra }]);
const completeMatched = (r, extra = {}, key = randomUUID()) => rpc("SELECT complete_matched_request($1,$2,$3,$4,'reconcile_complete',$5) AS result",
  [ADMIN, r.id, r.version, key, { send_email: false, date_jalali: "1405/10/01", settlement_reference: randomUUID(), ...extra }]);
const cancel = (r, actor) => rpc("SELECT transition_exchange_request($1,$2,$3,$4,'cancel',$5) AS result", [actor, r.id, r.version, randomUUID(), { message: "Changed my mind" }]);
const accounts = async () => Object.fromEntries((await rows("SELECT id,currency,direct_settlement FROM bank_accounts")).map(a => [a.id, a]));
async function balances() {
  const byId = await accounts(), totals = {};
  for (const row of await rows("SELECT * FROM ledger")) {
    for (const [id, sign] of [[row.receiver_account_id, 1], [row.payer_account_id, -1]]) {
      if (!id) continue;
      const amount = Number(byId[id].currency === "AUD" ? row.amount_aud : row.amount_toman);
      totals[id] = Math.round(((totals[id] ?? 0) + sign * amount) * 100) / 100;
    }
  }
  return totals;
}
const clearing = async currency => (await one("SELECT id FROM bank_accounts WHERE direct_settlement AND currency=$1", [currency])).id;

before(async () => {
  db = new PGlite();
  for (const file of ["scripts/fixtures/customer-requests.sql", "supabase/migrations/20260802_09_enterprise_reporting.sql",
    "supabase/migrations/20260802_10_ledger_accounting_controls.sql", "supabase/migrations/20260802_13_standardize_trade_fee_accounting.sql",
    "supabase/migrations/20260911_18_customer_requests.sql", "supabase/migrations/20260911_19_request_notifications.sql",
    "supabase/migrations/20260913_23_request_funding_and_receipts.sql", "supabase/migrations/20260913_24_request_receipt_notifications.sql",
    "supabase/migrations/20260913_25_request_fee_accounting.sql", "supabase/migrations/20260913_26_request_fee_ledger_type.sql",
    "supabase/migrations/20260913_27_request_messages_and_notifications.sql", "supabase/migrations/20260913_28_request_bank_details.sql",
    "supabase/migrations/20260915_29_request_payment_approval.sql", "supabase/migrations/20260915_30_request_customer_actions_and_received_funds.sql",
    "supabase/migrations/20260921_33_customer_request_realtime_signals.sql", "supabase/migrations/20260924_35_admin_hard_delete.sql",
    "supabase/migrations/20260930_39_optional_institution_reference.APPLY_MANUALLY.sql",
    "supabase/migrations/20261008_51_request_pricing_integrity.APPLY_MANUALLY.sql",
    "supabase/migrations/20261009_52_atomic_request_accounting_terms.APPLY_MANUALLY.sql",
    "supabase/migrations/20261009_53_non_retryable_request_conflicts.APPLY_MANUALLY.sql",
    "supabase/migrations/20261009_54_correct_recorded_request_funds.APPLY_MANUALLY.sql",
    "supabase/migrations/20261009_55_admin_final_transfer_amounts.APPLY_MANUALLY.sql",
    "supabase/migrations/20261009_56_repair_final_amount_confirmation.APPLY_MANUALLY.sql",
    "supabase/migrations/20261012_57_reopen_rejected_requests.APPLY_MANUALLY.sql"]) await db.exec(read(file));
  await db.query("INSERT INTO auth.users(id,email,raw_app_meta_data) VALUES($1,'ali@example.invalid','{}'),($2,'sara@example.invalid','{}'),($3,'hamed@example.invalid','{}'),($4,'admin@example.invalid','{\"role\":\"admin\"}')", [ALI, SARA, HAMED, ADMIN]);
  await db.exec("INSERT INTO profiles(id,email,kyc_status) SELECT id,email,'approved' FROM auth.users");
  await db.query("INSERT INTO recipients(id,user_id,direction,account_name,bank_name,bsb,account_number) VALUES($1,$2,'aud','Neda Karimi','Westpac','032118','482210')", [NEDA, ALI]);
  await db.query("INSERT INTO recipients(id,user_id,direction,account_name,bank_name,bsb,account_number) VALUES($1,$2,'aud','Sara Self','ANZ','012003','555555')", [SARA_AUD, SARA]);
  await db.query("INSERT INTO recipients(id,user_id,direction,account_name,bank_name,bsb,account_number) VALUES($1,$2,'aud','Hamed Sister','NAB','083001','777777')", [NEDA_H, HAMED]);
  await db.query("INSERT INTO recipients(id,user_id,direction,full_name,bank_name,iban) VALUES($1,$2,'irt','Reza Ahmadi','Bank Mellat','IR230120000000007310019873')", [REZA, SARA]);
  await db.query("INSERT INTO recipients(id,user_id,direction,full_name,bank_name,iban) VALUES($1,$2,'irt','Mina Nouri','Bank Saman','IR150560000000000123456789')", [MINA, HAMED]);
  await db.exec("INSERT INTO rates_history(date,buy_aud,sell_aud) VALUES(current_date,174000,176000)");
  await db.query("INSERT INTO bank_accounts(id,account_name,currency) VALUES($1,'Synthetic AUD','AUD'),($2,'Synthetic IRT','IRT')", [AUD, IRT]);
  await db.query("UPDATE exchange_request_settings SET settings=settings||$1::jsonb", [{ enabled: true, priority_enabled: true, priority_fee_aud: 25,
    priority_capacity: 10, max_amount_aud: 50000, payment_details_aud: { account_name: "Synthetic Company", bsb: "000001", account_number: "00123456" },
    payment_details_irt: { account_name: "Synthetic Holder", bank_name: "Blu Bank", iban: "IR620620000000118405527090" }, business_days: [0,1,2,3,4,5,6], opening_hour: 0, closing_hour: 24 }]);
  // The live ledger refuses empty names, rates and amounts; the fixture does not.
  for (const column of ["type", "exchange_rate", "amount_aud", "amount_toman", "sender", "recipient", "fee_aud"]) {
    await db.exec(`ALTER TABLE ledger ALTER COLUMN ${column} SET NOT NULL`);
  }
  await db.exec(read("supabase/migrations/20261222_75_direct_settlement_matching.APPLY_MANUALLY.sql"));
  await db.exec(read("supabase/migrations/20261222_76_direct_settlement_received_aud.APPLY_MANUALLY.sql"));
  await db.exec(read("supabase/migrations/20261223_77_direct_settlement_received_toman.APPLY_MANUALLY.sql"));
  await db.exec(read("supabase/migrations/20261223_78_direct_settlement_international.APPLY_MANUALLY.sql"));
  await db.exec(read("supabase/migrations/20261224_79_direct_settlement_institution_payout.APPLY_MANUALLY.sql"));
  await db.exec(read("supabase/migrations/20261224_80_ledger_sydney_dates.APPLY_MANUALLY.sql"));
  await db.exec(read("supabase/migrations/20261226_81_direct_settlement_edit_amounts.APPLY_MANUALLY.sql"));
  await db.exec(read(REMATCH));
});
after(async () => { await db?.close(); });
beforeEach(async () => { await db.exec("BEGIN"); });
afterEach(async () => { await db.exec("ROLLBACK"); });

test("migrations add one transit account per currency and can be applied twice", async () => {
  for (const file of ["20261222_75_direct_settlement_matching", "20261222_76_direct_settlement_received_aud", "20261223_77_direct_settlement_received_toman", "20261223_78_direct_settlement_international", "20261224_79_direct_settlement_institution_payout", "20261224_80_ledger_sydney_dates", "20261226_81_direct_settlement_edit_amounts", "20261226_83_rematch_released_requests"]) {
    await db.exec(read(`supabase/migrations/${file}.APPLY_MANUALLY.sql`).replace(/^BEGIN;$/m, "").replace(/^COMMIT;$/m, ""));
  }
  const transit = await rows("SELECT currency,account_name,account_type FROM bank_accounts WHERE direct_settlement ORDER BY currency");
  assert.deepEqual(transit, [{ currency: "AUD", account_name: "Direct settlement (AUD)", account_type: "transit" }, { currency: "IRT", account_name: "Direct settlement (IRT)", account_type: "transit" }]);
});

test("one-to-one match: both customers pay each other's recipients and every account ends where the money really is", async () => {
  let a = await ali(), s = await sara();
  assert.equal(a.quote.recipient_amount, 2000); assert.equal(s.quote.funding_total, 2000);
  a = await approveWithMatch(a, [s]);
  assert.ok(a.payment_approved_at); assert.equal(a.status, "awaiting_funds");
  const legs = await rows("SELECT * FROM exchange_request_match_legs ORDER BY payer_request_id,position");
  const aliLegs = legs.filter(l => l.payer_request_id === a.id), saraLegs = legs.filter(l => l.payer_request_id === s.id);
  assert.equal(aliLegs.length, 2);
  assert.equal(Number(aliLegs[0].amount), s.quote.recipient_amount);
  assert.deepEqual(aliLegs[0].account_snapshot, { account_name: "Reza Ahmadi", bank_name: "Bank Mellat", iban: "IR230120000000007310019873" });
  assert.equal(Number(aliLegs[1].amount), a.quote.funding_total - s.quote.recipient_amount);
  assert.equal(aliLegs[1].payee_request_id, null); assert.equal(aliLegs[1].account_snapshot.bank_name, "Blu Bank");
  assert.equal(saraLegs.length, 1); assert.equal(Number(saraLegs[0].amount), 2000);
  assert.deepEqual(saraLegs[0].account_snapshot, { account_name: "Neda Karimi", bank_name: "Westpac", bsb: "032118", account_number: "482210" });
  // The approval email lists the same transfers as the dashboard.
  const delivery = await one("SELECT d.payload_snapshot FROM exchange_request_notification_deliveries d JOIN exchange_request_events e ON e.id=d.event_id WHERE d.request_id=$1 AND e.event_type='await_funds' AND d.audience='customer'", [a.id]);
  assert.equal(delivery.payload_snapshot.payment_legs.length, 2);
  assert.equal(delivery.payload_snapshot.payment_legs[0].account.account_name, "Reza Ahmadi");

  // Sara cannot be approved, or cancel, before Ali's payment is verified.
  await rejected(() => approve(s), /after the matched Toman payment is verified/);
  await rejected(() => cancel(s, SARA), /can no longer be cancelled/);
  await rejected(() => finalizeMatched(s), /Verify the Toman payment/);
  await rejected(() => finalizeMatched(a), /Choose the account that received/);
  const irtClearing = await clearing("IRT");
  await rejected(() => finalizeMatched(a, { own_account_id: irtClearing }), /Choose the account that received/);

  const key = randomUUID();
  const funded = await finalizeMatched(a, { own_account_id: IRT }, key);
  assert.equal(funded.funding_status, "confirmed");
  assert.deepEqual(await finalizeMatched(a, { own_account_id: IRT }, key), funded);
  assert.equal(Number((await one("SELECT count(*) AS n FROM ledger WHERE entry_type='transfer'")).n), 1);

  s = await approve(await get(s.id));
  assert.ok(s.payment_approved_at);
  s = await finalizeMatched(s);
  const matchId = (await one("SELECT id FROM exchange_request_matches")).id;
  await rejected(() => rpc("SELECT release_exchange_request_match($1,$2,$3) AS result", [ADMIN, matchId, "Too late"]), /already moved/);
  const doneAli = await completeMatched(await get(a.id));
  assert.equal(doneAli.status, "completed");
  assert.equal((await one("SELECT status FROM exchange_request_matches")).status, "active");
  const doneSara = await completeMatched(await get(s.id));
  assert.equal(doneSara.status, "completed");
  assert.equal((await one("SELECT status FROM exchange_request_matches")).status, "settled");
  const totals = await balances();
  assert.equal(totals[await clearing("AUD")] ?? 0, 0);
  assert.equal(totals[await clearing("IRT")] ?? 0, 0);
  assert.equal(totals[AUD] ?? 0, 0);
  assert.equal(totals[IRT], a.quote.funding_total - s.quote.recipient_amount);
  // Both trades keep their real amounts and rates for profit and WAC.
  const trades = await rows("SELECT type,amount_aud,amount_toman,exchange_rate FROM ledger WHERE entry_type='trade' ORDER BY type");
  assert.deepEqual(trades.map(t => [t.type, Number(t.amount_aud), Number(t.amount_toman)]),
    [["buy_aud", 2000, s.quote.equivalent_toman], ["sell_aud", 2000, a.quote.equivalent_toman]]);
});

test("one Toman payer with two AUD payers: rest paid by us is recorded from our own account", async () => {
  let a = await ali(2000), s = await sara(1500), h = await sara(300, HAMED, MINA);
  a = await approveWithMatch(a, [s, h]);
  const legs = await rows("SELECT payer_request_id,payee_request_id,currency,amount FROM exchange_request_match_legs ORDER BY payer_request_id,position");
  assert.equal(legs.filter(l => l.payer_request_id === a.id).length, 3);
  a = await finalizeMatched(a, { own_account_id: IRT });
  for (const r of [s, h]) await finalizeMatched(await approve(await get(r.id)));
  // Neda receives 1,500 + 300 directly; the remaining 200 AUD comes from our account.
  const aliFunded = await get(a.id);
  await rejected(() => completeMatched(aliFunded), /Choose the account we paid the rest from/);
  await completeMatched(await get(a.id), { shortfall_account_id: AUD });
  for (const r of [s, h]) await completeMatched(await get(r.id));
  const totals = await balances();
  assert.equal(totals[await clearing("AUD")] ?? 0, 0);
  assert.equal(totals[await clearing("IRT")] ?? 0, 0);
  assert.equal(totals[AUD], -200);
  const s1 = await get(s.id), h1 = await get(h.id);
  assert.equal(totals[IRT], a.quote.funding_total - s1.quote.recipient_amount - h1.quote.recipient_amount);
  assert.equal((await one("SELECT status FROM exchange_request_matches")).status, "settled");
});

test("ledger rows written by request steps carry the Sydney day, also before 11 AM Sydney", async () => {
  const zones = await rows(`SELECT p.proname, p.proconfig FROM pg_proc p WHERE p.proname IN
    ('transition_exchange_request_accounting_core','post_exchange_request_fee_cash','finalize_matched_request_funds','complete_matched_request')
    ORDER BY 1`);
  assert.equal(zones.length, 4);
  for (const zone of zones) assert.ok(zone.proconfig.includes("TimeZone=Australia/Sydney"), `${zone.proname}: ${zone.proconfig}`);
  // Same flow as above: a trade per request, a transfer to our account and one from it.
  let a = await ali(2000), s = await sara(1500), h = await sara(300, HAMED, MINA);
  a = await approveWithMatch(a, [s, h]);
  a = await finalizeMatched(a, { own_account_id: IRT });
  for (const r of [s, h]) await finalizeMatched(await approve(await get(r.id)));
  await completeMatched(await get(a.id), { shortfall_account_id: AUD });
  for (const r of [s, h]) await completeMatched(await get(r.id));
  const dates = await rows(`SELECT entry_type, date_gregorian::text AS day, (now() AT TIME ZONE 'Australia/Sydney')::date::text AS sydney
    FROM ledger ORDER BY created_at`);
  assert.deepEqual(dates.map(d => d.entry_type).sort(), ["trade", "trade", "trade", "transfer", "transfer"]);
  for (const d of dates) assert.equal(d.day, d.sydney);
});

test("a request is never offered twice, and stale or unsafe matches are refused", async () => {
  const a = await ali(), s = await sara();
  await rejected(() => approveWithMatch(a, [s], { expected: legsFor(a, [s]).map(l => ({ ...l, amount: l.amount + 1 })) }), /MATCH_CHANGED/);
  await rejected(() => approveWithMatch(a, [s], { version: a.version + 1 }), /REQUEST_CONFLICT/);
  const key = randomUUID();
  const approved = await approveWithMatch(a, [s], { key });
  assert.deepEqual(await approveWithMatch(a, [s], { key }), approved);
  const second = await ali();
  await rejected(() => approveWithMatch(second, [s]), /already used/);
  const own = await submit(SARA, REZA, { txType: "sell_aud", amount: 2000, rate: 174000 });
  const sameCustomer = await submit(SARA, SARA_AUD, { txType: "buy_aud", amount: 2000, rate: 176000 });
  await rejected(() => approveWithMatch(sameCustomer, [own]), /same customer/);
  const express = await submit(HAMED, MINA, { txType: "sell_aud", amount: 2000, rate: 174000, priority: 25 });
  await rejected(() => approveWithMatch(second, [express]), /express/);
  const school = await submit(ALI, NEDA, { txType: "buy_aud", amount: 2000, rate: 176000, institution: true });
  await rejected(() => approveWithMatch(school, [express], { expected: [] }), /express/);
});

test("a match is released when the Toman payer closes before paying, and the AUD payer continues normally", async () => {
  let a = await ali(), s = await sara();
  a = await approveWithMatch(a, [s]);
  await cancel(a, ALI);
  const match = await one("SELECT * FROM exchange_request_matches");
  assert.equal(match.status, "released"); assert.equal(match.release_reason, "Customer cancelled");
  s = await approve(await get(s.id));
  assert.ok(s.payment_approved_at);
  // Once approved without a match, the AUD payer pays our account and is not offered any more.
  const later = await ali(), saraNow = await get(s.id);
  await rejected(() => approveWithMatch(later, [saraNow]), /waiting for approval/);
  // Admin release before any money moved.
  let b = await ali(), t = await sara(2000, HAMED, MINA);
  b = await approveWithMatch(b, [t]);
  const id = (await one("SELECT id FROM exchange_request_matches WHERE anchor_request_id=$1", [b.id])).id;
  await rejected(() => rpc("SELECT transition_exchange_request($1,$2,$3,$4,'reject',$5) AS result", [ADMIN, b.id, b.version, randomUUID(), { send_email: false, message: "Rejected" }]), /Release the direct settlement/);
  assert.equal((await rpc("SELECT release_exchange_request_match($1,$2,$3) AS result", [ADMIN, id, "Customer asked to pay us"])).status, "released");
  assert.ok((await approve(await get(t.id))).payment_approved_at);
});

const ineligibility = async (r, role) => (await one("SELECT exchange_request_match_ineligibility(r,$2) AS reason FROM exchange_requests r WHERE id=$1", [r.id, role])).reason;

test("a released request can be matched again, once among matches that were not released (migration 83)", async () => {
  let b = await ali(), t = await sara(2000, HAMED, MINA);
  b = await approveWithMatch(b, [t]);
  const first = await matchOf(t, false);
  await release(first);
  assert.deepEqual((await rows("SELECT released FROM exchange_request_match_members WHERE match_id=$1", [first])).map(m => m.released), [true, true]);
  assert.equal(await ineligibility(t, "counterpart"), null, "the AUD payer is offered again");
  assert.match(await ineligibility(b, "anchor"), /waiting for approval/, "the approved Toman payer now pays our account");

  let c = await ali();
  c = await approveWithMatch(c, [await get(t.id)]);
  const second = (await one("SELECT id FROM exchange_request_matches WHERE anchor_request_id=$1", [c.id])).id;
  assert.deepEqual((await rows("SELECT match_id,released FROM exchange_request_match_members WHERE request_id=$1 ORDER BY released", [t.id])).map(m => [m.match_id, m.released]),
    [[second, false], [first, true]]);
  // Each side still counts once among matches in progress or settled.
  await rejected(async () => approveWithMatch(await ali(), [await get(t.id)]), /already used/);
  await rejected(() => db.query("INSERT INTO exchange_request_match_members(match_id,request_id,role,position) VALUES($1,$2,'counterpart',9)", [first, c.id]), /paying_side/);

  // The new match runs to the end; verifying the AUD payer finds the active match, not the released one.
  c = await finalizeMatched(c, { own_account_id: IRT });
  t = await finalizeMatched(await approve(await get(t.id)));
  assert.equal(t.funding_status, "confirmed");
  assert.equal((await completeMatched(await get(c.id))).status, "completed");
  assert.equal((await completeMatched(await get(t.id))).status, "completed");
  const totals = await balances();
  assert.equal(totals[await clearing("AUD")] ?? 0, 0); assert.equal(totals[await clearing("IRT")] ?? 0, 0);
  assert.deepEqual(Object.fromEntries((await rows("SELECT id,status FROM exchange_request_matches")).map(m => [m.id, m.status])), { [first]: "released", [second]: "settled" });
});

test("a customer whose AUD we hold can be offered again after a release, and each side still counts once", async () => {
  const s = await payUs(await sara(600));
  let a = await approveWithMatch(await ali(1600), [s]);
  await cancel(a, ALI);
  assert.equal((await one("SELECT released FROM exchange_request_match_members WHERE request_id=$1 AND prefunded", [s.id])).released, true);
  assert.equal(await directPaid(s), 0);
  let d = await approveWithMatch(await ali(1600), [await fresh(s)]);
  d = await finalizeMatched(d, { own_account_id: IRT });
  assert.equal(await directPaid(s), s.quote.recipient_amount);
  await rejected(async () => approveWithMatch(await ali(1600), [await fresh(s)], { expected: [] }), /already used|already paid directly/);
  assert.equal((await completeMatched(await get(s.id))).status, "completed");
  assert.equal((await completeMatched(await get(d.id), { shortfall_account_id: AUD })).status, "completed");
  const totals = await balances();
  assert.equal(totals[await clearing("AUD")] ?? 0, 0); assert.equal(totals[await clearing("IRT")] ?? 0, 0);
});

test("migration 83 patches the installed payment check once and marks earlier releases", async () => {
  const definition = (await one("SELECT pg_get_functiondef('public.finalize_matched_request_funds(uuid,uuid,integer,uuid,jsonb)'::regprocedure) AS d")).d;
  assert.equal(definition.split("m2.status='active' ORDER BY x2.prefunded LIMIT 1;").length, 2);
  let a = await approveWithMatch(await ali(), [await sara()]);
  const match = await matchOf(a, false);
  // A release from before the migration: the members were never marked.
  await db.exec("ALTER TABLE exchange_request_matches DISABLE TRIGGER mark_exchange_request_match_members_released");
  await release(match);
  await db.exec("ALTER TABLE exchange_request_matches ENABLE TRIGGER mark_exchange_request_match_members_released");
  assert.ok((await rows("SELECT released FROM exchange_request_match_members WHERE match_id=$1", [match])).every(m => !m.released));
  await db.exec(read(REMATCH).replace(/^BEGIN;$/m, "").replace(/^COMMIT;$/m, ""));
  assert.ok((await rows("SELECT released FROM exchange_request_match_members WHERE match_id=$1", [match])).every(m => m.released));
  assert.equal((await one("SELECT pg_get_functiondef('public.finalize_matched_request_funds(uuid,uuid,integer,uuid,jsonb)'::regprocedure) AS d")).d, definition);
});

test("suggestion engine ranks the least money to our own account first, then the fewest transfers, and matches the database legs", async () => {
  const a = await ali(2000), s = await sara(2000), h = await sara(1500, HAMED, MINA), k = await sara(500, HAMED, MINA);
  const options = matching.suggestMatches(a, [s, h, k], 10);
  assert.equal(options[0].ownIn.IRT, 0, "the whole Toman amount goes to customers' recipients");
  const single = options.find(option => option.counterparts.length === 1);
  assert.equal(single.counterparts[0].id, s.id); assert.equal(single.ownIn.IRT, a.quote.funding_total - s.quote.recipient_amount);
  for (let i = 1; i < options.length; i++) {
    const [left, right] = [options[i - 1], options[i]];
    assert.ok(left.ownIn.IRT < right.ownIn.IRT || left.ownIn.IRT === right.ownIn.IRT && (left.ownIn.AUD < right.ownIn.AUD || left.ownIn.AUD === right.ownIn.AUD && left.extraTransfers <= right.extraTransfers));
  }
  assert.ok(options[0].transfers > single.transfers, "more transfers are accepted to send us less");
  const approved = await approveWithMatch(a, options[0].counterparts);
  assert.ok(approved.payment_approved_at);
});

test("each receipt belongs to one account; the customer still has to pay while an account has none", async () => {
  let a = await ali(); const s = await sara();
  a = await approveWithMatch(a, [s]);
  const legs = await rows("SELECT * FROM exchange_request_match_legs WHERE payer_request_id=$1 ORDER BY position", [a.id]);
  const saraLeg = await one("SELECT id FROM exchange_request_match_legs WHERE payer_request_id=$1", [s.id]);
  const attach = async (leg, sha, actor = ALI) => {
    const id = randomUUID(), path = `${actor}/${a.id}/${id}.pdf`;
    await db.query("INSERT INTO storage.objects(bucket_id,name) VALUES('exchange-request-receipts',$1)", [path]);
    return rpc("SELECT attach_matched_request_receipt($1,$2,$3,$4,'receipt.pdf','application/pdf',2048,$5,$3,$6) AS result", [actor, a.id, id, path, sha.repeat(64), leg]);
  };
  const link = compile("lib/requests/match-receipts.ts", { "./matching": matching });
  const source = { from: table => ({ select: columns => ({ in: async (column, values) => ({ data: await rows(`SELECT ${columns} FROM ${table} WHERE ${column}::text = ANY($1)`, [values]), error: null }) }) }) };
  const shown = async () => (await link.withMissingReceipts(source, [await get(a.id)]))[0].evidence_submitted_at;
  await rejected(() => attach(saraLeg.id, "9"), /no longer part of the payment/);
  await rejected(() => attach(legs[0].id, "9", SARA), /Request unavailable/);
  assert.equal((await rows("SELECT * FROM exchange_request_receipts")).length, 0, "a refused receipt leaves nothing behind");
  const first = await attach(legs[0].id, "a");
  assert.ok((await get(a.id)).evidence_submitted_at, "the first receipt already protects the request from expiring");
  assert.equal(await shown(), null, "the customer still sees that one account is waiting");
  const second = await attach(legs[1].id, "a");
  assert.equal(second.id, first.id, "one file showing both transfers is stored once");
  assert.ok(await shown());
  assert.equal((await rows("SELECT * FROM exchange_request_match_leg_receipts")).length, 2);
});

// Customers whose AUD is already in our account (migration 76).
const payUs = async (r, account = AUD) => {
  const approved = await approve(r);
  return rpc("SELECT finalize_exchange_request_funds($1,$2,$3,$4,$5) AS result", [ADMIN, r.id, approved.version, randomUUID(), { send_email: false, date_jalali: "1405/10/01",
    final_funding_total: r.quote.funding_total, final_recipient_amount: r.quote.recipient_amount, receiver_account_id: account }]);
};
const completeOrdinary = r => rpc("SELECT transition_exchange_request($1,$2,$3,$4,'reconcile_complete',$5) AS result", [ADMIN, r.id, r.version, randomUUID(),
  { send_email: false, date_jalali: "1405/10/01", settlement_reference: randomUUID(), payer_account_id: IRT, receiver_account_id: AUD, transfer_method: "free" }]);

test("a customer whose AUD we already hold: the Toman goes straight to their recipient and nobody is paid twice", async () => {
  let a = await ali(3000), s = await payUs(await sara(600)), h = await payUs(await sara(500, HAMED, MINA));
  assert.equal(s.status, "ready"); assert.equal(s.funding_status, "confirmed");
  a = await approveWithMatch(a, [s, h]);
  const legs = await rows("SELECT * FROM exchange_request_match_legs ORDER BY position");
  assert.ok(legs.every(l => l.payer_request_id === a.id), "customers who already paid make no further transfer");
  assert.deepEqual(legs.map(l => l.payee_request_id), [s.id, h.id, null], "our account is the last one shown");
  assert.equal(legs.reduce((sum, l) => sum + Number(l.amount), 0), a.quote.funding_total);

  // Until Ali's payment is verified, Sara's payout cannot be completed, repeated or refunded.
  await rejected(() => completeMatched(s), /is not verified yet/);
  await rejected(() => completeOrdinary(s), /Complete it with the direct settlement form/);
  await rejected(() => finalizeMatched(s), /already confirmed/);
  await rejected(() => rpc("SELECT transition_exchange_request($1,$2,$3,$4,'reject',$5) AS result", [ADMIN, s.id, s.version, randomUUID(), { send_email: false, message: "Rejected" }]), /Release the direct settlement/);

  a = await finalizeMatched(a, { own_account_id: IRT });
  await completeMatched(await get(s.id));
  await rejected(() => completeMatched(a), /Choose the account we paid the rest from/);
  await completeMatched(a, { shortfall_account_id: AUD });
  await completeMatched(await get(h.id));
  assert.equal((await one("SELECT status FROM exchange_request_matches")).status, "settled");
  const totals = await balances();
  assert.equal(totals[await clearing("AUD")] ?? 0, 0);
  assert.equal(totals[await clearing("IRT")] ?? 0, 0);
  assert.equal(totals[AUD], s.quote.funding_total + h.quote.funding_total - a.quote.recipient_amount);
  assert.equal(totals[IRT], a.quote.funding_total - s.quote.recipient_amount - h.quote.recipient_amount);
  const trades = await rows("SELECT amount_aud,amount_toman FROM ledger WHERE entry_type='trade' ORDER BY amount_aud");
  assert.deepEqual(trades.map(t => [Number(t.amount_aud), Number(t.amount_toman)]),
    [h, s, a].map(r => [r.quote.raw_amount_aud, r.quote.equivalent_toman]));
});

test("a small Toman payer covers part of a received-AUD payout and we send only the rest", async () => {
  let a = await ali(300); const s = await payUs(await sara(1000));
  a = await approveWithMatch(a, [s]);
  assert.equal((await rows("SELECT * FROM exchange_request_match_legs")).length, 1, "nothing is left for our Toman account");
  a = await finalizeMatched(a);
  await rejected(() => completeMatched(s), /Choose the account we paid the rest from/);
  await completeMatched(s, { shortfall_account_id: IRT });
  await completeMatched(a, { shortfall_account_id: AUD });
  const totals = await balances();
  assert.equal(totals[await clearing("AUD")] ?? 0, 0);
  assert.equal(totals[await clearing("IRT")] ?? 0, 0);
  assert.equal(totals[IRT], a.quote.funding_total - s.quote.recipient_amount);
});

test("when the Toman payer never pays, a customer whose AUD we hold is paid by us as usual", async () => {
  let a = await ali(3000); const s = await payUs(await sara(600));
  a = await approveWithMatch(a, [s]);
  await cancel(a, ALI);
  assert.equal((await one("SELECT status FROM exchange_request_matches")).status, "released");
  assert.equal((await completeOrdinary(await get(s.id))).status, "completed");
  let b = await ali(3000); const h = await payUs(await sara(500, HAMED, MINA));
  b = await approveWithMatch(b, [h]);
  const id = (await one("SELECT id FROM exchange_request_matches WHERE anchor_request_id=$1", [b.id])).id;
  assert.equal((await rpc("SELECT release_exchange_request_match($1,$2,$3) AS result", [ADMIN, id, "Pays us instead"])).status, "released");
});

test("a customer is shown at most three accounts, and the options trade transfers for less money through us", async () => {
  const a = await ali(3000), s = await payUs(await sara(600)), h = await payUs(await sara(500, HAMED, MINA)), k = await payUs(await sara(540, HAMED, MINA));
  await rejected(() => approveWithMatch(a, [s, h, k]), /at most three accounts/);
  const waiting = await approve(await sara(800));
  assert.match(matching.matchIneligibility(waiting, "counterpart"), /waiting for approval/, "already given our account number, not paid yet");
  await rejected(() => approveWithMatch(a, [waiting]), /only requests waiting for approval/);
  const options = matching.suggestMatches(a, [s, h, k, waiting]);
  const pair = options[0];
  assert.equal(pair.counterparts.length, 2, "the option that sends us least comes first, even with one more transfer");
  assert.deepEqual(options.find(option => option.counterparts.length === 1).counterparts.map(r => r.id), [s.id], "the option with the fewest transfers is still offered");
  assert.deepEqual(new Set(pair.counterparts.map(r => r.id)), new Set([s.id, k.id]));
  assert.ok(options.every(option => option.transfersByRequest[a.id] <= matching.MAX_ACCOUNTS_PER_PAYER));
  for (const option of options) assert.equal(option.legs.at(-1).payeeRequestId, null, "our account comes last");
  assert.ok((await approveWithMatch(a, pair.counterparts)).payment_approved_at);
});

test("two requests with one recipient: the customer makes one transfer for the total, with one receipt", async () => {
  let a = await ali(3000); const s = await payUs(await sara(600)), t = await payUs(await sara(500)), h = await payUs(await sara(550, HAMED, MINA));
  const option = matching.suggestMatches(a, [s, t])[0];
  assert.equal(option.counterparts.length, 2); assert.equal(option.legs.length, 3); assert.equal(option.transfersByRequest[a.id], 2);
  assert.equal(matching.suggestMatches(a, [s, h])[0].transfersByRequest[a.id], 3, "different recipients stay separate");
  a = await approveWithMatch(a, option.counterparts);
  const legs = await rows("SELECT * FROM exchange_request_match_legs ORDER BY position");
  assert.equal(legs.length, 3, "each request keeps its own record");
  const shown = matching.sameAccountGroups(legs.map(l => ({ id: l.id, amount: Number(l.amount), account: l.account_snapshot, direct: !!l.payee_request_id, receiptIds: [] })), l => l.direct).map(matching.mergedLeg);
  assert.deepEqual(shown.map(l => [l.direct, l.amount]), [[true, s.quote.recipient_amount + t.quote.recipient_amount], [false, a.quote.funding_total - s.quote.recipient_amount - t.quote.recipient_amount]]);

  const link = compile("lib/requests/match-receipts.ts", { "./matching": matching });
  const source = { from: table => ({ select: columns => ({ in: async (column, values) => ({ data: await rows(`SELECT ${columns} FROM ${table} WHERE ${column}::text = ANY($1)`, [values]), error: null }) }) }) };
  const attach = async (leg, sha) => {
    const id = randomUUID(), path = `${ALI}/${a.id}/${id}.pdf`;
    await db.query("INSERT INTO storage.objects(bucket_id,name) VALUES('exchange-request-receipts',$1)", [path]);
    return rpc("SELECT attach_matched_request_receipt($1,$2,$3,$4,'receipt.pdf','application/pdf',2048,$5,$3,$6) AS result", [ALI, a.id, id, path, sha.repeat(64), leg]);
  };
  const waiting = async () => (await link.withMissingReceipts(source, [await get(a.id)]))[0].evidence_submitted_at === null;
  await attach(shown[0].id, "a"); assert.equal(await waiting(), true, "our account still needs its receipt");
  await attach(shown[1].id, "b"); assert.equal(await waiting(), false, "the shared account needs only one receipt");

  a = await finalizeMatched(await get(a.id), { own_account_id: IRT });
  await completeMatched(await get(s.id)); await completeMatched(await get(t.id)); await completeMatched(a, { shortfall_account_id: AUD });
  assert.equal((await one("SELECT status FROM exchange_request_matches")).status, "settled");
  const totals = await balances();
  assert.equal(totals[await clearing("IRT")] ?? 0, 0); assert.equal(totals[await clearing("AUD")] ?? 0, 0);
  assert.equal(totals[IRT], a.quote.funding_total - s.quote.recipient_amount - t.quote.recipient_amount);
});

// Toman payers whose money has arrived: a new AUD payer pays their recipient (migration 77).
const release = (id, reason = "Pays us instead") => rpc("SELECT release_exchange_request_match($1,$2,$3) AS result", [ADMIN, id, reason]);
const matchOf = async (r, prefunded) => (await one("SELECT match_id FROM exchange_request_match_members WHERE request_id=$1 AND prefunded=$2", [r.id, prefunded])).match_id;
const completeWith = (r, payer, receiver) => rpc("SELECT transition_exchange_request($1,$2,$3,$4,'reconcile_complete',$5) AS result", [ADMIN, r.id, r.version, randomUUID(),
  { send_email: false, date_jalali: "1405/10/01", settlement_reference: randomUUID(), payer_account_id: payer, receiver_account_id: receiver, transfer_method: "free" }]);
const directPaid = async r => Number((await one("SELECT exchange_request_direct_total($1) AS n", [r.id])).n);
/** As the site reads it: the request with what other customers already pay to its recipient. */
const fresh = async r => ({ ...await get(r.id), directPaid: await directPaid(r) });
const settledCleanly = async () => {
  const totals = await balances();
  assert.equal(totals[await clearing("AUD")] ?? 0, 0); assert.equal(totals[await clearing("IRT")] ?? 0, 0);
  assert.ok((await rows("SELECT status FROM exchange_request_matches")).every(m => m.status === "settled"));
  return totals;
};

test("a new AUD payer pays the recipient of a Toman payer whose Toman is in our account; we send only the rest", async () => {
  const a = await payUs(await ali(1600), IRT); let v = await sara(1300);
  assert.equal(a.status, "ready");
  const [option] = matching.suggestMatches(v, [a]);
  assert.deepEqual(option.legs, [{ payerRequestId: v.id, payeeRequestId: a.id, currency: "AUD", amount: 1300 }]);
  assert.equal(option.shortfallByRequest[a.id], a.quote.recipient_amount - 1300);
  assert.equal(option.shortfallByRequest[v.id], v.quote.recipient_amount, "we still pay the AUD payer's own recipient in Iran");
  v = await approveWithMatch(v, [a]);
  const legs = await rows("SELECT * FROM exchange_request_match_legs");
  assert.equal(legs.length, 1); assert.equal(legs[0].account_snapshot.account_name, "Neda Karimi"); assert.equal(legs[0].account_snapshot.bsb, "032118");

  // Until the AUD is verified, Ali's recipient cannot be paid, repeated or refunded by us.
  await rejected(() => completeMatched(a, { shortfall_account_id: AUD }), /is not verified yet/);
  await rejected(() => completeWith(a, AUD, IRT), /Complete it with the direct settlement form/);
  await rejected(() => finalizeMatched(a), /already confirmed/);
  v = await finalizeMatched(v);
  assert.equal(v.funding_status, "confirmed");
  await rejected(() => completeMatched(a), /Choose the account we paid the rest from/);
  await completeMatched(a, { shortfall_account_id: AUD });
  await completeMatched(v, { shortfall_account_id: IRT });
  const totals = await settledCleanly();
  assert.equal(totals[AUD], 1300 - a.quote.recipient_amount, "only the rest left our AUD account");
  assert.equal(totals[IRT], a.quote.funding_total - v.quote.recipient_amount);
  const trades = await rows("SELECT amount_aud,amount_toman FROM ledger WHERE entry_type='trade' ORDER BY amount_aud");
  assert.deepEqual(trades.map(t => [Number(t.amount_aud), Number(t.amount_toman)]), [v, a].map(r => [r.quote.raw_amount_aud, r.quote.equivalent_toman]));
});

test("a Toman payer who already paid another customer's recipient can still have their own recipient paid", async () => {
  // The first real case: Pardis paid Naser's recipient, then Vahid could have paid Pardis's.
  const s = await payUs(await sara(600)); let a = await ali(1600), v = await sara(1300, HAMED, MINA);
  a = await approveWithMatch(a, [s]);
  await rejected(() => approveWithMatch(v, [a], { expected: [] }), /already used/);
  a = await finalizeMatched(a, { own_account_id: IRT });
  v = await approveWithMatch(v, [await fresh(a)]);
  assert.equal((await rows("SELECT * FROM exchange_request_match_members WHERE request_id=$1", [a.id])).length, 2);
  await rejected(() => completeMatched(a, { shortfall_account_id: AUD }), /is not verified yet/);
  await completeMatched(s);
  assert.deepEqual((await rows("SELECT status FROM exchange_request_matches")).map(m => m.status), ["active", "active"]);
  v = await finalizeMatched(v);
  // The recipient side is used once: nobody else can be sent to it.
  const later = await sara(200);
  await rejected(async () => approveWithMatch(later, [await fresh(a)], { expected: [] }), /already used/);
  await completeMatched(a, { shortfall_account_id: AUD });
  await completeMatched(v, { shortfall_account_id: IRT });
  const totals = await settledCleanly();
  assert.equal(totals[AUD], s.quote.funding_total + 1300 - a.quote.recipient_amount);
  assert.equal(totals[IRT], a.quote.funding_total - s.quote.recipient_amount - v.quote.recipient_amount);
});

test("after paying directly, the AUD payer's own recipient can still be paid by a later Toman payer", async () => {
  const a = await payUs(await ali(1600), IRT); let v = await sara(1300), g = await submit(HAMED, NEDA_H, { txType: "buy_aud", amount: 3000, rate: 176000 });
  v = await approveWithMatch(v, [a]);
  await rejected(async () => approveWithMatch(g, [await fresh(v)], { expected: [] }), /already used/);
  v = await finalizeMatched(v);
  const [option] = matching.suggestMatches(g, [await fresh(v)]);
  assert.equal(option.legs[0].amount, v.quote.recipient_amount);
  g = await approveWithMatch(g, [await fresh(v)]);
  await rejected(() => completeMatched(v, { shortfall_account_id: IRT }), /is not verified yet/);
  g = await finalizeMatched(g, { own_account_id: IRT });
  await completeMatched(v);
  await completeMatched(a, { shortfall_account_id: AUD });
  await completeMatched(g, { shortfall_account_id: AUD });
  const totals = await settledCleanly();
  assert.equal(totals[IRT], a.quote.funding_total + g.quote.funding_total - v.quote.recipient_amount);
  assert.equal(totals[AUD], 1300 - a.quote.recipient_amount - g.quote.recipient_amount);
});

test("a partly covered recipient gets only what is still missing, and a covered one is not offered", async () => {
  // Sara pays 1,500 of Ali's 2,000 inside their match; Hamed's 800 can cover only the last 500.
  let a = await ali(2000), s = await sara(1500), h = await sara(800, HAMED, MINA);
  a = await approveWithMatch(a, [s]); a = await finalizeMatched(a, { own_account_id: IRT });
  const left = await fresh(a);
  assert.equal(left.directPaid, 1500);
  const [option] = matching.suggestMatches(h, [left]);
  assert.deepEqual(option.legs.map(leg => [leg.payeeRequestId, leg.amount]), [[a.id, 500], [null, 300]]);
  await rejected(() => approveWithMatch(h, [{ ...left, directPaid: 0 }]), /MATCH_CHANGED/);
  h = await approveWithMatch(h, [left]);
  s = await finalizeMatched(await approve(await get(s.id)));
  h = await finalizeMatched(h, { own_account_id: AUD });
  await completeMatched(a); await completeMatched(s); await completeMatched(h, { shortfall_account_id: IRT });
  const totals = await settledCleanly();
  assert.equal(totals[AUD], 300);

  let b = await ali(2000); const t = await sara(2000);
  b = await approveWithMatch(b, [t]); b = await finalizeMatched(b, { own_account_id: IRT });
  const covered = await fresh(b), extra = await sara(400, HAMED, MINA);
  assert.equal(matching.suggestMatches(extra, [covered]).length, 0);
  await rejected(() => approveWithMatch(extra, [covered], { expected: [] }), /already paid directly/);
});

test("unsafe pairs are refused, and a released AUD payer leaves the recipient to us", async () => {
  const unpaid = await ali(1600), v = await sara(1300);
  assert.equal(matching.suggestMatches(v, [unpaid]).length, 0, "the Toman must have arrived first");
  await rejected(() => approveWithMatch(v, [unpaid], { expected: [] }), /must pay in AUD/);
  const other = await payUs(await sara(500, HAMED, MINA));
  await rejected(() => approveWithMatch(v, [other], { expected: [] }), /same direction/);
  const own = await payUs(await submit(SARA, SARA_AUD, { txType: "buy_aud", amount: 900, rate: 176000 }), IRT);
  await rejected(() => approveWithMatch(v, [own], { expected: [] }), /same customer/);

  // Toman in our account: after a release the payout is an ordinary one.
  const a = await payUs(unpaid, IRT); const approved = await approveWithMatch(v, [a]);
  await cancel(approved, SARA);
  assert.equal((await one("SELECT status FROM exchange_request_matches WHERE anchor_request_id=$1", [v.id])).status, "released");
  assert.equal((await completeWith(await get(a.id), AUD, IRT)).status, "completed");

  // Toman already used in a match: after a release that match still pays the recipient in full.
  let b = await ali(1600); const s = await payUs(await sara(600)), w = await sara(1300, HAMED, MINA);
  b = await approveWithMatch(b, [s]); b = await finalizeMatched(b, { own_account_id: IRT });
  await approveWithMatch(w, [await fresh(b)]);
  await release(await matchOf(b, true));
  await rejected(() => release(b.id), /unavailable/);
  assert.equal(await directPaid(b), 0);
  const done = await completeMatched(b, { shortfall_account_id: AUD });
  assert.equal(done.status, "completed");
  assert.equal(Number((await one("SELECT amount_aud FROM ledger WHERE notes LIKE $1", [`%${b.reference_code}: rest paid%`])).amount_aud), b.quote.recipient_amount);
});

test("an international payment: the Toman goes to recipients of customers whose AUD arrived, and only we pay the institution", async () => {
  let school = await submit(ALI, NEDA, { txType: "buy_aud", amount: 2500, rate: 189000, institution: true });
  const unpaid = await sara(1300);
  assert.equal(matching.suggestMatches(school, [unpaid]).length, 0);
  await rejected(() => approveWithMatch(school, [unpaid], { expected: [] }), /must arrive before it can be matched with an international payment/);

  let s = await payUs(unpaid);
  const [option] = matching.suggestMatches(school, [s]);
  assert.deepEqual(option.legs.map(leg => [leg.payeeRequestId, leg.currency, leg.amount]), [[s.id, "IRT", s.quote.recipient_amount], [null, "IRT", school.quote.funding_total - s.quote.recipient_amount]]);
  assert.equal(option.shortfallByRequest[school.id], 2500, "we pay the institution in full");
  school = await approveWithMatch(school, [s]);
  assert.equal(school.status, "awaiting_funds");
  await rejected(() => completeMatched(s), /is not verified yet/);
  school = await finalizeMatched(school, { own_account_id: IRT });

  // No other customer is ever sent to the institution.
  const later = await sara(900, HAMED, MINA);
  assert.equal(matching.suggestMatches(later, [await fresh(school)]).length, 0);
  await rejected(async () => approveWithMatch(later, [await fresh(school)], { expected: [] }), /paid out by us only/);

  await completeMatched(s);
  await rejected(() => completeMatched(school), /Choose the account we paid the rest from/);
  const done = await completeMatched(school, { shortfall_account_id: AUD });
  assert.equal(done.status, "completed");
  // An institution has no account holder name: our payout is recorded under its own name.
  const payout = await one("SELECT recipient,amount_aud,amount_toman FROM ledger WHERE notes LIKE $1", [`%${school.reference_code}: rest paid%`]);
  assert.deepEqual([payout.recipient, Number(payout.amount_aud), Number(payout.amount_toman)], ["Synthetic School", 2500, 0]);
  const totals = await settledCleanly();
  assert.equal(totals[IRT], school.quote.funding_total - s.quote.recipient_amount);
  assert.equal(totals[AUD], s.quote.funding_total - 2500);
});

// ---- Editable amounts (migration 81, Pezhman 26 Dec 2026) ----
const legRows = async payer => rows("SELECT id,payee_request_id,currency,amount::float8 AS amount,agreed_amount::float8 AS agreed_amount,verified_at,ledger_id FROM exchange_request_match_legs WHERE payer_request_id=$1 ORDER BY position", [payer.id]);
const approveEdited = (anchor, counterparts, limits) => {
  const plan = matching.computeMatchLegs(anchor, counterparts, limits);
  assert.ok(plan.valid);
  return rpc("SELECT approve_exchange_request_with_match($1,$2,$3,$4,$5) AS result", [ADMIN, anchor.id, anchor.version, randomUUID(), { send_email: false, counterpart_ids: counterparts.map(r => r.id),
    expected_legs: plan.legs.map(leg => ({ payer: leg.payerRequestId, payee: leg.payeeRequestId, currency: leg.currency, amount: leg.amount })),
    amounts: limits.map(limit => ({ payer: limit.payerRequestId, payee: limit.payeeRequestId, amount: limit.amount })) }]);
};
const received = async (payer, amounts) => (await legRows(payer)).map((leg, index) => ({ id: leg.id, amount: amounts[index] ?? leg.amount }));
async function transitEmpty() {
  const totals = await balances();
  assert.equal(totals[await clearing("AUD")] ?? 0, 0, "AUD transit account ends at 0");
  assert.equal(totals[await clearing("IRT")] ?? 0, 0, "Toman transit account ends at 0");
  return totals;
}

test("the admin can lower what a customer pays to each account; the rest comes to our own account", async () => {
  let a = await ali(), s = await sara();
  const most = matching.computeMatchLegs(a, [s]);
  const limits = [{ payerRequestId: a.id, payeeRequestId: s.id, amount: 300000000 }, { payerRequestId: s.id, payeeRequestId: a.id, amount: 1500 }];
  assert.ok(most.legs.find(l => l.payerRequestId === a.id && l.payeeRequestId === s.id).amount > 300000000, "the default is the most possible");
  a = await approveEdited(a, [s], limits);
  assert.deepEqual((await legRows(a)).map(l => l.amount), [300000000, a.quote.funding_total - 300000000]);
  assert.deepEqual((await legRows(s)).map(l => l.amount), [1500, 500]);
  a = await finalizeMatched(a, { own_account_id: IRT });
  s = await approve(await get(s.id)); s = await finalizeMatched(s, { own_account_id: AUD });
  await completeMatched(await get(a.id), { shortfall_account_id: AUD });
  await completeMatched(await get(s.id), { shortfall_account_id: IRT });
  const totals = await transitEmpty();
  assert.equal(totals[AUD], s.quote.funding_total - a.quote.recipient_amount);
  assert.equal(totals[IRT], a.quote.funding_total - s.quote.recipient_amount);
});

test("a lowered amount moves to the next recipient first, and an amount above the maximum is refused", async () => {
  const a = await ali(3000), s = await payUs(await sara(2000)), h = await payUs(await sara(1500, HAMED, MINA));
  const full = matching.computeMatchLegs(a, [s, h]), toSara = full.legs[0].amount, toHamed = full.legs[1].amount;
  assert.ok(toHamed < h.quote.recipient_amount, "Hamed's recipient is only partly covered");
  const sides = [a, s, h].map(matching.matchSide), key = matching.transferKey(a.id, [s.id]), other = matching.transferKey(a.id, [h.id]);
  const lower = matching.editMatch(sides, { [key]: String(toSara - 10000000) });
  assert.equal(lower.maximum[key], toSara); assert.equal(lower.maximum[other], toHamed + 10000000);
  assert.deepEqual(lower.plan.legs.map(l => l.amount), [toSara - 10000000, toHamed + 10000000]);
  assert.equal(matching.editMatch(sides, { [key]: String(toSara + 1) }).issues[key], "too_much");
  for (const wrong of ["", "0", "12.5", "abc"]) assert.equal(matching.editMatch(sides, { [key]: wrong }).issues[key], "invalid");
  const saved = await approveEdited(a, [s, h], lower.limits);
  assert.deepEqual((await legRows(saved)).map(l => l.amount), lower.plan.legs.map(l => l.amount));
});

test("two requests with one recipient are lowered together, and neither may drop out", async () => {
  const a = await ali(3000), s = await payUs(await sara(600)), t = await payUs(await sara(500));
  const sides = [a, s, t].map(matching.matchSide), key = matching.transferKey(a.id, [s.id, t.id]);
  const edited = matching.editMatch(sides, { [key]: "150000000" });
  assert.equal(edited.maximum[key], s.quote.recipient_amount + t.quote.recipient_amount);
  assert.deepEqual(edited.plan.legs.map(l => l.amount), [s.quote.recipient_amount, 150000000 - s.quote.recipient_amount, a.quote.funding_total - 150000000]);
  assert.equal(matching.editMatch(sides, { [key]: "50000000" }).issues[key], "leaves_one_out");
  assert.deepEqual(matching.splitReceived([{ id: "x", amount: 100 }, { id: "y", amount: 50 }], 80, "IRT"), [{ id: "x", amount: 80 }, { id: "y", amount: 0 }]);
  assert.deepEqual(matching.splitReceived([{ id: "x", amount: 100 }, { id: "y", amount: 50 }], 170, "IRT"), [{ id: "x", amount: 100 }, { id: "y", amount: 70 }]);
});

test("the customer paid less than agreed: the recipients still get their amounts and we pay the rest", async () => {
  let a = await ali(3000); const s = await payUs(await sara(600)), h = await payUs(await sara(500, HAMED, MINA));
  a = await approveWithMatch(a, [s, h]);
  const [toSara, toHamed, toUs] = (await legRows(a)).map(l => l.amount);
  await rejected(async () => finalizeMatched(a, { own_account_id: IRT, leg_amounts: (await received(a, [])).slice(1) }), /MATCH_CHANGED/);
  await rejected(async () => finalizeMatched(a, { own_account_id: IRT, leg_amounts: await received(a, [100.5]) }), /whole Toman/);
  const key = randomUUID(), leg_amounts = await received(a, [toSara - 5000000, toHamed, toUs - 1000000]), before = a;
  a = await finalizeMatched(before, { own_account_id: IRT, leg_amounts }, key);
  assert.equal(a.funding_received, toSara + toHamed + toUs - 6000000); assert.equal(a.quote.recipient_amount, 3000);
  assert.deepEqual((await legRows(a)).map(l => [l.amount, l.agreed_amount]), [[toSara - 5000000, toSara], [toHamed, null], [toUs - 1000000, toUs]]);
  assert.equal((await finalizeMatched(before, { own_account_id: IRT, leg_amounts }, key)).version, a.version, "a retry records nothing again");
  assert.equal((await rows("SELECT id FROM ledger")).length, 1);
  await rejected(() => completeMatched(s), /Choose the account we paid the rest from/);
  await completeMatched(await get(s.id), { shortfall_account_id: IRT });
  await completeMatched(await get(h.id));
  await completeMatched(a, { shortfall_account_id: AUD });
  const totals = await transitEmpty();
  assert.equal(totals[IRT], toUs - 1000000 - 5000000);
  assert.equal((await one("SELECT status FROM exchange_request_matches")).status, "settled");
});

test("the customer paid a recipient more than agreed: that request records it, and a later correction takes it back", async () => {
  let a = await ali(3000); const s = await payUs(await sara(600)), agreed = s.quote.recipient_amount;
  a = await approveWithMatch(a, [s]);
  const [toSara, toUs] = (await legRows(a)).map(l => l.amount);
  a = await finalizeMatched(a, { own_account_id: IRT, leg_amounts: await received(a, [toSara + 250000, toUs]) });
  assert.equal((await get(s.id)).quote.recipient_amount, agreed + 250000); assert.equal((await get(s.id)).status, "ready");
  a = await finalizeMatched(a, { own_account_id: IRT, leg_amounts: await received(a, [toSara, toUs + 250000]) });
  assert.equal((await get(s.id)).quote.recipient_amount, agreed);
  assert.equal((await rows("SELECT id FROM ledger")).length, 1, "the transfer to our account keeps one row");
  a = await finalizeMatched(a, { own_account_id: IRT, leg_amounts: await received(a, [toSara + 100000, toUs]) });
  await completeMatched(await get(s.id));
  await rejected(async () => finalizeMatched(await get(a.id), { own_account_id: IRT, leg_amounts: await received(a, [toSara, toUs]) }), /already completed/);
  await completeMatched(await get(a.id), { shortfall_account_id: AUD });
  const totals = await transitEmpty();
  assert.equal(totals[IRT], toUs);
  assert.equal(Number((await one("SELECT amount_toman FROM ledger WHERE transaction_id=$1 AND entry_type='trade'", [s.transaction_id])).amount_toman), agreed + 100000);
});

test("a transfer that was not made is entered as 0 and leaves the settlement", async () => {
  let a = await ali(3000); const s = await payUs(await sara(600));
  a = await approveWithMatch(a, [s]);
  const [, toUs] = (await legRows(a)).map(l => l.amount), total = a.quote.funding_total;
  await rejected(async () => finalizeMatched(a, { own_account_id: IRT, leg_amounts: await received(a, [0, 0]) }), /Enter the amount this customer paid/);
  a = await finalizeMatched(a, { own_account_id: IRT, leg_amounts: await received(a, [0, total]) });
  assert.deepEqual((await legRows(a)).map(l => [l.payee_request_id, l.amount]), [[null, total]]); assert.ok(toUs < total);
  await completeMatched(await get(s.id), { shortfall_account_id: IRT });
  await completeMatched(a, { shortfall_account_id: AUD });
  const totals = await transitEmpty();
  assert.equal(totals[IRT], total - s.quote.recipient_amount);
});

test("a lower amount for this customer's recipient lowers what the next customer pays there", async () => {
  let a = await ali(), s = await sara();
  a = await approveWithMatch(a, [s]);
  const legs = await legRows(a);
  a = await finalizeMatched(a, { own_account_id: IRT, final_recipient_amount: 1900, leg_amounts: legs.map(l => ({ id: l.id, amount: l.amount })) });
  assert.equal(a.quote.recipient_amount, 1900);
  assert.deepEqual((await legRows(s)).map(l => [l.payee_request_id, l.amount]), [[a.id, 1900], [null, 100]]);
  s = await approve(await get(s.id));
  // Sara has now been shown 1,900: Neda can no longer get less than that.
  await rejected(async () => finalizeMatched(await get(a.id), { own_account_id: IRT, final_recipient_amount: 1800 }), /cannot be lower/);
  s = await finalizeMatched(s, { own_account_id: AUD });
  await completeMatched(await get(a.id)); await completeMatched(s);
  const totals = await transitEmpty();
  assert.equal(totals[AUD], 100);
});

test("the rest we really paid can differ from the agreed one", async () => {
  let a = await ali(300); const s = await payUs(await sara(1000));
  a = await approveWithMatch(a, [s]); a = await finalizeMatched(a);
  const direct = a.quote.funding_total;
  await rejected(() => completeMatched(s, { final_recipient_amount: direct - 1 }), /cannot be lower/);
  const done = await completeMatched(s, { final_recipient_amount: direct + 90000000, shortfall_account_id: IRT });
  assert.equal(done.status, "completed"); assert.equal(done.quote.recipient_amount, direct + 90000000);
  await completeMatched(a, { final_recipient_amount: 305, shortfall_account_id: AUD });
  const totals = await transitEmpty();
  assert.equal(totals[IRT], -90000000); assert.equal(totals[AUD], s.quote.funding_total - 305);
});
