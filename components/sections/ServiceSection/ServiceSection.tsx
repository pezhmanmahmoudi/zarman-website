"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Building2, GraduationCap, Landmark, Stethoscope, type LucideIcon } from "lucide-react";
import Button from "@/components/ui/Button/Button";
import Frame from "@/components/ui/Frame/Frame";
import HoverArrow from "@/components/ui/HoverArrow/HoverArrow";
import { useLive, useOnScreen } from "@/components/ui/Live/useLive";
import type { Rgb } from "@/components/ui/SilkOrb/silk-orb-shader";
import SilkOrb from "./SilkOrb";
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

/** Each service owns one of the silk's four colours. */
const LOOKS: { Icon: LucideIcon; tone: Rgb }[] = [
  { Icon: GraduationCap, tone: [14, 165, 233] },
  { Icon: Stethoscope, tone: [79, 70, 229] },
  { Icon: Landmark, tone: [192, 38, 211] },
  { Icon: Building2, tone: [244, 84, 120] },
];

function Service({ service, index, locale, lit, onLive }: {
  service: ServiceItem; index: number; locale: string; lit: boolean; onLive: (index: number, live: boolean) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const live = useLive(ref);
  const { Icon, tone } = LOOKS[index];
  useEffect(() => { onLive(index, live); }, [index, live, onLive]);

  return (
    <article ref={ref} className={styles.service} data-live={lit} style={{ "--hue": tone.join(",") } as React.CSSProperties}>
      <span className={styles.icon} aria-hidden="true"><Icon size={24} strokeWidth={1.7} /></span>
      <h3 className={styles.name}>
        <Link href={`/${locale}/services/${service.slug}`} className={styles.link}>{service.title}</Link>
      </h3>
      <p className={styles.text}>{service.text}</p>
      <span className={styles.go} data-arrow-host data-live={lit} aria-hidden="true"><HoverArrow size={16} /></span>
    </article>
  );
}

/** Four services around one glass ball: faint lines part them and carry light into the
 *  ball, which takes the colour of the service being looked at. */
export default function Services() {
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";
  const services = isEn ? SERVICES_EN : SERVICES_FA;
  const stage = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(stage);
  // A tall phone can hold two services in the middle of its screen; only the latest one lights up.
  const [looked, setLooked] = useState<number[]>([]);
  const onLive = useCallback((index: number, live: boolean) => setLooked((now) => {
    if (live) return [...now.filter((i) => i !== index), index];
    return now.includes(index) ? now.filter((i) => i !== index) : now;
  }), []);
  const active = looked.at(-1);
  const tone = active === undefined ? null : LOOKS[active].tone;

  return (
    <section id="services" className={`${shared.section} ${styles.section}`} aria-labelledby="services-title">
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

        <div
          ref={stage}
          className={styles.stage}
          data-live={tone !== null}
          data-playing={onScreen || undefined}
          style={tone ? ({ "--hue": tone.join(",") } as React.CSSProperties) : undefined}
        >
          <div className={styles.lines} aria-hidden="true"><i /><i /><i /><i /></div>
          {services.map((service, index) => (
            <Service key={service.slug} service={service} index={index} locale={locale} lit={index === active} onLive={onLive} />
          ))}
          <div className={styles.hub} aria-hidden="true"><SilkOrb tone={tone} /></div>
        </div>

        <div className={styles.all}>
          <Button href={`/${locale}/services`} variant="secondary" size="md">
            {isEn ? "Explore all transfer services" : "مشاهده همه خدمات حواله زرمان"}
          </Button>
        </div>
      </div>
    </section>
  );
}
