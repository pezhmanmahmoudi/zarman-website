/* eslint-disable @typescript-eslint/no-require-imports -- Offline TSX render and interaction harness. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const ts = require("typescript");
const postcss = require("postcss");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const projectRoot = path.resolve(__dirname, "..");

// Render actual UI with controlled state; no account, database, provider or network access.
const noMatchContext = { available: false, match: null, also: null, options: [], ineligible: null, waitMinutesLeft: 0, lockedCount: 0, possibleAnchors: [], toConfirm: [], directSettlementAccounts: { AUD: null, IRT: null } };
function load(file, { states = {}, actions = {}, captureEffects = false, supabase, matchContext } = {}) {
  let stateIndex = 0;
  let refIndex = 0;
  const values = { ...states };
  const refs = [];
  const effects = [];
  const hookReact = { ...React,
    useState: initial => {
      const index = stateIndex++;
      if (!(index in values)) values[index] = typeof initial === "function" ? initial() : initial;
      return [values[index], next => { values[index] = typeof next === "function" ? next(values[index]) : next; }];
    },
    useEffect: effect => { if (captureEffects) effects.push(effect); }, useCallback: fn => fn, useRef: initial => {
      const index = refIndex++;
      return refs[index] ||= { current: initial };
    },
  };
  const cache = new Map();
  function compile(filename) {
    if (cache.has(filename)) return cache.get(filename);
    // Lazy views (`import("./X").then(...)` behind next/dynamic) resolve synchronously here so a
    // single render still shows the complete page.
    const source = fs.readFileSync(filename, "utf8").replace(/\bimport\((["'][^"'\n]+["'])\)\.then\(/g, "__syncImport($1).then(");
    const js = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    const compiled = { exports: {} };
    const localRequire = id => {
      if (id === "react") return hookReact;
      if (id === "@/app/actions/request.actions") return new Proxy(actions, { get: (target, key) => target[key]
        // Direct settlement context is loaded alongside every admin request page.
        || (key === "getRequestMatchContext" ? async () => ({ data: noMatchContext }) : null)
        || (() => { throw Error(`Unexpected server action: ${String(key)}`); }) });
      if (id === "@/lib/supabase") return { supabase: supabase || {
        channel() { return { on() { return this; }, subscribe() { return this; } }; },
        removeChannel: async () => undefined,
      } };
      if (id === "next/link") return { __esModule: true, default: props => React.createElement("a", props) };
      if (id === "next/dynamic") return { __esModule: true, default: loader => loader() };
      if (id === "next/navigation") return { useRouter: () => ({ refresh() {}, push() {}, replace() {} }), usePathname: () => "/admin/transactions", useSearchParams: () => new URLSearchParams() };
      if (id === "next/image") return { __esModule: true, default: props => { const attributes = { ...props }; delete attributes.unoptimized; return React.createElement("img", attributes); } };
      if (id.endsWith(".module.css")) {
        const cssPath = id.startsWith("@/") ? path.resolve(projectRoot, id.slice(2)) : path.resolve(path.dirname(filename), id);
        const classes = {};
        postcss.parse(fs.readFileSync(cssPath, "utf8")).walkRules(rule => {
          for (const match of rule.selector.matchAll(/\.([a-zA-Z_][\w-]*)/g)) classes[match[1]] = match[1];
        });
        return { __esModule: true, default: new Proxy(classes, { get(target, key) {
          if (typeof key !== "string" || key in target) return target[key];
          throw Error(`Missing CSS class ${id}: ${key}`);
        } }) };
      }
      if (id.endsWith(".css")) {
        const cssPath = id.startsWith("@/") ? path.resolve(projectRoot, id.slice(2)) : path.resolve(path.dirname(filename), id);
        postcss.parse(fs.readFileSync(cssPath, "utf8"));
        return {};
      }
      if (id.startsWith(".") || id.startsWith("@/")) {
        const base = id.startsWith("@/") ? path.resolve(projectRoot, id.slice(2)) : path.resolve(path.dirname(filename), id);
        const dependency = [base, `${base}.tsx`, `${base}.ts`, `${base}.jsx`, `${base}.js`].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
        if (dependency) return compile(dependency);
      }
      return require(id);
    };
    const syncImport = id => ({ then: pick => pick(localRequire(id)) });
    vm.runInThisContext(`(function(require,module,exports,__syncImport){${js}\n})`, { filename })(localRequire, compiled, compiled.exports, syncImport);
    // Effects do not run in this harness unless captured, so the match check would stay
    // "loading" and hold every approval. Present it as finished, with matching not installed.
    if (!captureEffects && filename.endsWith("RequestMatchPanels.tsx")) {
      const { useRequestMatch } = compiled.exports;
      compiled.exports.useRequestMatch = (...args) => {
        const state = useRequestMatch(...args);
        return { ...state, context: state.context || matchContext || noMatchContext };
      };
    }
    cache.set(filename, compiled.exports);
    return compiled.exports;
  }
  const exported = compile(path.resolve(projectRoot, file));
  return { ...exported, rerender(name, props) {
    stateIndex = 0; refIndex = 0;
    const tree = exported[name](props);
    for (const key of Object.keys(values)) if (Number(key) >= stateIndex) delete values[key];
    return tree;
  }, runEffects() { return effects.splice(0).map(effect => effect()).filter(cleanup => typeof cleanup === "function"); } };
}

const policy = {
  enabled: true, priority_enabled: true, priority_fee_aud: 25, priority_capacity: 10,
  standard_minutes: 240, priority_minutes: 60, quote_minutes: 10, funding_minutes: 120,
  australian_clearance_minutes: 1440, max_amount_aud: 100000, timezone: "Australia/Sydney",
  iran_banking_notice: "Settlement follows the receiving bank operating calendar.",
  iran_banking_notice_fa: "تسویه طبق تقویم کاری بانک گیرنده است.",
  business_days: [1, 2, 3, 4, 5], opening_hour: 9, closing_hour: 17, holidays: [],
  payment_instructions_aud: "Zarman Test\nBSB 123-456\nAccount 12345678",
  payment_instructions_irt: "Test IRT account", priority_terms: "Handling after cleared funds.", priority_terms_fa: "رسیدگی پس از تأیید وجه",
  payment_instructions_aud_fa: "واریز فقط از حساب شخصی خودتان.", payment_instructions_irt_fa: "واریز به حساب ریالی آزمایشی.",
  payment_details_aud: { account_name: "Zarman Test", bank_name: "Test Bank", bsb: "012-345", account_number: "0012345678" },
  payment_details_irt: { account_name: "گیرنده آزمایشی", bank_name: "بانک آزمایشی", iban: "IR000000000000000000000000", card_number: "0000000000000000" },
};
const request = {
  id: "request-test", transaction_id: "tx-test", reference_code: "ZE01234", status: "awaiting_funds", version: 2,
  service_tier: "priority", funding_status: "unpaid", funding_received: 0, priority_fee_status: "unpaid",
  payment_instructions: policy.payment_instructions_aud, action_required: null, customer_action_required: null,
  payment_instructions_fa: policy.payment_instructions_aud_fa, payment_details: policy.payment_details_aud,
  payment_approved_at: "2026-09-13T00:10:00Z", evidence_submitted_at: null,
  created_at: "2026-09-13T00:00:00Z", updated_at: "2026-09-13T00:00:00Z", funding_due_at: "2026-09-13T02:00:00Z",
  clearance_due_at: "2026-09-14T02:00:00Z", funds_confirmed_at: null, ready_at: null, handling_due_at: null, handling_started_at: null,
  quote: { funding_total: 1025, funding_currency: "AUD", recipient_amount: 55000000, recipient_currency: "IRT", service_tier: "priority",
    priority_fee_aud: 25, priority_fee_amount: 25, base_fee_aud: 0, applied_rate: 55000, recipient_snapshot: { full_name: "Test Recipient" },
    sender_snapshot: { name: "Customer", email: "customer@example.test" }, policy_snapshot: policy,
  },
};
const markup = element => renderToStaticMarkup(element);

test("reopen: rejected requests expose a reasoned admin action and immediately return to approval", async () => {
  for (const paymentApproved of [false, true]) {
    let detail = { request: { ...request, status: "rejected", payment_approved_at: paymentApproved ? request.payment_approved_at : null },
      events: [], receipts: [], messages: [] };
    const calls = [];
    const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false }, actions: {
      mutateAdminRequest: async input => {
        calls.push(input);
        detail = { ...detail, request: { ...detail.request, status: "under_review", version: detail.request.version + 1 } };
        return { data: detail.request };
      },
      getAdminRequest: async () => ({ data: detail }),
    } });
    const props = { id: request.id, admin: true, locale: "en" };
    let tree = h.rerender("RequestDetailView", props);
    assert.match(markup(tree), /Reason for reopening \(internal note\)/);
    assert.equal(textOf(elements(tree, n => n.type === "button" && n.props.type === "submit")[0]), "Reopen request");
    await elements(tree, n => n.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.equal(calls.length, 0);
    requiredField(tree, "request-action-message").props.onChange({ target: { value: "Rejected by mistake" } });
    requiredField(tree, "request-confirmation").props.onChange({ target: { checked: true } });
    const email = elements(tree, n => n.type === "label" && /Send email to customer/.test(textOf(n)))[0];
    elements(email, n => n.type === "input")[0].props.onChange({ target: { checked: false } });
    tree = h.rerender("RequestDetailView", props);
    await elements(tree, n => n.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.equal(calls.length, 1); assert.equal(calls[0].action, "reopen");
    assert.equal(calls[0].payload.message, "Rejected by mistake"); assert.equal(calls[0].sendEmail, false);
    assert.equal(calls[0].expectedVersion, request.version); assert.ok(calls[0].commandKey);
    tree = h.rerender("RequestDetailView", props);
    assert.match(markup(tree), paymentApproved ? /Verify incoming payment/ : /Request approval/);
    assert.equal(elements(tree, n => n.type === "button" && textOf(n) === "Reopen request").length, 0);
  }
});

test("reopen: customers and requests with financial activity never receive the action", () => {
  const rejected = { ...request, status: "rejected" };
  const cases = [
    { request: rejected, admin: false },
    ...["completed", "cancelled", "expired", "processing", "reconciliation"].map(status => ({ request: { ...rejected, status }, admin: true })),
    ...["partial", "confirmed", "refund_pending", "refunded"].map(funding_status => ({ request: { ...rejected, funding_status }, admin: true })),
    { request: { ...rejected, funding_received: 1 }, admin: true },
    { request: { ...rejected, priority_fee_status: "paid" }, admin: true },
    { request: rejected, admin: true, payments: [{ id: "recorded", amount: 1, currency: "AUD", payment_reference: "TEST-REFERENCE", created_at: request.created_at }] },
  ];
  for (const { request: item, admin, payments = [] } of cases) {
    const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: item, events: [], receipts: [], messages: [], payments }, 1: false } });
    const html = markup(h.rerender("RequestDetailView", { id: request.id, admin, locale: "en" }));
    assert.doesNotMatch(html, /Reopen request|Reason for reopening/);
  }
});

test("final amounts: summary is read only and the original payment layout keeps every field visible", () => {
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request, events: [], receipts: [], messages: [] }, 1: false } });
  const tree = h.rerender("RequestDetailView", { id: request.id, admin: true, locale: "en" });
  assert.equal(elements(tree, n => n.type?.name === "RequestPricingSummary").length, 1);
  assert.equal(elements(tree, n => n.type?.name === "RequestPricingEditor").length, 0);
  const html = markup(tree);
  assert.match(html, /Verify incoming payment/); assert.match(html, /Incoming from customer/);
  assert.match(html, /Outgoing to recipient/); assert.match(html, /Incoming currency/);
  assert.doesNotMatch(html, /Save revised amounts|Reason for correction|customer must accept/i);
  for (const id of ["request-final-funding", "request-final-recipient", "request-accounting-fee", "request-accounting-rate"]) {
    assert.ok(requiredField(tree, id));
    for (const disclosure of elements(tree, n => n.type === "details")) assert.equal(elements(disclosure, n => n.props.id === id).length, 0);
  }
});
test("final amounts: legacy revised pricing is finalized by admin without customer reacceptance", () => {
  const revised = { ...request, pricing_pending_acceptance: true, payment_approved_at: null,
    status: "action_required", customer_action_required: "Please confirm the revised amounts" };
  for (const locale of ["en", "fa"]) {
    const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: revised, events: [], receipts: [], messages: [] }, 1: false } });
    const customer = h.rerender("RequestDetailView", { id: request.id, locale });
    assert.equal(elements(customer, n => n.type?.name === "RequestPricingAcceptance").length, 0);
    assert.doesNotMatch(markup(customer), /I accept these revised amounts|مبالغ اصلاح‌شده را تأیید می‌کنم|012-345|0012345678/);
    const admin = h.rerender("RequestDetailView", { id: request.id, admin: true, locale });
    assert.ok(requiredField(admin, "request-final-funding"));
    assert.equal(elements(admin, n => n.props.id === "request-honour-quote").length, 0);
  }
});
function render(name, props, options) {
  const exported = load(`components/requests/${name}.tsx`, options);
  return markup(React.createElement(exported[name], props));
}
function elements(element, predicate) {
  const found = [];
  const visit = node => {
    if (!React.isValidElement(node)) return;
    if (predicate(node)) found.push(node);
    React.Children.forEach(node.props.children, visit);
  };
  visit(element); return found;
}
const textOf = element => markup(element).replace(/<[^>]*>/g, "");

function emailHistoryDetail(deliveries) {
  return { request, receipts: [], messages: [], events: [{ id: "email-review-event", event_type: "review", created_at: request.created_at }],
    deliveries: deliveries.map(delivery => ({ id: "email-customer", request_id: request.id, event_id: "email-review-event", audience: "customer",
      recipient_email: "customer@example.test", locale: "en", status: "pending", first_attempt_at: null, lease_expires_at: null,
      provider_id: null, last_error: null, ...delivery })),
  };
}

test("request activity and both email opt-in controls are customer-only in each locale", () => {
  const detail = emailHistoryDetail([{ id: "customer-history" }, { id: "manager-history", audience: "management", recipient_email: "manager@example.test", status: "leased" }]);
  detail.request = { ...request, status: "submitted", payment_approved_at: null };
  for (const locale of ["en", "fa"]) {
    const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false } });
    const tree = h.rerender("RequestDetailView", { id: request.id, admin: true, locale });
    const label = locale === "fa" ? "ارسال ایمیل به مشتری" : "Send email to customer";
    const choice = elements(tree, node => node.type === "label" && textOf(node) === label)[0];
    assert.ok(choice, `The ${locale} approval option names the customer alone: ${elements(tree, node => node.type === "label").map(textOf).join(" | ")}`);
    assert.equal(elements(choice, node => node.type === "input")[0].props.checked, false);
    const activity = elements(tree, node => node.props.className === "emailActivity")[0];
    assert.equal(elements(activity, node => node.type === "li").length, 1, "Legacy management records do not appear in customer delivery history");
    assert.match(textOf(activity), locale === "fa" ? /ایمیل مشتری/ : /Customer email/);
    assert.doesNotMatch(markup(tree), /Management email|manager@example.test|customer and management|ایمیل مدیریت/);
    const conversation = load("components/requests/RequestConversation.tsx").rerender("RequestConversation", {
      requestId: request.id, version: request.version, messages: [], locale, admin: true, onUpdated: async () => {},
    });
    const messageChoice = elements(conversation, node => node.type === "label" && textOf(node) === label)[0];
    assert.ok(messageChoice, "Message opt-in is localized and only names the customer");
    assert.equal(elements(messageChoice, node => node.type === "input")[0].props.checked, false);
    assert.doesNotMatch(markup(conversation), /customer and management|ایمیل مدیریت|\?{3,}/);
    const customerHtml = render("RequestDetailView", { id: request.id, locale }, { states: { 0: detail, 1: false } });
    assert.doesNotMatch(customerHtml, /Retry customer email|تلاش مجدد ارسال ایمیل|Activity &amp; email history/);
  }
  const settings = render("RequestSettingsForm", {}, { states: { 0: { version: 1, settings: { ...policy, management_emails: ["manager@example.test"] } }, 2: false, 7: "notifications" } });
  assert.match(settings, /Send email to customer/);
  assert.doesNotMatch(settings, /manager@example.test|Management recipients|Management emails/);
});

test("email history distinguishes active sending, expired attempts and confirmed delivery without unsafe retries", () => {
  const now = Date.now();
  const ago = minutes => new Date(now - minutes * 60000).toISOString();
  const cases = [
    { id: "pending", status: "pending", retry: true, label: /Queued for sending/ },
    { id: "failed", status: "failed", retry: true, label: /Delivery failed/ },
    { id: "active", status: "leased", first_attempt_at: ago(5), lease_expires_at: ago(-5), retry: false, label: /^Customer emailSending$/ },
    { id: "interrupted", status: "leased", first_attempt_at: ago(60), lease_expires_at: ago(1), retry: true, label: /Sending interrupted/ },
    { id: "old-interrupted", status: "leased", first_attempt_at: ago(24 * 60), lease_expires_at: ago(23 * 60), retry: false, label: /Sending interrupted|Delivery needs checking/ },
    { id: "old-pending", status: "pending", first_attempt_at: ago(24 * 60), retry: false, label: /Queued for sending|Delivery needs checking/ },
    { id: "unknown-attempt", status: "failed", first_attempt_at: "invalid-date", retry: false, label: /Delivery failed|Delivery needs checking/ },
    { id: "accepted", status: "provider_accepted", provider_id: "provider-id", retry: false, label: /Accepted by email service/ },
    { id: "delivered", status: "delivered", provider_id: "provider-id", retry: false, label: /Delivered/ },
    { id: "suppressed", status: "suppressed", retry: false, label: /Recipient could not receive email/ },
    { id: "ambiguous", status: "reconciliation_required", retry: false, label: /Delivery needs checking/ },
    { id: "not-requested", status: "skipped", last_error: "admin_email_opt_out", retry: false, label: /Email not requested/ },
    { id: "failed-with-provider", status: "failed", provider_id: "already-accepted", retry: false, label: /Delivery failed/ },
  ];
  const detail = emailHistoryDetail(cases.map(item => Object.fromEntries(Object.entries(item).filter(([key]) => !["retry", "label"].includes(key)))));
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false } });
  const tree = h.rerender("RequestDetailView", { id: request.id, admin: true, locale: "en" });
  for (const item of cases) {
    const row = elements(tree, node => node.type === "li" && node.key === item.id)[0];
    assert.ok(row, item.id);
    assert.match(textOf(row), item.label, item.id);
    assert.equal(elements(row, node => node.type === "button").length, Number(item.retry), item.id);
  }
});

test("manual email retry targets one delivery, blocks duplicate clicks, and never repeats a financial action", async () => {
  const now = Date.now();
  const detail = emailHistoryDetail([{ id: "interrupted", status: "leased", first_attempt_at: new Date(now - 60000).toISOString(), lease_expires_at: new Date(now - 1000).toISOString() }, { id: "other", status: "failed" }]);
  const originalRequest = JSON.stringify(detail.request);
  const calls = []; let resolveRetry; let mutations = 0; let refreshReads = 0;
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false }, actions: {
    retryAdminRequestEmail: input => { calls.push(input); return new Promise(resolve => { resolveRetry = resolve; }); },
    mutateAdminRequest: async () => { mutations++; throw Error("Financial mutation must not run"); },
    getAdminRequest: async () => { refreshReads++; return { data: detail }; },
  } });
  const props = { id: request.id, admin: true, locale: "en" };
  let tree = h.rerender("RequestDetailView", props);
  const retry = elements(elements(tree, node => node.type === "li" && node.key === "interrupted")[0], node => node.type === "button")[0];
  assert.equal(calls.length, 0, "Rendering never sends an email");
  retry.props.onClick(); retry.props.onClick();
  assert.deepEqual(calls, [{ requestId: request.id, deliveryId: "interrupted" }]);
  tree = h.rerender("RequestDetailView", props);
  const buttons = elements(tree, node => node.type === "button" && /Retry customer email|Queuing/.test(textOf(node)));
  assert.equal(buttons.length, 2);
  assert.ok(buttons.every(button => button.props.disabled));
  buttons[1].props.onClick();
  assert.equal(calls.length, 1, "The in-flight guard also protects another delivery and stale event handlers");
  resolveRetry({ data: { id: "interrupted", status: "pending", last_error: null, first_attempt_at: detail.deliveries[0].first_attempt_at, lease_expires_at: null } });
  await new Promise(resolve => setImmediate(resolve));
  tree = h.rerender("RequestDetailView", props);
  assert.match(markup(tree), /Customer email retry queued\. Click Refresh to check delivery/);
  assert.match(textOf(elements(tree, node => node.type === "li" && node.key === "interrupted")[0]), /Queued for sending/);
  assert.match(textOf(elements(tree, node => node.type === "li" && node.key === "other")[0]), /Delivery failed/);
  assert.equal(elements(tree, node => node.type?.name === "RequestConversation")[0].props.version, request.version);
  assert.equal(JSON.stringify(detail.request), originalRequest);
  assert.equal(mutations, 0);
  assert.equal(refreshReads, 0, "The email action leaves subsequent delivery checks to manual Refresh");
  assert.ok(elements(tree, node => node.type === "button" && /Retry customer email/.test(textOf(node))).every(button => !button.props.disabled));
});

test("an ambiguous retry result asks for provider review and removes the retry control", async () => {
  const detail = emailHistoryDetail([{ id: "ambiguous-attempt", status: "failed" }]);
  let calls = 0;
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false }, actions: {
    retryAdminRequestEmail: async () => { calls++; return { data: { id: "ambiguous-attempt", status: "reconciliation_required", last_error: "idempotency_window_reconciliation_required" } }; },
  } });
  const props = { id: request.id, admin: true, locale: "en" };
  let tree = h.rerender("RequestDetailView", props);
  elements(tree, node => node.type === "button" && textOf(node) === "Retry customer email")[0].props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  tree = h.rerender("RequestDetailView", props);
  assert.equal(calls, 1);
  assert.match(markup(tree), /Check the previous attempt in the email service before sending again/);
  assert.match(markup(tree), /Delivery needs checking/);
  assert.equal(elements(tree, node => node.type === "button" && /Retry customer email/.test(textOf(node))).length, 0);
});

test("a failed email retry keeps the original delivery visible and releases the click guard", async () => {
  for (const response of ["throw", "error"]) {
    const detail = emailHistoryDetail([{ id: "failed-attempt", status: "failed" }]);
    let calls = 0;
    const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false }, actions: {
      retryAdminRequestEmail: async () => { calls++; if (response === "throw") throw Error("Offline"); return { error: "Notification cannot be retried" }; },
    } });
    const props = { id: request.id, admin: true, locale: "en" };
    for (let attempt = 0; attempt < 2; attempt++) {
      const tree = h.rerender("RequestDetailView", props);
      const button = elements(tree, node => node.type === "button" && textOf(node) === "Retry customer email")[0];
      assert.ok(button); assert.notEqual(button.props.disabled, true);
      button.props.onClick();
      await new Promise(resolve => setImmediate(resolve));
    }
    const html = markup(h.rerender("RequestDetailView", props));
    assert.equal(calls, 2);
    assert.match(html, /Delivery failed/);
    assert.match(html, /role="alert"/);
    assert.doesNotMatch(html, /Customer email retry queued/);
  }
});

test("checking customer email alone does not send until the administrator submits the action or message", async () => {
  const detail = { request: { ...request, status: "submitted", payment_approved_at: null }, events: [], receipts: [], messages: [] };
  const approvals = [];
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false, 21: true }, actions: {
    mutateAdminRequest: async input => { approvals.push(input); return { data: detail.request }; },
    getAdminRequest: async () => ({ data: detail }),
  } });
  const props = { id: request.id, admin: true, locale: "en" };
  let tree = h.rerender("RequestDetailView", props);
  const label = elements(tree, node => node.type === "label" && textOf(node) === "Send email to customer")[0];
  elements(label, node => node.type === "input")[0].props.onChange({ target: { checked: true } });
  assert.equal(approvals.length, 0);
  tree = h.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(approvals.length, 1); assert.equal(approvals[0].sendEmail, true);
  assert.equal(approvals[0].action, "await_funds");
  const messagesSent = [];
  const conversation = load("components/requests/RequestConversation.tsx", { states: { 0: "Status update for the customer." }, actions: {
    sendAdminRequestMessage: async input => { messagesSent.push(input); return { data: { id: "sent-message" } }; },
  } });
  const messageProps = { requestId: request.id, version: request.version, messages: [], admin: true, locale: "en", onUpdated: async () => {} };
  tree = conversation.rerender("RequestConversation", messageProps);
  const messageLabel = elements(tree, node => node.type === "label" && textOf(node) === "Send email to customer")[0];
  elements(messageLabel, node => node.type === "input")[0].props.onChange({ target: { checked: true } });
  assert.equal(messagesSent.length, 0);
  tree = conversation.rerender("RequestConversation", messageProps);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(messagesSent.length, 1); assert.equal(messagesSent[0].sendEmail, true);
});

/** Observe background refresh registrations without real browser timers. */
function requestRefreshFixture({ admin = true, status = "pending", component = "RequestDetailView" } = {}) {
  const descriptors = { window: Object.getOwnPropertyDescriptor(globalThis, "window"), document: Object.getOwnPropertyDescriptor(globalThis, "document") };
  const timeouts = new Map(), intervals = new Map(), windowEvents = new Map(), documentEvents = new Map(), subscriptions = new Map();
  let timerId = 0, deliveryReads = 0, detailReads = 0;
  const visibility = { visibilityState: "visible", addEventListener: (name, callback) => documentEvents.set(name, callback), removeEventListener: name => documentEvents.delete(name) };
  let latest = { request, receipts: [], messages: [],
    events: [{ id: "mail-event", event_type: "await_funds", created_at: request.created_at }],
    deliveries: [{ id: "mail-delivery", event_id: "mail-event", request_id: request.id, audience: "customer", status, last_error: null }],
  };
  const read = async () => { detailReads++; return { data: component === "RequestList" ? [latest.request] : latest }; };
  const harness = load(`components/requests/${component}.tsx`, { captureEffects: true, states: { 0: component === "RequestList" ? [request] : latest, 1: false }, actions: {
    getAdminRequest: read, getMyRequest: read, listAdminRequests: read, listMyRequests: read, getRequestBankAccounts: async () => ({ data: [] }),
    getAdminRequestDeliveries: async () => { deliveryReads++; return { data: latest.deliveries }; },
  }, supabase: {
    channel(name) {
      const channel = { on(_event, _filter, callback) { subscriptions.set(name, callback); return this; }, subscribe() { return this; }, name };
      return channel;
    },
    removeChannel: async channel => { subscriptions.delete(channel.name); },
  } });
  const props = { id: request.id, admin, locale: "en" };
  // Import browser-aware libraries before installing timer-only globals, so
  // these effect tests do not change the later server-render tests' environment.
  Object.defineProperty(globalThis, "document", { configurable: true, value: visibility });
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    setTimeout: (callback, delay) => { const id = ++timerId; timeouts.set(id, { callback, delay }); return id; },
    clearTimeout: id => timeouts.delete(id),
    setInterval: (callback, delay) => { const id = ++timerId; intervals.set(id, { callback, delay }); return id; },
    clearInterval: id => intervals.delete(id), addEventListener: (name, callback) => windowEvents.set(name, callback), removeEventListener: name => windowEvents.delete(name),
  } });
  harness.rerender(component, props);
  let cleanups = harness.runEffects();
  const cleanup = () => { cleanups.forEach(fn => fn()); cleanups = []; };
  return {
    visibility, timeouts, intervals, windowEvents, documentEvents, subscriptions, cleanup,
    get deliveryReads() { return deliveryReads; }, get detailReads() { return detailReads; },
    get latest() { return latest; }, set latest(value) { latest = value; },
    tree: () => harness.rerender(component, props),
    restore() {
      cleanup();
      for (const name of ["window", "document"]) {
        if (descriptors[name]) Object.defineProperty(globalThis, name, descriptors[name]);
        else delete globalThis[name];
      }
    },
  };
}

