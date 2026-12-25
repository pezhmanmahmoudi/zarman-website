import { formatLocalizedNumber } from "@/lib/numbers";
import type { Metadata } from "next";
import Link from "next/link";
import Header from "@/components/layout/Header/Header";
import Footer from "@/components/layout/Footer/Footer";
import { notFound } from "next/navigation";
import { Building2, CalendarDays, Clock, ExternalLink } from "lucide-react";
import Button from "@/components/ui/Button/Button";
import CtaPanel from "@/components/ui/CtaPanel/CtaPanel";
import Frame from "@/components/ui/Frame/Frame";
import HoverArrow from "@/components/ui/HoverArrow/HoverArrow";
import PageHero from "@/components/ui/PageHero/PageHero";
import shared from "@/components/ui/Section/Section.module.css";
import prose from "@/styles/Prose.module.css";
import styles from "@/styles/BlogArticle.module.css";
import { blogPosts, getBlogAlternatePaths } from "@/data/blog-posts";
import { SITE_URL as PRODUCTION_URL, getPageMetadata, organizationId, serializeJsonLd } from "@/lib/seo";
import { getFinanceConfig } from "@/lib/finance-config";
import { fillLiveValues, hasLiveValues } from "@/lib/blog-live-values";

// Articles that quote the live fee rule refresh with the pricing settings.
export const revalidate = 300;

