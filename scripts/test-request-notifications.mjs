// Offline only: real PostgreSQL functions in PGlite and mocked mail delivery.
// No env files, real accounts, database connections or email sends are used.
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { test } from "node:test";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { PDFDocument } from "pdf-lib";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
function compile(file, dependencies = {}) {
  const source = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const compiledModule = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename: file })((id) => {
    if (id in dependencies) return dependencies[id];
    if (id.startsWith("node:") || ["pdf-lib", "@pdf-lib/fontkit", "resend"].includes(id)) return require(id);
    throw new Error(`Unexpected dependency ${id}`);
  }, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}
const receipts = compile("lib/requests/receipt.ts", { "./receipt-scene": compile("lib/requests/receipt-scene.ts") });
const configuration = compile("lib/requests/notification-config.ts");
const googleReview = compile("lib/google-review.ts");
const templates = compile("lib/requests/notification-template.ts", { "./receipt": receipts, "./notification-config": configuration, "../google-review": googleReview, "./matching": compile("lib/requests/matching.ts"), "./deposit-guide": compile("lib/requests/deposit-guide.ts") });
const notifications = compile("lib/requests/notifications.ts", {
  "./receipt": receipts, "./notification-template": templates, "./notification-config": configuration,
  "@supabase/supabase-js": { createClient() { throw new Error("Live database connections forbidden in tests"); } },
});
const requestId = "10000000-0000-4000-8000-000000000001";
const transactionId = "20000000-0000-4000-8000-000000000001";
const deliveryId = "30000000-0000-4000-8000-000000000001";
const settings = { from: "Zarman <test@example.test>", siteUrl: "https://example.test" };
const completion = {
  version: 1, request_id: requestId, transaction_id: transactionId, reference_code: "ZE123456",
  completed_at: "2026-09-13T01:00:00.000Z", sender_name: "Test Sender", recipient_name: "علی رضایی",
  funding_currency: "AUD", funding_total: 1025, recipient_currency: "IRT", recipient_amount: 100000000,
  base_fee_aud: 0, priority_fee_aud: 25, priority_fee_amount: 25, priority_fee_status: "paid",
  applied_rate: 100000, service_tier: "priority",
};
function delivery(overrides = {}) {
  return { id: deliveryId, request_id: requestId, audience: "customer", recipient_email: "customer@example.test",
    locale: "en", reference: "ZE123456", workflow_status: "awaiting_funds", event_type: "await_funds",
    requested_tier: "priority", priority_fee_aud: 25, created_at: "2026-09-13T01:00:00Z",
    attempts: 1, first_attempt_at: null, rendered_payload: null, template_version: null,
    payload_snapshot: { payment_instructions: "Account: Zarman\nBSB: 000000\nNumber: 123456", funding_currency: "AUD", funding_total: 1025 },
    ...overrides };
}

test("funding emails use English instructions and the transaction code for every stored locale", () => {
  for (const locale of ["en", "fa"]) {
    const result = templates.renderRequestNotification(delivery({ locale }), settings);
    assert.match(result.text, /ZE123456/);
    assert.match(result.text, /BSB: 000000/);
    assert.match(result.text, /1,025\.00/);
    assert.match(result.text, /starts only after funds are confirmed received/);
    assert.match(result.text, /24 hours/);
    assert.match(result.text, /Transaction code: ZE123456/);
    assert.match(result.html, new RegExp(`/en/dashboard/requests/${requestId}`));
  }
  assert.throws(() => templates.renderRequestNotification(delivery({ payload_snapshot: {} }), settings), /funding_instructions/);
  assert.throws(() => templates.renderRequestNotification(delivery({ recipient_email: "victim@example.test\r\nBcc: other@example.test" }), settings), /recipient_unavailable/);
  assert.throws(() => templates.validatedRequestSiteUrl("http://example.test"), /invalid_site_url/);
  assert.throws(() => templates.validatedRequestSiteUrl("https://attacker@example.test"), /invalid_site_url/);
});

test("receipt and status templates escape content and do not confuse upload evidence with cleared funds", () => {
  const receipt = templates.renderRequestNotification(delivery({ event_type: "complete", workflow_status: "completed", payload_snapshot: { receipt: { ...completion, sender_name: "<script>bad()</script>" } } }), settings);
  assert.match(receipt.text, /final PDF receipt is attached/);
  assert.match(receipt.text, /Your transfer was successful/);
  assert.doesNotMatch(receipt.html, /<script>/);
  assert.match(receipt.html, /&lt;script&gt;/);
  assert.throws(() => templates.renderRequestNotification(delivery({ event_type: "complete", workflow_status: "completed" }), settings), /completion_receipt_unavailable/);
  const uploaded = templates.renderRequestNotification(delivery({ event_type: "receipt_uploaded" }), settings);
  assert.match(uploaded.subject, /Receipt submitted.*checking your payment/);
  assert.match(uploaded.text, /will confirm when funds have cleared/);
});

test("bank delay advice is conditional on the incoming currency and ends after funds confirmation", () => {
  for (const locale of ["en", "fa"]) {
    const aud = templates.renderRequestNotification(delivery({ locale }), settings);
    assert.match(aud.text, /do not impose a 24-hour wait/);
    assert.doesNotMatch(aud.text, /700|۷۰۰/);
    const irt = templates.renderRequestNotification(delivery({ locale, payload_snapshot: {
      payment_instructions: "Test bank", funding_currency: "IRT", funding_total: 234675000,
    } }), settings);
    assert.doesNotMatch(irt.text, /24|۲۴|Satna|ساتنا/);
    assert.match(irt.text, /incoming Toman payment/);
    for (const event_type of ["ready", "resume_funded_request", "start_processing"]) {
      const ready = templates.renderRequestNotification(delivery({ event_type, workflow_status: "ready", locale }), settings);
      assert.doesNotMatch(ready.text, /24|۲۴|first-time/);
    }
  }
});

