import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

// Direct settlement in the AUSTRAC IFTI-DRA workbooks. Synthetic people only.
const require = createRequire(import.meta.url);
const ExcelJS = require("exceljs");
function compile(path, imports = {}) {
  const js = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const compiled = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${js}\n})`)(id => {
    if (id in imports) return imports[id];
    throw new Error(`Unexpected dependency: ${id}`);
  }, compiled, compiled.exports);
  return compiled.exports;
}
const institutions = compile("lib/payments/institutions.ts");
const settlementParties = compile("lib/reporting/direct-settlement-parties.ts");
const { loadDirectSettlementParties } = settlementParties;
const { loadIranAccountHolders, unknownHolderRefusal } = compile("lib/reporting/iran-account-holder.ts", { "./direct-settlement-parties": settlementParties });
const dataEntry = compile("lib/reporting/ifti-data-entry.ts", { exceljs: ExcelJS });
const outgoing = compile("lib/reporting/ifti-dra-outgoing.ts", { exceljs: ExcelJS, "../payments/institutions": institutions });
const incoming = compile("lib/reporting/ifti-dra-incoming.ts", { exceljs: ExcelJS, "../payments/institutions": institutions });

// Ali pays Toman (AUD for Neda); Sara pays AUD (Toman for Reza). They settle each other; 4M Toman goes to our account.
const tables = {
  exchange_requests: [
    { id: "ali", transaction_id: "tx-ali", user_id: "u-ali", quote: { recipient_id: "neda", recipient_amount: 2000, recipient_currency: "AUD" } },
    { id: "sara", transaction_id: "tx-sara", user_id: "u-sara", quote: { recipient_id: "reza", recipient_amount: 348000000, recipient_currency: "IRT" } },
    { id: "omid", transaction_id: "tx-omid", user_id: "u-omid", quote: { recipient_id: "neda", recipient_amount: 100, recipient_currency: "AUD" } },
  ],
  exchange_request_match_members: [{ match_id: "m1", request_id: "ali" }, { match_id: "m1", request_id: "sara" }],
  exchange_request_matches: [{ id: "m1", status: "settled" }],
  exchange_request_match_legs: [
    { match_id: "m1", payer_request_id: "ali", payee_request_id: "sara", amount: "348000000" },
    { match_id: "m1", payer_request_id: "ali", payee_request_id: null, amount: "4000000" },
    { match_id: "m1", payer_request_id: "sara", payee_request_id: "ali", amount: "2000" },
  ],
  profiles: [
    { id: "u-ali", first_name: "Ali", last_name: "Test", address: "1 Azadi St", city: "Tehran", state: "Tehran", postcode: "11111", country: "Iran" },
    { id: "u-sara", first_name: "Sara", last_name: "Test", address: "2 George St", city: "Sydney", state: "NSW", postcode: "2000", country: "Australia" },
  ],
  recipients: [
    { id: "neda", direction: "aud", full_name: "Neda Test", residential_address: "3 Pitt St", residential_city: "Sydney", residential_state: "NSW", residential_postcode: "2000", residential_country: "Australia" },
    { id: "reza", direction: "irt", full_name: "Reza Test", irt_address: "4 Valiasr St", irt_city: "Tehran", irt_state: "Tehran", irt_postcode: "22222", irt_country: "Iran" },
  ],
};
const database = (data, error) => ({ from: table => ({ select: () => ({ in: async (column, values) => error?.[table]
  ? { data: null, error: error[table] } : { data: (data[table] || []).filter(row => values.includes(row[column])), error: null } }) }) });
const ids = ["tx-ali", "tx-sara", "tx-omid"];
const base = { amount_aud: 2000, amount_toman: 348000000, exchange_rate: 174000, status: "approved", created_at: "2026-12-22T00:00:00.000Z", approved_at: "2026-12-22T01:00:00.000Z",
  reference_code: "ZX", reason_for_transfer: "Family support", profiles: { first_name: "Test", last_name: "Customer", country: "Australia" }, recipients: null };
async function reportRow(generate, sheet, record) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await generate([{ ...base, ...record }]));
  const row = workbook.getWorksheet(sheet).getRow(3);
  return index => row.getCell(index + 1).value ?? "";
}

test("the other customer is named only for matched requests, and our own share keeps us as a receiver", async () => {
  const parties = await loadDirectSettlementParties(database(tables), ids);
  assert.deepEqual([...parties.keys()].sort(), ["tx-ali", "tx-sara"]);
  assert.equal(parties.get("tx-ali").accepting.name, "Reza Test"); assert.equal(parties.get("tx-ali").acceptsAll, false);
  assert.equal(parties.get("tx-ali").distributing.name, "Sara Test"); assert.equal(parties.get("tx-ali").distributesAll, true);
  assert.equal(parties.get("tx-sara").accepting.name, "Neda Test"); assert.equal(parties.get("tx-sara").acceptsAll, true);
  assert.equal(parties.get("tx-sara").distributing.name, "Ali Test"); assert.equal(parties.get("tx-sara").distributesAll, true);
});

test("released matches and databases without the migration add nothing; other errors stop the report", async () => {
  assert.equal((await loadDirectSettlementParties(database({ ...tables, exchange_request_matches: [{ id: "m1", status: "released" }] }), ids)).size, 0);
  assert.equal((await loadDirectSettlementParties(database(tables, { exchange_request_match_members: { code: "PGRST205" } }), ids)).size, 0);
  await assert.rejects(loadDirectSettlementParties(database(tables, { exchange_request_match_legs: { code: "57014", message: "timeout" } }), ids), /timeout/);
});

test("outgoing report: Sara's money was accepted by Neda and distributed by Ali", async () => {
  const parties = await loadDirectSettlementParties(database(tables), ids);
  const cell = await reportRow(outgoing.generateIftiDraOutgoingWorkbook, "IFTI-DRA OUT", { id: "tx-sara", type: "buy_aud", direct_settlement: parties.get("tx-sara") });
  assert.equal(cell(64), "No"); assert.equal(cell(66), "Neda Test"); assert.equal(cell(68), "Sydney"); assert.equal(cell(70), "2000");
  assert.equal(cell(93), "No"); assert.equal(cell(95), "Ali Test"); assert.equal(cell(97), "Tehran"); assert.equal(cell(100), "Iran");
  const plain = await reportRow(outgoing.generateIftiDraOutgoingWorkbook, "IFTI-DRA OUT", { id: "tx-omid", type: "buy_aud" });
  assert.equal(plain(64), "Yes"); assert.equal(plain(66), ""); assert.equal(plain(93), "Yes"); assert.equal(plain(95), "");
});

test("incoming report: Ali's money was partly accepted by Reza and distributed by Sara", async () => {
  const parties = await loadDirectSettlementParties(database(tables), ids);
  const cell = await reportRow(incoming.generateIftiDraIncomingWorkbook, "IFTI-DRA IN", { id: "tx-ali", type: "sell_aud", direct_settlement: parties.get("tx-ali") });
  assert.equal(cell(66), "Yes"); assert.equal(cell(68), "Reza Test"); assert.equal(cell(70), "Tehran"); assert.equal(cell(73), "Iran");
  assert.equal(cell(97), "No"); assert.equal(cell(99), "Sara Test"); assert.equal(cell(101), "Sydney"); assert.equal(cell(103), "2000");
  const plain = await reportRow(incoming.generateIftiDraIncomingWorkbook, "IFTI-DRA IN", { id: "tx-omid", type: "sell_aud" });
  assert.equal(plain(66), "Yes"); assert.equal(plain(68), ""); assert.equal(plain(97), "Yes"); assert.equal(plain(99), "");
});

test("a customer who paid us before the match: we accepted their money, the Toman payer paid their recipient", async () => {
  const legs = [{ match_id: "m1", payer_request_id: "ali", payee_request_id: "sara", amount: "109200000" }, { match_id: "m1", payer_request_id: "ali", payee_request_id: null, amount: "242800000" }];
  const parties = await loadDirectSettlementParties(database({ ...tables, exchange_request_match_legs: legs,
    exchange_requests: tables.exchange_requests.map(row => row.id === "sara" ? { ...row, quote: { ...row.quote, recipient_amount: 109200000 } } : row) }), ids);
  assert.equal(parties.get("tx-sara").accepting, null); assert.equal(parties.get("tx-sara").acceptsAll, false);
  assert.equal(parties.get("tx-sara").distributing.name, "Ali Test"); assert.equal(parties.get("tx-sara").distributesAll, true);
  assert.equal(parties.get("tx-ali").accepting.name, "Reza Test"); assert.equal(parties.get("tx-ali").distributing, null); assert.equal(parties.get("tx-ali").distributesAll, false);
});

test("several people: the spreadsheet refuses the transaction and the data entry sheet names everyone", async () => {
  const mina = { id: "mina", direction: "irt", full_name: "Mina Test", irt_address: "5 Enghelab St", irt_city: "Shiraz", irt_state: "Fars", irt_postcode: "33333", irt_country: "Iran" };
  const parties = await loadDirectSettlementParties(database({ ...tables,
    recipients: [...tables.recipients, mina],
    exchange_requests: tables.exchange_requests.map(row => row.id === "omid" ? { ...row, quote: { ...row.quote, recipient_id: "mina", recipient_amount: 4000000 } } : row),
    exchange_request_match_members: [...tables.exchange_request_match_members, { match_id: "m1", request_id: "omid" }],
    exchange_request_match_legs: tables.exchange_request_match_legs.map(leg => leg.payee_request_id === null ? { ...leg, payee_request_id: "omid" } : leg).map(leg => ({ ...leg, currency: leg.payer_request_id === "ali" ? "IRT" : "AUD" })) }), ids);
  const ali = parties.get("tx-ali");
  assert.equal(ali.needsDataEntry, true); assert.equal(ali.acceptsAll, true);
  assert.equal(parties.get("tx-sara").needsDataEntry, false); assert.equal(parties.get("tx-omid").needsDataEntry, false);

  assert.equal(dataEntry.spreadsheetRefusal([{ id: "tx-sara", reference_code: "ZE1", direct_settlement: parties.get("tx-sara") }, { id: "tx-plain" }]), null);
  assert.match(dataEntry.spreadsheetRefusal([{ id: "tx-ali", reference_code: "ZE2", direct_settlement: ali }]), /^ZE2: more than one person/);

  const form = incoming.iftiDraIncomingForm({ ...base, id: "tx-ali", type: "sell_aud", direct_settlement: ali });
  const lines = dataEntry.dataEntryLines(form, ali);
  const accepting = lines.filter(line => line.section.startsWith("Person/organisation accepting the money or property"));
  assert.deepEqual(accepting.filter(line => line.field === "Full name").map(line => [line.section.split(" – ")[1], line.value]), [["person 1 of 2", "Reza Test"], ["person 2 of 2", "Mina Test"]]);
  assert.deepEqual(accepting.filter(line => line.field === "City/town/suburb").map(line => line.value), ["Tehran", "Shiraz"]);
  assert.deepEqual(accepting.filter(line => line.field.startsWith("Amount")).map(line => line.value), ["348,000,000 Toman", "4,000,000 Toman"]);
  assert.deepEqual(lines.filter(line => line.section.startsWith("Person/organisation distributing")).filter(line => line.field === "Full name").map(line => line.value), ["Sara Test"]);
  assert.equal(lines.find(line => line.field === "Is this person/organisation accepting the money or property?").value, "No");
  assert.ok(lines.every(line => line.value !== "" && line.section && line.field));

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await dataEntry.generateDataEntryWorkbook(form, ali));
  const sheet = workbook.getWorksheet("Data entry");
  assert.equal(sheet.rowCount, lines.length + 1); assert.equal(sheet.getCell("C1").value, "What to type");
});

test("two people with nothing on file still count as two", async () => {
  const legs = [{ match_id: "m1", payer_request_id: "ali", payee_request_id: "sara", amount: 1 }, { match_id: "m1", payer_request_id: "ali", payee_request_id: "omid", amount: 2 }];
  const parties = await loadDirectSettlementParties(database({ ...tables, exchange_request_match_legs: legs, exchange_requests: tables.exchange_requests.map(row => ({ ...row, quote: {} })) }), ids);
  assert.equal(parties.get("tx-ali").needsDataEntry, true); assert.equal(parties.get("tx-ali").accepting, null);
});

// Accounts and one trade per transaction, the way the live ledger records them.
const ledgerTables = {
  bank_accounts: [
    { id: "blu", account_name: "Blu B_PM", currency: "IRT" }, { id: "melli", account_name: "Melli B_NB", currency: "IRT" }, { id: "refah", account_name: "Refah B_ZA", currency: "IRT" },
    { id: "stg", account_name: "St. Business", currency: "AUD" }, { id: "transit", account_name: "Direct settlement (IRT)", currency: "IRT", direct_settlement: true },
  ],
  ledger: [
    { id: "l1", transaction_id: "tx-blu", type: "buy_aud", entry_type: "trade", payer_account_id: "blu", receiver_account_id: "stg" },
    { id: "l2", transaction_id: "tx-melli", type: "sell_aud", entry_type: "trade", payer_account_id: "stg", receiver_account_id: "melli" },
    { id: "l3", transaction_id: "tx-refah", type: "buy_aud", entry_type: "trade", payer_account_id: "refah", receiver_account_id: "stg" },
  ],
};

test("each report names the holder of the Iranian account that was used", async () => {
  const { holders, unknown } = await loadIranAccountHolders(database(ledgerTables), ["tx-blu", "tx-melli"]);
  assert.equal(unknown.size, 0);
  const out = await reportRow(outgoing.generateIftiDraOutgoingWorkbook, "IFTI-DRA OUT", { id: "tx-blu", type: "buy_aud", iran_account_holder: holders.get("tx-blu") });
  assert.deepEqual([87, 88, 89, 90, 91, 92].map(out), ["Pezhman Mahmoudi", "Unit W2608 108 Donnison St", "GOSFORD", "NSW", "2250", "AUSTRALIA"]);
  assert.equal(out(93), "Yes");
  const into = await reportRow(incoming.generateIftiDraIncomingWorkbook, "IFTI-DRA IN", { id: "tx-melli", type: "sell_aud", iran_account_holder: holders.get("tx-melli") });
  assert.match(into(49), /Nahid BabaeiLakeh$/); assert.equal(into(53), "Rasht"); assert.equal(into(56), "IRAN, ISLAMIC REPUBLICOF"); assert.equal(into(66), "Yes");
});

test("an account without a known holder, or no account at all, stops the export", async () => {
  const { holders, unknown } = await loadIranAccountHolders(database(ledgerTables), ["tx-blu", "tx-refah", "tx-none"]);
  assert.deepEqual([...holders.keys()], ["tx-blu"]);
  assert.equal(unknownHolderRefusal([{ id: "tx-blu", reference_code: "ZE1" }], unknown), null);
  assert.match(unknownHolderRefusal([{ id: "tx-blu", reference_code: "ZE1" }, { id: "tx-refah", reference_code: "ZE2" }, { id: "tx-none", reference_code: "ZE3" }], unknown),
    /^ZE2 \(Refah B_ZA\), ZE3 \(no Iranian account in the ledger\): /);
  const blank = await reportRow(outgoing.generateIftiDraOutgoingWorkbook, "IFTI-DRA OUT", { id: "tx-refah", type: "buy_aud" });
  assert.equal(blank(87), "");
});

test("matched requests name the holder of our account that took or paid the rest", async () => {
  const matched = {
    ...tables, bank_accounts: ledgerTables.bank_accounts,
    ledger: [
      { id: "t1", transaction_id: "tx-ali", type: "sell_aud", entry_type: "trade", payer_account_id: "stg", receiver_account_id: "transit" },
      { id: "t2", transaction_id: "tx-sara", type: "buy_aud", entry_type: "trade", payer_account_id: "transit", receiver_account_id: "stg" },
      { id: "s2", transaction_id: null, type: "buy_aud", entry_type: "transfer", payer_account_id: "melli", receiver_account_id: "transit" },
    ],
    exchange_request_match_legs: tables.exchange_request_match_legs.map(leg => leg.payee_request_id ? leg : { ...leg, currency: "IRT", received_account_id: "melli" }),
  };
  const pair = ["tx-ali", "tx-sara"];
  const first = await loadIranAccountHolders(database(matched), pair);
  assert.match(first.holders.get("tx-ali").name, /Nahid/); assert.equal(first.holders.get("tx-sara").name, "Pezhman Mahmoudi");
  const withRest = { ...matched, exchange_request_match_members: tables.exchange_request_match_members.map(row => row.request_id === "sara" ? { ...row, shortfall_ledger_id: "s2" } : row) };
  assert.match((await loadIranAccountHolders(database(withRest), pair)).holders.get("tx-sara").name, /Nahid/);
  await assert.rejects(loadIranAccountHolders(database(matched, { ledger: { code: "57014", message: "timeout" } }), pair), /timeout/);
});

test("a request in two matches is reported once: who got the customer's money from one, who paid the recipient from the other", async () => {
  // Ali's Toman paid Reza (match 1). Later Vahid's AUD paid part of Ali's recipient (match 2), and we paid Vahid's recipient.
  const two = {
    ...tables, bank_accounts: ledgerTables.bank_accounts,
    exchange_requests: [...tables.exchange_requests, { id: "vahid", transaction_id: "tx-vahid", user_id: "u-vahid", quote: { recipient_id: "reza", recipient_amount: 239200000, recipient_currency: "IRT" } }],
    profiles: [...tables.profiles, { id: "u-vahid", first_name: "Vahid", last_name: "Test", address: "5 King St", city: "Perth", state: "WA", postcode: "6000", country: "Australia" }],
    exchange_request_match_members: [...tables.exchange_request_match_members, { match_id: "m2", request_id: "vahid", shortfall_ledger_id: "s3" }, { match_id: "m2", request_id: "ali", shortfall_ledger_id: "s4" }],
    exchange_request_matches: [...tables.exchange_request_matches, { id: "m2", status: "settled" }],
    exchange_request_match_legs: [
      { match_id: "m1", payer_request_id: "ali", payee_request_id: "sara", currency: "IRT", amount: "348000000" },
      { match_id: "m1", payer_request_id: "ali", payee_request_id: null, currency: "IRT", amount: "4000000", received_account_id: "melli" },
      { match_id: "m2", payer_request_id: "vahid", payee_request_id: "ali", currency: "AUD", amount: "1300" },
    ],
    ledger: [
      { id: "t1", transaction_id: "tx-ali", type: "sell_aud", entry_type: "trade", payer_account_id: "stg", receiver_account_id: "transit" },
      { id: "t3", transaction_id: "tx-vahid", type: "buy_aud", entry_type: "trade", payer_account_id: "transit", receiver_account_id: "stg" },
      { id: "s3", transaction_id: null, type: "buy_aud", entry_type: "transfer", payer_account_id: "melli", receiver_account_id: "transit" },
      { id: "s4", transaction_id: null, type: "sell_aud", entry_type: "transfer", payer_account_id: "stg", receiver_account_id: "transit" },
    ],
  };
  const transactions = ["tx-ali", "tx-sara", "tx-vahid"];
  const parties = await loadDirectSettlementParties(database(two), transactions);
  const [ali, vahid] = [parties.get("tx-ali"), parties.get("tx-vahid")];
  assert.equal(ali.accepting.name, "Reza Test"); assert.equal(ali.acceptsAll, false);
  assert.equal(ali.distributing.name, "Vahid Test"); assert.equal(ali.distributesAll, false, "we paid the last 700 AUD");
  assert.equal(ali.needsDataEntry, false);
  assert.equal(vahid.accepting.name, "Neda Test"); assert.equal(vahid.acceptsAll, true);
  assert.equal(vahid.distributing, null); assert.equal(vahid.distributesAll, false);
  const { holders, unknown } = await loadIranAccountHolders(database(two), ["tx-ali", "tx-vahid"]);
  assert.equal(unknown.size, 0);
  assert.match(holders.get("tx-ali").name, /Nahid/); assert.match(holders.get("tx-vahid").name, /Nahid/);

  // When the second match is released, only the first one is reported.
  const released = await loadDirectSettlementParties(database({ ...two, exchange_request_matches: [two.exchange_request_matches[0], { id: "m2", status: "released" }] }), transactions);
  assert.equal(released.get("tx-ali").distributing, null); assert.equal(released.has("tx-vahid"), false);
});
