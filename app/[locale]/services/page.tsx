import type { Metadata } from "next";
import Header from "@/components/layout/Header/Header";
import Footer from "@/components/layout/Footer/Footer";
import { services } from "@/data/services";
import { Building2, Globe2, ShieldCheck } from "lucide-react";
import Button from "@/components/ui/Button/Button";
import CtaPanel from "@/components/ui/CtaPanel/CtaPanel";
import Frame from "@/components/ui/Frame/Frame";
import PageHero from "@/components/ui/PageHero/PageHero";
import shared from "@/components/ui/Section/Section.module.css";
import ServiceTile from "@/components/ui/ServiceTile/ServiceTile";
import styles from "@/styles/Services.module.css";

import { SITE_URL as PRODUCTION_URL, getPageMetadata, serializeJsonLd } from "@/lib/seo";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const isEn = locale === "en";
  return getPageMetadata({
    locale,
    path: "/services",
    title: isEn ? "Australia–Iran Money Transfer Services" : "خدمات حواله بین ایران و استرالیا",
    description: isEn ? "Explore student payments, healthcare registration fees, personal capital transfers and business payments between Australia and Iran with Zarman Exchange." : "خدمات حواله زرمان بین ایران و استرالیا: پرداخت شهریه دانشجویی، هزینه آزمون و رجیستری کادر درمان، انتقال سرمایه و پرداخت‌های تجاری.",
  });
}

export default async function ServicesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const isEn = locale === "en";
  const localeServices = services.filter((s) => s.locale === locale);

  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: isEn ? "Home" : "خانه",
        item: `${PRODUCTION_URL}/${locale}`,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: isEn ? "Services" : "خدمات",
        item: `${PRODUCTION_URL}/${locale}/services`,
      },
    ],
  };

  const itemListSchema = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: isEn ? "Zarman Exchange Services" : "خدمات صرافی زرمان",
    description: isEn
      ? "AUD to IRT remittance services for the Australian-Iranian community"
      : "خدمات حواله دلار استرالیا به تومان برای ایرانیان مقیم استرالیا",
    url: `${PRODUCTION_URL}/${locale}/services`,
    numberOfItems: localeServices.length,
    itemListElement: localeServices.map((s, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: s.title,
      description: s.description,
      url: `${PRODUCTION_URL}/${locale}/services/${s.slug}`,
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbSchema) }}
      />
      <script
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(itemListSchema) }}
      />

      <Header />
      <PageHero
        id="services-heading"
        isEn={isEn}
        title={isEn ? "Money transfers shaped around real needs" : "خدمات حواله متناسب با نیازهای واقعی"}
        lead={isEn
          ? "Explore payments for study, professional registration, personal capital and business needs. Each request is reviewed for availability, documents and timing."
          : "از شهریه دانشجویی تا هزینه رجیستری، انتقال سرمایه و پرداخت‌های تجاری؛ امکان انجام، مدارک و زمان هر درخواست به‌صورت جداگانه بررسی می‌شود."}
        card={(
          <div className={styles.facts}>
            <div>
              <span className={styles.factIcon}><Building2 size={24} strokeWidth={1.8} aria-hidden="true" /></span>
              <span>
                <small>{isEn ? "Service range" : "دامنه خدمات"}</small>
                <strong>{isEn ? `${localeServices.length} specialised services` : `${localeServices.length.toLocaleString("fa-IR")} خدمت تخصصی`}</strong>
              </span>
            </div>
            <div>
              <span className={styles.factIcon}><Globe2 size={24} strokeWidth={1.8} aria-hidden="true" /></span>
              <span>
                <small>{isEn ? "Transfer corridor" : "مسیر حواله"}</small>
                <strong>{isEn ? "Australia and Iran" : "استرالیا و ایران"}</strong>
              </span>
            </div>
            <div>
              <span className={styles.factIcon}><ShieldCheck size={24} strokeWidth={1.8} aria-hidden="true" /></span>
              <span>
                <small>{isEn ? "Request review" : "بررسی درخواست"}</small>
                <strong>{isEn ? "Documents and availability" : "مدارک و امکان انجام"}</strong>
              </span>
            </div>
          </div>
        )}
      />
      <section className={`${shared.section} ${shared.mist}`} aria-label={isEn ? "Service listings" : "فهرست خدمات"}>
        <Frame />
        <div className={shared.container}>
          <div className={styles.grid}>
            {localeServices.map((service) => <ServiceTile key={service.slug} service={service} locale={locale} />)}
          </div>
          <div className={styles.closing}>
            <CtaPanel
              label={isEn ? "Start a transfer" : "شروع حواله"}
              title={isEn ? "Discuss your transfer with our team" : "درخواست حواله خود را با تیم زرمان بررسی کنید"}
              text={isEn
                ? "Create an account, complete verification and review your quote before confirming."
                : "حساب کاربری بسازید، احراز هویت را تکمیل کنید و پیش از تأیید، نرخ و هزینه‌های اعلام‌شده را بررسی کنید."}
            >
              <Button href={`/${locale}/register`} variant="primary" size="md">{isEn ? "Get started" : "شروع ثبت‌نام"}</Button>
              <Button href={`/${locale}/about`} variant="secondary" size="md">{isEn ? "About Zarman" : "درباره زرمان"}</Button>
            </CtaPanel>
          </div>
        </div>
      </section>
      <Footer />
    </>
  );
}
