"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronLeft, Eye, EyeOff, Mail } from "lucide-react";
import AuthArtwork, { type Scene } from "@/components/auth/AuthArtwork";
import AuthButton from "@/components/auth/AuthButton";
import CodeBoxes from "@/components/auth/CodeBoxes";
import { GoogleIcon, rememberLoginMethod, useGoogleSignIn, useLastLoginMethod } from "@/components/auth/google";
import { supabase } from "@/lib/supabase";
import { dashboardReturnPath } from "@/lib/requests/navigation";
import styles from "./Login.module.css";

type View = "choose" | "password" | "code-email" | "code-verify" | "success";
const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;

export default function LoginPage() {
  return <Suspense><LoginContent /></Suspense>;
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function LoginContent() {
  const router = useRouter();
  const { locale } = useParams<{ locale: string }>();
  const searchParams = useSearchParams();
  const returnPath = dashboardReturnPath(searchParams.get("next"), locale);
  const lastUsed = useLastLoginMethod();

  const [view, setView] = useState<View>("choose");
  const [scene, setScene] = useState<Scene>("day");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const [loading, setLoading] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [error, setError] = useState(
    searchParams.get("error") === "auth_callback_failed"
      ? "We couldn't sign you in. Please try again, or continue with email."
      : ""
  );
  const google = useGoogleSignIn(locale, returnPath, setError);
  const redirectTimer = useRef<number | null>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [resendIn]);

  useEffect(() => () => { if (redirectTimer.current) window.clearTimeout(redirectTimer.current); }, []);

  const go = (next: View) => {
    setView(next);
    setError("");
    setCodeError(false);
    setScene("day");
  };

  const fail = (message: string) => {
    setError(message);
    setLoading(false);
    setShaking(true);
    window.setTimeout(() => setShaking(false), 450);
  };

  // Signed in: the lanterns at Uluru light up, then on to the dashboard.
  const arrive = () => {
    rememberLoginMethod("email");
    setLoading(false);
    setView("success");
    const reduced = prefersReducedMotion();
    setScene("ulu-off");
    window.setTimeout(() => setScene("ulu-on"), reduced ? 0 : 450);
    router.prefetch(returnPath);
    redirectTimer.current = window.setTimeout(() => router.push(returnPath), reduced ? 500 : 1900);
  };

  const handlePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) fail("Email or password is incorrect.");
    else arrive();
  };

  const sendCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLoading(true);
    setError("");
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        // New customers sign up first, so their name and mobile are collected.
        shouldCreateUser: false,
        emailRedirectTo: `${window.location.origin}/${locale}/auth/callback?next=${encodeURIComponent(returnPath)}`,
      },
    });
    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes("signups not allowed") || msg.includes("user not found")) fail("We couldn't find an account with this email. Please create an account first.");
      else if (error.status === 429 || msg.includes("rate limit") || msg.includes("security purposes")) fail("Please wait a minute before asking for another code.");
      else fail("We couldn't send a code right now. Please try again or use your password.");
      return;
    }
    setLoading(false);
    setCode("");
    setCodeError(false);
    setView("code-verify");
    setResendIn(RESEND_SECONDS);
  };

  const verifyCode = async (value: string) => {
    if (value.length !== CODE_LENGTH || loading) return;
    setLoading(true);
    setCodeError(false);
    setError("");
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: value, type: "email" });
    if (error) {
      setLoading(false);
      setCodeError(true);
    } else {
      arrive();
    }
  };

  const back = (
    <button type="button" className={styles.backLink} onClick={() => go(view === "code-verify" ? "code-email" : "choose")}>
      <ChevronLeft size={18} aria-hidden="true" />
      {view === "code-verify" ? "Change email" : "All options"}
    </button>
  );

  return (
    <main className={styles.page}>
      <AuthArtwork scene={scene} />

      <div className={styles.topBar}>
        <Link href={`/${locale}`} className={styles.homeButton} aria-label="Back to website">
          <ArrowLeft size={18} strokeWidth={2.4} />
        </Link>
        <Link href={`/${locale}`} className={styles.brand} aria-label="Zarman home">
          <span className={styles.brandMark}><Image src="/images/logo-no-text-light.svg" alt="" width={28} height={28} priority /></span>
          <span className={styles.brandName}>Zarman</span>
        </Link>
      </div>

      <section className={`${styles.card} ${view === "success" ? styles.cardSuccess : ""}`} aria-live="polite">
        <div key={view} className={`${styles.view} ${shaking ? styles.shake : ""}`}>
          {view === "choose" && (
            <>
              <h1 className={styles.title}>Log in to Zarman</h1>
              {error && <p className={styles.error} role="alert">{error}</p>}
              <div className={styles.stack}>
                <AuthButton icon={<GoogleIcon />} onClick={google.start} busy={google.busy} badge={lastUsed === "google" ? "Last used" : undefined}>
                  Continue with Google
                </AuthButton>
                <AuthButton icon={<Mail />} tone="dark" onClick={() => go("password")} disabled={google.busy} badge={lastUsed === "email" ? "Last used" : undefined}>
                  Continue with email
                </AuthButton>
              </div>
              <p className={styles.switch}>
                New to Zarman? <Link href={`/${locale}/register?next=${encodeURIComponent(returnPath)}`}>Create an account</Link>
              </p>
            </>
          )}

          {view === "password" && (
            <form onSubmit={handlePassword} className={styles.form}>
              {back}
              <h1 className={styles.title}>Log in with email</h1>
              {error && <p className={styles.error} role="alert">{error}</p>}
              <div className={styles.float}>
                <input id="email" type="email" autoComplete="email" placeholder=" " value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
                <label htmlFor="email">Email</label>
              </div>
              <div className={`${styles.float} ${styles.withAction}`}>
                <input
                  id="password" type={showPassword ? "text" : "password"} autoComplete="current-password" placeholder=" "
                  value={password} onChange={(e) => setPassword(e.target.value)} required
                  onFocus={() => setScene("dusk")} onBlur={() => setScene("day")}
                />
                <label htmlFor="password">Password</label>
                <button type="button" className={styles.eye} onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Hide password" : "Show password"}>
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <div className={styles.rowEnd}>
                <Link href={`/${locale}/forgot-password`} className={styles.textLink}>Forgot password?</Link>
              </div>
              <AuthButton type="submit" tone="dark" busy={loading}>Log in</AuthButton>
              <button type="button" className={styles.altLink} onClick={() => go("code-email")}>Email me a one-time code instead</button>
            </form>
          )}

          {view === "code-email" && (
            <form onSubmit={sendCode} className={styles.form}>
              {back}
              <h1 className={styles.title}>Log in without a password</h1>
              <p className={styles.lead}>We&apos;ll email you a {CODE_LENGTH}-digit code.</p>
              {error && <p className={styles.error} role="alert">{error}</p>}
              <div className={styles.float}>
                <input id="code-email" type="email" autoComplete="email" placeholder=" " value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
                <label htmlFor="code-email">Email</label>
              </div>
              <AuthButton type="submit" tone="dark" busy={loading}>Email me a code</AuthButton>
              <button type="button" className={styles.altLink} onClick={() => go("password")}>Use my password instead</button>
            </form>
          )}

          {view === "code-verify" && (
            <div className={styles.form}>
              {back}
              <h1 className={styles.title}>Enter the code</h1>
              <p className={styles.lead}>Sent to <strong>{email.trim()}</strong></p>
              <div className={styles.codeWrap}>
                <CodeBoxes value={code} onChange={(v) => { setCode(v); if (codeError) setCodeError(false); }} onComplete={verifyCode} error={codeError} disabled={loading} />
                <p className={`${styles.codeNote} ${codeError ? styles.codeNoteError : ""}`} role={codeError ? "alert" : undefined}>
                  {loading ? "Checking…" : codeError ? "Wrong code. Check it or ask for a new one." : "The code expires in a few minutes."}
                </p>
              </div>
              {error && <p className={styles.error} role="alert">{error}</p>}
              <div className={styles.rowCenter}>
                {resendIn > 0
                  ? <span className={styles.muted}>Resend code in {resendIn}s</span>
                  : <button type="button" className={styles.textLink} onClick={() => sendCode()} disabled={loading}>Resend code</button>}
              </div>
            </div>
          )}

          {view === "success" && (
            <div className={styles.success}>
              <svg className={styles.check} viewBox="0 0 64 64" aria-hidden="true">
                <path d="M14 34 L27 46 L51 18" />
              </svg>
              <h1 className={styles.title}>Welcome back</h1>
              <p className={styles.lead}>Taking you to your dashboard…</p>
            </div>
          )}
        </div>

        {view !== "success" && (
          <footer className={styles.legal}>
            <Link href={`/${locale}/legal/privacy-policy`}>Privacy policy</Link>
            <span aria-hidden="true">·</span>
            <Link href={`/${locale}/legal/terms`}>Terms of use</Link>
          </footer>
        )}
      </section>
    </main>
  );
}
