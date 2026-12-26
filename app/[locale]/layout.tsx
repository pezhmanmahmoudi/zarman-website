import { Inter } from "next/font/google";
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import Script from "next/script";
import "../globals.css";
import { JsonLdSchema } from "@/components/JsonLdSchema";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { Analytics } from "@vercel/analytics/react";
import SiteEvents from "@/components/analytics/SiteEvents";
import { LocaleProvider } from "@/context/LocaleContext";
import BrowserTint from "@/components/layout/BrowserTint";
import { SITE_URL, socialImage } from "@/lib/seo";
import AssistantProvider from "@/components/assistant/AssistantProvider";
import { isAssistantEnabled } from "@/lib/assistant/config";

// Android/desktop Chrome fire this once, often before React hydrates. Keep it for the
// "Install app" button without suppressing the browser's own install UI.
const INSTALL_PROMPT_CAPTURE = `addEventListener("beforeinstallprompt",function(e){window.__zarmanInstallPrompt=e;dispatchEvent(new Event("zarman:installable"))});addEventListener("appinstalled",function(){window.__zarmanInstallPrompt=null;dispatchEvent(new Event("zarman:installable"))});`;

const inter = Inter({ subsets: ["latin"], variable: "--font-en", display: "swap", preload: false });

export const viewport: Viewport = {
  width: "device-width", initialScale: 1, themeColor: "#FFFFFF",
  // Lets iOS 26 Safari run the page under its floating toolbar instead of drawing a solid
  // strip in the body colour below it.
  viewportFit: "cover",
};

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (locale !== "fa" && locale !== "en") notFound();
  const isEn = locale === "en";
  const brand = isEn ? "Zarman Exchange" : "صرافی زرمان";
  const description = isEn
    ? "Zarman Exchange offers money transfer services between Australia and Iran, AUD to toman quotes and support in Persian and English."
    : "خدمات صرافی زرمان برای حواله بین ایران و استرالیا، مشاهده نرخ دلار استرالیا به تومان و پشتیبانی به زبان فارسی و انگلیسی.";
  const google = process.env.NEXT_PUBLIC_GSC_VERIFICATION_TOKEN;
  const bing = process.env.NEXT_PUBLIC_BING_VERIFICATION_TOKEN;
  return {
    metadataBase: new URL(SITE_URL),
    title: { default: brand, template: `%s | ${brand}` },
    description,
    applicationName: brand,
    authors: [{ name: "Zarman Exchange Pty Ltd", url: `${SITE_URL}/${locale}/about` }],
    creator: "Zarman Exchange Pty Ltd", publisher: "Zarman Exchange Pty Ltd",
    robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-snippet": -1, "max-image-preview": "large", "max-video-preview": -1 } },
    icons: {
      icon: [{ url: "/favicon.ico", sizes: "any" }, { url: "/images/icon-192.png", sizes: "192x192", type: "image/png" }, { url: "/images/icon-512.png", sizes: "512x512", type: "image/png" }],
      shortcut: ["/favicon.ico"], apple: [{ url: "/images/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    },
    // Per-language manifest: the installed app opens in the language it was installed from.
    manifest: isEn ? "/api/manifest/en" : "/manifest.webmanifest",
    appleWebApp: { capable: true, title: "ZarmanEx", statusBarStyle: "default" },
    // Child pages supply their own URL, canonical and translation set.
    openGraph: { type: "website", siteName: brand, title: brand, description, locale: isEn ? "en_AU" : "fa_IR", images: [{ url: socialImage(locale), width: 1200, height: 630, alt: "Zarman Exchange | صرافی زرمان" }] },
    twitter: { card: "summary_large_image", title: brand, description, images: [socialImage(locale)] },
    category: "finance",
    verification: { ...(google ? { google } : {}), ...(bing ? { other: { "msvalidate.01": bing } } : {}) },
  };
}

export default async function LocaleLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (locale !== "en" && locale !== "fa") notFound();
  return (
    // suppressHydrationWarning: mobile Chrome injects its own __gchrome_* attributes before hydration.
    <html lang={locale} dir={locale === "fa" ? "rtl" : "ltr"} data-scroll-behavior="smooth" suppressHydrationWarning>
      <body className={`${inter.variable} min-h-screen antialiased bg-white text-[#0A1A45]`} suppressHydrationWarning>
        <Script id="install-prompt-capture" strategy="beforeInteractive">{INSTALL_PROMPT_CAPTURE}</Script>
        <LocaleProvider locale={locale}>
          <AssistantProvider locale={locale} enabled={isAssistantEnabled()}>
            <JsonLdSchema locale={locale} />
            <main id="main-content">{children}</main>
            <BrowserTint />
            <SpeedInsights />
            <Analytics />
            <SiteEvents />
          </AssistantProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
