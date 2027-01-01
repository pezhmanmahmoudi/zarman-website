import { getTreasuryFullData } from "@/app/actions/treasury.actions";
import { resolveProfitPeriod, resolveTreasuryView } from "@/lib/treasury-navigation";
import { TreasuryPageClient } from "@/components/admin/treasury/TreasuryPageClient";

export const metadata = { title: "Treasury | Zarman Admin" };
export const dynamic = "force-dynamic";
export default async function TreasuryPage({ searchParams }: { searchParams: Promise<{ view?: string | string[]; period?: string | string[] }> }) {
  const params = await searchParams;
  const view = resolveTreasuryView(params.view);
  const profitPeriod = view === "profitability" ? resolveProfitPeriod(params.period) : undefined;
  // The overview shows this month's profit from the same statement as Profitability.
  const monthStart = view === "overview" ? `${new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date()).slice(0, 7)}-01` : undefined;
  const data = await getTreasuryFullData({ profitPeriod, profitRange: monthStart ? { start: monthStart } : undefined });
  return <TreasuryPageClient view={view} profitPeriod={profitPeriod} monthStart={monthStart} initialData={data} />;
}
