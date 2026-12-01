"use client";

import { useEffect, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import styles from "./AuthProviders.module.css";

export type OAuthProvider = "google" | "apple";

type ProviderState = Record<OAuthProvider, boolean | null>;

/**
 * Reads which social logins are switched on in Supabase (Auth > Providers),
 * so a button only appears once its provider has been set up.
 * null means unknown (settings could not be read).
 */
export function useEnabledProviders(): ProviderState {
  const [state, setState] = useState<ProviderState>({ google: null, apple: null });
  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return;
    let cancelled = false;
    fetch(`${url.replace(/\/$/, "")}/auth/v1/settings`, { headers: { apikey: key } })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { external?: Partial<Record<OAuthProvider, boolean>> } | null) => {
        if (cancelled || !json?.external) return;
        setState({ google: Boolean(json.external.google), apple: Boolean(json.external.apple) });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  return state;
}

export function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/>
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>
    </svg>
  );
}

export function AppleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M16.37 12.6c-.02-2.3 1.88-3.4 1.96-3.46-1.07-1.56-2.73-1.78-3.32-1.8-1.41-.14-2.76.83-3.47.83-.72 0-1.82-.81-2.99-.79-1.54.02-2.96.9-3.75 2.27-1.6 2.78-.41 6.89 1.15 9.14.76 1.1 1.67 2.34 2.86 2.3 1.15-.05 1.58-.74 2.97-.74 1.38 0 1.77.74 2.98.72 1.23-.02 2.01-1.12 2.77-2.23.87-1.28 1.23-2.52 1.25-2.58-.03-.01-2.39-.92-2.41-3.66zM14.1 5.86c.63-.77 1.06-1.83.94-2.89-.91.04-2.01.61-2.66 1.37-.58.67-1.1 1.76-.96 2.8 1.01.08 2.05-.52 2.68-1.28z"/>
    </svg>
  );
}

type TileProps = {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  busy?: boolean;
  active?: boolean;
  disabled?: boolean;
};

/** One round option button with its label underneath. */
export function ProviderTile({ icon, label, onClick, busy, active, disabled }: TileProps) {
  return (
    <button
      type="button"
      className={`${styles.tile} ${active ? styles.tileActive : ""}`}
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      aria-pressed={active || undefined}
    >
      <span className={styles.tileIcon}>{busy ? <span className={styles.spinner} aria-hidden="true" /> : icon}</span>
      <span className={styles.tileLabel}>{label}</span>
    </button>
  );
}

type RowProps = {
  locale: string;
  /** Relative path to land on after the provider returns (already sanitised). */
  next: string;
  /** Extra tiles shown before the social ones (e.g. Email code / Password). */
  leading?: ReactNode;
  dividerLabel?: string;
  onError: (message: string) => void;
};

/**
 * "or continue with" row in the style of modern banking apps.
 * Google and Apple only prove the email address. They do not supply identity
 * (KYC) details, so new customers still complete identity verification.
 * Supabase links a social login to an existing account with the same verified email.
 */
export default function AuthProviderRow({ locale, next, leading, dividerLabel = "or continue with", onError }: RowProps) {
  const enabled = useEnabledProviders();
  const [busy, setBusy] = useState<OAuthProvider | null>(null);

  const start = async (provider: OAuthProvider) => {
    onError("");
    if (enabled[provider] === false) {
      onError(`${provider === "google" ? "Google" : "Apple"} sign-in will be available soon. Please use another option for now.`);
      return;
    }
    setBusy(provider);
    const redirectTo = `${window.location.origin}/${locale}/auth/callback?next=${encodeURIComponent(next)}`;
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo, ...(provider === "google" ? { queryParams: { prompt: "select_account" } } : {}) },
    });
    if (error) {
      onError("This sign-in option is not available right now. Please try another option.");
      setBusy(null);
    }
  };

  return (
    <div className={styles.wrapper}>
      <div className={styles.divider}><span>{dividerLabel}</span></div>
      <div className={styles.row}>
        {leading}
        <ProviderTile icon={<GoogleIcon />} label="Google" onClick={() => start("google")} busy={busy === "google"} disabled={busy !== null} />
        {enabled.apple && (
          <ProviderTile icon={<span className={styles.apple}><AppleIcon /></span>} label="Apple" onClick={() => start("apple")} busy={busy === "apple"} disabled={busy !== null} />
        )}
      </div>
    </div>
  );
}
