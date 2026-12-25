import { services } from "@/data/services";
import { blogPosts } from "@/data/blog-posts";
import { ASSISTANT_LIMITS, type AssistantLocale } from "./config";

export type ChatTurn = { role: "user" | "assistant"; content: string };
export type AssistantRequest = { locale: AssistantLocale; path: string; messages: ChatTurn[] };

const PATH = /^\/(fa|en)(\/[a-z0-9\-/]*)?$/i;

/** Checks what the browser sent. Returns null for anything malformed; the route answers 400. */
export function parseAssistantRequest(body: unknown): AssistantRequest | null {
  if (!body || typeof body !== "object") return null;
  const { locale, path, messages } = body as Record<string, unknown>;
  if (locale !== "fa" && locale !== "en") return null;
  const safePath = typeof path === "string" && path.length <= 160 && PATH.test(path) ? path : `/${locale}`;
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > ASSISTANT_LIMITS.userTurns * 2) return null;

  const turns: ChatTurn[] = [];
  let total = 0;
  for (const item of messages) {
    if (!item || typeof item !== "object") return null;
    const { role, content } = item as Record<string, unknown>;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
    const text = role === "assistant" ? content.trim().slice(0, ASSISTANT_LIMITS.answerChars) : content.trim();
    if (!text) return null;
    if (role === "user" && text.length > ASSISTANT_LIMITS.messageChars) return null;
    total += text.length;
    turns.push({ role, content: text });
  }
  if (turns[0].role !== "user" || turns[turns.length - 1].role !== "user") return null;
  if (total > ASSISTANT_LIMITS.historyChars) return null;
  if (turns.filter((turn) => turn.role === "user").length > ASSISTANT_LIMITS.userTurns) return null;
  return { locale, path: safePath, messages: turns };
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
