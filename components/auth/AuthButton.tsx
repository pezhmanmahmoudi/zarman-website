"use client";

import type { ReactNode } from "react";
import styles from "./AuthButton.module.css";

type Props = {
  icon?: ReactNode;
  children: ReactNode;
  onClick?: () => void;
  tone?: "light" | "dark";
  busy?: boolean;
  disabled?: boolean;
  badge?: string;
  type?: "button" | "submit";
};

/** Full-width pill button for the sign-in options (Google, email, submit). */
export default function AuthButton({ icon, children, onClick, tone = "light", busy, disabled, badge, type = "button" }: Props) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`${styles.button} ${tone === "dark" ? styles.dark : styles.light}`}
    >
      {busy ? <span className={styles.spinner} aria-hidden="true" /> : icon && <span className={styles.icon}>{icon}</span>}
      <span>{children}</span>
      {badge && <span className={styles.badge}>{badge}</span>}
    </button>
  );
}
