import "server-only";
import { createHash } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  activeAutoApprovalWindow, autoApprovalCommandKey, customerHoldReason, requestHoldReason, sydneyDate,
  type AutoApprovalProfile, type AutoApprovalRequest, type AutoApprovalWindow, type CustomerFacts,
} from "@/lib/requests/auto-approval";
import { complianceGateError, ensureCustomerCompliance } from "@/lib/compliance/request-compliance";
import { dispatchCustomerTelegramSafely } from "@/lib/notifications/customer-telegram";
import { dispatchCustomerPushSafely } from "@/lib/notifications/customer-push";
import { sendTelegramAdminMessage } from "@/lib/notifications/telegram";
import { transactionRequestHref } from "@/lib/admin-transaction-workspace";

/**
 * The approvals are recorded under the business admin account that staff approve with,
 * plus an AUTO_APPROVED audit row that names the rule. The database still checks that
 * this account is an admin before it approves a request.
 */
const ACTOR_ID = process.env.AUTO_APPROVAL_ACTOR_ID || "42d3b0f3-1476-4e54-92e6-dc6c89c1e41a";
const ACTOR_EMAIL = "info@zarman.com.au";
const REQUEST_COLUMNS = "id,user_id,reference_code,status,version,created_at,payment_approved_at,funding_status,funding_received,priority_fee_status,pricing_pending_acceptance,service_tier,quote";
const PROFILE_COLUMNS = "id,first_name,last_name,dob,expiry_date,country,customer_code,kyc_status,pep_self_declared,compliance_customer_flagged,compliance_customer_flag_reason";

type Db = SupabaseClient;
type RequestRow = AutoApprovalRequest & { reference_code: string; version: number; quote: AutoApprovalRequest["quote"] & Record<string, unknown> };
export type AutoApprovalSummary = { window: string; approvedRequests: string[]; approvedCustomers: string[]; held: Array<{ item: string; reason: string }> };

function database(): Db {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Auto-approval is not configured.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const commandKey = (requestId: string) => autoApprovalCommandKey(requestId, text => createHash("sha256").update(text).digest("hex"));
const escapeHtml = (value: string) => value.replace(/[&<>]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character]!);
const amount = (value: unknown, currency: unknown) => `${new Intl.NumberFormat("en-AU", { maximumFractionDigits: currency === "IRT" ? 0 : 2 }).format(Number(value) || 0)} ${currency === "IRT" ? "Toman" : String(currency || "")}`;

function adminLink(path: string) {
  try { return process.env.REQUEST_SITE_URL ? new URL(path, process.env.REQUEST_SITE_URL).href : ""; } catch { return ""; }
}

async function notifyAdmins(html: string, chatId?: string) {
  try { await sendTelegramAdminMessage(html, chatId); }
  catch { console.error("[AutoApproval] Telegram notice unavailable"); }
}

async function audit(db: Db, action: string, targetType: string, targetId: string, newValue: Record<string, unknown>) {
  const { error } = await db.from("audit_logs").insert([{ actor_id: ACTOR_ID, actor_email: ACTOR_EMAIL, action, target_type: targetType, target_id: targetId, new_value: newValue }]);
  if (error) console.error("[AutoApproval] Audit row not written", { action, targetId });
}

/** The account must still exist and be an admin; otherwise nothing is approved. */
async function actorReady(db: Db): Promise<boolean> {
  const { data, error } = await db.auth.admin.getUserById(ACTOR_ID);
  return !error && data.user?.email === ACTOR_EMAIL && data.user.app_metadata?.role === "admin";
}

// ── New customers ──────────────────────────────────────────────────────────────

