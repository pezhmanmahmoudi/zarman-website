/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict"), { test } = require("node:test");
const React = require("react"), { renderToStaticMarkup } = require("react-dom/server");
const { dashboardHarness } = require("./helpers/dashboard-harness.cjs");
const tick = () => new Promise(resolve => setImmediate(resolve));
function elements(tree, predicate) {
  const result = [];
  function walk(node) { if (!React.isValidElement(node)) return; if (predicate(node)) result.push(node); React.Children.forEach(node.props.children, walk); }
  walk(tree); return result;
}
const accounts = [
  { id: "old", user_id: "owner", direction: "aud", label: "Savings", account_name: "Alex Morgan", bank_name: "St George", account_number: "123456789", created_at: "2026-01-01" },
  { id: "new", user_id: "owner", direction: "aud", label: "Daily", account_name: "Alex Morgan", bank_name: "NAB", account_number: "999991234", created_at: "2026-09-01" },
  { id: "iran", user_id: "owner", direction: "irt", label: "Home", full_name: "علی کریمی", bank_name: "Melli", shaba_number: "IR123456780000005678", created_at: "2026-09-02" },
];
function picker(locale = "en", overrides = {}) {
  const h = dashboardHarness({ locale });
  const { TransferRecipientPicker } = h.load("components/dashboard/TransferRecipientPicker.tsx");
  const events = [];
  const props = { recipients: accounts, direction: "aud", locale, selectedId: "", status: "ready", onSelect(id) { events.push(id); props.selectedId = id; }, onAdd() { events.push("add"); }, onAddSelf() { events.push("self"); }, onRetry() { events.push("retry"); }, ...overrides };
  const render = () => h.render(TransferRecipientPicker, props);
  const search = value => elements(render(), node => node.type === "input" && node.props.type === "search")[0].props.onChange({ target: { value } });
  const ids = () => elements(render(), node => node.props["data-recipient-id"]).map(node => node.props["data-recipient-id"]);
  return { h, props, render, search, ids, events };
}

test("recipient rows are bilingual, destination-scoped, masked and explicitly single-select", () => {
  for (const locale of ["en", "fa"]) {
    const p = picker(locale);
    try {
      assert.deepEqual(p.ids(), ["new", "old"]);
      const tree = p.render(), html = renderToStaticMarkup(tree);
      assert.equal(tree.type, "fieldset"); assert.equal(tree.props.dir, locale === "fa" ? "rtl" : "ltr");
      assert.ok(html.includes("AM")); assert.ok(html.includes("•••• 1234")); assert.ok(html.includes("•••• 6789"));
      assert.doesNotMatch(html, /Newest added first|تازه‌ترین حساب‌ها در ابتدا/);
      const cards = elements(tree, n => n.props["data-recipient-id"]);
      assert.deepEqual(cards.map(n => n.props["data-tone"]), ["sky", "violet"]);
      assert.doesNotMatch(html, /999991234|123456789|IR123456780000005678/);
      const radios = elements(tree, n => n.type === "input" && n.props.type === "radio");
      assert.equal(radios.length, 3); assert.equal(radios.filter(n => n.props.checked).length, 0);
      assert.equal(new Set(radios.map(n => n.props.name)).size, 1);
      radios[0].props.onChange();
      assert.deepEqual(p.events, ["new"]);
      assert.equal(elements(p.render(), n => n.type === "input" && n.props.checked)[0].props.value, "new");
      const selectedMarkup = renderToStaticMarkup(p.render());
      assert.doesNotMatch(selectedMarkup, /انتخاب‌شده|>Selected</);
      assert.equal(elements(p.render(), n => String(n.props.className).includes("selectionMark")).length, 1);
      assert.ok(radios.every(n => String(n.props.className).includes("choiceInput")));
      const self = elements(tree, n => n.type === "button" && n.props.onClick === p.props.onAddSelf)[0];
      // Beside "Add recipient", but never dressed like it, and it names the country.
      assert.match(self.props.className, /_addSelf/);
      assert.match(renderToStaticMarkup(self), locale === "fa" ? /حساب شخصی من.*در استرالیا/ : /My own account.*in Australia/);
      const actions = elements(tree, n => String(n.props.className).includes("addActions"))[0];
      assert.equal(elements(actions, n => n.type === "button").length, 2);
      assert.equal(elements(tree, n => n.type === "select").length, 0);
    } finally { p.h.cleanup(); }
  }
});

