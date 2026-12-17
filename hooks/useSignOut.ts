"use client";

import { useRef, useState } from "react";
import { useLocale } from "@/context/LocaleContext";

export function useSignOut() {
  const locale = useLocale();
  const inFlight = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  async function signOut() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSigningOut(true); setSignOutError(false);
    try {
      // Loaded on click: keeps the sign-in library out of public pages' first download.
      const { signOutAndRedirect } = await import("@/lib/auth/sign-out");
      await signOutAndRedirect(locale);
    }
    catch { inFlight.current = false; setSigningOut(false); setSignOutError(true); }
  }
  return { signOut, signingOut, signOutError };
}
