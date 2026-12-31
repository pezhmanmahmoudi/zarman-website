"use client";

import { useParams } from "next/navigation";
import styles from "./FinalCTA.module.css";
import shared from "@/components/ui/Section/Section.module.css";
import Button from "@/components/ui/Button/Button";
import Frame from "@/components/ui/Frame/Frame";
import SilkWave from "@/components/ui/SilkWave/SilkWave";
import { useSummerNewYear } from "@/hooks/useSummerNewYear";
import { SILK_SUMMER } from "@/lib/seasonal/summer-new-year";
import {
  buildWhatsAppUrl,
  WHATSAPP_MESSAGE_SIGNUP_HELP,
} from "@/lib/constants/contact";

/** The page closes the way the login page opens: silk, one large line, one glass card. */
export default function FinalCTA({ summer: summerFromServer = false }: { summer?: boolean }) {
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";
  const summer = useSummerNewYear(summerFromServer);
  const whatsappUrl = buildWhatsAppUrl(isEn
    ? "Hello, I would like help registering and requesting a transfer with Zarman Exchange."
    : WHATSAPP_MESSAGE_SIGNUP_HELP);

  return (
    <section id="contact" className={styles.section} data-summer={summer || undefined} aria-label={isEn ? "Final sign up" : "ثبت نام نهایی"}>
      <Frame split="calc(100% - 24px - 448px - 36px)" />
      <div className={styles.wave} aria-hidden="true">
        <SilkWave mirror={!isEn} portraitStretch={0.75} maxPixelRatio={1.5} palette={summer ? SILK_SUMMER : undefined} sparkle={summer ? 1 : 0} />
      </div>
      <div className={`${shared.container} ${styles.layout}`}>
        <div className={styles.pane}>
          <h2 className={styles.title}>
            {isEn
              ? <>Financial management — <span className={styles.ink}><span>borderless,</span> <span>worry-free.</span></span></>
              : <>مدیریت مالی؛ <span className={styles.ink}><span>بدون مرز،</span> <span>بدون دغدغه.</span></span></>}
          </h2>

          <div className={styles.card}>
            <p className={styles.text}>
              {isEn
                ? "Forget complex traditional processes. Take full control of your currency transactions in one integrated ecosystem — right now."
                : "فرآیندهای پیچیده‌ی سنتی را فراموش کنید. همین حالا کنترل کامل تراکنش‌های ارزی خود را در یک اکوسیستم یکپارچه به دست بگیرید."}
            </p>
            <div className={styles.actions}>
              <Button href={`/${locale}/register`} variant="primary" size="md" fullWidth>
                {isEn ? "Create Account" : "ایجاد حساب کاربری"}
              </Button>
              <Button href={whatsappUrl} variant="secondary" size="md" fullWidth target="_blank" rel="noopener noreferrer">
                {isEn ? "I need consultation" : "نیاز به مشاوره دارم"}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
