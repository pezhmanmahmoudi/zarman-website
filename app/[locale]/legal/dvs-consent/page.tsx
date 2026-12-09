import type { Metadata } from "next";
import { getPageMetadata } from "@/lib/seo";
import { permanentRedirect } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import styles from "@/styles/Legal.module.css";
import { KYC_DVS_CONSENT_STATEMENT } from "@/lib/kyc/consent";

export const metadata: Metadata = getPageMetadata({
  locale: "en",
  path: "/legal/dvs-consent",
  title: "Identity Verification Consent",
  description: "Consent for identity verification checks for Zarman Exchange services.",
  alternatePaths: { en: "/legal/dvs-consent" },
});

export default async function DVSConsentPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (locale === "fa") permanentRedirect("/en/legal/dvs-consent");
  return (
    <div className={styles.pageWrapper} lang="en" dir="ltr">
      <div className={styles.container}>

        <div className={styles.topNav}>
          <Link href="/en" className={styles.backHome} aria-label="Back to Website">
            <ArrowLeft size={18} strokeWidth={2.5} />
          </Link>
        </div>

        <div className={styles.logoContainer}>
          <Image
            src="/images/brand/zarman-mark-small.svg"
            alt="Zarman Logo"
            width={80}
            height={80}
            priority
            className={styles.logoImage}
          />
        </div>

        <header className={styles.header}>
          <h1 className={styles.title}>Identity Verification Consent</h1>
          <p className={styles.lastUpdated}>Zarman Exchange Pty Ltd</p>
        </header>

        <div className={styles.consentBlock}>
          <p>
            {KYC_DVS_CONSENT_STATEMENT}
          </p>
        </div>
        
      </div>
    </div>
  );
}
