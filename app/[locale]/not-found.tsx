"use client";

import Header from "@/components/layout/Header/Header";
import Button from "@/components/ui/Button/Button";
import { useLocale } from "@/context/LocaleContext";
import styles from "@/styles/NotFound.module.css";

export default function NotFound() {
  const locale = useLocale();
  const isEn = locale === "en";
  return (
    <>
      <Header />
      <div className={styles.page}>
        <div className={styles.card}>
          <p className={styles.code}>404</p>
          <h1 className={styles.title}>{isEn ? "Page not found" : "صفحه پیدا نشد"}</h1>
          <p className={styles.text}>{isEn ? "This address is unavailable. Visit the homepage or browse our services." : "این نشانی در دسترس نیست. به صفحه اصلی بروید یا خدمات زرمان را ببینید."}</p>
          <div className={styles.actions}>
            <Button href={`/${locale}`} variant="primary" size="md">{isEn ? "Home" : "صفحه اصلی"}</Button>
            <Button href={`/${locale}/services`} variant="secondary" size="md">{isEn ? "Services" : "خدمات زرمان"}</Button>
          </div>
        </div>
      </div>
    </>
  );
}