test("admin requests load once without polling, focus refresh, realtime or email delivery checks", async () => {
  for (const component of ["RequestDetailView", "RequestList"]) {
    for (const status of ["pending", "leased", "provider_accepted", "delivered", "failed", "skipped"]) {
      const fixture = requestRefreshFixture({ component, status });
      try {
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(fixture.detailReads, 1, "Initial load remains available");
        assert.equal(fixture.deliveryReads, 0);
        assert.equal(fixture.timeouts.size, 0);
        assert.equal(fixture.intervals.size, 0);
        assert.equal(fixture.windowEvents.has("focus"), false);
        assert.equal(fixture.documentEvents.has("visibilitychange"), false);
        assert.equal(fixture.subscriptions.size, 0);
      } finally { fixture.restore(); }
    }
  }
});

test("manual admin Refresh retrieves request and email delivery status together", async () => {
  for (const component of ["RequestDetailView", "RequestList"]) {
    const fixture = requestRefreshFixture({ component });
    try {
      await new Promise(resolve => setImmediate(resolve));
      fixture.latest = { ...fixture.latest, request: { ...request, version: request.version + 1, reference_code: "ZE09999" },
        deliveries: fixture.latest.deliveries.map(delivery => ({ ...delivery, status: "delivered" })),
      };
      assert.doesNotMatch(markup(fixture.tree()), /ZE09999/);
      await elements(fixture.tree(), node => node.type === "button" && textOf(node) === "Refresh")[0].props.onClick();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(fixture.detailReads, 2);
      assert.equal(fixture.deliveryReads, 0);
      const tree = fixture.tree();
      assert.match(markup(tree), /ZE09999/);
      if (component === "RequestDetailView") {
        assert.match(textOf(elements(tree, node => node.props.className === "emailActivity")[0]), /Delivered/);
        assert.equal(elements(tree, node => node.type?.name === "RequestConversation")[0].props.version, request.version + 1);
      }
      assert.equal(fixture.timeouts.size, 0);
      assert.equal(fixture.intervals.size, 0);
    } finally { fixture.restore(); }
  }
});

test("customer requests retain five-minute polling, focus refresh and request realtime", async () => {
  for (const component of ["RequestDetailView", "RequestList"]) {
    const fixture = requestRefreshFixture({ component, admin: false });
    try {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(fixture.detailReads, 1);
      assert.equal(fixture.timeouts.size, 0);
      assert.equal(fixture.intervals.size, 1);
      assert.equal([...fixture.intervals.values()][0].delay, 300000);
      assert.equal(fixture.windowEvents.has("focus"), true);
      assert.equal(fixture.documentEvents.has("visibilitychange"), true);
      assert.equal(fixture.subscriptions.size, component === "RequestDetailView" ? 1 : 0);
      fixture.cleanup();
      assert.equal(fixture.intervals.size, 0);
      assert.equal(fixture.windowEvents.size, 0);
      assert.equal(fixture.documentEvents.size, 0);
      assert.equal(fixture.subscriptions.size, 0);
    } finally { fixture.restore(); }
  }
});

