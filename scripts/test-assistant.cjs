/* The chat assistant's rules that can be checked without the model: what is sent, what is shown. */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const { readFileSync, readdirSync } = require("node:fs");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const cache = new Map();
const stubs = {
  "server-only": {},
  "next/link": { __esModule: true, default: ({ children, href, prefetch: _prefetch, ...rest }) => React.createElement("a", { href: String(href), ...rest }, children) },
};

function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const loaded = { exports: {} };
  cache.set(file, loaded);
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const need = Module.createRequire(file);
  const resolve = (name) => {
    if (stubs[name]) return stubs[name];
    if (name.endsWith(".css")) return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
    if (!name.startsWith(".") && !name.startsWith("@/")) return need(name);
    const base = name.startsWith("@/") ? path.join(root, name.slice(2)) : path.resolve(path.dirname(file), name);
    for (const end of [".ts", ".tsx", "/index.ts", "/index.tsx", ""]) {
      try { readFileSync(base + end); return load(base + end); } catch (error) { if (error.code !== "ENOENT" && error.code !== "EISDIR") throw error; }
    }
    throw new Error(`Cannot find ${name} from ${file}`);
  };
  new Function("require", "module", "exports", code)(resolve, loaded, loaded.exports);
  return loaded.exports;
}
const source = (file) => load(path.join(root, file));

const { parseAssistantRequest } = source("lib/assistant/conversation.ts");
const { FollowUpFilter } = source("lib/assistant/follow-ups.ts");
const { maskBankNumbers } = source("lib/assistant/mask.ts");
const { runEstimate, parseEstimateInput } = source("lib/assistant/estimate.ts");
const { describeLiveFacts } = source("lib/assistant/live-facts.ts");
const { documentFacts } = source("lib/assistant/documents.ts");
const { buildKnowledge } = source("lib/assistant/knowledge.ts");
const { assistantRules } = source("lib/assistant/prompt.ts");
const { KYC_ID_DOCUMENTS, KYC_ADDRESS_DOCUMENTS } = source("lib/kyc/evidence.ts");
const answer = source("components/assistant/AnswerText.tsx");
const EstimateCard = source("components/assistant/EstimateCard.tsx").default;

const render = (text, partial) => renderToStaticMarkup(React.createElement(answer.default, { text, partial }));
const user = (content) => ({ role: "user", content });
const reply = (content) => ({ role: "assistant", content });

const data = {
  rates: { buyAUD: 183500, sellAUD: 188000, lastUpdated: "2026-12-25T00:35:44Z" },
  finance: { discount_step_volume: 5000, discount_percent_per_step: 0.02, max_discount_percent: 0.12, fee_threshold: 500, applied_fee: 10 },
  routes: { sell_aud: { active: true, max_aud: 12000, min_aud: 0 }, buy_aud: { active: true, max_aud: 15000, min_aud: 0 } },
  service: null,
};

test("a long conversation keeps its latest exchanges instead of being turned away", () => {
  const messages = Array.from({ length: 14 }, (_, i) => [user(`question ${i}`), reply(`answer ${i}`)]).flat().concat(user("newest"));
  const parsed = parseAssistantRequest({ locale: "en", path: "/en", messages });
  assert.equal(parsed.messages.length, 17);
  assert.equal(parsed.messages[0].content, "question 6");
  assert.equal(parsed.messages.at(-1).content, "newest");

  const heavy = Array.from({ length: 6 }, () => [user("q"), reply("a".repeat(3900))]).flat().concat(user("newest"));
  const trimmed = parseAssistantRequest({ locale: "en", path: "/en", messages: heavy });
  assert.equal(trimmed.messages.length, 9);
  assert.equal(trimmed.messages[0].role, "user");
});

test("malformed conversations are refused", () => {
  const ask = (messages, locale = "en") => parseAssistantRequest({ locale, path: "/en", messages });
  assert.equal(ask([]), null);
  assert.equal(ask([user("a"), reply("b")]), null);
  assert.equal(ask([reply("a")]), null);
  assert.equal(ask([user("a"), user("b"), user("c")]), null);
  assert.equal(ask([user("x".repeat(1001))]), null);
  assert.equal(ask([user("a")], "de"), null);
});