test("Toman payment emails leave out a saved note that asks for the transaction code; AUD emails keep it", () => {
  const code = "حتماً کد تراکنش را در هر دو بخش Description و Reference انتقال بانکی وارد کنید.";
  const bank = { payment_details: { account_name: "TEST ONLY", iban: "IR000000000000000000000000" }, funding_total: 234675000 };
  const irt = templates.renderRequestNotification(delivery({ payload_snapshot: { ...bank, funding_currency: "IRT", payment_instructions: `${code} Pay from your own account.` } }), settings);
  assert.doesNotMatch(irt.text, /کد تراکنش/); assert.match(irt.text, /Pay from your own account\./);
  const aud = templates.renderRequestNotification(delivery({ payload_snapshot: { payment_details: { account_name: "TEST ONLY", bsb: "000-000", account_number: "1" }, funding_currency: "AUD", funding_total: 1025, payment_instructions: code } }), settings);
  assert.match(aud.text, /کد تراکنش/);
});

test("submission waits for approval and never releases bank details, even from a legacy snapshot", () => {
  for (const locale of ["en", "fa"]) {
    const message = templates.renderRequestNotification(delivery({ event_type: "submitted", workflow_status: "submitted", locale }), settings);
    assert.doesNotMatch(message.text, /BSB|Number: 123456|Account: Zarman|Description Code/mi);
    assert.match(message.text, /Wait for approval/);
    assert.match(message.text, /13 Sept 2026/);
    assert.doesNotMatch(message.text, /[۰-۹]/);
    assert.equal(templates.renderRequestNotification(delivery({ event_type: "submitted", workflow_status: "submitted", locale, payload_snapshot: {} }), settings).to[0], "customer@example.test");
  }
});

test("bank snapshots preserve copy values and consistently use their English instructions", () => {
  const payload_snapshot = {
    payment_details: { account_name: "TEST ONLY", bsb: "000-000", account_number: "00123456" },
    funding_currency: "AUD", funding_total: 1025,
    payment_instructions: "English note only.", payment_instructions_fa: "فقط یادداشت فارسی.",
    iran_banking_notice: "English banking notice.", iran_banking_notice_fa: "یادداشت چرخه بانکی فارسی.",
  };
  const en = templates.renderRequestNotification(delivery({ payload_snapshot }), settings);
  const fa = templates.renderRequestNotification(delivery({ locale: "fa", payload_snapshot }), settings);
  for (const result of [en, fa]) {
    assert.match(result.text, /BSB: 000-000/);
    assert.match(result.text, /00123456/);
  }
  assert.match(en.text, /English note only/);
  assert.deepEqual(fa, en);
  assert.match(fa.text, /English banking notice/);
  assert.doesNotMatch(fa.text, /فقط یادداشت فارسی|یادداشت چرخه بانکی فارسی/);
  assert.match(fa.html, /lang="en" dir="ltr"/);
  const noNote = templates.renderRequestNotification(delivery({ locale: "fa", payload_snapshot: { ...payload_snapshot, payment_instructions: null, iran_banking_notice: undefined } }), settings);
  assert.doesNotMatch(noNote.text, /English|فقط یادداشت فارسی|یادداشت چرخه بانکی فارسی/);
  assert.match(noNote.text, /Iranian payouts follow Satna\/Paya/);
});

test("conversation emails have English subjects, escaped messages and English customer reply links", () => {
  for (const locale of ["en", "fa"]) {
    const result = templates.renderRequestNotification(delivery({ locale, event_type: "admin_message",
      payload_snapshot: { public_message: "<b>Test reply</b>\nSecond line" } }), settings);
    assert.match(result.subject, /Message from Zarman|Customer reply/);
    assert.match(result.html, /&lt;b&gt;Test reply&lt;\/b&gt;/);
    assert.doesNotMatch(result.html, /<b>Test reply/);
    assert.match(result.text, /Test reply/);
    assert.doesNotMatch(result.text, /24 hours|additional fee|Bank clearance/);
    assert.match(result.html, new RegExp(`/en/dashboard/requests/${requestId}`));
  }
});

test("received funds under finance review do not ask the customer to act for either stored locale", () => {
  for (const locale of ["en", "fa"]) for (const workflow_status of ["action_required", "under_review"]) {
    const result = templates.renderRequestNotification(delivery({ locale, workflow_status, event_type: "funds_recorded",
      payload_snapshot: { funds_confirmed_at: "2026-09-15T03:55:16Z", customer_action_required: null } }), settings);
    assert.match(result.subject, /Funds received · under admin review/);
    assert.match(result.text, /No action is needed from you/);
    assert.doesNotMatch(result.text, /Reply on the request page|پاسخ خود را|24 hours|BSB/);
  }
});

test("only an explicit question requires a reply; ordinary admin messages are optional", () => {
  for (const locale of ["en", "fa"]) {
    const optional = templates.renderRequestNotification(delivery({ locale, workflow_status: "action_required", event_type: "admin_message",
      payload_snapshot: { public_message: "Progress update", customer_action_required: null } }), settings);
    assert.match(optional.text, /if needed/);
    assert.doesNotMatch(optional.text, /Reply on the request page|پاسخ خود را/);
    const required = templates.renderRequestNotification(delivery({ locale, workflow_status: "under_review", event_type: "funds_recorded",
      payload_snapshot: { funds_confirmed_at: "2026-09-15T03:55:16Z", customer_action_required: "Please confirm the sender name." } }), settings);
    assert.match(required.text, /Please confirm the sender name/);
    assert.match(required.text, /Reply on the request page/);
    assert.doesNotMatch(required.text, /No action is needed|نیازی به اقدام شما نیست/);
    const legacy = templates.renderRequestNotification(delivery({ locale, workflow_status: "action_required", event_type: "request_info",
      payload_snapshot: { public_message: "Please confirm the sender name." } }), settings);
    assert.match(legacy.text, /Reply on the request page/);
  }
});

