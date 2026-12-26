import { isServiceKind, TRAVEL_INSTITUTION_ID } from "@/lib/service-fees";
import type { FundingBankDetails, PublicRequestSettings, QuoteInput, RequestMessageInput, RequestMutationInput, RequestRoutes, RequestSettings, TransferRoute } from "./types";

export const DEFAULT_REQUEST_SETTINGS: RequestSettings = {
  enabled: false, priority_enabled: false, priority_fee_aud: 0, priority_capacity: 0,
  standard_minutes: 240, priority_minutes: 30, quote_minutes: 60, funding_minutes: 120,
  australian_clearance_minutes: 1440,
  iran_banking_notice: "Iranian payouts follow SATNA/PAYA banking cycles, bank operating hours and holidays. Processing is not confirmation of settlement.",
  iran_banking_notice_fa: "واریز تومان تابع چرخه‌های ساتنا و پایا، ساعات کاری و تعطیلات بانک است.",
  max_amount_aud: 50_000, timezone: "Australia/Sydney", business_days: [1, 2, 3, 4, 5],
  routes: { sell_aud: { enabled: true, min_aud: 0, max_aud: 50_000 }, buy_aud: { enabled: true, min_aud: 0, max_aud: 50_000 } },
  opening_hour: 9, closing_hour: 17, holidays: [],
  payment_instructions_aud: "", payment_instructions_irt: "", priority_terms: "", priority_terms_fa: "",
  payment_instructions_aud_fa: "", payment_instructions_irt_fa: "", payment_details_aud: {}, payment_details_irt: {},
};
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: unknown): value is string { return typeof value === "string" && UUID_PATTERN.test(value); }
export function isMoney(value: unknown, maximum = Number.MAX_SAFE_INTEGER / 100): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= maximum
    && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
}
export function isExchangeRate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 100_000_000
    && Number(value.toFixed(6)) === value;
}
export const TRANSFER_ROUTES = ["sell_aud", "buy_aud"] as const satisfies readonly TransferRoute[];
const ROUTE_NAMES: Record<TransferRoute, { en: string; fa: string }> = {
  sell_aud: { en: "Australia to Iran", fa: "استرالیا به ایران" },
  buy_aud: { en: "Iran to Australia", fa: "ایران به استرالیا" },
};
export function transferRouteName(route: TransferRoute, locale: string): string {
  return ROUTE_NAMES[route][locale === "fa" ? "fa" : "en"];
}
/** Fills routes saved before per-route settings existed: both on, no minimum, the old single maximum. */
export function normalizeRequestRoutes(value: unknown, fallbackMax: unknown): RequestRoutes {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const maximum = isMoney(fallbackMax, 1_000_000) ? fallbackMax : 50_000;
  const route = (key: TransferRoute) => {
    const item = source[key] && typeof source[key] === "object" && !Array.isArray(source[key]) ? source[key] as Record<string, unknown> : {};
    return {
      enabled: typeof item.enabled === "boolean" ? item.enabled : true,
      min_aud: typeof item.min_aud === "number" ? item.min_aud : 0,
      max_aud: typeof item.max_aud === "number" ? item.max_aud : maximum,
    };
  };
  return { sell_aud: route("sell_aud"), buy_aud: route("buy_aud") };
}
/** The single maximum the database still checks follows the larger route maximum. */
export function withRouteMaximum<T extends RequestSettings>(settings: T): T {
  const maximums = TRANSFER_ROUTES.map(route => settings?.routes?.[route]?.max_aud);
  if (!maximums.every(value => isMoney(value, 1_000_000))) return settings;
  return { ...settings, max_amount_aud: Math.max(...(maximums as number[])) };
}
export type RouteAmountIssue = { route: TransferRoute; kind: "inactive" | "min" | "max"; limit: number };
/** Why this amount (AUD principal) cannot use this route, or null. */
export function routeAmountIssue(routes: RequestRoutes, route: TransferRoute, amountAud?: number): RouteAmountIssue | null {
  const settings = routes[route];
  if (!settings?.enabled) return { route, kind: "inactive", limit: 0 };
  if (amountAud === undefined || !Number.isFinite(amountAud) || amountAud <= 0) return null;
  if (amountAud > settings.max_aud) return { route, kind: "max", limit: settings.max_aud };
  if (settings.min_aud > 0 && amountAud < settings.min_aud) return { route, kind: "min", limit: settings.min_aud };
  return null;
}
export function formatRouteAud(amount: number, locale: string): string {
  return new Intl.NumberFormat(locale === "fa" ? "fa-IR" : "en-AU", { maximumFractionDigits: 2 }).format(amount);
}
export function routeIssueMessage(issue: RouteAmountIssue, locale: string): string {
  const fa = locale === "fa", amount = formatRouteAud(issue.limit, locale), name = transferRouteName(issue.route, locale);
  if (issue.kind === "inactive") return fa
    ? `انتقال از ${name} در حال حاضر غیرفعال است. لطفاً بعداً دوباره سر بزنید.`
    : `${name} transfers are temporarily unavailable. Please check back later.`;
  if (issue.kind === "max") return fa
    ? `حداکثر مبلغ هر انتقال از ${name} ${amount} دلار استرالیا است. مبلغ را کمتر کنید یا با پشتیبانی تماس بگیرید.`
    : `The maximum for one ${name} transfer is AUD ${amount}. Lower the amount or contact support.`;
  return fa
    ? `حداقل مبلغ هر انتقال از ${name} ${amount} دلار استرالیا است.`
    : `The minimum for one ${name} transfer is AUD ${amount}.`;
}
export function publicRequestSettings(settings: RequestSettings): PublicRequestSettings {
  // Enumerate public fields so adding a private setting cannot expose it by accident.
  return {
    enabled: settings.enabled, priority_enabled: settings.priority_enabled,
    priority_fee_aud: settings.priority_fee_aud, priority_capacity: settings.priority_capacity,
    standard_minutes: settings.standard_minutes, priority_minutes: settings.priority_minutes,
    quote_minutes: settings.quote_minutes, funding_minutes: settings.funding_minutes,
    australian_clearance_minutes: settings.australian_clearance_minutes,
    iran_banking_notice: settings.iran_banking_notice,
    iran_banking_notice_fa: settings.iran_banking_notice_fa,
    max_amount_aud: settings.max_amount_aud, timezone: settings.timezone,
    routes: normalizeRequestRoutes(settings.routes, settings.max_amount_aud),
    business_days: settings.business_days, opening_hour: settings.opening_hour,
    closing_hour: settings.closing_hour, holidays: settings.holidays,
    priority_terms: settings.priority_terms, priority_terms_fa: settings.priority_terms_fa,
  };
}
function boundedText(value: unknown, maximum: number, required = true): boolean {
  return typeof value === "string" && value.trim().length <= maximum && (!required || value.trim().length > 0)
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);
}
export function quoteInputError(input: QuoteInput, settings: RequestSettings): string | null {
  if (!input || typeof input !== "object") return "Invalid request details.";
  if (!settings.enabled) return "Online requests are temporarily unavailable. Please contact support.";
  if (input.amountCurrency !== undefined || input.amountValue !== undefined) {
    if (!["AUD", "IRT"].includes(input.amountCurrency || "")) return "Choose the amount currency.";
    if (input.amountCurrency === "AUD" ? !isMoney(input.amountValue, settings.max_amount_aud)
      : !isMoney(input.amountValue) || !Number.isSafeInteger(input.amountValue)) return "Enter a valid amount in the selected currency.";
  } else if (!isMoney(input.rawAmount, settings.max_amount_aud)) return "Enter a valid AUD amount within the service limit, with at most two decimal places.";
  if (!["buy_aud", "sell_aud"].includes(input.txType)) return "Choose a transfer direction.";
  const routeIssue = routeAmountIssue(normalizeRequestRoutes(settings.routes, settings.max_amount_aud), input.txType);
  if (routeIssue) return routeIssueMessage(routeIssue, input.locale);
  if (!["en", "fa"].includes(input.locale)) return "Choose a supported language.";
  if (!["standard", "priority"].includes(input.serviceTier)) return "Choose a service level.";
  if (input.serviceTier === "priority" && (!settings.priority_enabled || settings.priority_fee_aud <= 0 || settings.priority_capacity < 1)) return "Priority service is currently unavailable. Choose Standard.";
  if (!boundedText(input.sourceOfFunds, 200) || !boundedText(input.reasonForTransfer, 200)) return "Confirm your source of funds and reason for transfer.";
  if (input.promoCode != null && (typeof input.promoCode !== "string" || !/^[a-zA-Z0-9_-]{0,50}$/.test(input.promoCode.trim()))) return "Enter a valid promotion code.";
  if (input.serviceKind != null && !isServiceKind(input.serviceKind)) return "Choose a supported service.";
  if (input.serviceKind === "travel" ? input.recipientId !== "__edu_exam__" : input.institutionId === TRAVEL_INSTITUTION_ID) return "Invalid request details.";
  if (input.serviceKind === "refund") {
    if (input.txType !== "sell_aud" || input.recipientId === "__edu_exam__") return "A refund is paid out in Toman to one of your saved recipients.";
    if (!boundedText(input.refundFrom, 200)) return "Enter the institution that is returning the money.";
    if (input.refundReference != null && input.refundReference !== "" && !boundedText(input.refundReference, 80)) return "Enter a valid transaction code for the earlier payment.";
  }
  if (input.recipientId === "__edu_exam__") {
    if (!boundedText(input.institutionName, 200)) return "Enter the institution name.";
    if (input.invoiceReference != null && input.invoiceReference !== "" && !boundedText(input.invoiceReference, 200)) return "Invalid invoice reference.";
    try {
      const url = new URL(input.paymentLink || "");
      if (url.protocol !== "https:" || url.username || url.password || url.href.length > 2000) return "Enter a valid HTTPS institution payment link.";
    } catch { return "Enter a valid HTTPS institution payment link."; }
  } else if (!isUuid(input.recipientId)) return "Choose a saved recipient or add a recipient.";
  return null;
}
export function settingsInputError(input: RequestSettings): string | null {
  if (!input || typeof input !== "object" || typeof input.enabled !== "boolean" || typeof input.priority_enabled !== "boolean") return "Invalid service settings.";
  for (const [key, minimum, maximum] of [
    ["standard_minutes", 1, 10_080], ["priority_minutes", 1, 10_080], ["quote_minutes", 1, 60],
    ["funding_minutes", 1, 10_080], ["australian_clearance_minutes", 1440, 10_080], ["priority_capacity", 0, 100], ["opening_hour", 0, 23], ["closing_hour", 1, 24],
  ] as const) {
    if (!Number.isInteger(input[key]) || input[key] < minimum || input[key] > maximum) return `Invalid value for ${key.replaceAll("_", " ")}.`;
  }
  if (input.closing_hour <= input.opening_hour || input.timezone !== "Australia/Sydney") return "Choose valid Sydney business hours.";
  if (!isMoney(input.max_amount_aud, 1_000_000) || input.max_amount_aud < 1) return "Choose a maximum AUD amount between 1 and 1,000,000.";
  if (!input.routes || typeof input.routes !== "object") return "Set both transfer routes.";
  for (const route of TRANSFER_ROUTES) {
    const item = input.routes[route], name = transferRouteName(route, "en");
    if (!item || typeof item !== "object" || typeof item.enabled !== "boolean") return `Invalid ${name} route settings.`;
    if (!isMoney(item.max_aud, 1_000_000) || item.max_aud < 1) return `Set the ${name} maximum between AUD 1 and 1,000,000.`;
    if (typeof item.min_aud !== "number" || (item.min_aud !== 0 && !isMoney(item.min_aud, 1_000_000))) return `Enter a valid ${name} minimum in AUD, or 0 for none.`;
    if (item.min_aud >= item.max_aud) return `The ${name} minimum must be lower than its maximum.`;
    if (item.max_aud > input.max_amount_aud) return `The ${name} maximum is above the overall service limit.`;
  }
  if (typeof input.priority_fee_aud !== "number" || (input.priority_fee_aud !== 0 && !isMoney(input.priority_fee_aud, 1_000))) return "Enter a valid priority fee up to AUD 1,000.";
  if (!boundedText(input.iran_banking_notice, 2000, false) || !boundedText(input.iran_banking_notice_fa, 2000, false)) return "Banking notices must be plain text, up to 2,000 characters each.";
  if (!Array.isArray(input.business_days) || !input.business_days.length || input.business_days.length > 7
      || new Set(input.business_days).size !== input.business_days.length || input.business_days.some(day => !Number.isInteger(day) || day < 0 || day > 6)) return "Choose at least one business day.";
  if (!Array.isArray(input.holidays) || input.holidays.length > 366 || input.holidays.some(day => {
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return true;
    const date = new Date(day + "T00:00:00Z");
    return !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day;
  })) return "Enter valid holiday dates in YYYY-MM-DD format.";
  for (const key of ["payment_instructions_aud", "payment_instructions_irt", "priority_terms", "priority_terms_fa"] as const) {
    if (!boundedText(input[key], 4000, false)) return "Instructions and terms must be plain text, up to 4,000 characters.";
  }
  for (const key of ["payment_instructions_aud_fa", "payment_instructions_irt_fa"] as const) {
    if (!boundedText(input[key] ?? "", 4000, false)) return "Instructions and terms must be plain text, up to 4,000 characters.";
  }
  for (const currency of ["aud", "irt"] as const) {
    const invalid = bankDetailsError(input[`payment_details_${currency}`] ?? {}, currency);
    if (invalid) return invalid;
  }
  if (input.enabled && (!input.payment_details_aud?.account_name?.trim() || !input.payment_details_aud?.bsb || !input.payment_details_aud?.account_number)) return "Add the AUD account name, BSB and account number before enabling requests.";
  if (input.enabled && (!input.payment_details_irt?.account_name?.trim() || !(input.payment_details_irt?.account_number || input.payment_details_irt?.iban || input.payment_details_irt?.card_number))) return "Add the Toman account name and account, IBAN or card number before enabling requests.";
  if (input.priority_enabled && (!input.enabled || input.priority_fee_aud <= 0 || input.priority_capacity < 1
      || input.priority_minutes >= input.standard_minutes || !input.priority_terms.trim() || !input.priority_terms_fa.trim())) return "Configure capacity, fee, faster handling and terms in both languages before enabling priority.";
  return null;
}
export function mutationInputError(input: RequestMutationInput, admin: boolean): string | null {
  if (!input || !isUuid(input.requestId) || !isUuid(input.commandKey) || !Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) return "Invalid request. Refresh the page and try again.";
  const allowed = admin
    ? ["review", "reopen", "undo_approval", "request_info", "await_funds", "confirm_funds", "correct_funds", "finalize_funds", "resume_funded_request", "start_processing", "record_uncertain_payout", "complete", "reconcile_complete", "cancel", "reject", "confirm_refund"]
    : ["respond", "cancel", "payment_evidence"];
  if (!allowed.includes(input.action)) return "This action is not available.";
  if (admin && typeof input.sendEmail !== "boolean") return "Choose whether to send an email update.";
  if (!admin && input.sendEmail !== undefined) return "Email settings are managed by the team.";
  const payload = input.payload || {};
  if (typeof payload !== "object" || Array.isArray(payload)) return "Invalid action details.";
  if (["request_info", "respond", "record_uncertain_payout", "reject", "reopen", "undo_approval", "correct_funds"].includes(input.action) && !boundedText(payload.message, 2000)) return "Enter the reason or requested information.";
  if (input.action === "reopen" && (payload.message?.trim().length ?? 0) < 3) return "Enter a reopening reason of at least 3 characters.";
  if (input.action === "undo_approval" && (payload.message?.trim().length ?? 0) < 3) return "Enter a reason of at least 3 characters.";
  if (payload.message !== undefined && !boundedText(payload.message, 2000, false)) return "Your message must be at most 2,000 characters.";
  if (input.action === "payment_evidence" && !boundedText(payload.payment_reference, 200)) return "Enter the payment reference.";
  // Admin references are optional; the server records a generated reference when omitted.
  if (["confirm_funds", "complete", "reconcile_complete"].includes(input.action)
      && [payload.payment_reference, payload.settlement_reference].some(value => value !== undefined && !boundedText(value, 200, false))) return "References must be plain text, up to 200 characters.";
  if (payload.accounting_rate !== undefined && (input.action === "finalize_funds" ? !isExchangeRate(payload.accounting_rate) : input.action !== "confirm_funds" || !isMoney(payload.accounting_rate, 100_000_000))) return "Enter a valid exchange rate.";
  if (payload.accounting_fee_aud !== undefined && (!["confirm_funds", "finalize_funds"].includes(input.action) || !(payload.accounting_fee_aud === 0 || isMoney(payload.accounting_fee_aud, 100_000)))) return "Enter a valid fee in AUD.";
  if (input.action === "confirm_funds" && (!isMoney(payload.received_amount) || !["AUD", "IRT"].includes(payload.received_currency || "")
      || (payload.received_currency === "IRT" && !Number.isInteger(payload.received_amount)))) return "Enter the reconciled amount and currency (whole Toman).";
  if (input.action === "confirm_funds" && !isUuid(payload.receiver_account_id)) return "Choose the account where the cleared funds were received.";
  if (payload.direct_settlement !== undefined && (!admin || payload.direct_settlement !== true || !["finalize_funds", "complete", "reconcile_complete"].includes(input.action))) return "This action is not available.";
  const checksPayment = payload.direct_settlement === true && input.action === "finalize_funds";
  if (!checksPayment && (payload.payer_name_checked !== undefined || payload.arrival_confirmed !== undefined)) return "This action is not available.";
  if (checksPayment && payload.payer_name_checked !== true) return "Check the payer's name on every receipt first.";
  if (checksPayment && payload.arrival_confirmed !== true) return "Confirm that the money arrived first.";
  if (payload.own_account_id !== undefined && (payload.direct_settlement !== true || input.action !== "finalize_funds" || !isUuid(payload.own_account_id))) return "Choose the account that received the transfer.";
  if (payload.shortfall_account_id !== undefined && (payload.direct_settlement !== true || !["complete", "reconcile_complete"].includes(input.action) || !isUuid(payload.shortfall_account_id))) return "Choose the account we paid the rest from.";
  const wholeOrCents = (value: unknown) => value === 0 || isMoney(value);
  if (payload.leg_amounts !== undefined && (!checksPayment || !Array.isArray(payload.leg_amounts) || payload.leg_amounts.length < 1 || payload.leg_amounts.length > 10
    || payload.leg_amounts.some(item => !item || !isUuid(item.id) || !wholeOrCents(item.amount)) || new Set(payload.leg_amounts.map(item => item.id)).size !== payload.leg_amounts.length
    || payload.leg_amounts.every(item => item.amount === 0))) return "Enter the amount that arrived in each account.";
  if (payload.direct_settlement === true && payload.final_recipient_amount !== undefined && (input.action === "complete" || !isMoney(payload.final_recipient_amount))) return "Enter a valid recipient amount.";
  if (input.action === "finalize_funds" && !payload.direct_settlement && (!isMoney(payload.final_funding_total) || !isMoney(payload.final_recipient_amount)
    || !isUuid(payload.receiver_account_id))) return "Enter the final amounts and select the receiving account.";
  if (input.action === "correct_funds") {
    const corrections = payload.payment_corrections;
    if (!Array.isArray(corrections) || corrections.length < 1 || corrections.length > 100
      || corrections.some(item => !item || !isUuid(item.payment_id) || !(item.amount === 0 || isMoney(item.amount)))
      || new Set(corrections.map(item => item.payment_id)).size !== corrections.length) return "Select each recorded deposit once and enter a valid corrected amount.";
  }
  if (["complete", "reconcile_complete"].includes(input.action) && !payload.direct_settlement && (!isUuid(payload.payer_account_id)
      || !isUuid(payload.receiver_account_id) || payload.payer_account_id === payload.receiver_account_id)) return "Choose distinct payout and collection accounts.";
  if (payload.transfer_method && !["free", "pol", "paya", "satna"].includes(payload.transfer_method)) return "Choose a valid bank transfer method.";
  if (input.action === "confirm_refund" && (!boundedText(payload.refund_reference, 200) || !["priority", "principal"].includes(payload.refund_kind || ""))) return "Enter the refund reference and refund kind.";
  if (input.action === "confirm_refund" && !isUuid(payload.payer_account_id)) return "Choose the account used to return the refund.";
  if (input.action === "resume_funded_request" && payload.honour_quote !== true) return "Confirm finance approval to honour the accepted quote before releasing the received funds.";
  return null;
}

