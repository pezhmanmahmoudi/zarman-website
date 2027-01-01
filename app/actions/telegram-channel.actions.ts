"use server";

import sharp from "sharp";
import { requireAdmin } from "@/app/actions/admin.actions";
import { canPostFromHere, channelConnection, deletePost } from "@/lib/telegram-channel/api";
import { rateCaption, specialCaption } from "@/lib/telegram-channel/captions";
import { renderRateImage, renderSpecialImage, type ChannelDirection, type SpecialRate } from "@/lib/telegram-channel/images";
import { ratesKey, rateWarning, specialError, sydneyClock, type DayRates } from "@/lib/telegram-channel/rules";
import { postSpecial, postSticker, syncRates, type ChannelPost, type Result } from "@/lib/telegram-channel/run";
import { channelDb, channelDeps, channelSettings, dayRates, findPost, stickersUntil } from "@/lib/telegram-channel/store";

export type Preview = { image: string; caption: string };
type PostState = Pick<ChannelPost, "status" | "message_id" | "updated_at"> & { hold: string | null; error: string | null };
export type ChannelState = {
  installed: boolean;
  /** Only the live site may post; test copies show previews. */
  live: boolean;
  connection: { ok: boolean; detail: string };
  stickerEnabled: boolean;
  ratesEnabled: boolean;
  stickersUntil: string | null;
  today: string;
  sticker: PostState | null;
  rate: PostState | null;
  rates: DayRates | null;
  ratesKey: string | null;
  warning: string | null;
  preview: Preview | null;
  specials: { id: string; messageId: number | null; status: ChannelPost["status"]; at: string; special: SpecialRate }[];
};

/** A send that has had no answer for this long will not get one. */
const STUCK_AFTER_MS = 2 * 60_000;

const failure = (error: unknown) => {
  console.error("[telegram channel admin]", error);
  return { error: error instanceof Error ? error.message : "Something went wrong. Refresh and try again." };
};
const asDirection = (value: unknown): ChannelDirection => {
  if (value !== "ir_au" && value !== "au_ir") throw new Error("Choose a direction.");
  return value;
};
const plain = (caption: string) => caption.replace(/<\/?[bs]>/g, "");
const preview = async (image: Buffer, caption: string): Promise<Preview> => ({
  image: `data:image/webp;base64,${(await sharp(image).resize(800).webp({ quality: 88 }).toBuffer()).toString("base64")}`,
  caption: plain(caption),
});
const postState = (post: ChannelPost | null): PostState | null => post && {
  status: post.status, message_id: post.message_id, updated_at: post.updated_at, hold: post.payload.hold ?? null, error: post.payload.error ?? null,
};

async function audit(admin: Awaited<ReturnType<typeof requireAdmin>>, action: string, value: unknown) {
  const { error } = await channelDb().from("audit_logs").insert({
    actor_id: admin.id, actor_email: admin.email ?? "", action, target_type: "telegram_channel", new_value: JSON.stringify(value),
  });
  if (error) console.error("[telegram channel audit]", error);
}

export async function getTelegramChannel(): Promise<ChannelState | { error: string }> {
  await requireAdmin();
  try {
    const { date } = sydneyClock(new Date());
    const settings = await channelSettings();
    const [rates, connection, until, sticker, rate, specials] = await Promise.all([
      dayRates(date), channelConnection(), stickersUntil(),
      settings.installed ? findPost(date, "sticker") : null,
      settings.installed ? findPost(date, "rate") : null,
      settings.installed
        ? channelDb().from("telegram_channel_posts").select("id,message_id,status,updated_at,payload").eq("kind", "special").neq("status", "pending").order("created_at", { ascending: false }).limit(5)
        : null,
    ]);
    if (specials?.error) throw specials.error;
    return {
      installed: settings.installed, live: canPostFromHere(), connection,
      stickerEnabled: settings.sticker_enabled, ratesEnabled: settings.rates_enabled, stickersUntil: until, today: date,
      sticker: postState(sticker), rate: postState(rate), rates,
      ratesKey: rates && ratesKey(rates), warning: rates && rateWarning(rates),
      preview: rates && await preview(await renderRateImage(rates), rateCaption(rates)),
      specials: (specials?.data ?? []).filter((row) => row.payload?.special)
        .map((row) => ({ id: row.id, messageId: row.message_id, status: row.status, at: row.updated_at, special: row.payload.special })),
    };
  } catch (error) { return failure(error); }
}

