import type { ReactNode } from "react";
import type { Metadata } from "next";
import MarketProviders from "@/components/providers/MarketProviders";
import { getRatesSnapshot } from "@/lib/rates";
import { getFinanceConfig } from "@/lib/finance-config";
import { getRoutePolicy } from "@/lib/requests/route-policy-server";
import { Suspense } from "react";
import { after } from "next/server";
import { triggerAutoApproval } from "@/lib/requests/auto-approval-run";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { DashboardLoading } from "@/components/dashboard/DashboardLoading";
import { createSupabaseServerComponentClient } from "@/lib/supabase-server";
import { readApprovedSummary, type DashboardInitialAccount } from "@/lib/dashboard/approved-summary";
import { readOverviewRequests, readRecentRecipients, serviceDatabase, type DashboardOverviewData } from "@/lib/dashboard/overview-read";
import { isProfileSuspended, normalizeProfileKycStatus } from "@/lib/kyc/status";
import type { Profile } from "./dashboard.types";
import styles from "@/styles/dashboard/DashboardShell.module.css";
import { DASHBOARD_BACKDROP, PageBackdrop, lightViewport } from "@/components/layout/PageBackdrop";

export const viewport = lightViewport(DASHBOARD_BACKDROP);

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return {
    title: locale === "fa" ? "پنل کاربری" : "Your dashboard",
    description: locale === "fa" ? "مدیریت و پیگیری انتقال‌های شما" : "Manage and track your transfers.",
    robots: { index: false, follow: false },
  };
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <div className={styles.dashboardSurface} data-dashboard-surface><PageBackdrop color={DASHBOARD_BACKDROP} /><Suspense fallback={<DashboardLoading fullPage />}><DashboardBootstrap>{children}</DashboardBootstrap></Suspense></div>;
}

async function DashboardBootstrap({ children }: { children: ReactNode }) {
  const [rateSnapshot, financeConfig, initialAccount, routePolicy] = await Promise.all([
    getRatesSnapshot(),
    getFinanceConfig(),
    readInitialAccount(),
    getRoutePolicy(),
  ]);

  return (
    // The dashboard shows today's rates but no price chart: leave out the ~1,450 days
    // of rate history so they aren't sent inside every dashboard page.
    <MarketProviders initialData={{ ...rateSnapshot, chartDataDaily: [] }} initialFinanceConfig={financeConfig} initialRoutePolicy={routePolicy}>
      <Suspense fallback={<DashboardLoading fullPage />}><DashboardShell initialAccount={initialAccount}>{children}</DashboardShell></Suspense>
    </MarketProviders>
  );
}

/** Server-rendered account so the dashboard arrives with data; the client hook loads it itself when this returns null. */
async function readInitialAccount(): Promise<DashboardInitialAccount | null> {
  try {
    const supabase = await createSupabaseServerComponentClient();
    const { data } = await supabase.auth.getClaims();
    const userId = data?.claims?.sub;
    if (!userId) return null;
    // A signed-in visit inside an auto-approval window also runs the waiting approvals.
    after(() => triggerAutoApproval());
    const [profileRes, approved, overview] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", userId).single(),
      readApprovedSummary(supabase, userId),
      readInitialOverview(userId),
    ]);
    if (profileRes.error || !profileRes.data) return null;
    const profile = normalizeProfileKycStatus(profileRes.data as Profile);
    if (isProfileSuspended(profile)) {
      return { profile, approved: { volume: 0, count: 0 } };
    }
    return { profile, approved, ...(overview ? { overview } : {}) };
  } catch {
    return null;
  }
}

/** The overview's requests and recipients, read in the same pass so the first view
 *  needs no further round trips. Optional: the overview loads them itself if this fails. */
async function readInitialOverview(userId: string): Promise<DashboardOverviewData | null> {
  try {
    const db = serviceDatabase();
    const [requests, recipients] = await Promise.all([readOverviewRequests(db, userId), readRecentRecipients(db, userId)]);
    return { requests, recipients };
  } catch {
    return null;
  }
}
