"use client";

import React, { useRef } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import dynamic from "next/dynamic";
import Frame from "@/components/ui/Frame/Frame";
import shared from "@/components/ui/Section/Section.module.css";
import { useNearView } from "@/components/ui/Reveal/Reveal";
import styles from "./About.module.css";

const AboutGlobe = dynamic(() => import("./AboutGlobe"), {
  ssr: false,
  loading: () => (
    <div
      role="status"
      aria-live="polite"
      className="w-full h-full"
      style={{ minHeight: "400px", backgroundColor: "transparent" }}
    >
      <span className="sr-only">Loading globe...</span>
    </div>
  ),
});

// The globe loads only as the visitor approaches the section, not
// with the page; the placeholder keeps the same box so nothing shifts.
function NearbyAboutGlobe() {
  const ref = useRef<HTMLDivElement>(null);
  const near = useNearView(ref, { margin: "800px 0px" });

  return (
    <div ref={ref} style={{ width: "100%", height: "100%" }}>
      {near ? (
        <AboutGlobe />
      ) : (
        <div aria-hidden="true" className="w-full h-full" style={{ minHeight: "400px", backgroundColor: "transparent" }} />
      )}
    </div>
  );
}


export default function About() {
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";

  return (
    <section id="about" className={`${shared.section} ${styles.section}`} aria-label={isEn ? "About Zarman" : "درباره زرمان"}>
      <Frame />
      <div className={`${shared.container} ${styles.layout}`}>
        <div className={styles.copy}>
          <h2 className={shared.title}>
            {isEn ? "A Bridge of Trust Between Two Countries" : "پل اعتماد میان دو کشور"}
          </h2>
          <p className={`${shared.lead} ${styles.body}`}>
            {isEn ? (
              <>
                Zarman Exchange is an Iranian-Australian platform for remittance requests between Australia and Iran. View Australian dollar to toman rates, submit your request and follow its progress, with support in Persian and English.
                <br /><br />
                The service is operated by ZARMAN EXCHANGE PTY LTD (ABN 70 692 742 957). Requests are subject to identity verification and transaction review. <Link href="/en/about">Read our business and registration information.</Link>
              </>
            ) : (
              <>
                صرافی زرمان یک پلتفرم ایرانی–استرالیایی برای ثبت درخواست حواله بین استرالیا و ایران است. نرخ دلار استرالیا به تومان را ببینید، درخواست خود را ثبت کنید و با پشتیبانی فارسی و انگلیسی، مراحل آن را پیگیری کنید.
                <br /><br />
                این خدمات توسط شرکت ZARMAN EXCHANGE PTY LTD با شماره ABN 70 692 742 957 ارائه می‌شود. انجام درخواست‌ها منوط به احراز هویت و بررسی تراکنش است. <Link href="/fa/about">اطلاعات شرکت و ثبت ارائه‌دهنده حواله را بخوانید.</Link>
              </>
            )}
          </p>
        </div>

        <div className={styles.globe}>
          <NearbyAboutGlobe />
        </div>
      </div>
    </section>
  );
}
