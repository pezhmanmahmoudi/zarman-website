"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Send, SlidersHorizontal, TrendingUp } from "lucide-react";
import { RequestSettingsForm } from "@/components/requests/RequestSettingsForm";
import { SocialPostsPanel } from "@/components/admin/SocialPostsPanel";
import styles from "@/styles/admin/AdminWorkspace.module.css";

export function SettingsWorkspace({ platform }: { platform: ReactNode }) {
  const [section, setSection] = useState<"platform" | "transfers" | "social">("platform");
  useEffect(() => {
    const followHash = () => setSection(window.location.hash.startsWith("#request-") ? "transfers" : window.location.hash === "#social" ? "social" : "platform");
    followHash();
    window.addEventListener("hashchange", followHash);
    return () => window.removeEventListener("hashchange", followHash);
  }, []);

  return <div className={styles.settings}>
    <nav className={styles.tabs} aria-label="Settings sections">
      <button type="button" aria-pressed={section === "platform"} aria-controls="platform-settings"
        onClick={() => { setSection("platform"); window.history.replaceState(null, "", "#platform"); }}>
        <TrendingUp size={17} aria-hidden="true" />Rates, fees & rewards
      </button>
      <button type="button" aria-pressed={section === "transfers"} aria-controls="transfer-settings"
        onClick={() => { setSection("transfers"); window.history.replaceState(null, "", "#request-routes"); }}>
        <SlidersHorizontal size={17} aria-hidden="true" />Routes &amp; transfer service
      </button>
      <button type="button" aria-pressed={section === "social"} aria-controls="social-settings"
        onClick={() => { setSection("social"); window.history.replaceState(null, "", "#social"); }}>
        <Send size={17} aria-hidden="true" />Social posts
      </button>
    </nav>
    {/* Both forms stay mounted so switching sections preserves unsaved edits. */}
    <section id="platform-settings" hidden={section !== "platform"} aria-label="Rates, fees and rewards">{platform}</section>
    <section id="transfer-settings" hidden={section !== "transfers"} aria-label="Transfer service settings">
      <p className={styles.description}>Availability, payment accounts, notifications and timing for new transfers.</p>
      <RequestSettingsForm defaultExpanded />
    </section>
    {/* Opened fresh each time: it shows what is in the channel right now. */}
    {section === "social" && <section id="social-settings" aria-label="Social posts">
      <SocialPostsPanel />
    </section>}
  </div>;
}
