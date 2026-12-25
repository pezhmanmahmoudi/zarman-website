import type { Metadata } from "next";
import Link from "next/link";
import Header from "@/components/layout/Header/Header";
import Footer from "@/components/layout/Footer/Footer";
import { Building2, ExternalLink, Globe2, ShieldCheck } from "lucide-react";
import Button from "@/components/ui/Button/Button";
import Frame from "@/components/ui/Frame/Frame";
import PageHero from "@/components/ui/PageHero/PageHero";
import shared from "@/components/ui/Section/Section.module.css";
import ServiceTile from "@/components/ui/ServiceTile/ServiceTile";
import prose from "@/styles/Prose.module.css";
import styles from "@/styles/AboutEditorial.module.css";
import { services } from "@/data/services";

import { SITE_URL as PRODUCTION_URL, getPageMetadata, organizationId, websiteId, serializeJsonLd } from "@/lib/seo";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const isEn = locale === "en";
  return getPageMetadata({
    locale,
    path: "/about",
    title: isEn ? "About Us & Company Details" : "درباره ما و اطلاعات شرکت",
    description: isEn ? "Learn about Zarman Exchange, our Australia–Iran remittance services, company details, identity verification and how to contact our team." : "با صرافی زرمان، خدمات حواله بین ایران و استرالیا، اطلاعات شرکت، فرآیند احراز هویت و راه‌های ارتباط با تیم پشتیبانی آشنا شوید.",
  });
}

