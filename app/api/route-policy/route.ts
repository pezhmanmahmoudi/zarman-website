import { NextResponse } from "next/server";
import { getRoutePolicy } from "@/lib/requests/route-policy-server";

// Route switches and AUD limits only (public information, also shown on the home page).
// Saving the settings expires the cached copy, so an open transfer form sees a change at once.
export const dynamic = "force-dynamic";

export async function GET() {
  const policy = await getRoutePolicy();
  return NextResponse.json({ policy }, { headers: { "Cache-Control": "no-store" } });
}
