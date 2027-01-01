/* eslint-disable @typescript-eslint/no-require-imports */
// Planned photos and reels for Instagram and Facebook (lib/social-posts/planned.ts, meta.ts): when
// they go out, that none goes out twice, and what is asked of Meta. Nothing here reaches Meta.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");
const vm = require("node:vm");

function compile(file, imports = {}, globals = {}) {
  const source = ts.transpileModule(readFileSync(resolve(__dirname, "..", file), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const output = { exports: {} }, names = Object.keys(globals);
  vm.runInThisContext(`(function(require,module,exports,${names.join(",")}){${source}\n})`)(id => id in imports ? imports[id] : require(id), output, output.exports, ...names.map(name => globals[name]));
  return output.exports;
}

const run = compile("lib/social-posts/run.ts", { "./rules": compile("lib/social-posts/rules.ts") });
const planned = compile("lib/social-posts/planned.ts", { "./run": run });
const songs = compile("lib/social-posts/song.ts", { "./run": run });
const { NotSent } = run;

const DUE = "2027-01-03T10:00:00.000Z"; // Sunday 21:00 in Sydney
const at = minutes => new Date(Date.parse(DUE) + minutes * 60_000).toISOString();

function world(post = {}, network = {}) {
  const w = { now: at(-60), canPost: true, calls: [], network: { container: "c1", ready: true, live: true, ...network } };
  w.row = { id: "p1", place: "instagram", kind: "photo", media_url: "https://x.test/a.jpg", cover_url: null, caption: "متن", song: null, publish_at: DUE, status: "planned", container_id: null, post_id: null, permalink: null, error: null, updated_at: at(-5000), ...post };
  const answer = (name, value) => { w.calls.push(name); if (value instanceof Error) throw value; return value; };
  const publisher = {
    prepare: async () => answer("prepare", w.network.prepare ?? w.network.container),
    prepared: async () => answer("prepared", w.network.ready),
    publish: async () => answer("publish", w.network.publish ?? { postId: "m1", live: w.network.live === true }),
    live: async () => answer("live", w.network.live),
    permalink: async id => w.network.permalink ?? `https://x.test/${id}`,
  };
  w.deps = {
    now: () => new Date(w.now), canPost: () => w.canPost,
    due: async () => [structuredClone(w.row)],
    move: async (post, patch) => {
      if (post.status !== w.row.status || post.updated_at !== w.row.updated_at) return null;
      w.step = (w.step ?? 0) + 1;
      return structuredClone(Object.assign(w.row, patch, { updated_at: new Date(Date.parse(w.now) + w.step).toISOString() }));
    },
    findSong: async song => { const found = answer("song", w.network.song ?? { ...song, id: "s1" }); return found; },
    publishers: { instagram: publisher, facebook: publisher },
  };
  w.tick = async minutes => { w.now = at(minutes); w.step = 0; await planned.runPlannedPosts(w.deps); return w.row.status; };
  return w;
}

test("a post is prepared ten minutes ahead and published once, on time", async () => {
  const w = world();
  assert.equal(await w.tick(-11), "planned");
  assert.deepEqual(w.calls, []);
  assert.equal(await w.tick(-10), "preparing");
  assert.equal(await w.tick(-1), "preparing");
  assert.deepEqual(w.calls, ["prepare"]);
  assert.equal(await w.tick(0), "published");
  assert.equal(w.row.permalink, "https://x.test/m1");
  assert.equal(await w.tick(1), "published");
  assert.deepEqual(w.calls, ["prepare", "prepared", "publish"]);
});

test("a post planned for right now goes through in one call", async () => {
  const w = world();
  assert.equal(await w.tick(0), "published");
});

test("two calls at the same moment publish it once", async () => {
  const w = world();
  w.now = at(0);
  await Promise.all([planned.runPlannedPosts(w.deps), planned.runPlannedPosts(w.deps)]);
  await w.tick(1);
  assert.equal(w.calls.filter(name => name === "publish").length, 1);
  assert.equal(w.row.status, "published");
});

test("test copies of the site never post", async () => {
  const w = world();
  w.canPost = false;
  assert.equal(await w.tick(0), "planned");
  assert.deepEqual(w.calls, []);
});

test("an unclear answer while publishing is never followed by a second try", async () => {
  const w = world({}, { publish: new Error("Meta did not confirm (502).") });
  assert.equal(await w.tick(0), "unconfirmed");
  assert.equal(await w.tick(1), "unconfirmed");
  assert.equal(w.calls.filter(name => name === "publish").length, 1);
  assert.match(w.row.error, /502/);
});

test("a clear no ends it with the reason", async () => {
  for (const network of [{ prepare: new NotSent("Bad picture.") }, { ready: new NotSent("Bad picture.") }, { publish: new NotSent("Bad picture.") }]) {
    const w = world({}, network);
    assert.equal(await w.tick(0), "failed");
    assert.equal(w.row.error, "Bad picture.");
  }
});

test("a hiccup before publishing is tried again, until it is too late to post", async () => {
  const w = world({}, { prepare: new Error("Meta did not confirm (500).") });
  assert.equal(await w.tick(-10), "planned");
  assert.equal(await w.tick(-9), "planned");
  w.network.prepare = undefined;
  assert.equal(await w.tick(-8), "preparing");
  assert.equal(await w.tick(0), "published");

  const late = world({}, { prepare: new Error("Meta did not confirm (500).") });
  await late.tick(0);
  assert.equal(await late.tick(61), "failed");
  assert.match(late.row.error, /500/);
  assert.ok(!late.calls.includes("publish"));
});

test("a file that is not ready yet waits, but not for ever", async () => {
  const w = world({ kind: "reel" }, { ready: false });
  assert.equal(await w.tick(0), "preparing");
  w.network.ready = true;
  assert.equal(await w.tick(3), "published");
  const never = world({ kind: "reel" }, { ready: false });
  await never.tick(0);
  assert.equal(await never.tick(61), "failed");
});

test("a call that died is picked up: before publishing again, while publishing not", async () => {
  const before = world({ status: "preparing", updated_at: at(-4) });
  assert.equal(await before.tick(0), "published");
  const during = world({ status: "publishing", container_id: "c1", updated_at: at(-4) });
  assert.equal(await during.tick(0), "unconfirmed");
  assert.deepEqual(during.calls, []);
});

test("a Facebook reel counts as posted only once it can be seen", async () => {
  const w = world({ place: "facebook", kind: "reel" }, { live: false });
  assert.equal(await w.tick(0), "publishing");
  assert.equal(w.row.post_id, "m1");
  w.network.live = true;
  assert.equal(await w.tick(2), "published");
  assert.equal(w.calls.filter(name => name === "publish").length, 1);
  const silent = world({ place: "facebook", kind: "reel" }, { live: false });
  await silent.tick(0);
  assert.equal(await silent.tick(31), "unconfirmed");
});

test("a song is looked up as soon as the post is planned, and a wrong name shows at once", async () => {
  const w = world({ kind: "reel", song: { title: "The Return", artist: "The K Club", song_volume: 60 } });
  assert.equal(await w.tick(-3000), "planned");
  assert.deepEqual(w.row.song, { title: "The Return", artist: "The K Club", song_volume: 60, id: "s1" });
  assert.deepEqual(w.calls, ["song"]);
  const wrong = world({ kind: "reel", song: { title: "No", artist: "One" } }, { song: new NotSent("Instagram does not offer it.") });
  assert.equal(await wrong.tick(-3000), "failed");
});

test("the song must be the one that was asked for", () => {
  const found = [
    { audio_id: "1", title: "The Return", display_artist: "Somebody Else" },
    { audio_id: "2", title: "The Return (feat. DOSE)", display_artist: "The K Club" },
    { audio_id: "3", title: "The Returning", display_artist: "The K Club" },
  ];
  assert.deepEqual(songs.chooseSong({ title: "the return", artist: "The K-Club", song_volume: 60 }, found), { id: "2", title: "The Return (feat. DOSE)", artist: "The K Club", song_volume: 60 });
  assert.equal(songs.chooseSong({ title: "Beyonce", artist: "Café" }, [{ audio_id: "4", title: "Beyoncé", display_artist: "Cafe" }]).id, "4");
  assert.throws(() => songs.chooseSong({ title: "Return", artist: "The K Club" }, found), error => error instanceof NotSent && /It offers: The Return, Somebody Else \(1\)/.test(error.message));
  assert.throws(() => songs.chooseSong({ title: "X", artist: "Y" }, []), /nothing like it/);
});

/** meta.ts against a made-up Meta that answers by path. */
function meta(answers) {
  const calls = [];
  const fetch = async (input, { method, body, headers }) => {
    const url = new URL(input), path = url.host === "rupload.facebook.com" ? "rupload" : url.pathname.replace("/v26.0/", "");
    const fields = body ? Object.fromEntries(body) : Object.fromEntries(url.searchParams);
    calls.push({ method, path, fields, headers });
    const reply = answers(method, path, fields) ?? { name: "Zarman", access_token: "page-token", instagram_business_account: { id: "ig", username: "zarmanex" } };
    return { ok: !reply.error, status: reply.error ? 400 : 200, json: async () => reply };
  };
  const module = compile("lib/social-posts/meta.ts", { "server-only": {}, "./run": run, "./song": songs }, { fetch, process: { env: { META_ACCESS_TOKEN: "system-token" } } });
  return { ...module, calls, last: () => calls.at(-1) };
}
const reel = { place: "instagram", kind: "reel", media_url: "https://x.test/r.mp4", cover_url: "https://x.test/c.jpg", caption: "متن", song: { id: "s1", song_volume: 60 }, container_id: "c1", post_id: null };

test("Instagram gets a reel with its cover and song, and a photo with its caption", async () => {
  const m = meta((method, path) => path === "ig/media" ? { id: "c1" } : undefined);
  assert.equal(await m.instagramPublisher.prepare(reel), "c1");
  assert.deepEqual({ ...m.last().fields, audio_configuration: JSON.parse(m.last().fields.audio_configuration) }, {
    media_type: "REELS", video_url: reel.media_url, cover_url: reel.cover_url, caption: "متن", share_to_feed: "true",
    audio_configuration: { audio_id: "s1", audio_volume: 60, video_volume: 100 },
  });
  await m.instagramPublisher.prepare({ ...reel, kind: "photo", media_url: "https://x.test/a.jpg", cover_url: null, song: null });
  assert.deepEqual(m.last().fields, { image_url: "https://x.test/a.jpg", caption: "متن" });
});

test("the song search reads Meta's answer, and an unknown answer is not taken for a missing song", async () => {
  const song = { title: "The Return", artist: "The K Club" };
  // Meta's documented shape: the list is under "audio". The two words together may find nothing.
  const m = meta((method, path, fields) => path === "ig_audio" ? { audio: fields.search_query === "The Return" ? [{ audio_id: "7", title: "The Return", display_artist: "The K Club" }] : [] } : undefined);
  assert.equal((await m.findSong(song)).id, "7");
  assert.deepEqual(m.last().fields, { audio_type: "music", user_id: "ig", search_query: "The Return" });
  const other = meta((method, path) => path === "ig_audio" ? { data: [] } : undefined);
  await assert.rejects(other.findSong(song), error => !(error instanceof NotSent));
});

test("a refused question about a file is asked again; only a bad file ends the post", async () => {
  const limited = meta((method, path) => path === "c1" ? { error: { message: "Too many calls." } } : undefined);
  await assert.rejects(limited.instagramPublisher.prepared(reel), error => !(error instanceof NotSent));
  const bad = meta((method, path) => path === "c1" ? { status_code: "ERROR", status: "Error: wrong format" } : undefined);
  await assert.rejects(bad.instagramPublisher.prepared(reel), error => error instanceof NotSent && /wrong format/.test(error.message));
  const busy = meta((method, path) => path === "c1" ? { status_code: "IN_PROGRESS" } : undefined);
  assert.equal(await busy.instagramPublisher.prepared(reel), false);
});

test("Facebook posts a photo in one call, with the page's own token", async () => {
  const m = meta((method, path) => path.endsWith("/photos") ? { id: "9", post_id: "12_9" } : undefined);
  const photo = { ...reel, place: "facebook", kind: "photo", media_url: "https://x.test/a.png" };
  assert.equal(await m.facebookPublisher.prepare(photo), null);
  assert.equal(await m.facebookPublisher.prepared(photo), true);
  assert.deepEqual(await m.facebookPublisher.publish(photo), { postId: "12_9", live: true });
  assert.equal(m.last().headers.Authorization, "Bearer page-token");
  assert.equal(await m.facebookPublisher.permalink("12_9"), "https://www.facebook.com/12_9");
});

test("Facebook fetches a reel, publishes it, and says when it is visible", async () => {
  let phase = { uploading_phase: { status: "complete" }, processing_phase: { status: "not_started" }, publishing_phase: { status: "not_started" } };
  const m = meta((method, path, fields) => path === "rupload" ? { success: true } : path === "v1" ? { status: phase } : fields.upload_phase === "start" ? { video_id: "v1", upload_url: "x" } : fields.upload_phase === "finish" ? { success: true } : undefined);
  const post = { ...reel, place: "facebook", container_id: "v1", post_id: "v1" };
  assert.equal(await m.facebookPublisher.prepare(post), "v1");
  assert.deepEqual(m.last().headers, { Authorization: "OAuth page-token", file_url: reel.media_url });
  assert.equal(await m.facebookPublisher.prepared(post), true);
  assert.deepEqual(await m.facebookPublisher.publish(post), { postId: "v1", live: false });
  assert.deepEqual(m.last().fields, { upload_phase: "finish", video_id: "v1", video_state: "PUBLISHED", description: "متن" });
  assert.equal(await m.facebookPublisher.live(post), false);
  phase = { ...phase, publishing_phase: { status: "complete" } };
  assert.equal(await m.facebookPublisher.live(post), true);
  phase = { ...phase, processing_phase: { status: "error", error: { message: "Too short." } } };
  await assert.rejects(m.facebookPublisher.live(post), error => error instanceof NotSent && /Too short/.test(error.message));
});
