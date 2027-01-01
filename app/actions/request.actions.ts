"use server";

import { createClient, type User } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { after } from "next/server";
import { revalidateTag } from "next/cache";
import { buildChangeLines, changedProtectedKeys, createPendingBankChange, notifyAdminsOfBankChange, pickProtected, verifyAdminPassword } from "@/lib/admin-security/bank-change";
import { newRequestTelegramMessage, sendTelegramAdminMessage } from "@/lib/notifications/telegram";
import { customerTelegramConfig, dispatchCustomerTelegramSafely } from "@/lib/notifications/customer-telegram";
import { dispatchCustomerPushSafely } from "@/lib/notifications/customer-push";
import { createSupabaseServerActionClient } from "@/lib/supabase-server";
import { requireAdmin } from "@/app/actions/admin.actions";
import { activeSpecial, beatsOwnRate } from "@/lib/special-rate";
import { applyPromoCode, checkPromoEligibility, toPromoCodeData, calcLoyaltyDiscount, FINANCE_CONFIG_DEFAULTS, toCompanyTradeType, type PromoCodeData } from "@/lib/pricing";
import { calculateQuoteMoney } from "@/lib/requests/quote-money";
import { TRAVEL_INSTITUTION_ID } from "@/lib/service-fees";
import { readServiceKind } from "@/lib/requests/service-kind";
import { DEFAULT_REQUEST_SETTINGS, isMoney, isUuid, messageInputError, mutationInputError, normalizeRequestRoutes, publicRequestSettings, quoteInputError, routeAmountIssue, routeIssueMessage, settingsInputError, withRouteMaximum } from "@/lib/requests/validation";
import type { ActionResult, CompletionEmailState, CustomerPaymentLeg, ExchangeRequest, FundingBankDetails, RequestMatchContext, RequestMatchLeg, RequestMatchOption, RequestMatchParty, RequestMatchView, PublicRequestSettings, QuoteInput, QuoteSnapshot, RequestDelivery, RequestDetail, RequestMessageInput, RequestMessageResult, RequestMutationInput, RequestQuote, RequestReceipt, RequestSettings, SettingsRecord } from "@/lib/requests/types";
import { inspectReceiptUpload, MAX_REQUEST_RECEIPT_BYTES, REQUEST_RECEIPTS_BUCKET } from "@/lib/requests/receipt-upload";
import { validatedNotificationSettings } from "@/lib/requests/notification-config";
import { createNotificationDatabase, createRequestEmailSender, notificationRuntimeSettings, notificationWorkerFailureDiagnostic, sendRequestNotifications } from "@/lib/requests/notifications";
import { isInstitutionPaymentLink, paymentInstitution } from "@/lib/payments/institutions";
import { decryptPaymentAccountAccess, encryptPaymentAccountAccess, validatePaymentAccountAccess, type PaymentAccountAccess } from "@/lib/payments/account-access";
import { requestMatchesSearch, requestNeedsAttention, type ActivityFilter, type RequestPage } from "@/lib/dashboard/activity";
import { cleanSearchTerm, DASHBOARD_PAGE_SIZE, ilikeAny, requestedPage } from "@/lib/dashboard/paging";
import { isRequestConflict, REQUEST_CONFLICT_MESSAGE } from "@/lib/requests/conflicts";
import { COMPLIANCE_GATED_COMMANDS, complianceGateError } from "@/lib/compliance/request-compliance";
import { triggerAutoApproval } from "@/lib/requests/auto-approval-run";
import { complianceDb, isComplianceUnavailable } from "@/lib/compliance/screening";
import { customerRequest, FINISHED_REQUEST_STATUSES, readOverviewRequests } from "@/lib/dashboard/overview-read";
import { computeMatchLegs, isPrefunded, matchIneligibility, matchSide, matchWaitMinutesLeft, mergedLeg, recipientAccountForMatch, recipientRemaining, sameAccountGroups, suggestMatches, type MatchLeg, type MatchLimit } from "@/lib/requests/matching";
import { receiptsMissing, stillPaying, withMissingReceipts } from "@/lib/requests/match-receipts";
import { requestTradeSides, tradeAmountMismatch } from "@/lib/trade-amount-check";

const REQUEST_DELIVERY_COLUMNS = "id,event_id,request_id,audience,recipient_email,locale,status,attempts,last_error,created_at,first_attempt_at,lease_expires_at,provider_id";

function database() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Request service is not configured.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function customer(): Promise<User> {
  const client = await createSupabaseServerActionClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) throw new Error("Please sign in to continue.");
  return data.user;
}
function failure(error: unknown): string {
  if (error instanceof Error) return error.message;
  const value = error as { code?: string; message?: string } | null;
  if (value?.code === "42P01" || value?.code === "PGRST202" || value?.code === "PGRST205") return "The online request service has not been configured yet. Please contact support.";
  if (value?.code === "42501") return "You do not have permission to perform this request action.";
  if (value?.code === "23505") return "This reference or operation has already been recorded. Refresh to see the current request.";
  if (["P0001", "22023"].includes(value?.code || "") && value?.message) return value.message;
  return "The request could not be processed. Please refresh and try again.";
}
async function result<T>(operation: () => Promise<T>): Promise<ActionResult<T>> {
  try { return { data: await operation() }; }
  catch (error) {
    // Check before Error.message handling: PostgrestError is also an Error.
    // Return a terminal result; never rerun a command with a stale version.
    if (isRequestConflict(error)) return { error: REQUEST_CONFLICT_MESSAGE, code: "REQUEST_CONFLICT", retryable: false };
    return { error: failure(error) };
  }
}
/** Runs through Next's after() once the committed change has been returned.
 * The click still triggers delivery immediately, without waiting for a scheduler;
 * mail failures leave the durable outbox available for an idempotent retry. */
async function sendApprovedEmails(requestId: string, deliveryId?: string) {
  try {
    const settings = notificationRuntimeSettings();
    await sendRequestNotifications({ db: createNotificationDatabase(), send: createRequestEmailSender(settings.apiKey), ...settings, serviceKind: await readServiceKind(database(), requestId), requestId, ...(deliveryId ? { deliveryId } : {}) });
  } catch (error) {
    // Log only explicit operation/code/status fields, never the error or cause.
    console.error(notificationWorkerFailureDiagnostic(error));
  }
}
async function settingsRecord(validate = true): Promise<SettingsRecord> {
  const { data, error } = await database().from("exchange_request_settings").select("version, settings").eq("id", true).single();
  if (error) throw error;
  if (!data) throw new Error("Request settings are unavailable.");
  const settings = { ...DEFAULT_REQUEST_SETTINGS, ...data.settings } as RequestSettings;
  // Settings saved before per-route switches existed keep both routes on with the old single maximum.
  settings.routes = normalizeRequestRoutes(data.settings?.routes, settings.max_amount_aud);
  // Discard retired recipient settings even before the data migration is applied.
  Reflect.deleteProperty(settings, "management_emails");
  const validation = settingsInputError(settings);
  if (validate && validation) throw new Error("Request service settings need administrator review.");
  return { version: data.version, settings };
}

export async function getRequestPolicy(): Promise<ActionResult<PublicRequestSettings>> {
  return result(async () => publicRequestSettings((await settingsRecord()).settings));
}

