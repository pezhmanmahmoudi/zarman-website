"use client";

import { BotMessageSquare } from "lucide-react";
import { useAssistant } from "./AssistantProvider";
import styles from "./Assistant.module.css";

const BUTTON = "inline-flex min-h-12 w-full min-w-0 items-center justify-center gap-2 rounded-2xl border border-[#d6cee5] bg-white/85 px-4 py-3 text-start text-xs font-semibold leading-5 text-[#655083] sm:w-auto";

/**
 * The dashboard footer's assistant button: opens the chat window when the assistant is on,
 * and keeps the earlier "coming soon" button while it is off.
 */
export default function DashboardAssistantButton({ locale }: { locale: "fa" | "en" }) {
  const { enabled, ask, prefetch } = useAssistant();
  const label = locale === "fa" ? "دستیار هوشمند زرمان" : "Zarman Assistant";

  if (!enabled) {
    return (
      <button type="button" disabled aria-disabled="true" className={`${BUTTON} cursor-default`}>
        <BotMessageSquare size={18} className="shrink-0" aria-hidden="true" />
        <span>{locale === "fa" ? `${label} (به‌زودی)` : `${label} (Coming soon)`}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      className={`${BUTTON} ${styles.dashboardButton} cursor-pointer`}
      onClick={() => ask()}
      onPointerEnter={prefetch}
      onFocus={prefetch}
      onTouchStart={prefetch}
      aria-haspopup="dialog"
      data-analytics="assistant-open"
    >
      <span className={styles.dashboardOrb} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