test("PDF keeps Persian names and pins metadata to settlement; repeated rendering is deterministic", async () => {
  const first = await receipts.renderRequestReceiptPdf(completion);
  const second = await receipts.renderRequestReceiptPdf(completion);
  assert.deepEqual(first, second);
  const pdf = await PDFDocument.load(first, { updateMetadata: false });
  assert.equal(pdf.getPageCount(), 1);
  assert.equal(pdf.getCreationDate().toISOString(), completion.completed_at);
  assert.equal(pdf.getModificationDate().toISOString(), completion.completed_at);
  assert.match(pdf.getTitle(), /ZE123456/);
  const long = await receipts.renderRequestReceiptPdf({ ...completion, recipient_name: "علی رضایی ".repeat(45) });
  assert.ok((await PDFDocument.load(long)).getPageCount() >= 1);
});

test("an amended transfer prints the approved figures on the same receipt, with no separate corrected version", async () => {
  const approved = { ...completion, funding_total: 120000000, recipient_amount: 1200 };
  assert.deepEqual(
    await receipts.renderRequestReceiptPdf({ ...approved, corrected_at: "2026-10-03T01:00:00Z", revision: 1 }),
    await receipts.renderRequestReceiptPdf(approved),
  );
  assert.notDeepEqual(await receipts.renderRequestReceiptPdf(approved), await receipts.renderRequestReceiptPdf(completion));
});

test("the receipt prints the published identifiers and the agreed notices only", () => {
  const footer = read("components/layout/Footer/Footer.tsx");
  const source = read("lib/requests/receipt.ts");
  for (const identifier of ["ABN 70 692 742 957", "ACN 692 742 957", "IND100907570"]) {
    assert.ok(footer.includes(identifier), `Footer no longer publishes ${identifier}`);
    assert.ok(source.includes(identifier), `Receipt must print ${identifier}`);
  }
  assert.match(source, /reported to AUSTRAC under transaction code \$\{reference\}/);
  assert.doesNotMatch(source, /not registered for GST|tax invoice|valid without a signature|Corrected Remittance/i);
  assert.doesNotMatch(source, /IRANSans|Peyda|borderDashArray/, "The receipt is English-only and has no dotted lines");
});

test("both ways of recording a transfer produce the same receipt from the same fields", () => {
  const row = {
    reason_for_transfer: "Family support لینک پرداخت: https://example.test/pay", promo_code: "WELCOME",
    profiles: [{ mobile_number: "+61 400 000 000", address: "1 Example Street", city: "Sydney", state: "NSW", postcode: "2000" }],
    recipients: { direction: "irt", bank_type: "bank_melli", irt_phone: "+98 900 000 0000", irt_address: "خیابان نمونه", irt_city: "تهران", irt_account_number: "123", card_number: "6037 9900 0000 4321" },
  };
  assert.deepEqual({ ...receipts.receiptContacts(row) }, {
    senderLines: ["+61 400 000 000", "1 Example Street, Sydney, NSW, 2000"],
    recipientLines: ["+98 900 000 0000", "خیابان نمونه, تهران", "Bank Melli / Acc 123 / Card ending 4321"],
    reasonForTransfer: "Family support", promoCode: "WELCOME",
  });
  const toAustralia = receipts.receiptContacts({ recipients: { direction: "aud", bank_name: "NAB", bsb: "083-000", account_number: "12345678", recipient_phone: "+61 411 111 111", residential_city: "Melbourne" } });
  assert.deepEqual([...toAustralia.recipientLines], ["+61 411 111 111", "Melbourne", "NAB / BSB 083-000 / Acc 12345678"]);
  assert.deepEqual({ ...receipts.receiptContacts({}) }, { senderLines: [], recipientLines: [], reasonForTransfer: null, promoCode: null });
});

test("missing contact details never hold back a receipt", async () => {
  assert.equal(await receipts.loadReceiptContacts({ rpc() {} }, transactionId), null);
  const failing = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "Timed out" } }) }) }) }) };
  assert.equal(await receipts.loadReceiptContacts(failing, transactionId), null);
  const found = { from: table => { assert.equal(table, "transactions"); return { select: () => ({ eq: (column, value) => { assert.deepEqual([column, value], ["id", transactionId]); return { maybeSingle: async () => ({ data: { promo_code: "WELCOME" }, error: null }) }; } }) }; } };
  assert.equal((await receipts.loadReceiptContacts(found, transactionId)).promoCode, "WELCOME");
});

test("nothing Persian reaches the page: names are spelled out and optional lines are left off", () => {
  assert.equal(receipts.englishName("علی روحانی"), "Ali Rohani");
  assert.equal(receipts.englishName("سارا"), "Sara");
  assert.equal(receipts.englishName("Sam Example"), "Sam Example");
  assert.doesNotMatch(receipts.englishName("محمد‌رضا هنگامه (الکس)"), /[؀-ۿ]/);
  assert.equal(receipts.englishLine("خیابان نمونه، تهران"), "");
  assert.equal(receipts.englishLine("۰۹۱۲ ۳۴۵"), "0912 345");
  assert.equal(receipts.englishLine(" Family support "), "Family support");
});