export function bankDetailsError(value: FundingBankDetails, currency: "aud" | "irt"): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "Enter valid bank details.";
  const keys = ["account_name", "bank_name", "bsb", "account_number", "iban", "card_number"];
  if (Object.keys(value).some(key => !keys.includes(key)) || Object.values(value).some(field => typeof field !== "string" || field.length > 200 || /[\u0000-\u001f\u007f]/.test(field))) return "Enter valid bank details.";
  const digits = (field: string) => field.replace(/[ -]/g, "");
  if (value.bsb && !/^\d{6}$/.test(digits(value.bsb))) return "Enter a six-digit BSB.";
  if (value.account_number && !(currency === "aud" ? /^\d{5,12}$/ : /^\d{5,20}$/).test(digits(value.account_number))) return "Enter a valid bank account number.";
  if (value.iban && !/^IR\d{24}$/.test(value.iban.replace(/ /g, "").toUpperCase())) return "Enter a valid Iranian IBAN.";
  if (value.card_number && !/^\d{16}$/.test(digits(value.card_number))) return "Enter a valid bank card number.";
  return null;
}

export function messageInputError(input: RequestMessageInput, admin: boolean): string | null {
  if (!input || !isUuid(input.requestId) || !isUuid(input.commandKey) || !Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) return "Refresh this request and try again.";
  if (!boundedText(input.message, 2000)) return "Write a message of up to 2,000 characters.";
  if (admin && typeof input.sendEmail !== "boolean") return "Choose whether to send an email update.";
  if (!admin && input.sendEmail !== undefined) return "Email settings are managed by the team.";
  return null;
}