export async function createRequestQuote(input: QuoteInput): Promise<ActionResult<RequestQuote>> {
  return result(async () => {
    const user = await customer();
    if (!user.email || !user.email_confirmed_at) throw new Error("Verify your email address before submitting a request.");
    const policy = await settingsRecord();
    const invalid = quoteInputError(input, policy.settings);
    if (invalid) throw new Error(invalid);
    const institution = input.institutionId ? paymentInstitution(input.institutionId) : undefined;
    if (input.recipientId === "__edu_exam__" && input.institutionId && input.institutionId !== "other" && input.institutionId !== TRAVEL_INSTITUTION_ID && !institution) throw new Error("Choose a supported institution.");
    if (input.recipientId === "__edu_exam__" && !isInstitutionPaymentLink(input.paymentLink || "")) throw new Error("Enter a valid HTTPS institution payment link without a password.");
    const institutionName = institution?.companyName ?? input.institutionName?.trim();
    const db = database();
    const [profileResult, rateResult, volumeResult, recentQuotes] = await Promise.all([
      db.from("profiles").select("id,first_name,last_name,kyc_status,compliance_customer_flag_reason").eq("id", user.id).single(),
      db.from("rates_history").select("*").order("date", { ascending: false }).order("id", { ascending: false }).limit(1).single(),
      db.from("transactions").select("amount_aud").eq("user_id", user.id).eq("status", "approved"),
      db.from("exchange_request_quotes").select("id", { count: "exact", head: true }).eq("user_id", user.id).gte("created_at", new Date(Date.now() - 60_000).toISOString()),
    ]);
    for (const response of [profileResult, rateResult, volumeResult, recentQuotes]) if (response.error) throw response.error;
    if (profileResult.data?.kyc_status === "suspended" || profileResult.data?.compliance_customer_flag_reason === "[ACCOUNT_SUSPENDED]") throw new Error("Your account is suspended and cannot submit requests.");
    if (profileResult.data?.kyc_status !== "approved") throw new Error("Identity verification must be approved before submitting a request.");
    if (!rateResult.data?.market_active) throw new Error("The exchange market is paused. Please try again when service resumes.");
    if ((recentQuotes.count || 0) >= 10) throw new Error("Please wait a minute before requesting another quote.");
    const rate = rateResult.data;
    const buy = Number(rate.buy_aud), sell = Number(rate.sell_aud);
    if (!Number.isFinite(buy) || !Number.isFinite(sell) || buy <= 0 || sell <= 0) throw new Error("A valid exchange rate is currently unavailable.");
    const config = {
      discount_step_volume: Number(rate.discount_step_volume ?? FINANCE_CONFIG_DEFAULTS.DISCOUNT_STEP_VOLUME),
      discount_percent_per_step: Number(rate.discount_percent_per_step ?? FINANCE_CONFIG_DEFAULTS.DISCOUNT_PERCENT_PER_STEP),
      max_discount_percent: Number(rate.max_discount_percent ?? FINANCE_CONFIG_DEFAULTS.MAX_DISCOUNT_PERCENT),
      fee_threshold: Number(rate.fee_threshold ?? FINANCE_CONFIG_DEFAULTS.FEE_THRESHOLD),
      // Iran to Australia has its own threshold; empty means the same as Australia to Iran.
      fee_threshold_buy_aud: Number(rate.fee_threshold_buy_aud ?? rate.fee_threshold ?? FINANCE_CONFIG_DEFAULTS.FEE_THRESHOLD),
      applied_fee: Number(rate.applied_fee ?? FINANCE_CONFIG_DEFAULTS.APPLIED_FEE),
    };
    if (Object.values(config).some(value => !Number.isFinite(value) || value < 0) || config.discount_step_volume <= 0 || config.max_discount_percent > 1) throw new Error("Exchange fee configuration needs administrator review.");
    const volume = (volumeResult.data || []).reduce((total, row) => total + Number(row.amount_aud || 0), 0);
    // A refund is converted at the plain buy rate.
    let loyalty = input.serviceKind === "refund" ? 0 : calcLoyaltyDiscount(volume, Math.abs(sell - buy), config);
    let baseRate = input.txType === "buy_aud" ? sell - loyalty : buy + loyalty;
    let appliedRate = baseRate, discount = 0;
    let promo: PromoCodeData | null = null;
    let promoCode = input.promoCode?.trim().toUpperCase() || null;
    if (promoCode) {
      const lookup = await db.from("promo_codes").select("*").eq("code", promoCode).single();
      if (lookup.error || !lookup.data) throw new Error("This promotion code is not available.");
      promo = toPromoCodeData(lookup.data as Record<string, unknown>);
      const benefit = applyPromoCode(1, baseRate, input.txType, promo);
      if (!benefit.valid) throw new Error(benefit.error);
      appliedRate = benefit.effectiveRate;
      discount = benefit.discount_amount;
    }
    // A better special rate replaces the customer's own rate, and a code it beats is kept for another day.
    const special = input.serviceKind === "refund" ? null
      : input.txType === "buy_aud" ? activeSpecial("buy_aud", rate.special_sell_aud, sell) : activeSpecial("sell_aud", rate.special_buy_aud, buy);
    const usesSpecial = beatsOwnRate(input.txType, special, appliedRate);
    if (usesSpecial) { appliedRate = baseRate = special; loyalty = discount = 0; promo = promoCode = null; }
    let recipient: Record<string, unknown>;
    const education = input.recipientId === "__edu_exam__";
    if (education) {
      recipient = { label: institutionName!, institution_name: institutionName!, institution_id: institution?.id ?? (input.institutionId === "other" || input.institutionId === TRAVEL_INSTITUTION_ID ? input.institutionId : null), invoice_reference: input.invoiceReference?.trim() || null, direction: input.txType === "buy_aud" ? "aud" : "irt" };
    } else {
      const lookup = await db.from("recipients").select("id,user_id,direction,label,bank_name,bank_city,bsb,account_number,account_name,residential_address,residential_city,residential_state,residential_postcode,residential_country,recipient_email,recipient_phone,bank_type,card_number,shaba_number,irt_account_number,full_name,irt_address,irt_city,irt_state,irt_postcode,irt_country,irt_phone,updated_at").eq("id", input.recipientId).eq("user_id", user.id).is("archived_at", null).single();
      if (lookup.error || !lookup.data) throw new Error("The selected recipient is not available for your account.");
      recipient = lookup.data;
      if (recipient.direction !== (input.txType === "buy_aud" ? "aud" : "irt")) throw new Error("Choose a recipient for the correct destination currency.");
      if (recipient.direction === "aud" && (!String(recipient.account_name || "").trim() || !/^\d{6}$/.test(String(recipient.bsb || "").replaceAll("-", "")) || !/^\d{5,12}$/.test(String(recipient.account_number || "")))) throw new Error("Complete the recipient's account name, six-digit BSB and account number.");
      if (recipient.direction === "irt" && (!String(recipient.full_name || "").trim() || (recipient.bank_type === "bank_melli" ? !/^\d{5,20}$/.test(String(recipient.irt_account_number || "")) : !/^IR\d{24}$/i.test(String(recipient.shaba_number || "").replaceAll(" ", ""))))) throw new Error("Complete the recipient's name and valid Iranian account or IBAN details.");
    }
    appliedRate = Math.round(appliedRate * 1_000_000) / 1_000_000;
    const serviceKind = input.serviceKind ?? null;
    const priority = input.serviceTier === "priority" ? policy.settings.priority_fee_aud : 0;
    const currency = input.txType === "buy_aud" ? "IRT" : "AUD";
    const amountCurrency = input.amountCurrency ?? "AUD";
    const amountValue = input.amountValue ?? input.rawAmount;
    const money = calculateQuoteMoney({ amount: amountValue, currency: amountCurrency, rate: appliedRate, txType: input.txType, config, priorityFeeAud: priority, serviceKind });
    const { rawAmountAud, equivalentToman: equivalent, baseFeeAud: fee, priorityFeeAmount: priorityAmount, fundingTotal } = money;
    if (promo) {
      let customerUses = 0;
      if (promo.per_customer_limit != null) {
        const used = await db.from("exchange_requests").select("id", { count: "exact", head: true })
          .eq("user_id", user.id).filter("quote->>promo_code", "eq", promo.code).not("status", "in", "(cancelled,rejected,expired)");
        if (used.error) throw used.error;
        customerUses = used.count ?? 0;
      }
      const eligible = checkPromoEligibility(promo, { rawAmountAud, customerUses });
      if (!eligible.valid) throw new Error(eligible.error);
    }
    const routeIssue = routeAmountIssue(policy.settings.routes, input.txType, rawAmountAud);
    if (routeIssue) throw new Error(routeIssueMessage(routeIssue, input.locale));
    if (rawAmountAud > policy.settings.max_amount_aud) throw new Error("The calculated AUD amount exceeds the service limit.");
    discount = Math.round(Math.abs(baseRate - appliedRate) * rawAmountAud);
    if (!Number.isFinite(appliedRate) || appliedRate <= 0 || !Number.isSafeInteger(equivalent) || equivalent <= 0 || !Number.isFinite(fundingTotal) || fundingTotal <= 0 || fundingTotal > Number.MAX_SAFE_INTEGER / 100) throw new Error("This amount cannot be quoted. Please review the amount and fees.");
    const snapshot: QuoteSnapshot = {
      locale: input.locale, customer_request_type: input.txType, company_trade_type: toCompanyTradeType(input.txType),
      raw_amount_aud: rawAmountAud, equivalent_toman: equivalent, applied_rate: appliedRate, base_fee_aud: fee,
      priority_fee_aud: priority, priority_fee_amount: priorityAmount, funding_currency: currency, funding_total: fundingTotal,
      recipient_amount: money.recipientAmount,
      recipient_currency: input.txType === "buy_aud" ? "AUD" : "IRT", service_tier: input.serviceTier,
      source_of_funds: input.sourceOfFunds.trim(), reason_for_transfer: input.reasonForTransfer.trim(),
      recipient_id: education ? null : input.recipientId, recipient_snapshot: recipient,
      sender_snapshot: { name: [profileResult.data?.first_name, profileResult.data?.last_name].filter(Boolean).join(" "), email: user.email },
      payment_link: education ? new URL(input.paymentLink!).href : null,
      institution_name: education ? institutionName! : null,
      invoice_reference: education ? input.invoiceReference?.trim() || null : null,
      promo_code: promoCode, promo_snapshot: promo ? { ...promo } : null, discount_amount: discount,
      loyalty_discount: Math.round(loyalty * rawAmountAud), policy_version: policy.version,
      policy_snapshot: publicRequestSettings(policy.settings), rate_id: String(rate.id),
      locked_amount_currency: amountCurrency, locked_amount_value: amountValue,
      rounding_adjustment_toman: money.roundingAdjustmentToman,
      base_rate: input.txType === "buy_aud" ? sell : buy, loyalty_rate_discount: loyalty,
      promo_rate_discount: Math.abs(baseRate - appliedRate),
      ...(usesSpecial ? { special_rate: special } : {}),
      ...(serviceKind ? { service_kind: serviceKind } : {}),
    };
    const inserted = await db.from("exchange_request_quotes").insert({ user_id: user.id, snapshot, expires_at: new Date(Date.now() + policy.settings.quote_minutes * 60_000).toISOString() }).select("id,user_id,snapshot,expires_at,created_at").single();
    if (inserted.error) throw inserted.error;
    return inserted.data as RequestQuote;
  });
}

