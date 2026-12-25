"use client";

import { useEffect, useState } from "react";
import { CalendarClock } from "lucide-react";
import { getFeeChangeNotice, type FeeChangeNoticeText } from "@/lib/fee-change-notice";

/** Checks the date in the browser, so cached pages still hide the notice on time. */
function useFeeChangeNotice(locale: string): FeeChangeNoticeText | null {
  const [notice, setNotice] = useState<FeeChangeNoticeText | null>(null);
  useEffect(() => { setNotice(getFeeChangeNotice(locale)); }, [locale]);
  return notice;
}

/** "plain" drops the box: the text sits with the other small print around it. */
type Props = { locale: string; tone?: "light" | "dark" | "plain"; className?: string };

export default function FeeChangeNotice({ locale, tone = "light", className }: Props) {
  const notice = useFeeChangeNotice(locale);
  if (!notice) return null;
  const dark = tone === "dark";
  const plain = tone === "plain";
  return (
    <div
      role="note"
      dir={locale === "en" ? "ltr" : "rtl"}
      className={className}
      style={{
        display: "flex",
        gap: 10,
        alignItems: "flex-start",
        padding: plain ? 0 : "12px 14px",
        borderRadius: 14,
        border: plain ? 0 : `1px solid ${dark ? "rgba(56,189,248,0.35)" : "#c7d7fe"}`,
        background: plain ? "none" : dark ? "rgba(56,189,248,0.08)" : "#eef3ff",
        color: dark ? "rgba(255,255,255,0.88)" : plain ? "#2e3852" : "#1e293b",
        fontFamily: "var(--font-primary)",
        fontSize: 13,
        lineHeight: plain ? 1.8 : 1.7,
        textAlign: "start",
      }}
    >
      <CalendarClock size={plain ? 16 : 18} strokeWidth={2} style={{ flexShrink: 0, marginTop: plain ? 4 : 2, color: dark ? "#38bdf8" : plain ? "#0b1020" : "#2546d9" }} aria-hidden="true" />
      <span>
        <strong style={{ display: "block", fontWeight: 700, color: plain ? "#0b1020" : undefined }}>{notice.title}</strong>
        {notice.body}
      </span>
    </div>
  );
}
