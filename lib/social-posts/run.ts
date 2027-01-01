import { ratesKey, rateWarning, specialError, STICKER_HOUR, STICKER_LATEST_HOUR, sydneyClock, type DayRates } from "./rules";
import type { ChannelDirection, ChannelRates, SpecialRate } from "./images";

/**
 * What goes out and when. The same rules run once per place: the Telegram channel, and the
 * Instagram and Facebook stories. In each place a day gets at most one sticker and one rate
 * post: a post is claimed in the database before it is sent, and later rate changes replace
 * what it shows.
 */
export type Place = "telegram" | "instagram" | "facebook";
export type PostKind = "sticker" | "rate" | "special";
export type PostPayload = { key?: string; hold?: string | null; error?: string | null; special?: SpecialRate };
export type ChannelPost = {
  id: string; post_date: string; place: Place; kind: PostKind; status: "pending" | "sending" | "sent" | "removed";
  message_id: string | null; payload: PostPayload; updated_at: string;
};
/** installed: false until the database tables exist (migration 85); nothing is posted before that. */
export type ChannelSettings = { installed: boolean; sticker_enabled: boolean; rates_enabled: boolean };

export type Outcome =
  | "off" | "wrong_site" | "no_rate" | "closed" | "waiting" | "held" | "unconfirmed" | "removed"
  | "unchanged" | "sent" | "updated" | "failed" | "too_early" | "too_late";
export type Result = { outcome: Outcome; detail?: string; messageId?: string };

export type PlaceResult = Result & { place: Place };

export type ChannelDeps = {
  now(): Date;
  canPost(): boolean;
  settings(): Promise<ChannelSettings>;
  rates(date: string): Promise<DayRates | null>;
  find(date: string, kind: "sticker" | "rate"): Promise<ChannelPost | null>;
  specials(date: string): Promise<ChannelPost[]>;
  /** Starts a post: a new "sending" row, or the day's "pending" one turned into it. Null when someone else has it. */
  claim(date: string, kind: PostKind, payload: PostPayload): Promise<ChannelPost | null>;
  /** Notes why the day's post is not out yet, without ever touching one that is out. */
  park(date: string, kind: "sticker" | "rate", payload: PostPayload): Promise<void>;
  /** Marks the post that is out as being changed. False when another change is under way: that one picks up the latest rates. */
  startEdit(post: ChannelPost): Promise<boolean>;
  update(id: string, patch: Partial<Pick<ChannelPost, "status" | "message_id" | "payload">>): Promise<void>;
  sticker(date: string): Promise<Buffer>;
  sendSticker(file: Buffer): Promise<string>;
  sendRates(rates: ChannelRates): Promise<string>;
  /** Makes the post that is out show these rates, and answers with its id: a new one where a post cannot be edited. */
  editRates(messageId: string, rates: ChannelRates): Promise<string>;
  sendSpecial(special: SpecialRate): Promise<string>;
};

/** Certainly nothing was posted. Any other error may have come after the post went out. */
export class NotSent extends Error {}

const messageOf = (error: unknown) => error instanceof Error ? error.message : "Unknown error";

/** Sends a claimed post. After an unclear failure the row stays "sending", so it is never sent twice by itself. */
async function deliver(deps: ChannelDeps, post: ChannelPost, payload: PostPayload, send: () => Promise<string>): Promise<Result> {
  let messageId: string;
  try {
    messageId = await send();
  } catch (error) {
    const refused = error instanceof NotSent;
    await deps.update(post.id, { status: refused ? "pending" : "sending", payload: { ...payload, error: messageOf(error) } });
    return { outcome: refused ? "failed" : "unconfirmed", detail: messageOf(error) };
  }
  await deps.update(post.id, { status: "sent", message_id: messageId, payload });
  return { outcome: "sent", messageId };
}

/** The date sticker. Without `force` it only goes out in the morning and while the switch is on. */
export async function postSticker(deps: ChannelDeps, { force = false } = {}): Promise<Result> {
  if (!deps.canPost()) return { outcome: "wrong_site" };
  const { date, hour } = sydneyClock(deps.now());
  if (!force) {
    if (!(await deps.settings()).sticker_enabled) return { outcome: "off" };
    if (hour < STICKER_HOUR) return { outcome: "too_early" };
    if (hour >= STICKER_LATEST_HOUR) return { outcome: "too_late" };
  }
  const existing = await deps.find(date, "sticker");
  if (existing && existing.status !== "pending") return { outcome: existing.status === "sent" ? "unchanged" : existing.status === "removed" ? "removed" : "unconfirmed" };
  let file: Buffer;
  try {
    file = await deps.sticker(date);
  } catch (error) {
    await deps.park(date, "sticker", { error: messageOf(error) });
    return { outcome: "failed", detail: messageOf(error) };
  }
  const post = await deps.claim(date, "sticker", {});
  return post ? deliver(deps, post, {}, () => deps.sendSticker(file)) : { outcome: "unconfirmed" };
}

