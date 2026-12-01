"use client";

import { useEffect, useRef } from "react";
import styles from "./CodeBoxes.module.css";

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** Called once all digits are filled in. */
  onComplete?: (value: string) => void;
  length?: number;
  error?: boolean;
  disabled?: boolean;
};

/** One-time code input: separate boxes in two groups of three, paste-friendly. */
export default function CodeBoxes({ value, onChange, onComplete, length = 6, error, disabled }: Props) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? "");

  useEffect(() => { refs.current[0]?.focus(); }, []);
  useEffect(() => {
    if (error) refs.current[0]?.focus();
  }, [error]);

  const set = (next: string) => {
    const clean = next.replace(/\D/g, "").slice(0, length);
    onChange(clean);
    if (clean.length === length) onComplete?.(clean);
    return clean;
  };

  const handleChange = (index: number, raw: string) => {
    const typed = raw.replace(/\D/g, "");
    if (!typed) return;
    if (typed.length > 1) {
      // Autofill or paste into one box
      const clean = set(value.slice(0, index) + typed);
      refs.current[Math.min(clean.length, length - 1)]?.focus();
      return;
    }
    const arr = digits.slice();
    arr[index] = typed;
    const clean = set(arr.join("").slice(0, length));
    refs.current[Math.min(index + 1, length - 1)]?.focus();
    if (clean.length < index + 1) refs.current[clean.length]?.focus();
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      e.preventDefault();
      const arr = digits.slice();
      if (arr[index]) { arr[index] = ""; set(arr.join("")); return; }
      if (index > 0) { arr[index - 1] = ""; set(arr.join("")); refs.current[index - 1]?.focus(); }
    } else if (e.key === "ArrowLeft" && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < length - 1) {
      refs.current[index + 1]?.focus();
    }
  };

  const half = Math.ceil(length / 2);

  return (
    <div className={`${styles.row} ${error ? styles.error : ""}`} role="group" aria-label="One-time code" dir="ltr">
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          className={`${styles.box} ${i === half ? styles.gap : ""}`}
          type="text"
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          maxLength={i === 0 ? length : 1}
          value={digit}
          disabled={disabled}
          aria-label={`Digit ${i + 1}`}
          aria-invalid={error || undefined}
          onChange={(e) => handleChange(i, e.target.value)}
          onKeyDown={(e) => handleKeyDown(i, e)}
          onFocus={(e) => e.target.select()}
          onPaste={(e) => {
            e.preventDefault();
            const clean = set(e.clipboardData.getData("text"));
            refs.current[Math.min(clean.length, length - 1)]?.focus();
          }}
        />
      ))}
    </div>
  );
}
