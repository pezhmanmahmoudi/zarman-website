"use client";

import { usePathname } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { ASSISTANT_LIMITS } from "@/lib/assistant/config";
import { useAssistant } from "./AssistantProvider";
import { assistantCopy, suggestionsFor } from "./copy";
import styles from "./Assistant.module.css";

type Props = {
  /** "faq" sits under a questions heading; "service" closes a service page. */
  variant: "faq" | "service";
  className?: string;
};

/**
 * A question box inside a page. Typing here opens the chat window with the question
 * already asked. Hidden when the assistant is off.
 */
export default function AskAssistant({ variant, className }: Props) {
  const { enabled, locale, ask, prefetch } = useAssistant();
  const pathname = usePathname() ?? `/${locale}`;
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  if (!enabled) return null;

  const copy = assistantCopy(locale);
  const title = variant === "faq" ? copy.ask.faqTitle : copy.ask.serviceTitle;
  const text = variant === "faq" ? copy.ask.faqText : copy.ask.serviceText;
  const chips = variant === "service" ? suggestionsFor(pathname, locale) : [];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!value.trim()) { input.current?.focus(); return; }
    ask(value);
    setValue("");
  };

  return (
    <div className={`${styles.ask} ${variant === "service" ? styles.askService : ""} ${className ?? ""}`} onPointerEnter={prefetch} onFocus={prefetch}>
      <p className={styles.askTitle} id={`${id}-title`}>{title}</p>
      <p className={styles.askText}>{text}</p>
      <form className={styles.askForm} onSubmit={submit} aria-labelledby={`${id}-title`}>
        <span className={styles.askOrb} aria-hidden="true" />
        <input
          ref={input}
          className={styles.askInput}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={copy.ask.placeholder}
          aria-label={copy.ask.placeholder}
          maxLength={ASSISTANT_LIMITS.messageChars}
          enterKeyHint="send"
          // An empty box follows the page, so the hint starts where typing will.
          dir={value ? "auto" : undefined}
        />
        <button type="submit" className={styles.askButton}>{copy.ask.button}</button>
      </form>
      {chips.length > 0 && (
        <ul className={styles.askChips} aria-label={copy.ask.suggestions}>
          {chips.map((chip) => (
            <li key={chip}><button type="button" className={styles.pill} onClick={() => ask(chip)}>{chip}</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
