/* eslint-disable @typescript-eslint/no-require-imports */
// Special rates on the website: when one counts, how it gets there and how it ends. The database
// is an in-memory stand-in; the real migration (87) runs in an isolated PostgreSQL runtime.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");
const vm = require("node:vm");

const file = path => readFileSync(resolve(__dirname, "..", path), "utf8");
function compile(path, imports = {}) {
  const source = ts.transpileModule(file(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const output = { exports: {} };
  const load = id => { if (id in imports) return imports[id]; if (/^[.@]\//.test(id)) return {}; return require(id); };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`)(load, output, output.exports);
  return output.exports;
}

const specialRate = compile("lib/special-rate.ts", { "@/lib/numbers": compile("lib/numbers.ts") });
const rules = compile("lib/social-posts/rules.ts");
const { activeSpecial, activeSpecials, beatsOwnRate, specialSaving } = specialRate;

test("a special rate counts only while it is better than the day's rate and the direction is open", () => {
  for (const [direction, stored, daily, open, expected] of [
    ["buy_aud", 193500, 195000, true, 193500], ["buy_aud", "193500", 195000, undefined, 193500], ["buy_aud", 195000, 195000, true, null], ["buy_aud", 196000, 195000, true, null],
    ["sell_aud", 191500, 190000, true, 191500], ["sell_aud", 190000, 190000, true, null], ["sell_aud", 189000, 190000, true, null],
    ["buy_aud", 193500, 195000, false, null], ["buy_aud", 193500, null, true, null], ["buy_aud", null, 195000, true, null], ["buy_aud", undefined, 195000, true, null], ["buy_aud", -1, 195000, true, null], ["buy_aud", "x", 195000, true, null],
  ]) assert.equal(activeSpecial(direction, stored, daily, open), expected, JSON.stringify([direction, stored, daily, open]));
  const rates = { sellAUD: 195000, buyAUD: 190000, lastUpdated: null, specialSellAUD: 193500, specialBuyAUD: 191500 };
  assert.deepEqual({ ...activeSpecials(rates, null) }, { buy_aud: 193500, sell_aud: 191500 });
  assert.deepEqual({ ...activeSpecials(rates, { buy_aud: { active: true }, sell_aud: { active: false } }) }, { buy_aud: 193500, sell_aud: null });
  assert.deepEqual([beatsOwnRate("buy_aud", 193500, 194000), beatsOwnRate("buy_aud", 193500, 193500), beatsOwnRate("sell_aud", 191500, 191000), beatsOwnRate("sell_aud", null, 1)], [true, false, true, false]);
  assert.equal(specialSaving(193500, 195000, "fa"), "۱٬۵۰۰ تومان ارزان‌تر");
  assert.equal(specialSaving(191500, 190000, "fa"), "۱٬۵۰۰ تومان بیشتر");
  assert.equal(specialSaving(193500, 195000, "en"), "1,500 Toman less");
});

/** lib/social-posts/store.ts on a pretend rates_history whose last row is `row`. */
function website(row) {
  const w = { row, updates: [], expired: [] };
  const from = table => {
    assert.equal(table, "rates_history");
    const query = { then: done => { if (w.patch) { Object.assign(w.row, w.patch); w.updates.push(w.patch); w.patch = null; } return Promise.resolve({ error: null }).then(done); } };
    for (const name of ["select", "order", "limit"]) query[name] = () => query;
    query.eq = (field, value) => { assert.deepEqual([field, value], ["id", w.row.id]); return query; };
    query.update = patch => { w.patch = patch; return query; };
    query.maybeSingle = async () => ({ data: w.row && { ...w.row }, error: null });
    return query;
  };
  w.store = compile("lib/social-posts/store.ts", {
    "server-only": {}, "next/cache": { revalidateTag: (...args) => w.expired.push(args) }, "@supabase/supabase-js": { createClient: () => ({ from }) },
    "@/lib/special-rate": specialRate, "./rules": rules,
  });
  return w;
}
const today = { id: 7, sell_aud: 195000, buy_aud: 190000, special_sell_aud: null, special_buy_aud: null };
async function live(run) {
  const before = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = "production";
  try { await run(); } finally { if (before === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = before; }
}

test("it goes on the day's own row and every page hears about it at once; taking it off leaves the day's rates", () => live(async () => {
  const w = website({ ...today });
  await w.store.setSiteSpecial("ir_au", 193500);
  assert.deepEqual({ ...await w.store.siteSpecials() }, { installed: true, ir_au: 193500, au_ir: null });
  await w.store.setSiteSpecial("au_ir", 191500);
  await w.store.setSiteSpecial("ir_au", null);
  assert.deepEqual({ ...await w.store.siteSpecials() }, { installed: true, ir_au: null, au_ir: 191500 });
  assert.deepEqual([w.row.sell_aud, w.row.buy_aud], [195000, 190000]);
  assert.deepEqual(w.expired.map(([tag]) => tag), Array(3).fill("rates-snapshot-v1"));
  w.row = { ...today, id: 8 }; // the next day's rates are saved
  assert.deepEqual({ ...await w.store.siteSpecials() }, { installed: true, ir_au: null, au_ir: null });
}));

test("without the database update, or on a test copy, nothing changes and the reason is said", async () => {
  await live(async () => {
    const w = website({ id: 7, sell_aud: 195000, buy_aud: 190000 });
    assert.deepEqual({ ...await w.store.siteSpecials() }, { installed: false, ir_au: null, au_ir: null });
    await assert.rejects(() => w.store.setSiteSpecial("ir_au", 193500), /migration 87/);
    assert.deepEqual(w.updates, []);
  });
  const copy = website({ ...today });
  await assert.rejects(() => copy.store.setSiteSpecial("ir_au", 193500), /Only the live site/);
  assert.deepEqual(copy.updates, []);
});

const rates = { ir_au: { rate: 195000, open: true }, au_ir: { rate: 190000, open: false }, last: {} };
/** The admin actions, with the website and the networks written to one list in the order they are reached. */
function panel({ settings = { stories_enabled: true }, site = { ir_au: null, au_ir: null }, posts = [], day = rates, broken } = {}) {
  const p = { steps: [], admin: true };
  const db = () => ({ from: () => {
    const query = { then: done => Promise.resolve({ data: posts, error: null }).then(done), insert: async () => ({ error: null }) };
    for (const name of ["select", "in", "eq"]) query[name] = () => query;
    return query;
  } });
  p.actions = compile("app/actions/social-posts.actions.ts", {
    sharp: {}, "@/app/actions/admin.actions": { requireAdmin: async () => { if (!p.admin) throw new Error("Administrator required"); return { id: "a" }; } },
    "@/lib/social-posts/rules": rules,
    "@/lib/social-posts/run": { postSpecial: async ({ place }, direction, rate) => { p.steps.push(`${place} ${direction} ${rate}`); return { outcome: "sent" }; } },
    "@/lib/social-posts/store": {
      canPostFromHere: () => true, channelDb: db, dayRates: async () => day, postSettings: async () => settings, siteSpecials: async () => site,
      channelDeps: place => ({ place, update: async (id, { status }) => p.steps.push(`${status} ${id}`) }), removePost: async place => p.steps.push(`delete ${place}`),
      setSiteSpecial: async (direction, rate) => { if (broken) throw new Error(broken); p.steps.push(`site ${direction} ${rate}`); },
    },
  });
  return p;
}

test("announcing one changes the website before anything is posted, and a refusal posts nothing", async () => {
  const p = panel();
  await p.actions.announceSpecial("ir_au", 193500);
  assert.equal(p.steps[0], "site ir_au 193500");
  assert.deepEqual(p.steps.slice(1).sort(), ["facebook ir_au 193500", "instagram ir_au 193500", "telegram ir_au 193500"]);
  const quiet = panel({ settings: { stories_enabled: false } });
  await quiet.actions.announceSpecial("ir_au", 193500);
  assert.deepEqual(quiet.steps, ["site ir_au 193500", "telegram ir_au 193500"]);
  for (const [options, direction, rate, reason] of [[{}, "ir_au", 196000, /lower/], [{}, "au_ir", 191500, /switched off/], [{}, "ir_au", 19350, /Check the number/], [{ day: null }, "ir_au", 193500, /Save today's rates first/], [{ broken: "migration 87" }, "ir_au", 193500, /migration 87/]]) {
    const refused = panel(options);
    assert.match((await refused.actions.announceSpecial(direction, rate)).error, reason);
    assert.deepEqual(refused.steps, []);
  }
  p.admin = false; p.steps.length = 0;
  await assert.rejects(() => p.actions.announceSpecial("ir_au", 193500)); await assert.rejects(() => p.actions.endSiteSpecial("ir_au"));
  assert.deepEqual(p.steps, []);
});

test("ending it with its posts takes it off the website first, but never a newer special rate; it can also end there alone", async () => {
  const post = { id: "1", place: "telegram", message_id: "9", created_at: new Date().toISOString(), payload: { special: { direction: "ir_au", rate: 193500, daily: 195000 } } };
  const p = panel({ posts: [post], site: { ir_au: 193500, au_ir: null } });
  assert.deepEqual({ ...await p.actions.removeSpecial(["1"], true) }, {});
  assert.deepEqual(p.steps, ["site ir_au null", "delete telegram", "removed 1"]);
  // Old posts about the same number: cleaning them up leaves today's special rate alone.
  const old = panel({ posts: [post], site: { ir_au: 193500, au_ir: null } });
  await old.actions.removeSpecial(["1"]);
  assert.deepEqual(old.steps, ["delete telegram", "removed 1"]);
  const newer = panel({ posts: [post], site: { ir_au: 193000, au_ir: null } });
  await newer.actions.removeSpecial(["1"], true);
  assert.deepEqual(newer.steps, ["delete telegram", "removed 1"]);
  const alone = panel();
  await alone.actions.endSiteSpecial("ir_au");
  assert.deepEqual(alone.steps, ["site ir_au null"]);
});

test("one that a network refused or never confirmed can be sent again there, while it still counts and after the wait", async () => {
  const row = { id: "1", place: "telegram", status: "sending", updated_at: new Date(Date.now() - 3 * 60_000).toISOString(), payload: { special: { direction: "ir_au", rate: 193500, daily: 195000 }, error: "timeout" } };
  const on = { ir_au: 193500, au_ir: null };
  const p = panel({ posts: [row], site: on });
  assert.deepEqual((await p.actions.resendSpecial(["1"])).map(({ place, outcome }) => [place, outcome]), [["telegram", "sent"]]);
  assert.deepEqual(p.steps, ["pending 1", "telegram ir_au 193500"]);
  // One that was refused is certainly not there: no wait.
  const refusedRow = panel({ posts: [{ ...row, status: "pending", updated_at: new Date().toISOString() }], site: on });
  await refusedRow.actions.resendSpecial(["1"]);
  assert.deepEqual(refusedRow.steps, ["telegram ir_au 193500"]);
  for (const [options, reason] of [[{ posts: [], site: on }, /Nothing is waiting/], [{ posts: [{ ...row, updated_at: new Date().toISOString() }], site: on }, /two minutes/], [{ posts: [row], site: { ir_au: null, au_ir: null } }, /has ended/]]) {
    const refused = panel(options);
    assert.match((await refused.actions.resendSpecial(["1"])).error, reason);
    assert.deepEqual(refused.steps, []);
  }
});

test("the database update adds only the two empty columns, can run twice and can be undone", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const db = await PGlite.create();
  try {
    await db.exec("CREATE TABLE rates_history (id bigserial PRIMARY KEY, date date UNIQUE, sell_aud bigint, buy_aud bigint); INSERT INTO rates_history (date, sell_aud, buy_aud) VALUES ('2027-01-01', 195000, 190000);");
    const before = (await db.query("SELECT * FROM rates_history")).rows[0];
    const migration = file("supabase/migrations/20270101_87_special_rate_on_site.APPLY_MANUALLY.sql");
    await db.exec(migration); await db.exec(migration);
    assert.deepEqual((await db.query("SELECT * FROM rates_history")).rows, [{ ...before, special_sell_aud: null, special_buy_aud: null }]);
    await db.exec("UPDATE rates_history SET special_sell_aud = 193500");
    await assert.rejects(() => db.exec("UPDATE rates_history SET special_buy_aud = 0"), { code: "23514" });
    // The admin saves the same day's rates again: the special rate stays. The next day starts without one.
    for (const [date, sell] of [["2027-01-01", 195500], ["2027-01-02", 196000]]) await db.query("INSERT INTO rates_history (date, sell_aud, buy_aud) VALUES ($1, $2, 190000) ON CONFLICT (date) DO UPDATE SET sell_aud = excluded.sell_aud", [date, sell]);
    assert.deepEqual((await db.query("SELECT sell_aud, special_sell_aud FROM rates_history ORDER BY date")).rows, [{ sell_aud: 195500, special_sell_aud: 193500 }, { sell_aud: 196000, special_sell_aud: null }]);
    await db.exec(file("supabase/rollbacks/20270101_87_special_rate_on_site.ROLLBACK.sql"));
    assert.deepEqual((await db.query("SELECT * FROM rates_history WHERE date = '2027-01-01'")).rows, [{ ...before, sell_aud: 195500 }]);
  } finally { await db.close(); }
});
