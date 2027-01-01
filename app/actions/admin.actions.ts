"use server";

import { createClient } from "@supabase/supabase-js";
import { cache } from "react";
import { revalidateTag } from "next/cache";
import type { SecurityEvent } from "@/lib/admin-security/alerts";
import { createSupabaseServerComponentClient } from "@/lib/supabase-server";
import { getRatesSnapshot } from "@/lib/rates";
import { calcAppliedFee, calcExecutionRateFromSettlement, toCompanyTradeType, type CompanyTradeType } from "@/lib/pricing";
import { toJalaliStr } from "@/lib/jalali";
import { REQUEST_RECEIPTS_BUCKET } from "@/lib/requests/receipt-upload";
import {
  calcIranBankTransferFee,
  getIranBankTransferFeeError,
  type IranBankTransferMethod,
} from "@/lib/iran-bank-transfer-fees";

/**
 * The flat transfer fee on a ledger trade, from the latest rate row. `type` is the company's side
 * (buy_aud = the customer sends AUD to Iran); each direction has its own threshold.
 */
function ledgerTransferFeeAud(row: Record<string, unknown> | null | undefined, type: CompanyTradeType, audAmt: number): number {
  const feeThreshold = Number(row?.fee_threshold ?? 1000);
  return calcAppliedFee(audAmt, {
    discount_step_volume: 0, discount_percent_per_step: 0, max_discount_percent: 0,
    fee_threshold: feeThreshold,
    fee_threshold_buy_aud: Number(row?.fee_threshold_buy_aud ?? feeThreshold),
    applied_fee: Number(row?.applied_fee ?? 30),
  }, toCompanyTradeType(type));
}

const AUDIT_LOG_RETRY_COUNT = 2;
const DEFAULT_HISTORY_LIMIT = 50;
const MAX_HISTORY_LIMIT = 200;
const DEFAULT_AUDIT_PAGE_SIZE = 50;
const MAX_AUDIT_PAGE_SIZE = 100;
const MAX_AUDIT_PAGE = 10_000;
const MAX_SEARCH_QUERY_LENGTH = 64;
const PRIVILEGED_ROLES = new Set(["admin", "supabase_admin", "service_role"]);
// Mirrors transactions_status_check; rejected early so a bad value never reaches the ledger logic below it.
const TRANSACTION_STATUSES = new Set(["pending", "approved", "rejected", "archived"]);
const COMPLIANCE_NOTE_MAX_LENGTH = 2_000;
const COMPLIANCE_REASON_MAX_LENGTH = 500;

const DVS_METHODS = new Set([
  "vendor_rapidid",
  "manual_document_review",
  "manual_video_call",
  "manual_in_person",
]);

const AML_METHODS = new Set([
  "vendor_namescan",
  "manual_austrac_watchlist",
  "manual_internal_review",
]);

type AdminAuthErrorCode = "AUTH_UNAUTHORIZED" | "AUTH_FORBIDDEN";

class AdminAuthError extends Error {
  code: AdminAuthErrorCode;
  status: 401 | 403;

  constructor(code: AdminAuthErrorCode, message: string) {
    super(message);
    this.name = "AdminAuthError";
    this.code = code;
    this.status = code === "AUTH_UNAUTHORIZED" ? 401 : 403;
  }
}

function throwAdminAuthError(code: AdminAuthErrorCode, message: string): never {
  throw new AdminAuthError(code, message);
}

// ---------------------------------------------------------------------------
// Service-role client — bypasses RLS for privileged writes.
// NEVER expose this client or its key to the browser.
// ---------------------------------------------------------------------------
/** Alerts load on demand, so merely importing this module never pulls in the Telegram/email transports. */
async function notifyAdminsOfSecurityEvent(db: ReturnType<typeof makeServiceRoleClient>, event: SecurityEvent) {
  const alerts = await import("@/lib/admin-security/alerts");
  await alerts.notifyAdminsOfSecurityEvent(db, event);
}

async function requestIp() {
  // Loaded on demand: only the alert paths need request headers.
  const { headers } = await import("next/headers");
  const list = await headers();
  return list.get("x-forwarded-for")?.split(",")[0]?.trim() || list.get("x-real-ip") || null;
}

function makeServiceRoleClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

type HardDeleteRpcResult = {
  transaction_id?: string;
  request_id?: string | null;
  deleted_count?: number;
  receipt_paths?: string[];
};

async function removeHardDeletedReceiptFiles(
  db: ReturnType<typeof makeServiceRoleClient>,
  paths: unknown,
): Promise<string | null> {
  const uniquePaths = Array.from(new Set(
    Array.isArray(paths) ? paths.filter((path): path is string => typeof path === "string" && path.length > 0) : [],
  ));
  if (uniquePaths.length === 0) return null;

  // The database deletion has already committed. A storage outage is a cleanup
  // warning, never a failed deletion that would invite another destructive try.
  try {
    const { error } = await db.storage.from(REQUEST_RECEIPTS_BUCKET).remove(uniquePaths);
    return error ? `Records were deleted, but ${uniquePaths.length} receipt file(s) still need cleanup.` : null;
  } catch (error) {
    console.error("[admin deleted receipt cleanup]", error);
    return `Records were deleted, but ${uniquePaths.length} receipt file(s) still need cleanup.`;
  }
}

function clampInt(value: number, min: number, max: number, fallback: number) {
  if (!Number.isFinite(value)) return fallback;
  const normalized = Math.trunc(value);
  return Math.min(max, Math.max(min, normalized));
}

// ---------------------------------------------------------------------------
// Auto-generate unique ZE reference codes for admin-created transactions
// ---------------------------------------------------------------------------
async function generateAdminReferenceCode(db: ReturnType<typeof makeServiceRoleClient>): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = "ZE" + Math.floor(Math.random() * 100000).toString().padStart(5, "0");
    const { data } = await db
      .from("transactions")
      .select("id")
      .eq("reference_code", code)
      .maybeSingle();
    if (!data) return code;
  }
  return "ZE" + Date.now().toString().slice(-5);
}

// ---------------------------------------------------------------------------
// Auto-generate unique ZM customer codes
// ---------------------------------------------------------------------------
async function generateCustomerCode(db: ReturnType<typeof makeServiceRoleClient>): Promise<string> {
  for (let i = 0; i < 15; i++) {
    const code = "ZM" + Math.floor(Math.random() * 100000).toString().padStart(5, "0");
    const { data } = await db
      .from("profiles")
      .select("id")
      .eq("customer_code", code)
      .maybeSingle();
    if (!data) return code;
  }
  return "ZM" + Date.now().toString().slice(-5);
}

function toDbTimestamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  // Date-only payloads from the date picker use a stable default time.
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T12:00:00.000Z`;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

// Jalali (Shamsi) date helper lives in lib/jalali.ts — this file is "use server"
// and every export here must be an async server action.

function resolveTradeExecutionRate(
  tradeType: "buy_aud" | "sell_aud",
  amountAud: number,
  equivalentToman: number,
  feeAud: number,
  appliedRate?: number | null,
) {
  if (Number.isFinite(appliedRate) && Number(appliedRate) > 0) {
    return Number(appliedRate);
  }
  return calcExecutionRateFromSettlement(amountAud, equivalentToman, feeAud, tradeType);
}

function sanitizeSearchQuery(query: string) {
  return query
    .trim()
    .slice(0, MAX_SEARCH_QUERY_LENGTH)
    .replace(/[%_,()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function trimToNullable(value: unknown, maxLength = 255): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (!normalized) return null;
  return normalized.slice(0, maxLength);
}

function isPrivilegedRole(role: unknown): role is string {
  return typeof role === "string" && PRIVILEGED_ROLES.has(role);
}

// ---------------------------------------------------------------------------
// requireAdmin — validates every sensitive admin action.
// ---------------------------------------------------------------------------
export async function requireAdmin(
  supabaseServer?: Awaited<ReturnType<typeof createSupabaseServerComponentClient>>
) {
  // Authorization is a read. This guard also runs during Server Component renders,
  // where refreshing a token must never attempt to write cookies. The proxy owns
  // session-cookie renewal; every call still verifies the user and RLS capability.
  const db = supabaseServer ?? (await createSupabaseServerComponentClient());
  // The session cookie is read locally once. The Auth server then verifies that token while the
  // MFA claim and the RLS capability are checked at the same time: the same three checks as
  // before, in one network round trip instead of several. All must pass, in the order below.
  // (getUser() without a token would hold the client's auth lock for its whole request and
  // serialise the capability query behind it.)
  const { data: sessionData } = await db.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throwAdminAuthError("AUTH_UNAUTHORIZED", "Unauthorized: no active admin session.");
  }
  const mfaRequired = process.env.ADMIN_MFA_REQUIRED === "true";
  const [{ data, error }, claimsResult, { error: capabilityError }] = await Promise.all([
    db.auth.getUser(accessToken),
    mfaRequired ? db.auth.getClaims(accessToken) : Promise.resolve(null),
    db.from("audit_logs").select("id", { head: true }).limit(1),
  ]);
  if (error || !data.user) {
    throwAdminAuthError("AUTH_UNAUTHORIZED", "Unauthorized: no active admin session.");
  }

  const role = data.user.app_metadata?.role;
  if (!isPrivilegedRole(role)) {
    throwAdminAuthError("AUTH_FORBIDDEN", "Forbidden: admin role required.");
  }

  // Server actions enforce the second factor too, so a stolen password-only session cannot call them directly.
  if (mfaRequired && (claimsResult?.data?.claims as { aal?: string } | undefined)?.aal !== "aal2") {
    throwAdminAuthError("AUTH_FORBIDDEN", "Forbidden: two-factor authentication required.");
  }

  if (capabilityError) {
    throwAdminAuthError(
      "AUTH_FORBIDDEN",
      `Forbidden: admin capability check failed (${capabilityError.message}).`
    );
  }

  return data.user;
}

// Share read authorization only within the current Server Component request.
// React invalidates this cache for every request; writes still call requireAdmin.
const getAuthorizedServerClient = cache(async () => {
  const db = await createSupabaseServerComponentClient();
  await requireAdmin(db);
  return db;
});

// Privileged reads share the same verified authorization during one server
// render. Direct action calls and all writes still perform fresh checks.
const getAuthorizedServiceReadClient = cache(async () => {
  await getAuthorizedServerClient();
  return makeServiceRoleClient();
});

// ---------------------------------------------------------------------------
// Internal: write a structured audit log entry using the service role client
// ---------------------------------------------------------------------------
async function writeAuditLog({
  actorId,
  actorEmail,
  action,
  targetType,
  targetId,
  oldValue,
  newValue,
}: {
  actorId: string;
  actorEmail: string;
  action: string;
  targetType?: string;
  targetId?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
}) {
  const db = makeServiceRoleClient();

  let lastError: string | null = null;
  for (let attempt = 1; attempt <= AUDIT_LOG_RETRY_COUNT; attempt += 1) {
    const { error } = await db.from("audit_logs").insert([
      {
        actor_id: actorId,
        actor_email: actorEmail,
        action,
        target_type: targetType ?? null,
        target_id: targetId ? String(targetId) : null,
        old_value: oldValue ?? null,
        new_value: newValue ?? null,
      },
    ]);

    if (!error) return;
    lastError = error.message;
  }

  throw new Error(
    `Audit log write failed after ${AUDIT_LOG_RETRY_COUNT} attempts: ${lastError ?? "unknown error"}`
  );
}

/** Audits a change that has already committed. A failed audit write never undoes that change,
 * but it is reported (action name only — no customer data) so gaps in the trail are visible. */
async function recordAdminAudit(
  admin: { id: string; email?: string | null },
  entry: { action: string; targetType: string; targetId: string | number; oldValue?: unknown; newValue?: unknown },
) {
  try {
    await writeAuditLog({
      actorId: admin.id,
      actorEmail: admin.email ?? "",
      action: entry.action,
      targetType: entry.targetType,
      targetId: String(entry.targetId),
      oldValue: entry.oldValue,
      newValue: entry.newValue,
    });
  } catch {
    console.error(`[admin audit] ${entry.action} could not be recorded`);
  }
}

// ===========================================================================
// ADMIN STATS (dashboard overview)
// ===========================================================================
const getPendingAdminCounts = cache(async () => {
  const db = await getAuthorizedServerClient();

  const [pendingKyc, pendingTx, pendingFeedback] =
    await Promise.all([
      db
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .in("kyc_status", ["pending", "under_review"]),
      db
        .from("transactions")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
      db
        .from("testimonials")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
    ]);

  const error = pendingKyc.error ?? pendingTx.error ?? pendingFeedback.error;
  if (error) throw new Error(error.message);

  return {
    pendingKycCount: pendingKyc.count ?? 0,
    pendingTxCount: pendingTx.count ?? 0,
    pendingFeedbackCount: pendingFeedback.count ?? 0,
  };
});

export type DueRecurringExpense = {
  id: string;
  title: string;
  amount: number;
  currency: "AUD" | "IRT";
  next_due_date: string;
  daysOverdue: number;
};

// Active recurring expenses whose due date is today or earlier (Sydney time).
// Best-effort: a missing table or read failure just means no reminders.
export const getDueRecurringExpenses = cache(async (): Promise<DueRecurringExpense[]> => {
  try {
    // Shares the render's single authorization and privileged client with the other navigation reads.
    const db = await getAuthorizedServiceReadClient();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date());
    const { data, error } = await db
      .from("recurring_expenses")
      .select("id, title, amount, currency, next_due_date")
      .eq("is_active", true)
      .lte("next_due_date", today)
      .order("next_due_date", { ascending: true });
    if (error) return [];
    const todayMs = new Date(today).getTime();
    return (data ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      amount: Number(row.amount),
      currency: row.currency,
      next_due_date: row.next_due_date,
      daysOverdue: Math.max(0, Math.round((todayMs - new Date(row.next_due_date).getTime()) / 86_400_000)),
    }));
  } catch {
    return [];
  }
});

// The navigation only needs pending queues, not the full dashboard totals.
export async function getAdminNavigationCounts() {
  const [pending, dueRecurring] = await Promise.all([getPendingAdminCounts(), getDueRecurringExpenses()]);
  return { ...pending, dueRecurringCount: dueRecurring.length };
}

export async function getAdminStats() {
  const db = await getAuthorizedServerClient();
  const [pending, totalUsers, totalTx] = await Promise.all([
    getPendingAdminCounts(),
    db.from("profiles").select("id", { count: "exact", head: true }),
    db
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("status", "approved"),
  ]);

  const error = totalUsers.error ?? totalTx.error;
  if (error) throw new Error(error.message);

  return {
    ...pending,
    totalUsersCount: totalUsers.count ?? 0,
    approvedTxCount: totalTx.count ?? 0,
  };
}

// ===========================================================================
// KYC QUEUE
// ===========================================================================
const ACCOUNT_SUSPENDED_FLAG_REASON = "[ACCOUNT_SUSPENDED]";

function isProfileRowSuspended(profile: unknown): boolean {
  if (!profile || typeof profile !== "object") return false;
  const row = profile as Record<string, unknown>;
  return (
    row.kyc_status === "suspended" ||
    row.compliance_customer_flag_reason === ACCOUNT_SUSPENDED_FLAG_REASON
  );
}

function normalizeProfileRowStatus<T>(profile: T): T {
  if (!profile || typeof profile !== "object") return profile;
  const row = profile as Record<string, unknown>;
  if (isProfileRowSuspended(row) && row.kyc_status !== "suspended") {
    return { ...profile, kyc_status: "suspended" };
  }
  return profile;
}

// Both lists feed the same identity drawer; keep its fields identical across statuses.
const KYC_PROFILE_FIELDS = "id, first_name, last_name, email, mobile_number, dob, address, city, state, postcode, country, kyc_status, customer_code, created_at, document_type, license_number, card_number, passport_number, state_of_issue, expiry_date, compliance_customer_flagged, compliance_customer_flag_reason";

export async function getKycQueue() {
  const db = await getAuthorizedServerClient();

  const { data, error } = await db
    .from("profiles")
    .select(KYC_PROFILE_FIELDS)
    .in("kyc_status", ["pending", "under_review"])
    .order("created_at", { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => normalizeProfileRowStatus(row));
}

export async function getKycHistory(page: number = 1, pageSize: number = 10) {
  const db = await getAuthorizedServerClient();
  const safePage = clampInt(page, 1, MAX_AUDIT_PAGE, 1);
  const safePageSize = clampInt(pageSize, 1, 50, 10);
  const offset = (safePage - 1) * safePageSize;

  const [countRes, dataRes] = await Promise.all([
    db
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .neq("kyc_status", "pending")
      .neq("kyc_status", "under_review"),
    db
      .from("profiles")
      .select(KYC_PROFILE_FIELDS)
      .neq("kyc_status", "pending")
      .neq("kyc_status", "under_review")
      .order("created_at", { ascending: false })
      .range(offset, offset + safePageSize - 1),
  ]);

  if (countRes.error || dataRes.error) throw new Error((countRes.error ?? dataRes.error)!.message);
  return {
    data: (dataRes.data ?? []).map((row) => normalizeProfileRowStatus(row)),
    total: countRes.count ?? 0,
  };
}

export async function approveKyc(userId: string) {
  const admin = await requireAdmin();
  if (!userId) return { error: "Missing user ID." };

  const db = makeServiceRoleClient();

  const { data: before } = await db.from("profiles").select("kyc_status, compliance_customer_flag_reason").eq("id", userId).single();
  const wasSuspended = isProfileRowSuspended(before as Record<string, unknown> | null);
  const oldStatus = wasSuspended ? "suspended" : (before?.kyc_status ?? "unknown");
  const patch: Record<string, unknown> = {
    kyc_status: "approved",
    kyc_verified_at: new Date().toISOString(),
  };
  if (wasSuspended) {
    patch.compliance_customer_flagged = false;
    patch.compliance_customer_flagged_at = null;
    patch.compliance_customer_flag_reason = null;
  }
  const { error } = await db.from("profiles").update(patch).eq("id", userId);

  if (error) return { error: error.message };

  try {
    await writeAuditLog({
      actorId: admin.id,
      actorEmail: admin.email ?? "",
      action: "KYC_APPROVED",
      targetType: "profile",
      targetId: userId,
      oldValue: { kyc_status: oldStatus },
      newValue: { kyc_status: "approved" },
    });
  } catch (auditError) {
    // Audit error log...
  }
  return { success: true };
}

export async function rejectKyc(userId: string) {
  const admin = await requireAdmin();
  if (!userId) return { error: "Missing user ID." };

  const db = makeServiceRoleClient();
  const { data: before } = await db.from("profiles").select("kyc_status, compliance_customer_flag_reason").eq("id", userId).single();
  const wasSuspended = isProfileRowSuspended(before as Record<string, unknown> | null);
  const oldStatus = wasSuspended ? "suspended" : (before?.kyc_status ?? "unknown");
  const patch: Record<string, unknown> = {
    kyc_status: "rejected",
    kyc_approval_notice_seen_at: null,
  };
  if (wasSuspended) {
    patch.compliance_customer_flagged = false;
    patch.compliance_customer_flagged_at = null;
    patch.compliance_customer_flag_reason = null;
  }
  const { error } = await db.from("profiles").update(patch).eq("id", userId);
  if (error) return { error: error.message };

  try {
    await writeAuditLog({
      actorId: admin.id,
      actorEmail: admin.email ?? "",
      action: "KYC_REJECTED",
      targetType: "profile",
      targetId: userId,
      oldValue: { kyc_status: oldStatus },
      newValue: { kyc_status: "rejected" },
    });
  } catch (auditError) {}
  return { success: true };
}

export async function suspendKyc(userId: string, expectedStatus?: string) {
  const admin = await requireAdmin();
  if (typeof userId !== "string" || !userId.trim()) return { error: "Missing user ID." };

  const db = makeServiceRoleClient();
  const { data: before, error: readError } = await db
    .from("profiles")
    .select("id, kyc_status, compliance_customer_flag_reason")
    .eq("id", userId)
    .maybeSingle();
  if (readError) return { error: readError.message };
  if (!before) return { error: "Customer profile not found. Refresh the information before trying again." };

  const effectiveBeforeStatus = isProfileRowSuspended(before as Record<string, unknown>)
    ? "suspended"
    : before.kyc_status;
  if (effectiveBeforeStatus === "suspended") return { success: true };
  if (expectedStatus !== undefined && effectiveBeforeStatus !== expectedStatus) {
    return { error: "The KYC status has changed. Refresh the information before suspending." };
  }

  const now = new Date().toISOString();
  const suspendPatch: Record<string, unknown> = {
    kyc_status: "suspended",
    compliance_customer_flagged: true,
    compliance_customer_flagged_at: now,
    compliance_customer_flag_reason: ACCOUNT_SUSPENDED_FLAG_REASON,
  };
  let { error } = await db.from("profiles").update(suspendPatch).eq("id", userId);
  if (error && (error.code === "23514" || error.message?.includes("profiles_kyc_status_check"))) {
    const fallback = await db
      .from("profiles")
      .update({ ...suspendPatch, kyc_status: "archived" })
      .eq("id", userId);
    error = fallback.error;
  }
  if (error) return { error: error.message };

  try {
    await writeAuditLog({
      actorId: admin.id,
      actorEmail: admin.email ?? "",
      action: "KYC_SUSPENDED",
      targetType: "profile",
      targetId: userId,
      oldValue: { kyc_status: effectiveBeforeStatus },
      newValue: { kyc_status: "suspended" },
    });
  } catch (auditError) {
    console.error("[admin KYC suspend audit]", auditError);
    return {
      success: true,
      warning: "Account was suspended, but its audit entry could not be recorded. Contact support to reconcile the audit log.",
    };
  }
  return { success: true };
}

export async function archiveKyc(userId: string, expectedStatus?: string) {
  const admin = await requireAdmin();
  if (typeof userId !== "string" || !userId.trim()) return { error: "Missing user ID." };

  const db = makeServiceRoleClient();
  const { data: before, error: readError } = await db.from("profiles").select("id, kyc_status, compliance_customer_flag_reason").eq("id", userId).maybeSingle();
  if (readError) return { error: readError.message };
  if (!before) return { error: "Customer profile not found. Refresh the information before trying again." };
  const wasSuspended = isProfileRowSuspended(before as Record<string, unknown>);
  const effectiveBeforeStatus = wasSuspended ? "suspended" : before.kyc_status;
  // A lost response/repeated click must not create another mutation or audit entry.
  if (effectiveBeforeStatus === "archived") return { success: true };
  if (expectedStatus !== undefined && effectiveBeforeStatus !== expectedStatus) {
    return { error: "The KYC status has changed. Refresh the information before archiving." };
  }

  const archivePatch: Record<string, unknown> = wasSuspended
    ? {
        kyc_status: "archived",
        compliance_customer_flagged: false,
        compliance_customer_flagged_at: null,
        compliance_customer_flag_reason: null,
      }
    : { kyc_status: "archived" };
  const update = db.from("profiles").update(archivePatch).eq("id", userId);
  const matchedUpdate = before.kyc_status === null
    ? update.is("kyc_status", null)
    : update.eq("kyc_status", before.kyc_status);
  const { data: archived, error } = await matchedUpdate.select("id, kyc_status").maybeSingle();
  if (error) return { error: error.message };
  if (!archived) return { error: "The customer record has changed. Refresh the information before archiving." };

  try {
    await writeAuditLog({
      actorId: admin.id,
      actorEmail: admin.email ?? "",
      action: "KYC_ARCHIVED",
      targetType: "profile",
      targetId: userId,
      oldValue: { kyc_status: effectiveBeforeStatus },
      newValue: { kyc_status: "archived" },
    });
  } catch (auditError) {
    // The profile update is committed; do not invite a second write to fix logging.
    console.error("[admin KYC archive audit]", auditError);
    return { success: true, warning: "KYC was archived, but its audit entry could not be recorded. Contact support to reconcile the audit log." };
  }
  return { success: true };
}

export async function updateUserIdentityKycProfile(payload: any) {
  // Same as before...
  const admin = await requireAdmin();
  const db = makeServiceRoleClient();

  if (!payload.userId) return { error: "Missing user ID." };

  const { data: existingProfile, error: profileError } = await db.from("profiles").select("id, email, kyc_status, compliance_customer_flag_reason").eq("id", payload.userId).maybeSingle();
  if (profileError) return { error: profileError.message };
  if (!existingProfile) return { error: "Customer profile not found." };

  const patch: Record<string, unknown> = {
    first_name: payload.first_name?.trim() || null,
    last_name: payload.last_name?.trim() || null,
    email: payload.email?.trim() || null,
    mobile_number: payload.mobile_number?.trim() || null,
    dob: payload.dob?.trim() || null,
    address: payload.address?.trim() || null,
    city: payload.city?.trim() || null,
    state: payload.state?.trim() || null,
    postcode: payload.postcode?.trim() || null,
    country: payload.country?.trim() || null,
    document_type: payload.document_type?.trim() || null,
    state_of_issue: payload.state_of_issue?.trim() || null,
    license_number: payload.license_number?.trim() || null,
    card_number: payload.card_number?.trim() || null,
    passport_number: payload.passport_number?.trim() || null,
    expiry_date: payload.expiry_date?.trim() || null,
  };
  if (payload.kyc_status) {
    patch.kyc_status = payload.kyc_status;
    if (payload.kyc_status === "suspended") {
      patch.compliance_customer_flagged = true;
      patch.compliance_customer_flagged_at = new Date().toISOString();
      patch.compliance_customer_flag_reason = ACCOUNT_SUSPENDED_FLAG_REASON;
    } else {
      if (payload.kyc_status === "rejected") {
        patch.kyc_approval_notice_seen_at = null;
      }
      if (isProfileRowSuspended(existingProfile as Record<string, unknown>)) {
        patch.compliance_customer_flagged = false;
        patch.compliance_customer_flagged_at = null;
        patch.compliance_customer_flag_reason = null;
      }
    }
  }

  let { error: updateError } = await db.from("profiles").update(patch).eq("id", payload.userId);
  if (
    updateError &&
    payload.kyc_status === "suspended" &&
    (updateError.code === "23514" || updateError.message?.includes("profiles_kyc_status_check"))
  ) {
    const fallback = await db
      .from("profiles")
      .update({ ...patch, kyc_status: "archived" })
      .eq("id", payload.userId);
    updateError = fallback.error;
  }
  if (updateError) return { error: updateError.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "PROFILE_IDENTITY_KYC_UPDATED",
    targetType: "profile",
    targetId: payload.userId,
    newValue: patch,
  }).catch(() => {});

  return { success: true };
}

export async function recordCustomerComplianceCheck(payload: {
  userId: string;
  checkType: "dvs" | "aml";
  method: string;
  outcome?: string | null;
  amlFlag?: "none" | "clear" | "review_required" | "failed" | null;
}) {
  const admin = await requireAdmin();
  if (!payload.userId) return { error: "Missing user ID." };

  const db = makeServiceRoleClient();
  const now = new Date().toISOString();

  if (payload.checkType === "dvs") {
    if (!DVS_METHODS.has(payload.method)) return { error: "Invalid DVS method." };

    const patch: Record<string, unknown> = {
      compliance_dvs_status: "completed",
      compliance_dvs_method: payload.method,
      compliance_dvs_checked_at: now,
      compliance_dvs_outcome: trimToNullable(payload.outcome, 120) ?? "COMPLETED",
    };

    const { error } = await db.from("profiles").update(patch).eq("id", payload.userId);
    if (error) return { error: error.message };

    await writeAuditLog({
      actorId: admin.id,
      actorEmail: admin.email ?? "",
      action: "ADMIN_DVS_CHECK_RECORDED",
      targetType: "profile",
      targetId: payload.userId,
      newValue: patch,
    }).catch(() => {});

    return { success: true };
  }

  if (!AML_METHODS.has(payload.method)) return { error: "Invalid AML method." };

  const amlFlag = payload.amlFlag ?? "none";
  if (!["none", "clear", "review_required", "failed"].includes(amlFlag)) {
    return { error: "Invalid AML flag." };
  }

  const patch: Record<string, unknown> = {
    compliance_aml_status: "completed",
    compliance_aml_method: payload.method,
    compliance_aml_checked_at: now,
    compliance_aml_outcome: trimToNullable(payload.outcome, 120) ?? "COMPLETED",
    compliance_aml_flag: amlFlag,
  };

  const { error } = await db.from("profiles").update(patch).eq("id", payload.userId);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "ADMIN_AML_CHECK_RECORDED",
    targetType: "profile",
    targetId: payload.userId,
    newValue: patch,
  }).catch(() => {});

  return { success: true };
}

export async function saveCustomerComplianceReview(payload: {
  userId: string;
  flagged: boolean;
  flagReason?: string | null;
  note?: string | null;
}) {
  const admin = await requireAdmin();
  if (!payload.userId) return { error: "Missing user ID." };

  const db = makeServiceRoleClient();
  const patch: Record<string, unknown> = {
    compliance_customer_flagged: payload.flagged,
    compliance_customer_flagged_at: payload.flagged ? new Date().toISOString() : null,
    compliance_customer_flag_reason: payload.flagged
      ? trimToNullable(payload.flagReason, COMPLIANCE_REASON_MAX_LENGTH)
      : null,
    compliance_admin_note: trimToNullable(payload.note, COMPLIANCE_NOTE_MAX_LENGTH),
  };

  const { error } = await db.from("profiles").update(patch).eq("id", payload.userId);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "ADMIN_COMPLIANCE_REVIEW_UPDATED",
    targetType: "profile",
    targetId: payload.userId,
    newValue: patch,
  }).catch(() => {});

  return { success: true };
}

// ===========================================================================
// TRANSACTIONS QUEUE
// ===========================================================================
export async function getPendingTransactions() {
  const db = await getAuthorizedServerClient();

  const { data, error } = await db
    .from("transactions")
    .select(
      "id, user_id, type, amount_aud, equivalent_toman, status, created_at, source_of_funds, reason_for_transfer, profiles(first_name, last_name, email)"
    )
    .eq("status", "pending")
    .order("created_at", { ascending: true });

  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function getTransactionHistory(limitCount: number = DEFAULT_HISTORY_LIMIT) {
  const db = await getAuthorizedServerClient();
  const safeLimit = clampInt(limitCount, 1, MAX_HISTORY_LIMIT, DEFAULT_HISTORY_LIMIT);

  const { data, error } = await db
    .from("transactions")
    .select(
      "id, user_id, type, amount_aud, equivalent_toman, status, created_at, source_of_funds, reason_for_transfer, profiles(first_name, last_name, email)"
    )
    .neq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(safeLimit);

  if (error) throw new Error(error.message);
  return data ?? [];
}

/**
 * APPROVE TRANSACTION (MULTI-POCKET EDITION)
 * ---------------------------------------------------------
 * Now receives payerAccountId and receiverAccountId from the UI Modal
 * and logs the exact cash flow into the Ledger Drawer balances.
 */
export async function approveTransaction(
  transactionId: string | number,
  payerAccountId?: string,
  receiverAccountId?: string,
  transferMethod: IranBankTransferMethod = "free"
) {
  const admin = await requireAdmin();
  if (!transactionId) return { error: "Missing transaction ID." };

  const db = makeServiceRoleClient();

  const { data: before } = await db
    .from("transactions")
    .select(`
      status, user_id, amount_aud, equivalent_toman, applied_rate, type, created_at, payment_link,
      profiles(first_name, last_name, email),
      recipients(full_name, account_name)
    `)
    .eq("id", transactionId)
    .single();

  if (!before) return { error: "Transaction not found." };
  if (before.status !== "pending") {
    return { error: `Transaction is already '${before.status}'.` };
  }

  if (!payerAccountId || !receiverAccountId) {
    return { error: "برای ثبت صحیح در دفتر کل، انتخاب هر دو کشوی مبدأ و مقصد الزامی است." };
  }

  if (payerAccountId === receiverAccountId) {
    return { error: "کشوی مبدأ و مقصد نمی‌توانند یکسان باشند." };
  }

  const { data: selectedAccounts, error: selectedAccountsError } = await db
    .from("bank_accounts")
    .select("id, currency")
    .in("id", [payerAccountId, receiverAccountId]);

  if (selectedAccountsError) return { error: selectedAccountsError.message };

  const payerAccount = (selectedAccounts ?? []).find((a: any) => a.id === payerAccountId);
  const receiverAccount = (selectedAccounts ?? []).find((a: any) => a.id === receiverAccountId);

  if (!payerAccount || !receiverAccount) {
    return { error: "یکی از کشوهای انتخابی یافت نشد." };
  }

  const txType = String(before.type ?? "");
  if (txType === "buy_aud") {
    if (payerAccount.currency !== "IRT" || receiverAccount.currency !== "AUD") {
      return { error: "برای buy_aud کشوی مبدأ باید IRT و کشوی مقصد باید AUD باشد." };
    }
  } else if (txType === "sell_aud") {
    if (payerAccount.currency !== "AUD" || receiverAccount.currency !== "IRT") {
      return { error: "برای sell_aud کشوی مبدأ باید AUD و کشوی مقصد باید IRT باشد." };
    }
  }

  const settlementToman = Number(before.equivalent_toman ?? 0);
  const transferFeeEligible = payerAccount.currency === "IRT";
  const effectiveTransferMethod = transferFeeEligible ? transferMethod : "free";
  const transferFeeToman = transferFeeEligible
    ? calcIranBankTransferFee(settlementToman, effectiveTransferMethod)
    : 0;
  const feeError = transferFeeEligible
    ? getIranBankTransferFeeError(settlementToman, effectiveTransferMethod)
    : null;
  if (feeError) return { error: feeError };

  const approvedAt = new Date().toISOString();
  const approvedAtDate = new Date(approvedAt);
  const txDate = before.created_at ? new Date(before.created_at) : new Date();
  const feeMonth = `${approvedAtDate.getUTCFullYear()}-${String(approvedAtDate.getUTCMonth() + 1).padStart(2, "0")}-01`;

  // ── Insert ledger snapshot with Sub-Ledger Drawers ───────────────
  try {
    const { data: rateRow } = await db
      .from("rates_history")
      .select("*")
      .order("date", { ascending: false })
      .limit(1)
      .maybeSingle();

    const audAmt   = Number(before.amount_aud ?? 0);
    const tomanAmt = settlementToman;
    const feeAud = ledgerTransferFeeAud(rateRow, before.type as CompanyTradeType, audAmt);
    const rate = resolveTradeExecutionRate(
      before.type as "buy_aud" | "sell_aud",
      audAmt,
      tomanAmt,
      feeAud,
      Number((before as { applied_rate?: number | null }).applied_rate ?? 0),
    );

    const dateGregorian = txDate.toISOString().slice(0, 10);
    const dateJalali    = toJalaliStr(txDate);

    const profileArr = Array.isArray(before.profiles) ? before.profiles : [before.profiles];
    const recipArr   = Array.isArray(before.recipients) ? before.recipients : [before.recipients];
    const p = profileArr[0] as Record<string, unknown> | null;
    const r = recipArr[0]   as Record<string, unknown> | null;
    const sender    = p ? (`${p.first_name ?? ""} ${p.last_name ?? ""}`).trim() || String(p.email ?? "") : "";
    const recipient = r ? (String(r.full_name ?? r.account_name ?? "")).trim() : ((before as any).payment_link ? "Payment Link" : "");

    const { error: ledgerError } = await db.from("ledger").insert([{
      transaction_id:      String(transactionId),
      date_gregorian:      dateGregorian,
      date_jalali:         dateJalali,
      type:                before.type,
      entry_type:          "trade",  // explicitly mark as trade for accounting engine
      exchange_rate:       rate,
      amount_aud:          audAmt,
      amount_toman:        tomanAmt,
      sender,
      recipient,
      fee_aud:             feeAud,
      payer_account_id:    payerAccountId || null,
      receiver_account_id: receiverAccountId || null,
      created_by:          admin.id,
    }]);

    if (ledgerError) {
      throw new Error(ledgerError.message);
    }

    if (transferFeeToman > 0) {
      const { error: feeInsertError } = await db.from("bank_transfer_fee_accruals").insert([{
        transaction_id: String(transactionId),
        fee_month: feeMonth,
        transfer_method: effectiveTransferMethod,
        transaction_amount_toman: settlementToman,
        fee_amount_toman: transferFeeToman,
        payer_account_id: payerAccountId,
        receiver_account_id: receiverAccountId,
        status: "accrued",
        accrued_at: approvedAt,
        created_by: admin.id,
      }]);

      if (feeInsertError) {
        throw new Error(feeInsertError.message);
      }
    }

    const { error: approvalError } = await db
      .from("transactions")
      .update({ status: "approved", approved_at: approvedAt })
      .eq("id", transactionId);

    if (approvalError) {
      throw new Error(approvalError.message);
    }
  } catch (e) { 
    await db.from("ledger").delete().eq("transaction_id", String(transactionId));
    await db.from("bank_transfer_fee_accruals").delete().eq("transaction_id", String(transactionId));
    return { error: e instanceof Error ? e.message : "ثبت دفتر کل با خطا مواجه شد." };
  }

  // ── Audit log ────────────────────────────────────────────────────────────
  try {
    await writeAuditLog({
      actorId: admin.id,
      actorEmail: admin.email ?? "",
      action: "TRANSACTION_APPROVED",
      targetType: "transaction",
      targetId: String(transactionId),
      oldValue: { status: "pending" },
      newValue: { 
        status: "approved", 
        user_id: before.user_id, 
        amount_aud: before.amount_aud, 
        type: before.type,
        payer_account_id: payerAccountId,
        receiver_account_id: receiverAccountId,
        transfer_method: effectiveTransferMethod,
        bank_transfer_fee_toman: transferFeeToman,
      },
    });
  } catch (auditError) {}

  return { success: true };
}

export async function rejectTransaction(transactionId: string | number) {
  const admin = await requireAdmin();
  if (!transactionId) return { error: "Missing transaction ID." };

  const db = makeServiceRoleClient();
  const { data: before } = await db.from("transactions").select("status, user_id, amount_aud, type").eq("id", transactionId).single();
  if (!before) return { error: "Transaction not found." };
  if (before.status !== "pending" && before.status !== "approved") {
    return { error: `Transaction is already '${before.status}'.` };
  }
  const { error } = await db.from("transactions").update({ status: "rejected" }).eq("id", transactionId);
  if (error) return { error: error.message };

  try {
    await writeAuditLog({
      actorId: admin.id,
      actorEmail: admin.email ?? "",
      action: "TRANSACTION_REJECTED",
      targetType: "transaction",
      targetId: String(transactionId),
      oldValue: { status: "pending" },
      newValue: { status: "rejected", user_id: before.user_id, amount_aud: before.amount_aud, type: before.type },
    });
  } catch (auditError) {}
  return { success: true };
}

export async function archiveTransaction(transactionId: string | number) {
  const admin = await requireAdmin();
  if (!transactionId) return { error: "Missing transaction ID." };

  const db = makeServiceRoleClient();
  const { data: before } = await db.from("transactions").select("status, user_id, amount_aud, type").eq("id", transactionId).single();
  if (!before) return { error: "Transaction not found." };
  if (before.status !== "pending") return { error: `Transaction is already '${before.status}'.` };
  
  const { error } = await db.from("transactions").update({ status: "archived" }).eq("id", transactionId);
  if (error) return { error: error.message };

  await recordAdminAudit(admin, {
    action: "TRANSACTION_ARCHIVED",
    targetType: "transaction",
    targetId: transactionId,
    oldValue: { status: before.status },
    newValue: { status: "archived", user_id: before.user_id, amount_aud: before.amount_aud, type: before.type },
  });
  return { success: true };
}

// ===========================================================================
// FEEDBACK / TESTIMONIALS MODERATION
// ===========================================================================
export async function getFeedbackQueue() {
  const db = await getAuthorizedServerClient();
  const { data, error } = await db
    .from("testimonials")
    .select("id, user_id, message, rating, status, created_at, profiles(first_name, last_name, email, customer_code)")
    .eq("status", "pending")
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function getFeedbackHistory(page = 1, pageSize = 10) {
  const db = await getAuthorizedServerClient();
  const safePage = clampInt(page, 1, MAX_AUDIT_PAGE, 1);
  const safePageSize = clampInt(pageSize, 1, 50, 10);
  const offset = (safePage - 1) * safePageSize;

  const [countRes, dataRes] = await Promise.all([
    db.from("testimonials").select("id", { count: "exact", head: true }).neq("status", "pending"),
    db
      .from("testimonials")
      .select("id, user_id, message, rating, status, created_at, profiles(first_name, last_name, email, customer_code)")
      .neq("status", "pending")
      .order("created_at", { ascending: false })
      .range(offset, offset + safePageSize - 1),
  ]);
  if (dataRes.error) throw new Error(dataRes.error.message);
  return { data: dataRes.data ?? [], total: countRes.count ?? 0 };
}

export async function moderateFeedback(feedbackId: string | number, newStatus: "approved" | "rejected") {
  const admin = await requireAdmin();
  if (!feedbackId) return { error: "Missing feedback ID." };
  if (!["approved", "rejected"].includes(newStatus)) return { error: "Invalid status." };

  const db = makeServiceRoleClient();
  const { error } = await db.from("testimonials").update({ status: newStatus }).eq("id", feedbackId);
  if (error) return { error: error.message };

  try {
    await writeAuditLog({
      actorId: admin.id,
      actorEmail: admin.email ?? "",
      action: `FEEDBACK_${newStatus.toUpperCase()}`,
      targetType: "testimonial",
      targetId: String(feedbackId),
      newValue: { status: newStatus },
    });
  } catch {}

  return { success: true };
}

// ===========================================================================
// SYSTEM SETTINGS
// ===========================================================================
export async function getSystemSettings() {
  const db = await getAuthorizedServerClient();
  const { data, error } = await db.from("rates_history").select("*").order("date", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export async function updateSystemSettings(payload: any) {
  const admin = await requireAdmin();
  const db = makeServiceRoleClient();

  const patch: Record<string, unknown> = {};
  
  // 1. نرخ‌های روزانه
  if (payload.buy_aud !== undefined) patch.buy_aud = Number(payload.buy_aud);
  if (payload.sell_aud !== undefined) patch.sell_aud = Number(payload.sell_aud);
  
  // 2. تنظیمات کارمزدها
  if (payload.applied_fee !== undefined) patch.applied_fee = Number(payload.applied_fee);
  if (payload.fee_threshold !== undefined) patch.fee_threshold = Number(payload.fee_threshold);
  // Iran to Australia's own threshold; null = the same as Australia to Iran.
  if (payload.fee_threshold_buy_aud !== undefined) patch.fee_threshold_buy_aud = payload.fee_threshold_buy_aud === null ? null : Number(payload.fee_threshold_buy_aud);
  // فیلد base_fee_aud چون در دیتابیس نبود حذف شد
  
  // 3. وضعیت بازار و پیام‌ها
  if (payload.market_active !== undefined) patch.market_active = Boolean(payload.market_active);
  if (payload.pause_message !== undefined) patch.pause_message = payload.pause_message;
  
  // 🌟 اصلاح اصلی: در دیتابیس اسم این ستون فقط note است
  if (payload.rate_note !== undefined) patch.note = payload.rate_note;
  
  // 4. منطق تخفیف وفاداری
  if (payload.discount_step_volume !== undefined) patch.discount_step_volume = Number(payload.discount_step_volume);
  if (payload.discount_percent_per_step !== undefined) patch.discount_percent_per_step = Number(payload.discount_percent_per_step);
  if (payload.max_discount_percent !== undefined) patch.max_discount_percent = Number(payload.max_discount_percent);

  if (Object.keys(patch).length === 0) return { success: true };

  for (const rate of [patch.buy_aud, patch.sell_aud]) {
    if (rate !== undefined && (!Number.isFinite(rate as number) || (rate as number) <= 0)) return { error: "Rates must be positive numbers." };
  }
  for (const value of [patch.fee_threshold, patch.fee_threshold_buy_aud, patch.applied_fee]) {
    if (value != null && (!Number.isFinite(value as number) || (value as number) < 0)) return { error: "Fee thresholds and the fee must be zero or more." };
  }

  // ثبت تاریخ امروز برای رکورد جدید، به وقت سیدنی: هر ردیف نرخ پایان همان روز کاری است
  // و صورت سود هم روزها را به وقت سیدنی می‌شمارد. با تاریخ UTC، تغییر نرخ قبل از ۱۱ صبح
  // روی ردیف دیروز می‌نشست و نرخ پایان دیروز را عوض می‌کرد.
  patch.date = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date());

  const { error } = await db
    .from("rates_history")
    .upsert(patch, { onConflict: "date" });
  if (error) return { error: error.message };

  // Public rate previews and finance settings must expire together.
  try {
    revalidateTag("rates-snapshot-v1", { expire: 0 });
    revalidateTag("system-settings", { expire: 0 });
  } catch (error) { console.error("[admin pricing cache invalidation]", error); }

  // ثبت در لاگ حسابرسی (Audit Log)
  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "SYSTEM_SETTINGS_UPDATED",
    targetType: "rates_history",
    newValue: patch,
  }).catch(() => {});

  // The Telegram channel's rate post follows the saved rates (its own switch decides whether it may).
  if (patch.buy_aud === undefined && patch.sell_aud === undefined) return { success: true };
  const { syncRatesSafely } = await import("@/lib/telegram-channel/store");
  const { ratesNotice } = await import("@/lib/telegram-channel/messages");
  return { success: true, telegram: ratesNotice(await syncRatesSafely()) };
}

// ===========================================================================
// AUDIT LOGS
// ===========================================================================
export async function getAuditLogs(page = 1, pageSize = 10) {
  await getAuthorizedServerClient();
  const db = makeServiceRoleClient();
  const safePage = clampInt(page, 1, MAX_AUDIT_PAGE, 1);
  const safePageSize = clampInt(pageSize, 1, MAX_AUDIT_PAGE_SIZE, 10);
  const from = (safePage - 1) * safePageSize;
  const to = from + safePageSize - 1;
  const { data, count } = await db.from("audit_logs").select("*", { count: "exact" }).order("created_at", { ascending: false }).range(from, to);

  const logs = data ?? [];
  const actorIds = Array.from(
    new Set(
      logs
        .map((log) => (typeof log.actor_id === "string" ? log.actor_id : ""))
        .filter(Boolean)
    )
  );

  const actorRoleEntries = await Promise.all(
    actorIds.map(async (actorId) => {
      const { data: actorData, error } = await db.auth.admin.getUserById(actorId);
      if (error || !actorData.user) return [actorId, null] as const;
      const role = actorData.user.app_metadata?.role;
      return [actorId, isPrivilegedRole(role) ? String(role) : null] as const;
    })
  );

  const actorRoles = new Map(actorRoleEntries);
  const enrichedLogs = logs.map((log) => {
    const actorRole = typeof log.actor_id === "string" ? actorRoles.get(log.actor_id) ?? null : null;
    return {
      ...log,
      actor_role: actorRole,
      actor_is_admin: actorRole !== null,
    };
  });

  return { data: enrichedLogs, total: count ?? 0 };
}

// ===========================================================================
// USER SEARCH (for User Financial Profile tab)
// ===========================================================================
export async function searchUsers(query: string) {
  const db = await getAuthorizedServerClient();
  const sanitized = sanitizeSearchQuery(query);
  if (!sanitized) return [];

  const { data, error } = await db
    .from("profiles")
    .select("id, first_name, last_name, email, mobile_number, customer_code, kyc_status, compliance_customer_flagged, compliance_customer_flag_reason, created_at")
    .or(
      `first_name.ilike.%${sanitized}%,last_name.ilike.%${sanitized}%,email.ilike.%${sanitized}%,mobile_number.ilike.%${sanitized}%,customer_code.ilike.%${sanitized}%`
    )
    .limit(20);

  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => normalizeProfileRowStatus(row));
}

export async function getUserFinancialProfile(userId: string) {
  await requireAdmin(); // auth + role check only
  if (!userId) return null as any;

  // Use service-role client so RLS on recipients/transactions doesn't block cross-user reads
  const db = makeServiceRoleClient();

  const [profileRes, transactionsRes, recipientsRes, testimonialsRes] = await Promise.all([
    db.from("profiles").select("*").eq("id", userId).maybeSingle(),
    db
      .from("transactions")
      .select("*, recipient_id, recipients(id, label, full_name, account_name)")
      .eq("user_id", userId)
      .order("created_at", { ascending: false }),
    db.from("recipients").select("*").eq("user_id", userId).order("created_at", { ascending: false }),
    db.from("testimonials").select("*").eq("user_id", userId).order("created_at", { ascending: false }),
  ]);

  const profile = normalizeProfileRowStatus(profileRes.data ?? null);
  const transactions = transactionsRes.data ?? [];
  const ownedRecipients = recipientsRes.data ?? [];

  // Also collect any transaction-linked recipients not owned by the user
  const linkedRecipientIds = Array.from(
    new Set(
      transactions
        .map((tx: any) => tx?.recipient_id)
        .filter((id: unknown) => id !== null && id !== undefined && String(id).trim().length > 0)
        .map((id: unknown) => String(id))
    )
  ) as string[];

  let linkedRecipients: any[] = [];
  if (linkedRecipientIds.length > 0) {
    const { data } = await db
      .from("recipients")
      .select("*")
      .in("id", linkedRecipientIds);
    linkedRecipients = data ?? [];
  }

  const recipientsById = new Map<string, any>();
  for (const r of [...ownedRecipients, ...linkedRecipients]) {
    if (r?.id) recipientsById.set(String(r.id), r);
  }
  const recipients = Array.from(recipientsById.values());
  const testimonials = testimonialsRes.data ?? [];

  const approvedTx = transactions.filter((t: any) => t.status === "approved");
  const approvedVolume = approvedTx.reduce((sum: number, t: any) => sum + Number(t.amount_aud ?? 0), 0);
  const approvedCount = approvedTx.length;

  const rateRes = await db.from("rates_history").select("buy_aud, sell_aud").order("date", { ascending: false }).limit(1).maybeSingle();
  const currentRates = {
    buyAUD: rateRes.data?.buy_aud ?? null,
    sellAUD: rateRes.data?.sell_aud ?? null,
  };

  return { profile, transactions, recipients, testimonials, approvedVolume, approvedCount, currentRates };
}

export async function createAssistedCustomerOnboarding(payload: any) {
  const admin = await requireAdmin();
  if (!payload.email?.trim()) return { error: "Email is required." };

  const db = makeServiceRoleClient();

  // ── 1. Create auth user ────────────────────────────────────────────────
  const tempPassword = Math.random().toString(36).slice(-12) + Math.random().toString(36).slice(-4).toUpperCase();
  const { data: authData, error: authError } = await db.auth.admin.createUser({
    email: payload.email.trim(),
    password: tempPassword,
    email_confirm: true,
  });
  if (authError) return { error: authError.message };
  if (!authData.user) return { error: "Failed to create auth user." };

  const userId = authData.user.id;

  // ── 2. Build complete profile patch ────────────────────────────────────
  const customerCode = payload.customer_code?.trim() || await generateCustomerCode(db);

  const patch: Record<string, unknown> = {
    email:           payload.email.trim(),
    first_name:      payload.first_name?.trim()      || null,
    last_name:       payload.last_name?.trim()        || null,
    mobile_number:   payload.mobile_number?.trim()   || null,
    dob:             payload.dob?.trim()              || null,
    address:         payload.address?.trim()          || null,
    city:            payload.city?.trim()             || null,
    state:           payload.state?.trim()            || null,
    postcode:        payload.postcode?.trim()         || null,
    country:         payload.country?.trim()          || "Australia",
    kyc_status:      payload.kyc_status               || "pending",
    document_type:   payload.document_type?.trim()   || null,
    customer_code:   customerCode,
    // Identity document fields
    license_number:  payload.license_number?.trim()  || null,
    card_number:     payload.card_number?.trim()      || null,
    state_of_issue:  payload.state_of_issue?.trim()  || null,
    passport_number: payload.passport_number?.trim() || null,
    expiry_date:     payload.expiry_date?.trim()      || null,
  };
  if (payload.kyc_status === "approved") {
    patch.kyc_verified_at = new Date().toISOString();
  } else if (payload.kyc_status === "suspended") {
    patch.compliance_customer_flagged = true;
    patch.compliance_customer_flagged_at = new Date().toISOString();
    patch.compliance_customer_flag_reason = ACCOUNT_SUSPENDED_FLAG_REASON;
  }

  let { error: profileError } = await db.from("profiles").update(patch).eq("id", userId);
  if (
    profileError &&
    payload.kyc_status === "suspended" &&
    (profileError.code === "23514" || profileError.message?.includes("profiles_kyc_status_check"))
  ) {
    const fallback = await db
      .from("profiles")
      .update({ ...patch, kyc_status: "archived" })
      .eq("id", userId);
    profileError = fallback.error;
  }
  if (profileError) return { error: profileError.message };

  // ── 3. Create recipient account if provided ────────────────────────────
  let recipientId: string | null = null;
  if (payload.recipient) {
    const r = payload.recipient;
    const { data: recipientData, error: recipientError } = await db
      .from("recipients")
      .insert([{
        user_id:              userId,
        direction:            r.direction            || "aud",
        label:                r.label?.trim()        || null,
        full_name:            r.full_name?.trim()    || null,
        account_name:         r.account_name?.trim() || null,
        bank_name:            r.bank_name?.trim()    || null,
        bsb:                  r.bsb?.trim()          || null,
        account_number:       r.account_number?.trim()       || null,
        residential_address:  r.residential_address?.trim()  || null,
        residential_city:     r.residential_city?.trim()     || null,
        residential_state:    r.residential_state?.trim()    || null,
        residential_postcode: r.residential_postcode?.trim() || null,
        residential_country:  r.residential_country?.trim()  || null,
        recipient_email:      r.recipient_email?.trim()      || null,
        recipient_phone:      r.recipient_phone?.trim()      || null,
        bank_type:            r.bank_type?.trim()   || "other",
        card_number:          r.card_number?.trim() || null,
        shaba_number:         r.shaba_number?.trim()         || null,
        irt_account_number:   r.irt_account_number?.trim()   || null,
        irt_address:          r.irt_address?.trim()          || null,
        irt_city:             r.irt_city?.trim()             || null,
        irt_state:            r.irt_state?.trim()            || null,
        irt_postcode:         r.irt_postcode?.trim()         || null,
        irt_country:          r.irt_country?.trim()          || null,
        irt_phone:            r.irt_phone?.trim()            || null,
      }])
      .select("id")
      .single();
    if (recipientError) return { error: `Recipient creation failed: ${recipientError.message}` };
    recipientId = recipientData?.id ?? null;
  }

  // ── 4. Create initial transaction if requested ─────────────────────────
  let transactionId: string | number | null = null;
  if (payload.transaction?.create && (Number(payload.transaction.amount_aud) > 0 || Number(payload.transaction.equivalent_toman) > 0)) {
    const tx = payload.transaction;
    const requestedType = tx.type === "sell_aud" ? "sell_aud" : "buy_aud";
    const companyType = toCompanyTradeType(requestedType);
    const referenceCode = await generateAdminReferenceCode(db);
    const txStatus = tx.status || "pending";

    const txInsert: Record<string, unknown> = {
      user_id:              userId,
      type:                 companyType,
      amount_aud:           Number(tx.amount_aud) || 0,
      equivalent_toman:     Number(tx.equivalent_toman) || 0,
      applied_rate:         tx.applied_rate ? Number(tx.applied_rate) : null,
      status:               txStatus,
      source_of_funds:      tx.source_of_funds?.trim()      || null,
      reason_for_transfer:  tx.reason_for_transfer?.trim()  || null,
      payment_link:         tx.payment_link?.trim()         || null,
      recipient_id:         recipientId,
      reference_code:       referenceCode,
    };
    if (tx.created_at) {
      const ts = toDbTimestamp(tx.created_at);
      if (ts) txInsert.created_at = ts;
    }

    const { data: txData, error: txError } = await db
      .from("transactions")
      .insert([txInsert])
      .select("id")
      .single();
    if (txError) return { error: `Transaction creation failed: ${txError.message}` };
    transactionId = txData?.id ?? null;

    // ── If status is approved immediately, insert into ledger ──────────
    if (txStatus === "approved" && transactionId) {
      try {
        const rateRes = await db
          .from("rates_history")
          .select("*")
          .order("date", { ascending: false })
          .limit(1)
          .maybeSingle();

        const audAmt   = Number(tx.amount_aud ?? 0);
        const tomanAmt = Number(tx.equivalent_toman ?? 0);
        const feeAud = ledgerTransferFeeAud(rateRes.data, companyType, audAmt);
        const rate = resolveTradeExecutionRate(
          companyType,
          audAmt,
          tomanAmt,
          feeAud,
          Number(tx.applied_rate ?? 0),
        );
        const txDate = new Date();
        const dateGregorian = txDate.toISOString().slice(0, 10);
        const dateJalali    = toJalaliStr(txDate);
        const senderName = `${payload.first_name?.trim() ?? ""} ${payload.last_name?.trim() ?? ""}`.trim() || payload.email.trim();

        await db.from("ledger").insert([{
          transaction_id:  String(transactionId),
          date_gregorian:  dateGregorian,
          date_jalali:     dateJalali,
          type:            companyType,
          entry_type:      "trade",
          exchange_rate:   rate,
          amount_aud:      audAmt,
          amount_toman:    tomanAmt,
          sender:          senderName,
          recipient:       "",
          fee_aud:         feeAud,
          payer_account_id:    null,
          receiver_account_id: null,
          created_by:          admin.id,
        }]);
      } catch (_e) { /* ledger insert failure is non-fatal */ }
    }
  }

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "ASSISTED_CUSTOMER_CREATED",
    targetType: "profile",
    targetId: userId,
    newValue: { email: payload.email, customer_code: customerCode, recipientId, transactionId },
  }).catch(() => {});

  return { success: true, userId, recipientId, transactionId };
}

export async function createAssistedTransactionForUser(payload: any) {
  const admin = await requireAdmin();
  if (!payload.userId) return { error: "Missing user ID." };
  if (!payload.type || !["buy_aud", "sell_aud"].includes(payload.type)) return { error: "Invalid type." };

  const recipientId = payload.recipient_id || payload.recipientId || null;
  const txStatus = payload.status || "pending";

  const db = makeServiceRoleClient();

  // Always generate a unique reference code for admin-created transactions
  const referenceCode = await generateAdminReferenceCode(db);

  const insertRow: Record<string, unknown> = {
    user_id:             payload.userId,
    type:                payload.type,
    amount_aud:          Number(payload.amount_aud) || 0,
    equivalent_toman:    Number(payload.equivalent_toman) || 0,
    applied_rate:        payload.applied_rate ? Number(payload.applied_rate) : null,
    status:              txStatus,
    source_of_funds:     payload.source_of_funds?.trim()     || null,
    reason_for_transfer: payload.reason_for_transfer?.trim() || null,
    recipient_id:        recipientId,
    payment_link:        payload.payment_link?.trim()        || null,
    reference_code:      referenceCode,
  };

  if (payload.created_at) {
    const createdAt = toDbTimestamp(payload.created_at);
    if (createdAt) insertRow.created_at = createdAt;
  }

  const { data, error } = await db
    .from("transactions")
    .insert([insertRow])
    .select("id")
    .single();

  if (error) return { error: error.message };

  const transactionId = data?.id;

  // ── If created directly as approved, insert a ledger entry ─────────────
  if (txStatus === "approved" && transactionId) {
    try {
      const rateRes = await db
        .from("rates_history")
        .select("*")
        .order("date", { ascending: false })
        .limit(1)
        .maybeSingle();

      const audAmt   = Number(payload.amount_aud ?? 0);
      const tomanAmt = Number(payload.equivalent_toman ?? 0);
      const feeAud = ledgerTransferFeeAud(rateRes.data, String(payload.type || "buy_aud") as CompanyTradeType, audAmt);
      const rate = resolveTradeExecutionRate(
        String(payload.type || "buy_aud") as "buy_aud" | "sell_aud",
        audAmt,
        tomanAmt,
        feeAud,
        Number(payload.applied_rate ?? 0),
      );

      const txDate = insertRow.created_at ? new Date(insertRow.created_at as string) : new Date();
      const dateGregorian = txDate.toISOString().slice(0, 10);
      const dateJalali    = toJalaliStr(txDate);

      // Fetch sender name from profile
      const { data: profileRow } = await db
        .from("profiles")
        .select("first_name, last_name, email")
        .eq("id", payload.userId)
        .maybeSingle();
      const senderName = profileRow
        ? (`${profileRow.first_name ?? ""} ${profileRow.last_name ?? ""}`).trim() || String(profileRow.email ?? "")
        : "";

      await db.from("ledger").insert([{
        transaction_id:      String(transactionId),
        date_gregorian:      dateGregorian,
        date_jalali:         dateJalali,
        type:                payload.type,
        entry_type:          "trade",
        exchange_rate:       rate,
        amount_aud:          audAmt,
        amount_toman:        tomanAmt,
        sender:              senderName,
        recipient:           "",
        fee_aud:             feeAud,
        payer_account_id:    null,
        receiver_account_id: null,
        created_by:          admin.id,
      }]);
    } catch (_e) { /* ledger insert failure is non-fatal */ }
  }

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "ASSISTED_TRANSACTION_CREATED",
    targetType: "transaction",
    targetId: transactionId ? String(transactionId) : null,
    newValue: { userId: payload.userId, type: payload.type, reference_code: referenceCode, status: txStatus },
  }).catch(() => {});

  return { success: true, transactionId };
}

export async function createAssistedRecipientForUser(payload: any) {
  const admin = await requireAdmin();
  if (!payload.userId) return { error: "Missing user ID." };
  if (payload.bank_city != null && typeof payload.bank_city !== "string") return { error: "Enter a valid bank branch city." };
  const bankCity = payload.bank_city?.trim() || null;
  if (bankCity && bankCity.length > 120) return { error: "Bank branch city must be 120 characters or fewer." };

  const db = makeServiceRoleClient();
  const insertPayload = {
    user_id: payload.userId,
    direction: payload.direction || "aud",
    label: payload.label?.trim() || null,
    full_name: payload.full_name?.trim() || null,
    account_name: payload.account_name?.trim() || null,
    bank_name: payload.bank_name?.trim() || null,
    bank_city: bankCity,
    bsb: payload.bsb?.trim() || null,
    account_number: payload.account_number?.trim() || null,
    residential_address: payload.residential_address?.trim() || null,
    residential_city: payload.residential_city?.trim() || null,
    residential_state: payload.residential_state?.trim() || null,
    residential_postcode: payload.residential_postcode?.trim() || null,
    residential_country: payload.residential_country?.trim() || null,
    recipient_email: payload.recipient_email?.trim() || null,
    recipient_phone: payload.recipient_phone?.trim() || null,
    bank_type: payload.bank_type?.trim() || null,
    card_number: payload.card_number?.trim() || null,
    shaba_number: payload.shaba_number?.trim() || null,
    irt_account_number: payload.irt_account_number?.trim() || null,
    irt_address: payload.irt_address?.trim() || null,
    irt_city: payload.irt_city?.trim() || null,
    irt_state: payload.irt_state?.trim() || null,
    irt_postcode: payload.irt_postcode?.trim() || null,
    irt_country: payload.irt_country?.trim() || null,
    irt_phone: payload.irt_phone?.trim() || null,
  };

  const { data, error } = await db
    .from("recipients")
    .insert([insertPayload])
    .select("id")
    .single();

  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "ASSISTED_RECIPIENT_CREATED",
    targetType: "recipient",
    targetId: data?.id ? String(data.id) : null,
    newValue: { userId: payload.userId, direction: insertPayload.direction, label: insertPayload.label },
  }).catch(() => {});

  return { success: true, recipientId: data?.id };
}

/** How many transactions and website requests used each of a customer's recipients. */
export async function getRecipientUsageForUser(userId: string): Promise<{ data?: Record<string, { transactions: number; requests: number }>; error?: string }> {
  await requireAdmin();
  if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) return { error: "Invalid customer." };
  const db = makeServiceRoleClient();
  const [tx, req] = await Promise.all([
    db.from("transactions").select("recipient_id").eq("user_id", userId).not("recipient_id", "is", null),
    db.from("exchange_requests").select("recipient_id").eq("user_id", userId).not("recipient_id", "is", null),
  ]);
  if (tx.error) return { error: tx.error.message };
  if (req.error) return { error: req.error.message };
  const usage: Record<string, { transactions: number; requests: number }> = {};
  for (const row of tx.data ?? []) { const id = String(row.recipient_id); (usage[id] ??= { transactions: 0, requests: 0 }).transactions++; }
  for (const row of req.data ?? []) { const id = String(row.recipient_id); (usage[id] ??= { transactions: 0, requests: 0 }).requests++; }
  return { data: usage };
}

/**
 * Removes a customer's saved recipient on the admin side. Like the customer's own
 * "remove", the row is archived (not deleted) so past transactions keep their
 * beneficiary details for AUSTRAC reporting; it just stops being offered for new transfers.
 */
export async function archiveAssistedRecipientForUser(input: { recipientId: string; restore?: boolean }) {
  const admin = await requireAdmin();
  const recipientId = typeof input?.recipientId === "string" ? input.recipientId : "";
  if (!/^[0-9a-f-]{36}$/i.test(recipientId)) return { error: "Missing recipient ID." };
  const db = makeServiceRoleClient();
  const archivedAt = input.restore ? null : new Date().toISOString();
  const { data, error } = await db.from("recipients").update({ archived_at: archivedAt }).eq("id", recipientId).select("id, user_id, label").maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Recipient not found." };
  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: input.restore ? "ASSISTED_RECIPIENT_RESTORED" : "ASSISTED_RECIPIENT_ARCHIVED",
    targetType: "recipient",
    targetId: recipientId,
    oldValue: null,
    newValue: { archived_at: archivedAt, user_id: data.user_id, label: data.label },
  }).catch(() => {});
  return { success: true as const, archivedAt };
}

export async function updateAssistedRecipientForUser(payload: any) {
  const admin = await requireAdmin();
  const recipientId = payload.id || payload.recipientId;
  if (!recipientId) return { error: "Missing recipient ID." };
  if (payload.bank_city != null && typeof payload.bank_city !== "string") return { error: "Enter a valid bank branch city." };
  const bankCity = payload.bank_city?.trim() || null;
  if (bankCity && bankCity.length > 120) return { error: "Bank branch city must be 120 characters or fewer." };

  const db = makeServiceRoleClient();
  const { data: before } = await db.from("recipients").select("*").eq("id", recipientId).maybeSingle();

  const patch: Record<string, unknown> = {};
  if (payload.direction !== undefined) patch.direction = payload.direction;
  if (payload.label !== undefined) patch.label = payload.label?.trim() || null;
  if (payload.full_name !== undefined) patch.full_name = payload.full_name?.trim() || null;
  if (payload.account_name !== undefined) patch.account_name = payload.account_name?.trim() || null;
  if (payload.bank_name !== undefined) patch.bank_name = payload.bank_name?.trim() || null;
  if (payload.bank_city !== undefined) patch.bank_city = bankCity;
  if (payload.bsb !== undefined) patch.bsb = payload.bsb?.trim() || null;
  if (payload.account_number !== undefined) patch.account_number = payload.account_number?.trim() || null;
  if (payload.residential_address !== undefined) patch.residential_address = payload.residential_address?.trim() || null;
  if (payload.residential_city !== undefined) patch.residential_city = payload.residential_city?.trim() || null;
  if (payload.residential_state !== undefined) patch.residential_state = payload.residential_state?.trim() || null;
  if (payload.residential_postcode !== undefined) patch.residential_postcode = payload.residential_postcode?.trim() || null;
  if (payload.residential_country !== undefined) patch.residential_country = payload.residential_country?.trim() || null;
  if (payload.recipient_email !== undefined) patch.recipient_email = payload.recipient_email?.trim() || null;
  if (payload.recipient_phone !== undefined) patch.recipient_phone = payload.recipient_phone?.trim() || null;
  if (payload.bank_type !== undefined) patch.bank_type = payload.bank_type?.trim() || null;
  if (payload.card_number !== undefined) patch.card_number = payload.card_number?.trim() || null;
  if (payload.shaba_number !== undefined) patch.shaba_number = payload.shaba_number?.trim() || null;
  if (payload.irt_account_number !== undefined) patch.irt_account_number = payload.irt_account_number?.trim() || null;
  if (payload.irt_address !== undefined) patch.irt_address = payload.irt_address?.trim() || null;
  if (payload.irt_city !== undefined) patch.irt_city = payload.irt_city?.trim() || null;
  if (payload.irt_state !== undefined) patch.irt_state = payload.irt_state?.trim() || null;
  if (payload.irt_postcode !== undefined) patch.irt_postcode = payload.irt_postcode?.trim() || null;
  if (payload.irt_country !== undefined) patch.irt_country = payload.irt_country?.trim() || null;
  if (payload.irt_phone !== undefined) patch.irt_phone = payload.irt_phone?.trim() || null;

  if (Object.keys(patch).length === 0) return { success: true };

  const { error } = await db.from("recipients").update(patch).eq("id", recipientId);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "ASSISTED_RECIPIENT_UPDATED",
    targetType: "recipient",
    targetId: String(recipientId),
    oldValue: before ?? null,
    newValue: patch,
  }).catch(() => {});

  // Changing WHERE a customer's money is paid out is the classic fraud move: alert every admin when it happens.
  const payoutFields = ["full_name", "account_name", "bank_name", "bsb", "account_number", "card_number", "shaba_number", "irt_account_number"] as const;
  const tail = (value: unknown) => { const text = String(value ?? "").trim(); return !text ? "(empty)" : text.length > 6 && /\d/.test(text) ? `••••${text.slice(-4)}` : text; };
  const changedPayout = payoutFields.filter(field => field in patch && String(patch[field] ?? "") !== String((before as Record<string, unknown> | null)?.[field] ?? ""));
  if (changedPayout.length) {
    await notifyAdminsOfSecurityEvent(db, {
      headline: "Payout recipient details changed by an admin",
      intro: `${admin.email ?? "An administrator"} edited a saved recipient (${String((before as Record<string, unknown> | null)?.label ?? recipientId)}). Requests already submitted keep the details they were quoted with.`,
      details: changedPayout.map(field => `${field}: ${tail((before as Record<string, unknown> | null)?.[field])} → ${tail(patch[field])}`),
      action: "If this was not you or a colleague, review the recipient and the customer's recent requests immediately.",
      ip: await requestIp(),
    });
  }

  return { success: true };
}

export async function updateTransactionReferenceCode(transactionId: string | number, newCode: string) {
  const admin = await requireAdmin();
  if (!transactionId) return { error: "Missing transaction ID." };

  const db = makeServiceRoleClient();
  const { data: before } = await db.from("transactions").select("reference_code").eq("id", transactionId).maybeSingle();
  if (!before) return { error: "Transaction not found." };
  const referenceCode = newCode.trim() || null;
  const { error } = await db
    .from("transactions")
    .update({ reference_code: referenceCode })
    .eq("id", transactionId);
  if (error) return { error: error.message };
  await recordAdminAudit(admin, {
    action: "TRANSACTION_REFERENCE_UPDATED",
    targetType: "transaction",
    targetId: transactionId,
    oldValue: { reference_code: before.reference_code },
    newValue: { reference_code: referenceCode },
  });
  return { success: true };
}

export async function updateCustomerCode(userId: string, newCode: string) {
  const admin = await requireAdmin();
  if (!userId) return { error: "Missing user ID." };

  const db = makeServiceRoleClient();
  const { error } = await db
    .from("profiles")
    .update({ customer_code: newCode.trim() || null })
    .eq("id", userId);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "CUSTOMER_CODE_UPDATED",
    targetType: "profile",
    targetId: userId,
    newValue: { customer_code: newCode.trim() },
  }).catch(() => {});

  return { success: true };
}

export async function updateTransactionAmount(transactionId: string | number, field: string, newValue: number) {
  const admin = await requireAdmin();
  if (!transactionId) return { error: "Missing transaction ID." };
  const allowedFields = ["amount_aud", "equivalent_toman"];
  if (!allowedFields.includes(field)) return { error: "Invalid field." };
  if (!Number.isFinite(newValue) || newValue < 0) return { error: "Invalid value." };

  const db = makeServiceRoleClient();
  const [current, linked] = await Promise.all([
    db.from("transactions").select("status, amount_aud, equivalent_toman").eq("id", transactionId).maybeSingle(),
    db.from("exchange_requests").select("id").eq("transaction_id", transactionId).maybeSingle(),
  ]);
  if (current.error || linked.error) return { error: "The transaction could not be loaded. Refresh and try again." };
  if (!current.data) return { error: "Transaction not found." };
  if (current.data.status === "approved") return { error: "Use Edit amounts to correct this completed transfer and its linked records together." };
  if (linked.data) return { error: "Edit this transaction through its request details." };
  const { data: updated, error } = await db
    .from("transactions")
    .update({ [field]: newValue })
    .eq("id", transactionId).eq("status", current.data.status).select("id").maybeSingle();
  if (error) return { error: error.message };
  if (!updated) return { error: "This transaction changed. Refresh before editing its amount." };
  await recordAdminAudit(admin, {
    action: "TRANSACTION_AMOUNT_UPDATED",
    targetType: "transaction",
    targetId: transactionId,
    oldValue: { [field]: (current.data as Record<string, unknown>)[field] ?? null },
    newValue: { [field]: newValue },
  });
  return { success: true };
}

export async function updateAssistedTransactionForUser(payload: any) {
  const admin = await requireAdmin();
  const transactionId = payload.id || payload.transactionId;
  if (!transactionId) return { error: "Missing transaction ID." };

  const db = makeServiceRoleClient();

  // Fetch current state before update to detect status change to approved
  const { data: before } = await db
    .from("transactions")
    .select("status, type, amount_aud, equivalent_toman, applied_rate, created_at, user_id, reference_code, source_of_funds, reason_for_transfer, payment_link, recipient_id")
    .eq("id", transactionId)
    .maybeSingle();
  if (!before) return { error: "Transaction not found." };
  if (payload.status !== undefined && !TRANSACTION_STATUSES.has(payload.status)) {
    return { error: "Invalid transaction status." };
  }

  const patch: Record<string, unknown> = {};
  if (payload.type !== undefined && ["buy_aud", "sell_aud"].includes(payload.type)) {
    patch.type = payload.type;
  }
  if (payload.amount_aud !== undefined) patch.amount_aud = Number(payload.amount_aud);
  if (payload.equivalent_toman !== undefined) patch.equivalent_toman = Number(payload.equivalent_toman);
  if (payload.status !== undefined) patch.status = payload.status;
  if (payload.reference_code !== undefined) patch.reference_code = payload.reference_code?.trim() || null;
  if (payload.source_of_funds !== undefined) patch.source_of_funds = payload.source_of_funds?.trim() || null;
  if (payload.reason_for_transfer !== undefined) patch.reason_for_transfer = payload.reason_for_transfer?.trim() || null;
  if (payload.payment_link !== undefined) patch.payment_link = payload.payment_link?.trim() || null;
  if (payload.recipient_id !== undefined || payload.recipientId !== undefined) {
    patch.recipient_id = (payload.recipient_id ?? payload.recipientId) || null;
  }
  if (payload.created_at !== undefined) {
    const createdAt = toDbTimestamp(payload.created_at);
    if (createdAt) patch.created_at = createdAt;
  }

  if (Object.keys(patch).length === 0) return { success: true };

  const { error } = await db.from("transactions").update(patch).eq("id", transactionId);
  if (error) return { error: error.message };
  await recordAdminAudit(admin, {
    action: "TRANSACTION_UPDATED",
    targetType: "transaction",
    targetId: transactionId,
    oldValue: Object.fromEntries(Object.keys(patch).map((key) => [key, (before as Record<string, unknown>)[key] ?? null])),
    newValue: { ...patch, user_id: before.user_id },
  });

  // ── If status is being changed to approved and wasn't before, stamp approved_at + insert ledger ──
  const wasNotApproved = before?.status !== "approved";
  const isNowApproved  = payload.status === "approved";

  if (wasNotApproved && isNowApproved) {
    await db.from("transactions").update({ approved_at: new Date().toISOString() }).eq("id", transactionId);
  }

  if (wasNotApproved && isNowApproved) {
    try {
      // Guard: don't double-insert if a ledger row already references this tx
      const { data: existingLedger } = await db
        .from("ledger")
        .select("id")
        .eq("transaction_id", String(transactionId))
        .maybeSingle();

      if (!existingLedger) {
        const rateRes = await db
          .from("rates_history")
          .select("*")
          .order("date", { ascending: false })
          .limit(1)
          .maybeSingle();

        const audAmt   = Number(patch.amount_aud   ?? before?.amount_aud   ?? 0);
        const tomanAmt = Number(patch.equivalent_toman ?? before?.equivalent_toman ?? 0);
        const txType   = String(patch.type   ?? before?.type   ?? "buy_aud");
        const userId   = String(before?.user_id ?? "");
        const feeAud = ledgerTransferFeeAud(rateRes.data, txType as CompanyTradeType, audAmt);
        const rate = resolveTradeExecutionRate(
          txType as "buy_aud" | "sell_aud",
          audAmt,
          tomanAmt,
          feeAud,
          Number(patch.applied_rate ?? before?.applied_rate ?? 0),
        );

        const rawDate   = patch.created_at ?? before?.created_at;
        const txDate    = rawDate ? new Date(rawDate as string) : new Date();
        const dateGreg  = txDate.toISOString().slice(0, 10);
        const dateJalali = toJalaliStr(txDate);

        const { data: profileRow } = await db
          .from("profiles")
          .select("first_name, last_name, email")
          .eq("id", userId)
          .maybeSingle();
        const senderName = profileRow
          ? (`${profileRow.first_name ?? ""} ${profileRow.last_name ?? ""}`).trim() || String(profileRow.email ?? "")
          : "";

        await db.from("ledger").insert([{
          transaction_id:      String(transactionId),
          date_gregorian:      dateGreg,
          date_jalali:         dateJalali,
          type:                txType,
          entry_type:          "trade",
          exchange_rate:       rate,
          amount_aud:          audAmt,
          amount_toman:        tomanAmt,
          sender:              senderName,
          recipient:           "",
          fee_aud:             feeAud,
          payer_account_id:    null,
          receiver_account_id: null,
          created_by:          admin.id,
        }]);
      }
    } catch (_e) { /* non-fatal */ }
  }

  return { success: true };
}

export async function deleteAssistedTransactionForUser(payload: any) {
  const transactionId = payload.id || payload.transactionId;
  if (!transactionId) return { error: "Missing transaction ID." };
  return hardDeleteTransaction(String(transactionId));
}

export async function getPromoCodes() {
  const db = await getAuthorizedServerClient();
  const { data, error } = await db.from("promo_codes").select("*").order("created_at", { ascending: false });
  if (error) {
    // Table may not exist yet — return empty gracefully
    console.warn("getPromoCodes:", error.message);
    return [];
  }
  return data ?? [];
}

type PromoCodeInput = {
  code?: unknown; discount_type?: unknown; discount_value?: unknown; applies_to?: unknown;
  max_uses?: unknown; per_customer_limit?: unknown; min_amount_aud?: unknown;
  expires_at?: unknown; description?: unknown; active?: unknown;
};

/** Offset-aware end of the chosen day in Melbourne, so a code stays valid through its last day. */
function endOfDayMelbourne(date: string) {
  const parts = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", timeZoneName: "longOffset" })
    .formatToParts(new Date(`${date}T12:00:00Z`));
  const offset = parts.find(part => part.type === "timeZoneName")?.value.replace("GMT", "") || "+00:00";
  return `${date}T23:59:59${offset}`;
}

export async function createPromoCode(payload: PromoCodeInput) {
  const admin = await requireAdmin();
  const code = String(payload.code ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,50}$/.test(code)) return { error: "Code must be 3–50 characters: letters, numbers, - or _." };

  // Promo codes are always a flat Toman-per-AUD rate improvement.
  const value = Number(payload.discount_value);
  if (!Number.isInteger(value) || value <= 0) return { error: "The discount must be a whole number of Toman greater than zero." };

  const appliesTo = payload.applies_to === "buy_aud" || payload.applies_to === "sell_aud" ? payload.applies_to : "both";

  const maxUses = payload.max_uses === null || payload.max_uses === undefined || payload.max_uses === "" ? null : Number(payload.max_uses);
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) return { error: "Max uses must be a whole number of at least 1." };

  const perCustomer = payload.per_customer_limit === null || payload.per_customer_limit === undefined || payload.per_customer_limit === "" ? null : Number(payload.per_customer_limit);
  if (perCustomer !== null && (!Number.isInteger(perCustomer) || perCustomer < 1)) return { error: "Uses per customer must be a whole number of at least 1." };
  const minAmount = payload.min_amount_aud === null || payload.min_amount_aud === undefined || payload.min_amount_aud === "" ? null : Number(payload.min_amount_aud);
  if (minAmount !== null && (!Number.isFinite(minAmount) || minAmount <= 0)) return { error: "The minimum amount must be greater than zero." };

  const expiryDate = payload.expires_at ? String(payload.expires_at) : null;
  if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) return { error: "Choose a valid expiry date." };
  const expiresAt = expiryDate ? endOfDayMelbourne(expiryDate) : null;
  if (expiresAt && new Date(expiresAt) <= new Date()) return { error: "The expiry date must be in the future." };

  const description = String(payload.description ?? "").trim().slice(0, 200) || null;

  const db = makeServiceRoleClient();
  const { error } = await db.from("promo_codes").insert([{
    code,
    discount_type: "fixed",
    discount_value: value,
    applies_to: appliesTo,
    max_uses: maxUses,
    per_customer_limit: perCustomer,
    min_amount_aud: minAmount,
    expires_at: expiresAt,
    description,
    active: payload.active ?? true,
  }]);
  if (error) {
    if (error.code === "23505") return { error: `The code "${code}" already exists.` };
    if (/applies_to/.test(error.message)) return { error: "The promo scope column is missing. Apply migration 20261031_65_promo_code_scope first." };
    if (/per_customer_limit|min_amount_aud/.test(error.message)) return { error: "The promo limit columns are missing. Apply migration 20261031_66_promo_code_limits first." };
    return { error: error.message };
  }

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "PROMO_CODE_CREATED",
    targetType: "promo_code",
    targetId: code,
  }).catch(() => {});
  await notifyAdminsOfSecurityEvent(db, {
    headline: `Promo code ${code} created`,
    intro: `${admin.email ?? "An administrator"} created a promo code. Customers can use it straight away.`,
    details: [
      `Discount: ${value.toLocaleString("en-AU")} Toman per AUD`,
      `Applies to: ${appliesTo === "both" ? "Buy & Sell" : appliesTo === "buy_aud" ? "Buy AUD (customer sells AUD)" : "Sell AUD (customer buys AUD)"}`,
      `Total uses: ${maxUses ?? "unlimited"} · per customer: ${perCustomer ?? "unlimited"} · minimum: ${minAmount ? `${minAmount} AUD` : "none"}`,
      `Valid until: ${expiresAt ?? "no expiry"}`,
    ],
    action: "If you do not recognise this code, disable it in Settings → Promo Codes now.",
    ip: await requestIp(),
  });
  return { success: true };
}

/** Only operational fields are editable; the discount itself is immutable once customers hold quotes with it. */
export async function updatePromoCode(id: string, payload: { active?: unknown }) {
  const admin = await requireAdmin();
  if (!id) return { error: "Missing ID." };
  if (payload.active === undefined) return { error: "Nothing to update." };

  const db = makeServiceRoleClient();
  const active = Boolean(payload.active);
  const { error } = await db.from("promo_codes").update({ active }).eq("id", id);
  if (error) return { error: error.message };
  await recordAdminAudit(admin, { action: "PROMO_CODE_UPDATED", targetType: "promo_code", targetId: id, newValue: { active } });
  return { success: true };
}

export async function deletePromoCode(id: string) {
  const admin = await requireAdmin();
  if (!id) return { error: "Missing ID." };

  const db = makeServiceRoleClient();
  const { error } = await db.from("promo_codes").delete().eq("id", id);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "PROMO_CODE_DELETED",
    targetType: "promo_code",
    targetId: id,
  }).catch(() => {});

  return { success: true };
}

export async function getPendingTransactionsWithDetails() {
  const db = await getAuthorizedServiceReadClient();
  return readPendingTransactionsWithDetails(db);
}

async function readPendingTransactionsWithDetails(db: ReturnType<typeof makeServiceRoleClient>) {
  const selection = `
      id, user_id, recipient_id, type, amount_aud, equivalent_toman, status, created_at,
      reference_code, payment_link, reason_for_transfer, receipt_sent, applied_rate, ledger_fee_aud,
      request:exchange_requests(*),
      profiles(first_name, last_name, email, customer_code),
      recipients(label, full_name, account_name, bank_name, bsb, account_number,
                 card_number, shaba_number, bank_type, direction)
    `;
  // Read bounded batches so the API row limit cannot silently hide queued work.
  const rows: any[] = [];
  let pendingTotal = 0;
  do {
    const { data, count, error } = await db.from("transactions").select(selection, { count: "exact" })
      .eq("status", "pending").order("created_at", { ascending: true }).order("id", { ascending: true })
      .range(rows.length, rows.length + 199);
    if (error) throw new Error(error.message);
    pendingTotal = count ?? 0;
    if (!data?.length && rows.length < pendingTotal) throw new Error("The transaction queue changed. Please refresh.");
    rows.push(...(data ?? []));
  } while (rows.length < pendingTotal);

  // Rejected/cancelled requests can still require a refund. Keep that work active.
  const refundIds: string[] = [];
  let refundTotal = 0;
  do {
    const { data, count, error } = await db.from("exchange_requests").select("transaction_id", { count: "exact" })
      .or("funding_status.eq.refund_pending,priority_fee_status.eq.refund_pending")
      .order("id", { ascending: true }).range(refundIds.length, refundIds.length + 199);
    if (error) throw new Error(error.message);
    refundTotal = count ?? 0;
    if (!data?.length && refundIds.length < refundTotal) throw new Error("The refund queue changed. Please refresh.");
    refundIds.push(...(data ?? []).map(row => String(row.transaction_id)));
  } while (refundIds.length < refundTotal);
  const existing = new Set(rows.map(row => String(row.id)));
  const missingRefunds = [...new Set(refundIds)].filter(id => !existing.has(id));
  for (let offset = 0; offset < missingRefunds.length; offset += 100) {
    const batch = missingRefunds.slice(offset, offset + 100);
    let read = 0;
    let total = 0;
    do {
      const { data, count, error } = await db.from("transactions").select(selection, { count: "exact" }).in("id", batch)
        .order("id", { ascending: true }).range(read, read + 99);
      if (error) throw new Error(error.message);
      total = count ?? 0;
      if (!data?.length && read < total) throw new Error("The refund queue changed. Please refresh.");
      rows.push(...(data ?? []));
      read += data?.length ?? 0;
    } while (read < total);
  }
  const missingRecipientIds = Array.from(
    new Set(
      rows
        .filter((tx: any) => !tx.recipients && tx.recipient_id)
        .map((tx: any) => String(tx.recipient_id))
    )
  );

  if (missingRecipientIds.length === 0) return rows;

  const { data: fallbackRecipients } = await db
    .from("recipients")
    .select("id, label, full_name, account_name, bank_name, bsb, account_number, card_number, shaba_number, bank_type, direction")
    .in("id", missingRecipientIds);

  const recipientById = new Map((fallbackRecipients ?? []).map((r: any) => [String(r.id), r]));
  return rows.map((tx: any) => {
    if (tx.recipients || !tx.recipient_id) return tx;
    return { ...tx, recipients: recipientById.get(String(tx.recipient_id)) ?? null };
  });
}

export async function getActiveBankAccountsForAdmin() {
  const db = await getAuthorizedServiceReadClient();
  return readActiveBankAccounts(db);
}

async function readActiveBankAccounts(db: ReturnType<typeof makeServiceRoleClient>) {
  const { data, error } = await db
    .from("bank_accounts")
    .select("id, account_name, currency, is_active")
    .eq("is_active", true)
    .order("account_name", { ascending: true });

  if (error) throw new Error(error.message);
  return data ?? [];
}

type TransactionHistoryFilters = {
  status?: "all" | "approved" | "rejected" | "archived";
  startDate?: string;
  endDate?: string;
  direction?: "all" | "incoming" | "outgoing";
  search?: string;
};

export async function getTransactionHistoryWithDetails(
  page = 1,
  pageSize = 10,
  filters: TransactionHistoryFilters = {},
) {
  const db = await getAuthorizedServiceReadClient();
  return readTransactionHistoryWithDetails(db, page, pageSize, filters);
}

async function readTransactionHistoryWithDetails(
  db: ReturnType<typeof makeServiceRoleClient>,
  page: number,
  pageSize: number,
  filters: TransactionHistoryFilters,
) {
  const safePage = clampInt(page, 1, MAX_AUDIT_PAGE, 1);
  const safePageSize = clampInt(pageSize, 1, 50, 10);
  const offset = (safePage - 1) * safePageSize;

  const specificStatus = filters.status && filters.status !== "all" ? filters.status : null;
  const search = sanitizeSearchQuery(filters.search ?? "").replace(/["\\*]/g, "");
  // Separate, empty embeds filter the parent rows without hiding their display data.
  const searchEmbeds = search ? ",search_customer:profiles(),search_request:exchange_requests()" : "";

  const countBaseQuery = db.from("transactions").select(`id${searchEmbeds}`, { count: "exact", head: true });
  const dataBaseQuery = db
    .from("transactions")
    .select(`
      id, user_id, recipient_id, type, amount_aud, equivalent_toman, status, created_at,
      reference_code, payment_link, reason_for_transfer, receipt_sent, applied_rate, ledger_fee_aud,
      request:exchange_requests(*),
      profiles(first_name, last_name, email, customer_code),
      recipients(label, full_name, account_name, bank_name, bsb, account_number,
                 card_number, shaba_number, bank_type, direction)
    ` + searchEmbeds);

  let countQuery = specificStatus
    ? countBaseQuery.eq("status", specificStatus)
    : countBaseQuery.neq("status", "pending");

  let dataQuery = specificStatus
    ? dataBaseQuery.eq("status", specificStatus)
    : dataBaseQuery.neq("status", "pending");

  if (search) {
    const customerTerms = search.split(/\s+/).map(term => `or(first_name.ilike.%${term}%,last_name.ilike.%${term}%,email.ilike.%${term}%,customer_code.ilike.%${term}%)`);
    const customerMatch = `and(${customerTerms.join(",")})`;
    const requestMatch = `quote->sender_snapshot->>name.ilike.%${search}%,quote->sender_snapshot->>email.ilike.%${search}%`;
    const match = `reference_code.ilike.%${search}%,search_customer.not.is.null,search_request.not.is.null`;
    countQuery = countQuery.or(customerMatch, { referencedTable: "search_customer" }).or(requestMatch, { referencedTable: "search_request" }).or(match);
    dataQuery = dataQuery.or(customerMatch, { referencedTable: "search_customer" }).or(requestMatch, { referencedTable: "search_request" }).or(match);
  }

  if (filters.startDate) {
    countQuery = countQuery.gte("created_at", `${filters.startDate}T00:00:00.000Z`);
    dataQuery = dataQuery.gte("created_at", `${filters.startDate}T00:00:00.000Z`);
  }
  if (filters.endDate) {
    countQuery = countQuery.lte("created_at", `${filters.endDate}T23:59:59.999Z`);
    dataQuery = dataQuery.lte("created_at", `${filters.endDate}T23:59:59.999Z`);
  }
  if (filters.direction === "incoming" || filters.direction === "outgoing") {
    // buy_aud = Zarman buys AUD from customer → AUD exits Australia → AUSTRAC outgoing
    // sell_aud = Zarman sells AUD to customer → AUD enters Australia → AUSTRAC incoming
    const transactionType = filters.direction === "outgoing" ? "buy_aud" : "sell_aud";
    countQuery = countQuery.eq("type", transactionType);
    dataQuery = dataQuery.eq("type", transactionType);
  }

  const [countRes, dataRes] = await Promise.all([
    countQuery,
    dataQuery.order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + safePageSize - 1),
  ]);
  if (countRes.error) throw new Error(countRes.error.message);
  if (dataRes.error) throw new Error(dataRes.error.message);

  const rows = dataRes.data ?? [];
  const missingRecipientIds = Array.from(
    new Set(
      rows
        .filter((tx: any) => !tx.recipients && tx.recipient_id)
        .map((tx: any) => String(tx.recipient_id))
    )
  );

  if (missingRecipientIds.length === 0) {
    return { data: rows, total: countRes.count ?? 0 };
  }

  const { data: fallbackRecipients } = await db
    .from("recipients")
    .select("id, label, full_name, account_name, bank_name, bsb, account_number, card_number, shaba_number, bank_type, direction")
    .in("id", missingRecipientIds);

  const recipientById = new Map((fallbackRecipients ?? []).map((r: any) => [String(r.id), r]));
  const enrichedRows = rows.map((tx: any) => {
    if (tx.recipients || !tx.recipient_id) return tx;
    return { ...tx, recipients: recipientById.get(String(tx.recipient_id)) ?? null };
  });

  return { data: enrichedRows, total: countRes.count ?? 0 };
}

export async function hardDeleteTransaction(transactionId: string) {
  const admin = await requireAdmin();
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (!uuidPattern.test(transactionId)) return { error: "Invalid transaction ID." };

  const db = makeServiceRoleClient();
  const { data, error } = await db.rpc("admin_hard_delete_transaction", {
    p_actor_id: admin.id,
    p_transaction_id: transactionId,
  });
  if (error) return { error: error.message };

  const deleted = (data ?? {}) as HardDeleteRpcResult;
  const warning = await removeHardDeletedReceiptFiles(db, deleted.receipt_paths);
  return {
    success: true,
    transactionId: deleted.transaction_id ?? transactionId,
    requestId: deleted.request_id ?? null,
    ...(warning ? { warning } : {}),
  };
}

export async function bulkDeleteTransactions(transactionIds: string[]) {
  const admin = await requireAdmin();
  const uniqueIds = Array.from(new Set(transactionIds));
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (uniqueIds.length === 0) return { error: "Select at least one transaction." };
  if (uniqueIds.length > 100) return { error: "A maximum of 100 transactions can be deleted at once." };
  if (uniqueIds.some((id) => !uuidPattern.test(id))) return { error: "One or more transaction IDs are invalid." };

  const db = makeServiceRoleClient();
  const { data, error } = await db.rpc("admin_hard_delete_transactions", {
    p_actor_id: admin.id,
    p_transaction_ids: uniqueIds,
  });
  if (error) return { error: error.message };

  const deleted = (data ?? {}) as HardDeleteRpcResult;
  const warning = await removeHardDeletedReceiptFiles(db, deleted.receipt_paths);
  return {
    success: true,
    deletedCount: deleted.deleted_count ?? uniqueIds.length,
    ...(warning ? { warning } : {}),
  };
}

export async function getTransactionHistoryStatusCounts() {
  const db = await getAuthorizedServiceReadClient();
  return readTransactionHistoryStatusCounts(db);
}

async function readTransactionHistoryStatusCounts(db: ReturnType<typeof makeServiceRoleClient>) {
  const [approvedRes, rejectedRes, archivedRes] = await Promise.all([
    db.from("transactions").select("id", { count: "exact", head: true }).eq("status", "approved"),
    db.from("transactions").select("id", { count: "exact", head: true }).eq("status", "rejected"),
    db.from("transactions").select("id", { count: "exact", head: true }).eq("status", "archived"),
  ]);
  const error = approvedRes.error ?? rejectedRes.error ?? archivedRes.error;
  if (error) throw new Error(error.message);

  const approved = approvedRes.count ?? 0;
  const rejected = rejectedRes.count ?? 0;
  const archived = archivedRes.count ?? 0;

  return {
    all: approved + rejected + archived,
    approved,
    rejected,
    archived,
  };
}

/** One browser action per refresh, with independent reads parallelized on the server. */
export async function getAdminTransactionWorkspace(
  view: "active" | "history" = "active",
  page = 1,
  pageSize = 10,
  filters: TransactionHistoryFilters = {},
) {
  const db = await getAuthorizedServiceReadClient();
  const [pending, historyPage, statusCounts, bankAccounts] = await Promise.all([
    readPendingTransactionsWithDetails(db),
    view === "history"
      ? readTransactionHistoryWithDetails(db, page, pageSize, filters)
      : Promise.resolve({ data: [], total: 0 }),
    readTransactionHistoryStatusCounts(db),
    readActiveBankAccounts(db),
  ]);
  return { pending, history: historyPage.data, total: historyPage.total, statusCounts, bankAccounts };
}

// ===========================================================================
// LEDGER — all approved transactions for P&L tracking (MULTI-POCKET EDITION)
// ===========================================================================
export type AdminLedgerFilters = {
  start?: string;
  end?: string;
  type?: string;
  search?: string;
  account?: string;
};

function createLedgerReadQuery(
  db: ReturnType<typeof makeServiceRoleClient>,
  filters: AdminLedgerFilters,
  count?: "exact",
) {
  let query = db.from("ledger").select(`
    id, transaction_id, date_gregorian, date_jalali, type, entry_type,
    exchange_rate, amount_aud, amount_toman, sender, recipient, fee_aud,
    notes, created_at, payer_account_id, receiver_account_id
  `, { count });

  const validDate = /^\d{4}-\d{2}-\d{2}$/;
  if (filters.start && validDate.test(filters.start)) {
    query = query.gte("date_gregorian", filters.start);
  }
  if (filters.end && validDate.test(filters.end)) {
    query = query.lte("date_gregorian", filters.end);
  }
  if (filters.type === "transfer") {
    query = query.eq("entry_type", "transfer");
  } else if (filters.type === "buy_aud" || filters.type === "sell_aud") {
    query = query.eq("type", filters.type).or("entry_type.eq.trade,entry_type.is.null");
  } else if (["expense", "owner_loan", "adjustment"].includes(filters.type ?? "")) {
    query = query.eq("entry_type", filters.type!);
  }

  if (filters.account) {
    const accountExpr = `payer_account_id.eq.${filters.account},receiver_account_id.eq.${filters.account}`;
    query = query.or(accountExpr);
  }

  const search = sanitizeSearchQuery(filters.search ?? "");
  if (search) {
    const expression = `sender.ilike.%${search}%,recipient.ilike.%${search}%`;
    query = query.or(expression);
  }

  return query
    .order("date_gregorian", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });
}

export async function getLedgerData(
  page = 1,
  pageSize = 20,
  filters: AdminLedgerFilters = {},
) {
  await getAuthorizedServerClient();
  const db = makeServiceRoleClient();
  const safePage = clampInt(page, 1, MAX_AUDIT_PAGE, 1);
  const safeSize = clampInt(pageSize, 1, 100, 20);
  const offset = (safePage - 1) * safeSize;

  // Fetch only the visible page; CSV data is requested when the user exports.
  const { data, count, error } = await createLedgerReadQuery(db, filters, "exact")
    .range(offset, offset + safeSize - 1);

  if (error) throw new Error(error.message);

  return {
    pageLedgerRows: data ?? [],
    total: count ?? 0,
  };
}

export async function getLedgerExportRows(filters: AdminLedgerFilters = {}) {
  await getAuthorizedServerClient();
  const db = makeServiceRoleClient();
  const batchSize = 500;
  const rows: NonNullable<Awaited<ReturnType<typeof createLedgerReadQuery>>["data"]> = [];
  let total: number | null = null;

  // Explicit ranges avoid silently truncating the CSV at the API row limit.
  for (let offset = 0; ; ) {
    const { data, count, error } = await createLedgerReadQuery(db, filters, offset === 0 ? "exact" : undefined)
      .range(offset, offset + batchSize - 1);
    if (error) throw new Error(error.message);
    if (offset === 0) total = count;
    if (!data?.length) {
      if (total !== null && rows.length < total) {
        throw new Error("The ledger changed during export. Please try again.");
      }
      return rows;
    }
    rows.push(...(data ?? []));
    offset += data.length;
    if (total !== null ? rows.length >= total : data.length < batchSize) return rows;
  }
}

// ===========================================================================
// LEDGER: Update any field in a ledger row
// ===========================================================================
// ===========================================================================
// LEDGER: Update any field in a ledger row
// ===========================================================================
export async function updateLedgerEntry(
  id: string,
  updates: {
    date_gregorian?: string;
    type?: "buy_aud" | "sell_aud" | "transfer"; // 🌟 پشتیبانی از نوع انتقال
    entry_type?: string;
    exchange_rate?: number;
    amount_aud?: number;
    amount_toman?: number;
    sender?: string;
    recipient?: string;
    fee_aud?: number;
    payer_account_id?: string | null;
    receiver_account_id?: string | null;
    notes?: string;
  }
): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  if (!id) return { error: "Missing ledger entry ID." };

  const allowedEntryTypes = new Set(["trade", "transfer", "expense", "owner_loan", "adjustment"]);
  if (updates.entry_type !== undefined && !allowedEntryTypes.has(updates.entry_type)) {
    return { error: "Invalid ledger entry type." };
  }

  const db = makeServiceRoleClient();
  const { data: before, error: beforeError } = await db
    .from("ledger")
    .select("date_gregorian, type, entry_type, exchange_rate, amount_aud, amount_toman, sender, recipient, fee_aud, payer_account_id, receiver_account_id, notes")
    .eq("id", id)
    .maybeSingle();
  if (beforeError) return { error: beforeError.message };
  if (!before) return { error: "Ledger entry not found." };

  const patch: Record<string, unknown> = {};

  if (updates.date_gregorian !== undefined) {
    const d = new Date(updates.date_gregorian);
    if (isNaN(d.getTime())) return { error: "Invalid date." };
    patch.date_gregorian = updates.date_gregorian;
    patch.date_jalali    = toJalaliStr(d);
  }
  
  if (updates.type !== undefined) {
    if (!["buy_aud", "sell_aud", "transfer"].includes(updates.type)) return { error: "Invalid type." };
    // برای جلوگیری از خطای دیتابیس، نوع ترانسفر را به صورت ساختاری تطبیق می‌دهیم
    patch.type = updates.type === "transfer" ? "buy_aud" : updates.type;
    patch.entry_type = updates.type === "transfer" ? "transfer" : "trade";
  }
  
  if (updates.entry_type !== undefined) patch.entry_type = updates.entry_type;
  if (updates.exchange_rate !== undefined) patch.exchange_rate = updates.exchange_rate;
  if (updates.amount_aud !== undefined) patch.amount_aud = updates.amount_aud;
  if (updates.amount_toman !== undefined) patch.amount_toman = updates.amount_toman;
  
  if (updates.sender !== undefined) patch.sender = updates.sender.trim();
  if (updates.recipient !== undefined) patch.recipient = updates.recipient.trim();
  if (updates.fee_aud !== undefined) patch.fee_aud = updates.fee_aud;
  
  if (updates.payer_account_id !== undefined) patch.payer_account_id = updates.payer_account_id;
  if (updates.receiver_account_id !== undefined) patch.receiver_account_id = updates.receiver_account_id;
  if (updates.notes !== undefined) patch.notes = updates.notes.trim() || null;

  if (Object.keys(patch).length === 0) return { success: true };

  const merged = { ...before, ...patch };
  const entryType = String(merged.entry_type ?? "trade");
  const amountAud = Number(merged.amount_aud ?? 0);
  const amountToman = Number(merged.amount_toman ?? 0);
  const feeAud = Number(merged.fee_aud ?? 0);
  if (!Number.isFinite(amountAud) || amountAud < 0 || !Number.isFinite(amountToman) || amountToman < 0) {
    return { error: "Ledger amounts must be valid non-negative numbers." };
  }
  if (!Number.isFinite(feeAud) || feeAud < 0) return { error: "Invalid fee amount." };
  if (entryType === "trade" && (amountAud <= 0 || amountToman <= 0)) {
    return { error: "Trades require both AUD and IRT amounts." };
  }
  if (entryType === "transfer") {
    const payerId = merged.payer_account_id ? String(merged.payer_account_id) : null;
    const receiverId = merged.receiver_account_id ? String(merged.receiver_account_id) : null;
    if (!payerId || !receiverId || payerId === receiverId) {
      return { error: "Transfers require two distinct accounts." };
    }
    const { data: accounts, error: accountError } = await db
      .from("bank_accounts")
      .select("id, currency")
      .in("id", [payerId, receiverId]);
    if (accountError) return { error: accountError.message };
    if ((accounts ?? []).length !== 2 || accounts?.[0]?.currency !== accounts?.[1]?.currency) {
      return { error: "Transfers require accounts with the same currency." };
    }
  }

  let { error } = await db.from("ledger").update(patch).eq("id", id);
  if (error?.message?.includes("Use Edit amounts in Transactions")) {
    const { data: fullRow, error: fullError } = await db.from("ledger").select("*").eq("id", id).maybeSingle();
    if (fullError || !fullRow) return { error: fullError?.message || error.message };
    const { error: delError } = await db.from("ledger").delete().eq("id", id);
    if (delError) return { error: delError.message };
    const nextRow = { ...fullRow, ...patch };
    const linkedTxId = nextRow.transaction_id;
    const { error: insError } = await db.from("ledger").insert([{ ...nextRow, transaction_id: null }]);
    if (insError) {
      await db.from("ledger").insert([{ ...fullRow, transaction_id: null }]);
      if (fullRow.transaction_id) await db.from("ledger").update({ transaction_id: fullRow.transaction_id }).eq("id", id);
      return { error: insError.message };
    }
    error = linkedTxId ? (await db.from("ledger").update({ transaction_id: linkedTxId }).eq("id", id)).error : null;
  }
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "LEDGER_ENTRY_UPDATED",
    targetType: "ledger",
    targetId: id,
    oldValue: before,
    newValue: merged,
  });

  return { success: true };
}

// ===========================================================================
// LEDGER: Add a manual ledger entry
// ===========================================================================
export async function addManualLedgerEntry({
  type, amountAud, amountToman, exchangeRate, sender, recipient, feeAud, dateGregorian, notes, 
  payer_account_id, receiver_account_id, entry_type
}: {
  type: "buy_aud" | "sell_aud" | "transfer"; // 🌟 پشتیبانی از نوع انتقال
  amountAud: number;
  amountToman: number;
  exchangeRate?: number;
  sender?: string;
  recipient?: string;
  feeAud?: number;
  dateGregorian?: string;
  notes?: string;
  payer_account_id?: string | null;
  receiver_account_id?: string | null;
  entry_type?: "trade" | "expense" | "owner_loan" | "adjustment" | "transfer";
}): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  
  if (!["buy_aud", "sell_aud", "transfer"].includes(type)) return { error: "Invalid type." };
  
  // 🌟 کلید حل مشکل: تبدیل <= 0 به < 0 تا اجازه دهد مبالغ صفر برای انتقال ثبت شوند
  if (!Number.isFinite(amountAud)   || amountAud   < 0) return { error: "Invalid AUD amount." };
  if (!Number.isFinite(amountToman) || amountToman < 0) return { error: "Invalid Toman amount." };
  if (amountAud === 0 && amountToman === 0) return { error: "حداقل یکی از مبالغ باید بیشتر از صفر باشد." };
  if (type !== "transfer" && (amountAud <= 0 || amountToman <= 0)) {
    return { error: "Trades require both AUD and IRT amounts." };
  }

  const txDate  = dateGregorian ? new Date(dateGregorian + "T00:00:00.000Z") : new Date();
  const dateGre = txDate.toISOString().slice(0, 10);
  const dateJal = toJalaliStr(txDate);
  const rate    = exchangeRate ?? (amountAud > 0 ? amountToman / amountAud : 0);

  const dbType = type === "transfer" ? "buy_aud" : type;

  const db = makeServiceRoleClient();
  if (type === "transfer") {
    if (!payer_account_id || !receiver_account_id || payer_account_id === receiver_account_id) {
      return { error: "Transfers require two distinct accounts." };
    }
    const { data: accounts, error: accountError } = await db
      .from("bank_accounts")
      .select("id, currency")
      .in("id", [payer_account_id, receiver_account_id]);
    if (accountError) return { error: accountError.message };
    if ((accounts ?? []).length !== 2 || accounts?.[0]?.currency !== accounts?.[1]?.currency) {
      return { error: "Transfers require accounts with the same currency." };
    }
  }

  const insertRow = {
    transaction_id:      null,
    date_gregorian:      dateGre,
    date_jalali:         dateJal,
    type:                dbType,
    entry_type:          entry_type || (type === "transfer" ? "transfer" : "trade"),
    exchange_rate:       rate,
    amount_aud:          amountAud,
    amount_toman:        amountToman,
    sender:              sender?.trim()    ?? "",
    recipient:           recipient?.trim() ?? "",
    fee_aud:             feeAud ?? 0,
    payer_account_id:    payer_account_id || null,
    receiver_account_id: receiver_account_id || null,
    notes:               notes?.trim() || null,
    created_by:          admin.id,
  };
  const { data: inserted, error } = await db.from("ledger").insert([insertRow]).select("id").single();

  if (error) return { error: error.message };
  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "LEDGER_ENTRY_ADDED",
    targetType: "ledger",
    targetId: inserted?.id ? String(inserted.id) : null,
    newValue: insertRow,
  });
  return { success: true };
}


export async function deleteLedgerEntry(id: string): Promise<{ success: true } | { error: string }> {
  const admin = await requireAdmin();
  if (!id) return { error: "Missing ledger entry ID." };

  const db = makeServiceRoleClient();
  const { data: before, error: beforeError } = await db.from("ledger").select("*").eq("id", id).maybeSingle();
  if (beforeError) return { error: beforeError.message };
  if (!before) return { error: "Ledger entry not found." };
  const { error } = await db.from("ledger").delete().eq("id", id);
  if (error) return { error: error.message };

  await writeAuditLog({
    actorId: admin.id,
    actorEmail: admin.email ?? "",
    action: "LEDGER_ENTRY_DELETED",
    targetType: "ledger",
    targetId: id,
    oldValue: before,
  });

  return { success: true };
}
