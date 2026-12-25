"use client";

import { useParams } from "next/navigation";
import Frame from "@/components/ui/Frame/Frame";
import shared from "@/components/ui/Section/Section.module.css";
import ConverterFa from "./ConverterFa";
import PriceChart from "./PriceChart";
import styles from "./RateSection.module.css";

/** The calculator and the price chart as one glass panel over the silk, like the login card. */
export default function RateSection() {
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";

  return (
    <section id="rates" className={`${shared.section} ${styles.section}`} aria-labelledby="rate-section-title">
      <Frame />
      <div className={shared.container}>
        <div className={shared.head}>
          <h2 id="rate-section-title" className={shared.title}>
            {isEn ? "Calculate Instantly, Stay Transparent" : "محاسبه سریع، شفافیت در روند"}
          </h2>
          <p className={shared.lead}>
            {isEn
              ? "Estimate your send and receive amounts using the latest published rates. The chart shows historical rate changes."
              : "مبلغ ارسالی و دریافتی خود را با آخرین نرخ منتشرشده برآورد کنید و تغییرات نرخ را در نمودار تاریخی ببینید."}
          </p>
        </div>

        <div className={styles.stage}>
          <div className={styles.panel}>
            <ConverterFa />
            <div className={styles.chartCol}>
              <PriceChart />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
