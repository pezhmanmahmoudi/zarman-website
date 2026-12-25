import { formatLocalizedNumber } from "@/lib/numbers";
import type { Metadata } from "next";
import Link from "next/link";
import Header from "@/components/layout/Header/Header";
import Footer from "@/components/layout/Footer/Footer";
import { CalendarDays, Clock } from "lucide-react";
import Frame from "@/components/ui/Frame/Frame";
import HoverArrow from "@/components/ui/HoverArrow/HoverArrow";
import LiveCard from "@/components/ui/Live/LiveCard";
import PageHero from "@/components/ui/PageHero/PageHero";
import shared from "@/components/ui/Section/Section.module.css";
import styles from "@/styles/Blog.module.css";
import { blogPosts } from "@/data/blog-posts";

import { SITE_URL as PRODUCTION_URL, getPageMetadata, organizationId, websiteId, serializeJsonLd } from "@/lib/seo";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const isEn = locale === "en";
  return getPageMetadata({
    locale,
    path: "/blog",
    title: isEn ? "AUD to Toman & Australia–Iran Transfer Guides" : "راهنمای نرخ دلار استرالیا و حواله به ایران",
    description: isEn ? "Read practical guides to AUD to toman rates, comparing transfer quotes, identity verification and sending money from Australia to Iran." : "راهنمای نرخ دلار استرالیا به تومان، مقایسه هزینه حواله، احراز هویت و مراحل انتقال پول از استرالیا به ایران را در مقالات زرمان بخوانید.",
  });
}

export default async function BlogListingPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const isEn = locale === "en";

  const posts = blogPosts
    .filter((p) => p.locale === locale)
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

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
    ],
  };

  const collectionSchema = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": `${PRODUCTION_URL}/${locale}/blog`,
    name: isEn
      ? "Zarman Exchange Blog — AUD to Toman & Remittance Guides"
      : "مقالات صرافی زرمان — راهنمای نرخ ارز و حواله",
    description: isEn
      ? "Practical guides to AUD to toman exchange rates and Australia to Iran remittance."
      : "راهنمای نرخ دلار استرالیا، مقایسه هزینه حواله و مراحل انتقال پول به ایران.",
    url: `${PRODUCTION_URL}/${locale}/blog`,
    inLanguage: isEn ? "en-AU" : "fa",
    publisher: { "@id": organizationId },
    isPartOf: { "@id": websiteId },
    mainEntity: {
      "@type": "ItemList",
      itemListElement: posts.map((post, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: post.title,
        url: `${PRODUCTION_URL}/${locale}/blog/${post.slug}`,
      })),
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
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(collectionSchema) }}
      />

      <Header />
      <PageHero
        id="blog-heading"
        isEn={isEn}
        title={isEn ? "Clear guidance for every transfer" : "راهنمای روشن برای هر حواله"}
        lead={isEn
          ? "Practical, source-led guides to AUD and toman quotes, transfer costs, identity checks and sending money between Australia and Iran."
          : "راهنماهای کاربردی و مستند درباره نرخ دلار استرالیا و تومان، هزینه حواله، احراز هویت و انتقال پول میان استرالیا و ایران."}
      />
      <section className={`${shared.section} ${shared.mist} ${styles.section}`} aria-labelledby="blog-heading">
        <Frame />
        <div className={shared.container}>
          {posts.length === 0 ? (
            <p className={styles.empty}>
              {isEn ? "No articles yet. Check back soon." : "هنوز مقاله‌ای منتشر نشده. به زودی برگردید."}
            </p>
          ) : (
            <>
              <div className={styles.head}>
                <h2>{isEn ? "Latest guides" : "جدیدترین راهنماها"}</h2>
                <span>{isEn ? `${posts.length} articles` : `${formatLocalizedNumber(posts.length, "fa")} مقاله`}</span>
              </div>
              {/* An odd number of guides opens with a wide one, so the rows always come out even. */}
              <div className={styles.grid} data-lead={posts.length % 2 ? "" : undefined}>
                {posts.map((post) => (
                  <LiveCard key={post.slug} className={styles.card} data-category={post.category}>
                    <div className={styles.cover} aria-hidden="true" />
                    <div className={styles.copy}>
                      <h3 className={styles.title}>
                        <Link href={`/${locale}/blog/${post.slug}`} className={styles.link}>{post.title}</Link>
                      </h3>
                      <p className={styles.text}>{post.description}</p>
                      <div className={styles.foot}>
                        <div className={styles.meta}>
                          <span className={styles.category}>{post.categoryLabel}</span>
                          <span>
                            <CalendarDays size={15} strokeWidth={1.9} aria-hidden="true" />
                            {new Date(post.publishedAt).toLocaleDateString(
                              isEn ? "en-AU" : "fa-IR",
                              { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }
                            )}
                          </span>
                          <span>
                            <Clock size={15} strokeWidth={1.9} aria-hidden="true" />
                            {isEn
                              ? `${post.readingTime} min`
                              : `${formatLocalizedNumber(post.readingTime, "fa")} دقیقه`}
                          </span>
                        </div>
                        <span className={styles.more} aria-hidden="true">
                          {isEn ? "Read guide" : "مطالعه راهنما"}
                          <HoverArrow />
                        </span>
                      </div>
                    </div>
                  </LiveCard>
                ))}
              </div>
            </>
          )}
        </div>
      </section>
      <Footer />
    </>
  );
}
