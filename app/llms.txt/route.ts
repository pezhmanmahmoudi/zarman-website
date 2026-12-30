import { blogPosts } from "@/data/blog-posts";
import { services } from "@/data/services";
import { localizedUrl, SITE_URL } from "@/lib/seo";

// Built from the same data as the pages and the sitemap, so every service and article is listed
// and none goes stale. Answer engines read this file to find the pages that describe Zarman.
export const dynamic = "force-static";

type Locale = "fa" | "en";

const link = (label: string, url: string) => `- [${label}](${url})`;

function section(locale: Locale): string[] {
  const isEn = locale === "en";
  const pages = isEn
    ? [
        link("Home and AUD to toman calculator", localizedUrl("en")),
        link("AUD to toman rate today", localizedUrl("en", "/rates")),
        link("Services", localizedUrl("en", "/services")),
        link("About Zarman, company details and contact", localizedUrl("en", "/about")),
        link("Create an account", localizedUrl("en", "/register")),
        link("Guides and articles", localizedUrl("en", "/blog")),
      ]
    : [
        link("خانه و محاسبه‌گر نرخ دلار استرالیا به تومان", localizedUrl("fa")),
        link("قیمت دلار استرالیا به تومان امروز", localizedUrl("fa", "/rates")),
        link("خدمات حواله بین ایران و استرالیا", localizedUrl("fa", "/services")),
        link("درباره صرافی زرمان، اطلاعات شرکت و راه‌های تماس", localizedUrl("fa", "/about")),
        link("ثبت‌نام", localizedUrl("fa", "/register")),
        link("راهنماها و مقالات فارسی", localizedUrl("fa", "/blog")),
      ];
  const serviceLinks = services
    .filter((service) => service.locale === locale)
    .map((service) => link(service.title, localizedUrl(locale, `/services/${service.slug}`)));
  const articleLinks = blogPosts
    .filter((post) => post.locale === locale)
    .map((post) => link(post.title, localizedUrl(locale, `/blog/${post.slug}`)));

  return [
    isEn ? "## English" : "## فارسی",
    "",
    ...pages,
    "",
    isEn ? "### Services" : "### خدمات",
    "",
    ...serviceLinks,
    "",
    isEn ? "### Guides" : "### راهنماها",
    "",
    ...articleLinks,
    "",
  ];
}

export function GET() {
  const body = [
    "# صرافی زرمان | Zarman Exchange",
    "",
    "> Zarman Exchange (صرافی زرمان) is an Australian company, registered with AUSTRAC, that arranges online money transfers between Australia and Iran in both directions: Australian dollars to Iranian toman, and toman to Australian dollars. Customers register on the website, verify their identity, submit a request and follow it in their dashboard. Support is in Persian and English.",
    "",
    "## Key facts",
    "",
    "- Legal name: Zarman Exchange Pty Ltd. ABN 70 692 742 957, ACN 692 742 957.",
    "- AUSTRAC registration: IND100907570. Anyone can check it on the AUSTRAC Remittance Sector Register: https://online.apps.austrac.gov.au/rsr/",
    "- Directions: Australia to Iran (AUD to toman) and Iran to Australia (toman to AUD).",
    "- Payments it can arrange include student costs (tuition, OSHC, visa), healthcare professional payments, hotel and flight bookings, refunds of tuition, accommodation and insurance, capital and asset transfers, and business payments. Availability is confirmed for each request.",
    `- Quotes, fees and limits are shown live in the calculator and on the rates page (${localizedUrl("en", "/rates")}); they depend on the transaction. This file is not a rate feed.`,
    "- Settlement: about 70% of transfers settle in under 5 hours and 95% in under 24 hours. Timing for a single transfer is not guaranteed.",
    "- Contact: info@zarman.com.au, +61 497 851 631 (WhatsApp), Telegram https://t.me/ZarmanEx",
    "- Persian is served at /fa and English at /en. The site uses IRT for Iranian toman amounts.",
    "",
    ...section("fa"),
    ...section("en"),
    "## Public policies (English)",
    "",
    link("Terms and conditions", localizedUrl("en", "/legal/terms")),
    link("Privacy policy", localizedUrl("en", "/legal/privacy-policy")),
    link("Identity verification collection notice", localizedUrl("en", "/legal/dvs-notice")),
    link("Identity verification consent", localizedUrl("en", "/legal/dvs-consent")),
    "",
    link("XML sitemap", `${SITE_URL}/sitemap.xml`),
    "",
  ].join("\n");

  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
}
