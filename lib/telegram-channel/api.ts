import "server-only";
import { NotSent } from "./run";

export const CHANNEL_URL = "https://t.me/ZarmanEx";
const CHANNEL = "@ZarmanEx";

/** The channel's own bot if one is set, otherwise the bot that sends the admin alerts. */
const token = () => process.env.TELEGRAM_CHANNEL_BOT_TOKEN?.trim() || process.env.TELEGRAM_BOT_TOKEN?.trim() || "";

/** Test and preview sites share the live settings, so only the live site may post. */
export const canPostFromHere = () => process.env.VERCEL_ENV === "production";

type Fields = Record<string, string | number | boolean | object>;
type Upload = { field: string; file: Buffer; name: string; type: string };

async function call<T>(method: string, fields: Fields, upload?: Upload): Promise<T> {
  if (!token()) throw new NotSent("No Telegram bot token is set in Vercel.");
  const body = new FormData();
  body.set("chat_id", CHANNEL);
  for (const [key, value] of Object.entries(fields)) body.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  if (upload) body.set(upload.field, new Blob([new Uint8Array(upload.file)], { type: upload.type }), upload.name);
  const response = await fetch(`https://api.telegram.org/bot${token()}/${method}`, { method: "POST", body, signal: AbortSignal.timeout(20_000) });
  const reply = await response.json().catch(() => null) as { ok?: boolean; result?: T; description?: string } | null;
  // A clear "no" means nothing was posted; a server error or an unreadable answer leaves that open.
  if (reply?.ok === false && response.status < 500) throw new NotSent(reply.description || `Telegram error ${response.status}`);
  if (!reply?.ok) throw new Error(`Telegram did not confirm (${response.status}).`);
  return reply.result as T;
}

/** The channel's usual buttons: the website in green, then Telegram support in red and WhatsApp in blue. */
const buttons = (campaign: string) => ({ inline_keyboard: [
  [{ text: "وب‌سایت زرمان اکسچنج 🌐", url: `https://www.zarman.com.au/fa?utm_source=telegram&utm_campaign=${campaign}`, style: "success" }],
  [{ text: "پشتیبانی تلگرام 💬", url: "https://t.me/zarman_ex", style: "danger" }, { text: "واتس‌اپ 📞", url: "https://wa.me/61497851631", style: "primary" }],
] });

export const sendSticker = (file: Buffer) =>
  call<{ message_id: number }>("sendSticker", {}, { field: "sticker", file, name: "sticker.webm", type: "video/webm" });

export const sendPhoto = (file: Buffer, caption: string, campaign: string) =>
  call<{ message_id: number }>("sendPhoto", { caption, parse_mode: "HTML", reply_markup: buttons(campaign) }, { field: "photo", file, name: "rate.png", type: "image/png" });

export const replacePhoto = (messageId: number, file: Buffer, caption: string, campaign: string) =>
  call("editMessageMedia", { message_id: messageId, media: { type: "photo", media: "attach://photo", caption, parse_mode: "HTML" }, reply_markup: buttons(campaign) }, { field: "photo", file, name: "rate.png", type: "image/png" })
    .catch((error: Error) => { if (!/message is not modified/i.test(error.message)) throw error; });

export const deletePost = (messageId: number) => call("deleteMessage", { message_id: messageId });

/** Whether the bot may post in the channel, for the admin page. */
export async function channelConnection(): Promise<{ ok: boolean; detail: string }> {
  try {
    const id = Number(token().split(":")[0]);
    if (!id) return { ok: false, detail: "No Telegram bot token is set in Vercel." };
    const member = await call<{ status: string; can_post_messages?: boolean; can_edit_messages?: boolean; user: { username?: string } }>("getChatMember", { user_id: id });
    const ok = member.status === "administrator" && Boolean(member.can_post_messages && member.can_edit_messages);
    return { ok, detail: ok ? `@${member.user.username} can post in ${CHANNEL}.` : `@${member.user.username} is not allowed to post and edit in ${CHANNEL}.` };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "Telegram did not answer." };
  }
}
