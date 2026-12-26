/**
 * Temporary auto-approval while no admin is online (Pezhman, 26 Dec 2026).
 *
 * Inside a window below, the site approves on its own:
 * - a transfer request where the customer pays AUD and the recipient gets Toman
 *   ("Buy AUD" in the admin panel), up to the window's AUD limit, and
 * - a new customer's identity submission whose automatic sanctions and PEP checks are clear.
 *
 * Approval only lets the customer see our account and pay. Confirming their payment
 * and paying the recipient stay with an admin. Anything that is not clearly eligible
 * waits for an admin, exactly as before. Outside every window nothing happens.
 */

export type AutoApprovalWindow = {
  id: string;
  /** ISO instants; the window is [startsAt, endsAt). */
  startsAt: string;
  endsAt: string;
  /** Only what was submitted from this moment on (the time of his ask), never an older item he left. */
  submittedAfter: string;
  /** Largest transfer amount in AUD (the amount sent, before fees). */
  buyAudMaxAud: number;
  approveNewCustomers: boolean;
};

export const AUTO_APPROVAL_WINDOWS: readonly AutoApprovalWindow[] = [
  {
    // Sunday 27 Dec 2026, 6:00 AM to 2:00 PM Sydney (AEDT, UTC+11).
    id: "2026-12-27-sydney-morning",
    startsAt: "2026-12-26T19:00:00Z",
    endsAt: "2026-12-27T03:00:00Z",
    submittedAfter: "2026-12-26T13:08:38Z",
    buyAudMaxAud: 6000,
    approveNewCustomers: true,
  },
];

export function activeAutoApprovalWindow(now: Date = new Date(), windows: readonly AutoApprovalWindow[] = AUTO_APPROVAL_WINDOWS): AutoApprovalWindow | null {
  const time = now.getTime();
  return windows.find(window => Date.parse(window.startsAt) <= time && time < Date.parse(window.endsAt)) ?? null;
}

/** Fields of exchange_requests the decision reads. */
export type AutoApprovalRequest = {
  id: string;
  user_id: string;
  status: string;
  created_at: string;
  payment_approved_at: string | null;
  funding_status: string;
  funding_received: number | string | null;
  priority_fee_status: string | null;
  pricing_pending_acceptance: boolean | null;
  service_tier: string | null;
  quote: {
    company_trade_type?: string | null;
    customer_request_type?: string | null;
    funding_currency?: string | null;
    recipient_currency?: string | null;
    raw_amount_aud?: number | string | null;
    service_kind?: string | null;
  } | null;
};

export type AutoApprovalCustomer = {
  id: string;
  kyc_status: string | null;
  compliance_customer_flagged?: boolean | null;
  compliance_customer_flag_reason?: string | null;
};

export type RequestFacts = {
  customer: AutoApprovalCustomer | null;
  /** Recorded payments, refunds or a live direct-settlement match for this request. */
  hasPayments: boolean;
  hasRefund: boolean;
  inLiveMatch: boolean;
  /** An approval command already exists (approved before, or approved and undone by an admin). */
  alreadyAutoApproved: boolean;
};

const money = (value: unknown) => {
  const number = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(number) ? number : NaN;
};

/** The company buys AUD: the customer pays AUD and the recipient gets Toman. */
export function isBuyAudTrade(quote: AutoApprovalRequest["quote"]): boolean {
  if (!quote) return false;
  const company = quote.company_trade_type ?? (quote.customer_request_type === "sell_aud" ? "buy_aud" : quote.customer_request_type === "buy_aud" ? "sell_aud" : null);
  return company === "buy_aud" && quote.funding_currency === "AUD" && quote.recipient_currency === "IRT";
}

export function isCustomerBlocked(customer: AutoApprovalCustomer | null): string | null {
  if (!customer) return "customer profile not found";
  if (customer.kyc_status !== "approved") return `customer identity is ${customer.kyc_status || "not verified"}`;
  if (customer.compliance_customer_flagged || customer.compliance_customer_flag_reason) return "customer is flagged or suspended";
  return null;
}