/**
 * The day's rates: the first save posts them, later ones change the same post.
 * `approvedKey` is the numbers an admin looked at and approved in spite of a warning;
 * `force` posts them whatever the switch and the clock say. `onlyStarted` carries on with rates
 * that a save already put in line (or posted), and never starts a post by itself.
 */
export async function syncRates(deps: ChannelDeps, { force = false, onlyStarted = false, approvedKey }: { force?: boolean; onlyStarted?: boolean; approvedKey?: string } = {}, round = 0): Promise<Result> {
  if (!deps.canPost()) return { outcome: "wrong_site" };
  const settings = await deps.settings();
  if (!force && !settings.rates_enabled) return { outcome: "off" };
  const { date, hour } = sydneyClock(deps.now());
  const rates = await deps.rates(date);
  if (!rates) return { outcome: "no_rate" };
  const key = ratesKey(rates);
  const post = await deps.find(date, "rate");
  if (!post && onlyStarted) return { outcome: "no_rate" };
  const live = post?.status === "sent" && post.message_id !== null ? post : null;
  if (post?.status === "removed") return { outcome: "removed" };
  if (post && !live && post.status !== "pending") return { outcome: "unconfirmed" };

  if (live && live.payload.key === key) {
    if (live.payload.hold || live.payload.error) await deps.update(live.id, { payload: { key } });
    return { outcome: "unchanged", messageId: live.message_id! };
  }
  // A post that is already out must still say that both directions have closed since.
  if (!live && !rates.ir_au.open && !rates.au_ir.open) {
    await deps.park(date, "rate", {});
    return { outcome: "closed" };
  }

  const warning = rateWarning(rates);
  if (warning && approvedKey !== key) {
    if (live) await deps.update(live.id, { payload: { ...live.payload, hold: warning } });
    else await deps.park(date, "rate", { hold: warning });
    return { outcome: "held", detail: warning };
  }
  // The sticker opens the day, so an early save waits for it.
  if (!live && !force && settings.sticker_enabled && hour < STICKER_HOUR) {
    await deps.park(date, "rate", {});
    return { outcome: "waiting" };
  }

  let result: Result;
  if (live) {
    // One change at a time: a story is replaced by a new one, and two at once would leave an extra one behind.
    if (!await deps.startEdit(live)) return { outcome: "unconfirmed" };
    try {
      const messageId = await deps.editRates(live.message_id!, rates);
      await deps.update(live.id, { status: "sent", message_id: messageId, payload: { key } });
      result = { outcome: "updated", messageId };
    } catch (error) {
      await deps.update(live.id, { status: "sent", payload: { ...live.payload, error: messageOf(error) } });
      return { outcome: "failed", detail: messageOf(error) };
    }
  } else {
    const claimed = await deps.claim(date, "rate", { key });
    if (!claimed) return { outcome: "unconfirmed" };
    result = await deliver(deps, claimed, { key }, () => deps.sendRates(rates));
    if (result.outcome !== "sent") return result;
  }
  // A save that landed while this one was being sent found the post busy; pick its numbers up here.
  const latest = round < 2 ? await deps.rates(date) : null;
  if (latest && ratesKey(latest) !== key) {
    const again = await syncRates(deps, { force }, round + 1);
    return again.outcome === "unchanged" ? result : again;
  }
  return result;
}

/** The morning call: the sticker, then any rates saved before it. */
export async function morningRun(deps: ChannelDeps) {
  const sticker = await postSticker(deps);
  // If the sticker failed, the rates still go out: customers need those more.
  const rates = sticker.outcome === "too_early" ? { outcome: "waiting" as const } : await syncRates(deps, { onlyStarted: true });
  return { sticker, rates };
}

/** Announces a special rate. Only ever called by an admin's own press of the button. */
export async function postSpecial(deps: ChannelDeps, direction: ChannelDirection, rate: number): Promise<Result> {
  if (!deps.canPost()) return { outcome: "wrong_site" };
  const { date } = sydneyClock(deps.now());
  const rates = await deps.rates(date);
  if (!rates) return { outcome: "no_rate" };
  const problem = specialError(direction, rate, rates);
  if (problem) return { outcome: "failed", detail: problem };
  const twin = (await deps.specials(date)).find(({ status, payload: { special } }) =>
    (status === "sent" || status === "sending") && special?.direction === direction && special.rate === rate);
  if (twin) return { outcome: twin.status === "sent" ? "unchanged" : "unconfirmed", detail: "This special rate was already announced today." };
  const payload = { special: { direction, rate, daily: rates[direction].rate } };
  const post = await deps.claim(date, "special", payload);
  return post ? deliver(deps, post, payload, () => deps.sendSpecial(payload.special)) : { outcome: "unconfirmed" };
}