test("search normalizes Persian letters and digits, preserves selection and never searches the other destination", () => {
  const p = picker("fa", { selectedId: "old" });
  try {
    p.search("۱۲۳۴"); assert.deepEqual(p.ids(), ["new"]);
    assert.equal(p.props.selectedId, "old");
    assert.match(renderToStaticMarkup(p.render()), /گیرندهٔ انتخاب‌شده/);
    p.search("nAb"); assert.deepEqual(p.ids(), ["new"]);
    p.search("Savings"); assert.deepEqual(p.ids(), ["old"]);
    p.search("Melli"); assert.deepEqual(p.ids(), []);
    p.props.direction = "irt"; p.search("علي كريمي"); assert.deepEqual(p.ids(), ["iran"]);
    p.search("۵۶۷۸"); assert.deepEqual(p.ids(), ["iran"]);
  } finally { p.h.cleanup(); }
});

test("long lists scroll without hiding a selected account; special actions remain separate", () => {
  const many = Array.from({ length: 12 }, (_, index) => ({ ...accounts[0], id: String(index), created_at: `2026-09-${String(12 - index).padStart(2, "0")}` }));
  const p = picker("en", { recipients: many, selectedId: "11" });
  try {
    assert.equal(p.ids().length, 12); assert.ok(p.ids().includes("11"));
    assert.equal(elements(p.render(), n => n.props["data-scrollable"] !== undefined)[0].props["data-scrollable"], true);
    assert.equal(elements(p.render(), n => n.type === "button" && n.props.children === "Show more recipients").length, 0);
    const buttons = elements(p.render(), n => n.type === "button");
    buttons.find(n => n.props.onClick === p.props.onAdd).props.onClick();
    buttons.find(n => n.props.onClick === p.props.onAddSelf).props.onClick();
    elements(p.render(), n => n.type === "input" && n.props.value === "__edu_exam__")[0].props.onChange();
    assert.deepEqual(p.events, ["add", "self", "__edu_exam__"]);
    p.props.disabled = true; assert.equal(p.render().props.disabled, true);
    const css = [...p.h.css.values()].join("\n");
    assert.match(css, /@container\(max-width:420px\)/); assert.match(css, /:focus-within/);
    assert.match(css, /@container\(min-width:560px\)/);
    assert.match(css, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
    assert.match(css, /input:focus-visible\{border:0!important;outline:none!important;box-shadow:none!important\}/);
    assert.match(css, /:has\(input:focus-visible\)/);
    assert.match(css, /clip-path:inset\(50%\)/);
    assert.doesNotMatch(css, /_row:focus-within/);
    assert.match(css, /_selectionMark\{position:absolute;top:14px;right:14px;/);
    assert.match(css, /_row\{border-width:1px!important;outline:none!important;outline-offset:0!important;box-shadow:none\}/);
    assert.doesNotMatch(css, /_row[^{}]*\{[^}]*outline:2px/);
    const searchFocus = css.match(/_search:focus-within\{([^}]+)\}/)[1];
    const cardFocus = css.match(/_row:has\(input:focus-visible\)\{([^}]+)\}/)[1];
    assert.ok(cardFocus.includes(searchFocus));
    assert.doesNotMatch(css, /box-shadow:inset/);
    assert.match(css, /_details\{[^}]*align-items:center;gap:6px;width:100%;min-width:0;text-align:center/);
    assert.match(css, /_cardTop\{[^}]*justify-content:center/);
    assert.match(css, /_bank\{[^}]*justify-content:center/);
  } finally { p.h.cleanup(); }
});

test("loading, failed, empty and unmatched lists have distinct usable states", () => {
  const p = picker("en", { status: "loading" });
  try {
    assert.match(renderToStaticMarkup(p.render()), /Loading your recipients/);
    p.props.status = "error";
    assert.equal(elements(p.render(), n => n.props.role === "alert").length, 1);
    elements(p.render(), n => n.type === "button" && n.props.onClick === p.props.onRetry)[0].props.onClick();
    assert.deepEqual(p.events, ["retry"]);
    p.props.status = "ready"; p.props.recipients = [];
    assert.match(renderToStaticMarkup(p.render()), /No saved recipients/);
    assert.equal(elements(p.render(), n => n.type === "input" && n.props.type === "search").length, 0);
    p.props.recipients = accounts; p.search("no match");
    assert.match(renderToStaticMarkup(p.render()), /No matching recipients/);
    elements(p.render(), n => n.type === "button" && n.props.children === "Clear search")[0].props.onClick();
    assert.deepEqual(p.ids(), ["new", "old"]);
  } finally { p.h.cleanup(); }
});