export async function submitExchangeRequest(input: { quoteId: string; commandKey: string; paymentAccount?: PaymentAccountAccess }): Promise<ActionResult<ExchangeRequest>> {
  return result(async () => {
    const user = await customer();
    if (!input || !isUuid(input.quoteId) || !isUuid(input.commandKey)) throw new Error("Invalid quote. Please request a new quote.");
    const account = validatePaymentAccountAccess(input.paymentAccount);
    const args = { p_actor_id: user.id, p_quote_id: input.quoteId, p_idempotency_key: input.commandKey };
    const db = database();
    // A retried key returns the existing request; only a first submission alerts the team.
    const previous = await db.from("exchange_requests").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("idempotency_key", input.commandKey);
    if (previous.error) throw previous.error;
    const { data, error } = account
      ? await db.rpc("submit_exchange_request_with_payment_access", { ...args, p_encrypted_account: encryptPaymentAccountAccess(account, user.id, input.quoteId) })
      : await db.rpc("submit_exchange_request", args);
    if (error) throw error;
    const request = data as ExchangeRequest;
    if (!previous.count) after(async () => {
      try { await sendTelegramAdminMessage(newRequestTelegramMessage(request), process.env.TELEGRAM_REQUESTS_CHAT_ID || undefined); }
      catch { console.error("[submitExchangeRequest] Telegram notification unavailable"); }
      // Inside an auto-approval window the new request is looked at straight away.
      await triggerAutoApproval({ force: true });
    });
    return customerRequest(request);
  });
}
/** Newest staff message across the signed-in customer's requests, for the dashboard chime. */
export async function getMyLatestAdminMessage(): Promise<ActionResult<{ id: string; requestId: string; createdAt: string } | null>> {
  return result(async () => {
    const user = await customer();
    const { data, error } = await database().from("exchange_request_messages").select("id,request_id,created_at,exchange_requests!inner(user_id)")
      .eq("sender_role", "admin").eq("exchange_requests.user_id", user.id).order("created_at", { ascending: false }).limit(1);
    if (error) throw error;
    const row = data?.[0];
    return row ? { id: String(row.id), requestId: String(row.request_id), createdAt: String(row.created_at) } : null;
  });
}
export async function getAdminPaymentAccount(requestId: string): Promise<ActionResult<PaymentAccountAccess | null>> {
  return result(async () => {
    await requireAdmin();
    if (!isUuid(requestId)) throw new Error("Request not found.");
    const db = database();
    const request = await db.from("exchange_requests").select("funding_status").eq("id", requestId).single();
    if (request.error) throw request.error;
    if (request.data?.funding_status !== "confirmed") throw new Error("Payment account details are available after customer funds are confirmed.");
    const { data, error } = await db.rpc("read_funded_request_payment_access", { p_request_id: requestId });
    if (error) throw error;
    const row = data?.[0];
    return row ? decryptPaymentAccountAccess(row.encrypted_account, row.user_id, row.quote_id) : null;
  });
}
export async function listMyRequests(): Promise<ActionResult<ExchangeRequest[]>> {
  return result(async () => {
    const user = await customer();
    after(() => triggerAutoApproval());
    const { data, error } = await database().from("exchange_requests").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(100);
    if (error) throw error;
    return withMissingReceipts(database(), (data as ExchangeRequest[]).map(customerRequest));
  });
}
export async function listMyOverviewRequests(): Promise<ActionResult<ExchangeRequest[]>> {
  return result(async () => {
    const user = await customer();
    after(() => triggerAutoApproval());
    return readOverviewRequests(database(), user.id);
  });
}
const REQUEST_SEARCH_COLUMNS = ["reference_code", "quote->recipient_snapshot->>full_name", "quote->recipient_snapshot->>account_name", "quote->recipient_snapshot->>label", "quote->>institution_name"];
/** One page of the Transactions list: open requests (few, ranked in memory) first, then finished ones paged in SQL. */
export async function listMyRequestPage(input: { filter?: ActivityFilter; search?: string; page?: number }): Promise<ActionResult<RequestPage>> {
  return result(async () => {
    const user = await customer();
    const filter: ActivityFilter = ["active", "attention", "completed"].includes(input?.filter as string) ? input.filter as ActivityFilter : "all";
    const term = cleanSearchTerm(input?.search), db = database();
    const finished = (head: boolean) => {
      let query = db.from("exchange_requests").select("*", head ? { count: "exact", head: true } : undefined).eq("user_id", user.id);
      query = filter === "completed" ? query.eq("status", "completed") : query.in("status", FINISHED_REQUEST_STATUSES);
      return term ? query.or(ilikeAny(REQUEST_SEARCH_COLUMNS, term)) : query;
    };
    const withFinished = filter === "all" || filter === "completed";
    const [openResult, allResult, completedResult, finishedCount] = await Promise.all([
      db.from("exchange_requests").select("*").eq("user_id", user.id).not("status", "in", `(${FINISHED_REQUEST_STATUSES.join(",")})`).order("created_at", { ascending: false }).limit(100),
      db.from("exchange_requests").select("id", { count: "exact", head: true }).eq("user_id", user.id),
      db.from("exchange_requests").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("status", "completed"),
      withFinished ? finished(true) : null,
    ]);
    for (const response of [openResult, allResult, completedResult, finishedCount]) if (response?.error) throw response.error;
    const open = await withMissingReceipts(db, (openResult.data as ExchangeRequest[]).map(customerRequest)), attention = open.filter(requestNeedsAttention);
    const counts = { all: allResult.count ?? 0, active: open.length, attention: attention.length, completed: completedResult.count ?? 0 };
    const ranked = (filter === "attention" ? attention : filter === "completed" ? [] : [...attention, ...open.filter(request => !requestNeedsAttention(request))])
      .filter(request => requestMatchesSearch(request, term));
    const total = ranked.length + (finishedCount?.count ?? 0);
    const page = Math.min(requestedPage(input?.page), Math.max(1, Math.ceil(total / DASHBOARD_PAGE_SIZE))), start = (page - 1) * DASHBOARD_PAGE_SIZE;
    const items = ranked.slice(start, start + DASHBOARD_PAGE_SIZE);
    if (withFinished && items.length < DASHBOARD_PAGE_SIZE && total > ranked.length) {
      const offset = Math.max(0, start - ranked.length);
      const rows = await finished(false).order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + DASHBOARD_PAGE_SIZE - items.length - 1);
      if (rows.error) throw rows.error;
      items.push(...(rows.data as ExchangeRequest[]).map(customerRequest));
    }
    return { items, total, page, counts };
  });
}
async function readDetail(id: string, userId?: string): Promise<RequestDetail> {
  if (!isUuid(id)) throw new Error("Request not found.");
  const db = database();
  let query = db.from("exchange_requests").select("*").eq("id", id);
  if (userId) query = query.eq("user_id", userId);
  const requestRead = query.single();
  const eventQuery = userId
    ? db.from("exchange_request_events").select("id,request_id,sequence,event_type,status,public_message,actor_id,created_at")
      .eq("request_id", id).eq("customer_visible", true).order("sequence", { ascending: true })
    : db.from("exchange_request_events").select("id,request_id,sequence,event_type,status,public_message,actor_id,created_at,internal_message,send_email")
      .eq("request_id", id).order("sequence", { ascending: true });
  // Keep admin-only data out of customer queries. For a customer these reads wait for the
  // ownership check above; an admin is already authorised, so the request row joins the same wave.
  const readRelated = () => Promise.all([
    eventQuery,
    db.from("exchange_request_receipts").select("id,request_id,original_name,content_type,size_bytes,sha256,uploaded_by,created_at").eq("request_id", id).order("created_at", { ascending: false }),
    db.from("exchange_request_messages").select("id,request_id,event_id,event_sequence,sender_id,sender_role,body,send_email,created_at").eq("request_id", id).order("event_sequence", { ascending: true }),
    userId ? null : db.from("exchange_request_notification_deliveries").select(REQUEST_DELIVERY_COLUMNS).eq("request_id", id).order("created_at", { ascending: false }).limit(100),
    userId ? null : db.from("exchange_request_current_payments").select("id,request_id,payment_reference,amount,currency,account_id,created_at,original_amount,corrected_at,excluded").eq("request_id", id).order("created_at", { ascending: false }),
    userId || !customerTelegramConfig() ? null : db.from("customer_telegram_deliveries").select("id,event_id,event_type,status,attempts,last_error,created_at,sent_at,lease_expires_at").eq("request_id", id).order("created_at", { ascending: false }).limit(100),
  ]);
  // The mobile number is a convenience for the admin: without it the page still opens.
  const readWithPhone = async () => {
    const row = await requestRead;
    if (!row.data) return { row, phone: null };
    const contact = await db.from("profiles").select("mobile_number").eq("id", row.data.user_id).maybeSingle();
    return { row, phone: contact.error ? null : (contact.data?.mobile_number as string | null | undefined) ?? null };
  };
  let request: Awaited<typeof requestRead>;
  let related: Awaited<ReturnType<typeof readRelated>>;
  let phone: string | null = null;
  if (userId) {
    request = await requestRead;
    if (request.error || !request.data) throw new Error("Request not found.");
    related = await readRelated();
  } else {
    const [read, others] = await Promise.all([readWithPhone(), readRelated()]);
    request = read.row; phone = read.phone; related = others;
  }
  if (request.error || !request.data) throw new Error("Request not found.");
  const [events, receipts, messages, deliveries, payments, telegram] = related;
  if (events.error) throw events.error;
  if (receipts.error) throw receipts.error;
  if (messages.error) throw messages.error;
  const detail: RequestDetail = { request: userId ? customerRequest(request.data as ExchangeRequest) : request.data as ExchangeRequest, events: events.data || [], receipts: receipts.data as RequestReceipt[], messages: messages.data || [] };
  if (userId) {
    Object.assign(detail, await customerPaymentLegs(db, request.data as ExchangeRequest));
    if (receiptsMissing(detail.paymentLegs)) detail.request = stillPaying(detail.request);
  }
  if (!userId) detail.customerPhone = phone;
  if (deliveries && payments) {
    if (deliveries.error) throw deliveries.error;
    if (payments.error) throw payments.error;
    detail.deliveries = deliveries.data as RequestDetail["deliveries"];
    detail.payments = (payments.data || []) as RequestDetail["payments"];
    if (telegram) {
      detail.telegramUnavailable = !!telegram.error;
      detail.telegramDeliveries = telegram.error ? [] : (telegram.data || []).map(delivery => ({ ...delivery,
        status: delivery.status === "sending" && delivery.lease_expires_at && Date.parse(delivery.lease_expires_at) < Date.now() ? "uncertain" : delivery.status,
      })) as RequestDetail["telegramDeliveries"];
    }
  }
  return detail;
}
export async function getMyRequest(id: string): Promise<ActionResult<RequestDetail>> {
  return result(async () => readDetail(id, (await customer()).id));
}
async function mutate(input: RequestMutationInput, admin: boolean): Promise<ExchangeRequest> {
  const actor = admin ? await requireAdmin() : await customer();
  const invalid = mutationInputError(input, admin);
  if (invalid) throw new Error(invalid);
  // AML/CTF program: sanctions + PEP screening must be recorded and clear (and category C
  // approved) before a request is approved or money moves. Skipped only until the compliance
  // migration has been applied; any other failure to verify blocks the command.
  if (admin && (COMPLIANCE_GATED_COMMANDS as readonly string[]).includes(input.action)) {
    let blocked: string | null = null;
    try { blocked = await complianceGateError(complianceDb(), input.requestId, actor.id); }
    catch (error) { if (!isComplianceUnavailable(error)) throw new Error("Compliance status could not be verified. Please try again."); }
    if (blocked) throw new Error(blocked);
  }
  const db = database();
  let accountingDate: string | undefined;
  if (["complete", "reconcile_complete", "confirm_funds", "correct_funds", "finalize_funds", "resume_funded_request", "confirm_refund"].includes(input.action)) {
    // The server-added date is part of the SQL command fingerprint. Keep the
    // original date on a retry across midnight, while the RPC still validates
    // the actor, version, action and every caller-supplied payload field.
    const prior = await db.from("exchange_request_commands").select("accounting_date_jalali")
      .eq("request_id", input.requestId).eq("command_key", input.commandKey).eq("actor_id", actor.id).maybeSingle();
    if (prior.error) throw prior.error;
    const recordedDate = prior.data?.accounting_date_jalali;
    if (recordedDate != null) {
      if (typeof recordedDate !== "string" || !/^\d{4}\/\d{2}\/\d{2}$/.test(recordedDate)) throw new Error("The saved accounting date needs administrator review.");
      accountingDate = recordedDate;
    } else {
      // The business day is Sydney's: the database dates the same rows in Sydney time (migration 80).
      const parts = new Intl.DateTimeFormat("en-US-u-ca-persian", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Australia/Sydney" }).formatToParts(new Date());
      accountingDate = ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("/");
    }
  }
  // Whitelist fields rather than forwarding arbitrary client JSON to privileged SQL.
  const supplied = input.payload || {};
  // A matched request records its money through the direct settlement functions only,
  // so the transit accounts and the transfers to our own accounts always balance.
  const direct = admin && supplied.direct_settlement === true;
  if (admin && ["confirm_funds", "correct_funds", "finalize_funds", "complete", "reconcile_complete"].includes(input.action)) {
    const membership = await activeMatchMembership(db, input.requestId);
    if (membership && !direct) throw new Error("This request is in a direct settlement. Use the direct settlement form on this page.");
    if (!membership && direct) throw new Error("This request is not in an active direct settlement. Refresh the page.");
    if (direct && input.action === "finalize_funds" && !membership?.paying) throw new Error("This customer's payment is already confirmed.");
    if (direct && input.action === "finalize_funds" && !membership?.paying?.anchorFunded) throw new Error("Verify the Toman payment of the matched request first.");
  }
  // The functions before migration 81 would ignore edited amounts and record the agreed ones.
  if (direct && (supplied.leg_amounts || supplied.final_recipient_amount !== undefined) && !(await matchAmountsEditable(db))) throw new Error(MATCH_AMOUNTS_MISSING);
  // Admins no longer type bank references. Derive one from the command key so a
  // retry of the same command sends an identical, idempotent payload.
  const generatedReference = `AUTO-${input.commandKey.slice(0, 13).toUpperCase()}`;
  const payload = Object.fromEntries(Object.entries({
    message: supplied.message?.trim(),
    payment_reference: supplied.payment_reference?.trim() || (admin && input.action === "confirm_funds" ? generatedReference : undefined),
    received_amount: supplied.received_amount, received_currency: supplied.received_currency,
    ...(admin && ["confirm_funds", "finalize_funds"].includes(input.action) ? { accounting_rate: supplied.accounting_rate, accounting_fee_aud: supplied.accounting_fee_aud } : {}),
    ...(admin && input.action === "finalize_funds" ? { final_funding_total: supplied.final_funding_total, final_recipient_amount: supplied.final_recipient_amount } : {}),
    ...(admin && input.action === "correct_funds" ? { payment_corrections: supplied.payment_corrections?.map(({ payment_id, amount }) => ({ payment_id, amount })) } : {}),
    settlement_reference: supplied.settlement_reference?.trim() || (admin && ["complete", "reconcile_complete"].includes(input.action) ? generatedReference : undefined),
    payer_account_id: supplied.payer_account_id,
    receiver_account_id: supplied.receiver_account_id, transfer_method: supplied.transfer_method || "free",
    refund_reference: supplied.refund_reference?.trim(), refund_kind: supplied.refund_kind,
    honour_quote: supplied.honour_quote,
    ...(direct && input.action === "finalize_funds" ? { own_account_id: supplied.own_account_id, leg_amounts: supplied.leg_amounts?.map(({ id, amount }) => ({ id, amount })) } : {}),
    ...(direct && ["complete", "reconcile_complete"].includes(input.action) ? { shortfall_account_id: supplied.shortfall_account_id, final_recipient_amount: supplied.final_recipient_amount } : {}),
    ...(admin ? { send_email: input.sendEmail } : {}),
    ...(accountingDate ? { date_jalali: accountingDate } : {}),
  }).filter(([, value]) => value !== undefined));
  const args = {
    p_actor_id: actor.id, p_request_id: input.requestId, p_expected_version: input.expectedVersion,
    p_command_key: input.commandKey, p_payload: payload,
  };
  // A mistyped deposit (one digit too many or too few) would go straight into the ledger and the profit.
  if (admin && input.action === "finalize_funds" && !direct) {
    const current = await db.from("exchange_requests").select("quote").eq("id", input.requestId).single();
    if (current.error || !current.data) throw new Error("The request could not be loaded. Refresh the page.");
    const quote = current.data.quote as ExchangeRequest["quote"] | null;
    const sides = quote && requestTradeSides({ amount: Number(payload.final_funding_total ?? quote.funding_total), currency: quote.funding_currency },
      { amount: Number(payload.final_recipient_amount ?? quote.recipient_amount), currency: quote.recipient_currency });
    const mismatch = sides && tradeAmountMismatch({ ...sides, rate: Number(payload.accounting_rate), feeAUD: Number(payload.accounting_fee_aud) });
    if (mismatch) throw new Error(`The Toman amount does not fit the AUD amount and rate. It should be about ${mismatch.expectedToman.toLocaleString("en-US")} Toman. Nothing was saved.`);
  }
  // The money never reaches our bank, so the two checks are kept on record before it counts as paid.
  if (direct && input.action === "finalize_funds") {
    const { error: auditError } = await db.from("audit_logs").insert([{ actor_id: actor.id, actor_email: actor.email ?? "", action: "DIRECT_SETTLEMENT_PAYMENT_CHECKED",
      target_type: "exchange_request", target_id: input.requestId, new_value: { payer_name_checked: true, arrival_confirmed: true, command_key: input.commandKey } }]);
    if (auditError) throw new Error("Your checks could not be recorded, so nothing was saved. Please try again.");
  }
  // A dedicated RPC commits the payment and accounting terms together. If its
  // migration is missing, fail before recording funds rather than ignoring fees.
  const { data, error } = direct && input.action === "finalize_funds" ? await db.rpc("finalize_matched_request_funds", args)
    : direct ? await db.rpc("complete_matched_request", { ...args, p_action: input.action })
    : admin && input.action === "confirm_funds"
    ? await db.rpc("confirm_exchange_request_funds", args)
    : admin && input.action === "finalize_funds" ? await db.rpc("finalize_exchange_request_funds", args)
    : admin && input.action === "correct_funds" ? await db.rpc("correct_exchange_request_funds", args)
    : admin && input.action === "reopen" ? await db.rpc("reopen_exchange_request", args)
    : admin && input.action === "undo_approval" ? await db.rpc("undo_exchange_request_approval", args)
    : await db.rpc("transition_exchange_request", { ...args, p_action: input.action });
  if (admin && input.action === "reopen" && error?.code === "PGRST202") {
    throw new Error("The request was not reopened. The database update for reopening requests has not been installed yet.");
  }
  if (admin && input.action === "undo_approval" && error?.code === "PGRST202") {
    throw new Error("The approval was not undone. Install migration 20261226_82_undo_request_approval first.");
  }
  if (admin && input.action === "finalize_funds" && ["PGRST202", "42703", "42P01", "42883"].includes(error?.code || "")) {
    // Missing prerequisites roll back the whole RPC; never suggest retrying a
    // deposit as a workaround, and never include customer data in diagnostics.
    console.error("Final amount confirmation schema incomplete", { code: error?.code });
    throw new Error("No changes were saved. The final payment database update is incomplete. Apply migration 20261009_56_repair_final_amount_confirmation, then try again.");
  }
  if (admin && input.action === "correct_funds" && error?.code === "PGRST202") {
    throw new Error("The deposit correction was not saved. Apply migration 20261009_54_correct_recorded_request_funds before correcting deposits.");
  }
  if (admin && input.action === "confirm_funds" && error?.code === "PGRST202") {
    throw new Error("Funds were not recorded by this attempt. The atomic funding function is missing from the database API. Apply migration 20261009_52_atomic_request_accounting_terms and reload the API schema before confirming funds.");
  }
  if (error) throw error;
  if (admin) after(() => dispatchCustomerTelegramSafely(input.requestId));
  if (admin) after(() => dispatchCustomerPushSafely(input.requestId));
  if (admin && input.sendEmail === true) after(() => sendApprovedEmails(input.requestId));
  return admin ? data as ExchangeRequest : customerRequest(data as ExchangeRequest);
}
export async function mutateMyRequest(input: RequestMutationInput): Promise<ActionResult<ExchangeRequest>> {
  return result(() => mutate(input, false));
}
export async function listAdminRequests(): Promise<ActionResult<ExchangeRequest[]>> {
  return result(async () => {
    await requireAdmin();
    const db = database();
    // Without a scheduler, expiry and overdue checks run when staff open the queue.
    // Best effort: the sweep is idempotent and must never block the list.
    const sweep = await db.rpc("sweep_exchange_request_deadlines").then(response => response.error, () => true);
    if (sweep) console.error("[listAdminRequests] Deadline sweep unavailable");
    const closed = ["completed", "cancelled", "rejected", "expired"];
    const [active, recent] = await Promise.all([
      db.from("exchange_requests").select("*").not("status", "in", `(${closed.join(",")})`).order("handling_due_at", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true }).limit(200),
      db.from("exchange_requests").select("*").in("status", closed).order("updated_at", { ascending: false }).limit(50),
    ]);
    if (active.error) throw active.error;
    if (recent.error) throw recent.error;
    return [...(active.data || []), ...(recent.data || [])] as ExchangeRequest[];
  });
}
export async function getAdminRequest(id: string): Promise<ActionResult<RequestDetail>> {
  return result(async () => { await requireAdmin(); return readDetail(id); });
}
/** Refresh delivery progress without reloading the request's full event history. */
export async function getAdminRequestDeliveries(id: string): Promise<ActionResult<RequestDelivery[]>> {
  return result(async () => {
    await requireAdmin();
    if (!isUuid(id)) throw new Error("Request not found.");
    const { data, error } = await database().from("exchange_request_notification_deliveries")
      .select(REQUEST_DELIVERY_COLUMNS).eq("request_id", id).order("created_at", { ascending: false }).limit(100);
    if (error) throw error;
    return (data || []) as RequestDelivery[];
  });
}
/** Retry the existing email identity; never replay a financial transition. */
export async function retryAdminRequestEmail(input: { requestId: string; deliveryId: string }): Promise<ActionResult<Pick<RequestDelivery, "id" | "status" | "last_error" | "first_attempt_at" | "lease_expires_at">>> {
  return result(async () => {
    const actor = await requireAdmin();
    if (!input || !isUuid(input.requestId) || !isUuid(input.deliveryId)) throw new Error("Email delivery not found.");
    const { data, error } = await database().rpc("retry_request_notification", {
      p_actor_id: actor.id, p_request_id: input.requestId, p_delivery_id: input.deliveryId,
    });
    if (error) throw error;
    if (!data || data.id !== input.deliveryId || !["pending", "reconciliation_required"].includes(data.status)) throw new Error("Email retry was not confirmed. Refresh the delivery history.");
    if (data.status === "pending") after(() => sendApprovedEmails(input.requestId, input.deliveryId));
    return { id: data.id, status: data.status, last_error: data.last_error,
      first_attempt_at: data.first_attempt_at, lease_expires_at: data.lease_expires_at };
  });
}
type CompletionDelivery = { id: string; status: string; lease_expires_at?: string | null };
/** A lease that ran out without a finish: the background send was cut off (e.g. the
 * function hit its time limit). No scheduler reclaims it, so it needs a manual retry. */