export async function generateStaticParams() {
  return blogPosts.map((post) => ({
    locale: post.locale,
    slug: post.slug,
  }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const post = blogPosts.find((p) => p.locale === locale && p.slug === slug);
  if (!post) notFound();

  return {
    ...getPageMetadata({
      locale,
      path: `/blog/${slug}`,
      title: post.title,
      description: post.description,
      type: "article",
      publishedTime: post.publishedAt,
      modifiedTime: post.updatedAt,
      alternatePaths: getBlogAlternatePaths(post),
    }),
    authors: [{ name: "Zarman Exchange", url: `${PRODUCTION_URL}/${locale}/about` }],
  };
}

export default async function BlogArticlePage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  const isEn = locale === "en";

  const post = blogPosts.find((p) => p.locale === locale && p.slug === slug);
  if (!post) notFound();
  const relatedPosts = blogPosts
    .filter((related) => related.locale === locale && related.slug !== slug)
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, 6);
  const articleHtml = hasLiveValues(post.content)
    ? fillLiveValues(post.content, locale, await getFinanceConfig())
    : post.content;

  const articleSchema = {
    "@context": "https://schema.org",
    "@type": "Article",
    "@id": `${PRODUCTION_URL}/${locale}/blog/${slug}`,
    headline: post.title,
    description: post.description,
    keywords: post.keywords.join(", "),
    datePublished: post.publishedAt,
    dateModified: post.updatedAt ?? post.publishedAt,
    inLanguage: isEn ? "en-AU" : "fa",
    mainEntityOfPage: `${PRODUCTION_URL}/${locale}/blog/${slug}`,
    citation: post.sources.map((source) => source.url),
    url: `${PRODUCTION_URL}/${locale}/blog/${slug}`,
    author: {
      "@type": "Organization",
      name: "Zarman Exchange",
      "@id": organizationId,
      url: `${PRODUCTION_URL}/${locale}/about`,
    },
    publisher: {
      "@id": organizationId,
    },
    isPartOf: {
      "@type": "CollectionPage",
      "@id": `${PRODUCTION_URL}/${locale}/blog`,
      name: isEn ? "Zarman Exchange Blog" : "مقالات زرمان",
    },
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
        name: isEn ? "Blog" : "مقالات",
        item: `${PRODUCTION_URL}/${locale}/blog`,
      },
      {
        "@type": "ListItem",
        position: 3,
        name: post.title,
        item: `${PRODUCTION_URL}/${locale}/blog/${slug}`,
      },
    ],
  };

  const formattedDate = new Date(post.publishedAt).toLocaleDateString(
    isEn ? "en-AU" : "fa-IR",
    { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }
  );
  const formattedUpdatedDate = post.updatedAt
    ? new Date(post.updatedAt).toLocaleDateString(
      isEn ? "en-AU" : "fa-IR",
      { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }
    )
    : null;
  const formattedReadingTime = formatLocalizedNumber(post.readingTime, isEn ? "en" : "fa");

  return (
    <>
      <script
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(articleSchema) }}
      />
      <script
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbSchema) }}
      />

      <Header />
      <article aria-labelledby="article-title">
        <PageHero id="article-title" isEn={isEn} title={post.title} lead={post.description}>
          <div className={styles.byline}>
            <Link href={`/${locale}/about`} className={styles.author}>
              <span className={styles.authorIcon} aria-hidden="true"><Building2 size={20} strokeWidth={1.8} /></span>
              <span>
                <small>{isEn ? "Written by" : "نویسنده"}</small>
                <strong>{isEn ? "Zarman Exchange" : "صرافی زرمان"}</strong>
              </span>
            </Link>
            <span className={styles.meta}>
              <CalendarDays size={17} strokeWidth={1.8} aria-hidden="true" />
              <time dateTime={post.publishedAt}>{formattedDate}</time>
            </span>
            <span className={styles.meta}>
              <Clock size={17} strokeWidth={1.8} aria-hidden="true" />
              {isEn ? `${formattedReadingTime} min read` : `${formattedReadingTime} دقیقه مطالعه`}
            </span>
          </div>
        </PageHero>

        <div className={`${shared.section} ${styles.section}`}>
          <Frame />
          <div className={shared.container}>
            <div className={styles.layout}>
              <aside className={styles.rail} aria-label={isEn ? "Article details" : "مشخصات مقاله"}>
                <h2>{isEn ? "Article details" : "مشخصات مقاله"}</h2>
                <dl>
                  <div>
                    <dt>{isEn ? "Topic" : "موضوع"}</dt>
                    <dd>{post.categoryLabel}</dd>
                  </div>
                  <div>
                    <dt>{isEn ? "Published" : "انتشار"}</dt>
                    <dd><time dateTime={post.publishedAt}>{formattedDate}</time></dd>
                  </div>
                  {formattedUpdatedDate && (
                    <div>
                      <dt>{isEn ? "Last reviewed" : "آخرین بازبینی"}</dt>
                      <dd><time dateTime={post.updatedAt}>{formattedUpdatedDate}</time></dd>
                    </div>
                  )}
                  <div>
                    <dt>{isEn ? "Reading time" : "زمان مطالعه"}</dt>
                    <dd>{isEn ? `${formattedReadingTime} minutes` : `${formattedReadingTime} دقیقه`}</dd>
                  </div>
                </dl>
                <Link href={`/${locale}/about`} className={styles.railLink} data-arrow-host="">
                  {isEn ? "About Zarman" : "درباره زرمان"}
                  <HoverArrow />
                </Link>
              </aside>

              <div className={styles.column}>
                <div
                  className={`${prose.prose} ${styles.text}`}
                  dangerouslySetInnerHTML={{ __html: articleHtml }}
                />

                <section className={styles.sources} aria-labelledby="article-sources">
                  <h2 id="article-sources">{isEn ? "Sources and further reading" : "منابع و مطالعه بیشتر"}</h2>
                  <ul className={styles.sourceList}>
                    {post.sources.map((source) => (
                      <li key={source.url}>
                        <a href={source.url}>
                          <span>{source.title}</span>
                          <ExternalLink size={16} strokeWidth={2} aria-hidden="true" />
                        </a>
                      </li>
                    ))}
                  </ul>
                  <p className={styles.disclaimer}>{isEn
                    ? "This guide provides general information. Transfer availability, required documents, rates and timing depend on the transaction and current requirements. Confirm the details of your transfer before sending funds."
                    : "این راهنما اطلاعات عمومی ارائه می‌کند. امکان انجام حواله، مدارک موردنیاز، نرخ و زمان تسویه به تراکنش و الزامات جاری بستگی دارد. پیش از واریز وجه، جزئیات حواله خود را تأیید کنید."}</p>
                </section>

                <nav className={styles.related} aria-label={isEn ? "Related guides" : "راهنماهای مرتبط"}>
                  <h2>{isEn ? "Related guides" : "راهنماهای مرتبط"}</h2>
                  <div className={styles.relatedList}>
                    {relatedPosts.map((related) => (
                      <Link key={related.slug} href={`/${locale}/blog/${related.slug}`} data-arrow-host="">
                        <span>
                          <strong>{related.title}</strong>
                          <small>{related.categoryLabel}</small>
                        </span>
                        <HoverArrow />
                      </Link>
                    ))}
                  </div>
                  <Button href={`/${locale}/services`} variant="secondary" size="md" className={styles.services}>
                    {isEn ? "Explore our remittance services" : "خدمات حواله زرمان را ببینید"}
                  </Button>
                </nav>
              </div>
            </div>

            <footer className={styles.closing}>
              <CtaPanel
                title={isEn
                  ? "Review a personalised AUD/IRT quote for your transfer."
                  : "نرخ شخصی‌سازی‌شده AUD/IRT را برای حواله خود بررسی کنید."}
              >
                <Button href={`/${locale}/register`} variant="primary" size="md">{isEn ? "Request your rate" : "درخواست نرخ شخصی"}</Button>
              </CtaPanel>
            </footer>
          </div>
        </div>
      </article>
      <Footer />
    </>
  );
}
