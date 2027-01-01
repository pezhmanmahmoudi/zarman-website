import "server-only";
import { createClient } from "@supabase/supabase-js";
import { toRoutePolicy } from "@/lib/requests/route-policy";
import { canPostFromHere, replacePhoto, sendPhoto, sendSticker } from "./api";
import { rateCaption, specialCaption } from "./captions";
import { renderRateImage, renderSpecialImage } from "./images";
import { previousDay, type DayRates } from "./rules";
import { NotSent, syncRates, type ChannelDeps, type ChannelPost, type ChannelSettings, type Result } from "./run";

/** Ready-made date stickers, one file a day, in the public media repository. */
const STICKERS = "https://raw.githubusercontent.com/pezhmanmahmoudi/Zarman_Social/main/telegram/stickers";
const MAX_STICKER_BYTES = 256 * 1024; // Telegram's limit for video stickers

const POST = "id,post_date,kind,status,message_id,payload,updated_at";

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

const asPost = (row: unknown) => row as ChannelPost;

export async function channelSettings(): Promise<ChannelSettings> {
  const { data, error } = await channelDb().from("telegram_channel_settings").select("sticker_enabled,rates_enabled").eq("id", true).single();
  if (error && ["42P01", "PGRST205"].includes(error.code)) return { installed: false, sticker_enabled: false, rates_enabled: false };
  if (error) throw error;
  return { installed: true, ...data };
}

export async function findPost(date: string, kind: "sticker" | "rate") {
  const { data, error } = await channelDb().from("telegram_channel_posts").select(POST).eq("post_date", date).eq("kind", kind).maybeSingle();
  if (error) throw error;
  return data ? asPost(data) : null;
}

/** A picture that could not be drawn never reached Telegram. */
const drawn = (image: Promise<Buffer>) => image.catch((error: Error) => { throw new NotSent(`The image could not be made: ${error.message}`); });

const now = () => new Date().toISOString();
const ALREADY_THERE = "23505";

export const channelDeps = (): ChannelDeps => ({
  now: () => new Date(),
  canPost: canPostFromHere,
  settings: channelSettings,
  rates: dayRates,
  find: findPost,
  async specials(date) {
    const { data, error } = await channelDb().from("telegram_channel_posts").select(POST).eq("post_date", date).eq("kind", "special");
    if (error) throw error;
    return data.map(asPost);
  },
  async claim(date, kind, payload) {
    const db = channelDb();
    const created = await db.from("telegram_channel_posts").insert({ post_date: date, kind, status: "sending", payload }).select(POST).single();
    if (!created.error) return asPost(created.data);
    if (created.error.code !== ALREADY_THERE) throw created.error;
    const taken = await db.from("telegram_channel_posts").update({ status: "sending", payload, updated_at: now() })
      .eq("post_date", date).eq("kind", kind).eq("status", "pending").select(POST).maybeSingle();
    if (taken.error) throw taken.error;
    return taken.data ? asPost(taken.data) : null;
  },
  async park(date, kind, payload) {
    const db = channelDb();
    const created = await db.from("telegram_channel_posts").insert({ post_date: date, kind, status: "pending", payload });
    if (!created.error) return;
    if (created.error.code !== ALREADY_THERE) throw created.error;
    const { error } = await db.from("telegram_channel_posts").update({ payload, updated_at: now() })
      .eq("post_date", date).eq("kind", kind).eq("status", "pending");
    if (error) throw error;
  },
  async update(id, patch) {
    const { error } = await channelDb().from("telegram_channel_posts").update({ ...patch, updated_at: now() }).eq("id", id);
    if (error) throw error;
  },
  sticker: fetchSticker,
  sendSticker: async (file) => (await sendSticker(file)).message_id,
  sendRates: async (rates) => (await sendPhoto(await drawn(renderRateImage(rates)), rateCaption(rates), "rate")).message_id,
  editRates: async (messageId, rates) => { await replacePhoto(messageId, await drawn(renderRateImage(rates)), rateCaption(rates), "rate"); },
  sendSpecial: async (special) => (await sendPhoto(await drawn(renderSpecialImage(special)), specialCaption(special), "special-rate")).message_id,
});

/** For the places that save rates or switch directions: whatever happens here, the save itself stands. */
export async function syncRatesSafely(options: { onlyStarted?: boolean } = {}): Promise<Result | null> {
  try {
    return await syncRates(channelDeps(), options);
  } catch (error) {
    console.error("[telegram channel rates]", error);
    return null;
  }
}