export async function setTelegramChannelSwitch(name: "sticker" | "rates", on: boolean): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  try {
    if (name !== "sticker" && name !== "rates") throw new Error("Unknown switch.");
    const patch = { [`${name}_enabled`]: on === true };
    const { error } = await channelDb().from("telegram_channel_settings").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", true);
    if (error) throw error;
    await audit(admin, "TELEGRAM_CHANNEL_SWITCH", patch);
    return {};
  } catch (error) { return failure(error); }
}

/** An admin has looked at the channel and says the unconfirmed post is not there. */
async function releaseStuck(kind: "sticker" | "rate") {
  const post = await findPost(sydneyClock(new Date()).date, kind);
  if (post?.status !== "sending") return;
  if (Date.now() - new Date(post.updated_at).getTime() < STUCK_AFTER_MS) throw new Error("Telegram is still answering. Try again in two minutes.");
  await channelDeps().update(post.id, { status: "pending", payload: {} });
}

export async function postTelegramRates(input: { approvedKey: string; retry?: boolean }): Promise<Result | { error: string }> {
  const admin = await requireAdmin();
  try {
    if (input.retry) await releaseStuck("rate");
    const result = await syncRates(channelDeps(), { force: true, approvedKey: String(input.approvedKey) });
    await audit(admin, "TELEGRAM_RATES_POSTED", { ...result, key: input.approvedKey });
    return result;
  } catch (error) { return failure(error); }
}

export async function postTelegramSticker(input: { retry?: boolean } = {}): Promise<Result | { error: string }> {
  const admin = await requireAdmin();
  try {
    if (input.retry) await releaseStuck("sticker");
    const result = await postSticker(channelDeps(), { force: true });
    await audit(admin, "TELEGRAM_STICKER_POSTED", result);
    return result;
  } catch (error) { return failure(error); }
}

export async function previewTelegramSpecial(direction: ChannelDirection, rate: number): Promise<Preview | { error: string }> {
  await requireAdmin();
  try {
    const way = asDirection(direction), rates = await dayRates(sydneyClock(new Date()).date);
    if (!rates) return { error: "Save today's rates first: the special rate is shown against them." };
    const problem = specialError(way, rate, rates);
    if (problem) return { error: problem };
    const special = { direction: way, rate, daily: rates[way].rate };
    return await preview(await renderSpecialImage(special), specialCaption(special));
  } catch (error) { return failure(error); }
}

export async function postTelegramSpecial(direction: ChannelDirection, rate: number): Promise<Result | { error: string }> {
  const admin = await requireAdmin();
  try {
    const result = await postSpecial(channelDeps(), asDirection(direction), rate);
    await audit(admin, "TELEGRAM_SPECIAL_POSTED", { ...result, direction, rate });
    return result;
  } catch (error) { return failure(error); }
}

/** Takes a special rate that has ended out of the channel. */
export async function removeTelegramSpecial(id: string): Promise<{ error?: string }> {
  const admin = await requireAdmin();
  try {
    if (!canPostFromHere()) throw new Error("Only the live site can change the channel.");
    const { data, error } = await channelDb().from("telegram_channel_posts").select("id,message_id").eq("id", id).eq("kind", "special").eq("status", "sent").single();
    if (error) throw error;
    await deletePost(Number(data.message_id));
    await channelDeps().update(data.id, { status: "removed" });
    await audit(admin, "TELEGRAM_SPECIAL_REMOVED", { messageId: data.message_id });
    return {};
  } catch (error) { return failure(error); }
}