test("a dashboard address never carries a request's id to the model", () => {
  const at = (path) => parseAssistantRequest({ locale: "fa", path, messages: [user("سلام")] }).path;
  assert.equal(at("/fa/dashboard/requests/3f2b8c1e-1111-2222-3333-444455556666"), "/fa/dashboard");
  assert.equal(at("/fa/services/student-remittance"), "/fa/services/student-remittance");
  assert.equal(at("https://example.com/"), "/fa");
});

test("bank card numbers, IBANs and phone numbers are taken out; amounts and Zarman's own number stay", () => {
  assert.equal(maskBankNumbers("card 4111 1111 1111 1111 please", "en"), "card [card number removed] please");
  assert.equal(maskBankNumbers("کارت ۴۱۱۱۱۱۱۱۱۱۱۱۱۱۱۱ است", "fa"), "کارت [شمارهٔ کارت حذف شد] است");
  assert.equal(maskBankNumbers("IR06 2960 0000 0010 0324 2000 01", "en"), "[account number removed]");
  for (const kept of ["+61 497 851 631", "0497 851 631", "2,000 AUD", "۳۶۷٬۰۰۰٬۰۰۰ تومان", "ABN 70 692 742 957", "4111 1111 1111 1112", "100000000 تومان", "50 000 000 تومان", "BSB 062-000", "2026-12-28", "0.5"]) assert.equal(maskBankNumbers(kept, "en"), kept);
  assert.equal(maskBankNumbers("my number +98 912 345 6789 is refused", "en"), "my number [phone number removed] is refused");
  assert.equal(maskBankNumbers("شمارهٔ ۰۹۱۲۳۴۵۶۷۸۹ را قبول نمی‌کند", "fa"), "شمارهٔ [شمارهٔ تلفن حذف شد] را قبول نمی‌کند");
  assert.equal(maskBankNumbers("(0412) 345-678 and 0061 412 345 678", "en"), "([phone number removed] and [phone number removed]");
  assert.match(parseAssistantRequest({ locale: "en", path: "/en", messages: [user("4111-1111-1111-1111")] }).messages[0].content, /removed/);
});

test("the next-questions line never shows, whatever pieces it arrives in", () => {
  const whole = "An answer with 2 < 3.\n<next>How long?|What does it cost?|A third one?</next>";
  for (const size of [1, 2, 5, 7, 400]) {
    const filter = new FollowUpFilter();
    let shown = "";
    for (let at = 0; at < whole.length; at += size) shown += filter.push(whole.slice(at, at + size));
    const { text, next } = filter.end();
    assert.equal((shown + text).trim(), "An answer with 2 < 3.");
    assert.deepEqual(next, ["How long?", "What does it cost?"]);
  }
  const plain = new FollowUpFilter();
  assert.equal(plain.push("Fee <ne") + plain.end().text, "Fee <ne");
});

test("numbered steps keep counting across blank lines and points of their own", () => {
  const html = render("Steps:\n\n1. First\n\n2. Second\n   - a point\n   - another\n\n3. Third\n\nDone.");
  assert.equal(html, '<p>Steps:</p><ol start="1"><li>First</li><li>Second<ul><li>a point</li><li>another</li></ul></li><li>Third</li></ol><p>Done.</p>');
  assert.match(render("۱. یک\n- نکته\n۲. دو"), /^<ol start="1"><li>یک<ul><li>نکته<\/li><\/ul><\/li><li>دو<\/li><\/ol>$/);
  assert.match(render("متن\n\n۳. سه"), /<ol start="3">/);
});

test("phone numbers, names and addresses keep their order inside Persian", () => {
  const html = render("پیام بدهید: [+61 497 851 631](https://wa.me/61497851631) یا @ZarmanEx یا info@zarman.com.au و ABN 70 692 742 957");
  for (const part of ["+61 497 851 631", "@ZarmanEx", "info@zarman.com.au", "70 692 742 957"]) assert.ok(html.includes(`<bdi dir="ltr">${part}</bdi>`), part);
  assert.match(html, /href="mailto:info@zarman\.com\.au"/);
});

