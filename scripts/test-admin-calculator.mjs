import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const source = ts.transpileModule(read("lib/calculator.ts"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const calc = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

/** Presses keys written with spaces: "12 + 3 =" (digits are pressed one by one). */
const press = (keys, state = calc.EMPTY_CALCULATOR) => keys.split(" ").filter(Boolean)
  .flatMap(key => /^[\d.]+$/.test(key) && key !== "000" ? [...key] : [key])
  .reduce((current, key) => calc.pressCalculator(current, key), state);
const value = keys => calc.calculatorValue(press(keys));

test("adds, subtracts, multiplies and divides, with × and ÷ first", () => {
  assert.equal(value("100650000 + 100280000"), 200930000);
  assert.equal(value("300000000 - 201480000 ="), 98520000);
  assert.equal(value("2 + 3 * 4"), 14);
  assert.equal(value("100 - 20 / 4 - 5"), 90);
  assert.equal(value("- 5 + 8"), 3);
  assert.equal(value("6 * - 2"), -12);
});
test("money stays exact", () => {
  assert.equal(value("0.1 + 0.2"), 0.3);
  assert.equal(value("1588.14 - 1588.1"), 0.04);
  assert.equal(calc.plainNumber(calc.calculatorValue(press("300000000 / 188900"))), "1588.14187401");
  assert.equal(calc.plainNumber(-0), "0");
});
test("percent works as on a pocket calculator", () => {
  assert.equal(value("200 + 10 %"), 220);
  assert.equal(value("200 - 10 %"), 180);
  assert.equal(value("200 * 10 %"), 20);
  assert.equal(value("50 %"), 0.5);
});
test("shows a running total and ignores an unfinished end", () => {
  assert.equal(value("50 + 25 +"), 75);
  assert.equal(value(""), null);
  assert.equal(calc.calculatorExpression(press("1234567.50 - 2000 +")), "1,234,567.50 − 2,000 +");
  assert.ok(Number.isNaN(value("5 / 0")));
  assert.match(calc.formatCalculatorNumber(NaN), /divide by zero/);
});
test("goes on from a result, or starts again with a digit", () => {
  const done = press("7 + 8 =");
  assert.equal(calc.calculatorValue(press("+ 5", done)), 20);
  assert.equal(calc.calculatorValue(press("9", done)), 9);
  assert.equal(calc.calculatorExpression(press("back", done)), "7 + 8");
  assert.deepEqual(press("=", done), done);
  assert.deepEqual(press("clear", done), calc.EMPTY_CALCULATOR);
});
test("typing mistakes are repaired, not kept", () => {
  assert.equal(value("5 + * 3"), 15);
  assert.equal(calc.calculatorExpression(press("007")), "7");
  assert.equal(calc.calculatorExpression(press("1.2.5")), "1.25");
  assert.equal(calc.calculatorExpression(press("5 000 000")), "5,000,000");
  assert.equal(calc.calculatorExpression(press("000")), "0");
  assert.equal(calc.calculatorExpression(press("12 + back back")), "1");
  assert.equal(calc.calculatorExpression(press("1234567890123456789")), "123,456,789,012,345");
});
test("reads a copied amount in either language and refuses other text", () => {
  assert.equal(calc.numberFromText("201,480,000 Toman"), "201480000");
  assert.equal(calc.numberFromText("۹۸٬۵۲۰٬۰۰۰ تومان"), "98520000");
  assert.equal(calc.numberFromText(" A$1,588.14 "), "1588.14");
  assert.equal(calc.numberFromText("AUD 1,588.14"), "1588.14");
  assert.equal(calc.numberFromText("-250"), "-250");
  for (const text of ["", "ZE20757", "12/05/2026", "IR12 0170 x", "1.2.3", "hello", "6037 9911 2233 4455"]) assert.equal(calc.numberFromText(text), null, text);
  const first = calc.insertNumber(calc.EMPTY_CALCULATOR, "300");
  assert.equal(calc.calculatorValue(calc.insertNumber(press("-", first), "120")), 180);
  assert.equal(calc.calculatorExpression(calc.insertNumber(press("5 + 7"), "9")), "5 + 9");
});

test("a customer's mobile number is shown and copied in the international form", async () => {
  const code = ts.transpileModule(read("lib/requests/customer-phone.ts"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const { customerPhone } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
  for (const saved of ["+61412345678", "+610412345678", "0412345678", "+61 412 345 678", "0061412345678"]) assert.deepEqual(customerPhone(saved), { shown: "+61 412 345 678", copied: "+61412345678" }, saved);
  for (const saved of ["+989123456789", "+9809123456789", "09123456789", "00989123456789", "۰۹۱۲۳۴۵۶۷۸۹"]) assert.deepEqual(customerPhone(saved), { shown: "+98 912 345 6789", copied: "+989123456789" }, saved);
  assert.deepEqual(customerPhone(" +86 13812345678 "), { shown: "+86 13812345678", copied: "+86 13812345678" }, "other countries stay as saved");
  assert.equal(customerPhone(""), null); assert.equal(customerPhone(null), null);
});

test("the calculator sits in the top bar of both transaction pages and stays below dialogs", () => {
  for (const page of ["app/(panel)/admin/(protected)/transactions/requests/[id]/page.tsx", "components/admin/transactions/TransactionsManager.tsx"]) {
    assert.match(read(page), /className=\{shellStyles\.pageTitle\}>[^<]*<\/span>\s*<AdminCalculator \/>/, page);
  }
  const css = read("styles/admin/AdminCalculator.module.css");
  assert.equal(css.match(/z-index: (\d+)/)[1], "40");
  assert.match(css, /safe-area-inset-bottom/);
  const component = read("components/admin/ui/AdminCalculator.tsx");
  assert.doesNotMatch(component, /addEventListener\("keydown"/, "typing in a page field must never reach the calculator");
});
test("Persian names in the admin panel use the brand font, Latin text keeps Inter", () => {
  assert.match(read("styles/admin/AdminTheme.module.css"), /--font-en-stack: 'IRANSansX Persian', var\(--font-en, 'Inter'\)/);
  const faces = read("app/globals.css").match(/@font-face \{\s*font-family: "IRANSansX Persian";[\s\S]*?\}/g);
  assert.equal(faces.length, 3);
  for (const face of faces) assert.match(face, /unicode-range: U\+0600-06FF/);
});
