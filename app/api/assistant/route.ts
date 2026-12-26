import Anthropic from "@anthropic-ai/sdk";
import type { NextRequest } from "next/server";
import { assistantEffort, assistantModel, hasRefusalFallback, isAssistantEnabled, type AssistantLocale } from "@/lib/assistant/config";
import { parseAssistantRequest, pageTitle } from "@/lib/assistant/conversation";
import { ESTIMATE_TOOL, parseEstimateInput, runEstimate } from "@/lib/assistant/estimate";
import type { AssistantEvent } from "@/lib/assistant/events";
import { FollowUpFilter } from "@/lib/assistant/follow-ups";
import { buildKnowledge } from "@/lib/assistant/knowledge";
import { describeLiveFacts, getLiveData, type LiveData } from "@/lib/assistant/live-facts";
import { assistantRules } from "@/lib/assistant/prompt";
import { takeAssistantSlot } from "@/lib/assistant/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Requests to the model for one question: tool calls, then the answer. The last one may not call a tool. */
const MAX_ROUNDS = 4;
const TOOLS = [ESTIMATE_TOOL] as Anthropic.Beta.BetaTool[];

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ maxRetries: 1, timeout: 45_000 }));

/** Rules + knowledge for one language, rebuilt only when the fee settings change. */
const staticPrompts = new Map<string, string>();
function staticPrompt(locale: AssistantLocale, data: LiveData): string {
  const key = `${locale}:${JSON.stringify(data.finance)}`;
  let text = staticPrompts.get(key);
  if (!text) {
    text = `${assistantRules(locale)}\n\n${buildKnowledge(locale, data.finance)}`;
    if (staticPrompts.size > 8) staticPrompts.clear();
    staticPrompts.set(key, text);
  }
  return text;
}

function visitorKey(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
}

/** Only this website's own pages may use the assistant. Browsers name the page's origin on every POST. */
function sameSite(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return request.headers.get("sec-fetch-site") === "same-origin";
  try {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** What went wrong, in the terms the window can act on: ask again soon, ask again, or go to the team. */
function errorCode(error: unknown): "busy" | "failed" | "unavailable" {
  if (error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError || error instanceof Anthropic.APIConnectionTimeoutError) return "busy";
  // A rejected key, an empty balance or a wrong model name: asking again cannot help.
  if (error instanceof Anthropic.APIError && error.status && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 409) return "unavailable";
  return "failed";
}

const json = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

export async function POST(request: NextRequest) {
  if (!isAssistantEnabled()) return json(503, { error: "unavailable" });
  if (!sameSite(request)) return json(403, { error: "forbidden" });

  const raw = await request.text();
  if (raw.length > 64_000) return json(413, { error: "too_large" });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json(400, { error: "invalid" }); }
  const input = parseAssistantRequest(body);
  if (!input) return json(400, { error: "invalid" });

  const slot = takeAssistantSlot(visitorKey(request));
  if (!slot.ok) return json(429, { error: "busy" }, { "Retry-After": String(slot.retryAfter) });

  const data = await getLiveData();
  const system: Anthropic.Beta.BetaTextBlockParam[] = [
    { type: "text", text: staticPrompt(input.locale, data), cache_control: { type: "ephemeral" } },
    { type: "text", text: describeLiveFacts(data, { path: input.path, title: pageTitle(input.path) }) },
  ];
  const messages: Anthropic.Beta.BetaMessageParam[] = input.messages.map((turn) => ({ role: turn.role, content: turn.content }));

  const model = assistantModel();
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort());
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: AssistantEvent) => {
        if (!abort.signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      /** The visitor has words on screen already. */
      let wrote = false;

      /** One request to the model, its words streamed out as they come. */
      const ask = async (round: number) => {
        const followUps = new FollowUpFilter();
        let wroteThisRound = false;
        const say = (text: string) => {
          if (!text) return;
          // Words after a tool call start a new paragraph.
          send({ type: "text", text: wrote && !wroteThisRound ? `\n\n${text}` : text });
          wrote = wroteThisRound = true;
        };
        const response = anthropic().beta.messages.stream({
          model,
          max_tokens: 4096,
          ...(hasRefusalFallback(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
          output_config: { effort: assistantEffort(model) },
          system,
          tools: TOOLS,
          ...(round === MAX_ROUNDS - 1 ? { tool_choice: { type: "none" as const } } : {}),
          messages,
        }, { signal: abort.signal });
        for await (const event of response) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") say(followUps.push(event.delta.text));
        }
        const message = await response.finalMessage();
        const { text, next } = followUps.end();
        say(text);
        console.info(JSON.stringify({
          event: "assistant_reply", model: message.model, stop: message.stop_reason, round,
          input: message.usage.input_tokens, cache_read: message.usage.cache_read_input_tokens,
          cache_write: message.usage.cache_creation_input_tokens, output: message.usage.output_tokens,
        }));
        return { message, next, wroteThisRound };
      };

      const answer = async (): Promise<AssistantEvent> => {
        for (let round = 0; round < MAX_ROUNDS; round++) {
          const { message, next, wroteThisRound } = await ask(round);
          if (message.stop_reason === "refusal") return { type: "refusal" };
          // The tool call broke its schema: drop that reply and ask again, unless the visitor has read part of it.
          if (message.stop_reason === "schema_enforcement_failed") {
            if (wroteThisRound) break;
            continue;
          }
          // Run tools only on a real tool_use stop; after a fallback an end_turn can still hold a declined call.
          if (message.stop_reason !== "tool_use") {
            if (!wrote) break;
            return { type: "done", ...(next.length ? { next } : {}) };
          }
          const results: Anthropic.Beta.BetaToolResultBlockParam[] = message.content
            .filter((block): block is Anthropic.Beta.BetaToolUseBlock => block.type === "tool_use")
            .map((block) => {
              const parsed = block.name === ESTIMATE_TOOL.name ? parseEstimateInput(block.input) : null;
              if (!parsed) return { type: "tool_result", tool_use_id: block.id, content: "Invalid input: give direction, a positive amount and currency.", is_error: true };
              const { result, estimate } = runEstimate(parsed, data);
              if (estimate) send({ type: "estimate", estimate });
              return { type: "tool_result", tool_use_id: block.id, content: result };
            });
          messages.push({ role: "assistant", content: message.content }, { role: "user", content: results });
        }
        // No answer in the end: say so, rather than closing on an empty bubble.
        return { type: "error", code: "failed" };
      };

      try {
        send(await answer());
      } catch (error) {
        if (!abort.signal.aborted) {
          if (error instanceof Anthropic.APIError) console.error(`assistant: API error ${error.status ?? "without a status"} ${error.type ?? ""}`.trim());
          else console.error("assistant: request failed");
          send({ type: "error", code: errorCode(error) });
        }
      } finally {
        try { controller.close(); } catch { /* already closed by the client leaving */ }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
      "X-Robots-Tag": "noindex",
    },
  });
}