test("customer realtime uses an owner-scoped signal instead of sensitive request tables", () => {
  const dashboardHook = fs.readFileSync(path.join(projectRoot, "hooks/useDashboardRequests.ts"), "utf8");
  const requestDetail = fs.readFileSync(path.join(projectRoot, "components/requests/RequestDetailView.tsx"), "utf8");
  const migration = fs.readFileSync(path.join(projectRoot, "supabase/migrations/20260921_33_customer_request_realtime_signals.sql"), "utf8");

  assert.match(dashboardHook, /table:\s*["']exchange_request_realtime_signals["']/);
  assert.doesNotMatch(dashboardHook, /table:\s*["']exchange_requests["']/);
  assert.match(requestDetail, /table:\s*["']exchange_request_realtime_signals["'][^\n]+filter:\s*`request_id=eq\.\$\{id\}`/);
  assert.doesNotMatch(requestDetail, /table:\s*["'](?:exchange_requests|exchange_request_messages|request_messages)["']/);

  assert.match(migration, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(migration, /REVOKE ALL ON public\.exchange_request_realtime_signals FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT SELECT ON public\.exchange_request_realtime_signals TO authenticated/i);
  assert.match(migration, /FOR SELECT TO authenticated\s+USING \(user_id = auth\.uid\(\)\)/i);
  assert.doesNotMatch(migration, /GRANT\s+(?:ALL|INSERT|UPDATE|DELETE)[^;]*TO authenticated/i);
  assert.doesNotMatch(migration, /GRANT SELECT ON public\.(?:exchange_requests|exchange_request_messages)\b[^;]*TO authenticated/i);
  assert.match(migration, /SECURITY DEFINER\s+SET search_path = pg_catalog, public/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.touch_exchange_request_realtime_signal\(\) FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /AFTER INSERT OR UPDATE OR DELETE ON public\.exchange_requests/i);
  assert.match(migration, /AFTER INSERT OR UPDATE OR DELETE ON public\.exchange_request_messages/i);
  assert.match(migration, /FROM public\.exchange_requests\s+ON CONFLICT \(request_id\)/i);
  assert.match(migration, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.exchange_request_realtime_signals/i);
});

test("five customer milestones distinguish approval, receipt review, cleared funds and completion", () => {
  const waiting = render("RequestProgress", { request: { ...request, evidence_submitted_at: "2026-09-13T01:00:00Z" }, locale: "en" });
  for (const label of ["Request Review", "Approved (Ready to Pay)", "Receipt Review", "Funds Confirmed", "Transfer Completed"]) assert.ok(waiting.includes(label));
  const beforeReceipt = render("RequestProgress", { request, locale: "en" });
  assert.match(beforeReceipt, /Receipt Review/);
  assert.equal((waiting.match(/aria-current="step"/g) || []).length, 1);
  assert.match(waiting.match(/<li[^>]*aria-current="step"[^>]*>(.*?)<\/li>/s)?.[1], /Receipt Review/);
  assert.doesNotMatch(waiting, /Handling target:/);
  const readyRequest = { ...request, status: "ready", funding_status: "confirmed", ready_at: "2026-09-14T01:00:00Z", funds_confirmed_at: "2026-09-14T01:00:00Z", handling_due_at: "2026-09-14T02:00:00Z" };
  const ready = render("RequestProgress", { request: readyRequest, locale: "en" });
  assert.match(ready, /Handling target:/);
  assert.match(ready.match(/<li[^>]*aria-current="step"[^>]*>(.*?)<\/li>/s)?.[1], /Funds Confirmed/);
  const held = render("RequestProgress", { request: { ...readyRequest, status: "under_review" }, locale: "en" });
  assert.match(held.match(/<li[^>]*aria-current="step"[^>]*>(.*?)<\/li>/s)?.[1], /Funds Confirmed/);
  const closed = render("RequestProgress", { request: { ...request, status: "cancelled" }, locale: "en" });
  assert.doesNotMatch(closed, /aria-current="step"/);
  const submitted = render("RequestProgress", { request: { ...request, status: "submitted", payment_approved_at: null }, locale: "en" });
  const current = submitted.match(/<li[^>]*aria-current="step"[^>]*>(.*?)<\/li>/s)?.[1];
  assert.match(current, /Request Review/); assert.doesNotMatch(current, /Approved \(Ready to Pay\)/);
});

test("milestone dates remain English in both locales and completion time never follows later chat updates", () => {
  const completed = { ...request, status: "completed", funding_status: "confirmed", funds_confirmed_at: "2026-09-14T01:00:00Z", updated_at: "2026-09-17T04:00:00Z" };
  const events = [{ id: "completion", event_type: "complete", sequence: 8, created_at: "2026-09-14T03:00:00Z" }];
  const en = render("RequestProgress", { request: completed, events, locale: "en" });
  const fa = render("RequestProgress", { request: completed, events, locale: "fa" });
  const times = html => [...html.matchAll(/<time dir="ltr" dateTime="([^"]+)">([^<]+)<\/time>/g)].map(match => [match[1], match[2]]);
  assert.deepEqual(times(fa), times(en)); assert.ok(times(fa).length >= 4);
  assert.ok(times(fa).every(([, text]) => /Sept? 2026/.test(text) && !/[\u06f0-\u06f9]/.test(text)));
  assert.ok(times(fa).some(([iso]) => iso === events[0].created_at));
  assert.ok(!times(fa).some(([iso]) => iso === completed.updated_at));
});

test("payment instructions expose real account details, reference description requirement and clearance timing", () => {
  const html = render("RequestPaymentInstructions", { request, locale: "en" });
  assert.match(html, /012-345/); assert.match(html, /0012345678/);
  assert.match(html, /aria-label="Copy Account name"/);
  assert.match(html, /aria-label="Copy BSB"/);
  assert.match(html, /aria-label="Copy Account Number"/);
  assert.doesNotMatch(html, /aria-label="Copy Bank"/);
  assert.doesNotMatch(html, /I’ve paid|upload receipt<\/a>|data-lottie-scene="bank-card"|lucide-landmark/);
  assert.match(html, /data-lottie-scene="mobile-payment"/);
  assert.match(html, /After transferring the funds, please upload your bank receipt below/);
  assert.match(html, /1,025 AUD/); assert.match(html, /Amount you need to transfer/);
  assert.match(html, /<bdi class="paymentNoticeField" dir="ltr">Description<\/bdi> and <bdi class="paymentNoticeField" dir="ltr">Reference<\/bdi>/);
  assert.match(html, /aria-label="Copy transaction code"/); assert.doesNotMatch(html, /Pay by/);
  assert.match(html, /may take 24 hours or more/);
  assert.match(html, /Paya and Satna clearing cycles/);
  assert.match(html, /Settlement follows the receiving bank operating calendar/);
  assert.match(html, /Processing starts only after funds settle/);
  assert.match(html, /A bank receipt does not guarantee cleared funds/);
  assert.match(html, /<details class="reviewDisclosure"><summary class="reviewTitle">/);
  assert.match(html, /Important Bank Timing Notes/);
  const uploaded = render("RequestPaymentInstructions", { request: { ...request, evidence_submitted_at: request.created_at }, locale: "en" });
  assert.match(uploaded, /^<details/); assert.doesNotMatch(uploaded, /Pay by/);
  const fa = render("RequestPaymentInstructions", { request, locale: "fa" });
  assert.match(fa, /کد تراکنش/); assert.match(fa, /پایا/); assert.doesNotMatch(fa, /\?{3}/);
  assert.match(fa, /مبلغی که باید واریز کنید/);
  assert.match(fa, /Description<\/bdi> و <bdi class="paymentNoticeField" dir="ltr">Reference/);
  assert.match(fa, /dir="rtl"/); assert.match(fa, /واریز فقط از حساب شخصی خودتان/);
  assert.match(fa, /تسویه طبق تقویم کاری بانک گیرنده/);
  assert.doesNotMatch(fa, /Settlement follows|Bank timing|Payment instructions|Copy transaction code/);
  const iran = render("RequestPaymentInstructions", { request: { ...request,
    quote: { ...request.quote, funding_currency: "IRT", recipient_currency: "AUD" },
    payment_details: { account_name: "Iran Account", bank_name: "Iran Bank", iban: "IR123456789", card_number: "1234567890123456" },
  }, locale: "en" });
  assert.doesNotMatch(iran, /aria-label="Copy Account name"|aria-label="Copy Bank"/);
  assert.match(iran, /aria-label="Copy SHABA\/IBAN"/);
  assert.match(iran, /aria-label="Copy Card number"/);
  assert.doesNotMatch(iran, /aria-label="Copy transaction code"/);
  assert.match(iran, /SHABA\/IBAN/);
  assert.doesNotMatch(render("RequestPaymentInstructions", { request: { ...request, quote: { ...request.quote, funding_currency: "IRT" }, payment_details: { iban: "IR123456789" } }, locale: "fa" }), /شماره شبا \/ IBAN/);
});

test("bank timing distinguishes incoming currencies and describes Australian bank delays", () => {
  for (const locale of ["en", "fa"]) {
    const aud = render("RequestBankTiming", { request, locale });
    assert.match(aud, locale === "fa" ? /۲۴ ساعت یا بیشتر/ : /24 hours or longer/);
    const irt = render("RequestBankTiming", { request: { ...request, quote: { ...request.quote, funding_currency: "IRT", recipient_currency: "AUD" } }, locale });
    assert.match(irt, locale === "fa" ? /حساب استرالیایی گیرنده/ : /AUD payout to the recipient/);
    assert.match(irt, locale === "fa" ? /وصول پرداخت تومانی/ : /Incoming Toman deposits/);
    assert.doesNotMatch(irt, /700|۷۰۰/);
  }
});

test("structured bank copy controls preserve exact values and show localized success and failure feedback", async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const copied = [];
  try {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => { copied.push(text); } } });
    for (const locale of ["en", "fa"]) {
      const harness = load("components/requests/RequestPaymentInstructions.tsx");
      const props = { request, locale };
      let tree = harness.rerender("RequestPaymentInstructions", props);
      const controls = locale === "en"
        ? [["Copy BSB", "012-345"], ["Copy Account Number", "0012345678"], ["Copy transaction code", "ZE01234"]]
        : [["کپی BSB", "012-345"], ["کپی Account Number", "0012345678"], ["کپی کد تراکنش", "ZE01234"]];
      for (const [label, value] of controls) {
        const button = elements(tree, node => node.type === "button" && node.props["aria-label"] === label)[0];
        assert.ok(button, `Missing ${label}`); button.props.onClick();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(copied.at(-1), value);
        tree = harness.rerender("RequestPaymentInstructions", props);
        assert.match(markup(elements(tree, node => node.type === "button" && node.props["aria-label"] === label)[0]), locale === "fa" ? /کپی شد/ : /Copied/);
        assert.match(markup(tree), /role="status"/);
      }
      navigator.clipboard.writeText = async () => { throw Error("Clipboard permission unavailable"); };
      elements(tree, node => node.type === "button")[0].props.onClick();
      await new Promise(resolve => setImmediate(resolve));
      const failure = markup(harness.rerender("RequestPaymentInstructions", props));
      assert.match(failure, /role="alert"/);
      assert.match(failure, locale === "fa" ? /متن را انتخاب و کپی کنید/ : /Select and copy the text/);
      assert.ok(failure.includes("0012345678"));
      navigator.clipboard.writeText = async text => { copied.push(text); };
    }
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else delete navigator.clipboard;
  }
});

test("legacy payment details remain unchanged and never infer individual account values", async () => {
  const legacy = { ...request, reference_code: "ZEBA033B62AA45", payment_details: null, payment_instructions_fa: null,
    payment_instructions: "Old BSB: 111-222\nCurrent BSB: 333-444\nAccount: 00112233" };
  const html = render("RequestPaymentInstructions", { request: legacy, locale: "fa" });
  assert.match(html, /Old BSB: 111-222/); assert.match(html, /Current BSB: 333-444/); assert.match(html, /ZEBA033B62AA45/);
  assert.match(html, /aria-label="کپی مشخصات حساب"/); assert.doesNotMatch(html, /aria-label="کپی کد شعبه/);
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  let value;
  try {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => { value = text; } } });
    const harness = load("components/requests/RequestPaymentInstructions.tsx");
    const tree = harness.rerender("RequestPaymentInstructions", { request: legacy, locale: "en" });
    elements(tree, node => node.type === "button" && node.props["aria-label"] === "Copy bank details")[0].props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(value, legacy.payment_instructions);
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else delete navigator.clipboard;
  }
});

test("bank receipt control accepts constrained files and displays escaped private attachment metadata", () => {
  const empty = render("RequestReceiptUpload", { request, receipts: [], locale: "en", onUploaded: async () => {} });
  assert.match(empty, /type="file"/); assert.match(empty, /application\/pdf,image\/jpeg,image\/png/);
  assert.match(empty, /class="upload receiptDropzone"/);
  assert.match(empty, /class="fileButton"/);
  assert.match(empty, /data-lottie-scene="document-upload-idle"/);
  assert.match(empty, /up to 4 MB/); assert.match(empty, /Submit and finalize receipt/);
  const html = render("RequestReceiptUpload", { request, receipts: [{ id: "r1", original_name: "<invoice>.pdf", size_bytes: 2048, created_at: request.created_at }], locale: "en", onUploaded: async () => {} });
  assert.doesNotMatch(html, /type="file"/); assert.match(html, /Add another receipt/);
  assert.match(html, /Receipt sent — we are checking your payment/);
  assert.match(html, /&lt;invoice&gt;\.pdf/); assert.match(html, /2 KB/);
  assert.doesNotMatch(html, /storage\/v1|public\/request-receipts/);
  const admin = render("RequestReceiptUpload", { request, receipts: [], admin: true, locale: "en", onUploaded: async () => {} });
  assert.doesNotMatch(admin, /type="file"/);
  const completed = render("RequestReceiptUpload", { request: { ...request, status: "completed" }, receipts: [], locale: "en", onUploaded: async () => {} });
  assert.doesNotMatch(completed, /type="file"/);
});

test("dropping a receipt selects it and enables the review submission", () => {
  const dropped = new File(["%PDF-dropped"], "bank-drop.pdf", { type: "application/pdf" });
  const harness = load("components/requests/RequestReceiptUpload.tsx");
  const props = { request, receipts: [], locale: "en", onUploaded: async () => {} };
  let tree = harness.rerender("RequestReceiptUpload", props);
  const target = elements(tree, node => node.type === "div" && typeof node.props.onDrop === "function")[0];
  let prevented = false;
  target.props.onDrop({ preventDefault() { prevented = true; }, dataTransfer: { files: [dropped] } });
  tree = harness.rerender("RequestReceiptUpload", props);
  assert.equal(prevented, true);
  assert.match(markup(tree), /bank-drop\.pdf/);
  const submit = elements(tree, node => node.type === "button" && node.props.type === "submit")[0];
  assert.equal(submit.props.disabled, false);
});

test("receipt uploads retain their command key after an uncertain result and refresh after success", async () => {
  const file = new File(["%PDF-test"], "bank.pdf", { type: "application/pdf" });
  const calls = []; let refreshed = 0;
  const { RequestReceiptUpload } = load("components/requests/RequestReceiptUpload.tsx", {
    states: { 0: file }, actions: { uploadRequestReceipt: async body => {
      calls.push({ requestId: body.get("requestId"), commandKey: body.get("commandKey"), file: body.get("file") });
      if (calls.length === 1) throw Error("Connection interrupted");
      return { data: { id: "receipt-saved" } };
    } },
  });
  const element = RequestReceiptUpload({ request, receipts: [], locale: "en", onUploaded: async () => { refreshed++; } });
  const form = elements(element, node => node.type === "form")[0];
  await form.props.onSubmit({ preventDefault() {} }); await form.props.onSubmit({ preventDefault() {} });
  assert.equal(calls.length, 2); assert.equal(calls[0].requestId, request.id);
  assert.match(calls[0].commandKey, /^[\da-f-]{36}$/); assert.equal(calls[0].commandKey, calls[1].commandKey);
  assert.equal(calls[0].file.name, "bank.pdf"); assert.equal(refreshed, 1);
});

test("unsupported and oversized receipts never call the upload action", async () => {
  for (const file of [new File(["unsafe"], "receipt.html", { type: "text/html" }), new File([new Uint8Array(4 * 1024 * 1024 + 1)], "big.pdf", { type: "application/pdf" })]) {
    let called = false;
    const { RequestReceiptUpload } = load("components/requests/RequestReceiptUpload.tsx", { states: { 0: file }, actions: { uploadRequestReceipt: async () => { called = true; } } });
    const element = RequestReceiptUpload({ request, receipts: [], locale: "en", onUploaded: async () => {} });
    await elements(element, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.equal(called, false);
  }
});

test("bank details and receipt submission stay unavailable until admin payment approval", () => {
  const pending = { ...request, status: "submitted", payment_approved_at: null, funding_due_at: null };
  for (const locale of ["en", "fa"]) {
    // Deliberately leave stale bank values present: the component gate must hide them.
    const bank = render("RequestPaymentInstructions", { request: pending, locale });
    const upload = render("RequestReceiptUpload", { request: pending, receipts: [], locale, onUploaded: async () => {} });
    assert.equal(bank, ""); assert.equal(upload, "");
    const approved = render("RequestPaymentInstructions", { request, locale });
    assert.match(approved, /012-345/); assert.match(approved, /0012345678/); assert.match(approved, /ZE01234/);
    const form = render("RequestReceiptUpload", { request, receipts: [], locale, onUploaded: async () => {} });
    assert.match(form, /type="file"/);
    assert.match(form, locale === "fa" ? /ارسال و ثبت نهایی رسید/ : /Submit and finalize receipt/);
  }
});

test("one receipt submission moves to bank review and additional receipts use a secondary action", async () => {
  for (const locale of ["en", "fa"]) {
    const calls = []; let refreshed = 0;
    const file = new File(["%PDF-one-step"], "payment.pdf", { type: "application/pdf" });
    const harness = load("components/requests/RequestReceiptUpload.tsx", { actions: { uploadRequestReceipt: async body => {
      calls.push({ requestId: body.get("requestId"), file: body.get("file"), key: body.get("commandKey") });
      return { data: { id: "receipt-saved" } };
    } } });
    const props = { request, receipts: [], locale, onUploaded: async () => { refreshed++; } };
    let tree = harness.rerender("RequestReceiptUpload", props);
    assert.match(markup(tree), /data-lottie-scene="document-upload-idle"/);
    elements(tree, node => node.type === "input" && node.props.type === "file")[0].props.onChange({ target: { files: [file] } });
    tree = harness.rerender("RequestReceiptUpload", props);
    const submit = elements(tree, node => node.type === "button" && node.props.type === "submit");
    assert.equal(submit.length, 1); assert.equal(submit[0].props.disabled, false);
    const sending = elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.match(markup(harness.rerender("RequestReceiptUpload", props)), /data-lottie-scene="document-upload"/);
    await sending;
    assert.equal(calls.length, 1); assert.equal(calls[0].requestId, request.id); assert.equal(calls[0].file.name, "payment.pdf");
    assert.match(calls[0].key, /^[\da-f-]{36}$/); assert.equal(refreshed, 1);
    tree = harness.rerender("RequestReceiptUpload", props);
    const html = markup(tree);
    assert.match(html, locale === "fa" ? /در حال بررسی واریز شما/ : /we are checking your payment/);
    assert.match(html, /data-lottie-scene="document-upload-success"/);
    assert.doesNotMatch(html, /type="file"|type="submit"|Bank payment reference/);
    const additional = elements(tree, node => node.type === "button" && (locale === "fa" ? /افزودن رسید دیگر/ : /Add another receipt/).test(textOf(node)))[0];
    assert.ok(additional); additional.props.onClick();
    tree = harness.rerender("RequestReceiptUpload", props);
    assert.equal(elements(tree, node => node.type === "input" && node.props.type === "file").length, 1);
  }
});

test("a known receipt success stays sent even if refreshing the dashboard fails", async () => {
  const harness = load("components/requests/RequestReceiptUpload.tsx", { states: { 0: new File(["%PDF-saved"], "saved.pdf", { type: "application/pdf" }) },
    actions: { uploadRequestReceipt: async () => ({ data: { id: "receipt-saved" } }) } });
  const props = { request, receipts: [], locale: "en", onUploaded: async () => { throw Error("Refresh unavailable"); } };
  const tree = harness.rerender("RequestReceiptUpload", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  const html = markup(harness.rerender("RequestReceiptUpload", props));
  assert.match(html, /Receipt sent/); assert.match(html, /Refresh to see the latest status/);
  assert.doesNotMatch(html, /Sending was not confirmed|type="submit"/);
});

test("destination reconciliation follows confirmed funds and uses supported bank methods", () => {
  const detail = { request: { ...request, status: "processing", funding_status: "confirmed" }, events: [], receipts: [] };
  const html = render("RequestDetailView", { id: request.id, admin: true, locale: "en" }, { states: { 0: detail, 1: false, 6: "complete", 22: [
    { id: "aud-account", account_name: "AUD collection", currency: "AUD" }, { id: "irt-account", account_name: "Iran payout", currency: "IRT" },
  ] } });
  assert.match(html, /Transfer method/); assert.match(html, /Free transfer/);
  assert.doesNotMatch(html, /bank_transfer/); assert.match(html, /I verified the destination account, amount and successful settlement/);
  const ready = render("RequestDetailView", { id: request.id, admin: true, locale: "en" }, { states: { 0: { ...detail, request: { ...detail.request, status: "ready" } }, 1: false } });
  assert.match(ready, /Reconcile &amp; complete/); assert.doesNotMatch(ready, /Settlement reference/);
  const unfunded = render("RequestDetailView", { id: request.id, admin: true, locale: "en" }, { states: { 0: { ...detail, request }, 1: false } });
  assert.doesNotMatch(unfunded, /Reconcile &amp; complete|Settlement reference/);
  const customer = render("RequestDetailView", { id: request.id, locale: "en" }, { states: { 0: { ...detail, request: { ...detail.request, status: "completed" } }, 1: false } });
  assert.match(customer, /href="\/api\/requests\/request-test\/receipt"/);
  assert.doesNotMatch(customer, /Confirm funds received|Reconcile &amp; complete|Settlement reference/);
});

test("service selector prices Priority separately and submission waits for approval before exposing payment details", () => {
  const props = { input: { locale: "en" }, disabled: false, validationMessage: null };
  const html = render("OnlineRequestSubmit", props, { states: { 0: policy, 1: false } });
  assert.match(html, /<legend[^>]*>Select Service Type<\/legend>/); assert.match(html, /value="standard"/); assert.match(html, /value="priority"/);
  assert.match(html, /25 AUD/); assert.match(html, /Est\. Processing Time: 4 hours/);
  assert.match(html, /Important Bank Timing Notes/); assert.match(html, /Origin \(Australia\)/);
  assert.match(html, /Service Business Hours/); assert.match(html, /Business Hours \(Sydney Time\)/);
  assert.equal((html.match(/<details class="reviewDisclosure">/g) || []).length, 2);
  assert.equal((html.match(/<summary class="reviewTitle">/g) || []).length, 2);
  assert.equal((html.match(/<ul class="timingList">/g) || []).length, 2);
  assert.equal((html.match(/data-lottie-scene="announcement"/g) || []).length, 2);
  assert.match(html, /<section class="reviewFlow"/);
  assert.match(html, /Review Final Summary/);
  const saved = render("OnlineRequestSubmit", props, { states: { 0: policy, 1: false, 8: { ...request, status: "submitted", payment_approved_at: null } } });
  assert.match(saved, /Your request is submitted/); assert.match(saved, /awaiting approval/i);
  assert.doesNotMatch(saved, /012-345|0012345678|TEST BANK|Copy BSB|Send receipt/);
  assert.match(saved, /ZE01234/);
  assert.match(saved, /href="\/en\/dashboard\/requests\/request-test"/);
  assert.doesNotMatch(saved, /will be notified|by email|queued for email/);
  const fa = render("OnlineRequestSubmit", { ...props, input: { locale: "fa" } }, { states: { 0: policy, 1: false } });
  assert.match(fa, /dir="rtl"/); assert.match(fa, /<legend[^>]*>انتخاب نوع سرویس<\/legend>/);
  assert.match(fa, /ساعات کاری سرویس/); assert.match(fa, /زمان تقریبی پردازش: ۴ ساعت/);
  assert.doesNotMatch(fa, /Priority timing|Service hours|Handling target/);
  const reverse = render("OnlineRequestSubmit", { ...props, input: { locale: "en", txType: "buy_aud" } }, { states: { 0: policy, 1: false } });
  assert.match(reverse, /Important Bank Timing Notes/);
  assert.match(reverse, /Origin \(Iran\)/); assert.match(reverse, /Destination \(Australia\)/);
  assert.doesNotMatch(reverse, /Origin \(Australia\)/);
  const custom = render("OnlineRequestSubmit", props, { states: { 0: { ...policy, standard_minutes: 800, opening_hour: 10, closing_hour: 18, holidays: ["2026-12-20"] }, 1: false } });
  assert.match(custom, /Est\. Processing Time: 13\.33 hours/);
  assert.match(custom, /10:00–18:00/);
  assert.match(custom, /2026-12-20/);
});

test("final quote shows saved loyalty and promo benefits in Toman without deducting them twice", () => {
  const quote = { ...request.quote, loyalty_discount: 150000, discount_amount: 250000, promo_code: "WELCOME" };
  for (const locale of ["en", "fa"]) {
    const html = render("RequestQuoteFacts", { quote, locale, receipt: true });
    const { requestMoney } = load("components/requests/request-labels.ts");
    const money = (amount, currency) => requestMoney(amount, currency, locale).replace(/ AUD$/, locale === "fa" ? " دلار استرالیا" : " AUD").replace(/ Toman$/, " Tomans");
    const plain = html.replace(/<[^>]*>/g, "");
    assert.ok(plain.includes(money(150000, "IRT")));
    assert.ok(plain.includes(money(250000, "IRT")));
    assert.ok(plain.includes(money(quote.funding_total, "AUD")));
    assert.match(html, /WELCOME/);
    assert.match(html, locale === "fa" ? /تخفیف وفاداری این انتقال/ : /Loyalty savings on this transfer/);
    const reverse = render("RequestQuoteFacts", { quote: { ...quote, funding_currency: "IRT", funding_total: 53300000, recipient_currency: "AUD", recipient_amount: 1000 }, locale, receipt: true });
    assert.ok(reverse.replace(/<[^>]*>/g, "").includes(money(53300000, "IRT")));
    assert.ok(reverse.replace(/<[^>]*>/g, "").includes(money(150000, "IRT")));
    const noPromo = render("RequestQuoteFacts", { quote: { ...quote, promo_code: null, discount_amount: 0 }, locale, receipt: true });
    assert.doesNotMatch(noPromo, /Promo code savings|تخفیف با کد|WELCOME/);
  }
});

test("exchange and loyalty rates stay distinct in the final quote and transaction details", () => {
  for (const locale of ["fa", "en"]) for (const direction of ["buy_aud", "sell_aud"]) {
    const sign = direction === "buy_aud" ? -1 : 1;
    const loyaltyRate = 181000 + sign * 1260.25;
    const appliedRate = loyaltyRate + sign * 100;
    const quote = { ...request.quote, customer_request_type: direction, base_rate: 181000,
      loyalty_rate_discount: 1260.25, applied_rate: appliedRate, promo_rate_discount: 100,
      promo_code: "WELCOME", discount_amount: 100000 };
    const { formatLocalizedNumber } = load("lib/numbers.ts");
    const shown = value => formatLocalizedNumber(value, locale, { maximumFractionDigits: 6 });
    for (const html of [
      render("RequestQuoteFacts", { quote, locale, receipt: true }),
      render("RequestTransactionSummary", { request: { ...request, quote }, locale }),
    ]) {
      const rates = [...html.matchAll(/<div[^>]*data-exchange-rate="(base|loyalty|applied)"[^>]*>([\s\S]*?)<\/div>/g)];
      assert.equal(rates.length, 3);
      for (const [key, amount] of [["base", 181000], ["loyalty", loyaltyRate], ["applied", appliedRate]]) {
        assert.ok(rates.find(row => row[1] === key)[2].includes(shown(amount)));
      }
      assert.match(html, locale === "fa" ? /نرخ تبدیل<\/dt>/ : /Exchange rate<\/dt>/);
      assert.match(html, locale === "fa" ? /نرخ وفاداری<\/dt>/ : /Loyalty rate<\/dt>/);
      assert.doesNotMatch(html, /هر دلار استرالیا|Rate per AUD|1 AUD =/);
    }
    const invoice = render("RequestQuoteFacts", { quote, locale, receipt: true });
    assert.ok(invoice.indexOf('data-exchange-rate="loyalty"') < invoice.indexOf("<details"), "Both rates are visible without expanding the invoice");
    const noPromo = render("RequestQuoteFacts", { quote: { ...quote, applied_rate: loyaltyRate, promo_code: null, promo_rate_discount: 0, discount_amount: 0 }, locale, receipt: true });
    assert.doesNotMatch(noPromo, /data-exchange-rate="applied"/);
  }
  const { quoteExchangeRates } = load("lib/requests/rates.ts");
  const legacy = quoteExchangeRates(request.quote);
  assert.equal(legacy.base, null);
  assert.equal(legacy.loyalty, request.quote.applied_rate);
  const revisedQuote = { ...request.quote, customer_request_type: "buy_aud", base_rate: 181000,
    loyalty_rate_discount: 1260, applied_rate: 179000, admin_adjusted: true };
  assert.deepEqual(quoteExchangeRates(revisedQuote), { base: 181000, loyalty: 179740, applied: 179000, original: true });
  const revised = render("RequestQuoteFacts", { quote: revisedQuote, locale: "fa", receipt: true });
  assert.match(revised, /نرخ تبدیل اصلاح‌شده/);
  assert.match(revised, /۱۷۹٬۰۰۰/);
});

test("final quote presents its actual one-hour validity and locks submission after expiry", () => {
  const input = { locale: "en", serviceTier: "standard" };
  const quote = { id: "quote-preview", created_at: "2026-09-30T02:00:00.000Z", expires_at: "2026-09-30T03:00:00.000Z", snapshot: { ...request.quote, policy_snapshot: { ...policy, quote_minutes: 60 } } };
  const states = { 0: policy, 1: false, 3: quote, 4: JSON.stringify(input), 5: true, 9: Date.parse("2026-09-30T02:30:00.000Z") };
  const html = render("OnlineRequestSubmit", { input: { locale: "en" }, disabled: false, validationMessage: null }, { states });
  assert.match(html, /Valid for 1 hour/);
  assert.match(html, /data-lottie-scene="receipt-upload"/);
  assert.match(html, /Submit request/);
  const expired = render("OnlineRequestSubmit", { input: { locale: "en" }, disabled: false, validationMessage: null }, { states: { ...states, 9: Date.parse(quote.expires_at) } });
  assert.match(expired, /Quote expired/);
  assert.doesNotMatch(expired, /Submit request/);
});

test("main dashboard composes self-service submission and discoverable request history", () => {
  const hub = fs.readFileSync(path.join(projectRoot, "components/dashboard/DashboardRequestHub.tsx"), "utf8");
  const dashboard = fs.readFileSync(path.join(projectRoot, "app/[locale]/dashboard/page.tsx"), "utf8");
  assert.match(hub, /<OnlineRequestSubmit/); assert.match(hub, /institutionName:/); assert.doesNotMatch(hub, /invoiceReference:/);
  assert.doesNotMatch(hub, /buildWhatsAppUrl|whatsappWindow|onSaveTransaction/);
  assert.match(dashboard, /<DashboardHistoryPanel/);
  const history = fs.readFileSync(path.join(projectRoot, "components/dashboard/DashboardHistoryPanel.tsx"), "utf8");
  assert.match(history, /<DashboardActivity/);
  assert.match(history, /useDashboardRequests/);
  assert.doesNotMatch(dashboard, /processTransactionSecurely/);
});

test("management settings keep payment initiation and Australian bank clearance as separate windows", () => {
  const html = render("RequestSettingsForm", {}, { states: { 0: { version: 1, settings: policy }, 2: false } });
  assert.match(html, /Payment window · hours/);
  assert.match(html, /AU bank review allowance · hours/);
  assert.match(html, /review deadline, not a required wait/);
  assert.match(html, /min="24" max="168" step="any"[^>]*value="24"/);
  assert.match(html, /Handling starts after cleared funds and checks/);
  assert.match(html, /Iran bank notice · English/); assert.match(html, /Iran bank notice · فارسی/);
  assert.match(html, /maxLength="2000"/i);
  assert.match(html, /id="request-timing"[^>]*hidden=""/);
  assert.match(html, /aria-controls="request-timing"/);
});

test("hour edits save the correct minute values and fractional hours render in both customer languages", async () => {
  let saved;
  const h = load("components/requests/RequestSettingsForm.tsx", { states: { 0: { version: 1, settings: policy }, 2: false }, actions: {
    saveRequestSettings: async input => { saved = input; return { data: { version: 2, settings: input.settings } }; },
  } });
  let tree = h.rerender("RequestSettingsForm", {});
  elements(tree, node => node.type === "input" && node.props.name === "standard_minutes")[0].props.onChange({ target: { valueAsNumber: 13.33 } });
  elements(tree, node => node.type === "input" && node.props.name === "quote_minutes")[0].props.onChange({ target: { valueAsNumber: 0.5 } });
  tree = h.rerender("RequestSettingsForm", {});
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(saved.settings.standard_minutes, 800);
  assert.equal(saved.settings.quote_minutes, 30);
  assert.equal(saved.settings.australian_clearance_minutes, 1440);
  for (const locale of ["en", "fa"]) {
    const html = render("OnlineRequestSubmit", { input: { locale }, disabled: false, validationMessage: null }, { states: { 0: { ...policy, standard_minutes: 800, priority_minutes: 30 }, 1: false } });
    assert.match(html, locale === "fa" ? /۱۳\.۳۳ ساعت/ : /13\.33 hours/);
    assert.match(html, locale === "fa" ? /۰\.۵ ساعت/ : /0\.5 hours/);
  }
});

test("settings sections retain structured bank fields and separate English and Persian notes during editing", async () => {
  let saved;
  const harness = load("components/requests/RequestSettingsForm.tsx", { states: {
    0: { version: 1, settings: policy }, 1: "", 2: false,
  }, actions: { saveRequestSettings: async input => { saved = input; return { data: { version: 2, settings: input.settings } }; } } });
  let tree = harness.rerender("RequestSettingsForm", {});
  let sections = elements(tree, node => node.type === "section");
  assert.equal(sections.filter(node => !node.props.hidden).length, 1);
  // Routes & limits opens first: it is the section changed most often.
  assert.equal(sections.find(node => !node.props.hidden).props.id, "request-routes");
  elements(tree, node => node.type === "button" && node.props["aria-controls"] === "request-bank-details")[0].props.onClick();
  tree = harness.rerender("RequestSettingsForm", {});
  sections = elements(tree, node => node.type === "section");
  assert.equal(sections.find(node => !node.props.hidden).props.id, "request-bank-details");
  const bankSection = sections.find(node => node.props.id === "request-bank-details");
  const bsb = elements(bankSection, node => node.type === "label" && textOf(node) === "BSB")[0];
  assert.ok(bsb); const bsbInput = elements(bsb, node => node.type === "input")[0];
  assert.equal(bsbInput.props.type, "text"); assert.equal(bsbInput.props.dir, "ltr");
  assert.equal(bsbInput.props.value, "012-345");
  bsbInput.props.onChange({ target: { value: "000-123" } });
  const persian = elements(tree, node => node.type === "button" && textOf(node) === "فارسی")[0];
  persian.props.onClick(); tree = harness.rerender("RequestSettingsForm", {});
  const faNotes = elements(tree, node => node.type === "label" && textOf(node).startsWith("AUD notes · فارسی"))[0];
  const faTextarea = elements(faNotes, node => node.type === "textarea")[0];
  assert.equal(faTextarea.props.dir, "rtl"); assert.equal(faTextarea.props.lang, "fa");
  assert.equal(faTextarea.props.value, policy.payment_instructions_aud_fa);
  faTextarea.props.onChange({ target: { value: "شرح تراکنش را وارد کنید." } });
  tree = harness.rerender("RequestSettingsForm", {});
  assert.match(markup(tree), /Unsaved changes/);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(saved.expectedVersion, 1); assert.equal(saved.settings.payment_details_aud.bsb, "000-123");
  assert.equal(saved.settings.payment_details_aud.account_number, "0012345678");
  assert.equal(saved.settings.payment_instructions_aud, policy.payment_instructions_aud);
  assert.equal(saved.settings.payment_instructions_aud_fa, "شرح تراکنش را وارد کنید.");
  assert.equal(saved.settings.management_emails, undefined);
});

test("routes & limits: each direction has its own switch and AUD limits, and saving sends them", async () => {
  let saved;
  const harness = load("components/requests/RequestSettingsForm.tsx", { states: {
    0: { version: 1, settings: policy }, 1: "", 2: false,
  }, actions: { saveRequestSettings: async input => { saved = input; return { data: { version: 2, settings: input.settings } }; } } });
  let tree = harness.rerender("RequestSettingsForm", {});
  const routes = elements(tree, node => node.type === "section" && node.props.id === "request-routes")[0];
  assert.ok(routes);
  assert.match(markup(routes), /Australia to Iran/); assert.match(markup(routes), /Iran to Australia/);
  // Settings saved before routes existed: both open, no minimum, the old single maximum.
  const maxInputs = elements(routes, node => node.type === "label" && textOf(node).startsWith("Maximum per transfer")).map(label => elements(label, node => node.type === "input")[0]);
  assert.deepEqual(maxInputs.map(input => input.props.value), [policy.max_amount_aud, policy.max_amount_aud]);
  const switches = elements(routes, node => node.type === "input" && node.props.type === "checkbox");
  assert.equal(switches.length, 2); assert.deepEqual(switches.map(input => input.props.checked), [true, true]);
  switches[1].props.onChange({ target: { checked: false } });
  tree = harness.rerender("RequestSettingsForm", {});
  const minimum = elements(tree, node => node.type === "label" && textOf(node).startsWith("Minimum per transfer"))[0];
  elements(minimum, node => node.type === "input")[0].props.onChange({ target: { value: "100", valueAsNumber: 100 } });
  tree = harness.rerender("RequestSettingsForm", {});
  const maximum = elements(tree, node => node.type === "label" && textOf(node).startsWith("Maximum per transfer"))[0];
  elements(maximum, node => node.type === "input")[0].props.onChange({ target: { value: "20000", valueAsNumber: 20000 } });
  tree = harness.rerender("RequestSettingsForm", {});
  assert.match(markup(tree), /Iran to Australia: off/);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(saved.settings.routes)), {
    sell_aud: { enabled: true, min_aud: 100, max_aud: 20000 },
    buy_aud: { enabled: false, min_aud: 0, max_aud: policy.max_amount_aud },
  });
});

test("existing settings hash links open the corresponding section", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const listeners = new Map();
  const fakeWindow = { location: { hash: "#request-terms" }, addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) };
  const cleanups = [];
  try {
    Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });
    const harness = load("components/requests/RequestSettingsForm.tsx", { captureEffects: true, states: { 0: { version: 1, settings: policy }, 2: false },
      actions: { getRequestSettings: async () => ({ data: { version: 1, settings: policy } }) } });
    let tree = harness.rerender("RequestSettingsForm", {});
    const panel = { open: false }; tree.props.ref.current = panel;
    cleanups.push(...harness.runEffects());
    await new Promise(resolve => setImmediate(resolve));
    tree = harness.rerender("RequestSettingsForm", {});
    assert.equal(panel.open, true);
    assert.equal(elements(tree, node => node.type === "section" && !node.props.hidden)[0].props.id, "request-terms");
    fakeWindow.location.hash = "#request-bank-details"; listeners.get("hashchange")();
    tree = harness.rerender("RequestSettingsForm", {});
    assert.equal(elements(tree, node => node.type === "section" && !node.props.hidden)[0].props.id, "request-bank-details");
  } finally {
    cleanups.forEach(cleanup => cleanup());
    if (original) Object.defineProperty(globalThis, "window", original); else delete globalThis.window;
  }
});