test("the receipt renders stored Persian in either direction, stays deterministic and pins the approval date", async () => {
  const receipt = {
    reference: "ZE123456", approvedAt: "2026-10-02T05:12:00Z",
    sender: { name: "Sam Example", lines: ["+61 400 000 000", "1 Example Street, Sydney NSW 2000"] },
    recipient: { name: "سارا نمونه", lines: ["", "خیابان نمونه، تهران", "Shaba IR000000000000000000000000"] },
    sent: { currency: "AUD", amount: 2500 }, received: { currency: "IRT", amount: 445000000 },
    rate: 178000, feeAud: 10, expressFee: { currency: "AUD", amount: 20 }, reasonForTransfer: "Family support", promoCode: "WELCOME",
  };
  const first = await receipts.renderTransferReceipt(receipt);
  assert.deepEqual(first, await receipts.renderTransferReceipt(receipt));
  const pdf = await PDFDocument.load(first, { updateMetadata: false });
  assert.equal(pdf.getPageCount(), 1);
  assert.equal(pdf.getCreationDate().toISOString(), "2026-10-02T05:12:00.000Z");
  assert.equal(pdf.getModificationDate().toISOString(), "2026-10-02T05:12:00.000Z");
  const reversed = await receipts.renderTransferReceipt({ ...receipt, sent: receipt.received, received: receipt.sent, rate: null, feeAud: null, expressFee: null, reasonForTransfer: null, promoCode: null });
  assert.equal((await PDFDocument.load(reversed)).getPageCount(), 1);
});

function workerDb(row, options = {}) {
  let claimed = false;
  const calls = [];
  return { calls, row, async rpc(name, args) {
    calls.push({ name, args });
    if (name === "claim_request_notifications_for_request") {
      assert.equal(args.p_request_id, requestId);
      assert.equal(args.p_limit, 1, "never pre-lease a batch the worker may not finish");
      assert.equal(args.p_lease_seconds, 120);
      if (claimed) return { data: [], error: null }; claimed = true; return { data: [row], error: null };
    }
    if (name === "prepare_request_notification") {
      row.rendered_payload ??= structuredClone(args.p_payload); row.template_version ??= args.p_template_version;
      row.first_attempt_at ??= "2026-09-13T01:00:00Z";
      return { data: structuredClone(row), error: null };
    }
    if (name === "finish_request_notification") return options.failFinish ? { error: "simulated connection loss", data: null } : { error: null, data: row };
    throw new Error(`Unexpected RPC ${name}`);
  } };
}
const now = () => Date.parse("2026-09-13T01:00:00Z");
const sendNow = (options) => notifications.sendRequestNotifications({ ...settings, requestId, now, ...options });

test("an admin-triggered send claims only that request, never sweeps, and never retries a failed lease, prepare or acknowledgement", async () => {
  const empty = { calls: [], async rpc(name, args) { this.calls.push({ name, args }); return { data: [], error: null, status: 200 }; } };
  const result = await sendNow({ db: empty, send: async () => assert.fail("Nothing to send") });
  assert.deepEqual(empty.calls.map(call => call.name), ["claim_request_notifications_for_request"]);
  assert.equal(empty.calls[0].args.p_request_id, requestId);
  assert.equal(result.claimed, 0);
  for (const operation of ["claim_request_notifications_for_request", "prepare_request_notification", "finish_request_notification"]) {
    const base = workerDb(delivery()); let failures = 0, sends = 0;
    const db = { async rpc(name, args) {
      if (name === operation) { failures++; return { data: null, error: { code: "" }, status: 503 }; }
      return base.rpc(name, args);
    } };
    await assert.rejects(sendNow({ db, send: async () => {
      sends++; return { data: { id: "synthetic-provider-id" }, error: null, headers: null };
    } }), /notification_rpc_failed/);
    assert.equal(failures, 1, operation);
    assert.equal(sends, operation === "finish_request_notification" ? 1 : 0);
  }
});

test("database transport preserves cancellation and limits each HTTP attempt without retrying fetch", async (t) => {
  let clientOptions, calls = 0, timeoutMs;
  const timeoutController = new AbortController();
  t.mock.method(AbortSignal, "timeout", (ms) => { timeoutMs = ms; return timeoutController.signal; });
  t.mock.method(globalThis, "fetch", async (_input, init) => {
    calls++;
    return { signal: init.signal, headers: init.headers };
  });
  const compiled = compile("lib/requests/notifications.ts", {
    "./receipt": receipts, "./notification-template": templates, "./notification-config": configuration,
    "@supabase/supabase-js": { createClient(_url, _key, options) { clientOptions = options; return {}; } },
  });
  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL, previousKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://synthetic.example.test";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-only";
    compiled.createNotificationDatabase();
    const caller = new AbortController();
    const originalHeaders = new Headers({ authorization: "Bearer synthetic-token", apikey: "synthetic-key" });
    const response = await clientOptions.global.fetch("https://synthetic.example.test", { signal: caller.signal, headers: originalHeaders });
    assert.equal(timeoutMs, 8000); assert.equal(calls, 1); assert.equal(response.signal.aborted, false);
    assert.equal(response.headers.get("connection"), "close");
    assert.equal(response.headers.get("authorization"), "Bearer synthetic-token");
    assert.equal(response.headers.get("apikey"), "synthetic-key");
    assert.equal(originalHeaders.has("connection"), false);
    caller.abort(); assert.equal(response.signal.aborted, true);
    const timed = await clientOptions.global.fetch(new Request("https://synthetic.example.test", {
      headers: { authorization: "Bearer request-token", "x-request-header": "preserved" },
    }), { headers: { apikey: "init-key", "x-init-header": "preserved" } });
    assert.equal(timed.headers.get("connection"), "close");
    assert.equal(timed.headers.get("authorization"), "Bearer request-token");
    assert.equal(timed.headers.get("apikey"), "init-key");
    assert.equal(timed.headers.get("x-request-header"), "preserved");
    assert.equal(timed.headers.get("x-init-header"), "preserved");
    timeoutController.abort(); assert.equal(timed.signal.aborted, true); assert.equal(calls, 2);
  } finally {
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = previousKey;
  }
});

