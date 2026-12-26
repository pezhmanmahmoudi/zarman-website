import { services } from "@/data/services";
import { blogPosts } from "@/data/blog-posts";
import { ASSISTANT_LIMITS, type AssistantLocale } from "./config";
import { maskBankNumbers } from "./mask";

export type ChatTurn = { role: "user" | "assistant"; content: string };
export type AssistantRequest = { locale: AssistantLocale; path: string; messages: ChatTurn[] };

const PATH = /^\/(fa|en)(\/[a-z0-9\-/]*)?$/i;

/** The page address the model may see. A dashboard address can hold a request's id, so only its first part goes along. */
function pagePath(path: unknown, locale: AssistantLocale): string {
  if (typeof path !== "string" || path.length > 160 || !PATH.test(path)) return `/${locale}`;
  const [, language, section] = path.split("/");
  return section === "dashboard" ? `/${language}/dashboard` : path;
}

/** The newest question with as many whole earlier exchanges as fit; a long chat never gets turned away. */
function recentTurns(turns: ChatTurn[]): ChatTurn[] {
  let start = turns.length - 1;
  let total = 0;
  for (let index = start - 2, pairs = 0; index >= 0 && pairs < ASSISTANT_LIMITS.historyTurns; index -= 2, pairs += 1) {
    total += turns[index].content.length + turns[index + 1].content.length;
    if (total > ASSISTANT_LIMITS.historyChars) break;
    start = index;
  }
  return turns.slice(start);
}

/** Checks what the browser sent. Returns null for anything malformed; the route answers 400. */
export function parseAssistantRequest(body: unknown): AssistantRequest | null {
  if (!body || typeof body !== "object") return null;
  const { locale, path, messages } = body as Record<string, unknown>;
  if (locale !== "fa" && locale !== "en") return null;
  // Questions and answers take turns, and the last one is the question to answer.
  if (!Array.isArray(messages) || messages.length % 2 === 0 || messages.length > 60) return null;

  const turns: ChatTurn[] = [];
  for (const [index, item] of messages.entries()) {
    if (!item || typeof item !== "object") return null;
    const { role, content } = item as Record<string, unknown>;
    if (role !== (index % 2 === 0 ? "user" : "assistant") || typeof content !== "string") return null;
    const text = content.trim();
    if (!text) return null;
    if (role === "user" && text.length > ASSISTANT_LIMITS.messageChars) return null;
    turns.push(role === "user"
      ? { role: "user", content: maskBankNumbers(text, locale) }
      : { role: "assistant", content: text.slice(0, ASSISTANT_LIMITS.answerChars) });
  }
  return { locale, path: pagePath(path, locale), messages: recentTurns(turns) };
}

/** The page the visitor is on, named from the site's own data rather than from the browser. */
export function pageTitle(path: string): string | undefined {
  const [, locale, section, slug] = path.split("/");
  if (section === "services" && slug) return services.find((s) => s.locale === locale && s.slug === slug)?.title;
  if (section === "blog" && slug) return blogPosts.find((p) => p.locale === locale && p.slug === slug)?.title;
  const names: Record<string, [string, string]> = {
    "": ["صفحهٔ اصلی", "Home page"], rates: ["نرخ دلار استرالیا", "AUD rate"], services: ["خدمات", "Services"],
    about: ["دربارهٔ زرمان", "About Zarman"], blog: ["راهنماها", "Guides"], legal: ["صفحه‌های حقوقی", "Legal pages"],
    dashboard: ["داشبورد حساب کاربری", "Account dashboard"],
  };
  const name = names[section ?? ""];
  return name ? name[locale === "fa" ? 0 : 1] : undefined;
}