test("activity exposes private evidence details to management only", () => {
  const detail = { request, receipts: [], events: [{ id: "event-1", status: "awaiting_funds", event_type: "payment_evidence", public_message: "Payment reference submitted.", internal_message: "Private bank reference: ABC123", created_at: request.created_at }] };
  const admin = render("RequestDetailView", { id: request.id, admin: true, locale: "en" }, { states: { 0: detail, 1: false } });
  assert.match(admin, /Private bank reference: ABC123/);
  const customer = render("RequestDetailView", { id: request.id, locale: "en" }, { states: { 0: detail, 1: false } });
  assert.match(customer, /Transfer progress/);
  assert.doesNotMatch(customer, /Private bank reference|ABC123/);
});

test("staff confirm final amounts once for approved, held or late requests", () => {
  for (const status of ["under_review", "awaiting_funds", "action_required", "expired"]) {
    const html = render("RequestDetailView", { id: request.id, admin: true, locale: "en" }, { states: { 0: { request: { ...request, status }, events: [], receipts: [] }, 1: false } });
    assert.match(html, /Verify incoming payment/); assert.match(html, /Confirm funds received/);
    assert.doesNotMatch(html, /Correct recorded deposits|Include this deposit/);
  }
  for (const funding_status of ["refund_pending", "refunded"]) {
    const html = render("RequestDetailView", { id: request.id, admin: true, locale: "en" }, { states: { 0: { request: { ...request, status: "action_required", funding_status }, events: [], receipts: [] }, 1: false } });
    assert.doesNotMatch(html, /Verify incoming payment|Confirm funds received/);
  }
});

test("receipt upload is unavailable once funds are confirmed or a refund is in progress", () => {
  for (const fields of [
    { status: "expired" },
    { status: "under_review", funding_status: "confirmed" },
    { status: "action_required", funding_status: "confirmed" },
    { status: "action_required", funding_status: "refund_pending" },
    { status: "action_required", funding_status: "refunded" },
    { status: "action_required", priority_fee_status: "refund_pending" },
    { status: "action_required", priority_fee_status: "refunded" },
  ]) {
    const html = render("RequestReceiptUpload", { request: { ...request, ...fields }, receipts: [], locale: "en", onUploaded: async () => {} });
    assert.doesNotMatch(html, /type="file"/, JSON.stringify(fields));
  }
  const partial = render("RequestReceiptUpload", { request: { ...request, funding_status: "partial" }, receipts: [], locale: "en", onUploaded: async () => {} });
  assert.match(partial, /type="file"/);
});

const messages = [
  { id: "message-1", sender_role: "admin", body: "Earlier admin guidance", send_email: false, created_at: "2026-09-13T01:00:00Z" },
  { id: "message-2", sender_role: "customer", body: "First customer response", created_at: "2026-09-13T01:01:00Z" },
  { id: "message-3", sender_role: "admin", body: "Please confirm the sender name.", send_email: true, created_at: "2026-09-13T01:02:00Z" },
  { id: "message-4", sender_role: "customer", body: "Name confirmed. <script>alert('test')</script>", created_at: "2026-09-13T01:03:00Z" },
];

test("ordinary admin messages remain visible while reply links require an explicit customer question", () => {
  const { RequestAdminMessageBanner } = load("components/requests/RequestConversation.tsx");
  for (const locale of ["en", "fa"]) {
    const banner = markup(RequestAdminMessageBanner({ messages, locale }));
    assert.match(banner, /Please confirm the sender name/);
    assert.doesNotMatch(banner, /Earlier admin guidance|First customer response|Name confirmed/);
    assert.doesNotMatch(banner, /href="#request-conversation"/);
    assert.match(banner, locale === "fa" ? /پیام زرمان/ : /Message from Zarman/);
    assert.doesNotMatch(banner, locale === "fa" ? /ارسال پاسخ/ : /Reply/);
    const required = markup(RequestAdminMessageBanner({ messages, fallbackMessage: messages[2].body, replyRequired: true, locale }));
    assert.match(required, /href="#request-conversation"/);
    assert.match(required, locale === "fa" ? /ارسال پاسخ/ : /Reply/);
    const thread = render("RequestConversation", { requestId: request.id, version: request.version, messages, locale, onUpdated: async () => {} });
    assert.match(thread, /id="request-conversation"/);
    assert.match(thread, /data-lottie-scene="chat"/);
    assert.match(thread, locale === "fa" ? /پیام به مدیر/ : /Message to admin/);
    const direction = locale === "fa" ? "rtl" : "ltr";
    assert.match(thread, new RegExp(`<textarea[^>]*dir="${direction}"`));
    assert.match(thread, new RegExp(`<p dir="${direction}">`));
    assert.match(thread, /role="log" aria-live="polite"/);
    assert.match(thread, /maxLength="2000"/i);
    assert.match(thread, /&lt;script&gt;/); assert.doesNotMatch(thread, /<script>|Send email|Email requested|Website only/);
  }
  const fallback = markup(RequestAdminMessageBanner({ messages: [], fallbackMessage: "Existing request requires a reply.", replyRequired: true, locale: "en" }));
  assert.match(fallback, /Existing request requires a reply/);
  assert.equal(RequestAdminMessageBanner({ messages: [], fallbackMessage: null, locale: "en" }), null);
});

test("management sees customer replies and email choices while the compact conversation can reveal older messages", () => {
  const props = { requestId: request.id, version: request.version, messages: [...messages,
    { id: "message-5", sender_role: "customer", body: "Second customer response", created_at: "2026-09-13T01:04:00Z" },
    { id: "message-6", sender_role: "admin", body: "Latest website-only update", send_email: false, created_at: "2026-09-13T01:05:00Z" },
  ], admin: true, locale: "en", onUpdated: async () => {} };
  const harness = load("components/requests/RequestConversation.tsx");
  let tree = harness.rerender("RequestConversation", props);
  let html = markup(tree);
  assert.match(html, /Customer messages|Reply to customer/); assert.match(html, /Second customer response/);
  assert.match(html, /Email requested/); assert.match(html, /Website only/); assert.match(html, /Send email/);
  assert.doesNotMatch(html, /Earlier admin guidance|First customer response/);
  const earlier = elements(tree, node => node.type === "button" && /earlier messages/.test(textOf(node)))[0];
  assert.ok(earlier); earlier.props.onClick();
  tree = harness.rerender("RequestConversation", props); html = markup(tree);
  assert.match(html, /Earlier admin guidance/); assert.match(html, /First customer response/);
  assert.match(html, /Show recent messages/);
});

test("message sending retains retry identity, honors admin website-only choice and leaves customer email policy server-controlled", async () => {
  for (const admin of [true, false]) {
    const calls = []; let refreshed = 0;
    const actions = { [admin ? "sendAdminRequestMessage" : "sendMyRequestMessage"]: async input => {
      calls.push(input);
      if (calls.length === 1) throw Error("Connection interrupted");
      return { data: { id: "saved-message" } };
    } };
    const harness = load("components/requests/RequestConversation.tsx", { states: { 0: "  Payment name confirmed.  ", 1: false }, actions });
    const props = { requestId: request.id, version: request.version, messages: [], admin, locale: "en", onUpdated: async () => { refreshed++; } };
    let tree = harness.rerender("RequestConversation", props);
    await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    tree = harness.rerender("RequestConversation", props);
    await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.equal(calls.length, 2); assert.equal(calls[0].commandKey, calls[1].commandKey);
    assert.match(calls[0].commandKey, /^[\da-f-]{36}$/); assert.equal(calls[0].message, "Payment name confirmed.");
    assert.equal(calls[0].requestId, request.id); assert.equal(calls[0].expectedVersion, request.version);
    if (admin) assert.equal(calls[0].sendEmail, false);
    else assert.equal(Object.hasOwn(calls[0], "sendEmail"), false);
    assert.equal(refreshed, 1);
    const saved = markup(harness.rerender("RequestConversation", props));
    assert.match(saved, /Message sent/); assert.doesNotMatch(saved, /<textarea[^>]*>\s*Payment name confirmed/);
  }
});

test("blank messages never send, and Persian server errors stay localized without losing the draft", async () => {
  let calls = 0;
  const props = { requestId: request.id, version: request.version, messages: [], locale: "fa", onUpdated: async () => {} };
  const blank = load("components/requests/RequestConversation.tsx", { states: { 0: "   " }, actions: { sendMyRequestMessage: async () => { calls++; } } });
  await elements(blank.rerender("RequestConversation", props), node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(calls, 0);
  const unavailable = load("components/requests/RequestConversation.tsx", { states: { 0: "نام واریزکننده تأیید شد" }, actions: { sendMyRequestMessage: async () => ({ error: "Request changed. Refresh before sending." }) } });
  await elements(unavailable.rerender("RequestConversation", props), node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  const html = markup(unavailable.rerender("RequestConversation", props));
  assert.match(html, /نام واریزکننده تأیید شد/); assert.match(html, /role="alert"/);
  assert.match(html, /اطلاعات این درخواست تغییر کرده/); assert.doesNotMatch(html, /Request changed|Refresh before/);
});

test("a committed message with a lost response retries its original version and key after the thread refreshes", async () => {
  for (const admin of [true, false]) {
    const calls = []; const committed = new Map();
    let currentVersion = request.version;
    const harness = load("components/requests/RequestConversation.tsx", { states: { 0: "Confirming my payment details.", 1: false }, actions: {
      [admin ? "sendAdminRequestMessage" : "sendMyRequestMessage"]: async input => {
        calls.push(input);
        if (committed.has(input.commandKey)) return { data: committed.get(input.commandKey) };
        const message = { id: `message-${committed.size + 1}`, body: input.message };
        committed.set(input.commandKey, message); currentVersion++;
        return { error: "The response could not be received. Please retry." };
      },
    } });
    const props = () => ({ requestId: request.id, version: currentVersion, messages: [], admin, locale: "en", onUpdated: async () => {} });
    let tree = harness.rerender("RequestConversation", props());
    await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.equal(currentVersion, request.version + 1);
    tree = harness.rerender("RequestConversation", props());
    await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.equal(calls.length, 2); assert.equal(calls[1].expectedVersion, calls[0].expectedVersion);
    assert.equal(calls[1].commandKey, calls[0].commandKey); assert.equal(committed.size, 1);
    assert.match(markup(harness.rerender("RequestConversation", props())), /Message sent/);
  }
});

test("a definite stale message conflict refreshes the version and allows a fresh command identity", async () => {
  const calls = [];
  let currentVersion = request.version;
  const harness = load("components/requests/RequestConversation.tsx", { states: { 0: "Please review my transfer.", 1: false }, actions: {
    sendMyRequestMessage: async input => {
      calls.push(input);
      return calls.length === 1 ? { error: "This request has changed. Refresh the page before continuing." } : { data: { id: "message-saved" } };
    },
  } });
  const props = () => ({ requestId: request.id, version: currentVersion, messages: [], locale: "en", onUpdated: async () => { currentVersion = request.version + 1; } });
  let tree = harness.rerender("RequestConversation", props());
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  tree = harness.rerender("RequestConversation", props());
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(calls.length, 2); assert.equal(calls[1].expectedVersion, request.version + 1);
  assert.notEqual(calls[1].commandKey, calls[0].commandKey);
  assert.equal(calls[1].message, calls[0].message);
});

test("a committed final amount with a lost response advances after refresh without another payment", async () => {
  let latest = { request, events: [], receipts: [], messages: [] }; const calls = [];
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: latest, 1: false, 9: "1000", 15: "aud-account", 21: true }, actions: {
    mutateAdminRequest: async input => { calls.push(input); latest = { ...latest, request: { ...request, version: request.version + 1, status: "ready", funding_status: "confirmed", funding_received: 1000, quote: { ...request.quote, funding_total: 1000 } } }; return { error: "The response could not be received. Please retry." }; },
    getAdminRequest: async () => ({ data: latest }),
  } });
  const props = { id: request.id, admin: true, locale: "en" };
  let tree = h.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  elements(tree, node => node.type === "button" && textOf(node) === "Refresh")[0].props.onClick(); await new Promise(setImmediate);
  tree = h.rerender("RequestDetailView", props);
  assert.equal(calls.length, 1); assert.equal(calls[0].action, "finalize_funds");
  assert.equal(calls[0].payload.final_funding_total, 1000); assert.match(markup(tree), /Reconcile destination payment/);
});

test("a definite stale approval conflict can be retried using the refreshed request version", async () => {
  const detail = { request, events: [], receipts: [], messages: [] };
  const calls = [];
  const harness = load("components/requests/RequestDetailView.tsx", { states: {
    0: detail, 1: false, 6: "finalize_funds", 8: false, 15: "aud-account", 21: true,
  }, actions: {
    mutateAdminRequest: async input => {
      calls.push(input);
      return calls.length === 1 ? { error: "This request has changed. Refresh the page before continuing." } : { data: detail.request };
    },
    getAdminRequest: async () => ({ data: { ...detail, request: { ...request, version: request.version + 1 } } }),
  } });
  const props = { id: request.id, admin: true, locale: "en" };
  let tree = harness.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  elements(tree, node => node.type === "button" && textOf(node) === "Refresh")[0].props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  tree = harness.rerender("RequestDetailView", props);
  const confirmation = elements(tree, node => node.type === "label" && textOf(node).includes("I verified the customer payment"))[0];
  const checkbox = elements(confirmation, node => node.type === "input")[0];
  assert.equal(checkbox.props.checked, false);
  checkbox.props.onChange({ target: { checked: true } });
  tree = harness.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(calls.length, 2); assert.equal(calls[1].expectedVersion, request.version + 1);
  assert.notEqual(calls[1].commandKey, calls[0].commandKey);
  assert.deepEqual(calls[1].payload, calls[0].payload);
});

test("all conflict formats refresh once and stop stale form callbacks without replaying the mutation", async () => {
  for (const conflict of [
    { error: "Serialization failure", code: "40001" },
    { error: "Version mismatch", code: "PT409" },
    { error: "REQUEST_CONFLICT: Reload request" },
    { error: "This request has changed. Refresh the page before continuing.", code: "REQUEST_CONFLICT", retryable: false },
  ]) for (const refreshFails of [false, true]) {
    const detail = { request, events: [], receipts: [], messages: [] };
    const calls = [];
    let reads = 0;
    const h = load("components/requests/RequestDetailView.tsx", { states: {
      0: detail, 1: false, 6: "finalize_funds", 8: false, 15: "aud-account", 21: true,
    }, actions: {
      mutateAdminRequest: async input => { calls.push(input); return conflict; },
      getAdminRequest: async () => {
        reads++;
        return refreshFails ? { error: "Read unavailable" } : { data: { ...detail, request: { ...request, version: request.version + 1 } } };
      },
    } });
    const props = { id: request.id, admin: true, locale: "en" };
    const staleSubmit = elements(h.rerender("RequestDetailView", props), node => node.type === "form")[0].props.onSubmit;
    await staleSubmit({ preventDefault() {} });
    assert.equal(calls.length, 1); assert.equal(reads, 1);
    // Repeated old callbacks and renders may neither resend nor refetch forever.
    for (let i = 0; i < 5; i++) {
      await staleSubmit({ preventDefault() {} });
      h.rerender("RequestDetailView", props);
    }
    assert.equal(calls.length, 1); assert.equal(reads, 1);
    let tree = h.rerender("RequestDetailView", props);
    assert.match(markup(tree), /This request has changed/);
    const confirmation = elements(tree, node => node.type === "label" && textOf(node).includes("I verified the customer payment"))[0];
    const checkbox = elements(confirmation, node => node.type === "input")[0];
    assert.equal(checkbox.props.checked, false);
    checkbox.props.onChange({ target: { checked: true } });
    tree = h.rerender("RequestDetailView", props);
    await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.equal(calls.length, refreshFails ? 1 : 2);
    if (!refreshFails) {
      assert.equal(calls[1].expectedVersion, request.version + 1);
      assert.notEqual(calls[1].commandKey, calls[0].commandKey);
    }
  }
});

