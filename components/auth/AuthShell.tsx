"use client";

import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import AuthGradient from "@/components/ui/AuthGradient/AuthGradient";
import TwinClocks from "./TwinClocks";
import styles from "./AuthShell.module.css";

type Props = {
  locale: string;
  /** Headline on large screens, e.g. "Welcome" + "back." (the accent gets the silk ink). */
  title: string;
  accent: string;
  /** Hides the headline from screen readers while the card says something more important. */
  quiet?: boolean;
  legal?: boolean;
  children: ReactNode;
};

/**
 * Shared frame for the login and sign-up pages: the silk wave, faint hairline guides,
 * the brand bar, a headline with Sydney/Tehran clocks (large screens only) and the glass card.
 */
export default function AuthShell({ locale, title, accent, quiet, legal = true, children }: Props) {
  return (
    <main className={styles.page}>
      <div className={styles.wave} aria-hidden="true"><AuthGradient /></div>

      <div className={styles.guides} aria-hidden="true">
        <span className={`${styles.rule} ${styles.ruleTop}`} />
        <span className={`${styles.rule} ${styles.ruleBottom}`} />
        <div className={styles.frame}>
          <span className={`${styles.col} ${styles.colStart}`} />
          <span className={`${styles.col} ${styles.colSplit}`} />
          <span className={`${styles.col} ${styles.colEnd}`} />
          {["Start", "Split", "End"].map((x) => ["Top", "Bottom"].map((y) => (
            <span key={x + y} className={`${styles.mark} ${styles[`at${x}`]} ${styles[`at${y}`]}`} />
          )))}
        </div>
      </div>

      <header className={styles.topBar}>
        <Link href={`/${locale}`} className={styles.brand} aria-label="Zarman Exchange home">
          <Image src="/images/brand/zarman-mark-small.svg" alt="" width={30} height={30} priority className={styles.brandLogo} />
          <span className={styles.brandName}>Zarman <span>Exchange</span></span>
        </Link>
        <Link href={`/${locale}`} className={styles.home}>
          <ArrowLeft size={16} strokeWidth={2.2} aria-hidden="true" />
          <span>Back to site</span>
        </Link>
      </header>

      <div className={styles.layout}>
        <section className={styles.intro} aria-hidden={quiet || undefined}>
          <h1 className={styles.display}>
            {title} <span className={styles.ink}>{accent}</span>
          </h1>
          <div className={styles.clocks}><TwinClocks /></div>
        </section>

        <section className={styles.card} aria-live="polite">
          {children}
          {legal && (
            <footer className={styles.legal}>
              <Link href={`/${locale}/legal/privacy-policy`}>Privacy policy</Link>
              <span aria-hidden="true" />
              <Link href={`/${locale}/legal/terms`}>Terms of use</Link>
            </footer>
          )}
        </section>
      </div>
    </main>
  );
}
