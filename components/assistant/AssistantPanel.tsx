"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, RotateCcw, Square, X } from "lucide-react";
import { ASSISTANT_LIMITS, assistantPlacement } from "@/lib/assistant/config";
import { pageGroup } from "@/lib/analytics/attribution";
import { trackSiteEvent } from "@/lib/analytics/track";
import { buildWhatsAppUrl } from "@/lib/constants/contact";
import AnswerText from "./AnswerText";
import { assistantCopy, suggestionsFor } from "./copy";
import styles from "./Assistant.module.css";

type ErrorCode = "failed" | "busy" | "limited" | "unavailable" | "refusal";
type Turn = { id: string; role: "user" | "assistant"; content: string; state: "done" | "streaming" | "error"; error?: ErrorCode };
type Props = {
  locale: "fa" | "en";
  pathname: string;
  open: boolean;
  question: { text: string; id: number } | null;
  onClose: () => void;
};

const TELEGRAM_SUPPORT = "https://t.me/zarman_ex";
const storageKey = (locale: string) => `zarman-assistant-v1:${locale}`;
const newId = () => Math.random().toString(36).slice(2, 10);
const isPhone = () => window.matchMedia("(max-width: 640px)").matches;

function loadTurns(locale: string): Turn[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey(locale)) ?? "[]");
    return Array.isArray(saved) ? answered(saved.filter((turn: Turn) => turn && turn.state === "done" && typeof turn.content === "string")) : [];
  } catch {
    return [];
  }
}

/** Questions with their finished answers; a question whose answer failed or was stopped drops out. */
function answered(list: Turn[]): Turn[] {
  const kept: Turn[] = [];
  for (let index = 0; index < list.length - 1; index += 1) {
    const turn = list[index];
    const next = list[index + 1];
    if (turn.role === "user" && next.role === "assistant" && next.state === "done") {
      kept.push(turn, next);
      index += 1;
    }
  }
  return kept;
}

