/**
 * Settings for the website's chat assistant ("دستیار زرمان").
 *
 * The assistant is off until ANTHROPIC_API_KEY is set in the deployment, so this
 * code can ship before the key exists: no button, no inline box, and the API
 * answers 503. ZARMAN_ASSISTANT=off turns it off again without removing the key.
 */

export type AssistantLocale = "fa" | "en";

/**
 * Default model: the light one, chosen for its price (about a fortieth of claude-opus-5-6 per token).
 * ZARMAN_ASSISTANT_MODEL overrides it, for example with claude-sonnet-5-6 or claude-opus-5-6.
 */
export const DEFAULT_ASSISTANT_MODEL = "claude-haiku-5-5";

export const ASSISTANT_LIMITS = {
  /** Characters in one visitor message (the input box stops at this length too). */
  messageChars: 1000,
  /** Earlier questions, each with its answer, that go along with a new one. Older ones stay in the window only. */
  historyTurns: 8,
  /** Characters of those earlier turns; the oldest drop out first. */
  historyChars: 16_000,
  /** Characters of one earlier answer kept in the history. */
  answerChars: 4_000,
} as const;

export function isAssistantEnabled(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim()) && process.env.ZARMAN_ASSISTANT?.trim().toLowerCase() !== "off";
}

export function assistantModel(): string {
  return process.env.ZARMAN_ASSISTANT_MODEL?.trim() || DEFAULT_ASSISTANT_MODEL;
}

/** The larger models can hand a declined question to another model on Anthropic's side; Haiku has no such fallback. */
export const hasRefusalFallback = (model: string) => !model.includes("haiku");

type Effort = "low" | "medium" | "high";
/** Haiku thinks a little before it answers, so it keeps to the rules; that costs next to nothing. The larger models answer at low effort. */
export function assistantEffort(model: string): Effort {
  const value = process.env.ZARMAN_ASSISTANT_EFFORT?.trim().toLowerCase();
  if (value === "low" || value === "medium" || value === "high") return value;
  return model.includes("haiku") ? "medium" : "low";
}

/** Sign-in pages keep their own design: no assistant there at all. */
const OFF_SECTIONS = ["login", "register", "forgot-password", "reset-password", "auth", "lottie-preview"];
/** The account area keeps the corner button on the other side (Persian left, English right), above its phone menu. */
const DASHBOARD_SECTIONS = ["dashboard"];

export type AssistantPlacement = "corner" | "dashboard" | "off";

export function assistantPlacement(pathname: string): AssistantPlacement {
  const section = pathname.split("/")[2] ?? "";
  if (OFF_SECTIONS.includes(section)) return "off";
  return DASHBOARD_SECTIONS.includes(section) ? "dashboard" : "corner";
}