test("admin approval steps remain actionable and validate the explicit approval confirmation", async () => {
  for (const [status, action] of [["submitted", "await_funds"], ["awaiting_funds", "finalize_funds"], ["ready", "reconcile_complete"], ["processing", "complete"]]) {
    const calls = [];
    const harness = load("components/requests/RequestDetailView.tsx", { states: {
      0: { request: { ...request, status, payment_approved_at: status === "submitted" ? null : request.payment_approved_at, funding_status: ["ready", "processing"].includes(status) ? "confirmed" : "unpaid" }, events: [], receipts: [], messages: [] },
      1: false, 6: action, 9: "1025", 13: "irt-account", 14: "aud-account", 15: "aud-account",
      22: [{ id: "aud-account", account_name: "AUD collection", currency: "AUD" }, { id: "irt-account", account_name: "IRT payout", currency: "IRT" }],
    }, actions: { mutateAdminRequest: async input => { calls.push(input); return { error: "Unexpected mutation without confirmation" }; } } });
    const props = { id: request.id, admin: true, locale: "en" };
    let tree = harness.rerender("RequestDetailView", props);
    const html = markup(tree);
    assert.match(html, /class="actionForm"/);
    assert.match(html, /Send email to customer/);
    assert.match(html, /id="request-confirmation" type="checkbox"[^>]*required=""/);
    const form = elements(tree, node => node.type === "form")[0];
    const submit = elements(form, node => node.type === "button" && node.props.type === "submit")[0];
    assert.notEqual(submit.props.disabled, true);
    assert.equal(form.props.noValidate, true);
    await form.props.onSubmit({ preventDefault() {} });
    tree = harness.rerender("RequestDetailView", props);
    assert.equal(calls.length, 0);
    assert.match(markup(tree), /role="alert"/);
    assert.match(markup(tree), /tick the (?:cleared-funds verification|approval confirmation)/);
    assert.equal(elements(tree, node => node.props.id === "request-confirmation")[0].props["aria-invalid"], true);
    assert.match(html, /adminWorkspace/);
    assert.doesNotMatch(html, /class="progress"/);
    assert.doesNotMatch(html, /Copy BSB|Make your payment|Send receipt for review/);
  }
});

test("admin approval submits the chosen email policy and customer actions do not expose that control", async () => {
  const detail = { request: { ...request, status: "submitted", payment_approved_at: null }, events: [], receipts: [], messages: [] };
  const calls = [];
  const harness = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false }, actions: {
    mutateAdminRequest: async input => { calls.push(input); return { data: detail.request }; },
    getAdminRequest: async () => ({ data: detail }),
  } });
  const props = { id: request.id, admin: true, locale: "en" };
  let tree = harness.rerender("RequestDetailView", props);
  const approve = elements(tree, node => node.type === "button" && textOf(node) === "Approve request")[0];
  assert.ok(approve); assert.equal(approve.props.type, "submit");
  const labels = elements(tree, node => node.type === "label");
  const email = labels.find(node => textOf(node).includes("Send email to customer"));
  const confirm = labels.find(node => textOf(node).includes("I checked and approve the request details."));
  assert.ok(email); assert.ok(confirm);
  elements(email, node => node.type === "input")[0].props.onChange({ target: { checked: false } });
  elements(confirm, node => node.type === "input")[0].props.onChange({ target: { checked: true } });
  tree = harness.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(calls.length, 1); assert.equal(calls[0].action, "await_funds"); assert.equal(calls[0].sendEmail, false);
  assert.equal(calls[0].requestId, request.id); assert.equal(calls[0].expectedVersion, request.version);
  assert.match(calls[0].commandKey, /^[\da-f-]{36}$/);
  const customer = render("RequestDetailView", { id: request.id, locale: "en" }, { states: { 0: detail, 1: false } });
  assert.doesNotMatch(customer, /Approval actions|Send email|Confirm funds received|Add payment reference|Bank payment reference/);
  assert.match(customer, /customerLayout/); assert.doesNotMatch(customer, /adminWorkspace/);
  assert.match(customer, /data-transfer-overview/);
  assert.match(customer, /href="#request-transfer-details"/);
  assert.match(customer, /id="request-transfer-details"/);
  assert.match(customer, /aria-label="Transfer progress"/);
});

const fundingAccounts = [
  { id: "aud-account", account_name: "AUD collection", currency: "AUD" },
  { id: "irt-account", account_name: "IRT collection", currency: "IRT" },
];
function incomingDetail(currency = "AUD") {
  return { request: { ...request, evidence_submitted_at: request.created_at,
    quote: currency === "AUD" ? request.quote : { ...request.quote, funding_currency: "IRT", funding_total: 120000000, recipient_currency: "AUD", recipient_amount: 2235 },
  }, events: [], receipts: [], messages: [], payments: [] };
}
function requiredField(tree, id) {
  const field = elements(tree, node => node.props.id === id)[0];
  assert.ok(field, `Missing field ${id}`);
  return field;
}

test("funding form preserves a saved zero fee and submits edits in both directions", async () => {
  for (const [savedFee, nextFee] of [[0, 10], [10, 0]]) {
    const detail = incomingDetail(), calls = [];
    detail.request = { ...detail.request, accounting_overrides: { applied_rate: 56000, base_fee_aud: savedFee },
      quote: { ...detail.request.quote, base_fee_aud: 30 } };
    const harness = load("components/requests/RequestDetailView.tsx", { states: {
      0: detail, 1: false, 15: "aud-account", 21: true, 22: fundingAccounts,
    }, actions: { mutateAdminRequest: async input => { calls.push(input); return { error: "Synthetic save stopped" }; } } });
    const props = { id: request.id, admin: true, locale: "en" };
    let tree = harness.rerender("RequestDetailView", props);
    assert.equal(requiredField(tree, "request-accounting-fee").props.value, String(savedFee));
    assert.equal(requiredField(tree, "request-accounting-rate").props.value, "56,000");
    requiredField(tree, "request-accounting-fee").props.onChange({ target: { value: String(nextFee) } });
    requiredField(tree, "request-confirmation").props.onChange({ target: { checked: true } });
    tree = harness.rerender("RequestDetailView", props);
    await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].action, "finalize_funds");
    assert.equal(calls[0].payload.accounting_fee_aud, nextFee);
    assert.equal(calls[0].payload.accounting_rate, 56000);
  }
});

test("incoming payment validation explains and focuses each missing value before any bank mutation", async () => {
  const calls = []; const focused = [];
  const harness = load("components/requests/RequestDetailView.tsx", { states: { 0: incomingDetail(), 1: false, 22: fundingAccounts }, actions: {
    mutateAdminRequest: async input => { calls.push(input); return { error: "Synthetic bank review hold" }; },
  } });
  const props = { id: request.id, admin: true, locale: "en" };
  let tree = harness.rerender("RequestDetailView", props);
  async function submitWithFeedback(fieldId, explanation) {
    const form = elements(tree, node => node.type === "form")[0];
    const submit = elements(form, node => node.type === "button" && node.props.type === "submit")[0];
    assert.notEqual(submit.props.disabled, true);
    await form.props.onSubmit({ preventDefault() {}, currentTarget: { querySelector: selector => ({ focus: () => focused.push(selector) }) } });
    tree = harness.rerender("RequestDetailView", props);
    assert.equal(calls.length, 0);
    const feedback = requiredField(tree, "request-form-feedback");
    assert.equal(feedback.props.role, "alert");
    assert.match(textOf(feedback), explanation);
    const field = requiredField(tree, fieldId);
    if (typeof field.type === "string") {
      assert.equal(field.props["aria-invalid"], true);
      assert.ok(field.props["aria-describedby"].split(/\s+/).includes("request-form-feedback"));
    } else {
      assert.ok(elements(tree, node => node.props["data-invalid"] === true && elements(node, child => child.props.id === fieldId).length > 0).length > 0);
    }
    assert.equal(focused.at(-1), `#${fieldId}`);
  }
  const change = (id, value) => {
    const field = requiredField(tree, id);
    if (typeof field.type === "string") field.props.onChange({ target: { value } });
    else field.props.onChange(value);
    tree = harness.rerender("RequestDetailView", props);
  };
  assert.equal(elements(tree, node => node.props.id === "request-payment-reference").length, 0);
  assert.equal(requiredField(tree, "request-final-funding").props.value, "1,025");
  change("request-final-funding", "");
  await submitWithFeedback("request-final-funding", /final customer payment/);
  change("request-final-funding", "1000.001");
  await submitWithFeedback("request-final-funding", /final customer payment/);
  change("request-final-funding", "1025");
  await submitWithFeedback("request-funding-account", /account that received/);
  change("request-funding-account", "aud-account");
  await submitWithFeedback("request-confirmation", /approval confirmation/);
  requiredField(tree, "request-confirmation").props.onChange({ target: { checked: true } });
  tree = harness.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.final_funding_total, 1025);
  assert.equal(calls[0].payload.final_recipient_amount, request.quote.recipient_amount);
  assert.equal(calls[0].payload.receiver_account_id, "aud-account");
});

test("normal funds verification locks the incoming currency independently from the recipient currency", async () => {
  for (const currency of ["AUD", "IRT"]) {
    const detail = incomingDetail(currency);
    const calls = [];
    const account = currency === "AUD" ? "aud-account" : "irt-account";
    const harness = load("components/requests/RequestDetailView.tsx", { states: {
      0: detail, 1: false, 9: String(detail.request.quote.funding_total),
      12: currency === "AUD" ? "IRT" : "AUD", 15: account, 21: true, 22: fundingAccounts,
    }, actions: { mutateAdminRequest: async input => { calls.push(input); return { error: "Synthetic review hold" }; } } });
    const tree = harness.rerender("RequestDetailView", { id: request.id, admin: true, locale: "en" });
    const form = elements(tree, node => node.type === "form")[0];
    assert.equal(elements(form, node => node.type === "select" && node.props.id === "request-received-currency").length, 0);
    const accountValues = requiredField(tree, "request-funding-account").props.labeledOptions.map(option => option.value);
    assert.deepEqual(accountValues, [account]);
    assert.equal(requiredField(tree, "request-final-funding").props.inputMode, currency === "IRT" ? "numeric" : "decimal");
    assert.equal(Number(requiredField(tree, "request-final-funding").props.value.replaceAll(",", "")), detail.request.quote.funding_total);
    assert.equal(Number(requiredField(tree, "request-final-recipient").props.value.replaceAll(",", "")), detail.request.quote.recipient_amount);
    await form.props.onSubmit({ preventDefault() {} });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].action, "finalize_funds");
    assert.equal(calls[0].payload.final_funding_total, detail.request.quote.funding_total);
    assert.equal(calls[0].payload.receiver_account_id, account);
  }
});

test("successful cleared funds immediately show destination reconciliation when refresh fails or returns older data", async () => {
  for (const refreshResult of ["throws", "error", "older"]) {
    const detail = incomingDetail();
    const updated = { ...detail.request, version: request.version + 1, status: "ready", funding_status: "confirmed", funding_received: request.quote.funding_total,
      funds_confirmed_at: "2026-09-16T02:00:00Z", ready_at: "2026-09-16T02:00:00Z", handling_due_at: "2026-09-16T03:00:00Z" };
    const calls = [];
    const harness = load("components/requests/RequestDetailView.tsx", { states: {
      0: detail, 1: false, 9: "1025", 15: "aud-account", 21: true, 22: fundingAccounts,
    }, actions: {
      mutateAdminRequest: async input => { calls.push(input); return { data: updated }; },
      getAdminRequest: async () => {
        if (refreshResult === "throws") throw Error("Refresh unavailable");
        return refreshResult === "error" ? { error: "Could not load the latest status. Please try again." } : { data: detail };
      },
    } });
    const props = { id: request.id, admin: true, locale: "en" };
    let tree = harness.rerender("RequestDetailView", props);
    await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    tree = harness.rerender("RequestDetailView", props);
    assert.equal(calls.length, 1);
    assert.match(markup(tree), /Final amounts saved\. Ready for destination settlement/);
    assert.match(markup(tree), /Reconcile destination payment/);
    assert.equal(elements(tree, node => node.props.id === "request-payment-reference").length, 0);
    assert.equal(elements(tree, node => node.props.id === "request-settlement-reference").length, 0);
    assert.doesNotMatch(markup(tree), /The update was not confirmed/);
  }
});

test("a committed funds approval unlocks the next step before a slow supplementary refresh and rejects its older version", async () => {
  const detail = incomingDetail();
  const updated = { ...detail.request, version: request.version + 1, status: "ready", funding_status: "confirmed", funding_received: request.quote.funding_total,
    funds_confirmed_at: "2026-09-16T02:00:00Z", ready_at: "2026-09-16T02:00:00Z" };
  let resolveRefresh, refreshReads = 0, submitted = false;
  const harness = load("components/requests/RequestDetailView.tsx", { states: {
    0: detail, 1: false, 9: "1025", 15: "aud-account", 21: true, 22: fundingAccounts,
  }, actions: {
    mutateAdminRequest: async () => ({ data: updated }),
    getAdminRequest: () => { refreshReads++; return new Promise(resolve => { resolveRefresh = resolve; }); },
  } });
  const props = { id: request.id, admin: true, locale: "en" };
  let tree = harness.rerender("RequestDetailView", props);
  const submission = elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} }).then(() => { submitted = true; });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(refreshReads, 1);
    assert.equal(submitted, true, "The committed mutation must finish without waiting for supplementary reads");
    tree = harness.rerender("RequestDetailView", props);
    assert.match(markup(tree), /Reconcile destination payment/);
    assert.doesNotMatch(markup(tree), /Saving…/);
    assert.ok(elements(tree, node => node.type === "fieldset").every(node => !node.props.disabled));
    const conversation = elements(tree, node => node.type?.name === "RequestConversation")[0];
    assert.equal(conversation.props.disabled, false);
    assert.equal(conversation.props.version, updated.version);
    assert.equal(requiredField(tree, "request-confirmation").props.checked, false);
    resolveRefresh({ data: detail });
    await new Promise(resolve => setImmediate(resolve));
    tree = harness.rerender("RequestDetailView", props);
    assert.match(markup(tree), /Reconcile destination payment/);
    assert.equal(elements(tree, node => node.type?.name === "RequestConversation")[0].props.version, updated.version);
  } finally {
    resolveRefresh?.({ data: detail });
    await submission;
  }
});

test("a mutation during an existing read queues one fresh snapshot without blocking the committed next step", async () => {
  const detail = incomingDetail();
  const updated = { ...detail.request, version: request.version + 1, status: "ready", funding_status: "confirmed", funding_received: request.quote.funding_total,
    funds_confirmed_at: "2026-09-16T02:00:00Z", ready_at: "2026-09-16T02:00:00Z" };
  const reads = [];
  const harness = load("components/requests/RequestDetailView.tsx", { states: {
    0: detail, 1: false, 9: "1025", 15: "aud-account", 21: true, 22: fundingAccounts,
  }, actions: {
    mutateAdminRequest: async () => ({ data: updated }),
    getAdminRequest: () => new Promise(resolve => reads.push(resolve)),
  } });
  const props = { id: request.id, admin: true, locale: "en" };
  let tree = harness.rerender("RequestDetailView", props);
  elements(tree, node => node.type === "button" && textOf(node) === "Refresh")[0].props.onClick();
  const submission = elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads.length, 1, "An active read is reused while a follow-up is queued");
    tree = harness.rerender("RequestDetailView", props);
    assert.match(markup(tree), /Reconcile destination payment/);
    const conversation = elements(tree, node => node.type?.name === "RequestConversation")[0];
    assert.equal(conversation.props.disabled, false);
    await conversation.props.onUpdated(); // Another refresh request shares the same queued follow-up.
    reads[0]({ data: detail });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads.length, 2);
    tree = harness.rerender("RequestDetailView", props);
    assert.equal(elements(tree, node => node.type?.name === "RequestConversation")[0].props.version, updated.version);
    reads[1]({ data: { ...detail, request: updated, messages: [{ id: "fresh-message", event_id: "fresh-event", body: "Latest supplementary record" }] } });
    await new Promise(resolve => setImmediate(resolve));
    tree = harness.rerender("RequestDetailView", props);
    assert.equal(elements(tree, node => node.type?.name === "RequestConversation")[0].props.messages[0].id, "fresh-message");
    assert.equal(reads.length, 2);
  } finally {
    reads.forEach(resolve => resolve({ data: { ...detail, request: updated } }));
    await submission;
  }
});

test("legacy wrong-currency deposits remain visible while admin final amounts require the correct account", () => {
  const detail = incomingDetail("IRT"); detail.request = { ...detail.request, status: "action_required", funding_status: "unpaid" };
  detail.payments = [{ id: "wrong-currency", payment_reference: "AUTO-OLD", amount: 2000, currency: "AUD", account_id: "aud-account", created_at: request.created_at }];
  const html = render("RequestDetailView", { id: request.id, admin: true, locale: "en" }, { states: { 0: detail, 1: false, 22: fundingAccounts } });
  assert.match(html, /Currency mismatch|expected currency/); assert.match(html, /Verify incoming payment/);
  assert.doesNotMatch(html, /Resume payment|Correct recorded deposits|Include this deposit|finance team/);
});



test("fully received funds under internal review never ask the customer to pay, upload, cancel or reply", () => {
  for (const locale of ["en", "fa"]) {
    for (const funding_status of ["confirmed", "partial"]) {
      const funded = { ...request, status: "under_review", funding_status, funding_received: request.quote.funding_total,
        funds_confirmed_at: "2026-09-16T02:00:00Z", evidence_submitted_at: request.created_at,
        action_required: "PRIVATE: finance must verify the credited account.", customer_action_required: null };
      const detail = { request: funded, events: [], receipts: [{ id: "funded-receipt", original_name: "bank.pdf", size_bytes: 1024, created_at: request.created_at }],
        messages: [{ id: "historic-admin-message", sender_role: "admin", body: "Your request is being reviewed by our team.", created_at: request.created_at }] };
      const html = render("RequestDetailView", { id: request.id, locale }, { states: { 0: detail, 1: false } });
      assert.match(html, locale === "fa" ? /وجه دریافت شد/ : /Funds received/);
      assert.match(html, locale === "fa" ? /در حال بررسی توسط مدیر/ : /under admin review/i);
      assert.match(html, locale === "fa" ? /در این مرحله نیازی به اقدام از سوی شما نیست/ : /No action required at this stage/);
      assert.match(html, locale === "fa" ? /پیام به مدیر/ : /Message to admin/);
      assert.match(html, /Your request is being reviewed by our team/);
      assert.doesNotMatch(html, /PRIVATE: finance|href="#request-conversation"|type="file"|request-payment-reference/);
      assert.doesNotMatch(html, /Copy BSB|Make your payment|Send receipt for review|Add another receipt|Cancel request|Your response is needed|Reply needed|we are checking your payment/);
      assert.doesNotMatch(html, /کپی کد شعبه|ارسال رسید برای بررسی|افزودن رسید دیگر|لغو درخواست|پاسخ شما لازم است|نیاز به پاسخ شما|در حال بررسی واریز شما/);
      const thread = html.match(/<section id="request-conversation"[\s\S]*?<\/section>/)?.[0];
      assert.ok(thread);
      assert.match(thread, /<textarea/);
      assert.doesNotMatch(thread.match(/<textarea[^>]*>/)?.[0] || "", /disabled/);
      const list = render("RequestList", { locale, embedded: true }, { states: { 0: [funded], 1: false } });
      assert.doesNotMatch(list, /View Zarman’s message|پیام زرمان را ببینید|Reply needed|نیاز به پاسخ شما/);
    }
  }
});

test("an explicit customer question displays its exact banner and reply prompt ahead of later informational messages", () => {
  for (const locale of ["en", "fa"]) {
    const question = locale === "fa" ? "لطفاً نام صاحب حساب فرستنده را تأیید کنید." : "Please confirm the sender account name.";
    const questionAt = "2026-09-16T02:00:00Z";
    const laterAt = "2026-09-16T03:00:00Z";
    const detail = { request: { ...request, status: "under_review", funding_status: "confirmed", funding_received: request.quote.funding_total,
      funds_confirmed_at: questionAt, action_required: "PRIVATE: internal accounting review", customer_action_required: question },
      events: [], receipts: [], messages: [
        { id: "required-question", sender_role: "admin", body: question, created_at: questionAt },
        { id: "later-information", sender_role: "admin", body: "The office opens tomorrow.", created_at: laterAt },
      ] };
    const html = render("RequestDetailView", { id: request.id, locale }, { states: { 0: detail, 1: false } });
    const banner = html.match(/<aside[^>]*class="messageBanner"[\s\S]*?<\/aside>/)?.[0];
    assert.ok(banner);
    assert.ok(banner.includes(question));
    assert.ok(banner.includes(`dateTime="${questionAt}"`));
    assert.doesNotMatch(banner, /The office opens tomorrow|PRIVATE: internal/);
    assert.ok(!banner.includes(laterAt));
    assert.match(banner, /href="#request-conversation"/);
    assert.match(banner, locale === "fa" ? /ارسال پاسخ/ : /Reply/);
    assert.match(html, locale === "fa" ? /پاسخ شما لازم است/ : /Your response is needed/);
    assert.doesNotMatch(html, /No action needed|نیازی به اقدام شما نیست|PRIVATE: internal|Cancel request|لغو درخواست/);
    const list = render("RequestList", { locale, embedded: true }, { states: { 0: [detail.request], 1: false } });
    assert.match(list, locale === "fa" ? /پیام زرمان را ببینید/ : /View Zarman’s message/);
    const { RequestAdminMessageBanner } = load("components/requests/RequestConversation.tsx");
    const noMatchingMessage = markup(RequestAdminMessageBanner({ messages: [detail.messages[1]], fallbackMessage: question, replyRequired: true, locale }));
    assert.ok(noMatchingMessage.includes(question));
    assert.doesNotMatch(noMatchingMessage, /<time|The office opens tomorrow/);
  }
});

