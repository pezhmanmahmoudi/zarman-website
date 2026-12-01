"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./CodeBoxes.module.css";

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** Called once all digits are filled in. */
  onComplete?: (value: string) => void;
  length?: number;
  error?: boolean;
  busy?: boolean;
  disabled?: boolean;
};

/**
 * One-time code entry. A single real input (so email/SMS autofill and paste work
 * everywhere) sits invisibly over drawn boxes; the digits are drawn by us, so they
 * stay exactly centred whatever the browser or password manager does to inputs.
 */
export default function CodeBoxes({ value, onChange, onComplete, length = 6, error, busy, disabled }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { if (error) input.current?.focus(); }, [error]);

  const update = (raw: string) => {
    const clean = raw.replace(/\D/g, "").slice(0, length);
    onChange(clean);
    if (clean.length === length) onComplete?.(clean);
  };

  const half = Math.ceil(length / 2);
  const active = Math.min(value.length, length - 1);

  return (
    <div className={`${styles.wrap} ${error ? styles.error : ""} ${busy ? styles.busy : ""}`} dir="ltr">
      <input
        ref={input}
        className={styles.input}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="one-time-code"
        maxLength={length}
        value={value}
        disabled={disabled}
        aria-label={`${length}-digit code`}
        aria-invalid={error || undefined}
        onChange={(e) => update(e.target.value)}
        onFocus={(e) => { setFocused(true); const end = e.target.value.length; e.target.setSelectionRange(end, end); }}
        onBlur={() => setFocused(false)}
      />
      <div className={styles.row} aria-hidden="true">
        {Array.from({ length }, (_, i) => {
          const digit = value[i];
          const isActive = focused && !busy && i === active && value.length < length;
          return (
            <span key={i} className={styles.cell}>
              {i === half && <span className={styles.dash} />}
              <span className={`${styles.box} ${digit ? styles.filled : ""} ${isActive ? styles.active : ""}`} style={{ animationDelay: busy ? `${i * 70}ms` : undefined }}>
                {digit ? <span key={digit + i} className={styles.digit}>{digit}</span> : isActive ? <span className={styles.caret} /> : null}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