test("sender freezes PDF before send and retries ambiguous acceptance with identical payload/key on the next admin action", async () => {
  const row = delivery({ event_type: "complete", workflow_status: "completed", payload_snapshot: { receipt: completion } });
  const db = workerDb(row);
  const sent = [];
  const result = await sendNow({ db, send: async (payload, key) => {
    assert.ok(row.rendered_payload, "persist before network I/O");
    sent.push({ payload: structuredClone(payload), key }); throw new Error("network reset after acceptance");
  } });
  assert.equal(result.retrying, 1);
  assert.equal(db.calls.filter(call => call.name === "claim_request_notifications_for_request").length, 1, "a retried row is not reclaimed in the same click");
  assert.equal(sent[0].key, `request-notification/${deliveryId}`);
  assert.match(Buffer.from(sent[0].payload.attachments[0].content, "base64").toString("ascii", 0, 8), /%PDF/);
  const retryDb = workerDb({ ...row, attempts: 2 });
  await sendNow({ from: "Changed <changed@example.test>", db: retryDb,
    send: async (payload, key) => { assert.deepEqual({ payload, key }, sent[0]); return { data: { id: "provider-id" }, error: null, headers: null }; } });
  assert.equal(retryDb.calls.find(call => call.name === "finish_request_notification").args.p_status, "provider_accepted");
});

test("stale ambiguity requires reconciliation; permanent errors fail; DB acknowledgement failure never sends twice", async () => {
  const db = workerDb(delivery({ first_attempt_at: "2026-09-12T00:00:00Z" }));
  let sends = 0;
  const stale = await sendNow({ db, send: async () => { sends++; throw new Error(); } });
  assert.equal(stale.reconciliation, 1); assert.equal(sends, 0);
  const permanent = await sendNow({ db: workerDb(delivery()), send: async () => ({ data: null, error: { name: "validation_error", statusCode: 422 }, headers: null }) });
  assert.equal(permanent.failed, 1);
  await assert.rejects(sendNow({ db: workerDb(delivery(), { failFinish: true }), send: async () => { sends++; return { data: { id: "accepted" }, error: null, headers: null }; } }), /notification_rpc_failed/);
  assert.equal(sends, 1);
  assert.equal(notifications.notificationRetryAt(1, now(), "120", 0), "2026-09-13T01:02:00.000Z");
});

test("legacy management payloads and extra recipients cannot bypass the customer-only boundary", async () => {
  const base = delivery({ event_type: "review", workflow_status: "under_review" });
  const payload = templates.renderRequestNotification(base, settings);
  for (const row of [
    delivery({ audience: "management", rendered_payload: payload }),
    delivery({ rendered_payload: { ...payload, to: ["other@example.test"] } }),
    delivery({ rendered_payload: { ...payload, to: [base.recipient_email, "extra@example.test"] } }),
    delivery({ rendered_payload: { ...payload, bcc: "extra@example.test" } }),
    delivery({ rendered_payload: { ...payload, cc: ["extra@example.test"] } }),
  ]) {
    const result = await sendNow({ db: workerDb(row), send: async () => assert.fail("Unsafe recipient must never send") });
    assert.equal(result.failed, 1);
  }
  const database = workerDb(base);
  const result = await sendNow({ db: { async rpc(name, args) {
    const response = await database.rpc(name, args);
    if (name === "prepare_request_notification") response.data.rendered_payload.bcc = "extra@example.test";
    return response;
  } }, send: async () => assert.fail("Prepared stored payload must be checked again") });
  assert.equal(result.failed, 1);
  assert.throws(() => templates.renderRequestNotification({ ...base, audience: "management" }, settings), /management_email_disabled/);
});

test("manual retry selects only its delivery, preserves its key and bounds claim starts", async () => {
  const row = delivery({ rendered_payload: templates.renderRequestNotification(delivery(), settings),
    first_attempt_at: "2026-09-13T00:59:00Z", attempts: 2 });
  const database = workerDb(row);
  const result = await sendNow({ deliveryId, db: database, send: async (payload, key) => {
    assert.deepEqual(payload, row.rendered_payload);
    assert.equal(key, `request-notification/${deliveryId}`);
    return { data: { id: "provider-recovered" }, error: null, headers: null };
  } });
  assert.equal(result.accepted, 1);
  assert.equal(database.calls[0].name, "claim_request_notifications_for_request");
  assert.equal(database.calls[0].args.p_request_id, requestId);
  assert.equal(database.calls[0].args.p_delivery_id, deliveryId);
  assert.equal(database.calls.filter(call => call.name.startsWith("claim_")).length, 1, "selected retry cannot continue to other pending deliveries");
  for (const unexpected of [delivery({ id: randomUUID() }), delivery({ request_id: randomUUID() })]) {
    const mismatch = workerDb(unexpected);
    await assert.rejects(sendNow({ deliveryId, db: mismatch, send: async () => assert.fail("Only the selected delivery may send") }), /scope_mismatch/);
    assert.equal(mismatch.calls.length, 1, "out-of-scope deliveries are never prepared or changed");
  }

  let current = now();
  const timed = workerDb(delivery());
  await sendNow({ now: () => current, db: timed, send: async () => {
    current += 21_000;
    return { data: { id: "provider-id" }, error: null, headers: null };
  } });
  assert.equal(timed.calls.filter(call => call.name.startsWith("claim_")).length, 1);
});

test("request mail has no automatic worker, cron endpoint or scheduler", () => {
  assert.equal(notifications.runRequestNotificationWorker, undefined);
  assert.equal(notifications.authorizedNotificationCron, undefined);
  assert.equal(existsSync(new URL("../app/api/cron/request-email/route.ts", import.meta.url)), false);
  const configuration = JSON.parse(read("vercel.json"));
  assert.ok(!configuration.crons?.some(cron => cron.path === "/api/cron/request-email"));
});

