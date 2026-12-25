"use client";

import React, { useRef } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import dynamic from "next/dynamic";
import Guides from "@/components/ui/Guides/Guides";
import Reveal, { useNearView } from "@/components/ui/Reveal/Reveal";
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

// three.js and the globe load only as the visitor approaches the section, not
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
    <section id="about" className={styles.about} aria-label={isEn ? "About Zarman" : "درباره زرمان"}>
      <noscript>
        <style>{`#about .${styles.contentArea} > * { opacity: 1 !important; visibility: visible !important; transform: none !important; }`}</style>
      </noscript>
      <section className={styles.section}>
        <Guides />
        <div className={styles.card}>
          <div className={styles.cardSurface}>
            <div className={`${styles.layoutGrid} ${isEn ? styles.layoutGridEn : ""}`}>
              <div className={`${styles.contentArea} ${isEn ? styles.contentAreaEn : ""}`}>
                <Reveal
                  as="h2"
                  className={`${styles.mainTitle} ${isEn ? styles.mainTitleEn : ""}`}
                  amount={0.45}
                  from={{ y: 40 }}
                  duration={1.0}
                  delay={0.28}
                >
                  {isEn ? "A Bridge of Trust Between Two Countries" : "پل اعتماد میان دو کشور"}
                </Reveal>

                <Reveal
                  as="p"
                  className={`${styles.bodyText} ${isEn ? styles.bodyTextEn : ""}`}
                  amount={0.45}
                  from={{ y: 26 }}
                  duration={1.05}
                  delay={0.42}
               >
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
              </Reveal>

              </div>

              <Reveal
                as="div"
                className={`${styles.globeArea} ${isEn ? styles.globeAreaEn : ""}`}
                amount={0.25}
                from={{ y: 24 }}
                duration={1.2}
                delay={0.34}
              >
                <div className={`${styles.globeWrapper} ${isEn ? styles.globeWrapperEn : ""}`}>
                  <NearbyAboutGlobe />
                </div>
              </Reveal>
            </div>
          </div>
        </div>
      </section>
    </section>
  );
}