test("admin queue keeps funded financial holds in review and out of the settlement filter", () => {
  const held = { ...request, id: "funded-review", reference_code: "ZE-REVIEW", status: "under_review", funding_status: "confirmed", funding_received: request.quote.funding_total,
    funds_confirmed_at: "2026-09-16T02:00:00Z", action_required: "Internal bank account review", customer_action_required: null };
  const ready = { ...held, id: "funded-ready", reference_code: "ZE-READY", status: "ready", action_required: null };
  const question = { ...ready, id: "funded-question", reference_code: "ZE-QUESTION", customer_action_required: "Please confirm the recipient account." };
  const harness = load("components/requests/RequestList.tsx", { states: { 0: [held, ready, question], 1: false } });
  const props = { admin: true, locale: "en" };
  let tree = harness.rerender("RequestList", props);
  const rowFor = (tree, reference) => elements(tree, node => node.type === "tr" && textOf(node).includes(reference))[0];
  assert.match(textOf(rowFor(tree, held.reference_code)), /Review funds/);
  assert.doesNotMatch(textOf(rowFor(tree, held.reference_code)), /Reconcile &amp; complete|Waiting for reply/);
  assert.match(textOf(rowFor(tree, question.reference_code)), /Waiting for reply/);
  const filters = elements(tree, node => node.props["aria-label"] === "Filter requests")[0];
  elements(filters, node => node.type === "button" && textOf(node).startsWith("To complete"))[0].props.onClick();
  tree = harness.rerender("RequestList", props);
  assert.equal(rowFor(tree, held.reference_code), undefined);
  assert.equal(rowFor(tree, question.reference_code), undefined);
  assert.ok(rowFor(tree, ready.reference_code));
  const updatedFilters = elements(tree, node => node.props["aria-label"] === "Filter requests")[0];
  elements(updatedFilters, node => node.type === "button" && textOf(node).startsWith("Review"))[0].props.onClick();
  tree = harness.rerender("RequestList", props);
  assert.ok(rowFor(tree, held.reference_code));
  assert.ok(rowFor(tree, question.reference_code));
  assert.equal(rowFor(tree, ready.reference_code), undefined);
  const readyView = render("RequestDetailView", { id: ready.id, admin: true, locale: "en" }, { states: { 0: { request: ready, events: [], receipts: [], messages: [] }, 1: false } });
  assert.match(readyView, /Request information/);
  const questionView = render("RequestDetailView", { id: question.id, admin: true, locale: "en" }, { states: { 0: { request: question, events: [], receipts: [], messages: [] }, 1: false } });
  assert.doesNotMatch(questionView, /Reconcile destination payment|Settlement reference/);
});

test("an overdue Priority fee refund keeps the exact post-funding question visible in both customer languages", () => {
  for (const locale of ["en", "fa"]) {
    for (const priority_fee_status of ["refund_pending", "refunded"]) {
      const question = locale === "fa" ? "لطفاً شماره حساب گیرنده را پیش از تسویه تأیید کنید." : "Please confirm the recipient account before settlement.";
      const detail = { request: { ...request, status: "action_required", funding_status: "confirmed", priority_fee_status, funding_received: request.quote.funding_total,
        funds_confirmed_at: "2026-09-16T02:00:00Z", handling_due_at: "2026-09-16T03:00:00Z", customer_action_required: question,
        action_required: "PRIVATE: Priority handling overdue; fee refund pending." },
        receipts: [], events: [], messages: [{ id: "required-recipient-check", sender_role: "admin", body: question, created_at: "2026-09-16T02:30:00Z" }] };
      const html = render("RequestDetailView", { id: request.id, locale }, { states: { 0: detail, 1: false } });
      const banner = html.match(/<aside[^>]*class="messageBanner"[\s\S]*?<\/aside>/)?.[0];
      assert.ok(banner?.includes(question));
      assert.match(banner, /href="#request-conversation"/);
      assert.match(html, locale === "fa" ? /پاسخ شما لازم است|نیاز به پاسخ شما/ : /Your response is needed|Reply needed/);
      assert.doesNotMatch(html, /PRIVATE: Priority|No action needed|نیازی به اقدام شما نیست|Cancel request|لغو درخواست|type="file"/);
    }
  }
});

test("after a customer reply staff can resume fully funded transfers during a Priority-only refund, never a principal refund", async () => {
  for (const priority_fee_status of ["refund_pending", "refunded"]) {
    let detail = { request: { ...request, status: "under_review", funding_status: "confirmed", priority_fee_status, funding_received: request.quote.funding_total,
      funds_confirmed_at: "2026-09-16T02:00:00Z", customer_action_required: null, action_required: "Priority fee refund tracked separately." }, receipts: [], events: [], messages: [] };
    const calls = [];
    const harness = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false }, actions: {
      mutateAdminRequest: async input => {
        calls.push(input);
        detail = { ...detail, request: { ...detail.request, status: "ready", version: request.version + 1, action_required: null } };
        return { data: detail.request };
      },
      getAdminRequest: async () => ({ data: detail }),
    } });
    const props = { id: request.id, admin: true, locale: "en" };
    let tree = harness.rerender("RequestDetailView", props);
    let resume = elements(tree, node => node.type === "button" && textOf(node) === "Approve funded request")[0];
    assert.ok(resume);
    if (priority_fee_status === "refund_pending") {
      const primary = elements(tree, node => node.type === "button" && node.props.type === "submit")[0];
      assert.equal(textOf(primary), "Approve returned refund");
      assert.equal(resume.props.type, "button");
      resume.props.onClick();
      tree = harness.rerender("RequestDetailView", props);
      resume = elements(tree, node => node.type === "button" && textOf(node) === "Approve funded request")[0];
    }
    assert.equal(resume.props.type, "submit");
    assert.equal(calls.length, 0);
    requiredField(tree, "request-honour-quote").props.onChange({ target: { checked: true } });
    requiredField(tree, "request-confirmation").props.onChange({ target: { checked: true } });
    const email = elements(tree, node => node.type === "label" && /Send email to customer/.test(textOf(node)))[0];
    elements(email, node => node.type === "input")[0].props.onChange({ target: { checked: false } });
    tree = harness.rerender("RequestDetailView", props);
    await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].action, "resume_funded_request");
    assert.equal(calls[0].payload.honour_quote, true);
    assert.equal(calls[0].sendEmail, false);
    assert.equal(Object.hasOwn(calls[0].payload, "received_amount"), false);
    assert.equal(Object.hasOwn(calls[0].payload, "payment_reference"), false);
    for (const funding_status of ["refund_pending", "refunded"]) {
      const principal = { ...detail, request: { ...detail.request, status: "under_review", funding_status } };
      const html = render("RequestDetailView", props, { states: { 0: principal, 1: false } });
      assert.doesNotMatch(html, /Approve funded request|Confirm funds received|Reconcile destination payment/);
    }
  }
});

test("customer receipt uses matching accordions and snapshot amounts with localised money and English bank identifiers", () => {
  for (const locale of ["fa", "en"]) {
    const sample = { ...request, quote: { ...request.quote, loyalty_discount: 20000, promo_code: "WELCOME", discount_amount: 10000,
      recipient_snapshot: { full_name: "Test Recipient", bank_name: "Test Bank", bsb: "012345", account_number: "0012345678" } } };
    const html = render("RequestTransactionSummary", { request: sample, locale });
    assert.equal((html.match(/<details class="accordion"/g) || []).length, 2);
    assert.equal((html.match(/Test Recipient/g) || []).length, 1);
    assert.equal((html.match(/0012345678/g) || []).length, 1);
    assert.match(html, /<bdi lang="en" dir="ltr">BSB<\/bdi>/);
    assert.match(html, /<bdi lang="en" dir="ltr" data-number-locale="en">012345<\/bdi>/);
    assert.match(html, /<bdi lang="en" dir="ltr">Account number<\/bdi>/);
    assert.match(html, /WELCOME/);
    assert.match(html, locale === "fa" ? /۲۰٬۰۰۰/ : /20,000/);
    assert.match(html, locale === "fa" ? /۱٬۰۲۵/ : /1,025/);
    assert.match(html, new RegExp(`data-number-locale="${locale}"`));
    assert.doesNotMatch(html, /undefined|NaN|ZARMAN EXCHANGE|Source of funds/);
  }
});

test("customer header has only a requests button and retains one consistent other-actions accordion", () => {
  for (const locale of ["fa", "en"]) {
    const html = render("RequestDetailView", { id: request.id, locale }, { states: { 0: incomingDetail(), 1: false } });
    const nav = html.match(/<nav class="pageNav"[\s\S]*?<\/nav>/)?.[0];
    assert.ok(nav);
    assert.match(nav, new RegExp(`href="/${locale}/dashboard/requests"`));
    assert.match(nav, /data-dashboard-button="true"/);
    assert.doesNotMatch(nav, /ZE01234|Refresh|Pending|در انتظار|به‌روزرسانی/);
    assert.match(html, /<details class="accordion exceptionPanel"/);
    assert.doesNotMatch(html, /class="exceptionActions"/);
  }
});

test("customer tracking uses five-minute automatic refresh and keeps manual refresh immediate", async () => {
  const originalNow = Date.now;
  let now = 1000000;
  Date.now = () => now;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const windowEvents = new Map(); const documentEvents = new Map();
  let timer; let timerDelay; let cleared = false; let reads = 0; let cleanups = [];
  const visibility = { visibilityState: "visible", addEventListener: (name, callback) => documentEvents.set(name, callback), removeEventListener: (name, callback) => { if (documentEvents.get(name) === callback) documentEvents.delete(name); } };
  let latest = incomingDetail();
  try {
    Object.defineProperty(globalThis, "document", { configurable: true, value: visibility });
    Object.defineProperty(globalThis, "window", { configurable: true, value: {
      setInterval: (callback, delay) => { timer = callback; timerDelay = delay; return 1; },
      clearInterval: id => { assert.equal(id, 1); cleared = true; },
      addEventListener: (name, callback) => windowEvents.set(name, callback),
      removeEventListener: (name, callback) => { if (windowEvents.get(name) === callback) windowEvents.delete(name); },
    } });
    const harness = load("components/requests/RequestDetailView.tsx", { captureEffects: true, states: { 0: latest, 1: false }, actions: {
      getMyRequest: async () => { reads++; return { data: latest }; },
    } });
    const props = { id: request.id, locale: "en" };
    harness.rerender("RequestDetailView", props);
    cleanups = harness.runEffects();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 1);
    assert.equal(timerDelay, 300000);
    now += 299999;
    timer(); windowEvents.get("focus")(); documentEvents.get("visibilitychange")();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 1);
    now += 1;
    visibility.visibilityState = "hidden";
    timer(); documentEvents.get("visibilitychange")();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 1);
    latest = { ...latest, request: { ...latest.request, version: request.version + 1, status: "under_review", funding_status: "confirmed", funds_confirmed_at: "2026-09-16T02:00:00Z" } };
    visibility.visibilityState = "visible";
    documentEvents.get("visibilitychange")();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 2);
    const html = markup(harness.rerender("RequestDetailView", props));
    assert.match(html, /Funds received|Under admin review/);
    assert.doesNotMatch(html, /we are checking your payment|Your response is needed/);
    timer();
    await new Promise(resolve => setImmediate(resolve));
    windowEvents.get("focus")();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 2);
    now += 300000;
    timer();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 3);
    const tree = harness.rerender("RequestDetailView", props);
    const progress = elements(tree, node => node.type?.name === "RequestProgress")[0];
    await progress.props.onRefresh();
    assert.equal(reads, 4);
    cleanups.forEach(cleanup => cleanup()); cleanups = [];
    assert.equal(cleared, true);
    assert.equal(windowEvents.has("focus"), false);
    assert.equal(documentEvents.has("visibilitychange"), false);
  } finally {
    Date.now = originalNow;
    cleanups.forEach(cleanup => cleanup());
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow); else delete globalThis.window;
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument); else delete globalThis.document;
  }
});


test("final amounts: one confirmation replaces either amount using Persian digits and advances immediately", async () => {
  for (const [fundingText, funding, recipientText, recipient] of [["۶۳۷٬۰۰۰٬۰۰۰", 637000000, "۳٬۵۰۰", 3500], ["۶۴۰٬۰۰۰٬۰۰۰", 640000000, "۳٬۶۰۰.۲۵", 3600.25]]) {
    const original = { ...request, service_tier: "standard", priority_fee_status: "not_applicable", status: "action_required", funding_status: "partial", funding_received: 637000000,
      quote: { ...request.quote, funding_currency: "IRT", funding_total: 639090000, recipient_currency: "AUD", recipient_amount: 3500 }, action_required: "Payment needs reconciliation. Please wait for the finance team." };
    const calls = [], payment = { id: "existing", amount: 637000000, currency: "IRT", account_id: "irt-account", payment_reference: "AUTO-EXISTING", created_at: request.created_at };
    const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: original, payments: [payment], events: [], messages: [], receipts: [] }, 1: false }, actions: {
      mutateAdminRequest: async input => { calls.push(input); return { data: { ...original, version: original.version + 1, funding_received: funding, funding_status: "confirmed", status: "ready", action_required: null,
        quote: { ...original.quote, funding_total: funding, recipient_amount: recipient } } }; },
      getAdminRequest: async () => ({ error: "Supplementary history unavailable" }),
    } });
    const props = { id: request.id, admin: true, locale: "en" };
    let tree = h.rerender("RequestDetailView", props);
    assert.match(markup(tree), /Verify incoming payment/);
    assert.doesNotMatch(markup(tree), /Correct recorded deposits|Include this deposit|Correction reason|finance team|Corrected total/);
    assert.equal(requiredField(tree, "request-final-funding").props.value, "637,000,000");
    requiredField(tree, "request-final-funding").props.onChange({ target: { value: fundingText } });
    tree = h.rerender("RequestDetailView", props);
    assert.equal(requiredField(tree, "request-final-recipient").props.value, "3,500");
    requiredField(tree, "request-final-recipient").props.onChange({ target: { value: recipientText } });
    requiredField(tree, "request-confirmation").props.onChange({ target: { checked: true } });
    tree = h.rerender("RequestDetailView", props);
    assert.equal(elements(tree, node => node.props.id === "request-honour-quote").length, 0);
    assert.equal(elements(tree, node => node.props.id === "request-action-message").length, 0);
    await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.equal(calls.length, 1); assert.equal(calls[0].action, "finalize_funds");
    assert.equal(calls[0].payload.final_funding_total, funding); assert.equal(calls[0].payload.final_recipient_amount, recipient);
    assert.equal(calls[0].payload.receiver_account_id, "irt-account"); assert.equal(calls[0].payload.received_amount, undefined);
    tree = h.rerender("RequestDetailView", props);
    assert.match(markup(tree), /Reconcile destination payment|Ready for destination settlement/);
    const summary = elements(tree, node => node.type?.name === "RequestPricingSummary")[0];
    assert.equal(summary.props.request.quote.funding_total, funding); assert.equal(summary.props.request.quote.recipient_amount, recipient);
  }
});

test("final amounts: invalid precision and missing confirmation never send a mutation", async () => {
  const calls = [], r = { ...request, quote: { ...request.quote, funding_currency: "IRT", funding_total: 639090000, recipient_currency: "AUD", recipient_amount: 3500 } };
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: r, payments: [{ id: "one", amount: 639090000, currency: "IRT", account_id: "irt-account", payment_reference: "AUTO-ONE", created_at: r.created_at }], events: [], messages: [], receipts: [] }, 1: false }, actions: {
    mutateAdminRequest: async input => { calls.push(input); return { data: r }; },
  } });
  const props = { id: r.id, admin: true, locale: "fa" };
  let tree = h.rerender("RequestDetailView", props);
  requiredField(tree, "request-final-funding").props.onChange({ target: { value: "۶۳۷۰۰۰۰۰۰.۵" } });
  requiredField(tree, "request-confirmation").props.onChange({ target: { checked: true } });
  tree = h.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(calls.length, 0);
  tree = h.rerender("RequestDetailView", props); assert.match(markup(tree), /تومان بدون اعشار/);
  requiredField(tree, "request-final-funding").props.onChange({ target: { value: "۶۳۷۰۰۰۰۰۰" } });
  tree = h.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(calls.length, 0);
});

// ---- Direct settlement: the match is chosen in Request approval, the customer only sees accounts and amounts.
const aliRequest = { ...request, id: "ali", reference_code: "ZX1001", status: "submitted", service_tier: "standard", payment_approved_at: null,
  payment_details: policy.payment_details_irt,
  quote: { ...request.quote, funding_total: 352000000, funding_currency: "IRT", recipient_amount: 2000, recipient_currency: "AUD", service_tier: "standard",
    sender_snapshot: { name: "Ali Test", email: "ali@example.test" } } };
const rezaAccount = { account_name: "Reza Test", bank_name: "Bank Mellat", iban: "IR110000000000000000000001", card_number: "6104000000000001" };
const matchParties = [
  { requestId: "ali", reference: "ZX1001", name: "Ali Test", recipientName: "Neda Test", role: "anchor", status: "submitted", approved: false, fundedAt: null, fundingTotal: 352000000, fundingCurrency: "IRT", recipientAmount: 2000, recipientCurrency: "AUD" },
  { requestId: "sara", reference: "ZX2002", name: "Sara Test", recipientName: "Reza Test", role: "counterpart", status: "submitted", approved: false, fundedAt: null, fundingTotal: 2000, fundingCurrency: "AUD", recipientAmount: 348000000, recipientCurrency: "IRT" },
];
const matchLegs = [
  { payerRequestId: "ali", payeeRequestId: "sara", currency: "IRT", amount: 348000000, account: rezaAccount },
  { payerRequestId: "ali", payeeRequestId: null, currency: "IRT", amount: 4000000, account: policy.payment_details_irt },
  { payerRequestId: "sara", payeeRequestId: "ali", currency: "AUD", amount: 2000, account: { account_name: "Neda Test", bank_name: "Test Bank AU", bsb: "012-345", account_number: "11223344" } },
];
const matchContextFixture = { ...noMatchContext, available: true, lockedCount: 1, waitMinutesLeft: 20,
  options: [{ counterpartIds: ["sara"], parties: matchParties, legs: matchLegs, transfersByRequest: { ali: 2, sara: 1 }, shortfallByRequest: {}, transfers: 3 }] };
const submitButton = tree => elements(tree, node => node.type === "button" && node.props.type === "submit")[0];
const confirmApproval = tree => elements(elements(tree, node => node.type === "label" && textOf(node).includes("I checked and approve the request details."))[0], node => node.type === "input")[0].props.onChange({ target: { checked: true } });

test("direct settlement: approval waits for the match check and says so when the check fails", async () => {
  const detail = { request: aliRequest, events: [], receipts: [], messages: [] };
  const props = { id: "ali", admin: true, locale: "en" };
  const descriptors = { window: Object.getOwnPropertyDescriptor(globalThis, "window"), document: Object.getOwnPropertyDescriptor(globalThis, "document") };
  const target = { addEventListener() {}, removeEventListener() {}, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {} };
  try {
    const h = load("components/requests/RequestDetailView.tsx", { captureEffects: true, states: { 0: detail, 1: false }, actions: {
      getAdminRequest: async () => ({ data: detail }), getRequestBankAccounts: async () => ({ data: [] }),
      getRequestMatchContext: async () => { throw Error("network"); },
    } });
    let tree = h.rerender("RequestDetailView", props);
    assert.match(markup(tree), /Looking for a match/);
    assert.equal(submitButton(tree).props.disabled, true);
    Object.defineProperty(globalThis, "window", { configurable: true, value: target });
    Object.defineProperty(globalThis, "document", { configurable: true, value: { ...target, visibilityState: "visible" } });
    const cleanups = h.runEffects();
    await new Promise(resolve => setImmediate(resolve));
    tree = h.rerender("RequestDetailView", props);
    assert.match(markup(tree), /Direct settlement could not be checked/);
    assert.match(markup(tree), /the customer pays our account/);
    assert.notEqual(submitButton(tree).props.disabled, true);
    cleanups.forEach(cleanup => cleanup());
  } finally {
    for (const [key, descriptor] of Object.entries(descriptors)) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

test("direct settlement: the best match is preselected and approving it sends the exact accounts the admin saw", async () => {
  const detail = { request: aliRequest, events: [], receipts: [], messages: [] };
  const matched = []; const plain = [];
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false }, matchContext: matchContextFixture, actions: {
    approveRequestWithMatch: async input => { matched.push(input); return { data: detail.request }; },
    mutateAdminRequest: async input => { plain.push(input); return { data: detail.request }; },
    getAdminRequest: async () => ({ data: detail }),
  } });
  const props = { id: "ali", admin: true, locale: "en" };
  let tree = h.rerender("RequestDetailView", props);
  const html = markup(tree);
  assert.match(html, /How will Ali Test pay\?/); assert.match(html, /Least Toman to our account/); assert.match(html, /Reza Test/);
  assert.match(html, /1 request already used in another match/);
  assert.doesNotMatch(html, /as today/i);
  assert.equal(textOf(submitButton(tree)), "Approve with match");
  confirmApproval(tree);
  tree = h.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(plain.length, 0); assert.equal(matched.length, 1);
  assert.deepEqual([...matched[0].counterpartIds], ["sara"]);
  assert.equal(matched[0].expectedLegs.length, 3);
  assert.equal(matched[0].expectedVersion, aliRequest.version);
});

const matchSides = [
  { id: "ali", userId: "u1", reference: "ZX1001", prefunded: false, international: false, rate: 176000, funding: 352000000, fundingCurrency: "IRT", remaining: 2000, recipientCurrency: "AUD", account: matchLegs[2].account, ourAccount: policy.payment_details_irt },
  { id: "sara", userId: "u2", reference: "ZX2002", prefunded: false, international: false, rate: 174000, funding: 2000, fundingCurrency: "AUD", remaining: 348000000, recipientCurrency: "IRT", account: rezaAccount, ourAccount: policy.payment_details_aud ?? {} },
];
const amountField = (tree, label) => elements(tree, node => node.type?.name === "AmountInput" && node.props.label.startsWith(label))[0];

