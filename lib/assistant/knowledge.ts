import "server-only";
import { services } from "@/data/services";
import { getFaqItems } from "@/data/faq";
import { blogPosts } from "@/data/blog-posts";
import { fillLiveValues } from "@/lib/blog-live-values";
import type { FinanceConfig } from "@/lib/pricing";
import type { AssistantLocale } from "./config";
import { documentFacts } from "./documents";
import { formHelpText } from "./form-help";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", mdash: "—", ndash: "–" };

/** The site's trusted page HTML as plain text the model can read: headings, list items and links kept. */
export function htmlToText(html: string): string {
  const plain = (value: string) => value.replace(/<[^>]+>/g, "");
  return html
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, text: string) => `[${plain(text)}](${href})`)
    .replace(/<h[1-6][^>]*>/gi, "\n#### ")
    .replace(/<\/h[1-6]>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|ul|ol|li|div|section)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#?\w+);/g, (match, name: string) => ENTITIES[name] ?? match)
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function companyFacts(locale: AssistantLocale): string {
  const fa = locale === "fa";
  return [
    "## Company facts",
    "- Name: Zarman Exchange Pty Ltd (in Persian «صرافی زرمان»; the brand is also written ZarmanEx).",
    "- ABN 70 692 742 957. Registered with AUSTRAC as a remittance provider, registration number 100907570. Anyone can check this in AUSTRAC's Remittance Sector Register: https://online.apps.austrac.gov.au/rsr/ and the ABN in ABN Lookup: https://abr.business.gov.au/",
    "- Say «ثبت‌شده در AUSTRAC» / \"registered with AUSTRAC\". Never call it a licence, never say «مجوز رسمی» or «قانونی».",
    "- Zarman works only online: there is no office or in-person service. Customers sign up and do everything on the website.",
    "- Transfers run in two directions: Australia to Iran (the customer pays Australian dollars in Australia and the recipient gets toman in Iran) and Iran to Australia (the customer pays toman in Iran and the recipient or organisation gets Australian dollars in Australia).",
    "- Support speaks Persian and English. WhatsApp: +61 497 851 631 (https://wa.me/61497851631). Telegram support: @zarman_ex (https://t.me/zarman_ex). Telegram channel with news and daily rates: @ZarmanEx (https://t.me/ZarmanEx). Instagram: @zarmanex. Email: info@zarman.com.au.",
    "- Speed, from Zarman's own records of past transfers (not a promise for any one transfer): about 70 percent settled within 5 hours and 95 percent within 24 hours.",
    "- Customers can turn on Telegram or app notifications for their requests from their dashboard. The website can be installed as an app (ZarmanEx).",
    `- Page language of this conversation: ${fa ? "Persian (fa)" : "English (en)"}.`,
  ].join("\n");
}

function sitePages(locale: AssistantLocale): string {
  const p = `/${locale}`;
  const fa = locale === "fa";
  const lines = [
    "## Website pages you may link to (use these paths exactly)",
    `- Home page, with the live rate board and calculator: ${p} (calculator: ${p}#rates, how it works: ${p}#how-it-works, questions: ${p}#faq)`,
    `- Create an account: ${p}/register`,
    `- Sign in to the dashboard: ${p}/login`,
    `- Today's AUD to toman rate and quick conversion tables: ${p}/rates`,
    `- All services: ${p}/services`,
    ...services.filter((s) => s.locale === locale).map((s) => `- Service «${s.title}»: ${p}/services/${s.slug}`),
    `- About Zarman, company and registration details, identity checks: ${p}/about`,
    `- Guides and articles: ${p}/blog`,
    "- Terms of use (English only): /en/legal/terms",
    "- Privacy policy (English only): /en/legal/privacy-policy",
    `- Identity verification (DVS) notice: ${p}/legal/dvs-notice`,
  ];
  if (fa) lines.push("- When you link an English-only page in Persian, say that the page is in English.");
  return lines.join("\n");
}

const PROCESS = `## How a request works (the real customer flow)
1. Create an account on the website and confirm the email address.
2. Complete the profile in the dashboard, including the residential address, and complete identity verification (KYC). The exact documents are listed under "Documents".
3. In the dashboard, submit a transaction request: choose the direction, the amount and the recipient. For payments to an organisation (university, exam body, registration body, insurer, landlord) give the organisation's payment link or invoice and the deadline.
4. The request is reviewed. The dashboard shows the final rate, any fee and the amount before the customer confirms. A quote is valid only for a limited time (see the live facts).
5. After approval the dashboard shows the account details for the deposit. The customer pays within the payment window and uploads the receipt.
6. Once the funds are confirmed the transfer is processed and settled. The customer follows the status and receipt in the dashboard, and can turn on notifications.
- Registration alone does not approve a transaction. Each request is reviewed on its own circumstances.
- The website's calculator gives an estimate at the published rate; a customer's personalised rate (loyalty) is shown only in the dashboard.
- Don't describe the flow as "you deposit toman and we pay dollars": explain the steps above instead.`;

function serviceTexts(locale: AssistantLocale, config: FinanceConfig): string {
  const parts = services
    .filter((s) => s.locale === locale)
    .map((s) => [
      `### ${s.title} (${`/${locale}/services/${s.slug}`})`,
      s.description,
      htmlToText(fillLiveValues(s.bodyHtml, locale, config)),
    ].join("\n"));
  return ["## Services (the text of each service page)", ...parts].join("\n\n");
}

function faqText(locale: AssistantLocale): string {
  const items = getFaqItems(locale).map((faq) => {
    const link = faq.link ? ` Link: [${faq.link.label}](${faq.link.href})` : "";
    return `Q: ${faq.question}\nA: ${faq.answer}${link}`;
  });
  return ["## Frequently asked questions on the home page", ...items].join("\n\n");
}

function guides(locale: AssistantLocale): string {
  const posts = blogPosts
    .filter((post) => post.locale === locale)
    .map((post) => `- [${post.title}](/${locale}/blog/${post.slug}): ${post.description}`);
  return ["## Guides on the website (link them when they answer the question)", ...posts].join("\n");
}

/**
 * Everything the assistant may know about Zarman, built from the website's own pages.
 * Fee numbers inside page texts come through fillLiveValues, so they follow the admin settings.
 * The result only changes when the site is redeployed or the fee settings change, so it is cached.
 */
export function buildKnowledge(locale: AssistantLocale, config: FinanceConfig): string {
  return [
    "# Knowledge base",
    companyFacts(locale),
    sitePages(locale),
    PROCESS,
    documentFacts(),
    formHelpText(),
    serviceTexts(locale, config),
    faqText(locale),
    guides(locale),
  ].join("\n\n");
}
