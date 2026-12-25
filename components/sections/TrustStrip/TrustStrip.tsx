import { Headset, Route, ShieldCheck, TrendingUp } from "lucide-react";
import Guides from "@/components/ui/Guides/Guides";
import SectionHeading from "@/components/ui/SectionHeading/SectionHeading";
import styles from "./TrustStrip.module.css";

export default function TrustStrip({ locale }: { locale: string }) {
  const isEn = locale === "en";

  const trustItems = [
    {
      id: "competitive-rates",
      title: isEn ? "Personalised Rate" : "نرخ شخصی سازی شده",
      text: isEn
        ? "Review the rate offered for your account, transfer amount and direction before confirming a transaction."
        : "پیش از تأیید تراکنش، نرخ پیشنهادی متناسب با حساب کاربری، مبلغ و جهت حواله را بررسی کنید.",
      icon: TrendingUp,
    },
    {
      id: "fast-settlement",
      title: isEn ? "Transfer Tracking" : "پیگیری انتقال و تسویه",
      text: isEn
        ? "Follow your request through the account dashboard. Settlement timing depends on verification, receipt of funds and banking availability."
        : "وضعیت درخواست را در داشبورد حساب کاربری پیگیری کنید. زمان تسویه به احراز هویت، دریافت وجه و شرایط بانکی بستگی دارد.",
      icon: Route,
    },
    {
      id: "transfer-support",
      title: isEn ? "Support for Your Transfer" : "پشتیبانی در مراحل حواله",
      text: isEn
        ? "Contact our team through WhatsApp for help with registration, documents and transfer updates."
        : "برای راهنمایی ثبت‌نام، مدارک و پیگیری حواله از طریق واتس‌اپ با تیم زرمان در ارتباط باشید.",
      icon: Headset,
    },
    {
      id: "max-security",
      title: isEn ? "Identity and Privacy" : "احراز هویت و حریم خصوصی",
      text: isEn
        ? "Identity checks form part of the transfer process. Our privacy policy explains how personal information is collected and used."
        : "بررسی هویت بخشی از فرایند حواله است. نحوه جمع‌آوری و استفاده از اطلاعات شخصی در سیاست حریم خصوصی توضیح داده شده است.",
      icon: ShieldCheck,
    },
  ];

  return (
    <section id="trust" className={styles.section} aria-labelledby="trust-strip-title">
      <Guides />
      <div className={styles.container}>
        <SectionHeading
          id="trust-strip-title"
          title={isEn ? "Clear rates, transfer tracking and support." : "نرخ مشخص، پیگیری حواله و پشتیبانی."}
        >
          {isEn
            ? "You see the rate before you confirm, and follow your request in your account until it settles."
            : "نرخ را پیش از تأیید می‌بینید و درخواست را تا تسویه در حساب کاربری دنبال می‌کنید."}
        </SectionHeading>

        <div className={styles.grid}>
          {trustItems.map(({ id, title, text, icon: Icon }) => (
            <article key={id} className={styles.item}>
              <Icon size={40} strokeWidth={1.5} className={styles.icon} aria-hidden="true" />
              <h3 className={styles.itemTitle}>{title}</h3>
              <p className={styles.itemText}>{text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
