"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase";

export const LAST_LOGIN_KEY = "zarman.lastLogin";
export type LoginMethod = "google" | "email";

export function rememberLoginMethod(method: LoginMethod) {
  try { localStorage.setItem(LAST_LOGIN_KEY, method); } catch { /* storage unavailable */ }
}

function readLastLogin(): LoginMethod | null {
  try {
    const value = localStorage.getItem(LAST_LOGIN_KEY);
    return value === "google" || value === "email" ? value : null;
  } catch {
    return null;
  }
}

const noopSubscribe = () => () => {};

/** The sign-in method used last time on this device, for the "Last used" badge. */
export function useLastLoginMethod(): LoginMethod | null {
  return useSyncExternalStore(noopSubscribe, readLastLogin, () => null);
}

/**
 * Reads whether Google is switched on in Supabase (Auth > Providers).
 * null means unknown (settings could not be read).
 */
function useGoogleEnabled(): boolean | null {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return;
    let cancelled = false;
    fetch(`${url.replace(/\/$/, "")}/auth/v1/settings`, { headers: { apikey: key } })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { external?: { google?: boolean } } | null) => {
        if (!cancelled && json?.external) setEnabled(Boolean(json.external.google));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  return enabled;
}

/**
 * Google only proves the email address. It supplies no identity (KYC) details,
 * so new customers still complete identity verification on their profile.
 * Supabase links a Google login to an existing account with the same verified email.
 */
export function useGoogleSignIn(locale: string, next: string, onError: (message: string) => void) {
  const enabled = useGoogleEnabled();
  const [busy, setBusy] = useState(false);

  const start = async () => {
    onError("");
    if (enabled === false) {
      onError("Google sign-in will be available soon. Please continue with email for now.");
      return;
    }
    setBusy(true);
    rememberLoginMethod("google");
    const redirectTo = `${window.location.origin}/${locale}/auth/callback?next=${encodeURIComponent(next)}`;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo, queryParams: { prompt: "select_account" } },
    });
    if (error) {
      onError("Google sign-in is not available right now. Please continue with email.");
      setBusy(false);
    }
  };

  return { start, busy };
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