function interruptedLease(delivery: CompletionDelivery | null | undefined, now = Date.now()) {
  return delivery?.status === "leased" && !!delivery.lease_expires_at && Date.parse(delivery.lease_expires_at) <= now;
}
function completionEmailState(delivery: CompletionDelivery | null | undefined): CompletionEmailState {
  const status = delivery?.status;
  const state = status === "provider_accepted" || status === "delivered" ? "sent"
    : interruptedLease(delivery) ? "interrupted"
    : status === "pending" || status === "leased" ? "sending"
    : status === "failed" || status === "reconciliation_required" || status === "suppressed" ? "failed"
    : "not_sent";
  return { state, deliveryId: delivery?.id ?? null };
}
/** Whether the completion email (the one carrying the receipt) has gone to the customer. */
export async function getCompletionEmailStatus(requestId: string): Promise<ActionResult<CompletionEmailState>> {
  return result(async () => {
    await requireAdmin();
    if (!isUuid(requestId)) throw new Error("Request not found.");
    const { data, error } = await database().from("exchange_request_notification_deliveries").select("id,status,lease_expires_at")
      .eq("request_id", requestId).eq("event_type", "complete").eq("audience", "customer")
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    return completionEmailState(data);
  });
}
/** For a request completed without the email box ticked. Idempotent: an email that was
 * already sent or queued is never sent twice. */