async function approveCustomers(db: Db, window: AutoApprovalWindow, summary: AutoApprovalSummary) {
  if (!window.approveNewCustomers) return;
  const { data: profiles, error } = await db.from("profiles").select(PROFILE_COLUMNS).eq("kyc_status", "pending").limit(50);
  if (error) throw error;
  if (!profiles?.length) return;
  const ids = profiles.map(profile => String(profile.id));
  const submissions = await db.from("customer_kyc_submissions").select("user_id,created_at,document_type").in("user_id", ids).order("created_at", { ascending: false });
  if (submissions.error) throw submissions.error;
  const latest = new Map<string, { created_at: string; document_type: string | null }>();
  for (const row of submissions.data ?? []) if (!latest.has(String(row.user_id))) latest.set(String(row.user_id), row as { created_at: string; document_type: string | null });
  const today = sydneyDate();

  for (const profile of profiles as AutoApprovalProfile[]) {
    const label = String((profile as { customer_code?: string }).customer_code || profile.id.slice(0, 8));
    const submittedAt = latest.get(profile.id)?.created_at ?? null;
    // Screening writes records, so it only runs for someone who passes every other rule.
    const assumed: CustomerFacts = { submittedAt, sanctions: { outcome: "clear" }, pep: { outcome: "clear" }, listsReady: true };
    let hold = customerHoldReason(profile, assumed, window, today);
    if (!hold) {
      try {
        const view = await ensureCustomerCompliance(db, profile.id, ACTOR_ID, { run: true });
        hold = customerHoldReason(profile, {
          submittedAt, listsReady: view.listsReady.dfat && view.listsReady.pep,
          sanctions: view.sanctionsInternal ? { outcome: view.sanctionsInternal.outcome, decision: view.sanctionsInternal.decision } : null,
          pep: view.pepInternal ? { outcome: view.pepInternal.outcome, decision: view.pepInternal.decision } : null,
        }, window, today);
      } catch { hold = "screening could not run"; }
    }
    if (hold) { summary.held.push({ item: `customer ${label}`, reason: hold }); continue; }

    // Only a row that is still pending and unflagged changes; a second instance gets no row back.
    const { data: changed, error: updateError } = await db.from("profiles")
      .update({ kyc_status: "approved", kyc_verified_at: new Date().toISOString() })
      .eq("id", profile.id).eq("kyc_status", "pending").is("compliance_customer_flag_reason", null).select("id");
    if (updateError) { summary.held.push({ item: `customer ${label}`, reason: "approval could not be saved" }); continue; }
    if (!changed?.length) continue;
    summary.approvedCustomers.push(label);
    await audit(db, "KYC_APPROVED", "profile", profile.id, { kyc_status: "approved", auto_approval: window.id, rule: "documents submitted; DFAT sanctions and PEP checks clear; no PEP declared" });
    const name = [profile.first_name, profile.last_name].filter(Boolean).join(" ");
    await notifyAdmins([
      "🤖 <b>New customer approved automatically</b>",
      "",
      `👤 ${escapeHtml(name || label)} · ${escapeHtml(label)}`,
      `🪪 ${escapeHtml(String(latest.get(profile.id)?.document_type || "document"))} · ${escapeHtml(String((profile as { country?: string }).country || ""))}`,
      "Sanctions and PEP checks were clear. Look at the documents before paying out to this customer.",
    ].join("\n"));
  }
}

// ── Transfer requests ──────────────────────────────────────────────────────────

async function liveFacts(db: Db, ids: string[]) {
  const [payments, refunds, members, commands] = await Promise.all([
    db.from("exchange_request_payments").select("request_id").in("request_id", ids),
    db.from("exchange_request_refunds").select("request_id").in("request_id", ids),
    db.from("exchange_request_match_members").select("request_id,match_id").in("request_id", ids),
    db.from("exchange_request_commands").select("request_id,command_key").in("request_id", ids),
  ]);
  for (const result of [payments, refunds, members, commands]) if (result.error) throw result.error;
  const matchIds = [...new Set((members.data ?? []).map(row => String(row.match_id)))];
  const matches = matchIds.length ? await db.from("exchange_request_matches").select("id,status").in("id", matchIds) : { data: [], error: null };
  if (matches.error) throw matches.error;
  const released = new Set((matches.data ?? []).filter(match => match.status === "released").map(match => String(match.id)));
  return {
    paid: new Set((payments.data ?? []).map(row => String(row.request_id))),
    refunded: new Set((refunds.data ?? []).map(row => String(row.request_id))),
    matched: new Set((members.data ?? []).filter(row => !released.has(String(row.match_id))).map(row => String(row.request_id))),
    handled: new Set((commands.data ?? []).filter(row => row.command_key === commandKey(String(row.request_id))).map(row => String(row.request_id))),
  };
}

