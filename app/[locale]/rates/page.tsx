import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import Header from "@/components/layout/Header/Header";
import Footer from "@/components/layout/Footer/Footer";
import SilkWave from "@/components/ui/SilkWave/SilkWave";
import MarketProviders from "@/components/providers/MarketProviders";
import RateSection from "@/components/sections/RateSection/RateSection";
import RateBoard from "@/components/sections/RateBoard/RateBoard";
import Button from "@/components/ui/Button/Button";
import CtaPanel from "@/components/ui/CtaPanel/CtaPanel";
import Frame from "@/components/ui/Frame/Frame";
import shared from "@/components/ui/Section/Section.module.css";
import faqStyles from "@/components/sections/FAQSection/FAQSection.module.css";
import AskAssistant from "@/components/assistant/AskAssistant";
import styles from "@/styles/RatesPage.module.css";
import { getRatesSnapshot } from "@/lib/rates";
import { activeSpecials } from "@/lib/special-rate";
import { getFinanceConfig } from "@/lib/finance-config";
import { getRoutePolicy } from "@/lib/requests/route-policy-server";
import { calculateQuoteMoney } from "@/lib/requests/quote-money";
import { formatLocalizedNumber } from "@/lib/numbers";
import { feeThresholdFor, feeThresholdsDiffer, type FinanceConfig } from "@/lib/pricing";
import { SITE_URL, getPageMetadata, organizationId, serializeJsonLd } from "@/lib/seo";

export const revalidate = 300;

export function generateStaticParams() {
  return [{ locale: "fa" }, { locale: "en" }];
}

const AUD_AMOUNTS = [100, 200, 500, 1000, 2000, 5000, 10000];
const TOMAN_AMOUNTS = [10_000_000, 50_000_000, 100_000_000, 200_000_000, 500_000_000];

function pageCopy(locale: string) {
  return locale === "en"
    ? {
        title: "AUD to Toman Today: Australian Dollar Rate",
        description: "Today's Australian dollar to Iranian toman rate for transfers in both directions, with ready-made amounts, a calculator and the rate history chart.",
      }
    : {
        title: "قیمت دلار استرالیا به تومان امروز",
        description: "نرخ امروز دلار استرالیا به تومان برای حواله از استرالیا به ایران و از ایران به استرالیا، با جدول مبلغ‌های آماده، ماشین‌حساب و نمودار تغییرات نرخ.",
      };
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (locale !== "fa" && locale !== "en") notFound();
  return getPageMetadata({ locale, path: "/rates", ...pageCopy(locale) });
}

function audToToman(amount: number, rate: number, config: FinanceConfig) {
  try {
    const quote = calculateQuoteMoney({ amount, currency: "AUD", rate, txType: "sell_aud", config });
    return { toman: quote.recipientAmount, feeAud: quote.baseFeeAud };
  } catch {
    return null;
  }
}

function tomanToAud(amount: number, rate: number, config: FinanceConfig) {
  try {
    const quote = calculateQuoteMoney({ amount, currency: "IRT", rate, txType: "buy_aud", config });
    return { aud: quote.recipientAmount, feeAud: quote.baseFeeAud };
  } catch {
    return null;
  }
}

