import { NextResponse, type NextRequest } from "next/server";
import { triggerAutoApproval } from "@/lib/requests/auto-approval-run";

// Called by the Vercel cron jobs in vercel.json during the morning hours. Outside an
// auto-approval window it does nothing. A call can only make the site apply its own fixed
// rules sooner, never approve anything those rules would not; with CRON_SECRET set in
// Vercel, only Vercel's own calls are accepted.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const summary = await triggerAutoApproval({ force: true });
  // Counts only: reference codes and reasons go to the server log, not to the caller.
  return NextResponse.json(summary
    ? { window: summary.window, approvedRequests: summary.approvedRequests.length, approvedCustomers: summary.approvedCustomers.length, held: summary.held.length }
    : { window: null }, { headers: { "Cache-Control": "no-store" } });
}