test("direct settlement: each account starts at its maximum and the admin can lower it before approving", async () => {
  const detail = { request: aliRequest, events: [], receipts: [], messages: [] };
  const editable = { ...matchContextFixture, amountsEditable: true, options: [{ ...matchContextFixture.options[0], sides: matchSides }] };
  const matched = [];
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false }, matchContext: editable, actions: {
    approveRequestWithMatch: async input => { matched.push(input); return { data: detail.request }; }, getAdminRequest: async () => ({ data: detail }),
  } });
  const props = { id: "ali", admin: true, locale: "en" };
  let tree = h.rerender("RequestDetailView", props);
  assert.match(markup(tree), /value="348,000,000"/); assert.match(markup(tree), /Up to <bdi>/);
  const chooser = () => elements(tree, node => node.type?.name === "MatchChooser")[0];
  chooser().props.onAmounts({ "ali>sara": "400000000" });
  tree = h.rerender("RequestDetailView", props); confirmApproval(tree); tree = h.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(matched.length, 0, "more than the maximum is never sent");
  chooser().props.onAmounts({ "ali>sara": "300000000" });
  tree = h.rerender("RequestDetailView", props);
  assert.match(markup(tree), /52,000,000/, "the rest goes to our own account"); assert.match(markup(tree), /Use the maximum/);
  confirmApproval(tree); tree = h.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(matched[0].amounts)), [{ payerRequestId: "ali", payeeRequestId: "sara", amount: 300000000 }]);
  assert.deepEqual(matched[0].expectedLegs.map(leg => leg.amount), [300000000, 2000, 52000000]);
  // Before migration 81 the amounts are shown, not edited.
  const fixed = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false }, matchContext: matchContextFixture });
  assert.doesNotMatch(markup(fixed.rerender("RequestDetailView", props)), /Up to <bdi>/);
});

test("direct settlement: the payment form records what really arrived in each account", async () => {
  const waiting = { ...aliRequest, status: "awaiting_funds", payment_approved_at: "2026-12-22T02:00:00Z", evidence_submitted_at: "2026-12-22T02:30:00Z" };
  const detail = { request: waiting, events: [], receipts: [], messages: [] };
  const legs = matchLegs.map((leg, index) => ({ ...leg, id: `leg-${index}`, receiptIds: [] }));
  const saved = [];
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false },
    matchContext: { ...noMatchContext, available: true, amountsEditable: true, match: { id: "m", status: "active", anchorRequestId: "ali", releaseReason: null, parties: matchParties, legs } },
    actions: { mutateAdminRequest: async input => { saved.push(input); return { data: waiting }; }, getAdminRequest: async () => ({ data: detail }) } });
  const props = { id: "ali", admin: true, locale: "en" };
  let tree = h.rerender("RequestDetailView", props);
  const rows = () => elements(tree, node => node.type?.name === "MatchFundingRows")[0];
  assert.match(markup(tree), /value="348,000,000"/); assert.match(markup(tree), /value="4,000,000"/);
  rows().props.onAmounts({ "ali>sara": "347000000" }); rows().props.onOwnAccount("own-irt");
  tree = h.rerender("RequestDetailView", props);
  const html = markup(tree).replace(/<[^>]+>/g, "");
  assert.match(html, /Ali paid .*351,000,000.* in total/); assert.match(html, /We then pay Reza Test the rest from our account: .*1,000,000/); assert.match(html, /Agreed: .*348,000,000/);
  for (const id of ["request-confirmation", "request-arrival"]) elements(tree, node => node.props?.id === id)[0].props.onChange({ target: { checked: true } });
  tree = h.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(saved.length, 1); const { payload } = saved[0];
  assert.deepEqual(JSON.parse(JSON.stringify(payload.leg_amounts)), [{ id: "leg-0", amount: 347000000 }, { id: "leg-1", amount: 4000000 }]);
  assert.equal(payload.own_account_id, "own-irt"); assert.equal(payload.final_recipient_amount, undefined);
});

test("the transfer method is asked only for payouts to Iran, never when we pay AUD", () => {
  const view = recipientCurrency => {
    const ready = { ...aliRequest, status: "ready", payment_approved_at: "2026-12-22T02:00:00Z", funding_status: "confirmed", funding_received: 352000000, funds_confirmed_at: "2026-12-22T03:00:00Z",
      quote: { ...aliRequest.quote, recipient_currency: recipientCurrency } };
    const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: ready, events: [], receipts: [], messages: [] }, 1: false }, matchContext: { ...noMatchContext, available: true } });
    return markup(h.rerender("RequestDetailView", { id: "ali", admin: true, locale: "en" }));
  };
  assert.match(view("IRT"), /Transfer method/); assert.doesNotMatch(view("AUD"), /Transfer method/);
});

test("direct settlement: choosing No match approves the ordinary way", async () => {
  const detail = { request: aliRequest, events: [], receipts: [], messages: [] };
  const matched = []; const plain = [];
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false }, matchContext: matchContextFixture, actions: {
    approveRequestWithMatch: async input => { matched.push(input); return { data: detail.request }; },
    mutateAdminRequest: async input => { plain.push(input); return { data: detail.request }; },
    getAdminRequest: async () => ({ data: detail }),
  } });
  const props = { id: "ali", admin: true, locale: "en" };
  let tree = h.rerender("RequestDetailView", props);
  const chooser = elements(tree, node => node.type?.name === "MatchChooser")[0];
  chooser.props.onChange(null);
  tree = h.rerender("RequestDetailView", props);
  confirmApproval(tree);
  tree = h.rerender("RequestDetailView", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(matched.length, 0); assert.equal(plain.length, 1); assert.equal(plain[0].action, "await_funds");
});

test("direct settlement: a matched AUD payer cannot be approved before the Toman payment is verified", () => {
  const saraRequest = { ...request, id: "sara", reference_code: "ZX2002", status: "submitted", payment_approved_at: null,
    quote: { ...request.quote, funding_total: 2000, sender_snapshot: { name: "Sara Test", email: "sara@example.test" } } };
  const detail = { request: saraRequest, events: [], receipts: [], messages: [] };
  const view = fundedAt => {
    const parties = matchParties.map(party => party.role === "anchor" ? { ...party, fundedAt } : party);
    const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false },
      matchContext: { ...noMatchContext, available: true, match: { id: "m", status: "active", anchorRequestId: "ali", releaseReason: null, parties, legs: matchLegs } } });
    return h.rerender("RequestDetailView", { id: "sara", admin: true, locale: "en" });
  };
  let tree = view(null);
  assert.equal(submitButton(tree).props.disabled, true);
  assert.match(markup(tree), /Approve after Ali&#x27;s Toman payment is verified/);
  tree = view("2026-12-22T03:00:00Z");
  assert.notEqual(submitButton(tree).props.disabled, true);
  assert.match(markup(tree), /Neda Test/);
});

test("direct settlement: the payout card never offers an amount another customer already pays", () => {
  const funded = { ...aliRequest, status: "ready", payment_approved_at: "2026-12-22T02:00:00Z", funding_status: "confirmed", funding_received: 352000000, funds_confirmed_at: "2026-12-22T03:00:00Z" };
  const view = (legs, match = { status: "active" }) => {
    const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: funded, events: [], receipts: [], messages: [] }, 1: false },
      matchContext: { ...noMatchContext, available: true, match: { id: "m", anchorRequestId: "ali", releaseReason: null, parties: matchParties, legs, ...match } } });
    return markup(h.rerender("RequestDetailView", { id: "ali", admin: true, locale: "en" }));
  };
  const full = view(matchLegs);
  assert.match(full, /Nothing for us to send/); assert.match(full, /Will be paid directly by Sara Test/);
  assert.doesNotMatch(full, /Amount to send|Copy amount to send/);
  const partly = view(matchLegs.map(leg => leg.payeeRequestId === "ali" ? { ...leg, amount: 1900, verifiedAt: "2026-12-22T04:00:00Z" } : leg));
  assert.match(partly, /We send only the rest/); assert.match(partly, /Paid directly by Sara Test · ZX2002; we pay the rest/);
  assert.match(view(matchLegs, { status: "released" }), /Amount to send/, "a released match goes back to the full payout");
});

test("direct settlement: the customer sees names, accounts and amounts only; Toman copies as rial", async () => {
  const approved = { ...aliRequest, status: "awaiting_funds", payment_approved_at: "2026-12-22T02:00:00Z" };
  const legs = [{ id: "leg-1", receiptIds: [], currency: "IRT", amount: 348000000, account: rezaAccount, direct: true }, { id: "leg-2", receiptIds: [], currency: "IRT", amount: 4000000, account: policy.payment_details_irt, direct: false }];
  const copied = [];
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async value => { copied.push(value); } } } });
  try {
    for (const locale of ["fa", "en"]) {
      const h = load("components/requests/RequestPaymentInstructions.tsx");
      const tree = h.rerender("RequestPaymentInstructions", { request: approved, locale, legs });
      const html = markup(tree);
      assert.match(html, /Reza Test/); assert.match(html, /IR110000000000000000000001/);
      assert.doesNotMatch(html, /ZX1001/, "payments from Iran never show the transaction code");
      assert.doesNotMatch(html, /سهم زرمان|تسویه مستقیم|Direct settlement|match/i);
    }
    const copyAmounts = async props => {
      const h = load("components/requests/RequestPaymentInstructions.tsx");
      const tree = h.rerender("RequestPaymentInstructions", { locale: "en", ...props });
      copied.length = 0;
      for (const button of elements(tree, node => node.type === "button" && /amount/i.test(node.props["aria-label"] || ""))) button.props.onClick();
      await new Promise(resolve => setImmediate(resolve));
      return [...copied];
    };
    assert.deepEqual(await copyAmounts({ request: approved, legs }), ["3480000000", "40000000"]);
    assert.deepEqual(await copyAmounts({ request: approved }), ["3520000000"], "an unmatched Toman payment also copies as rial");
    assert.deepEqual(await copyAmounts({ request }), ["1025.00"], "AUD copies unchanged");
    const aud = load("components/requests/RequestPaymentInstructions.tsx").rerender("RequestPaymentInstructions", { request, locale: "en" });
    assert.match(markup(aud), /ZE01234/);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor); else delete globalThis.navigator;
  }
});

test("several accounts: the card numbers them, says to pay both, and takes each receipt under its own account", async () => {
  const approved = { ...aliRequest, status: "awaiting_funds", payment_approved_at: "2026-12-22T02:00:00Z" };
  const receipt = { id: "receipt-1", request_id: "ali", original_name: "first.pdf", content_type: "application/pdf", size_bytes: 2048, sha256: "x", uploaded_by: "u", created_at: "2026-12-22T02:10:00Z" };
  const legs = [{ id: "leg-1", receiptIds: ["receipt-1"], currency: "IRT", amount: 348000000, account: rezaAccount, direct: true }, { id: "leg-2", receiptIds: [], currency: "IRT", amount: 4000000, account: policy.payment_details_irt, direct: false }];
  const detail = { request: approved, events: [], receipts: [receipt], messages: [], paymentLegs: legs };
  const page = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false } }).rerender("RequestDetailView", { id: "ali", locale: "fa" });
  const html = markup(page);
  assert.match(html, /لطفاً واریز خود را به این دو حساب تکمیل کنید/);
  assert.match(html, /حساب ۱ از ۲/); assert.match(html, /حساب ۲ از ۲/);
  assert.match(html, /رسید حساب ۱ ارسال شد/); assert.match(html, /ارسال رسید حساب ۲/);
  assert.doesNotMatch(html, /ارسال رسید حساب ۱</, "an account with a receipt does not ask for it again");
  assert.doesNotMatch(html, /id="request-receipt-upload"/, "no second general upload box");
  assert.doesNotMatch(html, /ZX1001<\/bdi><button/, "no transaction code to copy for payments from Iran");

  assert.match(html, /رسید حساب ۲<\/h3>/); assert.match(html, /فایل رسید را اینجا رها کنید یا برای انتخاب کلیک کنید/, "each account has the full upload box");

  const sent = [];
  const upload = load("components/requests/RequestReceiptUpload.tsx", { actions: { uploadRequestReceipt: async body => { sent.push(body); return { data: receipt }; } } });
  const props = { request: approved, receipts: [], locale: "fa", onUploaded: async () => {}, leg: { id: "leg-2", number: "۲" } };
  let tree = upload.rerender("RequestReceiptUpload", props);
  elements(tree, node => node.type === "input")[0].props.onChange({ target: { files: [new File(["%PDF-1.4"], "second.pdf", { type: "application/pdf" })] } });
  tree = upload.rerender("RequestReceiptUpload", props);
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(sent.length, 1); assert.equal(sent[0].get("legId"), "leg-2"); assert.equal(sent[0].get("requestId"), "ali");

  // Every receipt is in: the account card folds away and the ordinary receipt status returns.
  const done = { ...detail, request: { ...approved, evidence_submitted_at: "2026-12-22T02:20:00Z" }, paymentLegs: legs.map(leg => ({ ...leg, receiptIds: ["receipt-1"] })) };
  const after = markup(load("components/requests/RequestDetailView.tsx", { states: { 0: done, 1: false } }).rerender("RequestDetailView", { id: "ali", locale: "fa" }));
  assert.match(after, /در حال بررسی واریز شما هستیم/); assert.doesNotMatch(after, /ارسال رسید حساب/);
});

test("Toman payments: the guide never asks for a transaction code, and the amount says it copies as rial", () => {
  const code = "حتماً کد تراکنش را در هر دو بخش Description و Reference انتقال بانکی وارد کنید.";
  const card = (overrides, locale = "fa") => markup(load("components/requests/RequestPaymentInstructions.tsx").rerender("RequestPaymentInstructions", { locale,
    request: { ...aliRequest, status: "awaiting_funds", payment_approved_at: "2026-12-22T02:00:00Z", ...overrides } }));
  const only = card({ payment_instructions_fa: code });
  assert.doesNotMatch(only, /کد تراکنش|راهنمای واریز/, "a guide that only asks for the code is not shown at all");
  assert.match(only, /مبلغ به ریال کپی می‌شود؛ نیازی به اضافه کردن صفر نیست/);
  const mixed = card({ payment_instructions_fa: `${code} از حساب خودتان واریز کنید.` });
  assert.match(mixed, /راهنمای واریز/); assert.match(mixed, /از حساب خودتان واریز کنید/); assert.doesNotMatch(mixed, /کد تراکنش/);
  assert.match(card({ payment_instructions: "Use the transaction code. Pay from your own account." }, "en"), /<p[^>]*>Pay from your own account\.<\/p>/);
  const aud = markup(load("components/requests/RequestPaymentInstructions.tsx").rerender("RequestPaymentInstructions", { request: { ...request, payment_instructions_fa: code }, locale: "fa" }));
  assert.match(aud, new RegExp(code)); assert.doesNotMatch(aud, /به ریال کپی/);
});

test("several accounts: Step 2 shows which transfer still has no receipt", () => {
  const funding = { ...aliRequest, status: "awaiting_funds", payment_approved_at: "2026-12-22T02:00:00Z", evidence_submitted_at: "2026-12-22T02:10:00Z" };
  const receipt = { id: "receipt-1", request_id: "ali", original_name: "first.pdf", content_type: "application/pdf", size_bytes: 2048, sha256: "x", uploaded_by: "u", created_at: "2026-12-22T02:10:00Z" };
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: funding, events: [], receipts: [receipt], messages: [] }, 1: false, 6: "finalize_funds" },
    matchContext: { ...noMatchContext, available: true, match: { id: "m", status: "active", anchorRequestId: "ali", releaseReason: null, parties: matchParties,
      legs: matchLegs.map((leg, index) => ({ ...leg, receiptIds: index === 0 ? ["receipt-1"] : [] })) } } });
  const html = markup(h.rerender("RequestDetailView", { id: "ali", admin: true, locale: "en" }));
  const rows = html.split("Account 2 of 2");
  assert.match(rows[0], /Account 1 of 2/); assert.match(rows[0], /first\.pdf/); assert.match(rows[0], /View receipt</);
  assert.match(rows[1], /No receipt yet/); assert.doesNotMatch(rows[1], /first\.pdf/, "the receipt is listed once, under its own account");
  assert.match(html, /1 of 2 accounts have a receipt/); assert.doesNotMatch(html, /id="request-receipt-upload"/);
  assert.equal((html.match(/data-own="true"/g) || []).length, 1, "only our own account is highlighted");
  assert.match(html, />Our account</); assert.doesNotMatch(html, /Receipts not linked/);
});

test("direct settlement: a payment counts only after both ticks, who paid and that it arrived", async () => {
  const funding = { ...aliRequest, status: "awaiting_funds", payment_approved_at: "2026-12-22T02:00:00Z", evidence_submitted_at: "2026-12-22T02:10:00Z" };
  const detail = { request: funding, events: [], receipts: [], messages: [] };
  const context = legs => ({ ...noMatchContext, available: true, match: { id: "m", status: "active", anchorRequestId: "ali", releaseReason: null, parties: matchParties, legs } });
  const props = { id: "ali", admin: true, locale: "en" }, calls = [];
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false, 6: "finalize_funds", 10: "0", 11: "176000", 30: "irt-account" }, matchContext: context(matchLegs),
    actions: { mutateAdminRequest: async input => { calls.push(input); return { data: funding }; }, getAdminRequest: async () => ({ data: detail }) } });
  let tree = h.rerender("RequestDetailView", props);
  const tick = id => elements(tree, node => node.type === "input" && node.props.id === id)[0];
  const submit = async () => { await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} }); tree = h.rerender("RequestDetailView", props); };
  const text = markup(tree).replace(/<[^>]+>/g, "");
  assert.match(text, /I checked every receipt: the amount is right and the money was sent from an account in the name of Ali Test\./);
  assert.match(text, /Sara Test, or the recipient Reza Test, told us that the money arrived\./);
  assert.doesNotMatch(text, /I verified the customer payment/, "two ticks, not three");
  await submit(); assert.equal(calls.length, 0); assert.match(markup(tree), /tick the first box/);
  tick("request-confirmation").props.onChange({ target: { checked: true } }); tree = h.rerender("RequestDetailView", props);
  await submit(); assert.equal(calls.length, 0); assert.match(markup(tree), /tick the second box/);
  tick("request-arrival").props.onChange({ target: { checked: true } }); tree = h.rerender("RequestDetailView", props);
  await submit(); assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].payload.direct_settlement, calls[0].payload.payer_name_checked, calls[0].payload.arrival_confirmed], [true, true, true]);
  assert.equal(tick("request-arrival")?.props.checked ?? false, false, "the ticks are cleared after saving");

  const unmatched = markup(load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false, 6: "finalize_funds" } }).rerender("RequestDetailView", props));
  assert.match(unmatched, /I verified the customer payment/); assert.doesNotMatch(unmatched, /request-arrival/, "ordinary payments keep their one tick");
});

// ---- Direct settlement with customers whose AUD is already in our account.
const prefundedParties = [
  { ...matchParties[0], prefunded: false },
  { ...matchParties[1], prefunded: true, approved: true, status: "ready", fundingTotal: 600, recipientAmount: 109200000 },
];
const prefundedLegs = [
  { payerRequestId: "ali", payeeRequestId: "sara", currency: "IRT", amount: 109200000, account: rezaAccount },
  { payerRequestId: "ali", payeeRequestId: null, currency: "IRT", amount: 242800000, account: policy.payment_details_irt },
];

test("received AUD: the option says how much Toman skips our account and never asks that customer to pay again", () => {
  const detail = { request: aliRequest, events: [], receipts: [], messages: [] };
  const option = { counterpartIds: ["sara"], parties: prefundedParties, legs: prefundedLegs, transfersByRequest: { ali: 2, sara: 0 }, shortfallByRequest: { ali: 2000, sara: 0 }, transfers: 2 };
  const least = { ...option, counterpartIds: ["sara", "x"], legs: prefundedLegs.map((leg, index) => ({ ...leg, amount: index ? 100000000 : 252000000 })) };
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false }, matchContext: { ...matchContextFixture, options: [least, option] } });
  const html = markup(h.rerender("RequestDetailView", { id: "ali", admin: true, locale: "en" })).replace(/<[^>]+>/g, "");
  assert.match(html, /109,200,000 Toman goes straight to their recipient\. 242,800,000 Toman comes to our account\./);
  assert.match(html, /Ali makes 2 transfers\. Sara&#x27;s AUD has arrived\./);
  assert.match(html, /We pay Neda Test from our account: /); assert.doesNotMatch(html, /Neda Test the rest/);
  assert.ok(html.indexOf("Least Toman to our account") < html.indexOf("252,000,000 Toman goes straight"), "the first option is the one that sends us least");
  assert.doesNotMatch(html, /Sara makes|Account Sara will see|Sara will see/);
});

test("received AUD: Step 3 waits for the other customer's payment, then completes without choosing accounts", () => {
  const funded = { ...request, id: "sara", reference_code: "ZX2002", status: "ready", service_tier: "standard", payment_approved_at: "2026-12-22T01:00:00Z", funding_status: "confirmed", funding_received: 600, funds_confirmed_at: "2026-12-22T01:30:00Z",
    quote: { ...request.quote, funding_total: 600, funding_currency: "AUD", recipient_amount: 109200000, recipient_currency: "IRT", sender_snapshot: { name: "Sara Test", email: "sara@example.test" } } };
  const view = context => {
    const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: funded, events: [], receipts: [], messages: [] }, 1: false }, matchContext: { ...noMatchContext, available: true, ...context } });
    return h.rerender("RequestDetailView", { id: "sara", admin: true, locale: "en" });
  };
  const matched = verifiedAt => ({ match: { id: "m", status: "active", anchorRequestId: "ali", releaseReason: null, parties: prefundedParties, legs: prefundedLegs.map(leg => ({ ...leg, verifiedAt })) } });
  let tree = view(matched(null)), html = markup(tree);
  assert.equal(submitButton(tree).props.disabled, true);
  assert.match(html, /Do not pay this amount yourself/); assert.match(html, /Nothing for us to send/); assert.match(html, /Will be paid directly by Ali Test/);
  assert.match(html, /already paid/); assert.doesNotMatch(html, /already paid to our account/); assert.match(html, /Release match/);
  assert.doesNotMatch(html, /Payout account|Collection account|Reject request|Amount to send/);
  tree = view(matched("2026-12-22T03:00:00Z")); html = markup(tree);
  assert.notEqual(submitButton(tree).props.disabled, true);
  assert.doesNotMatch(html, /Do not pay this amount yourself|Payout account/);
  tree = view({ possibleAnchors: [{ requestId: "ali", reference: "ZX1001", name: "Ali Test" }] }); html = markup(tree);
  assert.match(html, /Before you pay from our Toman account/); assert.match(html, /open ZX1001/); assert.match(html, /Payout account/);
});

