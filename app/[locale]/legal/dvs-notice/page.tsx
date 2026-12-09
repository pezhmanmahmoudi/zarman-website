import type { Metadata } from "next";
import { getPageMetadata } from "@/lib/seo";
import { permanentRedirect } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import styles from "@/styles/Legal.module.css";

export const metadata: Metadata = getPageMetadata({
  locale: "en",
  path: "/legal/dvs-notice",
  title: "Identity Verification Collection Notice",
  description: "Collection notice for identity verification through the Document Verification Service.",
  alternatePaths: { en: "/legal/dvs-notice" },
});

export default async function DVSNoticePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (locale === "fa") permanentRedirect("/en/legal/dvs-notice");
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
          <h1 className={styles.title}>Identity Verification Collection Notice</h1>
          <p className={styles.lastUpdated}>Document Verification Service (DVS)</p>
        </header>

        <div className={styles.content}>
          <p>
            This document explains how <strong>ZARMAN EXCHANGE PTY LTD</strong> [ABN: 70 692 742 957] (we, us, our) will collect, use, disclose and store your personal information to verify your identity document(s) using the Attorney-General&apos;s Department&apos;s Document Verification Service (DVS). This will only occur with your express consent.
          </p>
          <p>
            We are bound by the provisions of the <em>Privacy Act 1988 (Cth)</em> (Privacy Act), including the Australian Privacy Principles (APPs), as well as the <em>Identity Verification Services Act 2023 (Cth)</em> (IVS Act). Your personal information will be handled in accordance with our obligations under this legislation.
          </p>

          <h2>Why is your personal information being collected?</h2>
          <p>
            We are required and authorised by the <em>Anti-Money Laundering and Counter-Terrorism Financing Act 2006</em> (AML/CTF Act) to verify your identity before we can provide you with remittance and foreign exchange services.
          </p>

          <h2>How will we handle your personal information?</h2>
          <p>
            We collect your personal information through our website, online forms, and in-person interactions. The information you provide will be sent to the DVS Hub, administered by the Attorney-General&apos;s Department, and matched against official records held by the government agency responsible for issuing the identity document.
          </p>
          <p>
            For Australian passports, Australian driver licences, Medicare cards, our standard online verification form collects document details rather than photos or scans. We retain the relevant identity details and verification records for our legal record-keeping obligations. Alternative verification may require supporting documents, such as certified copies, proof of address or source-of-funds evidence. These files are stored securely for review and retained only as required for verification and our legal obligations.
          </p>

          <h2>How will the Attorney-General&apos;s Department handle your personal information?</h2>
          <p>
            The DVS Hub facilitates information transfer between us and the document issuer. The DVS Hub itself does not retain any personal information and the Attorney-General&apos;s Department cannot view or edit any of the personal information transmitted through the DVS Hub.
          </p>

          <h2>What happens if you don&apos;t provide your personal information?</h2>
          <p>
            You do not have to agree to electronic identity verification. Contact us to arrange an alternative method, such as manually certified copies or live video verification. If you do not provide the information needed to verify your identity, we may not be able to provide our services. Information about third-party document verification systems is available at <a href="https://www.idmatch.gov.au">www.idmatch.gov.au</a>.
          </p>

          <h2>Other disclosures</h2>
          <p>Where necessary, we may disclose your personal information to third parties, including:</p>
          <ul>
            <li>Outsourced service providers that connect us to the DVS Hub;</li>
            <li>Identity service providers (such as RapidID);</li>
            <li>Law enforcement agencies in certain circumstances.</li>
          </ul>

          <h2>Contact details</h2>
          <p>
            Email: info@zarman.com.au<br />
            Telephone: 0497851631<br />
          </p>
        </div>
      </div>
    </div>
  );
}
