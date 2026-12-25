"use client";

import { useRef } from "react";
import { useParams } from "next/navigation";
import Guides from "@/components/ui/Guides/Guides";
import { useNearView } from "@/components/ui/Reveal/Reveal";
import SectionHeading from "@/components/ui/SectionHeading/SectionHeading";
import { formatLocalizedNumber } from "@/lib/numbers";
import styles from "./HowItWorks.module.css";

const stepsFa = [
  {
    id: "step-1",
    title: "ثبت درخواست تراکنش",
    text: "وارد حساب کاربری شوید و مبلغ و جهت حواله را در داشبورد وارد کنید. نرخ پیشنهادی و شرایط پرداخت را بررسی و سپس درخواست تراکنش را ثبت نمایید. برای راهنمایی می‌توانید از طریق واتس‌اپ با زرمان تماس بگیرید.",
  },
  {
    id: "step-2",
    title: "احراز هویت (KYC)",
    text: "زرمان پیش از پردازش حواله هویت شما را بررسی می‌کند. مدرک شناسایی معتبر و اطلاعات درخواستی را ارسال کنید؛ بسته به شرایط تراکنش ممکن است مدارک بیشتری لازم باشد.",
  },
  {
    id: "step-3",
    title: "واریز وجه",
    text: "پس از تایید هویت، اطلاعات حساب بانکی جهت واریز در اختیار شما قرار می‌گیرد. در این مرحله، کافیست مبلغ مشخص‌شده را در زمان مقرر به حساب زرمان واریز نمایید.",
  },
  {
    id: "step-4",
    title: "انتقال و تسویه نهایی",
    text: "پس از تأیید دریافت وجه و تکمیل بررسی‌های لازم، حواله برای تسویه پردازش می‌شود. زمان نهایی به شرایط بانکی و مشخصات تراکنش بستگی دارد. وضعیت و رسید تراکنش را در حساب کاربری پیگیری کنید.",
  },
];

const stepsEn = [
  {
    id: "step-1",
    title: "Submit a Transaction Request",
    text: "Sign in and enter your transfer amount and direction in the dashboard. Review the offered rate and payment conditions before submitting a transaction request. Contact Zarman through WhatsApp if you need help.",
  },
  {
    id: "step-2",
    title: "Identity Verification (KYC)",
    text: "Zarman verifies your identity before processing a transfer. Provide a valid identity document and the requested details; additional documents may be needed depending on the transaction.",
  },
  {
    id: "step-3",
    title: "Deposit Funds",
    text: "Once your identity is verified, you will receive our bank account details for the deposit. Simply transfer the specified amount to Zarman's account within the agreed timeframe.",
  },
  {
    id: "step-4",
    title: "Transfer & Final Settlement",
    text: "After receipt of funds is confirmed and required checks are complete, the transfer is processed for settlement. Timing depends on banking availability and transaction details. Follow the status and receipt in your account.",
  },
];

export default function HowItWorks() {
  const listRef = useRef<HTMLOListElement | null>(null);
  const seen = useNearView(listRef, { amount: 0.35 });
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";
  const steps = isEn ? stepsEn : stepsFa;

  return (
    <section id="how-it-works" className={styles.section} aria-labelledby="how-it-works-title">
      <Guides />
      <div className={styles.container}>
        <SectionHeading id="how-it-works-title" title={isEn ? "A transfer in four steps." : "حواله در چهار مرحله."}>
          {isEn
            ? "From your request to settlement, you follow each step in your account."
            : "از ثبت درخواست تا تسویه، هر مرحله را در حساب کاربری دنبال می‌کنید."}
        </SectionHeading>

        <ol ref={listRef} className={styles.steps} data-drawn={seen || undefined}>
          {steps.map((step, index) => (
            <li key={step.id} className={styles.step}>
              <span className={styles.number} aria-hidden="true">
                {formatLocalizedNumber(index + 1, isEn ? "en" : "fa")}
              </span>
              <h3 className={styles.stepTitle}>{step.title}</h3>
              <p className={styles.stepText}>{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
