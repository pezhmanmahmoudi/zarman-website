import { useCallback, useEffect, useRef, useState } from "react";
import { pageGroup } from "@/lib/analytics/attribution";
import { trackSiteEvent } from "@/lib/analytics/track";
import { ASSISTANT_LIMITS } from "@/lib/assistant/config";
import type { AssistantEvent, TransferEstimate } from "@/lib/assistant/events";
import { maskBankNumbers } from "@/lib/assistant/mask";

export type ErrorCode = "failed" | "cut" | "busy" | "limited" | "unavailable" | "refusal";
export type Turn = {
  id: string;
  role: "user" | "assistant";
  content: string;
  state: "done" | "streaming" | "error";
  error?: ErrorCode;
  estimates?: TransferEstimate[];
  next?: string[];
  rated?: "up" | "down";
};

/** Exchanges kept in this tab; the API only ever sees the latest few of them. */
const KEPT_TURNS = 80;
const storageKey = (locale: string) => `zarman-assistant-v2:${locale}`;
const newId = () => Math.random().toString(36).slice(2, 10);

/** Questions with their finished answers; a question whose answer failed or never started drops out. */
function answered(list: Turn[]): Turn[] {
  const kept: Turn[] = [];
  for (let index = 0; index < list.length - 1; index += 1) {
    const turn = list[index];
    const next = list[index + 1];
    if (turn.role === "user" && next.role === "assistant" && next.state === "done" && next.content) {
      kept.push(turn, next);
      index += 1;
    }
  }
  return kept;
}

function load(locale: string): Turn[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey(locale)) ?? "[]");
    return Array.isArray(saved) ? answered(saved.filter((turn: Turn) => turn && typeof turn.content === "string")) : [];
  } catch {
    return [];
  }
}

type Options = {
  locale: "fa" | "en";
  pathname: string;
  /** An answer has arrived in full, or failed. */
  onSettled: () => void;
  /** The visitor stopped an answer before it began: their question goes back into the box. */
  onReturned: (question: string) => void;
};

/** The conversation behind the chat window. It stays in this tab (sessionStorage) and is never stored on the server. */
export function useConversation({ locale, pathname, onSettled, onReturned }: Options) {
  const [turns, setTurns] = useState<Turn[]>(() => load(locale));
  const [previous, setPrevious] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      const done = answered(turns).slice(-KEPT_TURNS);
      if (done.length) sessionStorage.setItem(storageKey(locale), JSON.stringify(done));
      else sessionStorage.removeItem(storageKey(locale));
    } catch { /* private mode: the conversation simply isn't kept */ }
  }, [turns, locale]);

  // Changing the site's language takes this conversation away: end an answer that nobody will read.
  // The check a moment later leaves it alone when React only re-mounts the window in development.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const running = controller.current;
      window.setTimeout(() => { if (!mounted.current) running?.abort(); });
    };
  }, []);

  const change = useCallback((id: string, next: Partial<Turn>) => {
    setTurns((list) => list.map((turn) => (turn.id === id ? { ...turn, ...next } : turn)));
  }, []);

  const send = useCallback(async (text: string, entry: string, base?: Turn[]) => {
    const question = maskBankNumbers(text.trim().slice(0, ASSISTANT_LIMITS.messageChars), locale);
    if (!question || controller.current) return;
    const history = answered(base ?? turns);
    const user: Turn = { id: newId(), role: "user", content: question, state: "done" };
    const answer: Turn = { id: newId(), role: "assistant", content: "", state: "streaming" };
    const abort = new AbortController();
    controller.current = abort;
    setTurns([...history, user, answer]);
    setPrevious([]);
    setBusy(true);
    trackSiteEvent("Assistant question", { entry, page: pageGroup(pathname) });

    let received = "";
    const estimates: TransferEstimate[] = [];
    let next: string[] | undefined;
    const outcome: { ended?: "done" | ErrorCode } = {};

    // Words arrive many times a second: show them once a frame.
    let frame = 0;
    const paint = () => {
      frame = 0;
      change(answer.id, { content: received, estimates: estimates.length ? [...estimates] : undefined });
    };
    const read = (line: string) => {
      if (!line.trim()) return;
      const event = JSON.parse(line) as AssistantEvent;
      if (event.type === "text") received += event.text;
      else if (event.type === "estimate") estimates.push(event.estimate);
      else if (event.type === "done") { outcome.ended = "done"; next = event.next; }
      else if (event.type === "refusal") outcome.ended = "refusal";
      else outcome.ended = event.code;
      if (!frame) frame = window.requestAnimationFrame(paint);
    };

    try {
      const messages = [...history.slice(-2 * ASSISTANT_LIMITS.historyTurns), user].map(({ role, content }) => ({ role, content }));
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale, path: pathname, messages }),
        signal: abort.signal,
      });
      if (!response.ok || !response.body) {
        outcome.ended = response.status === 429 ? "limited" : response.status === 503 ? "unavailable" : "failed";
      } else {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          lines.forEach(read);
        }
      }
    } catch { /* aborted, offline or cut off: settled below from what arrived */ }

    window.cancelAnimationFrame(frame);
    // "New conversation" has already moved on from this answer.
    if (controller.current !== abort) return;
    controller.current = null;
    setBusy(false);

    const content = received.trim();
    if (abort.signal.aborted && !content) {
      setTurns((list) => list.filter((turn) => turn.id !== answer.id && turn.id !== user.id));
      onReturned(question);
      return;
    }
    const shown = { content, estimates: estimates.length ? estimates : undefined };
    const result = abort.signal.aborted ? "done" : outcome.ended ?? "failed";
    if (result === "done") change(answer.id, { ...shown, state: "done", next });
    else if (result === "refusal") change(answer.id, { content: "", estimates: undefined, state: "error", error: "refusal" });
    else change(answer.id, { ...shown, state: "error", error: content && result === "failed" ? "cut" : result });
    onSettled();
  }, [turns, locale, pathname, change, onSettled, onReturned]);

  const stop = useCallback(() => controller.current?.abort(), []);

  const retry = useCallback((id: string) => {
    const index = turns.findIndex((turn) => turn.id === id);
    const asked = turns[index - 1];
    if (asked?.role === "user") void send(asked.content, "retry", turns.slice(0, index - 1));
  }, [turns, send]);

  const restart = useCallback(() => {
    const running = controller.current;
    controller.current = null;
    running?.abort();
    setBusy(false);
    setPrevious(answered(turns));
    setTurns([]);
  }, [turns]);

  /** Undoes a "new conversation" pressed by mistake. */
  const restore = useCallback(() => {
    setTurns(previous);
    setPrevious([]);
  }, [previous]);

  const rate = useCallback((id: string, rated: "up" | "down") => {
    change(id, { rated });
    trackSiteEvent("Assistant feedback", { helpful: rated === "up" ? "yes" : "no", page: pageGroup(pathname) });
  }, [change, pathname]);

  return { turns, previous, busy, send, stop, retry, restart, restore, rate };
}