/** The chat window. Conversations stay in this tab only (sessionStorage) and are never stored on the server. */
export default function AssistantPanel({ locale, pathname, open, question, onClose }: Props) {
  const copy = assistantCopy(locale);
  const titleId = useId();
  const [turns, setTurns] = useState<Turn[]>(() => loadTurns(locale));
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stickRef = useRef(true);
  const handledQuestion = useRef<number | null>(null);
  /** Bumped by "new conversation", so an answer still arriving for the old one is dropped. */
  const generation = useRef(0);

  const userTurns = turns.filter((turn) => turn.role === "user").length;
  const full = userTurns >= ASSISTANT_LIMITS.userTurns;
  const whatsapp = buildWhatsAppUrl(locale === "en"
    ? "Hello, I'm messaging from the Zarman website and have a question."
    : "سلام، از طریق وب‌سایت زرمان پیام می‌دهم و سؤالی دارم.");

  useEffect(() => {
    try {
      const done = answered(turns);
      if (done.length) sessionStorage.setItem(storageKey(locale), JSON.stringify(done));
      else sessionStorage.removeItem(storageKey(locale));
    } catch { /* private mode: the conversation simply isn't kept */ }
  }, [turns, locale]);

  const update = (id: string, change: Partial<Turn> | ((turn: Turn) => Partial<Turn>)) =>
    setTurns((list) => list.map((turn) => (turn.id === id ? { ...turn, ...(typeof change === "function" ? change(turn) : change) } : turn)));

  const send = useCallback(async (text: string, entry: string, base?: Turn[]) => {
    const question = text.trim().slice(0, ASSISTANT_LIMITS.messageChars);
    if (!question || abortRef.current) return;
    const history = answered(base ?? turns);
    if (history.filter((turn) => turn.role === "user").length >= ASSISTANT_LIMITS.userTurns) return;
    const user: Turn = { id: newId(), role: "user", content: question, state: "done" };
    const answer: Turn = { id: newId(), role: "assistant", content: "", state: "streaming" };
    setTurns([...history, user, answer]);
    setDraft("");
    setBusy(true);
    stickRef.current = true;
    trackSiteEvent("Assistant question", { entry, page: pageGroup(pathname) });

    const controller = new AbortController();
    abortRef.current = controller;
    const round = generation.current;
    let received = "";
    let ended: "done" | ErrorCode = "failed";
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale, path: pathname, messages: [...history, user].map(({ role, content }) => ({ role, content })) }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        ended = response.status === 429 ? "limited" : response.status === 503 ? "unavailable" : "failed";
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
          for (const line of lines) {
            if (!line.trim()) continue;
            const event = JSON.parse(line) as { type: string; text?: string; code?: ErrorCode };
            if (event.type === "text" && event.text) {
              received += event.text;
              update(answer.id, { content: received });
            } else if (event.type === "done") ended = "done";
            else if (event.type === "refusal") ended = "refusal";
            else if (event.type === "error") ended = event.code === "busy" ? "busy" : "failed";
          }
        }
        if (ended === "failed" && received.trim() && !buffer) ended = "done";
      }
    } catch {
      if (controller.signal.aborted) ended = "done";
    } finally {
      abortRef.current = null;
      setBusy(false);
    }

    if (round !== generation.current) return;
    if (ended === "done" && received.trim()) update(answer.id, { content: received.trim(), state: "done" });
    else if (ended === "done") {
      // Stopped before any words arrived: give the question back for editing.
      setTurns((list) => list.filter((turn) => turn.id !== answer.id && turn.id !== user.id));
      setDraft(question);
    } else {
      update(answer.id, { state: "error", error: ended, content: ended === "refusal" ? "" : received });
    }
  }, [turns, locale, pathname]);

  // A question asked from a box on the page arrives with the window.
  useEffect(() => {
    if (!question || handledQuestion.current === question.id) return;
    handledQuestion.current = question.id;
    void send(question.text, "page");
  }, [question, send]);

  // Focus the box on computers; on phones wait for a tap so the keyboard doesn't jump up.
  useEffect(() => {
    if (open && !isPhone()) inputRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // On phones the window fills the screen; follow the visible area when the keyboard opens.
  useEffect(() => {
    const panel = panelRef.current;
    const viewport = window.visualViewport;
    if (!open || !panel || !viewport) return;
    const fit = () => {
      panel.style.setProperty("--vv-height", `${viewport.height}px`);
      panel.style.setProperty("--vv-top", `${viewport.offsetTop}px`);
    };
    fit();
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    return () => {
      viewport.removeEventListener("resize", fit);
      viewport.removeEventListener("scroll", fit);
    };
  }, [open]);

  // The box grows with the question, up to a few lines.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
  }, [draft, open]);

  // Keep the newest words in view unless the visitor has scrolled up to read.
  useLayoutEffect(() => {
    const log = logRef.current;
    if (log && stickRef.current) log.scrollTop = log.scrollHeight;
  }, [turns, open]);

  const onScroll = () => {
    const log = logRef.current;
    if (log) stickRef.current = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  };

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    void send(draft, "typed");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
  };

  const retry = (turn: Turn) => {
    const index = turns.findIndex((item) => item.id === turn.id);
    const asked = turns[index - 1];
    if (!asked || asked.role !== "user") return;
    void send(asked.content, "retry", turns.slice(0, index - 1));
  };

  const restart = () => {
    generation.current += 1;
    abortRef.current?.abort();
    setTurns([]);
    setDraft("");
    inputRef.current?.focus({ preventScroll: true });
  };

  const closeOnPhone = () => { if (isPhone()) onClose(); };
  const suggestions = suggestionsFor(pathname, locale);

  return (
    <section
      ref={panelRef}
      className={styles.panel}
      data-open={open ? "true" : "false"}
      data-placement={assistantPlacement(pathname)}
      hidden={!open}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      dir={locale === "fa" ? "rtl" : "ltr"}
      lang={locale}
    >
      <header className={styles.head}>
        <span className={styles.avatar} aria-hidden="true" />
        <div className={styles.headText}>
          <h2 id={titleId}>{copy.title}</h2>
          <p>{copy.subtitle}</p>
        </div>
        <div className={styles.headActions}>
          {turns.length > 0 && (
            <button type="button" className={styles.iconButton} onClick={restart} aria-label={copy.restart} title={copy.restart}>
              <RotateCcw size={17} strokeWidth={2} />
            </button>
          )}
          <button type="button" className={styles.iconButton} onClick={onClose} aria-label={copy.close} title={copy.close}>
            <X size={19} strokeWidth={2} />
          </button>
        </div>
      </header>

      <div ref={logRef} className={styles.log} role="log" aria-busy={busy} onScroll={onScroll}>
        <div className={`${styles.message} ${styles.fromAssistant}`}>
          <p>{copy.greeting}</p>
        </div>
        {turns.length === 0 && (
          <ul className={styles.chips} aria-label={copy.ask.suggestions}>
            {suggestions.map((text) => (
              <li key={text}>
                <button type="button" className={styles.chip} onClick={() => void send(text, "suggestion")}>{text}</button>
              </li>
            ))}
          </ul>
        )}
        {turns.map((turn) => turn.role === "user" ? (
          <div key={turn.id} className={`${styles.message} ${styles.fromVisitor}`}>
            <span className={styles.srOnly}>{copy.you}: </span>{turn.content}
          </div>
        ) : (
          <div key={turn.id} className={`${styles.message} ${styles.fromAssistant}`}>
            {turn.content && <AnswerText text={turn.content} onInternalLink={closeOnPhone} />}
            {turn.state === "streaming" && !turn.content && (
              <span className={styles.typing} role="status"><span className={styles.srOnly}>{copy.writing}</span><i /><i /><i /></span>
            )}
            {turn.state === "error" && turn.error && (
              <div className={styles.problem}>
                <p>{copy.errors[turn.error]}</p>
                {(turn.error === "failed" || turn.error === "busy" || turn.error === "limited") && (
                  <button type="button" className={styles.retry} onClick={() => retry(turn)}>{copy.retry}</button>
                )}
              </div>
            )}
          </div>
        ))}
        {full && !busy && (
          <div className={styles.problem}>
            <p>{copy.errors.full}</p>
            <button type="button" className={styles.retry} onClick={restart}>{copy.restart}</button>
          </div>
        )}
      </div>

      <div className={styles.support}>
        <span>{copy.support}</span>
        <a href={whatsapp} target="_blank" rel="noopener noreferrer">{copy.whatsapp}</a>
        <a href={TELEGRAM_SUPPORT} target="_blank" rel="noopener noreferrer">{copy.telegram}</a>
      </div>

      <form className={styles.composer} onSubmit={submit}>
        <label className={styles.srOnly} htmlFor={`${titleId}-input`}>{copy.placeholder}</label>
        <textarea
          id={`${titleId}-input`}
          ref={inputRef}
          className={styles.input}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={copy.placeholder}
          rows={1}
          maxLength={ASSISTANT_LIMITS.messageChars}
          disabled={full}
          enterKeyHint="send"
          dir="auto"
        />
        {busy ? (
          <button type="button" className={styles.sendButton} onClick={() => abortRef.current?.abort()} aria-label={copy.stop} title={copy.stop}>
            <Square size={14} strokeWidth={0} fill="currentColor" />
          </button>
        ) : (
          <button type="submit" className={styles.sendButton} disabled={!draft.trim() || full} aria-label={copy.send} title={copy.send}>
            <ArrowUp size={19} strokeWidth={2.2} />
          </button>
        )}
      </form>
      <p className={styles.note}>{copy.note}</p>
    </section>
  );
}
