"use server";

import sharp from "sharp";
import { requireAdmin } from "@/app/actions/admin.actions";
import { rateCaption, specialCaption } from "@/lib/social-posts/captions";
import { renderRateImage, renderRateStory, renderSpecialImage, renderSpecialStory, type ChannelDirection, type SpecialRate } from "@/lib/social-posts/images";
import { metaConnection } from "@/lib/social-posts/meta";
import type { PlannedPost } from "@/lib/social-posts/planned";
import { cancelPlannedPost, listPlannedPosts } from "@/lib/social-posts/planned-store";
import { ratesKey, rateWarning, specialError, STICKER_HOUR, sydneyClock, type DayRates } from "@/lib/social-posts/rules";
import { postSpecial, postSticker, syncRates, type ChannelPost, type Place, type PlaceResult, type Result } from "@/lib/social-posts/run";
import { canPostFromHere, channelDb, channelDeps, dayRates, findPost, postSettings, removePost, setSiteSpecial, siteSpecials, stickersUntil, type SiteSpecials } from "@/lib/social-posts/store";
import { channelConnection } from "@/lib/social-posts/telegram";

const PLACES: Place[] = ["telegram", "instagram", "facebook"];

export type Preview = { image: string; caption: string; story: string };
export type PostState = Pick<ChannelPost, "status" | "message_id" | "updated_at"> & { /** What the post shows is what is saved now. */ current: boolean; error: string | null };
export type SpecialPost = { special: SpecialRate; date: string; at: string; places: { id: string; place: Place; messageId: string | null; status: ChannelPost["status"]; visible: boolean; /** Why it is not there. */ error: string | null }[] };
export type SocialPostsState = {
  installed: boolean;
  /** Only the live site may post; test copies show previews. */
  live: boolean;
  telegram: { ok: boolean; detail: string };
  meta: { ok: boolean; detail: string };
  switches: Record<Switch, boolean>;
  stickersUntil: string | null;
  today: string;
  /** Its hour has come, so a sticker that is not there is late. */
  stickerDue: boolean;
  sticker: PostState | null;
  rate: Record<Place, PostState | null>;
  rates: DayRates | null;
  ratesKey: string | null;
  warning: string | null;
  specials: SpecialPost[];
  /** What customers get on the website now. */
  site: SiteSpecials;
  planned: PlannedPost[];
};
export type Switch = "sticker" | "rates" | "stories";

/** A send that has had no answer for this long will not get one. */
const STUCK_AFTER_MS = 2 * 60_000;
const STORY_LIFE_MS = 24 * 60 * 60_000;

const failure = (error: unknown) => {
  console.error("[social posts admin]", error);
  return { error: error instanceof Error ? error.message : "Something went wrong. Refresh and try again." };
};
const asDirection = (value: unknown): ChannelDirection => {
  if (value !== "ir_au" && value !== "au_ir") throw new Error("Choose a direction.");
  return value;
};
const plain = (caption: string) => caption.replace(/<\/?[bs]>/g, "");
const small = async (image: Buffer, width: number) => `data:image/webp;base64,${(await sharp(image).resize(width).webp({ quality: 88 }).toBuffer()).toString("base64")}`;
async function preview(image: Promise<Buffer>, story: Promise<Buffer>, caption: string): Promise<Preview> {
  const [square, tall] = await Promise.all([image, story]);
  return { image: await small(square, 800), story: await small(tall, 540), caption: plain(caption) };
}
const postState = (post: ChannelPost | null, key?: string | null): PostState | null => post && {
  status: post.status, message_id: post.message_id, updated_at: post.updated_at, current: post.payload.key === (key ?? undefined), error: post.payload.error ?? null,
};
/** A story leaves by itself after a day; a Telegram post stays. */
const visible = (place: Place, at: string) => place === "telegram" || Date.now() - new Date(at).getTime() < STORY_LIFE_MS;

async function audit(admin: Awaited<ReturnType<typeof requireAdmin>>, action: string, value: unknown) {
  const { error } = await channelDb().from("audit_logs").insert({
    actor_id: admin.id, actor_email: admin.email ?? "", action, target_type: "social_posts", new_value: JSON.stringify(value),
  });
  if (error) console.error("[social posts audit]", error);
}