export default async function AboutPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const isEn = locale === "en";
  const localeServices = services.filter((service) => service.locale === locale);
  const serviceCards = localeServices.map((service) => (
    <ServiceTile key={service.slug} service={service} locale={locale} heading="h3" />
  ));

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
        name: isEn ? "About" : "درباره ما",
        item: `${PRODUCTION_URL}/${locale}/about`,
      },
    ],
  };

  const orgSchema = {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    "@id": `${PRODUCTION_URL}/${locale}/about`,
    name: isEn ? "About Zarman Exchange" : "درباره صرافی زرمان",
    url: `${PRODUCTION_URL}/${locale}/about`,
    inLanguage: isEn ? "en-AU" : "fa",
    isPartOf: { "@id": websiteId },
    description: isEn
      ? "About Zarman Exchange Pty Ltd — AUSTRAC registered remittance dealer specialising in AUD to IRT transfers."
      : "درباره شرکت زرمان اکسچنج — صرافی ثبت‌شده نزد AUSTRAC برای انتقال دلار استرالیا به تومان.",
    mainEntity: {
      "@id": organizationId,
    },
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
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(orgSchema) }}
      />

      <Header />
      <PageHero
        id="about-heading"
        isEn={isEn}
        title={isEn ? "A clearer way to arrange cross-border payments" : "مسیر روشن‌تر برای حواله میان ایران و استرالیا"}
        lead={isEn
          ? "Zarman helps customers prepare and coordinate eligible transfers between Australia and Iran, with clear information about documents, quoted costs, verification and settlement steps."
          : "زرمان به مشتریان کمک می‌کند حواله‌های قابل پشتیبانی میان استرالیا و ایران را با آگاهی از مدارک، نرخ اعلامی، احراز هویت و مراحل تسویه هماهنگ کنند."}
        card={(
          <aside className={styles.company} aria-label={isEn ? "Company details" : "اطلاعات شرکت"}>
            <h2>{isEn ? "Company details" : "اطلاعات شرکت"}</h2>
            <dl>
              <div>
                <dt>{isEn ? "Company" : "شرکت"}</dt>
                <dd>Zarman Exchange Pty Ltd</dd>
              </div>
              <div>
                <dt>ABN</dt>
                <dd>70 692 742 957</dd>
              </div>
              <div>
                <dt>{isEn ? "AUSTRAC registration" : "شماره ثبت AUSTRAC"}</dt>
                <dd>100907570</dd>
              </div>
              <div>
                <dt>{isEn ? "Country" : "کشور"}</dt>
                <dd>{isEn ? "Australia" : "استرالیا"}</dd>
              </div>
            </dl>
            <Button
              href="https://online.apps.austrac.gov.au/rsr/"
              target="_blank"
              rel="noopener noreferrer"
              variant="secondary"
              size="md"
              rightIcon={<ExternalLink size={16} />}
              fullWidth
            >
              {isEn ? "Verify registration" : "بررسی ثبت رسمی"}
            </Button>
          </aside>
        )}
      />

      <div className={`${shared.section} ${styles.body}`}>
        <Frame />
        <div className={shared.container}>
          <div className={styles.facts}>
            <div>
              <Building2 size={26} strokeWidth={1.7} aria-hidden="true" />
              <span>
                <small>{isEn ? "Legal entity" : "نام حقوقی"}</small>
                <strong>Zarman Exchange Pty Ltd</strong>
              </span>
            </div>
            <div>
              <ShieldCheck size={26} strokeWidth={1.7} aria-hidden="true" />
              <span>
                <small>{isEn ? "Registration reference" : "مرجع ثبت"}</small>
                <strong>{isEn ? "AUSTRAC register" : "سامانه AUSTRAC"}</strong>
              </span>
            </div>
            <div>
              <Globe2 size={26} strokeWidth={1.7} aria-hidden="true" />
              <span>
                <small>{isEn ? "Transfer corridor" : "مسیر حواله"}</small>
                <strong>{isEn ? "Australia and Iran" : "استرالیا و ایران"}</strong>
              </span>
            </div>
          </div>

          <div className={styles.content}>
              {isEn ? (
                <>
                <section className={`${prose.prose} ${prose.split} ${styles.part}`}>
                <h2>Who We Are</h2>
                <p>
                  <strong>Zarman Exchange Pty Ltd</strong> is an Australian-Iranian financial services company focused on coordinating remittances between Australia and Iran. We help individuals, families and businesses understand the information, documents and payment steps involved before they proceed.
                </p>
                <p>
                  Our team combines financial technology, compliance operations and customer support. Each request is considered on its own circumstances, and customers receive the relevant requirements and quote before confirming a transfer.
                </p>
                </section>

                <section className={`${prose.prose} ${prose.split} ${styles.mission}`}>
                <h2>Our Mission</h2>
                <p>
                  Our mission is to make cross-border payments easier to understand and manage. We aim to provide clear quotes, practical guidance and responsive support from the initial enquiry through to settlement.
                </p>
                </section>

                <section className={`${prose.prose} ${prose.split} ${styles.part}`}>
                <h2>Regulatory Credentials &amp; Compliance</h2>
                <p>
                  Use the legal name, ABN and registration reference shown on this page to check Zarman in the official <strong>AUSTRAC</strong> Remittance Sector Register. Registration does not endorse an individual rate or guarantee a transfer outcome. Availability remains subject to the parties, purpose, documents and requirements that apply to each request.
                </p>
                </section>

                <section className={`${prose.prose} ${prose.split} ${styles.part}`}>
                <h2>Support for Common Payment Needs</h2>
                <p>
                  Our services cover common education, professional, personal and business payment needs. Choose a service to review its intended use, typical information requirements and next steps.
                </p>
                <div className={styles.services}>
                  {serviceCards}
                </div>
                <div className={styles.all}><Button href="/en/services" variant="secondary" size="md">View all transfer services</Button></div>
                </section>

                <section className={`${prose.prose} ${prose.split} ${styles.part}`}>
                <h2>Identity Verification (KYC)</h2>
                <p>
                  Identity verification helps us understand who is making a transfer and why. Complete the checks requested during onboarding and provide updated or additional information when needed. Requirements can vary with the customer, recipient, source of funds, payment purpose and transaction history.
                </p>
                <p><Link href="/en/legal/dvs-notice">Read our identity verification collection notice</Link> to understand how verification information is handled.</p>
                </section>

                <section className={`${prose.prose} ${prose.split} ${styles.contact}`}>
                <h2>Contact Us</h2>
                <p>
                  Tell us the amount, transfer direction, payment purpose and any relevant deadline. After an initial review, our team can explain whether the request can be supported, what information is required and what happens next.
                </p>
                <p>
                  Before sending funds, review the final quote, applicable fees and expected settlement timing. You can also <Link href="/en/services">explore our transfer services</Link> or read our <Link href="/en/blog">rate and transfer guides</Link>.
                </p>
                <p>
                  <Link href="/en/legal/privacy-policy">Privacy policy</Link> · <Link href="/en/legal/dvs-notice">Identity verification collection notice</Link> · <Link href="/en/legal/terms">Terms and conditions</Link>
                </p>
                <div className={styles.action}>
                  <Button href="/en/register" variant="primary" size="lg">
                    Create an account
                  </Button>
                </div>
                </section>
              </>
            ) : (
              <>
                <section className={`${prose.prose} ${prose.split} ${styles.part}`}>
                <h2>زرمان در یک نگاه</h2>
                <p>
                  <strong>شرکت زرمان اکسچنج (Zarman Exchange Pty Ltd)</strong> یک مجموعه مالی ایرانی–استرالیایی با تمرکز بر هماهنگی حواله میان استرالیا و ایران است. ما به اشخاص، خانواده‌ها و کسب‌وکارها کمک می‌کنیم پیش از اقدام، اطلاعات موردنیاز، مدارک و مراحل پرداخت را بشناسند.
                </p>
                <p>
                  تیم زرمان تجربه فناوری مالی، عملیات انطباق و پشتیبانی مشتری را کنار هم قرار می‌دهد. هر درخواست بر اساس شرایط همان تراکنش بررسی می‌شود و پیش از تأیید، الزامات مربوط و نرخ پیشنهادی در اختیار مشتری قرار می‌گیرد.
                </p>
                </section>

                <section className={`${prose.prose} ${prose.split} ${styles.mission}`}>
                <h2>مأموریت ما</h2>
                <p>
                  مأموریت ما ساده‌تر و قابل‌فهم‌تر کردن پرداخت‌های برون‌مرزی است. تلاش می‌کنیم از نخستین استعلام تا تسویه، نرخ و هزینه‌ها را روشن اعلام کنیم، راهنمایی عملی ارائه دهیم و پاسخ‌گو بمانیم.
                </p>
                </section>

                <section className={`${prose.prose} ${prose.split} ${styles.part}`}>
                <h2>اطلاعات ثبت شرکت و الزامات حواله</h2>
                <p>
                  با نام حقوقی، شماره ABN و شناسه ثبت درج‌شده در این صفحه می‌توانید وضعیت زرمان را در سامانه رسمی ارائه‌دهندگان حواله <strong>AUSTRAC</strong> بررسی کنید. ثبت در این سامانه به معنای تأیید یک نرخ مشخص یا تضمین نتیجه حواله نیست. امکان انجام هر درخواست به طرفین، هدف پرداخت، مدارک و الزامات قابل‌اعمال بستگی دارد.
                </p>
                </section>

                <section className={`${prose.prose} ${prose.split} ${styles.part}`}>
                <h2>پشتیبانی از پرداخت‌های رایج</h2>
                <p>
                  خدمات زرمان نیازهای متداول تحصیلی، حرفه‌ای، شخصی و تجاری را پوشش می‌دهد. هر خدمت را انتخاب کنید تا کاربرد، اطلاعات معمول موردنیاز و مراحل بعدی آن را ببینید.
                </p>
                <div className={styles.services}>
                  {serviceCards}
                </div>
                <div className={styles.all}><Button href="/fa/services" variant="secondary" size="md">مشاهده همه خدمات حواله</Button></div>
                </section>

                <section className={`${prose.prose} ${prose.split} ${styles.part}`}>
                <h2>احراز هویت (KYC)</h2>
                <p>
                  احراز هویت به ما کمک می‌کند هویت فرستنده و هدف پرداخت را بررسی کنیم. در مرحله ثبت‌نام، اطلاعات و مدارک درخواست‌شده را ارائه دهید. بسته به مشتری، گیرنده، منبع وجه، هدف پرداخت و سابقه تراکنش ممکن است اطلاعات تکمیلی یا به‌روز نیز لازم باشد.
                </p>
                <p>برای آشنایی با نحوه استفاده از اطلاعات، <Link href="/en/legal/dvs-notice" hrefLang="en">اطلاعیه جمع‌آوری اطلاعات احراز هویت (انگلیسی)</Link> را بخوانید.</p>
                </section>

                <section className={`${prose.prose} ${prose.split} ${styles.contact}`}>
                <h2>تماس با ما</h2>
                <p>
                  مبلغ، مسیر انتقال، هدف پرداخت و مهلت موردنظر را با تیم ما در میان بگذارید. پس از بررسی اولیه، امکان انجام درخواست، اطلاعات لازم و مراحل بعدی به شما اعلام می‌شود.
                </p>
                <p>
                  پیش از واریز وجه، نرخ نهایی، هزینه‌های قابل‌اعمال و زمان مورد انتظار تسویه را بررسی کنید. همچنین می‌توانید <Link href="/fa/services">خدمات حواله زرمان</Link> و <Link href="/fa/blog">راهنمای نرخ ارز و انتقال پول</Link> را ببینید.
                </p>
                <p>
                  <Link href="/en/legal/privacy-policy" hrefLang="en">حریم خصوصی (انگلیسی)</Link> · <Link href="/en/legal/dvs-notice" hrefLang="en">اطلاعیه احراز هویت (انگلیسی)</Link> · <Link href="/en/legal/terms" hrefLang="en">شرایط استفاده (انگلیسی)</Link>
                </p>
                <div className={styles.action}>
                  <Button href="/fa/register" variant="primary" size="lg">
                    ایجاد حساب کاربری
                  </Button>
                </div>
                </section>
              </>
            )}
          </div>
        </div>
      </div>
      <Footer />
    </>
  );
}
