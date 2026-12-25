"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { assistantPlacement } from "@/lib/assistant/config";
import { assistantCopy } from "./copy";
import styles from "./Assistant.module.css";

const loadPanel = () => import("./AssistantPanel");
const AssistantPanel = dynamic(loadPanel, { ssr: false });

type Question = { text: string; id: number };
type AssistantContextValue = {
  enabled: boolean;
  locale: "fa" | "en";
  /** Opens the chat window, and asks the question straight away when one is given. */
  ask: (question?: string) => void;
  /** Starts loading the chat window's code before the first click. */
  prefetch: () => void;
};

const AssistantContext = createContext<AssistantContextValue>({ enabled: false, locale: "fa", ask: () => {}, prefetch: () => {} });
export const useAssistant = () => useContext(AssistantContext);

let prefetched = false;
const prefetch = () => {
  if (prefetched) return;
  prefetched = true;
  void loadPanel();
};

/**
 * The website's chat assistant: a button in the corner of the public pages, the chat
 * window (its code loads only when someone opens it), and `useAssistant()` for the
 * question boxes placed inside pages. Renders nothing extra when the assistant is off.
 */
export default function AssistantProvider({ locale, enabled, children }: { locale: "fa" | "en"; enabled: boolean; children: ReactNode }) {
  const pathname = usePathname() ?? `/${locale}`;
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [ready, setReady] = useState(false);
  const placement = assistantPlacement(pathname);
  const hidden = placement === "off";

  // The corner button waits until the page is idle, so it never competes with the first paint.
  useEffect(() => {
    if (!enabled) return;
    let idle = 0;
    const timer = window.setTimeout(() => {
      if ("requestIdleCallback" in window) idle = window.requestIdleCallback(() => setReady(true), { timeout: 2_000 });
      else setReady(true);
    }, 900);
    return () => {
      window.clearTimeout(timer);
      if (idle && "cancelIdleCallback" in window) window.cancelIdleCallback(idle);
    };
  }, [enabled]);

  // Past the top of the page the corner button shrinks to the orb alone, so it never sits over the page's own buttons.
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    if (!enabled || !ready) return;
    let frame = 0;
    const check = () => {
      frame = 0;
      setCompact(window.scrollY > 320);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(check);
    };
    check();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [enabled, ready]);

  // Leaving for the sign-in pages closes the window.
  const [wasHidden, setWasHidden] = useState(hidden);
  if (hidden !== wasHidden) {
    setWasHidden(hidden);
    if (hidden) setOpen(false);
  }

  const ask = useCallback((text?: string) => {
    if (!enabled) return;
    setMounted(true);
    setOpen(true);
    const trimmed = text?.trim();
    if (trimmed) setQuestion({ text: trimmed, id: Date.now() });
  }, [enabled]);

  const value = useMemo(() => ({ enabled, locale, ask, prefetch }), [enabled, locale, ask]);
  const copy = assistantCopy(locale);

  return (
    <AssistantContext.Provider value={value}>
      {children}
      {enabled && !hidden && ready && !open && (
        <button
          type="button"
          className={styles.launcher}
          onClick={() => ask()}
          onPointerEnter={prefetch}
          onFocus={prefetch}
          onTouchStart={prefetch}
          aria-label={copy.launcherLabel}
          aria-haspopup="dialog"
          data-compact={compact ? "true" : "false"}
          data-placement={placement}
          title={compact ? copy.launcher : undefined}
          data-analytics="assistant-open"
        >
          <span className={styles.launcherOrb} aria-hidden="true" />
          <span className={styles.launcherText}>{copy.launcher}</span>
        </button>
      )}
      {enabled && mounted && (
        <AssistantPanel
          locale={locale}
          pathname={pathname}
          open={open && !hidden}
          question={question}
          onClose={() => setOpen(false)}
        />
      )}
    </AssistantContext.Provider>
  );
}
