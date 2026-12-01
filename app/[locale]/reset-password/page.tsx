"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import AuthShell from "@/components/auth/AuthShell";
import AuthButton from "@/components/auth/AuthButton";
import AutoHeight from "@/components/auth/AutoHeight";
import NewPasswordFields from "@/components/auth/NewPasswordFields";
import SuccessSeal from "@/components/auth/SuccessSeal";
import { passwordProblem } from "@/components/auth/password";
import { supabase } from "@/lib/supabase";
import styles from "@/components/auth/AuthForm.module.css";

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Choose a new password for the signed-in account (reached after a reset code or link). */
export default function ResetPasswordPage() {
  const router = useRouter();
  const { locale } = useParams<{ locale: string }>();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ password?: string; confirm?: string }>({});
  const [loading, setLoading] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(false);
  const [done, setDone] = useState(false);
  const redirectTimer = useRef<number | null>(null);

  useEffect(() => () => { if (redirectTimer.current) window.clearTimeout(redirectTimer.current); }, []);

  const fail = (message: string) => {
    setError(message);
    setLoading(false);
    setShaking(true);
    window.setTimeout(() => setShaking(false), 460);
  };

  const save = async (e: React.FormEvent) => {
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
      if (msg.includes("session")) { setLoading(false); setExpired(true); return; }
      if (msg.includes("different from the old")) fail("Choose a password you haven't used before.");
      else fail("We couldn't save your new password. Please try again.");
      return;
    }
    setLoading(false);
    setDone(true);
    const dashboard = `/${locale}/dashboard`;
    router.prefetch(dashboard);
    redirectTimer.current = window.setTimeout(() => router.push(dashboard), prefersReducedMotion() ? 400 : 1700);
  };

  const view = done ? "success" : expired ? "expired" : "form";

  return (
    <AuthShell locale={locale} title="Reset your" accent="password." quiet={done} legal={!done}>
      <AutoHeight className={shaking ? styles.shake : undefined}>
        <div key={view} className={styles.view}>
          {view === "form" && (
            <form onSubmit={save} className={styles.form} noValidate>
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

          {view === "expired" && (
            <div className={styles.form}>
              <div className={styles.head}>
                <h2 className={styles.title}>This reset has expired</h2>
                <p className={styles.sub}>For your security, reset codes only work for a short time. Ask for a new code to continue.</p>
              </div>
              <AuthButton tone="dark" onClick={() => router.push(`/${locale}/forgot-password`)}>Get a new code</AuthButton>
              <p className={styles.switch}>
                Remembered it? <Link href={`/${locale}/login`}>Log in</Link>
              </p>
            </div>
          )}

          {view === "success" && <SuccessSeal title="Password updated" sub="Taking you to your dashboard…" />}
        </div>
      </AutoHeight>
    </AuthShell>
  );
}