test("links go only to this site, to https addresses or to Zarman's mailbox", () => {
  assert.match(render("[ثبت‌نام](/fa/register)"), /<a href="\/fa\/register"/);
  assert.match(render("[x](https://www.zarman.com.au/en/rates)"), /<a href="\/en\/rates"/);
  for (const bad of ["[x](javascript:alert(1))", "[x](//evil.example)", "[x](http://evil.example)", "[x](mailto:someone@evil.example)", "<img src=x onerror=alert(1)>"]) {
    assert.doesNotMatch(render(bad), /<a |<img/, bad);
  }
});

test("half-written links and bold words stay tidy while an answer arrives", () => {
  assert.equal(render("See [the rates](/en/ra", true), "<p>See the rates</p>");
  assert.equal(render("See [the ra", true), "<p>See the ra</p>");
  assert.equal(render("It is **very", true), "<p>It is <strong>very</strong></p>");
  assert.equal(render("It is **", true), "<p>It is</p>");
  assert.equal(render("Done **now** and *", true), "<p>Done <strong>now</strong> and</p>");
});

test("the copy button writes links out", () => {
  assert.equal(answer.plainAnswer("**Go** to [sign up](/en/register) or [WhatsApp](https://wa.me/1)"),
    "Go to sign up (https://zarman.com.au/en/register) or WhatsApp (https://wa.me/1)");
});

test("the estimate card carries the calculator's own numbers", () => {
  const { estimate, result } = runEstimate(parseEstimateInput({ direction: "australia_to_iran", amount: 2000, currency: "AUD" }), data);
  assert.deepEqual(estimate, { direction: "australia_to_iran", pays: 2000, gets: 367000000, feeAud: 0, rate: 183500, amountAud: 2000, requestable: true });
  assert.match(result, /367,000,000 toman/);
  const html = renderToStaticMarkup(React.createElement(EstimateCard, { estimate, locale: "fa", onLeave() {} }));
  assert.match(html, /۳۶۷٬۰۰۰٬۰۰۰/);
  assert.match(html, /\/fa\/dashboard\?requestAmountAud=2000\.00&amp;requestDirection=sell_aud/);

  const small = runEstimate({ direction: "iran_to_australia", amount: 300, currency: "AUD" }, data).estimate;
  assert.deepEqual([small.pays, small.gets, small.feeAud], [310 * 188000, 300, 10]);
});

test("no request button on a paused route or above its limit, and no card without a rate", () => {
  const above = runEstimate({ direction: "australia_to_iran", amount: 20000, currency: "AUD" }, data);
  assert.equal(above.estimate.requestable, false);
  assert.match(above.result, /12,000 AUD per-transfer maximum/);
  const html = renderToStaticMarkup(React.createElement(EstimateCard, { estimate: above.estimate, locale: "en", onLeave() {} }));
  assert.doesNotMatch(html, /<a /);
  const paused = { ...data, routes: { ...data.routes, sell_aud: { active: false, max_aud: 12000, min_aud: 0 } } };
  assert.equal(runEstimate({ direction: "australia_to_iran", amount: 100, currency: "AUD" }, paused).estimate.requestable, false);
  assert.equal(runEstimate({ direction: "australia_to_iran", amount: 100, currency: "AUD" }, { ...data, rates: { buyAUD: null, sellAUD: null, lastUpdated: null } }).estimate, undefined);
});

