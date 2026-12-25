"use client";

import { useRef } from "react";
import { useParams } from "next/navigation";
import Image from "next/image";
import { Check } from "lucide-react";
import Frame from "@/components/ui/Frame/Frame";
import { useNearView } from "@/components/ui/Reveal/Reveal";
import shared from "@/components/ui/Section/Section.module.css";
import { useRates } from "@/context/RateContext";
import { WHATSAPP_MESSAGE_TRANSFER_HELP } from "@/lib/constants/contact";
import { formatLocalizedNumber } from "@/lib/numbers";
import styles from "./TrustStrip.module.css";

/*
 * Four promises, each shown with the piece of the product that keeps it. The
 * pictures are drawn from the customer dashboard's own screens and wording
 * (components/requests, DashboardIdentityCard); they illustrate the text beside
 * them and are hidden from screen readers.
 */

/** The quote a customer reviews before confirming, at today's published rate. */
function QuotePicture({ isEn }: { isEn: boolean }) {
  const { currentRates } = useRates();
  const locale = isEn ? "en" : "fa";
  const rate = currentRates.buyAUD ?? 0;
  const amount = 3000;
  const n = (v: number) => (v > 0 ? formatLocalizedNumber(v, locale, { maximumFractionDigits: 0 }) : "—");
  const toman = isEn ? "Toman" : "تومان";
  return (
    <div className={`${styles.sheet} ${styles.quote}`}>
      <div className={styles.row}>
        <span>{isEn ? "Exchange rate" : "نرخ تبدیل"}</span>
        <b>{n(rate)} <small>{toman}</small></b>
      </div>
      <div className={styles.row}>
        <span>{isEn ? "Total to pay" : "مجموع پرداخت"}</span>
        <b>{n(amount)} <small>{isEn ? "AUD" : "دلار استرالیا"}</small></b>
      </div>
      <div className={styles.total}>
        <span>{isEn ? "Recipient receives" : "دریافتی گیرنده"}</span>
        <strong>{n(rate * amount)} <small>{toman}</small></strong>
      </div>
    </div>
  );
}

/** The transfer's milestones, as the dashboard names them (lib/requests/journey.ts). */
function JourneyPicture({ isEn }: { isEn: boolean }) {
  const ref = useRef<HTMLUListElement>(null);
  const seen = useNearView(ref, { amount: 0.4 });
  const steps = isEn
    ? ["Request Review", "Approved (Ready to Pay)", "Receipt Review", "Funds Confirmed", "Transfer Completed"]
    : ["بررسی درخواست", "تأیید درخواست (آماده واریز)", "بررسی رسید بانکی", "تأیید دریافت وجه", "تکمیل تراکنش"];
  return (
    <ul ref={ref} className={`${styles.sheet} ${styles.journey}`} data-seen={seen || undefined}>
      {steps.map((step, i) => (
        <li key={step} style={{ "--i": i } as React.CSSProperties}>
          <span className={styles.node}><Check strokeWidth={3} /></span>
          {step}
        </li>
      ))}
    </ul>
  );
}

/** The message our WhatsApp button opens with. */
function ChatPicture({ isEn }: { isEn: boolean }) {
  return (
    <div className={styles.chat}>
      <div className={styles.chatHead}>
        <Image src="/images/brand/zarman-mark-small.svg" alt="" width={40} height={40} />
        <span>
          <b>{isEn ? "Zarman Exchange" : "صرافی زرمان"}</b>
          <small dir="ltr">+61 497 851 631</small>
        </span>
      </div>
      <p className={styles.bubble}>
        {isEn ? "Hello, I found Zarman online and would like help with a money transfer." : WHATSAPP_MESSAGE_TRANSFER_HELP}
        <svg viewBox="0 0 18 11" aria-hidden="true"><path d="M1 6l3.5 3.5L11 2M7.5 9.5L14 2.5" /></svg>
      </p>
    </div>
  );
}

/** An ID document, checked. */
function IdentityPicture({ isEn }: { isEn: boolean }) {
  return (
    <div className={styles.identity}>
      <div className={`${styles.sheet} ${styles.idCard}`}>
        <svg className={styles.portrait} viewBox="0 0 88 108" aria-hidden="true">
          <circle cx="44" cy="42" r="17" />
          <path d="M12 108c0-20 14-34 32-34s32 14 32 34z" />
        </svg>
        <div className={styles.idLines}><i /><i /><i /><i /></div>
      </div>
      <div className={styles.verified}>
        <span><Check strokeWidth={3} /></span>
        {isEn ? "Your identity is verified" : "هویت شما تأیید شده است"}
      </div>
    </div>
  );
}

export default function TrustStrip() {
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";

  const trustItems = [
    {
      id: "competitive-rates",
      title: isEn ? "Personalised Rate" : "نرخ شخصی سازی شده",
      text: isEn
        ? "Review the rate offered for your account, transfer amount and direction before confirming a transaction."
        : "پیش از تأیید تراکنش، نرخ پیشنهادی متناسب با حساب کاربری، مبلغ و جهت حواله را بررسی کنید.",
      Picture: QuotePicture,
      tile: styles.rate,
    },
    {
      id: "fast-settlement",
      title: isEn ? "Transfer Tracking" : "پیگیری انتقال و تسویه",
      text: isEn
        ? "Follow your request through the account dashboard. Settlement timing depends on verification, receipt of funds and banking availability."
        : "وضعیت درخواست را در داشبورد حساب کاربری پیگیری کنید. زمان تسویه به احراز هویت، دریافت وجه و شرایط بانکی بستگی دارد.",
      Picture: JourneyPicture,
      tile: styles.tracking,
    },
    {
      id: "transfer-support",
      title: isEn ? "Support for Your Transfer" : "پشتیبانی در مراحل حواله",
      text: isEn
        ? "Contact our team through WhatsApp for help with registration, documents and transfer updates."
        : "برای راهنمایی ثبت‌نام، مدارک و پیگیری حواله از طریق واتس‌اپ با تیم زرمان در ارتباط باشید.",
      Picture: ChatPicture,
      tile: styles.support,
    },
    {
      id: "max-security",
      title: isEn ? "Identity and Privacy" : "احراز هویت و حریم خصوصی",
      text: isEn
        ? "Identity checks form part of the transfer process. Our privacy policy explains how personal information is collected and used."
        : "بررسی هویت بخشی از فرایند حواله است. نحوه جمع‌آوری و استفاده از اطلاعات شخصی در سیاست حریم خصوصی توضیح داده شده است.",
      Picture: IdentityPicture,
      tile: styles.privacy,
    },
  ];

  return (
    <section id="trust" className={`${shared.section} ${shared.mist}`} aria-labelledby="trust-strip-title">
      <Frame />
      <div className={shared.container}>
        <div className={shared.head}>
          <h2 id="trust-strip-title" className={shared.title}>
            {isEn ? "Clear rates, transfer tracking and support" : "نرخ مشخص، پیگیری حواله و پشتیبانی"}
          </h2>
        </div>

        <div className={styles.grid}>
          {trustItems.map(({ id, title, text, Picture, tile }) => (
            <article key={id} className={`${styles.tile} ${tile}`}>
              <div className={styles.copy}>
                <h3 className={styles.tileTitle}>{title}</h3>
                <p className={styles.tileText}>{text}</p>
              </div>
              <div className={styles.picture} aria-hidden="true"><Picture isEn={isEn} /></div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
