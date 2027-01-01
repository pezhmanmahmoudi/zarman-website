// next.config.ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Let Next.js detect stale browser tabs after a deployment and force a full navigation.
  deploymentId: process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA,
  // Allow LAN access in dev (mobile testing) to dev-only resources like the webpack HMR socket.
  allowedDevOrigins: ["192.168.18.6"],
  // Empty turbopack config silences the "webpack config but no turbopack config" warning
  // so `next dev` (Turbopack) works alongside the webpack() config used by `next build`.
  turbopack: {},
  // Ensure serverless functions include local assets used by PDF generation.
  outputFileTracingIncludes: {
    "/*": [
      "./public/fonts/**/*.ttf",
      "./public/fonts/IRANSansX-Medium.woff2",
      "./lib/telegram-channel/assets/*.png",
      "./public/images/logo-email.png",
      "./public/images/brand/zarman-mark-on-white.png",
    ],
  },
  // Exclude nested leftover folder from compilation
  webpack(config) {
    config.watchOptions = {
      ...config.watchOptions,
      ignored: ["**/node_modules/**", "**/zarman-website/**"],
    };
    return config;
  },
  transpilePackages: [],
  experimental: {
    serverActions: { bodySizeLimit: "5mb" },
  },
  // Short links for bios and messages (zarman.com.au/ig, /tg, /wa, /fb): each lands on the
  // Persian home page tagged with its channel, which lib/analytics/attribution.ts remembers.
  async redirects() {
    const shortLinks = { ig: "instagram", tg: "telegram", wa: "whatsapp", fb: "facebook" };
    return Object.entries(shortLinks).map(([path, source]) => ({
      source: `/${path}`,
      destination: `/fa?utm_source=${source}&utm_medium=profile`,
      permanent: false,
    }));
  },
  async headers() {
    const noindexHeaders = [{ key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' }];
    // HSTS only makes sense once the app is actually served over real HTTPS (Vercel); never send it for local dev/start.
    const enableHsts = Boolean(process.env.VERCEL_ENV);
    return [
      ...(process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production'
        ? [{ source: '/:path*', headers: noindexHeaders }]
        : []),
      ...['/admin/:path*', '/api/:path*', ...['fa', 'en'].flatMap((locale) =>
        ['dashboard', 'login', 'forgot-password', 'reset-password', 'auth'].map((path) => `/${locale}/${path}/:path*`)
      )].map((source) => ({ source, headers: noindexHeaders })),
      // Push service worker: always revalidate so fixes reach installed apps promptly.
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
      {
        source: '/(.*)',
        headers: [
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          ...(enableHsts ? [{
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains; preload',
          }] : []),
          {
            key: 'Content-Security-Policy',
            // connect-src needs the wss:// scheme explicitly; https:// does not cover WebSocket (Supabase Realtime) connections.
            value: "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://*.supabase.co; connect-src 'self' https://*.supabase.co wss://*.supabase.co; img-src 'self' data: https://*.supabase.co; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com;",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
