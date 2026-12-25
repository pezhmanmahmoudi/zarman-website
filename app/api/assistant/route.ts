import Anthropic from "@anthropic-ai/sdk";
import type { NextRequest } from "next/server";
import { assistantEffort, assistantModel, isAssistantEnabled, type AssistantLocale } from "@/lib/assistant/config";
import { parseAssistantRequest, pageTitle } from "@/lib/assistant/conversation";
import { ESTIMATE_TOOL, parseEstimateInput, runEstimate } from "@/lib/assistant/estimate";
import { buildKnowledge } from "@/lib/assistant/knowledge";
import { describeLiveFacts, getLiveData, type LiveData } from "@/lib/assistant/live-facts";
import { assistantRules } from "@/lib/assistant/prompt";
import { takeAssistantSlot } from "@/lib/assistant/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Event =
  | { type: "text"; text: string }
  | { type: "done" }
  | { type: "refusal" }
  | { type: "error"; code: "busy" | "failed" };

const MAX_TOOL_ROUNDS = 3;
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

/** Only this website's own pages may use the assistant. */
function sameSite(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    return new URL(origin).host === host;
  } catch {
    return false;
  }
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

  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort());
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Event) => {
        if (!abort.signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      let wroteText = false;
      try {
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          const response = anthropic().beta.messages.stream({
            model: assistantModel(),
            max_tokens: 4096,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { effort: assistantEffort() },
            system,
            tools: TOOLS,
            messages,
          }, { signal: abort.signal });

          for await (const event of response) {
            if (event.type === "content_block_start" && event.content_block.type === "text" && wroteText) {
              send({ type: "text", text: "\n\n" });
            } else if (event.type === "content_block_delta" && event.delta.type === "text_delta" && event.delta.text) {
              wroteText = true;
              send({ type: "text", text: event.delta.text });
            }
          }
          const message = await response.finalMessage();
          console.info(JSON.stringify({
            event: "assistant_reply", model: message.model, stop: message.stop_reason, round,
            input: message.usage.input_tokens, cache_read: message.usage.cache_read_input_tokens,
            cache_write: message.usage.cache_creation_input_tokens, output: message.usage.output_tokens,
          }));

          if (message.stop_reason === "refusal") { send({ type: "refusal" }); break; }
          // Run tools only on a real tool_use stop; after a fallback an end_turn can still hold a declined call.
          if (message.stop_reason !== "tool_use") break;
          const results: Anthropic.Beta.BetaToolResultBlockParam[] = message.content
            .filter((block): block is Anthropic.Beta.BetaToolUseBlock => block.type === "tool_use")
            .map((block) => {
              const parsed = block.name === ESTIMATE_TOOL.name ? parseEstimateInput(block.input) : null;
              return parsed
                ? { type: "tool_result", tool_use_id: block.id, content: runEstimate(parsed, data) }
                : { type: "tool_result", tool_use_id: block.id, content: "Invalid input: give direction, a positive amount and currency.", is_error: true };
            });
          messages.push({ role: "assistant", content: message.content }, { role: "user", content: results });
        }
        send({ type: "done" });
      } catch (error) {
        if (!abort.signal.aborted) {
          const busy = error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError || error instanceof Anthropic.APIConnectionTimeoutError;
          if (error instanceof Anthropic.AuthenticationError) console.error("assistant: the Anthropic API key was rejected");
          else if (error instanceof Anthropic.APIError) console.error(`assistant: API error ${error.status ?? "?"}`);
          else console.error("assistant: request failed");
          send({ type: "error", code: busy ? "busy" : "failed" });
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
