import type { Metadata } from "next";
import dynamic from "next/dynamic";
import Header from "@/components/layout/Header/Header";
import Hero from "@/components/sections/Hero/Hero";
import RateSection from "@/components/sections/RateSection/RateSection";
import TrustStrip from "@/components/sections/TrustStrip/TrustStrip";
import HowItWorks from "@/components/sections/HowItWorks/HowItWorks";
import FAQSection from "@/components/sections/FAQSection/FAQSection";
import FinalCTA from "@/components/sections/FinalCTA/FinalCTA";
import Footer from "@/components/layout/Footer/Footer";
import MarketProviders from "@/components/providers/MarketProviders";
import { getRatesSnapshot } from "@/lib/rates";
import { getFinanceConfig } from "@/lib/finance-config";
import { getRoutePolicy } from "@/lib/requests/route-policy-server";
import { getFaqItems, getFaqAnswerText } from "@/data/faq";
import { SITE_URL, organizationId, websiteId, getPageMetadata, serializeJsonLd } from "@/lib/seo";
import HomeAppPrompt from "@/components/sections/AppPrompt/HomeAppPrompt";
import { homeRenderMoment } from "@/lib/seasonal/summer-new-year";

export const revalidate = 300;

export function generateStaticParams() {
  return [{ locale: "fa" }, { locale: "en" }];
}

const AboutSection = dynamic(() => import("@/components/sections/AboutSection/AboutSection"));
const ServiceSection = dynamic(() => import("@/components/sections/ServiceSection/ServiceSection"));
const TestimonialSection = dynamic(() => import("@/components/sections/Testimonial/TestimonialSection"));

function homeCopy(locale: string) {
  return locale === "en"
    ? {
        title: "Send Money from Australia to Iran | AUD to Toman",
        description: "Check AUD to Iranian toman exchange rates, calculate your transfer and request an Australia to Iran remittance with Zarman. Support in English and Persian.",
      }
    : {
        title: "صرافی ایرانی آنلاین در استرالیا، حواله به ایران",
        description: "نرخ خرید و فروش دلار استرالیا به تومان را ببینید، مبلغ حواله را محاسبه کنید و درخواست انتقال پول از استرالیا به ایران را با پشتیبانی فارسی در زرمان ثبت کنید.",
      };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const copy = homeCopy(locale);
  // The home page opens with the name, so a browser tab or a search result shows whose site it is.
  const title = `${locale === "en" ? "Zarman Exchange" : "صرافی زرمان"} | ${copy.title}`;
  return getPageMetadata({ locale, path: "", ...copy, title });
}

function buildHomeSchema(locale: string) {
  const isEn = locale === "en";
  const pageUrl = `${SITE_URL}/${locale}`;
  const pageId = `${pageUrl}#webpage`;
  const faqId = `${pageUrl}#faq`;
  const serviceId = `${SITE_URL}/#aud-irt-service`;
  const inboundServiceId = `${SITE_URL}/#irt-aud-service`;
  const copy = homeCopy(locale);

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": pageId,
        url: pageUrl,
        name: copy.title,
        description: copy.description,
        inLanguage: isEn ? "en-AU" : "fa",
        isPartOf: { "@id": websiteId },
        about: { "@id": organizationId },
        mainEntity: { "@id": serviceId },
        mentions: { "@id": inboundServiceId },
        hasPart: { "@id": faqId },
      },
      {
        "@type": "Service",
        "@id": serviceId,
        name: isEn ? "Australia to Iran money transfer" : "حواله استرالیا به ایران",
        serviceType: isEn ? "AUD to Iranian toman remittance" : "حواله دلار استرالیا به تومان",
        description: isEn
          ? "Request an AUD to Iranian toman transfer with identity verification, an exchange rate quote and status tracking in your Zarman dashboard."
          : "ثبت درخواست حواله دلار استرالیا به تومان با احراز هویت، مشاهده نرخ و پیگیری وضعیت در پنل زرمان.",
        provider: { "@id": organizationId },
        areaServed: [
          { "@type": "Country", name: "Australia" },
          { "@type": "Country", name: "Iran" },
        ],
        availableChannel: {
          "@type": "ServiceChannel",
          serviceUrl: pageUrl,
        },
      },
      {
        // The calculator quotes both directions; the reverse route is the one customers in Iran search for.
        "@type": "Service",
        "@id": inboundServiceId,
        name: isEn ? "Iran to Australia money transfer" : "حواله ایران به استرالیا",
        serviceType: isEn ? "Iranian toman to AUD remittance" : "حواله تومان به دلار استرالیا",
        description: isEn
          ? "Request a toman to Australian dollar transfer with identity verification, an exchange rate quote and status tracking in your Zarman dashboard."
          : "ثبت درخواست انتقال پول از ایران به استرالیا (تومان به دلار استرالیا) با احراز هویت، مشاهده نرخ و پیگیری وضعیت در پنل زرمان.",
        provider: { "@id": organizationId },
        areaServed: [
          { "@type": "Country", name: "Iran" },
          { "@type": "Country", name: "Australia" },
        ],
        availableChannel: {
          "@type": "ServiceChannel",
          serviceUrl: pageUrl,
        },
      },
      {
        "@type": "FAQPage",
        "@id": faqId,
        url: faqId,
        inLanguage: isEn ? "en-AU" : "fa",
        isPartOf: { "@id": pageId },
        mainEntity: getFaqItems(locale).map((faq) => ({
          "@type": "Question",
          "@id": `${pageUrl}#faq-${faq.id}`,
          name: faq.question,
          acceptedAnswer: { "@type": "Answer", text: getFaqAnswerText(faq) },
        })),
      },
    ],
  };
}

export default async function Home({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  // Summer New Year week (31 Dec 2026 to 7 Jan 2027) and the strip's dated messages:
  // decided here too, so the first paint already matches. Rebuilt every few minutes.
  const { renderedAt, summer } = homeRenderMoment();
  const [rateSnapshot, financeConfig, routePolicy] = await Promise.all([
    getRatesSnapshot(),
    getFinanceConfig(),
    getRoutePolicy(),
  ]);

  return (
    <MarketProviders initialData={rateSnapshot} initialFinanceConfig={financeConfig} initialRoutePolicy={routePolicy}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(buildHomeSchema(locale)) }}
      />
      <Header />
      <div className="flex flex-col w-full relative">
        <Hero summer={summer} renderedAt={renderedAt} />
        <RateSection />
        <HomeAppPrompt />
        <AboutSection />
        <TrustStrip />
        <ServiceSection />
        <HowItWorks />
        <TestimonialSection locale={locale} />
        <FAQSection locale={locale} />
        <FinalCTA summer={summer} />
      </div>
      <Footer />
    </MarketProviders>
  );
}
