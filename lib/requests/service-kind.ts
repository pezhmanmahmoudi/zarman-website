import type { SupabaseClient } from "@supabase/supabase-js";
import { isServiceKind, type ServiceKind } from "@/lib/service-fees";

/** Customer messages about a refund must not ask for a payment, so senders look the kind up first. */
export async function readServiceKind(db: Pick<SupabaseClient, "from">, requestId: string): Promise<ServiceKind | null> {
  const { data, error } = await db.from("exchange_requests").select("kind:quote->>service_kind").eq("id", requestId).maybeSingle();
  if (error) throw new Error("service_kind_unavailable");
  const kind = (data as { kind?: unknown } | null)?.kind;
  return isServiceKind(kind) ? kind : null;
}