test("send failures produce only allowlisted diagnostics and never expose RPC secrets", async () => {
  const secret = "whsec_TEST_ONLY_NEVER_LOG_recipient@example.test";
  const cases = [
    { error: { code: secret, message: secret }, status: 700,
      expected: { stage: "database_rpc", operation: "claim_request_notifications_for_request", code: "unclassified", status: null } },
    { error: { code: "PGRST202", message: secret, details: secret, hint: secret }, status: 404,
      expected: { stage: "database_rpc", operation: "claim_request_notifications_for_request", code: "PGRST202", status: 404 } },
    { thrown: new Error(secret, { cause: { code: "ENOTFOUND", message: secret } }),
      expected: { stage: "database_rpc", operation: "claim_request_notifications_for_request", code: "transport_error", status: null, category: "dns_error" } },
  ];
  for (const [category, marker] of [
    ["timeout", "TimeoutError"], ["aborted", "AbortError"], ["socket_error", "UND_ERR_SOCKET"],
    ["dns_error", "EAI_AGAIN"], ["invalid_response", "SyntaxError"], ["unclassified", "unknown error"],
  ]) cases.push({ error: { code: "", message: secret, details: `${marker}: ${secret}` }, status: 0,
    expected: { stage: "database_rpc", operation: "claim_request_notifications_for_request", code: "unclassified", status: 0, category } });
  for (const scenario of cases) {
    const db = { async rpc() {
      if (scenario.thrown) throw scenario.thrown;
      return { data: null, error: scenario.error, status: scenario.status };
    } };
    const error = await sendNow({ db, send: async () => assert.fail("Failed RPC must not send email") }).then(() => assert.fail("Expected failure"), failure => failure);
    const diagnostic = notifications.notificationWorkerFailureDiagnostic(error);
    assert.deepEqual(diagnostic, { event: "request_notification_worker_unavailable", ...scenario.expected });
    assert.ok(!JSON.stringify(diagnostic).includes(secret));
  }
  assert.deepEqual(notifications.notificationWorkerFailureDiagnostic(new Error(`invalid_site_url:${secret}`)), { event: "request_notification_worker_unavailable", stage: "unknown" });
  assert.deepEqual(notifications.notificationWorkerFailureDiagnostic(new Error("missing_site_url")), { event: "request_notification_worker_unavailable", stage: "configuration", code: "missing_site_url" });
});

test("webhook verifies raw signed body and rejects replayed signatures over altered content", () => {
  const key = Buffer.from("synthetic test signing key only 12345");
  const secret = `whsec_${key.toString("base64")}`;
  const id = "test-event-1", timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ type: "email.delivered", created_at: "2026-09-13T01:00:00Z", data: { email_id: "provider-id" } });
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  const headers = new Headers({ "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}` });
  const event = notifications.verifyRequestEmailEvent(body, headers, secret);
  assert.equal(event.eventId, id); assert.equal(event.providerId, "provider-id");
  assert.match(event.payloadHash, /^[0-9a-f]{64}$/);
  assert.throws(() => notifications.verifyRequestEmailEvent(body.replace("delivered", "bounced"), headers, secret));
  assert.throws(() => notifications.verifyRequestEmailEvent(body, new Headers(), secret));
});

test("webhook reads exact UTF-8 bytes with a memory limit even without a valid length header", async () => {
  const body = JSON.stringify({ name: "علی" });
  assert.equal(await notifications.readRequestEmailWebhookBody(new Request("https://example.test", { method: "POST", body }), 1024), body);
  await assert.rejects(notifications.readRequestEmailWebhookBody(new Request("https://example.test", { method: "POST", body: "x".repeat(100), headers: { "content-length": "1" } }), 10), /too_large/);
  await assert.rejects(notifications.readRequestEmailWebhookBody(new Request("https://example.test", { method: "POST", body: "small", headers: { "content-length": "9999" } }), 10), /too_large/);
});

async function loadNotificationDatabase(db) {
  await db.exec(read("scripts/fixtures/customer-requests.sql"));
  for (const migration of [
    "20260802_09_enterprise_reporting.sql", "20260802_10_ledger_accounting_controls.sql",
    "20260802_13_standardize_trade_fee_accounting.sql", "20260911_18_customer_requests.sql",
    "20260911_19_request_notifications.sql", "20260913_23_request_funding_and_receipts.sql",
    "20260913_24_request_receipt_notifications.sql", "20260913_25_request_fee_accounting.sql",
    "20260913_26_request_fee_ledger_type.sql",
  ]) await db.exec(read(`supabase/migrations/${migration}`));
}