export async function sendCompletionEmail(requestId: string): Promise<ActionResult<CompletionEmailState>> {
  return result(async () => {
    const actor = await requireAdmin();
    if (!isUuid(requestId)) throw new Error("Request not found.");
    const db = database();
    const queued = await db.rpc("send_completion_email", { p_actor_id: actor.id, p_request_id: requestId });
    if (queued.error?.code === "PGRST202") throw new Error("The completion email could not be sent. Apply migration 20261031_68_send_completion_email, then try again.");
    if (queued.error) throw queued.error;
    let delivery = queued.data as CompletionDelivery;
    if (delivery.status === "failed" || interruptedLease(delivery)) {
      // Same email identity and payload; the provider dedupes inside its 24h window.
      // Past that window the RPC returns reconciliation_required instead of re-arming.
      const retried = await db.rpc("retry_request_notification", { p_actor_id: actor.id, p_request_id: requestId, p_delivery_id: delivery.id });
      if (retried.error) throw retried.error;
      delivery = retried.data as CompletionDelivery;
    }
    if (delivery.status === "pending") after(() => sendApprovedEmails(requestId, delivery.id));
    else if (delivery.status === "reconciliation_required") throw new Error("This email needs manual review. Check Activity & email history on the request.");
    return completionEmailState(delivery);
  });
}
export async function deleteAdminRequest(id: string): Promise<ActionResult<{ transactionId: string; warning?: string }>> {
  return result(async () => {
    const admin = await requireAdmin();
    if (!isUuid(id)) throw new Error("Request not found.");

    const db = database();
    const { data, error } = await db.rpc("admin_hard_delete_exchange_request", {
      p_actor_id: admin.id,
      p_request_id: id,
    });
    if (error) throw error;

    const deleted = (data ?? {}) as { transaction_id?: string; receipt_paths?: unknown };
    const paths = Array.from(new Set(
      Array.isArray(deleted.receipt_paths)
        ? deleted.receipt_paths.filter((path): path is string => typeof path === "string" && path.length > 0)
        : [],
    ));
    let warning: string | undefined;
    if (paths.length > 0) {
      const cleanup = await db.storage.from(REQUEST_RECEIPTS_BUCKET).remove(paths);
      if (cleanup.error) warning = `The request was deleted, but ${paths.length} receipt file(s) could not be removed: ${cleanup.error.message}`;
    }

    return {
      transactionId: deleted.transaction_id ?? "",
      ...(warning ? { warning } : {}),
    };
  });
}
export async function mutateAdminRequest(input: RequestMutationInput): Promise<ActionResult<ExchangeRequest>> {
  return result(() => mutate(input, true));
}
async function sendMessage(input: RequestMessageInput, admin: boolean): Promise<RequestMessageResult> {
  const actor = admin ? await requireAdmin() : await customer();
  const invalid = messageInputError(input, admin);
  if (invalid) throw new Error(invalid);
  const { data, error } = await database().rpc("send_exchange_request_message", {
    p_actor_id: actor.id, p_request_id: input.requestId, p_expected_version: input.expectedVersion,
    p_command_key: input.commandKey, p_message: input.message.trim(), p_send_email: admin ? input.sendEmail : false,
  });
  if (error) throw error;
  if (admin) after(() => dispatchCustomerTelegramSafely(input.requestId));
  if (admin) after(() => dispatchCustomerPushSafely(input.requestId));
  if (admin && input.sendEmail === true) after(() => sendApprovedEmails(input.requestId));
  return data as RequestMessageResult;
}
export async function sendMyRequestMessage(input: RequestMessageInput): Promise<ActionResult<RequestMessageResult>> {
  return result(() => sendMessage(input, false));
}
export async function sendAdminRequestMessage(input: RequestMessageInput): Promise<ActionResult<RequestMessageResult>> {
  return result(() => sendMessage(input, true));
}

// ---------------------------------------------------------------------------
// Direct settlement between customers (migrations 20261222_75, _76 and 20261223_77).
// A request can be in two matches: one for what its customer pays (prefunded=false)
// and one for what its recipient gets (prefunded=true).
// ---------------------------------------------------------------------------
const MATCH_OPEN_STATUSES = ["submitted", "under_review", "action_required"];
const MATCH_REQUEST_COLUMNS = "id,user_id,reference_code,status,version,quote,payment_details,payment_approved_at,funding_status,funding_received,service_tier,pricing_pending_acceptance,created_at,evidence_submitted_at";
type Db = ReturnType<typeof database>;
function missingMatchSchema(error: { code?: string } | null) {
  return ["42P01", "PGRST205", "PGRST200", "42703", "PGRST202"].includes(error?.code || "");
}
type MatchMember = { match_id: string; request_id: string; role: "anchor" | "counterpart"; funded_at: string | null; prefunded?: boolean; released?: boolean };
/**
 * Whether a membership still uses that side of the request. A released match stops counting
 * once migration 20261226_83 is installed (its `released` column is there); until then a
 * released request is never offered again, as before.
 */
