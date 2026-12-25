import Link from "next/link";
import Guides from "@/components/ui/Guides/Guides";
import SectionHeading from "@/components/ui/SectionHeading/SectionHeading";
import ServiceRoute from "@/components/ui/ServiceRoute/ServiceRoute";
import styles from "./ServiceSection.module.css";

type ServiceItem = {
  slug: string;
  title: { fa: string; en: string };
  text: { fa: string; en: string };
};

const SERVICES: ServiceItem[] = [
  {
    slug: "student-remittance",
    title: { fa: "تسهیلات ارزی در مسیر مهاجرت تحصیلی", en: "Currency Services for Student Migration" },
    text: {
      fa: "پرداخت شهریه دانشگاه (Tuition Fee)، هزینه ویزا، اقامت و بیمه دانشجویی (OSHC) در استرالیا. نرخ تبدیل، هزینه‌ها و زمان تخمینی پرداخت را پیش از تأیید حواله با تیم زرمان بررسی کنید.",
      en: "Arrange Australian university tuition, visa, accommodation and OSHC insurance payments. Review the exchange rate, costs and estimated payment time with Zarman before confirming your transfer.",
    },
  },
  {
    slug: "healthcare-professional-payments",
    title: { fa: "خدمات ارزی و پرداخت‌های کادر درمان", en: "Currency Services for Healthcare Professionals" },
    text: {
      fa: "پرداخت هزینه آزمون‌ها و ثبت‌نام کادر درمان در استرالیا، از جمله AMC، PESCI، ADC، NCLEX، OSCE، OET و AHPRA. امکان انجام هر پرداخت و مهلت آن پیش از پذیرش درخواست بررسی می‌شود.",
      en: "Arrange payments for Australian healthcare exams and registration, including AMC, PESCI, ADC, NCLEX, OSCE, OET and AHPRA. Payment availability and deadlines are reviewed before a request is accepted.",
    },
  },
  {
    slug: "capital-and-asset-transfer",
    title: { fa: "انتقال سرمایه و دارایی‌های خانوادگی", en: "Transfer of Personal and Family Assets" },
    text: {
      fa: "هماهنگی انتقال سرمایه شخصی، عواید فروش ملک و دارایی‌های خانوادگی بین ایران و استرالیا. نرخ، زمان و مدارک مورد نیاز بر اساس مبلغ و شرایط هر حواله بررسی می‌شود.",
      en: "Coordinate transfers of personal capital, property sale proceeds and family assets between Iran and Australia. Rates, timing and supporting documents depend on the amount and circumstances of each transfer.",
    },
  },
  {
    slug: "business-payment-infrastructure",
    title: { fa: "پرداخت‌های تجاری", en: "Commercial Payments" },
    text: {
      fa: "هماهنگی پرداخت‌های تجاری بین ایران و استرالیا با بررسی مشخصات طرفین، مدارک معامله و شرایط هر درخواست.",
      en: "Coordinate business payments between Iran and Australia, subject to review of the parties, transaction documents and the circumstances of each request.",
    },
  },
];

export default function ServiceSection({ locale }: { locale: string }) {
  const lang = locale === "en" ? "en" : "fa";
  const isEn = lang === "en";

  return (
    <section id="services" className={styles.section} aria-labelledby="services-title">
      <Guides />
      <div className={styles.container}>
        <SectionHeading id="services-title" title={isEn ? "Zarman transfer services." : "خدمات حواله زرمان."}>
          {isEn
            ? "For study, healthcare exams and registration, family assets and business payments."
            : "برای تحصیل، آزمون و ثبت‌نام کادر درمان، دارایی خانوادگی و پرداخت‌های تجاری."}
        </SectionHeading>

        <div className={styles.grid}>
          {SERVICES.map((service) => (
            <article key={service.slug} className={styles.tile}>
              <ServiceRoute slug={service.slug} locale={locale} />
              <h3 className={styles.tileTitle}>
                <Link href={`/${locale}/services/${service.slug}`} className={styles.tileLink}>{service.title[lang]}</Link>
              </h3>
              <p className={styles.tileText}>{service.text[lang]}</p>
            </article>
          ))}
        </div>

        <Link href={`/${locale}/services`} className={styles.allServices}>
          {isEn ? "Explore all transfer services" : "مشاهده همه خدمات حواله زرمان"}
        </Link>
      </div>
    </section>
  );
}
