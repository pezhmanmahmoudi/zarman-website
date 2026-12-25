"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import Frame from "@/components/ui/Frame/Frame";
import shared from "@/components/ui/Section/Section.module.css";
import styles from "./ServiceSection.module.css";

type ServiceItem = {
  slug: string;
  title: string;
  text: string;
};

const SERVICES_FA: ServiceItem[] = [
  {
    slug: "student-remittance",
    title: "تسهیلات ارزی در مسیر مهاجرت تحصیلی",
    text: "پرداخت شهریه دانشگاه (Tuition Fee)، هزینه ویزا، اقامت و بیمه دانشجویی (OSHC) در استرالیا. نرخ تبدیل، هزینه‌ها و زمان تخمینی پرداخت را پیش از تأیید حواله با تیم زرمان بررسی کنید.",
  },
  {
    slug: "healthcare-professional-payments",
    title: "خدمات ارزی و پرداخت‌های کادر درمان",
    text: "پرداخت هزینه آزمون‌ها و ثبت‌نام کادر درمان در استرالیا، از جمله AMC، PESCI، ADC، NCLEX، OSCE، OET و AHPRA. امکان انجام هر پرداخت و مهلت آن پیش از پذیرش درخواست بررسی می‌شود.",
  },
  {
    slug: "capital-and-asset-transfer",
    title: "انتقال سرمایه و دارایی‌های خانوادگی",
    text: "هماهنگی انتقال سرمایه شخصی، عواید فروش ملک و دارایی‌های خانوادگی بین ایران و استرالیا. نرخ، زمان و مدارک مورد نیاز بر اساس مبلغ و شرایط هر حواله بررسی می‌شود.",
  },
  {
  slug: "business-payment-infrastructure",
  title: "زیرساخت پرداخت‌های تجاری ",
  text: "هماهنگی پرداخت‌های تجاری بین ایران و استرالیا با بررسی مشخصات طرفین، مدارک معامله و شرایط هر درخواست.",
  },
];

const SERVICES_EN: ServiceItem[] = [
  {
    slug: "student-remittance",
    title: "Currency Services for Student Migration",
    text: "Arrange Australian university tuition, visa, accommodation and OSHC insurance payments. Review the exchange rate, costs and estimated payment time with Zarman before confirming your transfer.",
  },
  {
    slug: "healthcare-professional-payments",
    title: "Currency Services for Healthcare Professionals",
    text: "Arrange payments for Australian healthcare exams and registration, including AMC, PESCI, ADC, NCLEX, OSCE, OET and AHPRA. Payment availability and deadlines are reviewed before a request is accepted.",
  },
  {
    slug: "capital-and-asset-transfer",
    title: "Transfer of Personal and Family Assets",
    text: "Coordinate transfers of personal capital, property sale proceeds and family assets between Iran and Australia. Rates, timing and supporting documents depend on the amount and circumstances of each transfer.",
  },
  {
    slug: "business-payment-infrastructure",
    title: "Commercial Payment Infrastructure",
    text: "Coordinate business payments between Iran and Australia, subject to review of the parties, transaction documents and the circumstances of each request.",
  },
];

/** An index of the four services: large names on hairlines, each row one link. */
export default function Services() {
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";
  const services = isEn ? SERVICES_EN : SERVICES_FA;
  const Arrow = isEn ? ArrowRight : ArrowLeft;

  return (
    <section id="services" className={shared.section} aria-labelledby="services-title">
      <Frame />
      <div className={shared.container}>
        <div className={shared.head}>
          <h2 id="services-title" className={shared.title}>
            {isEn ? "Zarman Financial Ecosystem" : "اکوسیستم مالی زرمان"}
          </h2>
          <p className={shared.lead}>
            {isEn
              ? "A smart, secure path for capital transfers and currency payments to Australia."
              : "مسیری هوشمند و امن برای انتقال سرمایه و پرداخت‌های ارزی به استرالیا."}
          </p>
        </div>

        <div className={styles.list}>
          {services.map((service) => (
            <article key={service.slug} className={styles.row}>
              <h3 className={styles.name}>
                <Link href={`/${locale}/services/${service.slug}`} className={styles.link}>{service.title}</Link>
              </h3>
              <p className={styles.text}>{service.text}</p>
              <span className={styles.arrow} aria-hidden="true"><Arrow size={20} strokeWidth={2} /></span>
            </article>
          ))}
        </div>

        <Link href={`/${locale}/services`} className={styles.all}>
          {isEn ? "Explore all transfer services" : "مشاهده همه خدمات حواله زرمان"}
        </Link>
      </div>
    </section>
  );
}
