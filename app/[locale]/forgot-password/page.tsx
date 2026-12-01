"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import AuthShell from "@/components/auth/AuthShell";
import AuthButton from "@/components/auth/AuthButton";
import AutoHeight from "@/components/auth/AutoHeight";
import CodeBoxes from "@/components/auth/CodeBoxes";
import NewPasswordFields from "@/components/auth/NewPasswordFields";
import SuccessSeal from "@/components/auth/SuccessSeal";
import { passwordProblem } from "@/components/auth/password";
import { supabase } from "@/lib/supabase";
import styles from "@/components/auth/AuthForm.module.css";

type View = "email" | "verify" | "password" | "success";
const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Email → 6-digit code → new password, all in the same card as login and sign-up. */
export default function ForgotPasswordPage() {
  const router = useRouter();
  const { locale } = useParams<{ locale: string }>();

  const [view, setView] = useState<View>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ password?: string; confirm?: string }>({});
  const [loading, setLoading] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [error, setError] = useState("");
  const redirectTimer = useRef<number | null>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [resendIn]);

  useEffect(() => () => { if (redirectTimer.current) window.clearTimeout(redirectTimer.current); }, []);

  const fail = (message: string) => {
    setError(message);
    setLoading(false);
    setShaking(true);
    window.setTimeout(() => setShaking(false), 460);
  };

  const sendCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLoading(true);
    setError("");
    // The reset endpoint answers the same way for unknown addresses, so this
    // never reveals whether an account exists.
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
    if (error) {
      const msg = error.message.toLowerCase();
      if (error.status === 429 || msg.includes("rate limit") || msg.includes("security purposes")) fail("Please wait a minute before asking for another code.");
      else fail("We couldn't send a code right now. Please try again.");
      return;
    }
    setLoading(false);
    setCode("");
    setCodeError(false);
    setView("verify");
    setResendIn(RESEND_SECONDS);
  };

  const verifyCode = async (value: string) => {
    if (value.length !== CODE_LENGTH || loading) return;
    setLoading(true);
    setCodeError(false);
    setError("");
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: value, type: "recovery" });
    setLoading(false);
    if (error) setCodeError(true);
    else setView("password");
  };

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: { password?: string; confirm?: string } = {};
    const problem = passwordProblem(password);
    if (problem) found.password = problem;
    if (!confirm) found.confirm = "Enter your new password again.";
    else if (password !== confirm) found.confirm = "The passwords don't match.";
    setFieldErrors(found);
    if (Object.keys(found).length) { fail(""); return; }

    setLoading(true);
    setError("");
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes("different from the old")) fail("Choose a password you haven't used before.");
      else if (msg.includes("session")) fail("Your reset code has expired. Please ask for a new one.");
      else fail("We couldn't save your new password. Please try again.");
      return;
    }
    setLoading(false);
    setView("success");
    const dashboard = `/${locale}/dashboard`;
    router.prefetch(dashboard);
    redirectTimer.current = window.setTimeout(() => router.push(dashboard), prefersReducedMotion() ? 400 : 1700);
  };

  return (
    <AuthShell locale={locale} title="Reset your" accent="password." quiet={view === "success"} legal={view === "email"}>
      <AutoHeight className={shaking ? styles.shake : undefined}>
        <div key={view} className={styles.view}>
          {view === "email" && (
            <form onSubmit={sendCode} className={styles.form}>
              <Link href={`/${locale}/login`} className={styles.back}>
                <ChevronLeft size={16} strokeWidth={2.4} aria-hidden="true" />
                Back to log in
              </Link>
              <div className={styles.head}>
                <h2 className={styles.title}>Forgot your password?</h2>
                <p className={styles.sub}>Enter your account email and we&apos;ll send you a {CODE_LENGTH}-digit code to choose a new one.</p>
              </div>
              {error && <p className={styles.error} role="alert">{error}</p>}
              <div className={styles.float}>
                <input id="email" type="email" autoComplete="email" placeholder=" " value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
                <label htmlFor="email">Email</label>
              </div>
              <AuthButton type="submit" tone="dark" busy={loading}>Email me a code</AuthButton>
              <p className={styles.switch}>
                Remembered it? <Link href={`/${locale}/login`}>Log in</Link>
              </p>
            </form>
          )}

          {view === "verify" && (
            <div className={styles.form}>
              <button type="button" className={styles.back} onClick={() => { setView("email"); setError(""); }}>
                <ChevronLeft size={16} strokeWidth={2.4} aria-hidden="true" />
                Change email
              </button>
              <div className={styles.head}>
                <h2 className={styles.title}>Check your email</h2>
                <p className={styles.sub}>If an account uses <strong>{email.trim()}</strong>, we&apos;ve sent it a code.</p>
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

          {view === "password" && (
            <form onSubmit={savePassword} className={styles.form} noValidate>
              <div className={styles.head}>
                <h2 className={styles.title}>Choose a new password</h2>
                <p className={styles.sub}>You&apos;ll use it the next time you log in.</p>
              </div>
              {error && <p className={styles.error} role="alert">{error}</p>}
              <NewPasswordFields
                password={password}
                confirm={confirm}
                onPassword={(v) => { setPassword(v); if (fieldErrors.password) setFieldErrors((f) => ({ ...f, password: undefined })); }}
                onConfirm={(v) => { setConfirm(v); if (fieldErrors.confirm) setFieldErrors((f) => ({ ...f, confirm: undefined })); }}
                errors={fieldErrors}
                autoFocus
              />
              <AuthButton type="submit" tone="dark" busy={loading}>Save new password</AuthButton>
            </form>
          )}

          {view === "success" && <SuccessSeal title="Password updated" sub="Taking you to your dashboard…" />}
        </div>
      </AutoHeight>
    </AuthShell>
  );
}
