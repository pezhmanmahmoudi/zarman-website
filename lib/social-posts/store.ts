import "server-only";
import { revalidateTag } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import { toRoutePolicy } from "@/lib/requests/route-policy";
import { activeSpecial } from "@/lib/special-rate";
import { SITE_URL } from "@/lib/seo";
import { rateCaption, specialCaption } from "./captions";
import { renderRateImage, renderRateStory, renderSpecialImage, renderSpecialStory, type ChannelDirection, type ChannelRates } from "./images";
import { deleteFacebookStory, deleteInstagramStory, postFacebookStory, postInstagramStory } from "./meta";
import { previousDay, sydneyClock, type DayRates } from "./rules";
import { NotSent, syncRates, type ChannelDeps, type ChannelPost, type Place, type PlaceResult } from "./run";
import { picturePath, type Square, type Story } from "./story-link";
import { deletePost, replacePhoto, sendPhoto, sendSticker } from "./telegram";

/** Ready-made date stickers, one file a day, in the public media repository. */
const STICKERS = "https://raw.githubusercontent.com/pezhmanmahmoudi/Zarman_Social/main/telegram/stickers";
const MAX_STICKER_BYTES = 256 * 1024; // Telegram's limit for video stickers

const POST = "id,post_date,place,kind,status,message_id,payload,updated_at";

/** Test and preview sites share the live settings, so only the live site may post. */
export const canPostFromHere = () => process.env.VERCEL_ENV === "production";

export const channelDb = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export const stickerUrl = (date: string) => `${STICKERS}/${date.slice(0, 4)}/${date}.webm`;

