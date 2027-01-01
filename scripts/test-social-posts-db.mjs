// The social posts tables (migration 85): the real migration in an isolated PostgreSQL
// runtime. Its second half, the morning schedule, needs extensions this runtime does not have.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = readFileSync(new URL("../supabase/migrations/20270101_85_social_posts.APPLY_MANUALLY.sql", import.meta.url), "utf8");
const [tables, schedule] = migration.split("-- The morning call");
let db;
before(async () => {
  db = await PGlite.create();
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;");
  await db.exec(tables);
  await db.exec(tables); // running it again changes nothing
});
after(() => db?.close());
const add = (kind, date = "2027-01-02", place = "telegram") => db.query("INSERT INTO channel_posts (post_date, place, kind, status) VALUES ($1, $2, $3, 'sending')", [date, place, kind]);

test("installing it turns nothing on", async () => {
  const { rows } = await db.query("SELECT sticker_enabled, rates_enabled, stories_enabled FROM channel_settings");
  assert.deepEqual(rows, [{ sticker_enabled: false, rates_enabled: false, stories_enabled: false }]);
});

test("a day has one sticker and one rate post in each place, and any number of special rates", async () => {
  for (const kind of ["sticker", "rate"]) {
    await add(kind);
    await assert.rejects(() => add(kind), { code: "23505" });
    await add(kind, "2027-01-03");
    await add(kind, "2027-01-02", "instagram");
  }
  await add("special"); await add("special");
});

test("only the website's server can read or write them", async () => {
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`SET ROLE ${role}`);
    for (const table of ["channel_posts", "channel_settings"]) await assert.rejects(() => db.query(`SELECT * FROM ${table}`), { code: "42501" });
    await db.exec("RESET ROLE");
  }
  await db.exec("SET ROLE service_role");
  await db.query("SELECT * FROM channel_posts");
  await db.exec("UPDATE channel_settings SET sticker_enabled = true; RESET ROLE");
});

test("the schedule calls the live site at both hours that can be 9 in Sydney", () => {
  assert.match(schedule, /'0 22,23 \* \* \*'/);
  assert.match(schedule, /https:\/\/www\.zarman\.com\.au\/api\/cron\/telegram-channel'/);
});
