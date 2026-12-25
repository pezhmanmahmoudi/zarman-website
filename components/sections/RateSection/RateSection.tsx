"use client";

import { useRef } from "react";
import { useParams } from "next/navigation";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { ScrollTrigger } from "gsap/ScrollTrigger";

import styles from "./RateSection.module.css";
import Guides from "@/components/ui/Guides/Guides";
import SectionHeading from "@/components/ui/SectionHeading/SectionHeading";
import ConverterFa from "./ConverterFa";
import PriceChart from "./PriceChart"; 

// ثبت پلاگین اسکرول
if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger);
}

export default function RateSection() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";

  // انیمیشن نرم برای ظاهر شدن (Reveal) المان‌ها هنگام اسکرول
  useGSAP(
    () => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const el = sectionRef.current;
      if (!el) return;

      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: el,
          start: "top 75%", // وقتی بالای سکشن به 75% صفحه رسید شروع می‌شود
        },
        defaults: { ease: "power3.out", duration: 0.8 },
      });

      // انیمیشن متون هدر
      tl.fromTo(`.${styles.header}`, { autoAlpha: 0, y: 20 }, { autoAlpha: 1, y: 0 })
        // انیمیشن کارت‌ها (مبدل و نمودار)
        .fromTo(
          `.${styles.grid} > div`,
          { autoAlpha: 0, y: 40 },
          { autoAlpha: 1, y: 0, stagger: 0.15, duration: 1 },
          "-=0.4"
        );
    },
    { scope: sectionRef }
  );

  return (
    <section
      id="rates"
      ref={sectionRef}
      className={styles.section}
      aria-labelledby="rate-section-title"
    >
      <Guides />
      <div className={styles.container}>
        <SectionHeading
          id="rate-section-title"
          className={styles.header}
          title={isEn ? "Calculate instantly, see every change." : "محاسبه سریع، شفافیت در روند."}
        >
          {isEn
            ? "Estimate what you send and receive with the latest published rates, and follow how the rate has moved."
            : "مبلغ را با آخرین نرخ منتشرشده برآورد کنید و تغییرات نرخ را در نمودار ببینید."}
        </SectionHeading>

        <div className={styles.grid}>
          {/* ستون راست: ماشین حساب تاریک */}
          <div className={styles.converterCol}>
            <ConverterFa />
          </div>

          {/* ستون چپ: نمودار تعاملی تاریک */}
          <div className={styles.chartCol}>
            <PriceChart />
          </div>
        </div>
      </div>
    </section>
  );
}