const stillUsed = (member: MatchMember & { status: string }) => member.status !== "released" || typeof member.released !== "boolean";
/** The matches a request is in, the one with its own payment first. Null while the migration is missing. */
async function matchMembers(db: Db, requestIds: string[]): Promise<Array<MatchMember & { status: string }> | null> {
  if (!requestIds.length) return [];
  const members = await db.from("exchange_request_match_members").select("*").in("request_id", requestIds);
  if (members.error) { if (missingMatchSchema(members.error)) return null; throw members.error; }
  const rows = (members.data || []) as MatchMember[];
  if (!rows.length) return [];
  const matches = await db.from("exchange_request_matches").select("id,status").in("id", [...new Set(rows.map(row => row.match_id))]);
  if (matches.error) throw matches.error;
  const statusById = new Map((matches.data || []).map(match => [match.id, String(match.status)]));
  return rows.map(row => ({ ...row, status: statusById.get(row.match_id) || "released" }))
    .sort((left, right) => Number(left.prefunded === true) - Number(right.prefunded === true));
}
/** Null outside an active match; `paying` is null when only the recipient side of the request is matched. */
async function activeMatchMembership(db: Db, requestId: string): Promise<{ paying: { role: "anchor" | "counterpart"; anchorFunded: boolean } | null } | null> {
  const active = ((await matchMembers(db, [requestId])) || []).filter(member => member.status === "active");
  if (!active.length) return null;
  const paying = active.find(member => member.prefunded !== true);
  if (!paying) return { paying: null };
  if (paying.role === "anchor") return { paying: { role: "anchor", anchorFunded: true } };
  const anchor = await db.from("exchange_request_match_members").select("funded_at").eq("match_id", paying.match_id).eq("role", "anchor").single();
  if (anchor.error) throw anchor.error;
  return { paying: { role: "counterpart", anchorFunded: !!anchor.data.funded_at } };
}
async function legReceiptIds(db: Db, legIds: string[]) {
  const links = legIds.length ? await db.from("exchange_request_match_leg_receipts").select("leg_id,receipt_id").in("leg_id", legIds) : { data: [], error: null };
  if (links.error) throw links.error;
  return (legId: string) => (links.data || []).filter(link => link.leg_id === legId).map(link => String(link.receipt_id));
}
async function customerPaymentLegs(db: Db, request: ExchangeRequest): Promise<{ paymentLegs?: CustomerPaymentLeg[]; cancelLocked?: boolean }> {
  // A released match leaves the request as an ordinary one: our account, as before.
  const live = ((await matchMembers(db, [request.id])) || []).filter(member => member.status !== "released");
  if (!live.length) return {};
  const cancelLocked = live.some(member => member.status === "active" && (member.role === "counterpart" || !!request.evidence_submitted_at));
  const paying = live.find(member => member.prefunded !== true);
  if (!request.payment_approved_at || !paying) return { cancelLocked };
  const legs = await db.from("exchange_request_match_legs").select("id,currency,amount,account_snapshot,payee_request_id,position")
    .eq("match_id", paying.match_id).eq("payer_request_id", request.id).order("position", { ascending: true });
  if (legs.error) throw legs.error;
  // They paid us before the match: nothing changes on their page.
  if (!legs.data?.length) return { cancelLocked };
  const receiptIds = await legReceiptIds(db, legs.data.map(leg => leg.id));
  return { cancelLocked, paymentLegs: sameAccountGroups((legs.data || []).map(leg => ({ id: leg.id, receiptIds: receiptIds(leg.id), currency: leg.currency, amount: Number(leg.amount), account: leg.account_snapshot as FundingBankDetails, direct: !!leg.payee_request_id })), leg => leg.direct).map(mergedLeg) };
}
function matchParty(request: ExchangeRequest, role: "anchor" | "counterpart", fundedAt: string | null = null, prefunded = role === "counterpart" && isPrefunded(request)): RequestMatchParty {
  const recipient = recipientAccountForMatch(request);
  return { requestId: request.id, reference: request.reference_code, name: request.quote.sender_snapshot?.name || request.reference_code,
    recipientName: recipient.account_name || "", role, status: request.status, approved: !!request.payment_approved_at, fundedAt, prefunded,
    fundingTotal: Number(request.quote.funding_total), fundingCurrency: request.quote.funding_currency,
    recipientAmount: Number(request.quote.recipient_amount), recipientCurrency: request.quote.recipient_currency };
}
const MATCH_AMOUNTS_MISSING = "Nothing was saved. To edit amounts in a direct settlement, first apply migration 20261226_81_direct_settlement_edit_amounts.";
/** The agreed amounts are kept beside the edited ones, so the column shows whether migration 81 is installed. */
async function matchAmountsEditable(db: Db): Promise<boolean> {
  const { error } = await db.from("exchange_request_match_legs").select("agreed_amount").limit(1);
  if (error && !missingMatchSchema(error)) throw error;
  return !error;
}
function legView(leg: MatchLeg, byId: Map<string, ExchangeRequest>): RequestMatchLeg {
  const payee = leg.payeeRequestId ? byId.get(leg.payeeRequestId) : null;
  const payer = byId.get(leg.payerRequestId);
  return { ...leg, account: payee ? recipientAccountForMatch(payee) : (payer?.payment_details || {}) };
}
async function loadMatchView(db: Db, matchId: string): Promise<RequestMatchView> {
  const [match, members, legs] = await Promise.all([
    db.from("exchange_request_matches").select("id,status,anchor_request_id,release_reason").eq("id", matchId).single(),
    db.from("exchange_request_match_members").select("*").eq("match_id", matchId).order("position", { ascending: true }),
    db.from("exchange_request_match_legs").select("*").eq("match_id", matchId).order("position", { ascending: true }),
  ]);
  for (const response of [match, members, legs]) if (response.error) throw response.error;
  const requests = await db.from("exchange_requests").select(MATCH_REQUEST_COLUMNS).in("id", (members.data || []).map(member => member.request_id));
  if (requests.error) throw requests.error;
  const byId = new Map((requests.data || []).map(request => [request.id, request as unknown as ExchangeRequest]));
  const receiptIds = await legReceiptIds(db, (legs.data || []).map(leg => leg.id));
  return {
    id: match.data!.id, status: match.data!.status, anchorRequestId: match.data!.anchor_request_id, releaseReason: match.data!.release_reason,
    parties: (members.data || []).flatMap(member => { const request = byId.get(member.request_id); return request ? [matchParty(request, member.role, member.funded_at, member.prefunded === true)] : []; }),
    legs: (legs.data || []).map(leg => ({ id: leg.id, payerRequestId: leg.payer_request_id, payeeRequestId: leg.payee_request_id, currency: leg.currency,
      amount: Number(leg.amount), account: leg.account_snapshot as FundingBankDetails, verifiedAt: leg.verified_at, receivedAccountId: leg.received_account_id, receiptIds: receiptIds(leg.id),
      agreedAmount: leg.agreed_amount == null ? null : Number(leg.agreed_amount) })),
  };
}
type MatchCandidate = ExchangeRequest & { directPaid: number };
/**
 * Leaves out requests whose paying or recipient side is in a match, and adds what other
 * customers already pay to the recipients of the rest. A released match no longer counts
 * (migration 20261226_83). `assumePaid` asks the same for a customer whose payment we
 * have not confirmed yet.
 */
async function unusedRequests(db: Db, requests: ExchangeRequest[], bothSides: boolean, assumePaid = false): Promise<{ free: MatchCandidate[]; lockedCount: number }> {
  const members = ((await matchMembers(db, requests.map(request => request.id))) || []).filter(stillUsed);
  const reused = bothSides ? [...new Set(members.map(member => member.request_id))] : [];
  const legs = reused.length ? await db.from("exchange_request_match_legs").select("match_id,payee_request_id,amount").in("payee_request_id", reused) : { data: [], error: null };
  if (legs.error) throw legs.error;
  const live = new Set(members.filter(member => member.status !== "released").map(member => member.match_id));
  const directPaid = (id: string) => (legs.data || []).filter(leg => leg.payee_request_id === id && live.has(leg.match_id)).reduce((sum, leg) => sum + Number(leg.amount), 0);
  const free: MatchCandidate[] = [];
  let lockedCount = 0;
  for (const request of requests) {
    const mine = members.filter(member => member.request_id === request.id);
    const candidate = { ...request, directPaid: mine.length ? directPaid(request.id) : 0 };
    const usable = !mine.length || bothSides && (assumePaid || isPrefunded(request)) && recipientRemaining(candidate) > 0
      && mine.every(member => member.prefunded !== true && member.status !== "released" && (assumePaid || !!member.funded_at));
    if (usable) free.push(candidate); else lockedCount += 1;
  }
  return { free, lockedCount };
}
async function openOppositeRequests(db: Db, fundingCurrency: "AUD" | "IRT", { waiting = true, received = false, bothSides = false }) {
  const none = { data: [], error: null };
  const [open, prefunded] = await Promise.all([
    waiting ? db.from("exchange_requests").select(MATCH_REQUEST_COLUMNS).in("status", MATCH_OPEN_STATUSES)
      .is("payment_approved_at", null).eq("funding_status", "unpaid").eq("quote->>funding_currency", fundingCurrency)
      .order("created_at", { ascending: true }).limit(200) : none,
    received ? db.from("exchange_requests").select(MATCH_REQUEST_COLUMNS).eq("status", "ready")
      .eq("funding_status", "confirmed").eq("quote->>funding_currency", fundingCurrency)
      .order("created_at", { ascending: true }).limit(200) : none,
  ]);
  if (open.error || prefunded.error) throw open.error || prefunded.error;
  return unusedRequests(db, [...(open.data || []), ...(prefunded.data || [])] as unknown as ExchangeRequest[], bothSides);
}

/** Customers who were told where to pay. Their recipient is offered only once their money is confirmed. */
async function matchableOncePaid(db: Db, anchor: ExchangeRequest, bothSides: boolean): Promise<RequestMatchContext["toConfirm"]> {
  const currency = anchor.quote.recipient_currency;
  const waiting = await db.from("exchange_requests").select(MATCH_REQUEST_COLUMNS).in("status", ["awaiting_funds", "under_review", "action_required"])
    .not("payment_approved_at", "is", null).eq("funding_status", "unpaid").eq("quote->>funding_currency", currency)
    .order("created_at", { ascending: true }).limit(200);
  if (waiting.error) throw waiting.error;
  const { free } = await unusedRequests(db, (waiting.data || []) as unknown as ExchangeRequest[], bothSides, true);
  return free.filter(request => {
    const paid: MatchCandidate = { ...request, status: "ready", funding_status: "confirmed" };
    return !matchIneligibility(paid, "counterpart") && computeMatchLegs(anchor, [paid]).valid;
  }).sort((left, right) => Number(!!right.evidence_submitted_at) - Number(!!left.evidence_submitted_at)).slice(0, 5)
    .map(request => ({ requestId: request.id, reference: request.reference_code, name: request.quote.sender_snapshot?.name || request.reference_code,
      amount: Number(request.quote.funding_total), currency, receiptSent: !!request.evidence_submitted_at }));
}