/** Null when the request may be approved now; otherwise why it waits for an admin. */
export function requestHoldReason(request: AutoApprovalRequest, facts: RequestFacts, window: AutoApprovalWindow): string | null {
  if (request.status !== "submitted") return `status is ${request.status}`;
  if (request.payment_approved_at) return "already approved";
  if (facts.alreadyAutoApproved) return "already handled once";
  if (Date.parse(request.created_at) < Date.parse(window.submittedAfter)) return "submitted before the auto-approval was set up";
  if (!isBuyAudTrade(request.quote)) return "not a Buy AUD transfer (customer pays AUD, recipient gets Toman)";
  if (request.quote?.service_kind) return `special service (${request.quote.service_kind})`;
  if ((request.service_tier ?? "standard") !== "standard") return "express request";
  const amount = money(request.quote?.raw_amount_aud);
  if (!(amount > 0)) return "amount unreadable";
  if (amount > window.buyAudMaxAud) return `amount ${amount} AUD is above ${window.buyAudMaxAud} AUD`;
  if (request.pricing_pending_acceptance) return "new pricing waits for the customer";
  if (request.funding_status !== "unpaid" || money(request.funding_received ?? 0) !== 0) return "money already recorded";
  if (!["not_applicable", "unpaid", null].includes(request.priority_fee_status)) return "fee already recorded";
  if (facts.hasPayments) return "payments already recorded";
  if (facts.hasRefund) return "refund recorded";
  if (facts.inLiveMatch) return "part of a direct settlement";
  return isCustomerBlocked(facts.customer);
}

/** Fields of profiles the decision reads. */
export type AutoApprovalProfile = AutoApprovalCustomer & {
  first_name?: string | null;
  last_name?: string | null;
  dob?: string | null;
  expiry_date?: string | null;
  pep_self_declared?: boolean | null;
};

export type ScreeningOutcome = { outcome: string; decision?: string | null } | null;

export type CustomerFacts = {
  /** Latest identity submission time, if the customer has submitted one. */
  submittedAt: string | null;
  sanctions: ScreeningOutcome;
  pep: ScreeningOutcome;
  listsReady: boolean;
};

/** Age in whole years on `today` (YYYY-MM-DD) for an ISO date of birth. */
function ageOn(dob: string, today: string): number {
  const [y, m, d] = dob.split("-").map(Number), [ty, tm, td] = today.split("-").map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

/** Null when the customer may be approved now; otherwise why they wait for an admin. */
export function customerHoldReason(profile: AutoApprovalProfile, facts: CustomerFacts, window: AutoApprovalWindow, today: string): string | null {
  if (!window.approveNewCustomers) return "new customers are not approved automatically in this window";
  // "under_review" is only ever set by hand in the admin panel: an admin wants to look first.
  if (profile.kyc_status !== "pending") return `identity status is ${profile.kyc_status || "empty"}`;
  if (profile.compliance_customer_flagged || profile.compliance_customer_flag_reason) return "customer is flagged or suspended";
  if (!facts.submittedAt) return "no identity documents submitted";
  if (Date.parse(facts.submittedAt) < Date.parse(window.submittedAfter)) return "submitted before the auto-approval was set up";
  if (!profile.first_name?.trim() || !profile.last_name?.trim()) return "name missing";
  if (!profile.dob || !/^\d{4}-\d{2}-\d{2}$/.test(profile.dob)) return "date of birth missing";
  if (ageOn(profile.dob, today) < 18) return "under 18";
  if (profile.expiry_date && profile.expiry_date < today) return "identity document has expired";
  if (profile.pep_self_declared !== false) return profile.pep_self_declared ? "declared PEP status" : "PEP declaration missing";
  if (!facts.listsReady) return "sanctions or PEP list not loaded";
  if (facts.sanctions?.outcome !== "clear") return `sanctions check is ${facts.sanctions?.outcome ?? "missing"}`;
  if (facts.pep?.outcome !== "clear") return `PEP check is ${facts.pep?.outcome ?? "missing"}`;
  return null;
}

/** Sydney calendar date (YYYY-MM-DD) for age and expiry checks. */
export function sydneyDate(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
}

/**
 * One fixed command key per request: a retry, a second instance or a later sweep
 * replays the same approval instead of making another, and after an admin undoes
 * the approval the database refuses to run this key again.
 */
export function autoApprovalCommandKey(requestId: string, hash: (text: string) => string): string {
  const hex = hash(`zarman-auto-approval:${requestId}`).slice(0, 32).split("");
  hex[12] = "4";
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}