async function fetchSticker(date: string): Promise<Buffer> {
  const response = await fetch(stickerUrl(date), { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(response.status === 404 ? `No sticker has been made for ${date}.` : `The sticker file could not be read (${response.status}).`);
  const file = Buffer.from(await response.arrayBuffer());
  if (file.length > MAX_STICKER_BYTES || file.readUInt32BE(0) !== 0x1a45dfa3) throw new Error(`The sticker file for ${date} is not a valid video sticker.`);
  return file;
}

/** The last day that has a ready sticker, or null when that cannot be read. */
export async function stickersUntil(): Promise<string | null> {
  try {
    const response = await fetch(`${STICKERS}/index.json`, { cache: "no-store", signal: AbortSignal.timeout(5_000) });
    const { until } = await response.json() as { until?: unknown };
    return typeof until === "string" ? until : null;
  } catch {
    return null;
  }
}

/** Today's saved rates with what the site lets customers do right now. Read fresh, never from a cache. */
export async function dayRates(date: string): Promise<DayRates | null> {
  const db = channelDb();
  const [history, settings] = await Promise.all([
    db.from("rates_history").select("date,buy_aud,sell_aud,market_active").lte("date", date).order("date", { ascending: false }).limit(2),
    db.from("exchange_request_settings").select("settings").eq("id", true).single(),
  ]);
  if (history.error) throw history.error;
  if (settings.error) throw settings.error;
  const [today, before] = history.data;
  const sell = Number(today?.sell_aud), buy = Number(today?.buy_aud);
  if (today?.date !== date || !(sell > 0) || !(buy > 0)) return null;
  const open = toRoutePolicy(settings.data.settings as Record<string, unknown>, today.market_active);
  const last = before && Number(before.sell_aud) > 0 && Number(before.buy_aud) > 0
    ? { ir_au: Number(before.sell_aud), au_ir: Number(before.buy_aud) } : null;
  // "Than yesterday" is only written when the last saved rates really are yesterday's.
  const yesterday = before?.date === previousDay(date) ? last : null;
  return {
    ir_au: { rate: sell, previous: yesterday?.ir_au ?? null, open: Boolean(open?.buy_aud.active) },
    au_ir: { rate: buy, previous: yesterday?.au_ir ?? null, open: Boolean(open?.sell_aud.active) },
    last,
  };
}

/** Special rates on the website (rate board, calculator, transfer form) live in the day's rate row, in these columns. */
const SITE_COLUMN = { ir_au: "special_sell_aud", au_ir: "special_buy_aud" } as const;
export type SiteSpecials = { /** False until migration 87 is installed. */ installed: boolean } & Record<ChannelDirection, number | null>;

const latestRates = () => channelDb().from("rates_history").select("*").order("date", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();

/** The special rates customers get on the website now: those of the last saved rates. */
export async function siteSpecials(): Promise<SiteSpecials> {
  const { data, error } = await latestRates();
  if (error) throw error;
  return {
    installed: Boolean(data && SITE_COLUMN.ir_au in data),
    ir_au: activeSpecial("buy_aud", data?.special_sell_aud, Number(data?.sell_aud)),
    au_ir: activeSpecial("sell_aud", data?.special_buy_aud, Number(data?.buy_aud)),
  };
}

/** Puts a special rate on the website, or takes it off (null). */
export async function setSiteSpecial(direction: ChannelDirection, rate: number | null): Promise<void> {
  if (!canPostFromHere()) throw new Error("Only the live site can change the special rate.");
  const { data, error } = await latestRates();
  if (error) throw error;
  if (!data) throw new Error("Save today's rates first.");
  if (!(SITE_COLUMN[direction] in data)) throw new Error("The database update for special rates on the website (migration 87) is not installed yet.");
  const saved = await channelDb().from("rates_history").update({ [SITE_COLUMN[direction]]: rate }).eq("id", data.id);
  if (saved.error) throw saved.error;
  revalidateTag("rates-snapshot-v1", { expire: 0 });
}

const asPost = (row: unknown) => row as ChannelPost;

export type PostSettings = { installed: boolean; sticker_enabled: boolean; rates_enabled: boolean; stories_enabled: boolean };
export async function postSettings(): Promise<PostSettings> {
  const { data, error } = await channelDb().from("channel_settings").select("sticker_enabled,rates_enabled,stories_enabled").eq("id", true).single();
  if (error && ["42P01", "PGRST205"].includes(error.code)) return { installed: false, sticker_enabled: false, rates_enabled: false, stories_enabled: false };
  if (error) throw error;
  return { installed: true, ...data };
}

export async function findPost(place: Place, date: string, kind: "sticker" | "rate") {
  const { data, error } = await channelDb().from("channel_posts").select(POST).eq("place", place).eq("post_date", date).eq("kind", kind).maybeSingle();
  if (error) throw error;
  return data ? asPost(data) : null;
}

/** A picture that could not be drawn never reached anyone. */
const drawn = (image: Promise<Buffer>) => image.catch((error: Error) => { throw new NotSent(`The image could not be made: ${error.message}`); });

const now = () => new Date().toISOString();
const ALREADY_THERE = "23505";

type Senders = Pick<ChannelDeps, "sendSticker" | "sendRates" | "editRates" | "sendSpecial">;
const noSticker = async () => { throw new NotSent("The date sticker only goes to Telegram."); };

const pictureUrl = (picture: Story | Square) => `${SITE_URL}${picturePath(picture, process.env.SUPABASE_SERVICE_ROLE_KEY ?? "")}`;
const ratePicture = async (rates: ChannelRates) => ({ file: await drawn(renderRateImage(rates)), url: pictureUrl({ square: true, rates }) });

const telegram: Senders = {
  sendSticker: async (file) => String((await sendSticker(file)).message_id),
  sendRates: async (rates) => String((await sendPhoto(await ratePicture(rates), rateCaption(rates), "rate")).message_id),
  editRates: async (messageId, rates) => { await replacePhoto(messageId, await ratePicture(rates), rateCaption(rates), "rate"); return messageId; },
  sendSpecial: async (special) => String((await sendPhoto({ file: await drawn(renderSpecialImage(special)), url: pictureUrl({ square: true, special }) }, specialCaption(special), "special-rate")).message_id),
};

/**
 * A story cannot be edited and stays up for 24 hours: the new one goes up first, then whatever
 * it replaces comes down. If that fails, the old one is left to expire by itself.
 */
function stories(place: Place, post: (story: Story) => Promise<string>): Senders {
  const today = () => sydneyClock(new Date()).date;
  const takeDown = (id: string) => removePost(place, id).then(() => true, (error) => { console.error(`[social posts] an earlier ${place} story stays up until it expires`, error); return false; });
  return {
    sendSticker: noSticker,
    async sendRates(rates) {
      const id = await post({ rates, date: today() });
      const { data } = await channelDb().from("channel_posts").select("id,message_id")
        .eq("place", place).eq("post_date", previousDay(today())).in("kind", ["rate", "special"]).eq("status", "sent");
      for (const old of data ?? []) if (await takeDown(old.message_id)) await channelDb().from("channel_posts").update({ status: "removed", updated_at: now() }).eq("id", old.id);
      return id;
    },
    async editRates(id, rates) {
      const replacement = await post({ rates, date: today() });
      await takeDown(id);
      return replacement;
    },
    sendSpecial: (special) => post({ special }),
  };
}

const senders: Record<Place, Senders> = {
  telegram,
  instagram: stories("instagram", (story) => postInstagramStory(pictureUrl(story))),
  facebook: stories("facebook", async (story) => postFacebookStory(await drawn("special" in story ? renderSpecialStory(story.special) : renderRateStory(story.rates, story.date)))),
};

export const removePost = (place: Place, id: string) =>
  place === "telegram" ? deletePost(id) : place === "instagram" ? deleteInstagramStory(id) : deleteFacebookStory(id);

export const channelDeps = (place: Place): ChannelDeps => ({
  now: () => new Date(),
  canPost: canPostFromHere,
  async settings() {
    const { installed, sticker_enabled, rates_enabled, stories_enabled } = await postSettings();
    return place === "telegram" ? { installed, sticker_enabled, rates_enabled } : { installed, sticker_enabled: false, rates_enabled: stories_enabled };
  },
  rates: dayRates,
  find: (date, kind) => findPost(place, date, kind),
  async specials(date) {
    const { data, error } = await channelDb().from("channel_posts").select(POST).eq("place", place).eq("post_date", date).eq("kind", "special");
    if (error) throw error;
    return data.map(asPost);
  },
  async claim(date, kind, payload) {
    const db = channelDb();
    const created = await db.from("channel_posts").insert({ post_date: date, place, kind, status: "sending", payload }).select(POST).single();
    if (!created.error) return asPost(created.data);
    if (created.error.code !== ALREADY_THERE) throw created.error;
    const taken = await db.from("channel_posts").update({ status: "sending", payload, updated_at: now() })
      .eq("place", place).eq("post_date", date).eq("kind", kind).eq("status", "pending").select(POST).maybeSingle();
    if (taken.error) throw taken.error;
    return taken.data ? asPost(taken.data) : null;
  },
  async park(date, kind, payload) {
    const db = channelDb();
    const created = await db.from("channel_posts").insert({ post_date: date, place, kind, status: "pending", payload });
    if (!created.error) return;
    if (created.error.code !== ALREADY_THERE) throw created.error;
    const { error } = await db.from("channel_posts").update({ payload, updated_at: now() })
      .eq("place", place).eq("post_date", date).eq("kind", kind).eq("status", "pending");
    if (error) throw error;
  },
  async update(id, patch) {
    const { error } = await channelDb().from("channel_posts").update({ ...patch, updated_at: now() }).eq("id", id);
    if (error) throw error;
  },
  sticker: fetchSticker,
  ...senders[place],
});

/** For the places that save rates or switch directions: whatever happens here, the save itself stands. */
export async function syncRatesSafely(places: Place[], options: { onlyStarted?: boolean } = {}): Promise<PlaceResult[]> {
  return Promise.all(places.map(async (place): Promise<PlaceResult> => {
    try {
      return { place, ...await syncRates(channelDeps(place), options) };
    } catch (error) {
      console.error(`[social posts] ${place}`, error);
      return { place, outcome: "failed", detail: "the site could not finish it" };
    }
  }));
}
