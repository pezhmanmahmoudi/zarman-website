"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { ArrowDown, SquarePen, Square, X } from "lucide-react";
import HoverArrow from "@/components/ui/HoverArrow/HoverArrow";
import SmallSilkOrb from "@/components/ui/SilkOrb/SmallSilkOrb";
import { ASSISTANT_LIMITS, assistantPlacement } from "@/lib/assistant/config";
import { buildWhatsAppUrl } from "@/lib/constants/contact";
import { formatLocalizedNumber } from "@/lib/numbers";
import AnswerActions from "./AnswerActions";
import AnswerText from "./AnswerText";
import { assistantCopy, suggestionsFor } from "./copy";
import EstimateCard from "./EstimateCard";
import { isPhone, usePhone } from "./phone";
import { followKeyboard } from "./phone-keyboard";
import { SILK_CURTAIN } from "./silk-curtain";
import { useConversation } from "./useConversation";
import { playClosing, playOpening } from "./window-motion";
import styles from "./Assistant.module.css";

type Props = {
  locale: "fa" | "en";
  pathname: string;
  open: boolean;
  question: { text: string; id: number } | null;
  /** The corner button: the window rises out of it and goes back into it. */
  launcher: RefObject<HTMLButtonElement | null>;
  /** The window has taken over from the corner button. */
  onShown: () => void;
  onClose: () => void;
  /** An answer has arrived; the corner button says so when the window is closed. */
  onAnswer: () => void;
};

const TELEGRAM_SUPPORT = "https://t.me/zarman_ex";
/** The count of characters appears once the question comes near the limit. */
const COUNT_FROM = ASSISTANT_LIMITS.messageChars - 150;

/** Android's back button and gesture close what a CloseWatcher watches (Chrome only, not in TypeScript's types yet). */
type CloseWatcherLike = { onclose: (() => void) | null; destroy: () => void };

