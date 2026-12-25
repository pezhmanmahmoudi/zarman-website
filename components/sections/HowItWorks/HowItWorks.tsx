"use client";

import { useParams } from "next/navigation";
import Frame from "@/components/ui/Frame/Frame";
import shared from "@/components/ui/Section/Section.module.css";
import styles from "./HowItWorks.module.css";

const stepsFa = [
  {
    id: "step-1",
    number: "01",
    title: "ثبت درخواست تراکنش",
    text: "وارد حساب کاربری شوید و مبلغ و جهت حواله را در داشبورد وارد کنید. نرخ پیشنهادی و شرایط پرداخت را بررسی و سپس درخواست تراکنش را ثبت نمایید. برای راهنمایی می‌توانید از طریق واتس‌اپ با زرمان تماس بگیرید.",
  },
  {
    id: "step-2",
    number: "02",
    title: "احراز هویت (KYC)",
    text: "زرمان پیش از پردازش حواله هویت شما را بررسی می‌کند. مدرک شناسایی معتبر و اطلاعات درخواستی را ارسال کنید؛ بسته به شرایط تراکنش ممکن است مدارک بیشتری لازم باشد.",
  },
  {
    id: "step-3",
    number: "03",
    title: "واریز وجه",
    text: "پس از تایید هویت، اطلاعات حساب بانکی جهت واریز در اختیار شما قرار می‌گیرد. در این مرحله، کافیست مبلغ مشخص‌شده را در زمان مقرر به حساب زرمان واریز نمایید.",
  },
  {
    id: "step-4",
    number: "04",
    title: "انتقال و تسویه نهایی",
    text: "پس از تأیید دریافت وجه و تکمیل بررسی‌های لازم، حواله برای تسویه پردازش می‌شود. زمان نهایی به شرایط بانکی و مشخصات تراکنش بستگی دارد. وضعیت و رسید تراکنش را در حساب کاربری پیگیری کنید.",
  },
];

const stepsEn = [
  {
    id: "step-1",
    number: "01",
    title: "Submit a Transaction Request",
    text: "Sign in and enter your transfer amount and direction in the dashboard. Review the offered rate and payment conditions before submitting a transaction request. Contact Zarman through WhatsApp if you need help.",
  },
  {
    id: "step-2",
    number: "02",
    title: "Identity Verification (KYC)",
    text: "Zarman verifies your identity before processing a transfer. Provide a valid identity document and the requested details; additional documents may be needed depending on the transaction.",
  },
  {
    id: "step-3",
    number: "03",
    title: "Deposit Funds",
    text: "Once your identity is verified, you will receive our bank account details for the deposit. Simply transfer the specified amount to Zarman's account within the agreed timeframe.",
  },
  {
    id: "step-4",
    number: "04",
    title: "Transfer & Final Settlement",
    text: "After receipt of funds is confirmed and required checks are complete, the transfer is processed for settlement. Timing depends on banking availability and transaction details. Follow the status and receipt in your account.",
  },
];

/** Four steps side by side, numbered like the login page's twin clocks. */
export default function HowItWorks() {
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";
  const steps = isEn ? stepsEn : stepsFa;

  return (
    <section id="how-it-works" className={`${shared.section} ${shared.mist}`} aria-labelledby="how-it-works-title">
      <Frame />
      <div className={shared.container}>
        <div className={shared.head}>
          <h2 id="how-it-works-title" className={shared.title}>
            {isEn ? "The Smart Path to Money Transfer at Zarman" : "مسیر هوشمند انتقال وجه در زرمان"}
          </h2>
          <p className={shared.lead}>
            {isEn
              ? "From request to completed transaction — designed for simplicity and speed. Zarman's dedicated user panel delivers a transparent, seamless, and modern experience for managing your currency affairs."
              : "مراحل ثبت درخواست تا تکمیل تراکنش، با تمرکز بر سادگی و سرعت طراحی شده است. پنل کاربری اختصاصی زرمان، تجربه‌ای شفاف، بی‌دردسر و مدرن از مدیریت امور ارزی را برای شما رقم می‌زند."}
          </p>
        </div>

        <div className={styles.steps}>
          {steps.map((step) => (
            <article key={step.id} className={styles.step}>
              <span className={styles.number} aria-hidden="true">
                <i>{step.number[0]}</i>{step.number[1]}
              </span>
              <h3 className={styles.name}>{step.title}</h3>
              <p className={styles.text}>{step.text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