export default async function RatesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (locale !== "fa" && locale !== "en") notFound();
  const isEn = locale === "en";
  const copy = pageCopy(locale);
  const [snapshot, financeConfig, routePolicy] = await Promise.all([getRatesSnapshot(), getFinanceConfig(), getRoutePolicy()]);
  const { lastUpdated } = snapshot.currentRates;
  // Every amount on this page uses the special rate while there is one, as the calculator does.
  const specials = activeSpecials(snapshot.currentRates, routePolicy);
  const buyAUD = specials.sell_aud ?? snapshot.currentRates.buyAUD, sellAUD = specials.buy_aud ?? snapshot.currentRates.sellAUD;

  const num = (value: number, digits = 0) => formatLocalizedNumber(value, locale, { maximumFractionDigits: digits });
  const updatedText = lastUpdated
    ? new Date(lastUpdated).toLocaleString(isEn ? "en-AU" : "fa-IR", {
        timeZone: "Australia/Sydney",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : null;
  const threshold = num(feeThresholdFor(financeConfig, "sell_aud"), 2);
  const thresholdIranToAu = num(feeThresholdFor(financeConfig, "buy_aud"), 2);
  const fee = num(financeConfig.applied_fee, 2);
  const perDirection = feeThresholdsDiffer(financeConfig);

  const faqs = isEn
    ? [
        {
          q: "How many toman is one Australian dollar today?",
          a: buyAUD
            ? `For a transfer from Australia to Iran, 1 Australian dollar is ${num(buyAUD)} toman at the latest published rate. For a transfer from Iran to Australia, 1 Australian dollar costs ${sellAUD ? num(sellAUD) : "—"} toman.`
            : "The rate is temporarily unavailable. Please contact support for a quote.",
        },
        {
          q: "Why are there two different rates?",
          a: "One rate applies when you send Australian dollars to Iran and the other when you pay toman to receive Australian dollars. The difference between them covers currency exchange and settlement on both sides.",
        },
        {
          q: "How long is a rate valid?",
          a: "Published rates can change during the day. Once you submit a request, its rate and request stay valid for two hours. You see the final rate and amount before you confirm.",
        },
        {
          q: "Is there a transfer fee?",
          a: perDirection
            ? `From Australia to Iran, transfers of AUD ${threshold} or more have no transfer fee. From Iran to Australia, transfers of AUD ${thresholdIranToAu} or more have none. Smaller transfers have a flat fee of AUD ${fee}, which the calculator and tables on this page already include.`
            : `Transfers of AUD ${threshold} or more have no transfer fee. Smaller transfers have a flat fee of AUD ${fee}, which the calculator and tables on this page already include.`,
        },
      ]
    : [
        {
          q: "هر دلار استرالیا امروز چند تومان است؟",
          a: buyAUD
            ? `برای حواله از استرالیا به ایران، طبق آخرین نرخ منتشرشده هر دلار استرالیا ${num(buyAUD)} تومان است. برای حواله از ایران به استرالیا، هر دلار استرالیا ${sellAUD ? num(sellAUD) : "—"} تومان محاسبه می‌شود.`
            : "نرخ موقتاً در دسترس نیست. برای دریافت نرخ با پشتیبانی تماس بگیرید.",
        },
        {
          q: "چرا دو نرخ متفاوت وجود دارد؟",
          a: "یک نرخ برای وقتی است که دلار استرالیا را به ایران می‌فرستید و دیگری برای وقتی که تومان می‌دهید و دلار استرالیا دریافت می‌کنید. فاصلهٔ این دو نرخ هزینهٔ تبدیل ارز و تسویه در دو طرف را پوشش می‌دهد.",
        },
        {
          q: "نرخ چقدر اعتبار دارد؟",
          a: "نرخ منتشرشده ممکن است در طول روز تغییر کند. بعد از ثبت درخواست، نرخ و درخواست شما ۲ ساعت اعتبار دارند و نرخ و مبلغ نهایی را قبل از تأیید می‌بینید.",
        },
        {
          q: "کارمزد حواله چقدر است؟",
          a: perDirection
            ? `برای حواله از استرالیا به ایران از ${threshold} دلار استرالیا و برای حواله از ایران به استرالیا از ${thresholdIranToAu} دلار استرالیا به بالا هزینهٔ پرداخت صفر است. برای مبلغ‌های کمتر ${fee} دلار گرفته می‌شود که در ماشین‌حساب و جدول‌های این صفحه حساب شده است.`
            : `برای حواله‌های ${threshold} دلار استرالیا و بیشتر هزینهٔ پرداخت صفر است. برای مبلغ‌های کمتر ${fee} دلار گرفته می‌شود که در ماشین‌حساب و جدول‌های این صفحه حساب شده است.`,
        },
      ];

  const pageUrl = `${SITE_URL}/${locale}/rates`;
  const schema = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${pageUrl}#webpage`,
        url: pageUrl,
        name: copy.title,
        description: copy.description,
        inLanguage: isEn ? "en-AU" : "fa",
        about: { "@id": organizationId },
        publisher: { "@id": organizationId },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: isEn ? "Home" : "خانه", item: `${SITE_URL}/${locale}` },
          { "@type": "ListItem", position: 2, name: copy.title, item: pageUrl },
        ],
      },
      {
        "@type": "FAQPage",
        "@id": `${pageUrl}#faq`,
        inLanguage: isEn ? "en-AU" : "fa",
        mainEntity: faqs.map((faq) => ({
          "@type": "Question",
          name: faq.q,
          acceptedAnswer: { "@type": "Answer", text: faq.a },
        })),
      },
    ],
  };

  return (
    <MarketProviders initialData={snapshot} initialFinanceConfig={financeConfig} initialRoutePolicy={routePolicy}>
      <script
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(schema) }}
      />
      <Header />
      <section className={styles.hero} aria-labelledby="rates-title">
        <Frame top={false} />
        <div className={styles.wave} aria-hidden="true">
          <SilkWave mirror={!isEn} />
        </div>
        <div className={`${shared.container} ${styles.heroInner}`}>
          <div className={styles.heroContent}>
            <div className={styles.intro}>
              <h1 id="rates-title" className={styles.title}>{copy.title}</h1>
              <p className={styles.summary}>
                {isEn
                  ? "The latest Australian dollar to Iranian toman rates published by Zarman for transfers in both directions. Rates are in toman, not rial."
                  : "آخرین نرخ دلار استرالیا به تومان در صرافی زرمان، برای حواله در هر دو جهت. همهٔ مبلغ‌ها به تومان است، نه ریال."}
              </p>
            </div>

            {buyAUD && (
              <ul className={styles.quick} aria-label={isEn ? "Quick conversions, Australia to Iran" : "تبدیل سریع، حواله استرالیا به ایران"}>
                {[100, 500, 1000].map((amount) => {
                  const row = audToToman(amount, buyAUD, financeConfig);
                  return row ? (
                    <li key={amount}>
                      <span className={styles.quickFrom}>{isEn ? `${num(amount)} AUD` : `${num(amount)} دلار`}</span>
                      <span className={styles.quickArrow} aria-hidden="true">{isEn ? "→" : "←"}</span>
                      <span className={styles.quickTo}>{num(row.toman)} {isEn ? "toman" : "تومان"}</span>
                    </li>
                  ) : null;
                })}
              </ul>
            )}

            <div className={styles.actions}>
              <Button href={`/${locale}/register`} variant="primary" size="md">
                {isEn ? "Request a transfer" : "ثبت درخواست حواله"}
              </Button>
              <Button href="#rates" variant="secondary" size="md">
                {isEn ? "Open the calculator" : "محاسبهٔ مبلغ دلخواه"}
              </Button>
            </div>
          </div>

          <div className={styles.boardSlot}>
            <RateBoard
              locale={locale}
              buyAUD={snapshot.currentRates.buyAUD}
              sellAUD={snapshot.currentRates.sellAUD}
              specials={specials}
              lastUpdated={lastUpdated}
              updatedText={updatedText ? `${updatedText}${isEn ? " (Sydney)" : " (سیدنی)"}` : null}
              history={snapshot.chartDataDaily}
              routePolicy={routePolicy}
            />
          </div>
        </div>
      </section>

      <section className={`${shared.section} ${styles.tables}`} aria-label={copy.title}>
        <Frame />
        <div className={`${shared.container} ${styles.tableGrid}`}>
          {buyAUD && (
            <section className={styles.tableSection} aria-labelledby="aud-to-toman-table">
              <h2 id="aud-to-toman-table">
                {isEn ? "How many toman is 100, 500 or 1,000 Australian dollars?" : "۱۰۰، ۵۰۰ یا ۱٬۰۰۰ دلار استرالیا چند تومان است؟"}
              </h2>
              <p>
                {isEn
                  ? "Amount the recipient in Iran receives when you send from Australia, after any transfer fee."
                  : "مبلغی که گیرنده در ایران دریافت می‌کند وقتی از استرالیا حواله می‌فرستید، بعد از کسر کارمزد احتمالی."}
              </p>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{isEn ? "You send (AUD)" : "ارسالی (دلار)"}</th>
                      <th>{isEn ? "Recipient gets (toman)" : "دریافتی (تومان)"}</th>
                      <th>{isEn ? "Fee (AUD)" : "کارمزد"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {AUD_AMOUNTS.map((amount) => {
                      const row = audToToman(amount, buyAUD, financeConfig);
                      return (
                        <tr key={amount}>
                          <td>{num(amount)}</td>
                          <td>{row ? num(row.toman) : "—"}</td>
                          <td>{row ? num(row.feeAud, 2) : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {sellAUD && (
            <section className={styles.tableSection} aria-labelledby="toman-to-aud-table">
              <h2 id="toman-to-aud-table">
                {isEn ? "Toman to Australian dollar" : "تبدیل تومان به دلار استرالیا"}
              </h2>
              <p>
                {isEn
                  ? "Australian dollars received in Australia when you pay toman in Iran, after any transfer fee."
                  : "دلار استرالیایی که در استرالیا دریافت می‌کنید وقتی در ایران تومان واریز می‌کنید، بعد از کسر کارمزد احتمالی."}
              </p>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{isEn ? "You pay (toman)" : "پرداختی (تومان)"}</th>
                      <th>{isEn ? "You receive (AUD)" : "دریافتی (دلار)"}</th>
                      <th>{isEn ? "Fee (AUD)" : "کارمزد"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {TOMAN_AMOUNTS.map((amount) => {
                      const row = tomanToAud(amount, sellAUD, financeConfig);
                      return (
                        <tr key={amount}>
                          <td>{num(amount)}</td>
                          <td>{row ? num(row.aud, 2) : "—"}</td>
                          <td>{row ? num(row.feeAud, 2) : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className={styles.note}>
                {isEn ? (
                  <>Paying a large amount in toman? See <Link href="/en/blog/send-money-iran-to-australia">sending money from Iran to Australia</Link> for Iranian bank transfer limits.</>
                ) : (
                  <>برای سقف انتقال پل و پایا، <Link href="/fa/blog/enteghal-pool-az-iran-be-australia">انتقال پول از ایران به استرالیا</Link> را بخوانید.</>
                )}
              </p>
            </section>
          )}
        </div>
      </section>

      <RateSection />

      <section className={`${shared.section} ${shared.mist}`} aria-labelledby="rates-faq">
        <Frame />
        <div className={shared.container}>
          <div className={faqStyles.layout}>
            <div className={faqStyles.header}>
              <h2 id="rates-faq" className={shared.title}>{isEn ? "Common questions about the AUD rate" : "سؤال‌های رایج دربارهٔ نرخ دلار استرالیا"}</h2>
              <AskAssistant variant="faq" className={faqStyles.askWide} />
            </div>
            <div className={faqStyles.faqList}>
              {faqs.map((faq) => (
                <details key={faq.q} className={faqStyles.faqItem}>
                  <summary className={faqStyles.questionBtn}>
                    <span className={faqStyles.questionText}>{faq.q}</span>
                    <span className={faqStyles.icon} aria-hidden="true" />
                  </summary>
                  <p className={faqStyles.answerText}>{faq.a}</p>
                </details>
              ))}
              <p className={styles.note}>
                {isEn ? (
                  <>Want to know what moves the rate? Read our <Link href="/en/blog/aud-to-irt-exchange-rate-guide">AUD to toman rate guide</Link>.</>
                ) : (
                  <>برای اینکه بدانید نرخ چطور تعیین می‌شود، <Link href="/fa/blog/rahnamaye-nerkh-aud-irt">راهنمای نرخ دلار استرالیا به تومان</Link> را بخوانید.</>
                )}
              </p>
            </div>
            <AskAssistant variant="faq" className={faqStyles.askNarrow} />
          </div>
          <div className={styles.closing}>
            <CtaPanel
              title={isEn
                ? "Create an account to see your personalised rate before you send."
                : "برای دیدن نرخ شخصی‌سازی‌شدهٔ خودتان قبل از ارسال، حساب کاربری بسازید."}
            >
              <Button href={`/${locale}/register`} variant="primary" size="md">{isEn ? "Request your rate" : "درخواست نرخ شخصی"}</Button>
            </CtaPanel>
          </div>
        </div>
      </section>
      <Footer />
    </MarketProviders>
  );
}