test("before customer-only migration the worker already refuses legacy management mail and sends only approved customer events", async () => {
  const db = new PGlite();
  try {
    await loadNotificationDatabase(db);
    const user = randomUUID(), admin = randomUUID(), otherRequest = randomUUID();
    const snapshot = { ...completion, locale: "en", policy_snapshot: {} };
    await db.query("insert into auth.users(id,email) values($1,'customer@example.test')", [user]);
    await db.query(`insert into auth.users(id,email,raw_app_meta_data) values($1,'admin@example.test','{"role":"admin"}')`, [admin]);
    await db.query("insert into profiles(id) values($1)", [user]);
    for (const [id, transaction, reference] of [[requestId, transactionId, "ZE123456"], [otherRequest, randomUUID(), "ZE654321"]]) {
      const quote = randomUUID();
      await db.query("insert into transactions(id,user_id,type,amount_aud,equivalent_toman) values($1,$2,'buy_aud',1000,100000000)", [transaction, user]);
      await db.query("insert into exchange_request_quotes(id,user_id,snapshot,expires_at) values($1,$2,$3,now()+interval '1 hour')", [quote, user, snapshot]);
      await db.query("insert into exchange_requests(id,transaction_id,user_id,quote_id,idempotency_key,reference_code,quote,service_tier,priority_fee_status,funding_due_at,clearance_due_at,payment_instructions) values($1,$2,$3,$4,$5,$6,$7,'priority','unpaid',now()+interval '1 day',now()+interval '2 days','Bank details')", [id, transaction, user, quote, randomUUID(), reference, snapshot]);
    }
    await db.exec("update exchange_request_settings set settings=jsonb_set(settings,'{management_emails}','[\"manager@example.test\"]')");
    // A job left by the old scheduled worker must not be sent later.
    await db.query("select emit_exchange_request_event($1,'submitted',$2,null)", [requestId, user]);
    await db.exec(read("supabase/migrations/20260913_27_request_messages_and_notifications.sql"));
    await db.exec(read("supabase/migrations/20261003_44_request_immediate_admin_email.APPLY_MANUALLY.sql"));
    const rows = async (id = requestId) => (await db.query("select id,event_type,audience,status,last_error from exchange_request_notification_deliveries where request_id=$1 order by event_sequence,audience", [id])).rows;
    assert.ok((await rows()).every(d => d.status === "skipped" && d.last_error === "queue_retired"));

    await db.query("select emit_exchange_request_event($1,'receipt_uploaded',$2,'PRIVATE BANK REFERENCE')", [requestId, user]);
    await db.query("select emit_exchange_request_event($1,'handling_overdue',null,null)", [requestId]);
    await db.query("select set_config('app.exchange_request_send_email','false',false)");
    await db.query("select emit_exchange_request_event($1,'review',$2,null)", [requestId, admin]);
    const optedOut = (await rows()).filter(d => d.last_error !== "queue_retired");
    assert.equal(optedOut.length, 5);
    assert.ok(optedOut.every(d => d.status === "skipped" && d.last_error === "admin_email_opt_out"), "customer, system and opted-out events never queue mail");

    await db.query("select set_config('app.exchange_request_send_email','true',false)");
    await db.query("select emit_exchange_request_event($1,'review',$2,null)", [requestId, admin]);
    await db.query("select emit_exchange_request_event($1,'reject',$2,null)", [requestId, admin]);
    await db.query("select emit_exchange_request_event($1,'review',$2,null)", [otherRequest, admin]);
    assert.equal((await rows()).filter(d => d.status === "pending").length, 4);

    const adapter = { async rpc(name, args) {
      const statements = {
        claim_request_notifications_for_request: ["select * from claim_request_notifications_for_request($1,$2,$3,$4)", [args.p_worker_id, args.p_request_id, args.p_limit, args.p_lease_seconds]],
        prepare_request_notification: ["select prepare_request_notification($1,$2,$3,$4) as result", [args.p_id, args.p_worker_id, args.p_payload, args.p_template_version]],
        finish_request_notification: ["select finish_request_notification($1,$2,$3,$4,$5,$6) as result", [args.p_id, args.p_worker_id, args.p_status, args.p_provider_id, args.p_error_code, args.p_next_attempt_at]],
      };
      assert.ok(statements[name], `Unexpected RPC ${name}`);
      const [sql, params] = statements[name], result = await db.query(sql, params);
      return { data: name === "claim_request_notifications_for_request" ? result.rows : result.rows[0].result, error: null, status: 200 };
    } };
    const sent = [];
    const result = await notifications.sendRequestNotifications({ ...settings, db: adapter, requestId, send: async (payload, key) => {
      sent.push({ key, to: payload.to[0] }); return { data: { id: randomUUID() }, error: null, headers: null };
    } });
    assert.equal(result.accepted, 2); assert.equal(result.failed, 2);
    assert.equal(sent.length, 2); assert.equal(new Set(sent.map(s => s.key)).size, 2);
    const byId = new Map((await rows()).map(d => [d.id, d]));
    assert.deepEqual(sent.map(s => byId.get(s.key.replace("request-notification/", "")).event_type), ["review", "reject"]);
    assert.ok((await rows()).every(d => d.status !== "pending" && d.status !== "leased"));
    assert.equal((await rows(otherRequest)).filter(d => d.status === "pending").length, 2, "other requests are untouched");
    assert.deepEqual(new Set(sent.map(s => s.to)), new Set(["customer@example.test"]));

    await db.exec("set role authenticated");
    await assert.rejects(db.query("select * from claim_request_notifications_for_request($1,$2,1,60)", [randomUUID(), otherRequest]), /permission denied/);
    await db.exec("reset role");
  } finally { await db.close(); }
});

