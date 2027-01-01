// Undo a request approval (migration 82): real migrations in an isolated PostgreSQL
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

const UNDO_MIGRATION = "supabase/migrations/20261226_82_undo_request_approval.APPLY_MANUALLY.sql";
const undo = (r, { actor = ADMIN, key = randomUUID(), email = false, message = "Customer asked for more time", version = r.version } = {}) => rpc(
  "SELECT undo_exchange_request_approval($1,$2,$3,$4,$5) AS result", [actor, r.id, version, key, { send_email: email, message }]);
const finalizeOrdinary = r => rpc("SELECT finalize_exchange_request_funds($1,$2,$3,$4,$5) AS result", [ADMIN, r.id, r.version, randomUUID(), { send_email: false, date_jalali: "1405/10/01",
  final_funding_total: r.quote.funding_total, final_recipient_amount: r.quote.recipient_amount, receiver_account_id: AUD }]);
async function attachReceipt(r, actor = SARA) {
  const id = randomUUID(), path = `${actor}/${r.id}/${id}.pdf`;
  await db.query("INSERT INTO storage.objects(bucket_id,name) VALUES('exchange-request-receipts',$1)", [path]);
  return rpc("SELECT attach_exchange_request_receipt($1,$2,$3,$4,'receipt.pdf','application/pdf',2048,$5,$6) AS result", [actor, r.id, id, path, "b".repeat(64), randomUUID()]);
}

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
  await db.exec(read(UNDO_MIGRATION));
  await db.exec(read("supabase/migrations/20261226_83_rematch_released_requests.APPLY_MANUALLY.sql"));
});
after(async () => { await db?.close(); });
beforeEach(async () => { await db.exec("BEGIN"); });
afterEach(async () => { await db.exec("ROLLBACK"); });

test("migration 82 can be applied twice and marks the new milestone as customer-visible", async () => {
  await db.exec(read(UNDO_MIGRATION).replace(/^BEGIN;$/m, "").replace(/^COMMIT;$/m, ""));
  const emitter = (await one("SELECT pg_get_functiondef('public.emit_exchange_request_event(uuid,text,uuid,text)'::regprocedure) AS f")).f;
  assert.equal(emitter.split("'approval_undone',").length - 1, 1);
});

test("an approved, unpaid request goes back to Request approval and a new approval opens a new payment window", async () => {
  let s = await sara();
  s = await approve(s);
  const firstDue = s.funding_due_at;
  assert.ok(s.payment_approved_at); assert.equal(s.status, "awaiting_funds");
  await rejected(() => undo(s, { version: s.version + 1 }), /REQUEST_CONFLICT/);
  await rejected(() => undo(s, { actor: SARA }), /Administrator required/);
  await rejected(() => undo(s, { message: "no" }), /3 to 2000/);
  const key = randomUUID();
  const back = await undo(s, { key });
  assert.equal(back.status, "under_review"); assert.equal(back.version, s.version + 1);
  assert.equal(back.payment_approved_at, null); assert.equal(back.funding_due_at, null); assert.equal(back.clearance_due_at, null);
  assert.equal(back.owner_id, ADMIN); assert.equal(back.funding_status, "unpaid");
  assert.deepEqual(await undo(s, { key }), back, "a retry returns the saved result");
  await rejected(() => undo(s, { key, message: "Another reason" }), /IDEMPOTENCY_CONFLICT/);
  await rejected(async () => undo(await get(s.id)), /not approved/);

  // The customer sees a milestone without the internal reason; email follows the admin's choice.
  const event = await one("SELECT * FROM exchange_request_events WHERE request_id=$1 AND event_type='approval_undone'", [s.id]);
  assert.equal(event.customer_visible, true); assert.equal(event.public_message, null);
  assert.equal(event.internal_message, "Customer asked for more time"); assert.equal(event.status, "under_review");
  const delivery = await one("SELECT * FROM exchange_request_notification_deliveries WHERE event_id=$1", [event.id]);
  assert.equal(delivery.status, "skipped"); assert.equal(delivery.payload_snapshot.payment_instructions, undefined);
  const audit = await one("SELECT * FROM audit_logs WHERE action='REQUEST_APPROVAL_UNDONE' AND target_id=$1", [s.id]);
  assert.equal(audit.old_value.status, "awaiting_funds"); assert.equal(audit.new_value.reason, "Customer asked for more time");
  assert.equal((await one("SELECT status FROM transactions WHERE id=$1", [s.transaction_id])).status, "pending");

  // An unapproved request has no deadline to miss.
  await db.query("UPDATE exchange_requests SET created_at=now()-interval '10 days' WHERE id=$1", [s.id]);
  await rpc("SELECT sweep_exchange_request_deadlines() AS result");
  assert.equal((await get(s.id)).status, "under_review");

  const again = await approve(await get(s.id));
  assert.ok(again.payment_approved_at); assert.equal(again.status, "awaiting_funds");
  assert.ok(Date.parse(again.funding_due_at) >= Date.parse(firstDue));
  const emailed = await undo(again, { email: true });
  const second = await one("SELECT d.status FROM exchange_request_notification_deliveries d JOIN exchange_request_events e ON e.id=d.event_id WHERE e.request_id=$1 AND e.event_type='approval_undone' ORDER BY e.sequence DESC LIMIT 1", [s.id]);
  assert.equal(second.status, "pending"); assert.equal(emailed.status, "under_review");
});