/** Customers waiting for approval who could pay this request's recipient. */
async function possiblePayers(db: Db, request: MatchCandidate): Promise<RequestMatchContext["possibleAnchors"]> {
  const { free } = await openOppositeRequests(db, request.quote.recipient_currency, {});
  return free.filter(anchor => !matchIneligibility(anchor, "anchor") && computeMatchLegs(anchor, [request]).valid)
    .slice(0, 3).map(anchor => ({ requestId: anchor.id, reference: anchor.reference_code, name: anchor.quote.sender_snapshot?.name || anchor.reference_code }));
}

export async function getRequestMatchContext(requestId: string): Promise<ActionResult<RequestMatchContext>> {
  return result(async () => {
    await requireAdmin();
    if (!isUuid(requestId)) throw new Error("Request not found.");
    const db = database();
    const base: RequestMatchContext = { available: true, match: null, also: null, options: [], ineligible: null, waitMinutesLeft: 0, lockedCount: 0, possibleAnchors: [], toConfirm: [], directSettlementAccounts: { AUD: null, IRT: null }, amountsEditable: false };
    const [requestRead, allMembers, transit, prefundedColumn, payerColumn, amountsEditable] = await Promise.all([
      db.from("exchange_requests").select(MATCH_REQUEST_COLUMNS).eq("id", requestId).single(),
      matchMembers(db, [requestId]),
      db.from("bank_accounts").select("id,currency").eq("direct_settlement", true),
      db.from("exchange_request_match_members").select("prefunded").limit(1),
      db.from("exchange_request_matches").select("payer_currency").limit(1),
      matchAmountsEditable(db),
    ]);
    if (requestRead.error || !requestRead.data) throw new Error("Request not found.");
    if (!allMembers || missingMatchSchema(transit.error)) return { ...base, available: false };
    // A released match leaves the request as if it had never been matched: it can be offered again.
    const members = allMembers.filter(stillUsed);
    if (transit.error) throw transit.error;
    for (const account of transit.data || []) if (account.currency === "AUD" || account.currency === "IRT") base.directSettlementAccounts[account.currency as "AUD" | "IRT"] = String(account.id);
    base.amountsEditable = amountsEditable;
    const request = requestRead.data as unknown as ExchangeRequest;
    for (const probe of [prefundedColumn, payerColumn]) if (probe.error && !missingMatchSchema(probe.error)) throw probe.error;
    // Until migration 20261222_76 is installed, only requests waiting for approval are offered;
    // until 20261223_77, an AUD payer cannot pay a recipient whose Toman has already arrived.
    const prefundedInstalled = !prefundedColumn.error, bothSides = !payerColumn.error;
    const received = isPrefunded(request);
    if (members.length) {
      const [match, also = null] = await Promise.all(members.map(member => loadMatchView(db, member.match_id)));
      const { free: [reusable] } = bothSides && received ? await unusedRequests(db, [request], true) : { free: [] };
      const possibleAnchors = reusable && !matchIneligibility(reusable, "counterpart") ? await possiblePayers(db, reusable) : [];
      return { ...base, match, also, possibleAnchors };
    }
    const audPayer = request.quote.funding_currency === "AUD";
    const role = received || audPayer && !bothSides ? "counterpart" : "anchor";
    const ineligible = received && !(audPayer ? prefundedInstalled : bothSides) ? "Only requests waiting for approval can be matched." : matchIneligibility(request, role);
    if (ineligible) return { ...base, ineligible };
    const candidate: MatchCandidate = { ...request, directPaid: 0 };
    const canBePaid = (received || audPayer) && !matchIneligibility(request, "counterpart");
    const [{ free, lockedCount }, toConfirm, possibleAnchors] = await Promise.all([
      role === "anchor" ? openOppositeRequests(db, request.quote.recipient_currency, { waiting: !audPayer, received: audPayer || prefundedInstalled, bothSides }) : { free: [], lockedCount: 0 },
      role === "anchor" && prefundedInstalled ? matchableOncePaid(db, request, bothSides) : [],
      canBePaid ? possiblePayers(db, candidate) : [],
    ]);
    const options: RequestMatchOption[] = suggestMatches(request, free).map(option => {
      const byId = new Map([request, ...option.counterparts].map(item => [item.id, item as ExchangeRequest]));
      return { counterpartIds: option.counterparts.map(item => item.id),
        parties: [matchParty(request, "anchor"), ...option.counterparts.map(item => matchParty(item as ExchangeRequest, "counterpart"))],
        legs: option.legs.map(leg => legView(leg, byId)), transfersByRequest: option.transfersByRequest,
        shortfallByRequest: option.shortfallByRequest, transfers: option.transfers, sides: [request, ...option.counterparts].map(matchSide) };
    });
    return { ...base, options, lockedCount, toConfirm, possibleAnchors, waitMinutesLeft: role === "anchor" && !audPayer ? matchWaitMinutesLeft(request.created_at) : 0 };
  });
}

export async function approveRequestWithMatch(input: { requestId: string; expectedVersion: number; commandKey: string; sendEmail: boolean; counterpartIds: string[]; expectedLegs: MatchLeg[]; amounts?: MatchLimit[] }): Promise<ActionResult<ExchangeRequest>> {
  return result(async () => {
    const actor = await requireAdmin();
    if (!input || !isUuid(input.requestId) || !isUuid(input.commandKey) || !Number.isInteger(input.expectedVersion) || typeof input.sendEmail !== "boolean"
      || !Array.isArray(input.counterpartIds) || input.counterpartIds.length < 1 || input.counterpartIds.length > 3 || !input.counterpartIds.every(isUuid)
      || !Array.isArray(input.expectedLegs) || input.expectedLegs.length > 10) throw new Error("Choose the requests to match.");
    const amounts = input.amounts ?? [];
    if (!Array.isArray(amounts) || amounts.length > 6 || amounts.some(item => !item || !isUuid(item.payerRequestId) || !isUuid(item.payeeRequestId) || !isMoney(item.amount))) throw new Error("Enter a valid amount for each account.");
    // Every request in the match is approved for payment, so each must pass screening.
    for (const id of [input.requestId, ...input.counterpartIds]) {
      let blocked: string | null = null;
      try { blocked = await complianceGateError(complianceDb(), id, actor.id); }
      catch (error) { if (!isComplianceUnavailable(error)) throw new Error("Compliance status could not be verified. Please try again."); }
      if (blocked) throw new Error(id === input.requestId ? blocked : `Matched request: ${blocked}`);
    }
    const db = database();
    if (amounts.length && !(await matchAmountsEditable(db))) throw new Error(MATCH_AMOUNTS_MISSING);
    const { data, error } = await db.rpc("approve_exchange_request_with_match", {
      p_actor_id: actor.id, p_request_id: input.requestId, p_expected_version: input.expectedVersion, p_command_key: input.commandKey,
      p_payload: { send_email: input.sendEmail, counterpart_ids: input.counterpartIds,
        expected_legs: input.expectedLegs.map(leg => ({ payer: leg.payerRequestId, payee: leg.payeeRequestId, currency: leg.currency, amount: Number(leg.amount) })),
        ...(amounts.length ? { amounts: amounts.map(item => ({ payer: item.payerRequestId, payee: item.payeeRequestId, amount: item.amount })) } : {}) },
    });
    if (error?.code === "PGRST202") throw new Error("Direct settlement is not installed yet. Apply migration 20261222_75_direct_settlement_matching first.");
    if (error) throw error;
    after(() => dispatchCustomerTelegramSafely(input.requestId));
    after(() => dispatchCustomerPushSafely(input.requestId));
    if (input.sendEmail) after(() => sendApprovedEmails(input.requestId));
    return data as ExchangeRequest;
  });
}

export async function releaseRequestMatch(input: { matchId: string; reason: string }): Promise<ActionResult<{ status: string }>> {
  return result(async () => {
    const actor = await requireAdmin();
    if (!input || !isUuid(input.matchId) || typeof input.reason !== "string" || input.reason.trim().length < 3 || input.reason.length > 500) throw new Error("Enter a reason of at least 3 characters.");
    const { data, error } = await database().rpc("release_exchange_request_match", { p_actor_id: actor.id, p_match_id: input.matchId, p_reason: input.reason.trim() });
    if (error) throw error;
    return { status: String((data as { status?: string })?.status || "released") };
  });
}