async function recentSpecials(): Promise<SpecialPost[]> {
  const { data, error } = await channelDb().from("channel_posts").select("id,post_date,place,message_id,status,updated_at,created_at,payload")
    .eq("kind", "special").neq("status", "removed").order("created_at", { ascending: false }).limit(15);
  if (error) throw error;
  const groups = new Map<string, SpecialPost>();
  for (const { id, post_date, place, message_id, status, created_at, payload } of data) {
    const special = payload?.special as SpecialRate | undefined;
    if (!special) continue;
    const key = `${post_date}/${special.direction}/${special.rate}`;
    const group: SpecialPost = groups.get(key) ?? { special, date: post_date, at: created_at, places: [] };
    // A try that was refused matters only until a later one.
    if (status === "pending" && group.places.some((post) => post.place === place)) continue;
    group.places.push({ id, place, messageId: message_id, status, visible: status === "sent" && visible(place, created_at), error: payload.error ?? null });
    groups.set(key, group);
  }
  return [...groups.values()].slice(0, 5).map((group) => ({ ...group, places: group.places.sort((a, b) => PLACES.indexOf(a.place) - PLACES.indexOf(b.place)) }));
}

export async function getSocialPosts(): Promise<SocialPostsState | { error: string }> {
  await requireAdmin();
  try {
    const { date, hour } = sydneyClock(new Date());
    const settings = await postSettings();
    const [rates, telegram, meta, until, sticker, rate, specials, planned, site] = await Promise.all([
      dayRates(date), channelConnection(), metaConnection(), stickersUntil(),
      settings.installed ? findPost("telegram", date, "sticker") : null,
      Promise.all(PLACES.map(async (place) => settings.installed ? findPost(place, date, "rate") : null)),
      settings.installed ? recentSpecials() : [], listPlannedPosts(), siteSpecials(),
    ]);
    const key = rates && ratesKey(rates);
    return {
      installed: settings.installed, live: canPostFromHere(), telegram, meta,
      switches: { sticker: settings.sticker_enabled, rates: settings.rates_enabled, stories: settings.stories_enabled },
      stickersUntil: until, today: date, stickerDue: hour >= STICKER_HOUR, sticker: postState(sticker),
      rate: { telegram: postState(rate[0], key), instagram: postState(rate[1], key), facebook: postState(rate[2], key) }, rates,
      ratesKey: key, warning: rates && rateWarning(rates),
      specials, planned, site,
    };
  } catch (error) { return failure(error); }
}

export async function setSocialPostSwitch(name: Switch, on: boolean): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  try {
    if (!["sticker", "rates", "stories"].includes(name)) throw new Error("Unknown switch.");
    const patch = { [`${name}_enabled`]: on === true };
    const { error } = await channelDb().from("channel_settings").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", true);
    if (error) throw error;
    await audit(admin, "SOCIAL_POSTS_SWITCH", patch);
    return {};
  } catch (error) { return failure(error); }
}

/** An admin has looked and says the unconfirmed post is not there. */
async function releaseStuck(place: Place, kind: "sticker" | "rate") {
  const post = await findPost(place, sydneyClock(new Date()).date, kind);
  if (post?.status !== "sending") return;
  if (Date.now() - new Date(post.updated_at).getTime() < STUCK_AFTER_MS) throw new Error("Still waiting for an answer. Try again in two minutes.");
  await channelDeps(place).update(post.id, { status: "pending", payload: {} });
}

/** One place failing must not hide what happened in the others. */
const inEach = (places: Place[], run: (place: Place) => Promise<Result>) => Promise.all(places.map(async (place): Promise<PlaceResult> => {
  try { return { place, ...await run(place) }; } catch (error) { return { place, outcome: "failed", detail: failure(error).error }; }
}));

export async function postRatesNow(input: { places: Place[]; approvedKey: string; retry?: boolean }): Promise<PlaceResult[] | { error: string }> {
  const admin = await requireAdmin();
  try {
    const places = PLACES.filter((place) => input.places.includes(place));
    const results = await inEach(places, async (place) => {
      if (input.retry) await releaseStuck(place, "rate");
      return syncRates(channelDeps(place), { force: true, approvedKey: String(input.approvedKey) });
    });
    await audit(admin, "SOCIAL_RATES_POSTED", { results, key: input.approvedKey });
    return results;
  } catch (error) { return failure(error); }
}

export async function postStickerNow(input: { retry?: boolean } = {}): Promise<Result | { error: string }> {
  const admin = await requireAdmin();
  try {
    if (input.retry) await releaseStuck("telegram", "sticker");
    const result = await postSticker(channelDeps("telegram"), { force: true });
    await audit(admin, "SOCIAL_STICKER_POSTED", result);
    return result;
  } catch (error) { return failure(error); }
}

/** Today's rates as they look in the channel and in the stories. */
export async function previewRates(): Promise<Preview | { error: string }> {
  await requireAdmin();
  try {
    const { date } = sydneyClock(new Date()), rates = await dayRates(date);
    return rates ? await preview(renderRateImage(rates), renderRateStory(rates, date), rateCaption(rates)) : { error: "No rates have been saved today yet." };
  } catch (error) { return failure(error); }
}