test("an open question to the customer stays open when the approval is undone", async () => {
  let s = await approve(await sara());
  s = await rpc("SELECT transition_exchange_request($1,$2,$3,$4,'request_info',$5) AS result", [ADMIN, s.id, s.version, randomUUID(), { send_email: false, message: "Please confirm the recipient's name" }]);
  const back = await undo(s);
  assert.equal(back.status, "action_required"); assert.equal(back.customer_action_required, "Please confirm the recipient's name");
  assert.equal(back.payment_approved_at, null);
});

test("refused once money may have moved: a receipt, recorded funds or a later step", async () => {
  const withReceipt = await approve(await sara());
  await attachReceipt(withReceipt);
  await rejected(async () => undo(await get(withReceipt.id)), /already sent a payment receipt/);

  const paid = await finalizeOrdinary(await approve(await sara(2000, HAMED, MINA)));
  assert.equal(paid.status, "ready");
  await rejected(() => undo(paid), /still waiting for the customer's payment/);
  assert.ok((await get(paid.id)).payment_approved_at);
});

const payUs = async r => finalizeOrdinary(await approve(r));
const completeOrdinary = r => rpc("SELECT transition_exchange_request($1,$2,$3,$4,'reconcile_complete',$5) AS result", [ADMIN, r.id, r.version, randomUUID(),
  { send_email: false, date_jalali: "1405/10/01", settlement_reference: randomUUID(), payer_account_id: IRT, receiver_account_id: AUD, transfer_method: "free" }]);

test("direct settlement: undoing the Toman payer's approval releases the match, and both continue with our accounts", async () => {
  let a = await ali(), s = await sara();
  a = await approveWithMatch(a, [s]);
  const match = await one("SELECT * FROM exchange_request_matches");
  a = await undo(a, { message: "Pay our account instead" });
  assert.equal(a.payment_approved_at, null); assert.equal(a.status, "under_review");
  const released = await one("SELECT * FROM exchange_request_matches WHERE id=$1", [match.id]);
  assert.equal(released.status, "released"); assert.equal(released.released_by, ADMIN);
  assert.equal(released.release_reason, "Approval undone: Pay our account instead");
  const audit = await one("SELECT new_value FROM audit_logs WHERE action='REQUEST_APPROVAL_UNDONE' AND target_id=$1", [a.id]);
  assert.deepEqual(audit.new_value.released_matches, [match.id]);
  // Both can be matched again (migration 83); approving without a match is an ordinary approval.
  for (const [r, role] of [[a, "anchor"], [await get(s.id), "counterpart"]]) {
    assert.equal((await one("SELECT exchange_request_match_ineligibility(r,$2) AS reason FROM exchange_requests r WHERE id=$1", [r.id, role])).reason, null);
  }
  a = await approve(a);
  assert.ok(a.payment_approved_at);
  const delivery = await one("SELECT d.payload_snapshot FROM exchange_request_notification_deliveries d JOIN exchange_request_events e ON e.id=d.event_id WHERE d.request_id=$1 AND e.event_type='await_funds' ORDER BY e.sequence DESC LIMIT 1", [a.id]);
  assert.equal(delivery.payload_snapshot.payment_legs, undefined, "the new approval email shows our account only");
  assert.ok((await approve(await get(s.id))).payment_approved_at, "the AUD payer no longer waits for the Toman payer");
});

test("direct settlement with a customer whose AUD we hold: after the undo we pay their recipient ourselves", async () => {
  const s = await payUs(await sara());
  assert.equal(s.status, "ready");
  const a = await approveWithMatch(await ali(), [s]);
  await rejected(async () => completeOrdinary(await get(s.id)), /direct settlement/);
  await undo(a);
  assert.equal((await one("SELECT status FROM exchange_request_matches")).status, "released");
  assert.equal((await completeOrdinary(await get(s.id))).status, "completed");
});

test("direct settlement: after the undo the same two requests can be matched again and settle in full", async () => {
  let a = await approveWithMatch(await ali(), [await sara()]);
  const s = await get((await one("SELECT request_id FROM exchange_request_match_members WHERE role='counterpart'")).request_id);
  const first = (await one("SELECT id FROM exchange_request_matches")).id;
  a = await undo(a);
  a = await approveWithMatch(a, [await get(s.id)]);
  const second = (await one("SELECT id FROM exchange_request_matches WHERE status='active'")).id;
  assert.notEqual(second, first);
  a = await finalizeMatched(a, { own_account_id: IRT });
  const paid = await finalizeMatched(await approve(await get(s.id)));
  assert.equal(paid.funding_status, "confirmed");
  for (const id of [a.id, s.id]) {
    const r = await get(id);
    assert.equal((await rpc("SELECT complete_matched_request($1,$2,$3,$4,'reconcile_complete',$5) AS result",
      [ADMIN, r.id, r.version, randomUUID(), { send_email: false, date_jalali: "1405/10/01", settlement_reference: randomUUID() }])).status, "completed");
  }
  assert.deepEqual(Object.fromEntries((await db.query("SELECT id,status FROM exchange_request_matches")).rows.map(m => [m.id, m.status])), { [first]: "released", [second]: "settled" });
});

test("direct settlement: refused after a receipt for a direct transfer or once money moved", async () => {
  let a = await ali(), s = await sara();
  a = await approveWithMatch(a, [s]);
  const leg = await one("SELECT id FROM exchange_request_match_legs WHERE payer_request_id=$1 ORDER BY position LIMIT 1", [a.id]);
  const id = randomUUID(), path = `${ALI}/${a.id}/${id}.pdf`;
  await db.query("INSERT INTO storage.objects(bucket_id,name) VALUES('exchange-request-receipts',$1)", [path]);
  await rpc("SELECT attach_matched_request_receipt($1,$2,$3,$4,'receipt.pdf','application/pdf',2048,$5,$3,$6) AS result", [ALI, a.id, id, path, "c".repeat(64), leg.id]);
  await rejected(async () => undo(await get(a.id)), /already sent a payment receipt/);

  // Once the Toman payer's money is verified, neither approval can be undone.
  a = await finalizeMatched(await get(a.id), { own_account_id: IRT });
  await rejected(() => undo(a), /still waiting for the customer's payment/);
  s = await approve(await get(s.id));
  await rejected(() => undo(s), /Money has already moved in this direct settlement/);
  assert.ok((await get(s.id)).payment_approved_at);
  assert.equal((await one("SELECT status FROM exchange_request_matches")).status, "active");
});
