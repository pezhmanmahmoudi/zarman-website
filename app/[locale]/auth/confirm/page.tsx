"use client";

import { useParams, useRouter } from "next/navigation";
import AuthShell from "@/components/auth/AuthShell";
import AuthButton from "@/components/auth/AuthButton";
import styles from "@/components/auth/AuthForm.module.css";

/** Shown after an email confirmation link: the same card as login and sign-up. */
export default function ConfirmEmailPage() {
  const router = useRouter();
  const { locale } = useParams<{ locale: string }>();

  return (
    <AuthShell locale={locale} title="You’re" accent="verified.">
      <div className={styles.view}>
        <div className={`${styles.success} ${styles.successStatic}`}>
          <svg className={styles.seal} viewBox="0 0 88 88" aria-hidden="true">
            <defs>
              <linearGradient id="sealInk" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#06b6d4" />
                <stop offset="0.4" stopColor="#4f46e5" />
                <stop offset="0.75" stopColor="#c026d3" />
                <stop offset="1" stopColor="#fb7185" />
              </linearGradient>
            </defs>
            <circle className={styles.sealRing} cx="44" cy="44" r="40" />
            <path className={styles.sealTick} d="M28 45 L39 56 L61 33" />
          </svg>
          <h2 className={styles.title}>Email confirmed</h2>
          <p className={styles.sub}>Your Zarman account is ready. Log in to continue.</p>
        </div>
        <AuthButton tone="dark" onClick={() => router.push(`/${locale}/login`)}>Continue to log in</AuthButton>
      </div>
    </AuthShell>
  );
}
