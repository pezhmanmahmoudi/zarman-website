// The planned posts table (migration 86): the real migration in an isolated PostgreSQL runtime.
// Its second half, the schedule, needs extensions this runtime does not have; its condition is
// taken out of the file and run here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = readFileSync(new URL("../supabase/migrations/20270101_86_planned_posts.APPLY_MANUALLY.sql", import.meta.url), "utf8");
const [tables, schedule] = migration.split("-- Every minute the database");
const condition = schedule.match(/WHERE (EXISTS \([\s\S]+?\n {2}\))\$\$/)[1];
let db;
before(async () => {
  db = await PGlite.create();
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;");
  await db.exec(tables);
  await db.exec(tables); // running it again changes nothing
});
beforeEach(() => db.exec("DELETE FROM planned_posts"));
after(() => db?.close());

const add = (values = {}) => {
  const row = { place: "instagram", kind: "photo", media_url: "https://x.test/a.jpg", caption: "متن", publish_at: "2099-01-01", approval: "«خوب است», 1 Jan", ...values };
  return db.query(`INSERT INTO planned_posts (${Object.keys(row)}) VALUES (${Object.keys(row).map((_, index) => `$${index + 1}`)})`, Object.values(row));
};
const refused = (values) => assert.rejects(() => add(values), (error) => ["23514", "23502"].includes(error.code), JSON.stringify(values));
const working = async () => (await db.query(`SELECT ${condition} AS busy`)).rows[0].busy;

test("what the networks would refuse is refused at once", async () => {
  await add(); await add({ place: "facebook", media_url: "https://x.test/a.png" });
  await add({ kind: "reel", media_url: "https://x.test/r.mp4", cover_url: "https://x.test/c.jpg", song: { title: "The Return", artist: "The K Club", song_volume: 60 } });
  await refused({ media_url: "https://x.test/a.png" });
  await refused({ media_url: "http://x.test/a.jpg" });
  await refused({ caption: "" });
  await refused({ caption: "ا".repeat(2201) });
  await refused({ cover_url: "https://x.test/c.jpg" });
  await refused({ song: { id: "1" } });
  await refused({ place: "facebook", kind: "reel", song: { id: "1" } });
  await refused({ kind: "reel", song: { title: "The Return" } });
  await refused({ kind: "reel", song: { id: "1", song_volume: 0 } });
});

test("no post without his approval written beside it", async () => {
  await refused({ approval: null });
  await refused({ approval: "" });
});

test("the site is called only while a post has something to do", async () => {
  assert.equal(await working(), false);
  await add();
  assert.equal(await working(), false);
  await db.exec("UPDATE planned_posts SET publish_at = now() + interval '9 minutes'");
  assert.equal(await working(), true);
  for (const [status, busy] of [["preparing", true], ["publishing", true], ["published", false], ["failed", false], ["unconfirmed", false], ["cancelled", false]]) {
    await db.query("UPDATE planned_posts SET status = $1", [status]);
    assert.equal(await working(), busy, status);
  }
  await db.exec("DELETE FROM planned_posts");
  await add({ kind: "reel", media_url: "https://x.test/r.mp4", song: { title: "The Return", artist: "The K Club" } });
  assert.equal(await working(), true); // the song still has to be looked up
  await db.exec(`UPDATE planned_posts SET song = song || '{"id":"1"}'`);
  assert.equal(await working(), false);
});

test("only the website's server can read or write them", async () => {
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`SET ROLE ${role}`);
    await assert.rejects(() => db.query("SELECT * FROM planned_posts"), { code: "42501" });
    await db.exec("RESET ROLE");
  }
  await db.exec("SET ROLE service_role; SELECT * FROM planned_posts; RESET ROLE");
});