test("live facts say when the team is back and when the rate was set", () => {
  const service = {
    enabled: true, business_days: [1, 2, 3, 4, 5], holidays: ["2026-12-28"], opening_hour: 9, closing_hour: 17,
    standard_minutes: 720, quote_minutes: 60, funding_minutes: 120, australian_clearance_minutes: 1440, priority_enabled: false, priority_fee_aud: 0, priority_minutes: 0,
  };
  // Saturday morning in Sydney; Monday the 28th is a holiday.
  const text = describeLiveFacts({ ...data, service }, { path: "/en" }, new Date("2026-12-25T22:30:00Z"));
  assert.match(text, /outside business hours; it opens again Tuesday 2026-12-29 at 9:00 Sydney time/);
  assert.match(text, /last updated Friday 2026-12-25, 11:35 Sydney time/);
  assert.match(text, /۵ دی ۱۴۰۵|۱۴۰۵ دی ۵/);
});

test("one fee rule for every payment, with hotel or flight bookings and refunds the only exceptions", () => {
  const text = describeLiveFacts(data, { path: "/fa" }, new Date("2026-12-26T07:42:00Z"));
  assert.match(text, /under 500 AUD pays a flat 10 AUD fee; 500 AUD or more has no transfer fee/);
  assert.match(text, /the only fee, and it is the same for every ordinary payment: .*exams/);
  assert.match(text, /Only two services have a fee of their own/);
  assert.match(text, /hotel or a flight: 2 percent of the amount, at most 15 AUD, on top of the transfer fee\. Both together are never above 20 AUD/);
  assert.match(text, /3 percent of the amount returned, at most 50 AUD, in place of the transfer fee/);
  assert.doesNotMatch(text, /organisation may carry/);
});

test("each direction's own fee threshold reaches the live facts and the estimate", () => {
  const split = { ...data, finance: { ...data.finance, fee_threshold: 1000, fee_threshold_buy_aud: 500 } };
  const text = describeLiveFacts(split, { path: "/en" }, new Date("2027-01-01T01:00:00Z"));
  assert.match(text, /different for each direction: Australia to Iran, a transfer under 1,000 AUD pays a flat 10 AUD fee/);
  assert.match(text, /Iran to Australia, a transfer under 500 AUD pays the same 10 AUD fee/);
  assert.equal(runEstimate({ direction: "iran_to_australia", amount: 800, currency: "AUD" }, split).estimate.feeAud, 0);
  assert.equal(runEstimate({ direction: "australia_to_iran", amount: 800, currency: "AUD" }, split).estimate.feeAud, 10);
});

test("the assistant knows every document the identity form asks for", () => {
  const facts = documentFacts();
  for (const { label } of [...KYC_ID_DOCUMENTS, ...KYC_ADDRESS_DOCUMENTS]) assert.ok(facts.includes(`- ${label} («`), `${label}, with its Persian name`);
  assert.match(facts, /Living in Iran: a current, unexpired Iranian passport, and nothing else/);
  assert.match(facts, /Medicare card «?.*: type its details in the form; no photo or scan is needed\./);
  assert.match(facts, /- Foreign passport .*: upload the page with the photo and personal details and a proof of address \(below\)\./);
  assert.match(facts, /- Birth certificate .*: upload a clear copy and a proof of address \(below\)\./);
  assert.match(facts, /- Bank statement .*, issued in the last 90 days/);
  for (const locale of ["fa", "en"]) {
    assert.ok(buildKnowledge(locale, data.finance).includes(facts), locale);
    assert.match(assistantRules(locale), /name the exact ones from "Documents"/);
  }
});

test("the assistant knows each form's messages word for word, and nothing from inside the checks", () => {
  const { FORM_HELP } = source("lib/assistant/form-help.ts");
  const files = [];
  const walk = (dir) => { for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== "node_modules" && !entry.name.startsWith(".")) walk(full); } else if (/\.tsx?$/.test(entry.name) && !full.endsWith(path.join("assistant", "form-help.ts"))) files.push(full);
  } };
  for (const dir of ["app", "components", "lib"]) walk(path.join(root, dir));
  const code = files.map((file) => readFileSync(file, "utf8")).join("\n").replace(/\\'/g, "'");
  const messages = FORM_HELP.flatMap((form) => form.messages);
  assert.ok(messages.length > 40);
  for (const { text } of messages) for (const piece of text.split("…")) assert.ok(!piece || code.includes(piece), `not found in the forms: ${piece}`);
  for (const locale of ["fa", "en"]) {
    const knowledge = buildKnowledge(locale, data.finance);
    assert.match(knowledge, /## Help with the website's forms/);
    assert.match(knowledge, /"Enter a valid recipient phone number\." →/);
    assert.match(knowledge, /«گیرندگان»/);
    for (const internal of ["PEP check", "ECDD", "sha256", "signature", "NameScan", "RapidID", "30 uploads", "sanctionedShaba"]) assert.ok(!knowledge.includes(internal), internal);
  }
  const rules = assistantRules("fa");
  assert.match(rules, /exact message shown under it/);
  assert.match(rules, /never suggest a way around one/);
});