export default function AssistantPanel({ locale, pathname, open, question, launcher, onShown, onClose, onAnswer }: Props) {
  const copy = assistantCopy(locale);
  const titleId = useId();
  const phone = usePhone();
  const [draft, setDraft] = useState("");
  const [away, setAway] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLSpanElement>(null);
  const askedRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** The log moves with the answer until the visitor scrolls it themselves. */
  const follow = useRef(true);
  const handledQuestion = useRef<number | null>(null);

  const returnQuestion = useCallback((text: string) => setDraft((current) => current || text), []);
  const { turns, previous, busy, send, stop, retry, restart, restore, rate } =
    useConversation({ locale, pathname, onSettled: onAnswer, onReturned: returnQuestion });

  const started = turns.length > 0;
  const lastIndex = turns.length - 1;
  const asked = [...turns].reverse().find((turn) => turn.role === "user");
  // The team gets the visitor's question with the first message, so nobody types it twice.
  const message = asked ? `${copy.supportQuestion}\n${asked.content}` : copy.supportMessage;

  const ask = useCallback((text: string, entry: string) => {
    follow.current = true;
    void send(text, entry);
    // Computers keep the cursor in the box; phones put the keyboard away to show the answer.
    if (isPhone()) inputRef.current?.blur();
    else inputRef.current?.focus({ preventScroll: true });
  }, [send]);

  // A question from a box on the page arrives with the window, and waits for an answer still being written.
  useEffect(() => {
    if (!question || busy || handledQuestion.current === question.id) return;
    handledQuestion.current = question.id;
    follow.current = true;
    void send(question.text, "page");
  }, [question, busy, send]);

  // The window stays on the page until its closing movement ends.
  const [wasOpen, setWasOpen] = useState(open);
  const [leaving, setLeaving] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    setLeaving(!open);
  }
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || (!open && !leaving)) return;
    const button = launcher.current?.getBoundingClientRect() ?? null;
    if (!open) return playClosing(panel, button, () => setLeaving(false));
    const end = playOpening(panel, button);
    onShown();
    return end;
  }, [open, leaving, launcher, onShown]);

  // Computers start in the box; on phones the window itself takes focus, so the keyboard doesn't jump up.
  useEffect(() => {
    if (open) (isPhone() ? panelRef.current : inputRef.current)?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      // Escape belongs to this window only while nothing else on the page has the focus.
      const focused = document.activeElement;
      if (!focused || focused === document.body || panelRef.current?.contains(focused)) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // On phones the window covers the page: "back" closes it instead of leaving the page.
  useEffect(() => {
    const Watcher = (window as unknown as { CloseWatcher?: new () => CloseWatcherLike }).CloseWatcher;
    if (!open || !phone || !Watcher) return;
    const watcher = new Watcher();
    watcher.onclose = onClose;
    return () => watcher.destroy();
  }, [open, phone, onClose]);

  // On phones the window's lower edge travels with the keyboard, and the page behind stays still.
  useEffect(() => {
    const panel = panelRef.current, log = logRef.current, input = inputRef.current;
    if (open && phone && panel && log && input) return followKeyboard({ panel, log, input });
  }, [open, phone]);

  // When the keyboard or a longer question takes room from the conversation, its last lines stay in sight above the box.
  useEffect(() => {
    const log = logRef.current;
    if (!open || !started || !log) return;
    let height = log.clientHeight;
    const observer = new ResizeObserver(() => {
      log.scrollTop += height - log.clientHeight;
      height = log.clientHeight;
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, [open, started]);

  // The box grows with the question, up to a few lines.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
  }, [draft, open]);

  // Follow a new answer down, but only until its question reaches the top: the visitor reads from the start.
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log || !open || !follow.current || !askedRef.current) return;
    log.scrollTop = Math.max(log.scrollTop, Math.min(log.scrollHeight - log.clientHeight, askedRef.current.offsetTop - 14));
  }, [turns, open]);

  // The "go down" button shows while the end of the conversation is out of sight.
  useEffect(() => {
    const end = endRef.current;
    if (!open || !end) return;
    const observer = new IntersectionObserver(([entry]) => setAway(!entry.isIntersecting), { root: logRef.current, rootMargin: "0px 0px 40px 0px" });
    observer.observe(end);
    return () => observer.disconnect();
  }, [open, started]);

  const letGo = () => { follow.current = false; };
  const jump = () => logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (busy || !draft.trim()) return;
    setDraft("");
    ask(draft, "typed");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
  };
  const startAgain = () => {
    restart();
    setDraft("");
    if (!isPhone()) inputRef.current?.focus({ preventScroll: true });
  };
  const closeOnPhone = useCallback(() => { if (isPhone()) onClose(); }, [onClose]);

  return (
    <section
      ref={panelRef}
      className={styles.panel}
      data-placement={assistantPlacement(pathname)}
      data-welcome={started ? undefined : ""}
      data-leaving={leaving || undefined}
      hidden={!open && !leaving}
      inert={!open}
      role="dialog"
      aria-modal={phone}
      aria-labelledby={titleId}
      tabIndex={-1}
      dir={locale === "fa" ? "rtl" : "ltr"}
      lang={locale}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- shown for half a second, already loaded with the window's code */}
      <img src={SILK_CURTAIN} alt="" className={styles.silk} data-motion="silk" />
      <header className={styles.head}>
        <span className={styles.avatar} data-motion="orb" aria-hidden="true"><SmallSilkOrb active={open} busy={busy} /></span>
        <div className={styles.headText} data-rise="">
          <h2 id={titleId}>{copy.title}</h2>
          <p>{busy ? copy.writing : copy.subtitle}</p>
        </div>
        {started && (
          <button type="button" className={styles.iconButton} data-rise="" onClick={startAgain} aria-label={copy.restart} title={copy.restart}>
            <SquarePen size={17} strokeWidth={2} />
          </button>
        )}
        <button type="button" className={styles.iconButton} data-rise="" onClick={onClose} aria-label={copy.close} title={copy.close}>
          <X size={19} strokeWidth={2} />
        </button>
      </header>

      <div className={styles.body} data-away={(started && away) || undefined}>
        <div ref={logRef} className={styles.log} role="log" aria-busy={busy} onWheel={letGo} onTouchMove={letGo}>
          {!started && (
            <div className={styles.welcome}>
              <div className={styles.bridges} data-rise="" aria-hidden="true" />
              <p className={styles.welcomeTitle} data-rise="">{copy.welcomeTitle}</p>
              <p className={styles.welcomeText} data-rise="">{copy.welcomeText}</p>
              <ul className={styles.starters} aria-label={copy.ask.suggestions}>
                {suggestionsFor(pathname, locale).map((text) => (
                  <li key={text} data-rise="">
                    <button type="button" onClick={() => ask(text, "suggestion")} data-arrow-host="">{text}<HoverArrow /></button>
                  </li>
                ))}
              </ul>
              <p className={styles.safety} data-rise="">{copy.safety}</p>
              {previous.length > 0 && <button type="button" className={styles.pill} onClick={restore}>{copy.previous}</button>}
            </div>
          )}
          {turns.map((turn, index) => turn.role === "user" ? (
            <div key={turn.id} ref={index >= lastIndex - 1 ? askedRef : undefined} className={styles.question} data-rise="">
              <span className={styles.srOnly}>{copy.you}: </span><span dir="auto">{turn.content}</span>
            </div>
          ) : (
            <div key={turn.id} className={styles.answer} data-rise="">
              {turn.estimates?.map((estimate, place) => <EstimateCard key={place} estimate={estimate} locale={locale} onLeave={closeOnPhone} />)}
              {turn.content && <AnswerText text={turn.content} partial={turn.state === "streaming"} onInternalLink={closeOnPhone} />}
              {turn.state === "streaming" && !turn.content && (
                <span className={styles.typing} role="status"><span className={styles.srOnly}>{copy.writing}</span><i /><i /><i /></span>
              )}
              {turn.state === "error" && turn.error && (
                <div className={styles.problem}>
                  <p>{copy.errors[turn.error]}</p>
                  {turn.error !== "refusal" && turn.error !== "unavailable" && (
                    <button type="button" className={styles.pill} onClick={() => { follow.current = true; retry(turn.id); }}>{copy.retry}</button>
                  )}
                </div>
              )}
              {index === lastIndex && turn.state === "done" && (
                <>
                  <AnswerActions text={turn.content} rated={turn.rated} copy={copy} onRate={(rated) => rate(turn.id, rated)} />
                  {turn.next && (
                    <ul className={styles.next} aria-label={copy.next}>
                      {turn.next.map((text) => <li key={text}><button type="button" className={styles.pill} onClick={() => ask(text, "next")}>{text}</button></li>)}
                    </ul>
                  )}
                </>
              )}
            </div>
          ))}
          <span ref={endRef} className={styles.end} aria-hidden="true" />
        </div>
        {started && away && (
          <button type="button" className={styles.jump} onClick={jump} aria-label={copy.jump} title={copy.jump}>
            <ArrowDown size={17} strokeWidth={2.2} />
          </button>
        )}
      </div>

      <form className={styles.composer} data-rise="" onSubmit={submit}>
        <textarea
          ref={inputRef}
          className={styles.input}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={copy.placeholder}
          aria-label={copy.placeholder}
          rows={1}
          maxLength={ASSISTANT_LIMITS.messageChars}
          enterKeyHint="send"
          // An empty box follows the page, so the hint starts where typing will.
          dir={draft ? "auto" : undefined}
        />
        {draft.length >= COUNT_FROM && (
          <span className={styles.count}>{formatLocalizedNumber(ASSISTANT_LIMITS.messageChars - draft.length, locale)}</span>
        )}
        {busy ? (
          <button type="button" className={styles.sendButton} onClick={stop} aria-label={copy.stop} title={copy.stop}>
            <Square size={15} rx={4} strokeWidth={0} fill="currentColor" />
          </button>
        ) : (
          <button type="submit" className={styles.sendButton} disabled={!draft.trim()} aria-label={copy.send} title={copy.send}>
            <svg className={styles.plane} viewBox="0 0 24 24" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20.6 12 4.4 4.6 7.3 12l-2.9 7.4Z" fill="currentColor" stroke="currentColor" strokeWidth="2" />
              <path d="M4.8 12h8" strokeWidth="1.7" />
            </svg>
          </button>
        )}
      </form>

      <div className={styles.support} data-rise="">
        <span>{copy.support}</span>
        <a href={buildWhatsAppUrl(message)} target="_blank" rel="noopener noreferrer">{copy.whatsapp}</a>
        <a href={`${TELEGRAM_SUPPORT}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">{copy.telegram}</a>
      </div>
    </section>
  );
}
