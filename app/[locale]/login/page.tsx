"use client";

import React, { Suspense, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, ArrowLeft, Mail, KeyRound, ShieldCheck, Fingerprint, BadgeCheck } from "lucide-react";
import Button from "@/components/ui/Button/Button";
import AuthGradient from "@/components/ui/AuthGradient/AuthGradient";
import AuthProviderRow, { ProviderTile } from "@/components/auth/AuthProviders";
import { supabase } from "@/lib/supabase";
import { dashboardReturnPath } from "@/lib/requests/navigation";
import styles from "./Login.module.css";

type Mode = "password" | "code";
const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;

export default function LoginPage() {
  return <Suspense><LoginContent /></Suspense>;
}

function LoginContent() {
  const router = useRouter();
  const { locale } = useParams<{ locale: string }>();
  const searchParams = useSearchParams();
  const returnPath = dashboardReturnPath(searchParams.get("next"), locale);

  const [mode, setMode] = useState<Mode>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(
    searchParams.get("error") === "auth_callback_failed"
      ? "We couldn't sign you in. Please try again, or choose another way to log in."
      : ""
  );

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError("");
    setCode("");
    setCodeSent(false);
  };

  const handlePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setError("Email or password is incorrect.");
      setLoading(false);
    } else {
      router.push(returnPath);
    }
  };

  const sendCode = async () => {
    setLoading(true);
    setError("");
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        // New customers must sign up first, so their name and mobile are collected.
        shouldCreateUser: false,
        emailRedirectTo: `${window.location.origin}/${locale}/auth/callback?next=${encodeURIComponent(returnPath)}`,
      },
    });
    setLoading(false);
    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes("signups not allowed") || msg.includes("user not found")) {
        setError("We couldn't find an account with this email. Please create an account first.");
      } else if (error.status === 429 || msg.includes("rate limit") || msg.includes("security purposes")) {
        setError("Please wait a minute before asking for another code.");
      } else {
        setError("We couldn't send a code right now. Please try again or log in with your password.");
      }
      return;
    }
    setCodeSent(true);
    setResendIn(RESEND_SECONDS);
  };

  const handleCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeSent) { await sendCode(); return; }
    if (code.length !== CODE_LENGTH) { setError(`Please enter the ${CODE_LENGTH}-digit code.`); return; }
    setLoading(true);
    setError("");
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code, type: "email" });
    if (error) {
      setError("This code is incorrect or has expired. Please check it or request a new one.");
      setLoading(false);
    } else {
      router.push(returnPath);
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.gradient} aria-hidden="true"><AuthGradient /></div>

      <div className={styles.shell}>
        <section className={styles.formSide} aria-labelledby="login-title">
          <div className={styles.topBar}>
            <Link href={`/${locale}`} className={styles.back} aria-label="Back to website">
              <ArrowLeft size={18} strokeWidth={2.5} />
            </Link>
            <Image src="/images/logo-no-text-light.svg" alt="Zarman" width={40} height={40} priority className={styles.logo} />
          </div>

          <header className={styles.header}>
            <h1 id="login-title" className={styles.title}>Welcome back</h1>
            <p className={styles.subtitle}>
              {mode === "password"
                ? "Log in with your email and password."
                : codeSent
                  ? <>Enter the {CODE_LENGTH}-digit code we sent to <strong className={styles.emailStrong}>{email.trim()}</strong></>
                  : "We'll email you a one-time code. No password needed."}
            </p>
          </header>

          {error && <div className={styles.error} role="alert">{error}</div>}

          {mode === "password" ? (
            <form onSubmit={handlePassword} className={styles.form}>
              <div className={styles.field}>
                <label htmlFor="email">Email address</label>
                <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="آدرس ایمیل" required />
              </div>
              <div className={styles.field}>
                <div className={styles.labelRow}>
                  <label htmlFor="password">Password</label>
                  <Link href={`/${locale}/forgot-password`} className={styles.link}>Forgot password?</Link>
                </div>
                <div className={styles.passwordWrap}>
                  <input id="password" type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="رمز عبور" required />
                  <button type="button" onClick={() => setShowPassword(!showPassword)} className={styles.eye} aria-label={showPassword ? "Hide password" : "Show password"}>
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
              <Button type="submit" variant="primary" size="lg" fullWidth loading={loading}>Log in</Button>
            </form>
          ) : (
            <form onSubmit={handleCode} className={styles.form}>
              {!codeSent ? (
                <div className={styles.field}>
                  <label htmlFor="code-email">Email address</label>
                  <input id="code-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="آدرس ایمیل" required autoFocus />
                </div>
              ) : (
                <div className={styles.field}>
                  <label htmlFor="code">One-time code</label>
                  <input
                    id="code" className={styles.codeInput} inputMode="numeric" autoComplete="one-time-code" maxLength={CODE_LENGTH}
                    value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH))}
                    placeholder={"•".repeat(CODE_LENGTH)} required autoFocus
                  />
                  <div className={styles.codeMeta}>
                    <button type="button" className={styles.linkButton} onClick={() => { setCodeSent(false); setCode(""); setError(""); }}>Change email</button>
                    {resendIn > 0
                      ? <span className={styles.muted}>Resend in {resendIn}s</span>
                      : <button type="button" className={styles.linkButton} onClick={sendCode} disabled={loading}>Resend code</button>}
                  </div>
                </div>
              )}
              <Button type="submit" variant="primary" size="lg" fullWidth loading={loading}>
                {codeSent ? "Log in" : "Email me a code"}
              </Button>
            </form>
          )}

          <AuthProviderRow
            locale={locale}
            next={returnPath}
            onError={setError}
            leading={mode === "password"
              ? <ProviderTile icon={<Mail />} label="Email code" onClick={() => switchMode("code")} />
              : <ProviderTile icon={<KeyRound />} label="Password" onClick={() => switchMode("password")} />}
          />

          <footer className={styles.footer}>
            <span>Don&apos;t have an account?</span>
            <Link href={`/${locale}/register?next=${encodeURIComponent(returnPath)}`} className={styles.createButton}>Create account</Link>
          </footer>
        </section>

        <aside className={styles.brandSide} aria-label="Why Zarman">
          <div className={styles.brandGlow} aria-hidden="true" />
          <Image src="/images/logo-no-text-light.svg" alt="" width={56} height={56} className={styles.brandLogo} />
          <h2 className={styles.brandTitle}>Australia to Iran,<br />the secure way.</h2>
          <ul className={styles.points}>
            <li><span><BadgeCheck size={18} /></span>AUSTRAC-registered Remittance Dealer</li>
            <li><span><Fingerprint size={18} /></span>Log in with a password, Google or a one-time email code</li>
            <li><span><ShieldCheck size={18} /></span>Verify your identity once, then transfer with peace of mind</li>
          </ul>
          <p className={styles.brandFoot}>Zarman Exchange Pty Ltd · ABN 70 692 742 957</p>
        </aside>
      </div>
    </div>
  );
}