test("numbers copied with hidden marks and odd spaces pass the recipient form", () => {
  const { normalizeRecipientInput } = source("lib/dashboard/recipient-input.ts");
  const { cleanPhoneNumber } = source("lib/pasted-text.ts");
  const base = { direction: "irt", label: "Ali — Mellat", bank_name: "Mellat", bank_city: "Tehran", full_name: "\u200eAli Rezaei\u200f", shaba_number: "IR06 2960 0000 0010 0324 2000 01", irt_address: "No 1 Vali Asr St", irt_city: "Tehran", irt_state: "Tehran", irt_country: "Iran" };
  for (const phone of ["+98 912 345 6789", "+98\u00a0912\u00a0345\u00a06789", "\u202a+98 912 345 6789\u202c", "\u200e+98 912 345 6789", "+98\u202f912\u202f345\u202f6789", "+98.912.345.6789", "+98\u2011912\u2011345\u20116789", "+98\u200b912 345 6789", "۰۹۱۲ ۳۴۵ ۶۷۸۹"]) {
    const result = normalizeRecipientInput({ ...base, irt_phone: phone });
    assert.ok(result.data, `${JSON.stringify(phone)}: ${JSON.stringify(result.fieldErrors)}`);
    assert.match(result.data.irt_phone, /^\+?[0-9 -]+$/);
    assert.equal(result.data.full_name, "Ali Rezaei");
  }
  assert.ok(normalizeRecipientInput({ ...base, shaba_number: "IR06\u00a02960\u00a00000 0010 0324 2000 01", irt_phone: "+98 912 345 6789" }).data);
  assert.equal(normalizeRecipientInput({ ...base, irt_phone: "call me" }).fieldErrors.irt_phone, "Enter a valid recipient phone number.");
  assert.equal(cleanPhoneNumber("\u202a+61\u00a0412\u2013345\u2013678\u202c"), "+61 412-345-678");
});

test("each model gets the settings it accepts", () => {
  const { assistantModel, assistantEffort, hasRefusalFallback } = source("lib/assistant/config.ts");
  const saved = { model: process.env.ZARMAN_ASSISTANT_MODEL, effort: process.env.ZARMAN_ASSISTANT_EFFORT };
  delete process.env.ZARMAN_ASSISTANT_MODEL;
  delete process.env.ZARMAN_ASSISTANT_EFFORT;
  try {
    assert.equal(assistantModel(), "claude-sonnet-5-6");
    assert.equal(assistantEffort("claude-sonnet-5-6"), "low");
    assert.equal(hasRefusalFallback("claude-sonnet-5-6"), true);
    assert.equal(assistantEffort("claude-haiku-5-5"), "medium");
    assert.equal(hasRefusalFallback("claude-haiku-5-5"), false, "Haiku has no fallback on Anthropic's side");
    assert.equal(assistantEffort("claude-opus-5-6"), "low");
    assert.equal(hasRefusalFallback("claude-opus-5-6"), true);
    process.env.ZARMAN_ASSISTANT_EFFORT = "low";
    assert.equal(assistantEffort("claude-haiku-5-5"), "low");
  } finally {
    for (const [name, value] of [["ZARMAN_ASSISTANT_MODEL", saved.model], ["ZARMAN_ASSISTANT_EFFORT", saved.effort]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
