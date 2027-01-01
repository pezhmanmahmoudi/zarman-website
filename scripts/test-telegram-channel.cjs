/* eslint-disable @typescript-eslint/no-require-imports */
// The Telegram channel's automatic posts (lib/telegram-channel): what goes out and when, run
// against an in-memory stand-in for the database and Telegram. Nothing here reaches the channel.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");
const vm = require("node:vm");

function compile(file, imports = {}) {
  const source = ts.transpileModule(readFileSync(resolve(__dirname, "..", file), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const output = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`)(id => id in imports ? imports[id] : require(id), output, output.exports);
  return output.exports;
}

const images = compile("lib/telegram-channel/images.ts");
const rules = compile("lib/telegram-channel/rules.ts");
const run = compile("lib/telegram-channel/run.ts", { "./rules": rules });
const captions = compile("lib/telegram-channel/captions.ts", { "./images": images });
const { ratesNotice } = compile("lib/telegram-channel/messages.ts");

const day = { ir_au: { rate: 195000, previous: 196000, open: true }, au_ir: { rate: 190000, previous: 192000, open: false }, last: { ir_au: 196000, au_ir: 192000 } };
const withRates = (ir_au, au_ir, extra = {}) => ({ ...day, ir_au: { ...day.ir_au, rate: ir_au, ...extra.ir_au }, au_ir: { ...day.au_ir, rate: au_ir, ...extra.au_ir } });
const NOON = "2027-01-01T01:00:00Z", EARLY = "2026-12-31T20:30:00Z", NINE = "2026-12-31T22:00:00Z"; // 12:00, 7:30 and 9:00 on 1 Jan in Sydney

function world({ at = NOON, settings = {}, rates = day, canPost = true } = {}) {
  const w = { at, rates, rows: [], sent: [], settings: { installed: true, sticker_enabled: true, rates_enabled: true, ...settings }, canPost, fail: null, next: 100 };
  const daily = (date, kind) => w.rows.find(row => row.post_date === date && row.kind === kind);
  const send = (kind, what) => { if (w.fail) { const error = w.fail; w.fail = null; throw error; } w.sent.push([kind, what]); w.onSend?.(); return ++w.next; };
  w.deps = {
    now: () => new Date(w.at), canPost: () => w.canPost, settings: async () => w.settings, rates: async () => w.rates,
    find: async (date, kind) => structuredClone(daily(date, kind) ?? null),
    specials: async date => w.rows.filter(row => row.post_date === date && row.kind === "special"),
    claim: async (date, kind, payload) => {
      let row = kind === "special" ? undefined : daily(date, kind);
      if (row && row.status !== "pending") return null;
      if (!row) w.rows.push(row = { id: `p${w.rows.length + 1}`, post_date: date, kind, message_id: null });
      return structuredClone(Object.assign(row, { status: "sending", payload }));
    },
    park: async (date, kind, payload) => {
      const row = daily(date, kind);
      if (!row) w.rows.push({ id: `p${w.rows.length + 1}`, post_date: date, kind, status: "pending", message_id: null, payload });
      else if (row.status === "pending") row.payload = payload;
    },
    update: async (id, patch) => { Object.assign(w.rows.find(row => row.id === id), structuredClone(patch)); },
    sticker: async date => { if (w.noSticker) throw new Error(`No sticker has been made for ${date}.`); return Buffer.from(date); },
    sendSticker: async file => send("sticker", String(file)),
    sendRates: async value => send("rate", rules.ratesKey(value)),
    editRates: async (id, value) => { send("edit", `${id}:${rules.ratesKey(value)}`); },
    sendSpecial: async value => send("special", `${value.direction}:${value.rate}`),
  };
  return w;
}

test("the first save posts the rates, later saves edit the same post, the same rates do nothing", async () => {
  const w = world();
  assert.equal((await run.syncRates(w.deps)).outcome, "sent");
  assert.equal((await run.syncRates(w.deps)).outcome, "unchanged");
  w.rates = withRates(194500, 190000);
  assert.equal((await run.syncRates(w.deps)).outcome, "updated");
  assert.deepEqual(w.sent, [["rate", "195000/on/190000/off"], ["edit", "101:194500/on/190000/off"]]);
  assert.equal(w.rows.length, 1);
});

test("a save before 9 waits for the sticker; at 9 both go out, the sticker first and each once", async () => {
  const w = world({ at: EARLY });
  assert.equal((await run.syncRates(w.deps)).outcome, "waiting");
  assert.deepEqual(w.sent, []);
  w.at = NINE;
  await run.morningRun(w.deps);
  assert.deepEqual(w.sent.map(([kind]) => kind), ["sticker", "rate"]);
  const again = await run.morningRun(w.deps);
  assert.deepEqual([again.sticker.outcome, again.rates.outcome, w.sent.length], ["unchanged", "unchanged", 2]);
});

test("the morning call never posts rates that nobody saved while the switch was on", async () => {
  const w = world({ at: NINE });
  const { rates } = await run.morningRun(w.deps);
  assert.equal(rates.outcome, "no_rate");
  assert.deepEqual(w.sent.map(([kind]) => kind), ["sticker"]);
});

test("the sticker keeps to the morning in Sydney, in summer and winter time", async () => {
  const outcome = async at => (await run.postSticker(world({ at }).deps)).outcome;
  assert.equal(await outcome("2026-12-31T21:59:00Z"), "too_early"); // 8:59, daylight saving
  assert.equal(await outcome("2026-12-31T22:00:00Z"), "sent");
  assert.equal(await outcome("2026-12-31T23:30:00Z"), "sent"); // the back-up call, if the first one never came
  assert.equal(await outcome("2027-01-01T01:00:00Z"), "too_late");
  assert.equal(await outcome("2027-06-30T22:00:00Z"), "too_early"); // 8:00, standard time
  assert.equal(await outcome("2027-06-30T23:00:00Z"), "sent");
  const w = world({ at: "2027-06-30T23:00:00Z" });
  await run.postSticker(w.deps);
  assert.deepEqual(w.sent, [["sticker", "2027-07-01"]]);
});

test("switched off, on a test copy or without today's rates, nothing is posted", async () => {
  for (const [options, outcome] of [[{ settings: { rates_enabled: false } }, "off"], [{ canPost: false }, "wrong_site"], [{ rates: null }, "no_rate"]]) {
    const w = world(options);
    assert.equal((await run.syncRates(w.deps)).outcome, outcome);
    assert.deepEqual(w.sent, []);
  }
  assert.equal((await run.postSticker(world({ at: NINE, settings: { sticker_enabled: false } }).deps)).outcome, "off");
  const w = world({ at: NINE, canPost: false });
  assert.deepEqual([(await run.postSticker(w.deps, { force: true })).outcome, w.sent.length], ["wrong_site", 0]);
});

test("an unusual price waits, and an approval covers only the numbers that were seen", async () => {
  const w = world({ rates: withRates(19500, 19000) });
  const held = await run.syncRates(w.deps);
  assert.equal(held.outcome, "held");
  assert.match(held.detail, /90\.\d% from the last one/);
  w.rates = withRates(208000, 190000); // +6.1%
  assert.equal((await run.syncRates(w.deps, { force: true, approvedKey: "19500/on/19000/off" })).outcome, "held");
  assert.deepEqual(w.sent, []);
  assert.equal((await run.syncRates(w.deps, { force: true, approvedKey: "208000/on/190000/off" })).outcome, "sent");
  // The same guard on a post that is already out: the channel keeps the earlier numbers.
  w.rates = withRates(228000, 190000);
  assert.equal((await run.syncRates(w.deps)).outcome, "held");
  assert.equal(w.rows[0].status, "sent");
  w.rates = withRates(208000, 190000);
  // Back to the approved numbers, which the channel still shows: nothing to do, and nothing left waiting.
  assert.equal((await run.syncRates(w.deps)).outcome, "unchanged");
  assert.equal(w.rows[0].payload.hold, undefined);
});

test("the largest real move of late 2026 passes, swapped rates do not", () => {
  assert.equal(rules.rateWarning({ ...withRates(197000, 186000), last: { ir_au: 189000, au_ir: 182000 } }), null);
  assert.match(rules.rateWarning({ ...withRates(190000, 195000), last: null }), /not higher than the buy rate/);
});

test("with both directions closed nothing goes out until one opens, and a live post says so", async () => {
  const closed = withRates(195000, 190000, { ir_au: { open: false } });
  const w = world({ rates: closed });
  assert.equal((await run.syncRates(w.deps)).outcome, "closed");
  w.rates = day;
  assert.equal((await run.syncRates(w.deps, { onlyStarted: true })).outcome, "sent");
  w.rates = closed;
  assert.equal((await run.syncRates(w.deps, { onlyStarted: true })).outcome, "updated");
  // Switching a direction never starts a post on a day without a save.
  const idle = world();
  await run.syncRates(idle.deps, { onlyStarted: true });
  assert.deepEqual(idle.sent, []);
});

test("a refusal can be tried again; an unclear answer is never sent twice by itself", async () => {
  const w = world();
  w.fail = new run.NotSent("Bad Request");
  assert.equal((await run.syncRates(w.deps)).outcome, "failed");
  assert.equal((await run.syncRates(w.deps)).outcome, "sent");
  const lost = world();
  lost.fail = new Error("timeout");
  assert.equal((await run.syncRates(lost.deps)).outcome, "unconfirmed");
  lost.rates = withRates(194000, 190000);
  assert.equal((await run.syncRates(lost.deps)).outcome, "unconfirmed");
  assert.deepEqual(lost.sent, []);
});

test("a failed edit keeps the old numbers on record, so the next save tries again", async () => {
  const w = world();
  await run.syncRates(w.deps);
  w.rates = withRates(194000, 190000);
  w.fail = new Error("timeout");
  assert.equal((await run.syncRates(w.deps)).outcome, "failed");
  assert.equal(w.rows[0].payload.key, "195000/on/190000/off");
  assert.equal((await run.syncRates(w.deps)).outcome, "updated");
  assert.equal(w.rows[0].payload.error, undefined);
});

test("a save that lands while the first post is being sent still reaches the channel", async () => {
  const w = world();
  w.onSend = () => { w.rates = withRates(194000, 190000); w.onSend = null; };
  assert.equal((await run.syncRates(w.deps)).outcome, "updated");
  assert.deepEqual(w.sent.map(([kind]) => kind), ["rate", "edit"]);
});

test("a missing sticker file does not hold up the rates, and is tried again", async () => {
  const w = world({ at: EARLY });
  await run.syncRates(w.deps);
  Object.assign(w, { at: NINE, noSticker: true });
  const first = await run.morningRun(w.deps);
  assert.deepEqual([first.sticker.outcome, first.rates.outcome], ["failed", "sent"]);
  w.noSticker = false;
  assert.equal((await run.postSticker(w.deps)).outcome, "sent");
});

test("a special rate must beat the day's rate on an open direction, and goes out once", async () => {
  const w = world();
  const detail = async (direction, rate) => (await run.postSpecial(w.deps, direction, rate)).detail;
  assert.match(await detail("ir_au", 195000), /must be lower/);
  assert.match(await detail("ir_au", 19350), /more than 6% away/);
  assert.match(await detail("ir_au", 193500.5), /Enter the special rate/);
  assert.match(await detail("au_ir", 191500), /switched off/);
  w.rates = withRates(195000, 190000, { au_ir: { open: true } });
  assert.match(await detail("au_ir", 189000), /must be higher/);
  assert.equal((await run.postSpecial(w.deps, "ir_au", 193500)).outcome, "sent");
  assert.match(await detail("ir_au", 193500), /already announced/);
  assert.deepEqual(w.sent, [["special", "ir_au:193500"]]);
});

test("numbers keep their digit order in the drawn images", async () => {
  // Every glyph answers with its own character, and the whole line is laid out right to left as the real font does.
  const font = { layout: (text, _f, _s, _l, direction) => ({ glyphs: direction === "rtl" ? [...text].reverse() : [...text], positions: [...text].map(() => ({ xAdvance: 1, xOffset: 0, yOffset: 0 })) }) };
  const drawn = text => images.visualGlyphs(font, text).map(({ glyph }) => glyph).join("");
  assert.equal(drawn("۱۹۵٬۰۰۰"), "۱۹۵٬۰۰۰");
  // Seen from the left: the words first (in reading order from the right), the number last.
  assert.equal(drawn("۱٬۵۰۰ تومان"), "ناموت ۱٬۵۰۰");
});

test("the real fonts and backgrounds give 1280 px pictures for every state", async () => {
  const sharp = require("sharp");
  const open = withRates(195000, 190000, { ir_au: { previous: null }, au_ir: { open: true, previous: 190000 } });
  for (const picture of [images.renderRateImage(day), images.renderRateImage(open), images.renderSpecialImage({ direction: "ir_au", rate: 193500, daily: 195000 })]) {
    const { width, height, format } = await sharp(await picture).metadata();
    assert.deepEqual([width, height, format], [1280, 1280, "png"]);
  }
});

test("yesterday's comparison tells the customer's side of it", () => {
  const note = (direction, rate, previous) => images.changeNote(direction, { rate, previous, open: true });
  assert.deepEqual([note("ir_au", 195000, 196000).text, note("ir_au", 195000, 196000).good], ["۱٬۰۰۰ تومان ارزان‌تر از دیروز", true]);
  assert.equal(note("ir_au", 197000, 196000).good, false);
  assert.deepEqual([note("au_ir", 191000, 190000).text, note("au_ir", 191000, 190000).good], ["۱٬۰۰۰ تومان بیشتر از دیروز", true]);
  assert.equal(note("au_ir", 190000, 190000).text, "بدون تغییر نسبت به دیروز");
  assert.equal(note("au_ir", 190000, null), null);
});

test("captions carry the open direction first, no hashtags, and fit Telegram's limit", () => {
  const rate = captions.rateCaption(withRates(195000, 190000, { ir_au: { open: false }, au_ir: { open: true } }));
  assert.ok(rate.indexOf("استرالیا به ایران") < rate.indexOf("ایران به استرالیا: موقتاً"));
  assert.match(rate, /<b>۱۹۰٬۰۰۰ تومان<\/b>/);
  const special = captions.specialCaption({ direction: "ir_au", rate: 193500, daily: 195000 });
  assert.match(special, /<b>۱۹۳٬۵۰۰ تومان<\/b>/);
  for (const text of [rate, special]) { assert.ok(text.length < 1024); assert.doesNotMatch(text, /#/); }
});

test("the person who saves is told what happened, and only when there is something to tell", () => {
  assert.equal(ratesNotice({ outcome: "off" }), null);
  assert.equal(ratesNotice({ outcome: "unchanged" }), null);
  assert.equal(ratesNotice({ outcome: "sent" }).tone, "success");
  assert.match(ratesNotice({ outcome: "held", detail: "The sell rate moved 90%." }).text, /Not posted in Telegram yet\. The sell rate moved 90%\./);
  assert.equal(ratesNotice(null).tone, "warning");
});
