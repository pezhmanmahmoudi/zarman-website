import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { withMissingReceipts } from "@/lib/requests/match-receipts";
import type { ExchangeRequest } from "@/lib/requests/types";
import type { Recipient } from "@/app/[locale]/dashboard/dashboard.types";

/**
 * Reads behind the dashboard overview, shared by the server actions and the
 * dashboard's server render (so the first view arrives with its data instead of
 * waiting for two more round trips from the phone). Callers pass a user id they
 * have already verified; never expose these as server actions themselves, and
 * never import this file from client code (it uses the service-role key).
 */

export const FINISHED_REQUEST_STATUSES = ["cancelled", "rejected", "expired", "completed"];

export type RecentRecipient = Pick<Recipient, "id" | "user_id" | "direction" | "label" | "account_name" | "full_name" | "bank_name" | "bank_city" | "created_at">;
export type DashboardOverviewData = { requests: ExchangeRequest[]; recipients: RecentRecipient[] };

export function serviceDatabase(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Request service is not configured.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function customerRequest(request: ExchangeRequest): ExchangeRequest {
  // Staff approval gates bank details in every customer-facing response.
  if (request.payment_approved_at) return request;
  return { ...request, payment_details: null, payment_instructions: null, payment_instructions_fa: null };
}

/** Just what the overview shows: open requests, recent activity and the latest records, newest first. */
export async function readOverviewRequests(db: SupabaseClient, userId: string): Promise<ExchangeRequest[]> {
  const mine = () => db.from("exchange_requests").select("*").eq("user_id", userId);
  const responses = await Promise.all([
    mine().not("status", "in", `(${FINISHED_REQUEST_STATUSES.join(",")})`).order("created_at", { ascending: false }).limit(20),
    mine().order("updated_at", { ascending: false }).limit(3),
    mine().eq("status", "completed").order("created_at", { ascending: false }).limit(1),
    mine().order("created_at", { ascending: false }).limit(1),
  ]);
  const unique = new Map<string, ExchangeRequest>();
  for (const response of responses) {
    if (response.error) throw response.error;
    for (const row of response.data as ExchangeRequest[]) unique.set(row.id, row);
  }
  return withMissingReceipts(db, [...unique.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).map(customerRequest));
}

/** The two most recently added recipients. */
export async function readRecentRecipients(db: SupabaseClient, userId: string): Promise<RecentRecipient[]> {
  const { data, error } = await db
    .from("recipients")
    .select("id,user_id,direction,label,account_name,full_name,bank_name,bank_city,created_at")
    .eq("user_id", userId)
    .is("archived_at", null)
    .order("created_at", { ascending: false })
    .limit(2);
  if (error) throw error;
  return (data ?? []) as RecentRecipient[];
}
