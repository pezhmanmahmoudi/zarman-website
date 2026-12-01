"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, Eye, EyeOff, Mail } from "lucide-react";
import AuthShell from "@/components/auth/AuthShell";
import AuthButton from "@/components/auth/AuthButton";
import AutoHeight from "@/components/auth/AutoHeight";
import CodeBoxes from "@/components/auth/CodeBoxes";
import SuccessSeal from "@/components/auth/SuccessSeal";
import { GoogleIcon, rememberLoginMethod, useGoogleSignIn, useLastLoginMethod } from "@/components/auth/google";
import { supabase } from "@/lib/supabase";
import { dashboardReturnPath } from "@/lib/requests/navigation";
import styles from "@/components/auth/AuthForm.module.css";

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
  };

  const fail = (message: string) => {
    setError(message);
    setLoading(false);
    setShaking(true);
    window.setTimeout(() => setShaking(false), 460);
  };

  const arrive = () => {
    rememberLoginMethod("email");
    setLoading(false);
    setView("success");
    router.prefetch(returnPath);
    redirectTimer.current = window.setTimeout(() => router.push(returnPath), prefersReducedMotion() ? 400 : 1700);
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
    <button type="button" className={styles.back} onClick={() => go(view === "code-verify" ? "code-email" : "choose")}>
      <ChevronLeft size={16} strokeWidth={2.4} aria-hidden="true" />
      {view === "code-verify" ? "Change email" : "All options"}
    </button>
  );

  return (
    <AuthShell locale={locale} title="Welcome" accent="back." quiet={view === "success"} legal={view !== "success"}>
      <AutoHeight className={shaking ? styles.shake : undefined}>
        <div key={view} className={styles.view}>
          {view === "choose" && (
            <>
              <div className={styles.head}>
                <h2 className={styles.title}>Log in</h2>
                <p className={styles.sub}>Choose how you&apos;d like to continue.</p>
              </div>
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
              <div className={styles.head}>
                <h2 className={styles.title}>Log in with email</h2>
              </div>
              {error && <p className={styles.error} role="alert">{error}</p>}
              <div className={styles.float}>
                <input id="email" type="email" autoComplete="email" placeholder=" " value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
                <label htmlFor="email">Email</label>
              </div>
              <div className={`${styles.float} ${styles.withAction}`}>
                <input id="password" type={showPassword ? "text" : "password"} autoComplete="current-password" placeholder=" " value={password} onChange={(e) => setPassword(e.target.value)} required />
                <label htmlFor="password">Password</label>
                <button type="button" className={styles.eye} onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Hide password" : "Show password"}>
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <div className={styles.rowBetween}>
                <button type="button" className={styles.quiet} onClick={() => go("code-email")}>Use a one-time code</button>
                <Link href={`/${locale}/forgot-password`} className={styles.link}>Forgot password?</Link>
              </div>
              <AuthButton type="submit" tone="dark" busy={loading}>Log in</AuthButton>
            </form>
          )}

          {view === "code-email" && (
            <form onSubmit={sendCode} className={styles.form}>
              {back}
              <div className={styles.head}>
                <h2 className={styles.title}>Log in with a code</h2>
                <p className={styles.sub}>We&apos;ll email you a {CODE_LENGTH}-digit code. No password needed.</p>
              </div>
              {error && <p className={styles.error} role="alert">{error}</p>}
              <div className={styles.float}>
                <input id="code-email" type="email" autoComplete="email" placeholder=" " value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
                <label htmlFor="code-email">Email</label>
              </div>
              <AuthButton type="submit" tone="dark" busy={loading}>Email me a code</AuthButton>
              <button type="button" className={`${styles.quiet} ${styles.center}`} onClick={() => go("password")}>Use my password instead</button>
            </form>
          )}

          {view === "code-verify" && (
            <div className={styles.form}>
              {back}
              <div className={styles.head}>
                <h2 className={styles.title}>Check your email</h2>
                <p className={styles.sub}>Enter the code we sent to <strong>{email.trim()}</strong></p>
              </div>
              <div className={styles.code}>
                <CodeBoxes value={code} onChange={(v) => { setCode(v); if (codeError) setCodeError(false); }} onComplete={verifyCode} error={codeError} busy={loading} disabled={loading} />
                <p className={`${styles.codeNote} ${codeError ? styles.codeNoteError : ""}`} role={codeError ? "alert" : undefined}>
                  {loading ? "Checking the code…" : codeError ? "That code didn't work. Check it, or send a new one." : "The code is valid for a few minutes."}
                </p>
              </div>
              {error && <p className={styles.error} role="alert">{error}</p>}
              <div className={styles.resend}>
                {resendIn > 0
                  ? <span>Send a new code in <b>{resendIn}s</b></span>
                  : <button type="button" className={styles.link} onClick={() => sendCode()} disabled={loading}>Send a new code</button>}
              </div>
            </div>
          )}

          {view === "success" && <SuccessSeal title="You’re in" sub="Taking you to your dashboard…" />}
        </div>
      </AutoHeight>
    </AuthShell>
  );
}
