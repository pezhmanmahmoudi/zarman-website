import { useEffect, useState } from "react";
import { Check, Copy, ThumbsDown, ThumbsUp } from "lucide-react";
import type { AssistantCopy } from "./copy";
import { plainAnswer } from "./AnswerText";
import styles from "./Assistant.module.css";

type Props = { text: string; rated?: "up" | "down"; copy: AssistantCopy; onRate: (rated: "up" | "down") => void };

/** Under the newest answer: copy it, or say whether it helped. Only yes or no is counted, never the words. */
export default function AnswerActions({ text, rated, copy, onRate }: Props) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1_800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copyAnswer = async () => {
    try {
      await navigator.clipboard.writeText(plainAnswer(text));
      setCopied(true);
    } catch { /* the browser said no: the text can still be selected */ }
  };

  return (
    <div className={styles.actions}>
      <button type="button" onClick={() => void copyAnswer()} aria-label={copied ? copy.copied : copy.copy} title={copied ? copy.copied : copy.copy}>
        {copied ? <Check size={16} strokeWidth={2.2} /> : <Copy size={16} strokeWidth={1.9} />}
      </button>
      <button type="button" onClick={() => onRate("up")} aria-pressed={rated === "up"} aria-label={copy.helpful} title={copy.helpful}>
        <ThumbsUp size={16} strokeWidth={1.9} />
      </button>
      <button type="button" onClick={() => onRate("down")} aria-pressed={rated === "down"} aria-label={copy.unhelpful} title={copy.unhelpful}>
        <ThumbsDown size={16} strokeWidth={1.9} />
      </button>
      <span role="status">{copied ? copy.copied : rated === "up" ? copy.thanks : rated === "down" ? copy.sorry : ""}</span>
    </div>
  );
}