async function approveRequests(db: Db, window: AutoApprovalWindow, summary: AutoApprovalSummary) {
  const { data, error } = await db.from("exchange_requests").select(REQUEST_COLUMNS)
    .eq("status", "submitted").is("payment_approved_at", null).gte("created_at", window.submittedAfter)
    .order("created_at", { ascending: true }).limit(50);
  if (error) throw error;
  const requests = (data ?? []) as RequestRow[];
  if (!requests.length) return;
  const ids = requests.map(request => request.id);
  const [facts, profiles] = await Promise.all([
    liveFacts(db, ids),
    db.from("profiles").select("id,kyc_status,compliance_customer_flagged,compliance_customer_flag_reason").in("id", [...new Set(requests.map(request => request.user_id))]),
  ]);
  if (profiles.error) throw profiles.error;
  const customers = new Map((profiles.data ?? []).map(profile => [String(profile.id), profile]));

  for (const request of requests) {
    let hold = requestHoldReason(request, {
      customer: customers.get(request.user_id) ?? null, hasPayments: facts.paid.has(request.id), hasRefund: facts.refunded.has(request.id),
      inLiveMatch: facts.matched.has(request.id), alreadyAutoApproved: facts.handled.has(request.id),
    }, window);
    // The same AML/CTF gate as the admin's Approve button: sanctions, PEP and category C.
    if (!hold) {
      try { hold = await complianceGateError(db, request.id, ACTOR_ID); }
      catch { hold = "compliance status could not be verified"; }
    }
    if (hold) { summary.held.push({ item: request.reference_code, reason: hold }); continue; }

    const key = commandKey(request.id);
    const { error: approveError } = await db.rpc("transition_exchange_request", {
      p_actor_id: ACTOR_ID, p_request_id: request.id, p_expected_version: request.version, p_command_key: key,
      p_action: "await_funds", p_payload: { transfer_method: "free", send_email: false },
    });
    if (approveError) { summary.held.push({ item: request.reference_code, reason: `not approved: ${approveError.message}` }); continue; }

    // A second instance replays the same command: only the first one announces it.
    const seen = await db.from("audit_logs").select("id", { count: "exact", head: true }).eq("action", "REQUEST_AUTO_APPROVED").eq("target_id", request.id);
    if (!seen.error && (seen.count ?? 0) > 0) continue;
    await audit(db, "REQUEST_AUTO_APPROVED", "exchange_requests", request.id, {
      auto_approval: window.id, command_key: key, rule: `Buy AUD up to ${window.buyAudMaxAud} AUD; compliance clear; customer verified`,
      amount_aud: request.quote?.raw_amount_aud ?? null,
    });
    summary.approvedRequests.push(request.reference_code);
    await Promise.all([dispatchCustomerTelegramSafely(request.id), dispatchCustomerPushSafely(request.id)]);
    const quote = request.quote ?? {};
    const sender = (quote.sender_snapshot ?? {}) as { name?: string };
    const recipient = (quote.recipient_snapshot ?? {}) as Record<string, unknown>;
    const recipientName = [recipient.full_name, recipient.account_name, recipient.label].find(value => typeof value === "string" && value.trim());
    const link = adminLink(transactionRequestHref(request.id));
    await notifyAdmins([
      `🤖 <b>Approved automatically ${escapeHtml(request.reference_code)}</b>`,
      "",
      `👤 Customer: ${escapeHtml(sender.name || "Unknown")}`,
      `💰 Customer pays: ${amount(quote.funding_total, quote.funding_currency)}`,
      `🎯 Recipient receives: ${amount(quote.recipient_amount, quote.recipient_currency)}`,
      `👥 Recipient: ${escapeHtml(typeof recipientName === "string" ? recipientName : "—")}`,
      "The customer can now see our account and pay. Verify the payment and pay the recipient as usual.",
      ...(link ? ["", `<a href="${escapeHtml(link)}">Open in admin</a>`] : []),
    ].join("\n"), process.env.TELEGRAM_REQUESTS_CHAT_ID || undefined);
  }
}

export async function runAutoApprovalSweep(now: Date = new Date()): Promise<AutoApprovalSummary | null> {
  const window = activeAutoApprovalWindow(now);
  if (!window) return null;
  const db = database();
  const summary: AutoApprovalSummary = { window: window.id, approvedRequests: [], approvedCustomers: [], held: [] };
  if (!(await actorReady(db))) {
    console.error("[AutoApproval] The approving admin account is not available; nothing was approved.");
    return summary;
  }
  await approveCustomers(db, window, summary);
  await approveRequests(db, window, summary);
  if (summary.approvedRequests.length || summary.approvedCustomers.length || summary.held.length) {
    console.log("[AutoApproval]", JSON.stringify(summary));
  }
  return summary;
}

// One sweep at a time per server instance. A submission asks for another sweep when one is
// already running, so a request that arrived mid-sweep is still looked at straight away.
let running: Promise<AutoApprovalSummary | null> | null = null;
let again = false;
let lastStarted = 0;
const QUIET_MS = 30_000;

/** Safe to call from anywhere: outside a window it returns at once without touching the database. */
export function triggerAutoApproval(options: { force?: boolean } = {}): Promise<AutoApprovalSummary | null> {
  if (!activeAutoApprovalWindow()) return Promise.resolve(null);
  if (running) {
    if (options.force) again = true;
    return running;
  }
  if (!options.force && Date.now() - lastStarted < QUIET_MS) return Promise.resolve(null);
  lastStarted = Date.now();
  running = runAutoApprovalSweep()
    .catch(error => { console.error("[AutoApproval] Sweep failed", error instanceof Error ? error.message : "unknown error"); return null; })
    .finally(() => {
      running = null;
      if (again) { again = false; void triggerAutoApproval({ force: true }); }
    });
  return running;
}