export async function getRequestSettings(): Promise<ActionResult<SettingsRecord>> {
  // Administrators must be able to repair settings saved before new fields existed.
  return result(async () => { await requireAdmin(); return settingsRecord(false); });
}
export async function saveRequestSettings(input: { expectedVersion: number; settings: RequestSettings; stepUpPassword?: string }): Promise<ActionResult<SettingsRecord>> {
  return result(async () => {
    const actor = await requireAdmin();
    if (!input || !Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) throw new Error("Refresh the settings before saving.");
    // The overall maximum is no longer edited by hand: it follows the larger route maximum.
    const submitted = withRouteMaximum(input.settings);
    const invalid = settingsInputError(submitted);
    if (invalid) throw new Error(invalid);
    if (submitted.enabled) {
      try {
        validatedNotificationSettings(process.env);
        if (!process.env.RESEND_WEBHOOK_SECRET?.trim()) throw new Error("notification_webhook_not_configured");
      } catch {
        throw new Error("Configure a valid notification sender, HTTPS site URL and webhook secret before enabling requests.");
      }
    }
    const db = database();
    // Payment details never change in place: a change is queued for approval, everything else saves normally.
    const live = await settingsRecord(false);
    const changedKeys = changedProtectedKeys(live.settings, submitted);
    let toSave: RequestSettings = submitted;
    if (changedKeys.length) {
      await verifyAdminPassword(db, actor, input.stepUpPassword);
      toSave = { ...submitted, ...pickProtected(live.settings) };
    }
    const { data, error } = await db.rpc("save_exchange_request_settings", {
      p_actor_id: actor.id, p_expected_version: input.expectedVersion,
      p_settings: Object.fromEntries(Object.entries(toSave).filter(([key]) => key !== "management_emails")),
    });
    if (error) throw error;
    // Route switches and limits show on public pages: drop their cached copy now.
    try { revalidateTag("request-settings", { expire: 0 }); } catch (cacheError) { console.error("[request settings cache invalidation]", cacheError); }
    // Rates saved while both directions were closed are still waiting to be posted: opening one lets them go.
    after(async () => { await (await import("@/lib/social-posts/store")).syncRatesSafely(["telegram", "instagram", "facebook"], { onlyStarted: true }); });
    if (changedKeys.length) {
      const { headers } = await import("next/headers");
      const list = await headers();
      const ip = list.get("x-forwarded-for")?.split(",")[0]?.trim() || list.get("x-real-ip") || null;
      const previous = pickProtected(live.settings), payload = pickProtected(submitted);
      const pending = await createPendingBankChange(db, { admin: actor, previous, payload, ip });
      await db.from("audit_logs").insert({ actor_id: actor.id, actor_email: actor.email ?? "", action: "BANK_DETAILS_CHANGE_REQUESTED", target_type: "exchange_request_settings", target_id: pending.id, new_value: { keys: changedKeys } });
      await notifyAdminsOfBankChange(db, { kind: "requested", actorEmail: actor.email ?? "an administrator", ip, effectiveAfter: pending.effective_after, changes: buildChangeLines(previous, payload) });
    }
    return data as SettingsRecord;
  });
}
export async function getRequestBankAccounts(): Promise<ActionResult<Array<{ id: string; account_name: string; currency: string }>>> {
  return result(async () => {
    await requireAdmin();
    const { data, error } = await database().from("bank_accounts").select("*").eq("is_active", true).order("account_name");
    if (error) throw error;
    // The direct settlement accounts are internal: money never really reaches them, so they are never offered as a choice.
    return (data || []).filter(account => account.direct_settlement !== true)
      .map(account => ({ id: String(account.id), account_name: String(account.account_name), currency: String(account.currency) }));
  });
}

const RECEIPT_PUBLIC_COLUMNS = "id,request_id,original_name,content_type,size_bytes,sha256,uploaded_by,created_at";

export async function uploadRequestReceipt(form: FormData): Promise<ActionResult<RequestReceipt>> {
  return result(async () => {
    const user = await customer();
    if (!(form instanceof FormData)) throw new Error("Choose a bank transfer receipt to upload.");
    const requestId = form.get("requestId"), commandKey = form.get("commandKey"), file = form.get("file");
    // Set when the customer pays several accounts: the account this receipt belongs to.
    const legId = form.get("legId");
    if (!isUuid(requestId) || !isUuid(commandKey) || !(file instanceof File) || (legId !== null && !isUuid(legId))) throw new Error("Choose a receipt for a valid request.");
    if (!file.size || file.size > MAX_REQUEST_RECEIPT_BYTES) throw new Error("Upload a receipt of up to 4 MB.");
    const db = database();
    const request = await db.from("exchange_requests").select("id,user_id,status,funding_status,priority_fee_status,payment_approved_at").eq("id", requestId).eq("user_id", user.id).single();
    if (request.error || !request.data) throw new Error("Request not found.");
    if (!request.data.payment_approved_at) throw new Error("Wait for payment approval before sending a receipt.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const inspected = inspectReceiptUpload(bytes, file.name, file.type);
    const digest = createHash("sha256").update(bytes).digest("hex");
    const duplicate = await db.from("exchange_request_receipts").select(RECEIPT_PUBLIC_COLUMNS).eq("request_id", requestId).eq("sha256", digest).maybeSingle();
    if (duplicate.error) throw duplicate.error;
    if (duplicate.data && !legId) return duplicate.data as RequestReceipt;
    if (!["submitted", "under_review", "action_required", "awaiting_funds"].includes(request.data.status)
      || ["confirmed", "refund_pending", "refunded"].includes(request.data.funding_status)
      || ["refund_pending", "refunded"].includes(request.data.priority_fee_status)) throw new Error("Receipts can only be uploaded while your payment is awaiting review.");
    const count = await db.from("exchange_request_receipts").select("id", { count: "exact", head: true }).eq("request_id", requestId);
    if (count.error) throw count.error;
    if ((count.count || 0) >= 10 && !duplicate.data) throw new Error("This request already has ten receipts. Please use the request response to contact the team.");
    const path = `${user.id}/${requestId}/${commandKey}.${inspected.extension}`;
    const bucket = db.storage.from(REQUEST_RECEIPTS_BUCKET);
    // The same file can prove two transfers: it is stored once and linked to both accounts.
    const upload = duplicate.data ? { error: null } : await bucket.upload(path, bytes, { contentType: inspected.contentType, upsert: false, cacheControl: "0" });
    if (upload.error) {
      // A timeout/retry can encounter an already-uploaded object. Verify the
      // existing bytes; never overwrite evidence under an existing command key.
      const existing = await bucket.download(path);
      if (existing.error || !existing.data) throw new Error("The receipt upload could not be confirmed. Retry with the same file.");
      const existingHash = createHash("sha256").update(new Uint8Array(await existing.data.arrayBuffer())).digest("hex");
      if (existingHash !== digest) throw new Error("This upload attempt belongs to a different file. Select the receipt again.");
    }
    const attached = await db.rpc(legId ? "attach_matched_request_receipt" : "attach_exchange_request_receipt", {
      p_actor_id: user.id, p_request_id: requestId, p_receipt_id: commandKey, p_path: path,
      p_original_name: inspected.filename, p_content_type: inspected.contentType, p_size_bytes: file.size,
      p_sha256: digest, p_command_key: commandKey, ...(legId ? { p_leg_id: legId } : {}),
    });
    if (attached.error) {
      // Only delete a new object after a definite rejected DB command. A network
      // timeout may have committed; preserve its evidence for reconciliation.
      if (!duplicate.data && !upload.error && attached.error.code && attached.error.code !== "PGRST000") {
        const committed = await db.from("exchange_request_receipts").select("id").eq("id", commandKey).maybeSingle();
        if (!committed.error && !committed.data) await bucket.remove([path]);
      }
      throw attached.error;
    }
    const receipt = attached.data as RequestReceipt;
    if (receipt.id !== commandKey && !duplicate.data && !upload.error) await bucket.remove([path]);
    // The RPC contains server-only storage metadata. Enumerate the public shape.
    return { id: receipt.id, request_id: receipt.request_id, original_name: receipt.original_name,
      content_type: receipt.content_type, size_bytes: receipt.size_bytes, sha256: receipt.sha256,
      uploaded_by: receipt.uploaded_by, created_at: receipt.created_at, request_version: receipt.request_version };
  });
}

export async function getRequestReceiptUrl(receiptId: string): Promise<ActionResult<{ url: string }>> {
  return result(async () => {
    const user = await customer();
    if (!isUuid(receiptId)) throw new Error("Receipt not found.");
    const db = database();
    const receipt = await db.from("exchange_request_receipts").select("request_id,storage_path,original_name").eq("id", receiptId).single();
    if (receipt.error || !receipt.data) throw new Error("Receipt not found.");
    const request = await db.from("exchange_requests").select("user_id").eq("id", receipt.data.request_id).single();
    if (request.error || !request.data) throw new Error("Receipt not found.");
    if (request.data.user_id !== user.id) await requireAdmin();
    const url = await db.storage.from(REQUEST_RECEIPTS_BUCKET).createSignedUrl(receipt.data.storage_path, 60, { download: receipt.data.original_name });
    if (url.error || !url.data) throw new Error("The receipt download is temporarily unavailable.");
    return { url: url.data.signedUrl };
  });
}

/** Change unpaid request amounts together, with database versioning and an audit reason. */
export async function updateAdminRequestPricing(input: { requestId: string; expectedVersion: number; commandKey: string; fundingTotal: number; recipientAmount: number; reason: string }): Promise<ActionResult<ExchangeRequest>> {
  return result(async () => {
    const admin = await requireAdmin();
    if (!input || !isUuid(input.requestId) || !isUuid(input.commandKey) || !Number.isInteger(input.expectedVersion) || input.expectedVersion < 1
      || !isMoney(input.fundingTotal) || !isMoney(input.recipientAmount) || typeof input.reason !== "string" || input.reason.trim().length < 3 || input.reason.trim().length > 1000) throw new Error("Enter valid amounts and a reason for the correction.");
    const response = await database().rpc("admin_update_request_pricing", { p_actor_id: admin.id, p_request_id: input.requestId,
      p_expected_version: input.expectedVersion, p_command_key: input.commandKey, p_funding_total: input.fundingTotal,
      p_recipient_amount: input.recipientAmount, p_reason: input.reason.trim() });
    if (response.error) throw response.error;
    return response.data as ExchangeRequest;
  });
}

export async function acceptMyRequestPricing(input: { requestId: string; expectedVersion: number; commandKey: string }): Promise<ActionResult<ExchangeRequest>> {
  return result(async () => {
    const user = await customer();
    if (!input || !isUuid(input.requestId) || !isUuid(input.commandKey) || !Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) throw new Error("Refresh the request before accepting revised amounts.");
    const response = await database().rpc("accept_request_pricing", { p_actor_id: user.id, p_request_id: input.requestId,
      p_expected_version: input.expectedVersion, p_command_key: input.commandKey });
    if (response.error) throw response.error;
    return customerRequest(response.data as ExchangeRequest);
  });
}