test("add-recipient uses the primary button below search; institution form uses the reporting catalogue with separate account fields", () => {
  const p = picker();
  try {
    const html = renderToStaticMarkup(p.render());
    const { DashboardButton } = p.h.load("components/dashboard/dashboard-ui.tsx");
    const add = elements(p.render(), n => n.type === DashboardButton && String(n.props.className).includes("addRecipient"))[0];
    assert.ok(add); assert.equal(add.props.tone, undefined);
    assert.ok(html.indexOf('type="search"') < html.indexOf("Add recipient"));
    assert.match(html, /bg-\[#635bff\]/);
    const css = [...p.h.css.values()].join("\n");
    assert.match(css, /_toolbar\{display:flex;flex-direction:column/);
    assert.match(css, /_addActions\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  } finally { p.h.cleanup(); }
  for (const locale of ["en", "fa"]) {
    const h = dashboardHarness({ locale });
    const { InstitutionPaymentFields } = h.load("components/dashboard/InstitutionPaymentFields.tsx");
    const { paymentInstitutions, isInstitutionPaymentLink } = h.load("lib/payments/institutions.ts");
    const props = { locale, institutionId: "", paymentLink: "", companyName: "", username: "", password: "", onCompanyNameChange() {}, onUsernameChange() {}, onPasswordChange() {}, disabled: false, onInstitutionChange(id) { props.institutionId = id; }, onPaymentLinkChange() {} };
    const render = () => h.render(InstitutionPaymentFields, props);
    try {
      assert.deepEqual(elements(render(), n => n.type === "input" && n.props.type === "radio").map(n => n.props.value), ["amc", "oet", "intealth", "racgp", "ahpra", "adc", "homeaffairs", "img4imgs", "medibank", "other"]);
      for (const institution of paymentInstitutions) {
        elements(render(), n => n.type === "input" && n.props.value === institution.id)[0].props.onChange();
        assert.ok(renderToStaticMarkup(render()).includes(institution.companyName));
        assert.equal(elements(render(), n => n.props.id === "request-institution")[0].type, "p");
        assert.equal(elements(render(), n => n.type === "input" && n.props.type === "password").length, 1);
        assert.equal(elements(render(), n => n.props.id === "request-payment-link")[0].props.dir, "ltr");
      }
      assert.equal(isInstitutionPaymentLink("https://example.com/pay?token=temporary"), true);
      elements(render(), n => n.type === "input" && n.props.value === "other")[0].props.onChange();
      assert.equal(elements(render(), n => n.props.id === "request-institution")[0].type, "input");
      assert.equal(elements(render(), n => n.props.id === "request-institution")[0].props.required, true);
      assert.equal(elements(render(), n => n.props.id === "institution-access-note").length, 0);
      assert.equal(elements(render(), n => n.props.id === "request-invoice").length, 0);
      assert.ok(renderToStaticMarkup(render()).includes('dir="ltr">Other</bdi>'));
      assert.equal(elements(render(), n => n.props.id === "request-payment-password")[0].props.type, "password");
      const markup = renderToStaticMarkup(render());
      assert.ok(markup.includes(locale === "fa" ? "یوزر اکانت شما برای پرداخت" : "Your payment account username"));
      assert.ok(markup.includes(locale === "fa" ? "پسورد اکانت شما برای پرداخت" : "Your payment account password"));
      for (const link of ["http://example.com/pay", "https://user:secret@example.com/pay", "https://example.com/?password=secret", "https://example.com/#pwd=secret", "not a URL"]) assert.equal(isInstitutionPaymentLink(link), false);
    } finally { h.cleanup(); }
  }
});

test("hotel and flight name the seller instead of choosing from the list", () => {
  for (const locale of ["en", "fa"]) {
    const h = dashboardHarness({ locale });
    try {
      const { InstitutionPaymentFields } = h.load("components/dashboard/InstitutionPaymentFields.tsx");
      const tree = h.render(InstitutionPaymentFields, { locale, travel: true, institutionId: "", paymentLink: "", companyName: "", username: "", password: "", disabled: false,
        onInstitutionChange() {}, onPaymentLinkChange() {}, onCompanyNameChange() {}, onUsernameChange() {}, onPasswordChange() {} });
      assert.equal(elements(tree, n => n.type === "input" && n.props.type === "radio").length, 0);
      assert.equal(elements(tree, n => n.props.id === "request-institution")[0].type, "input");
      assert.ok(renderToStaticMarkup(tree).includes(locale === "fa" ? "نام هتل، شرکت هواپیمایی یا سایت رزرو" : "Hotel, airline or booking site"));
    } finally { h.cleanup(); }
  }
});

test("refund and hotel & flight sit under the amount: optional, one at a time, and a closed direction disables its own", () => {
  for (const locale of ["en", "fa"]) {
    const h = dashboardHarness({ locale });
    try {
      const { TransferServiceOptions, SERVICE_ROUTE } = h.load("components/dashboard/TransferServiceOptions.tsx");
      const chosen = [], onChange = service => chosen.push(service);
      const buttons = props => elements(h.render(TransferServiceOptions, { locale, onChange, ...props }), n => n.type === "button");
      const [refund, travel] = buttons({ value: null, closed: ["refund"] });
      assert.deepEqual([refund, travel].map(n => [n.props["data-service"], n.props["aria-pressed"], n.props.disabled]), [["refund", false, true], ["travel", false, false]]);
      assert.ok(renderToStaticMarkup(refund).includes(locale === "fa" ? "فعلاً در دسترس نیست" : "Not available right now"));
      travel.props.onClick(); buttons({ value: "travel" })[1].props.onClick();
      assert.deepEqual(chosen, ["travel", null], "pressing the chosen one again clears it");
      assert.deepEqual({ ...SERVICE_ROUTE }, { refund: "sell_aud", travel: "buy_aud" });
    } finally { h.cleanup(); }
  }
});

const earlierPayments = [
  { id: "p1", reference_code: "ZX1", institution: "Example University", amount_aud: 2000, paid_at: "2026-11-01T00:00:00Z" },
  { id: "p2", reference_code: "ZX2", institution: "Example Dormitory", amount_aud: 640.5, paid_at: "2026-10-01T00:00:00Z" },
];
function requestForm({ locale = "fa", payments = { data: earlierPayments }, amount = "750", threshold = 1000, loyalty = 0 } = {}) {
  const OnlineRequestSubmit = () => null;
  const h = dashboardHarness({ locale, mocks: {
    "@/components/ui/SelectBox/SelectBox": { SelectBox: () => null },
    "@/components/requests/OnlineRequestSubmit": { OnlineRequestSubmit },
    "@/components/dashboard/RecipientModal": { RecipientModal: () => null },
    "@/app/actions/transaction.actions": { getRecipients: async () => ({ data: accounts }) },
    "@/app/actions/request.actions": { listMyInstitutionPayments: async () => payments },
    "@/context/FinanceConfigContext": { useFinanceConfig: () => ({ fee_threshold: threshold, applied_fee: 10 }) },
    "@/lib/supabase": { supabase: { from: () => ({ select() { return this; }, order() { return this; }, limit() { return this; }, single: async () => ({ data: { market_active: true } }) }) } },
  } });
  const { DashboardRequestHub } = h.load("components/dashboard/DashboardRequestHub.tsx");
  const load = (file, name) => h.load(`components/dashboard/${file}.tsx`)[name];
  const types = { submit: OnlineRequestSubmit, picker: load("TransferRecipientPicker", "TransferRecipientPicker"), services: load("TransferServiceOptions", "TransferServiceOptions"),
    institution: load("InstitutionPaymentFields", "InstitutionPaymentFields"), refund: load("RefundFields", "RefundFields") };
  const props = { isApproved: true, txType: "buy_aud", setTxType(value) { props.txType = value; }, amountStr: amount, setAmountStr(value) { props.amountStr = value; }, loyaltyBonus: loyalty, tailoredRate: 100000 + loyalty, baseRate: 100000, profile: { id: "owner" } };
  const render = () => h.render(DashboardRequestHub, props);
  const find = predicate => elements(render(), predicate);
  const button = name => find(n => n.type === "button" && String(n.props.className).split(" ").includes(name))[0];
  return { h, props, types, render, find,
    settle: async () => { for (let i = 0; i < 5; i += 1) { render(); h.effects(); await tick(); } },
    one: name => find(n => n.type === types[name])[0]?.props,
    next: () => button("wizardNext").props.onClick(), back: () => button("wizardBack").props.onClick(), nextLabel: () => button("wizardNext").props.children,
    summary: () => renderToStaticMarkup(find(n => "data-transfer-summary" in n.props)[0]),
    form: () => renderToStaticMarkup(find(n => "data-transfer-form" in n.props)[0]),
    toman: () => find(n => n.props.id === "request-amount-toman")[0] };
}

test("without either service the first step is the ordinary transfer", async () => {
  const f = requestForm();
  const previous = global.requestAnimationFrame; global.requestAnimationFrame = () => 1;
  try {
    await f.settle();
    assert.equal(f.one("services").value, null); assert.equal(f.one("refund"), undefined);
    assert.equal(f.find(n => n.props.role === "group" && n.props["aria-pressed"] === undefined).length > 0, true);
    assert.match(f.form(), /مبلغ انتقال را مشخص کنید/); assert.equal(f.toman().type, "input"); assert.equal(f.toman().props.readOnly, false);
    assert.equal(f.nextLabel(), "مرحله بعد: اطلاعات گیرنده");
    f.next(); await f.settle();
    assert.equal(f.one("picker").accountsOnly, false); assert.equal(f.one("institution"), undefined);
    f.one("picker").onSelect("__edu_exam__"); await f.settle();
    assert.ok(f.one("picker")); assert.equal(f.one("institution").travel, false);
  } finally { global.requestAnimationFrame = previous; f.h.cleanup(); }
});

test("a hotel or flight shows its whole price with the fee before the booking details, never above 20 dollars", async () => {
  const f = requestForm();
  const previous = global.requestAnimationFrame; global.requestAnimationFrame = () => 1;
  try {
    await f.settle();
    f.props.txType = "sell_aud"; await f.settle();
    f.one("services").onChange("travel"); await f.settle();
    assert.equal(f.props.txType, "buy_aud"); assert.equal(f.one("services").value, "travel");
    // 2% of 750 is 15, and with the 10 dollar transfer fee the total stops at 20.
    assert.equal(f.toman().props.value, "۷۷٬۰۰۰٬۰۰۰");
    assert.match(f.summary(), /کارمزد انتقال و رزرو/); assert.match(f.summary(), /۲۰/);
    assert.match(f.form(), /۲ درصد مبلغ و حداکثر ۱۵ دلار/); assert.match(f.form(), /کمتر از ۱٬۰۰۰ دلار/); assert.match(f.form(), /۲۰ دلار بیشتر نمی‌شود/);
    const before = f.summary();
    f.next(); await f.settle();
    assert.equal(f.summary(), before, "the amount does not change after the first step");
    assert.equal(f.one("picker"), undefined); assert.equal(f.one("institution").travel, true); assert.match(f.form(), /اطلاعات رزرو را وارد کنید/);
    f.next(); await f.settle();
    assert.deepEqual(Object.keys(f.one("institution").errors).sort(), ["companyName", "paymentLink"]);
    f.one("institution").onCompanyNameChange("Example Hotel"); f.one("institution").onPaymentLinkChange("https://hotel.example.com/pay");
    f.next(); await f.settle();
    assert.equal(f.summary(), before);
    const { input } = f.one("submit");
    assert.deepEqual([input.recipientId, input.institutionId, input.serviceKind, input.institutionName, input.reasonForTransfer, input.txType, input.amountCurrency, input.amountValue],
      ["__edu_exam__", "travel", "travel", "Example Hotel", "Travel expenses", "buy_aud", "AUD", 750]);
    f.back(); await f.settle(); f.back(); await f.settle();
    // The Toman box still works both ways: 77,000,000 is the same 750 dollar booking.
    f.toman().props.onChange({ target: { value: "77000000", selectionStart: 8 } }); await f.settle();
    assert.equal(f.props.amountStr, "۷۵۰");
    f.one("services").onChange(null); await f.settle();
    assert.equal(f.one("services").value, null); assert.doesNotMatch(f.summary(), /رزرو/);
  } finally { global.requestAnimationFrame = previous; f.h.cleanup(); }
});

test("a refund takes the whole amount, less 3%, at the plain buy rate, then the account in Iran", async () => {
  const f = requestForm({ loyalty: 500 });
  const previous = global.requestAnimationFrame; global.requestAnimationFrame = () => 1;
  try {
    await f.settle();
    f.one("services").onChange("refund"); await f.settle();
    assert.equal(f.props.txType, "sell_aud"); assert.equal(f.props.amountStr, "", "the amount belongs to the payment that is coming back");
    assert.deepEqual(f.one("refund").payments, earlierPayments);
    f.next(); await f.settle(); assert.ok(f.one("refund").error); assert.equal(f.one("picker"), undefined);
    f.one("refund").onSelect("p1"); await f.settle();
    assert.equal(f.one("refund").error, undefined); assert.equal(f.props.amountStr, "۲٬۰۰۰");
    assert.match(f.summary(), /کارمزد بازپرداخت/); assert.match(f.summary(), /۵۰/); // 3% of 2,000 stops at 50
    assert.equal(f.toman().props.value, "۱۹۵٬۰۰۰٬۰۰۰");
    f.props.amountStr = "۸۰۰"; await f.settle();
    assert.equal(f.toman().props.value, "۷۷٬۶۰۰٬۰۰۰", "800 less 24, at 100,000 and not the loyalty rate"); assert.equal(f.toman().props.readOnly, true);
    assert.match(f.form(), /نرخ خرید دلار در زمان ثبت درخواست/);
    f.next(); await f.settle();
    assert.equal(f.one("picker").accountsOnly, true);
    f.one("picker").onSelect("iran"); f.next(); await f.settle();
    const refund = f.one("submit");
    assert.equal(refund.validationMessage, null);
    assert.deepEqual([refund.input.serviceKind, refund.input.refundFrom, refund.input.refundReference, refund.input.recipientId, refund.input.institutionId, refund.input.txType, refund.input.sourceOfFunds, refund.input.amountValue],
      ["refund", "Example University", "ZX1", "iran", undefined, "sell_aud", "Refund from an institution", 800]);
    assert.doesNotMatch(f.form(), /انتقال دهید|کد تخفیف/);
    f.back(); await f.settle(); f.back(); await f.settle();
    f.one("refund").onSelect("other"); await f.settle();
    assert.equal(f.one("refund").institution, ""); assert.equal(f.one("refund").reference, "");
    f.one("refund").onInstitutionChange("Another institute"); await f.settle(); f.next(); await f.settle();
    assert.ok(f.one("picker"));
    f.back(); await f.settle();
    f.one("services").onChange(null); await f.settle();
    assert.equal(f.one("refund"), undefined); assert.equal(f.toman().props.readOnly, false);
  } finally { global.requestAnimationFrame = previous; f.h.cleanup(); }
});

test("without earlier payments the customer names the institution, and a closed route takes the refund with it", async () => {
  for (const payments of [{ data: [] }, { error: "unavailable" }]) {
    const f = requestForm({ locale: "en", payments });
    try {
      await f.settle(); f.one("services").onChange("refund"); await f.settle();
      const { RefundFields } = f.h.load("components/dashboard/RefundFields.tsx");
      const tree = RefundFields(f.one("refund"));
      assert.equal(elements(tree, n => n.props.type === "radio").length, 0);
      assert.equal(elements(tree, n => n.props.id === "request-refund-institution").length, 1);
      f.props.txType = "buy_aud"; await f.settle();
      assert.equal(f.one("services").value, null);
    } finally { f.h.cleanup(); }
  }
});

test("transfer preserves explicit choice, validates destination, creates accounts and requires education details", async () => {
  const RecipientModal = () => null;
  const h = dashboardHarness({ mocks: {
    "@/components/ui/SelectBox/SelectBox": { SelectBox: () => null },
    "@/components/requests/OnlineRequestSubmit": { OnlineRequestSubmit: () => null },
    "@/components/dashboard/RecipientModal": { RecipientModal },
    "@/app/actions/transaction.actions": { getRecipients: async () => ({ data: accounts }) },
    "@/context/FinanceConfigContext": { useFinanceConfig: () => ({ fee_threshold: 1000, applied_fee: 0 }) },
    "@/lib/supabase": { supabase: { from: () => ({ select() { return this; }, order() { return this; }, limit() { return this; }, single: async () => ({ data: { market_active: true } }) }) } },
  } });
  const { DashboardRequestHub } = h.load("components/dashboard/DashboardRequestHub.tsx");
  const { TransferRecipientPicker } = h.load("components/dashboard/TransferRecipientPicker.tsx");
  const props = { isApproved: true, txType: "buy_aud", setTxType() {}, amountStr: "1000", setAmountStr() {}, loyaltyBonus: 0, tailoredRate: 100000, baseRate: 100000, profile: { id: "owner" } };
  const { InstitutionPaymentFields } = h.load("components/dashboard/InstitutionPaymentFields.tsx");
  const render = () => h.render(DashboardRequestHub, props);
  const next = () => elements(render(), n => n.type === "button" && n.props.className === "wizardNext")[0];
  const getPicker = () => elements(render(), n => n.type === TransferRecipientPicker)[0].props;
  const getInstitution = () => elements(render(), n => n.type === InstitutionPaymentFields)[0]?.props;
  const previous = global.requestAnimationFrame; global.requestAnimationFrame = () => 1;
  try {
    render(); h.effects(); await tick(); next().props.onClick();
    assert.equal(next().props.disabled, true);
    getPicker().onSelect("iran"); assert.equal(getPicker().selectedId, "");
    getPicker().onSelect("new"); assert.equal(getPicker().selectedId, "new"); assert.equal(next().props.disabled, false);
    getPicker().onAddSelf();
    assert.equal(getPicker().selectedId, "");
    assert.equal(next().props.disabled, true);
    let modal = elements(render(), n => n.type === RecipientModal)[0];
    assert.equal(modal.props.mode, "self_destination"); assert.equal(modal.props.direction, "aud"); assert.equal(modal.props.lockDirection, true);
    modal.props.onClose(); assert.equal(getPicker().selectedId, "");
    assert.equal(next().props.disabled, true);
    getPicker().onSelect("new");
    getPicker().onAdd(); modal = elements(render(), n => n.type === RecipientModal)[0];
    assert.equal(getPicker().selectedId, "");
    assert.equal(next().props.disabled, true);
    assert.equal(modal.props.mode, "standard");
    modal.props.onCreated({ ...accounts[0], id: "other-owner", user_id: "another" }); assert.equal(getPicker().selectedId, "");
    modal.props.onCreated({ ...accounts[0], id: "created" }); assert.equal(getPicker().selectedId, "created");
    for (const action of ["onAddSelf", "onAdd"]) {
      getPicker().onSelect("__edu_exam__"); render(); h.effects();
      getInstitution().onInstitutionChange("amc");
      getInstitution().onPaymentLinkChange("https://example.com/previous");
      getInstitution().onUsernameChange("synthetic-user");
      getInstitution().onPasswordChange("synthetic-password");
      getPicker()[action]();
      assert.equal(getPicker().selectedId, "");
      assert.equal(getInstitution(), undefined);
      assert.equal(next().props.disabled, true);
      elements(render(), n => n.type === RecipientModal)[0].props.onClose();
      assert.equal(getPicker().selectedId, "");
      getPicker().onSelect("__edu_exam__");
      for (const field of ["institutionId", "paymentLink", "username", "password"]) assert.equal(getInstitution()[field], "");
    }
    getPicker().onSelect("__edu_exam__"); next().props.onClick();
    // Missing details are reported next to their fields (each error renders as its own alert), not as one banner.
    assert.deepEqual(Object.keys(getInstitution().errors).sort(), ["institution", "paymentLink"]);
    getInstitution().onInstitutionChange("oet");
    getInstitution().onPaymentLinkChange("https://example.com/?password=secret");
    next().props.onClick(); assert.ok(getInstitution());
    getInstitution().onInstitutionChange("amc");
    assert.equal(getInstitution().paymentLink, "");
    getInstitution().onUsernameChange("synthetic-user");
    getInstitution().onPasswordChange("synthetic-password");
    getInstitution().onInstitutionChange("other");
    assert.equal(getInstitution().username, ""); assert.equal(getInstitution().password, "");
    getInstitution().onCompanyNameChange("Custom company");
    assert.equal(getInstitution().companyName, "Custom company");
    getInstitution().onPaymentLinkChange("https://example.com/pay");
    getInstitution().onUsernameChange("synthetic-user");
    next().props.onClick(); assert.ok(getInstitution());
    getInstitution().onPasswordChange("synthetic-password");
    next().props.onClick(); assert.equal(elements(render(), n => n.type === TransferRecipientPicker).length, 0);
  } finally { h.cleanup(); global.requestAnimationFrame = previous; }
});