// ---- Two requests with the same recipient account (Pezhman, 23 Dec 2026).
const twinParties = [matchParties[0],
  { ...matchParties[1], prefunded: true, approved: true, status: "ready", fundingTotal: 550, recipientAmount: 100650000 },
  { ...matchParties[1], requestId: "sara2", reference: "ZX2003", prefunded: true, approved: true, status: "ready", fundingTotal: 545, recipientAmount: 100280000 }];
const twinLegs = [
  { payerRequestId: "ali", payeeRequestId: "sara", currency: "IRT", amount: 100650000, account: rezaAccount },
  { payerRequestId: "ali", payeeRequestId: "sara2", currency: "IRT", amount: 100280000, account: rezaAccount },
  { payerRequestId: "ali", payeeRequestId: null, currency: "IRT", amount: 151070000, account: policy.payment_details_irt },
];

test("two requests with one recipient: the option shows one transfer for the total, then our account", async () => {
  const option = { counterpartIds: ["sara", "sara2"], parties: twinParties, legs: twinLegs, transfersByRequest: { ali: 2, sara: 0, sara2: 0 }, shortfallByRequest: { ali: 2000, sara: 0, sara2: 0 }, transfers: 2 };
  const sent = [];
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: aliRequest, events: [], receipts: [], messages: [] }, 1: false, 21: true }, matchContext: { ...matchContextFixture, options: [option] },
    actions: { approveRequestWithMatch: async input => { sent.push(input); return { data: aliRequest }; }, getAdminRequest: async () => ({ data: { request: aliRequest, events: [], receipts: [], messages: [] } }) } });
  const tree = h.rerender("RequestDetailView", { id: "ali", admin: true, locale: "en" });
  const html = markup(tree).replace(/<[^>]+>/g, "");
  assert.match(html, /Match with ZX2002 and ZX2003 · Sara Test(?!, Sara)/);
  assert.match(html, /200,930,000 Toman goes straight to their recipient\. 151,070,000 Toman comes to our account\./);
  assert.match(html, /Ali makes 2 transfers\. Sara&#x27;s AUD has arrived\.(?! Sara)/);
  assert.match(html, /Sara&#x27;s recipient · ZX2002 \+ ZX2003 together|Sara's recipient · ZX2002 \+ ZX2003 together/);
  assert.doesNotMatch(html, /100,650,000 Toman|100,280,000 Toman/, "the parts are never shown as separate transfers");
  await elements(tree, node => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(sent[0].expectedLegs.length, 3, "the database still gets one transfer for each request");
});

test("two requests with one recipient: Step 2 shows one card, and one receipt covers both", () => {
  const funding = { ...aliRequest, status: "awaiting_funds", payment_approved_at: "2026-12-22T02:00:00Z", evidence_submitted_at: "2026-12-22T02:10:00Z" };
  const receipt = { id: "receipt-1", request_id: "ali", original_name: "first.pdf", content_type: "application/pdf", size_bytes: 2048, sha256: "x", uploaded_by: "u", created_at: "2026-12-22T02:10:00Z" };
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: funding, events: [], receipts: [receipt], messages: [] }, 1: false, 6: "finalize_funds" },
    matchContext: { ...noMatchContext, available: true, match: { id: "m", status: "active", anchorRequestId: "ali", releaseReason: null, parties: twinParties,
      legs: twinLegs.map((leg, index) => ({ ...leg, receiptIds: index === 0 ? ["receipt-1"] : [] })) } } });
  const text = markup(h.rerender("RequestDetailView", { id: "ali", admin: true, locale: "en" })).replace(/<[^>]+>/g, "");
  assert.match(text, /Account 1 of 2/); assert.doesNotMatch(text, /of 3/); assert.match(text, /1 of 2 accounts have a receipt/);
  assert.match(text, /200,930,000 Toman/); assert.match(text, /Direct to ZX2002 \+ ZX2003 recipient/);
  assert.match(text, /Sara Test, or the recipient Reza Test, told us that the money arrived/);
});

test("no match yet: the page names the AUD payments to confirm first, and warns that approving now is final", () => {
  const view = context => markup(load("components/requests/RequestDetailView.tsx", { states: { 0: { request: aliRequest, events: [], receipts: [], messages: [] }, 1: false }, matchContext: { ...noMatchContext, available: true, ...context } })
    .rerender("RequestDetailView", { id: "ali", admin: true, locale: "en" }));
  const toConfirm = [{ requestId: "sara", reference: "ZX2002", name: "Sara Test", amount: 550, currency: "AUD", receiptSent: true }, { requestId: "sara2", reference: "ZX2003", name: "Sara Test", amount: 545, currency: "AUD", receiptSent: false }];
  const html = view({ toConfirm }), text = html.replace(/<[^>]+>/g, "");
  assert.match(text, /A match is possible after you confirm the AUD payment/); assert.doesNotMatch(text, /No match available/);
  assert.match(text, /ZX2002 · Sara Test · 550[^·]* · receipt sent/); assert.match(text, /ZX2003 · Sara Test · 545[^·]* · no receipt yet/);
  assert.match(html, /href="\/admin\/transactions\/requests\/sara2"/); assert.match(text, /It cannot be matched later/);
  const none = view({}); assert.match(none, /No match available/); assert.doesNotMatch(none, /cannot be matched later|confirm the AUD payment/);
});

// ---- An AUD payer pays the recipient of a Toman payer whose Toman has arrived (Pezhman, 23 Dec 2026).
const vahidRequest = { ...aliRequest, id: "vahid", reference_code: "ZX3001", payment_details: policy.payment_details_aud,
  quote: { ...aliRequest.quote, funding_total: 1300, funding_currency: "AUD", recipient_amount: 239200000, recipient_currency: "IRT", sender_snapshot: { name: "Vahid Test", email: "vahid@example.test" } } };
const nedaAccount = matchLegs[2].account;
const vahidParties = [
  { requestId: "vahid", reference: "ZX3001", name: "Vahid Test", recipientName: "Reza Test", role: "anchor", prefunded: false, status: "submitted", approved: false, fundedAt: null, fundingTotal: 1300, fundingCurrency: "AUD", recipientAmount: 239200000, recipientCurrency: "IRT" },
  { ...matchParties[0], requestId: "pardis", reference: "ZX3002", name: "Pardis Test", role: "counterpart", prefunded: true, approved: true, status: "ready", fundingTotal: 300000000, recipientAmount: 1588.14 },
];
const vahidLegs = [{ payerRequestId: "vahid", payeeRequestId: "pardis", currency: "AUD", amount: 1300, account: nedaAccount }];
const viewRequest = (current, context, id = current.id) => {
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: current, events: [], receipts: [], messages: [] }, 1: false }, matchContext: { ...noMatchContext, available: true, ...context } });
  const tree = h.rerender("RequestDetailView", { id, admin: true, locale: "en" }), html = markup(tree);
  return { tree, html, text: html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'") };
};

test("an AUD payer's approval offers a recipient whose Toman has arrived, and says why when there is none", () => {
  const options = [{ counterpartIds: ["pardis"], parties: vahidParties, legs: vahidLegs, transfersByRequest: { vahid: 1, pardis: 0 }, shortfallByRequest: { vahid: 239200000, pardis: 288.14 }, transfers: 1 }];
  const { html, text } = viewRequest(vahidRequest, { options });
  assert.match(text, /How will Vahid Test pay\?/); assert.match(text, /Least AUD to our account/);
  assert.match(text, /1,300[^.]*goes straight to their recipient\. Nothing comes to our account\./);
  assert.match(text, /Vahid makes 1 transfer\. Pardis's Toman has arrived\./);
  assert.match(text, /Only if you have not paid Pardis's recipient yet/); assert.match(text, /They wait for Vahid's payment/);
  assert.match(html, /012-345/); assert.match(text, /288\.14/);
  assert.match(text, /Vahid pays our AUD account\./); assert.doesNotMatch(text, /cannot be matched later|makes 0 transfers/);

  const none = viewRequest(vahidRequest, {});
  assert.match(none.text, /No match available\. No Toman payer's recipient is waiting for AUD now, so Vahid pays our account\./);
  assert.notEqual(submitButton(none.tree).props.disabled, true); assert.doesNotMatch(none.text, /more minute/);
  const waiting = viewRequest(vahidRequest, { possibleAnchors: [{ requestId: "later", reference: "ZX3005", name: "Later Test" }] });
  assert.match(waiting.text, /Can be matched with ZX3005 · Later Test/); assert.doesNotMatch(waiting.text, /No match available/);
});

test("the Toman payer's payout waits for the AUD payer, also when their own payment was matched before", () => {
  const pardis = { ...request, id: "pardis", reference_code: "ZX3002", status: "ready", service_tier: "standard", payment_approved_at: "2026-12-23T00:08:00Z", funding_status: "confirmed", funding_received: 300000000, funds_confirmed_at: "2026-12-23T02:24:00Z",
    quote: { ...request.quote, funding_total: 300000000, funding_currency: "IRT", recipient_amount: 1588.14, recipient_currency: "AUD", sender_snapshot: { name: "Pardis Test", email: "pardis@example.test" } } };
  const match = { id: "first", status: "active", anchorRequestId: "pardis", releaseReason: null,
    parties: [{ ...vahidParties[1], role: "anchor", prefunded: false, fundedAt: "2026-12-23T02:24:00Z" }, { ...matchParties[1], prefunded: true, approved: true, status: "ready", fundingTotal: 1100, recipientAmount: 201480000 }],
    legs: [{ payerRequestId: "pardis", payeeRequestId: "sara", currency: "IRT", amount: 201480000, account: rezaAccount, verifiedAt: "2026-12-23T02:24:00Z" }, { payerRequestId: "pardis", payeeRequestId: null, currency: "IRT", amount: 98520000, account: policy.payment_details_irt, verifiedAt: "2026-12-23T02:24:00Z" }] };
  const also = verifiedAt => ({ id: "second", status: "active", anchorRequestId: "vahid", releaseReason: null, parties: vahidParties.map(party => party.requestId === "vahid" ? { ...party, approved: true, fundedAt: verifiedAt } : party), legs: vahidLegs.map(leg => ({ ...leg, verifiedAt })) });

  const free = viewRequest(pardis, { match, possibleAnchors: [{ requestId: "vahid", reference: "ZX3001", name: "Vahid Test" }] });
  assert.match(free.text, /Before you pay from our AUD account: this recipient can be paid by ZX3001 · Vahid Test/); assert.match(free.html, /requests\/vahid"/);
  assert.notEqual(submitButton(free.tree).props.disabled, true);

  const waiting = viewRequest(pardis, { match, also: also(null) });
  assert.equal(submitButton(waiting.tree).props.disabled, true);
  assert.match(waiting.text, /Will be paid directly by Vahid Test/); assert.match(waiting.text, /Do not pay this amount yourself/);
  assert.match(waiting.text, /customer's payment/); assert.match(waiting.text, /recipient's payout/);
  assert.match(waiting.html, /request-match-first/); assert.match(waiting.html, /request-match-second/);

  const paid = viewRequest(pardis, { match, also: also("2026-12-23T03:00:00Z") });
  assert.notEqual(submitButton(paid.tree).props.disabled, true);
  assert.match(paid.text, /288\.14/); assert.doesNotMatch(paid.text, /Do not pay this amount yourself/);
  const released = viewRequest(pardis, { match, also: { ...also(null), status: "released" } });
  assert.notEqual(submitButton(released.tree).props.disabled, true); assert.doesNotMatch(released.text, /Will be paid directly by Vahid/);
});

test("an international payment can be matched for its Toman, and the page says that we pay the institution", () => {
  const school = { ...aliRequest, quote: { ...aliRequest.quote, institution_name: "Test Institute", payment_link: "https://example.invalid/pay" } };
  const option = { counterpartIds: ["sara"], parties: [{ ...prefundedParties[0], recipientName: "Test Institute" }, prefundedParties[1]], legs: prefundedLegs, transfersByRequest: { ali: 2, sara: 0 }, shortfallByRequest: { ali: 2000, sara: 0 }, transfers: 2 };
  const { text } = viewRequest(school, { options: [option] });
  assert.match(text, /109,200,000 Toman goes straight to their recipient\. 242,800,000 Toman comes to our account\./);
  assert.match(text, /We pay Test Institute from our account: 2,000 AUD/);
  assert.match(text, /International payment: we always pay the institution ourselves\. Only customers whose AUD has arrived can be matched\./);
  assert.match(viewRequest(aliRequest, { options: [option] }).text, /Never matched: express requests\./);
  assert.match(viewRequest(vahidRequest, {}).text, /Never matched: express requests and recipients of international payments\./);
});

// Undo approval (migration 82): back to Request approval while the customer has not paid.
test("undo approval: an approved, unpaid request offers a reasoned admin action that returns it to Request approval", async () => {
  let detail = { request: { ...request, service_tier: "standard", priority_fee_status: "not_applicable" }, events: [], receipts: [], messages: [] };
  const calls = [];
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: detail, 1: false }, actions: {
    mutateAdminRequest: async input => {
      calls.push(input);
      detail = { ...detail, request: { ...detail.request, status: "under_review", payment_approved_at: null, funding_due_at: null, clearance_due_at: null, version: detail.request.version + 1 } };
      return { data: detail.request };
    },
    getAdminRequest: async () => ({ data: detail }),
  } });
  const props = { id: request.id, admin: true, locale: "en" };
  let tree = h.rerender("RequestDetailView", props);
  const choice = elements(tree, n => n.type === "button" && textOf(n) === "Undo approval");
  assert.equal(choice.length, 1, "listed under Other actions");
  choice[0].props.onClick();
  tree = h.rerender("RequestDetailView", props);
  const html = markup(tree);
  assert.match(html, /The approval and its payment window are removed, and the customer no longer sees where to pay\./);
  assert.doesNotMatch(html, /direct settlement/i);
  assert.match(html, /Reason \(internal note\)/);
  assert.equal(textOf(elements(tree, n => n.type === "button" && n.props.type === "submit")[0]), "Undo approval");
  await elements(tree, n => n.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(calls.length, 0, "a reason and the confirmation are required");
  requiredField(tree, "request-action-message").props.onChange({ target: { value: "Customer asked for a new rate" } });
  requiredField(tree, "request-confirmation").props.onChange({ target: { checked: true } });
  tree = h.rerender("RequestDetailView", props);
  await elements(tree, n => n.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.equal(calls.length, 1); assert.equal(calls[0].action, "undo_approval");
  assert.equal(calls[0].payload.message, "Customer asked for a new rate"); assert.equal(calls[0].sendEmail, false);
  assert.equal(calls[0].expectedVersion, request.version);
  tree = h.rerender("RequestDetailView", props);
  assert.match(markup(tree), /Request approval/);
  assert.match(markup(tree), /Approval undone\. The request is back in Request approval\./);
  assert.equal(elements(tree, n => n.type === "button" && textOf(n) === "Undo approval").length, 0);
});

test("undo approval: never offered to customers, before approval, or once the customer paid or sent a receipt", () => {
  const cases = [
    { request, admin: false },
    { request: { ...request, payment_approved_at: null, status: "under_review" }, admin: true },
    { request: { ...request, evidence_submitted_at: "2026-09-13T00:20:00Z" }, admin: true },
    { request: { ...request, funding_status: "partial", funding_received: 10 }, admin: true },
    { request: { ...request, status: "ready", funding_status: "confirmed", funding_received: 1025, funds_confirmed_at: "2026-09-13T01:00:00Z", ready_at: "2026-09-13T01:00:00Z" }, admin: true },
    { request: { ...request, status: "expired" }, admin: true },
    { request: { ...request, pricing_pending_acceptance: true }, admin: true },
    { request, admin: true, payments: [{ id: "recorded", amount: 1, currency: "AUD", payment_reference: "TEST-REFERENCE", created_at: request.created_at }] },
  ];
  for (const { request: item, admin, payments = [] } of cases) {
    const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: item, events: [], receipts: [], messages: [], payments }, 1: false } });
    const html = markup(h.rerender("RequestDetailView", { id: request.id, admin, locale: "en" }));
    assert.doesNotMatch(html, />Undo approval</, `${item.status}/${item.funding_status}/${admin}`);
  }
});

test("undo approval in a direct settlement: it says the match is released, and is not offered once money moved", () => {
  const party = (over) => ({ recipientName: "Recipient", status: "awaiting_funds", approved: false, fundedAt: null, prefunded: false,
    fundingTotal: 281865000, fundingCurrency: "IRT", recipientAmount: 1500, recipientCurrency: "AUD", ...over });
  const self = { ...request, service_tier: "standard", priority_fee_status: "not_applicable",
    quote: { ...request.quote, funding_total: 281865000, funding_currency: "IRT", recipient_amount: 1500, recipient_currency: "AUD", service_tier: "standard", priority_fee_aud: 0, priority_fee_amount: 0 } };
  const view = (selfParty, other) => ({ ...noMatchContext, available: true, match: { id: "match-1", status: "active", anchorRequestId: selfParty.role === "anchor" ? self.id : other.requestId, releaseReason: null,
    parties: [selfParty, other], legs: [] } });
  const open = context => {
    const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: self, events: [], receipts: [], messages: [] }, 1: false }, matchContext: context });
    const props = { id: request.id, admin: true, locale: "en" };
    const choice = elements(h.rerender("RequestDetailView", props), n => n.type === "button" && textOf(n) === "Undo approval");
    if (!choice.length) return null;
    choice[0].props.onClick();
    return markup(h.rerender("RequestDetailView", props));
  };
  const anchor = party({ requestId: self.id, reference: self.reference_code, name: "Miaad", role: "anchor", approved: true });
  const prefunded = party({ requestId: "other", reference: "ZE30367", name: "Other", role: "counterpart", prefunded: true, status: "ready", approved: true,
    fundingCurrency: "AUD", fundingTotal: 3850, recipientCurrency: "IRT", recipientAmount: 706821500 });
  const html = open(view(anchor, prefunded));
  assert.ok(html, "offered while nobody has paid in the match");
  assert.match(html, /The direct settlement with ZE30367 is released too\. When you approve again, you can choose a new match or our account\./);
  // An AUD payer approved after the Toman payer paid their recipient: the match can no longer be released.
  const counterpart = party({ requestId: self.id, reference: self.reference_code, name: "Sara", role: "counterpart", approved: true });
  const paidAnchor = party({ requestId: "anchor", reference: "ZE11111", name: "Ali", role: "anchor", approved: true, fundedAt: "2026-09-13T00:30:00Z" });
  assert.equal(open(view(counterpart, paidAnchor)), null);
});

test("a refund is verified at the rate of the day it arrives: fee and payout follow what the admin enters, and stay editable", () => {
  const refund = { ...request, payment_details: null, status: "awaiting_funds", funding_status: "unpaid", funding_received: 0, accounting_overrides: null,
    quote: { ...request.quote, customer_request_type: "sell_aud", company_trade_type: "buy_aud", service_kind: "refund", refund_from: "Example University", raw_amount_aud: 2000, base_fee_aud: 50,
      applied_rate: 110000, funding_total: 2000, funding_currency: "AUD", recipient_amount: 214500000, recipient_currency: "IRT", priority_fee_amount: 0 } };
  const h = load("components/requests/RequestDetailView.tsx", { states: { 0: { request: refund, events: [], receipts: [], messages: [] }, 1: false } });
  const props = { id: request.id, admin: true, locale: "en" };
  let tree = h.rerender("RequestDetailView", props);
  const value = id => requiredField(tree, id).props.value;
  const enter = (id, text) => { requiredField(tree, id).props.onChange({ target: { value: text } }); tree = h.rerender("RequestDetailView", props); };
  assert.match(markup(tree), /The customer saw an estimate/);
  assert.equal(value("request-final-recipient"), "214,500,000");
  enter("request-accounting-rate", "120000");
  assert.equal(value("request-final-recipient"), "234,000,000"); // (2,000 - 50) x 120,000
  enter("request-final-funding", "1000");
  assert.equal(value("request-accounting-fee"), "30"); assert.equal(value("request-final-recipient"), "116,400,000");
  enter("request-final-recipient", "116000000");
  assert.equal(value("request-final-recipient"), "116,000,000");
});

test("a refund's payout is an estimate until the institution's money arrives, and has no express service", () => {
  const { payoutLabel } = load("components/requests/request-labels.ts");
  assert.equal(payoutLabel("refund", "en", "Recipient gets"), "Estimated payout"); assert.equal(payoutLabel("refund", "fa", "دریافتی گیرنده"), "برآورد مبلغ دریافتی");
  assert.equal(payoutLabel("refund", "en", "Recipient gets", true), "Recipient gets"); assert.equal(payoutLabel("travel", "en", "Recipient gets"), "Recipient gets");
  const summary = funds_confirmed_at => render("RequestTransactionSummary", { locale: "en", request: { ...request, funds_confirmed_at, quote: { ...request.quote, service_kind: "refund", refund_from: "Example University" } } });
  assert.match(summary(null), /Estimated payout/); assert.match(summary(null), /rate on the day the institution/);
  assert.doesNotMatch(summary("2026-12-26T00:00:00Z"), /Estimated payout|rate on the day/);
});
