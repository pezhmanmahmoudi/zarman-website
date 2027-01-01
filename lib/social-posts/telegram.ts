import "server-only";
import { NotSent } from "./run";

const CHANNEL = "@ZarmanEx";

/** The channel's own bot if one is set, otherwise the bot that sends the admin alerts. */
const token = () => process.env.TELEGRAM_CHANNEL_BOT_TOKEN?.trim() || process.env.TELEGRAM_BOT_TOKEN?.trim() || "";

type Fields = Record<string, string | number | boolean | object>;
type Upload = { field: string; file: Buffer; name: string; type: string };

async function call<T>(method: string, fields: Fields, upload?: Upload, wait = 20_000): Promise<T> {
  if (!token()) throw new NotSent("No Telegram bot token is set in Vercel.");
  const body = new FormData();
  body.set("chat_id", CHANNEL);
  for (const [key, value] of Object.entries(fields)) body.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  if (upload) body.set(upload.field, new Blob([new Uint8Array(upload.file)], { type: upload.type }), upload.name);
  const response = await fetch(`https://api.telegram.org/bot${token()}/${method}`, { method: "POST", body, signal: AbortSignal.timeout(wait) });
  const reply = await response.json().catch(() => null) as { ok?: boolean; result?: T; description?: string } | null;
  // A clear "no" means nothing was posted; a server error or an unreadable answer leaves that open.
  if (reply?.ok === false && response.status < 500) throw new NotSent(reply.description || `Telegram error ${response.status}`);
  if (!reply?.ok) throw new Error(`Telegram did not confirm (${response.status}).`);
  return reply.result as T;
}

/**
 * For whatever shows in the channel. A post that gets no answer cannot simply be sent again: it may
 * be there. So a harmless question goes first, repeated until Telegram answers it; while it does not,
 * nothing has been sent for certain. (The first special rate got no answer, 1 Jan 2027.)
 */
async function send<T>(method: string, fields: Fields, upload?: Upload, wait?: number): Promise<T> {
  for (let attempt = 1, answered = false; !answered; attempt++) {
    answered = await call("getMe", {}, undefined, 5_000).then(() => true, (error) => {
      if (error instanceof NotSent) throw error;
      return false;
    });
    if (!answered && attempt === 3) throw new NotSent("Telegram is not answering now, so nothing was sent. Try again in a few minutes.");
  }
  return call<T>(method, fields, upload, wait);
}

/** A picture at a public address, and the same one as a file. */
export type Picture = { url: string; file: Buffer };
/**
 * Telegram fetches the picture itself, so nothing big has to travel from here: both pictures the
 * live site uploaded (1 and 2 Jan 2027) got no answer, while small requests and Instagram, which
 * also fetches, went through. Only when Telegram says it cannot read the address is the file sent.
 */
const sendPicture = <T>(method: string, { url, file }: Picture, fields: (photo: string) => Fields) =>
  send<T>(method, fields(url), undefined, 30_000).catch((error: Error) => {
    if (!(error instanceof NotSent) || !/url|web.?page/i.test(error.message)) throw error;
    console.error("[social posts] Telegram could not fetch the picture, so it is uploaded", error.message);
    return call<T>(method, fields("attach://picture"), { field: "picture", file, name: "rate.jpg", type: "image/jpeg" }, 30_000);
  });

/** The channel's usual buttons: the website in green, then Telegram support in red and WhatsApp in blue. */
const buttons = (campaign: string) => ({ inline_keyboard: [
  [{ text: "وب‌سایت زرمان اکسچنج 🌐", url: `https://www.zarman.com.au/fa?utm_source=telegram&utm_campaign=${campaign}`, style: "success" }],
  [{ text: "پشتیبانی تلگرام 💬", url: "https://t.me/zarman_ex", style: "danger" }, { text: "واتس‌اپ 📞", url: "https://wa.me/61497851631", style: "primary" }],
] });

export const sendSticker = (file: Buffer) =>
  send<{ message_id: number }>("sendSticker", {}, { field: "sticker", file, name: "sticker.webm", type: "video/webm" });

export const sendPhoto = (picture: Picture, caption: string, campaign: string) =>
  sendPicture<{ message_id: number }>("sendPhoto", picture, (photo) => ({ photo, caption, parse_mode: "HTML", reply_markup: buttons(campaign) }));

export const replacePhoto = (messageId: string, picture: Picture, caption: string, campaign: string) =>
  sendPicture("editMessageMedia", picture, (media) => ({ message_id: Number(messageId), media: { type: "photo", media, caption, parse_mode: "HTML" }, reply_markup: buttons(campaign) }))
    .catch((error: Error) => { if (!/message is not modified/i.test(error.message)) throw error; });

export const deletePost = (messageId: string) => call("deleteMessage", { message_id: Number(messageId) });

/** Whether the bot may post in the channel, for the admin page. */
export async function channelConnection(): Promise<{ ok: boolean; detail: string }> {
  try {
    const id = Number(token().split(":")[0]);
    if (!id) return { ok: false, detail: "No Telegram bot token is set in Vercel." };
    const member = await call<{ status: string; can_post_messages?: boolean; user: { username?: string } }>("getChatMember", { user_id: id });
    const ok = member.status === "administrator" && member.can_post_messages === true; // a bot may always edit and delete its own posts
    return { ok, detail: ok ? `@${member.user.username} can post in ${CHANNEL}.` : `@${member.user.username} is not allowed to post in ${CHANNEL}.` };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "Telegram did not answer." };
  }
}