export async function previewSpecial(direction: ChannelDirection, rate: number): Promise<Preview | { error: string }> {
  await requireAdmin();
  try {
    const way = asDirection(direction), rates = await dayRates(sydneyClock(new Date()).date);
    if (!rates) return { error: "Save today's rates first: the special rate is shown against them." };
    const problem = specialError(way, rate, rates);
    if (problem) return { error: problem };
    const special = { direction: way, rate, daily: rates[way].rate };
    return await preview(renderSpecialImage(special), renderSpecialStory(special), specialCaption(special));
  } catch (error) { return failure(error); }
}

/** On the website first, so that it holds when the posts bring people there; then on Telegram, and as stories while their switch is on. */
export async function announceSpecial(direction: ChannelDirection, rate: number): Promise<PlaceResult[] | { error: string }> {
  const admin = await requireAdmin();
  try {
    const way = asDirection(direction), { stories_enabled: stories } = await postSettings();
    const rates = await dayRates(sydneyClock(new Date()).date);
    const problem = rates ? specialError(way, rate, rates) : "Save today's rates first: the special rate is shown against them.";
    if (problem) return { error: problem };
    await setSiteSpecial(way, rate);
    const results = await inEach(stories ? PLACES : ["telegram"], (place) => postSpecial(channelDeps(place), way, rate));
    await audit(admin, "SOCIAL_SPECIAL_POSTED", { results, direction, rate });
    return results;
  } catch (error) { return failure(error); }
}

/** Posts a special rate again where it was refused, or where it was never confirmed and an admin has looked and says it is not there. */
export async function resendSpecial(ids: string[]): Promise<PlaceResult[] | { error: string }> {
  const admin = await requireAdmin();
  try {
    const { data, error } = await channelDb().from("channel_posts").select("id,place,status,payload,updated_at").in("id", ids.slice(0, 3)).eq("kind", "special").in("status", ["sending", "pending"]);
    if (error) throw error;
    const posts = data as Pick<ChannelPost, "id" | "place" | "status" | "payload" | "updated_at">[], special = posts[0]?.payload.special;
    if (!special) return { error: "Nothing is waiting for an answer any more." };
    if (posts.some(({ status, updated_at }) => status === "sending" && Date.now() - new Date(updated_at).getTime() < STUCK_AFTER_MS)) throw new Error("Still waiting for an answer. Try again in two minutes.");
    if ((await siteSpecials())[special.direction] !== special.rate) return { error: "This special rate has ended on the website, so it was not posted again." };
    for (const { id, place, status, payload } of posts) if (status === "sending") await channelDeps(place).update(id, { status: "pending", payload });
    const results = await inEach(posts.map(({ place }) => place), (place) => postSpecial(channelDeps(place), special.direction, special.rate));
    await audit(admin, "SOCIAL_SPECIAL_POSTED", { results, again: true, ...special });
    return results;
  } catch (error) { return failure(error); }
}

/** Ends a special rate on the website only; the posts about it stay. */
export async function endSiteSpecial(direction: ChannelDirection): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  try {
    const way = asDirection(direction);
    await setSiteSpecial(way, null);
    await audit(admin, "SITE_SPECIAL_ENDED", { direction: way });
    return {};
  } catch (error) { return failure(error); }
}

/** Takes the posts about a special rate down everywhere they still show. `end`: the special rate itself ends too, on the website first. */
export async function removeSpecial(ids: string[], end = false): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  try {
    if (!canPostFromHere()) throw new Error("Only the live site can delete posts.");
    const { data, error } = await channelDb().from("channel_posts").select("id,place,message_id,created_at,payload").in("id", ids.slice(0, 15)).eq("kind", "special").eq("status", "sent");
    if (error) throw error;
    const problems: string[] = [];
    const special = data[0]?.payload?.special as SpecialRate | undefined;
    if (end && special && (await siteSpecials())[special.direction] === special.rate) await setSiteSpecial(special.direction, null);
    for (const { id, place, message_id, created_at } of data as { id: string; place: Place; message_id: string; created_at: string }[]) {
      try {
        if (visible(place, created_at)) await removePost(place, message_id);
        await channelDeps(place).update(id, { status: "removed" });
      } catch (problem) { problems.push(`${place[0].toUpperCase()}${place.slice(1)}: ${failure(problem).error}`); }
    }
    await audit(admin, "SOCIAL_SPECIAL_REMOVED", { posts: data, problems });
    return problems.length ? { error: `Not deleted everywhere. ${problems.join(" ")}` } : {};
  } catch (error) { return failure(error); }
}

/** Takes a planned photo or reel off the list before it goes out. */
export async function cancelPlanned(id: string): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  try {
    if (!await cancelPlannedPost(String(id))) return { error: "It is already on its way out, so it can no longer be removed here." };
    await audit(admin, "SOCIAL_PLANNED_CANCELLED", { id });
    return {};
  } catch (error) { return failure(error); }
}
