"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import Frame from "@/components/ui/Frame/Frame";
import shared from "@/components/ui/Section/Section.module.css";
import type { CustomerRequestType } from "@/lib/pricing";
import ConverterFa from "./ConverterFa";
import PriceChart from "./PriceChart";
import styles from "./RateSection.module.css";

/** The calculator and the price chart as one glass panel over the silk, like the login card. */
export default function RateSection() {
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";
  const [direction, setDirection] = useState<CustomerRequestType>("sell_aud");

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
            <ConverterFa onDirectionChange={setDirection} />
            <div className={styles.chartCol}>
              {/* The chart follows the rate the calculator uses: Zarman buys the dollars sent to Iran and sells the ones sent to Australia. */}
              <PriceChart rate={direction === "sell_aud" ? "buy_aud" : "sell_aud"} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
