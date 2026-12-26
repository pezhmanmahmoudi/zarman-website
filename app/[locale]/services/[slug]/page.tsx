import type { CSSProperties } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import Header from "@/components/layout/Header/Header";
import Footer from "@/components/layout/Footer/Footer";
import { services } from "@/data/services";
import { fillLiveValues, hasLiveValues } from "@/lib/blog-live-values";
import { getFinanceConfig } from "@/lib/finance-config";
import Button from "@/components/ui/Button/Button";
import CtaPanel from "@/components/ui/CtaPanel/CtaPanel";
import Frame from "@/components/ui/Frame/Frame";
import HoverArrow from "@/components/ui/HoverArrow/HoverArrow";
import PageHero from "@/components/ui/PageHero/PageHero";
import shared from "@/components/ui/Section/Section.module.css";
import { SERVICE_LOOK } from "@/components/ui/ServiceTile/ServiceTile";
import prose from "@/styles/Prose.module.css";
import AskAssistant from "@/components/assistant/AskAssistant";
import styles from "@/styles/Services.module.css";
import { SITE_URL as PRODUCTION_URL, getPageMetadata, organizationId, serializeJsonLd } from "@/lib/seo";

// Service pages that quote the live fee rule refresh with the pricing settings.
export const revalidate = 300;

export async function generateStaticParams() {
  return services.map((s) => ({ locale: s.locale, slug: s.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const service = services.find((s) => s.slug === slug && s.locale === locale);
  if (!service) notFound();

  return getPageMetadata({
    locale,
    path: `/services/${slug}`,
    title: service.metaTitle,
    description: service.metaDescription,
    alternatePaths: Object.fromEntries(services.filter((entry) => entry.slug === slug).map((entry) => [entry.locale, `/services/${entry.slug}`])),
  });
}

export default async function ServicePage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  const service = services.find((s) => s.slug === slug && s.locale === locale);
  if (!service) notFound();

  const isEn = locale === "en";
  const localeServices = services.filter((entry) => entry.locale === locale);
  const bodyHtml = hasLiveValues(service.bodyHtml) ? fillLiveValues(service.bodyHtml, locale, await getFinanceConfig()) : service.bodyHtml;

  const serviceSchema = {
    "@context": "https://schema.org",
    "@type": "Service",
    name: service.title,
    description: service.description,
    provider: {
      "@id": organizationId,
    },
    areaServed: [
      { "@type": "Country", name: "Australia" },
      { "@type": "Country", name: "Iran" },
    ],
    url: `${PRODUCTION_URL}/${locale}/services/${slug}`,
  };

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
      {
        "@type": "ListItem",
        position: 3,
        name: service.title,
        item: `${PRODUCTION_URL}/${locale}/services/${slug}`,
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(serviceSchema) }}
      />
      <script
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbSchema) }}
      />
      <Header />
      <article aria-labelledby="service-heading">
        <PageHero
          id="service-heading"
          isEn={isEn}
          title={service.h1}
          lead={service.description}
          card={(
            <aside className={styles.rail} aria-label={isEn ? "Transfer services" : "خدمات حواله"}>
              <h2>{isEn ? "Transfer services" : "خدمات حواله"}</h2>
              <nav className={styles.railLinks}>
                {localeServices.map((entry) => {
                  const { Icon, hue } = SERVICE_LOOK[entry.slug];
                  return (
                    <Link
                      key={entry.slug}
                      href={`/${locale}/services/${entry.slug}`}
                      aria-current={entry.slug === slug ? "page" : undefined}
                      data-arrow-host=""
                      style={{ "--hue": hue } as CSSProperties}
                    >
                      <span className={styles.railIcon} aria-hidden="true"><Icon size={21} strokeWidth={1.8} /></span>
                      {entry.title}
                      <HoverArrow />
                    </Link>
                  );
                })}
              </nav>
              <Link href={`/${locale}/about`} className={styles.railAbout} data-arrow-host="">
                {isEn ? "About Zarman" : "درباره زرمان"}
                <HoverArrow />
              </Link>
            </aside>
          )}
        />
        <div className={`${shared.section} ${styles.body}`}>
          <Frame />
          <div className={shared.container}>
            {/* bodyHtml is authored content from a trusted data file — not user input */}
            <div className={`${prose.prose} ${prose.split}`} dangerouslySetInnerHTML={{ __html: bodyHtml }} />
            <section className={`${prose.prose} ${prose.split} ${styles.preflight}`}>
              <h2>{isEn ? "Before you arrange a payment" : "پیش از ثبت درخواست پرداخت"}</h2>
              <p>{isEn
                ? "Contact our team to confirm that your payment can be supported. Availability depends on the purpose, recipient, required documents, banking arrangements and applicable restrictions. Confirm the quoted rate, fees and expected settlement time before sending funds."
                : "با تیم زرمان تماس بگیرید تا امکان انجام پرداخت بررسی شود. ارائه خدمت به هدف پرداخت، گیرنده، مدارک، شرایط بانکی و محدودیت‌های قابل‌اعمال بستگی دارد. پیش از واریز وجه، نرخ، هزینه‌ها و زمان مورد انتظار تسویه را تأیید کنید."}</p>
              <p><Link href={`/${locale}/about`}>{isEn ? "About Zarman and identity verification" : "درباره زرمان و احراز هویت"}</Link></p>
              <AskAssistant variant="service" />
            </section>
            <div className={styles.closing}>
              <CtaPanel title={isEn ? "Create your account to discuss this service with our team." : "برای بررسی این خدمت با تیم زرمان، حساب کاربری خود را ایجاد کنید."}>
                <Button href={`/${locale}/register`} variant="primary" size="md">{isEn ? "Get started" : "شروع ثبت‌نام"}</Button>
              </CtaPanel>
            </div>
          </div>
        </div>
      </article>
      <Footer />
    </>
  );
}