test("real SQL outbox preserves order, excludes internal customer events, freezes completion, and reconciles early/reordered callbacks", async () => {
  const db = new PGlite();
  try {
    await loadNotificationDatabase(db);
    const user = randomUUID(), quote = randomUUID();
    const snapshot = { ...completion, locale: "en", sender_snapshot: { name: "Original sender" }, recipient_snapshot: { full_name: "Original recipient" }, policy_snapshot: {} };
    await db.query("insert into auth.users(id,email) values($1,'customer@example.test')", [user]);
    await db.query("insert into profiles(id) values($1)", [user]);
    await db.query("insert into transactions(id,user_id,type,amount_aud,equivalent_toman) values($1,$2,'buy_aud',1000,100000000)", [transactionId, user]);
    await db.query("insert into exchange_request_quotes(id,user_id,snapshot,expires_at) values($1,$2,$3,now()+interval '1 hour')", [quote, user, snapshot]);
    await db.query("insert into exchange_requests(id,transaction_id,user_id,quote_id,idempotency_key,reference_code,quote,service_tier,priority_fee_status,funding_due_at,clearance_due_at,payment_instructions) values($1,$2,$3,$4,$5,'ZE123456',$6,'priority','unpaid',now()+interval '1 day',now()+interval '2 days','Bank details')", [requestId, transactionId, user, quote, randomUUID(), snapshot]);
    await db.exec("update exchange_request_settings set settings=jsonb_set(settings,'{management_emails}','[\"manager@example.test\"]')");
    await db.query("select emit_exchange_request_event($1,'submitted',$2,null)", [requestId, user]);
    await db.query("select emit_exchange_request_event($1,'receipt_uploaded',$2,'PRIVATE BANK REFERENCE')", [requestId, user]);
    await db.query("select emit_exchange_request_event($1,'handling_overdue',null,'INTERNAL NOTE')", [requestId]);
    const deliveries = (await db.query("select * from exchange_request_notification_deliveries order by event_sequence,audience")).rows;
    assert.equal(deliveries.length, 5);
    assert.equal(deliveries.filter(d => d.event_type === "handling_overdue" && d.audience === "customer").length, 0);
    assert.doesNotMatch(JSON.stringify(deliveries), /PRIVATE BANK REFERENCE|INTERNAL NOTE/);
    const hidden = (await db.query("select customer_visible,public_message,internal_message from exchange_request_events where event_type='handling_overdue'")).rows[0];
    assert.equal(hidden.customer_visible, false); assert.equal(hidden.public_message, null);
    assert.equal(hidden.internal_message, "INTERNAL NOTE");
    assert.equal((await db.query("select internal_message from exchange_request_events where event_type='receipt_uploaded'")).rows[0].internal_message, "PRIVATE BANK REFERENCE");

    const worker = randomUUID();
    const claim = (await db.query("select * from claim_request_notifications($1,25,120)", [worker])).rows;
    assert.equal(claim.length, 2, "only first customer/manager events can be leased");
    const first = claim.find(d => d.audience === "customer");
    const payload = templates.renderRequestNotification(first, settings);
    await assert.rejects(db.query("select prepare_request_notification($1,$2,$3,'test')", [first.id, randomUUID(), payload]), /lease lost/);
    await db.query("select prepare_request_notification($1,$2,$3,'test')", [first.id, worker, payload]);
    await assert.rejects(db.query("select prepare_request_notification($1,$2,$3,'test')", [first.id, worker, { ...payload, subject: "Changed" }]), /immutable/);
    await assert.rejects(db.query("update exchange_request_notification_deliveries set recipient_email='other@example.test' where id=$1", [first.id]), /immutable/);
    await db.query("select record_request_email_event('early-delivery','email.delivered','provider-early',now(),$1)", ["a".repeat(64)]);
    await db.query("select finish_request_notification($1,$2,'provider_accepted','provider-early',null,null)", [first.id, worker]);
    assert.equal((await db.query("select status from exchange_request_notification_deliveries where id=$1", [first.id])).rows[0].status, "delivered");
    await db.query("select record_request_email_event('late-sent','email.sent','provider-early',now()-interval '1 minute',$1)", ["b".repeat(64)]);
    assert.equal((await db.query("select status from exchange_request_notification_deliveries where id=$1", [first.id])).rows[0].status, "delivered");
    await db.query("select record_request_email_event('bounce','email.bounced','provider-early',now(),$1)", ["c".repeat(64)]);
    await db.query("select record_request_email_event('bounce','email.bounced','provider-early',now(),$1)", ["c".repeat(64)]);
    assert.equal((await db.query("select count(*)::int n from exchange_request_tasks where kind='contact_update'")).rows[0].n, 1);
    await assert.rejects(db.query("select record_request_email_event('bounce','email.bounced','provider-early',now(),$1)", ["d".repeat(64)]), /payload conflict/);
    const manager = claim.find(d => d.audience === "management");
    await db.query("update exchange_request_notification_deliveries set lease_expires_at=now()-interval '1 second' where id=$1", [manager.id]);
    const nextWorker = randomUUID();
    const reclaimed = (await db.query("select * from claim_request_notifications($1,1,120)", [nextWorker])).rows[0];
    assert.equal(reclaimed.id, manager.id); assert.equal(reclaimed.attempts, 2);
    await assert.rejects(db.query("select finish_request_notification($1,$2,'failed',null,'validation_error',null)", [manager.id, worker]), /lease lost/);

    await assert.rejects(db.query("select emit_exchange_request_event($1,'complete',$2,null)", [requestId, user]), /Verified settlement/);
    await db.exec("select set_config('app.exchange_request_write','on',false)");
    await db.query("update transactions set status='approved' where id=$1", [transactionId]);
    await db.query("update exchange_requests set status='completed',funding_status='confirmed',priority_fee_status='paid' where id=$1", [requestId]);
    await db.query("insert into exchange_request_executions(request_id,status,claimed_by,settlement_reference,settled_at) values($1,'settled',$2,'PRIVATE-SETTLEMENT',now())", [requestId, user]);
    await db.query("select emit_exchange_request_event($1,'complete',$2,null)", [requestId, user]);
    const final = (await db.query("select snapshot from exchange_request_completion_receipts where request_id=$1", [requestId])).rows[0].snapshot;
    assert.equal(final.sender_name, "Original sender"); assert.equal(final.recipient_name, "Original recipient");
    assert.equal(final.priority_fee_aud, 25); assert.doesNotMatch(JSON.stringify(final), /PRIVATE-SETTLEMENT/);
    await db.query("update profiles set first_name='Changed profile' where id=$1", [user]);
    assert.deepEqual((await db.query("select snapshot from exchange_request_completion_receipts where request_id=$1", [requestId])).rows[0].snapshot, final);
    await assert.rejects(db.query("update exchange_request_completion_receipts set snapshot='{}' where request_id=$1", [requestId]), /immutable/i);
    const completedMails = (await db.query("select payload_snapshot from exchange_request_notification_deliveries where event_type='complete'")).rows;
    assert.equal(completedMails.length, 2); assert.deepEqual(completedMails[0].payload_snapshot.receipt, final);
    await db.exec("set role authenticated");
    await assert.rejects(db.query("select * from exchange_request_completion_receipts"), /permission denied/);
    await assert.rejects(db.query("select * from claim_request_notifications($1,1,120)", [randomUUID()]), /permission denied/);
    await db.exec("reset role");
  } finally { await db.close(); }
});
