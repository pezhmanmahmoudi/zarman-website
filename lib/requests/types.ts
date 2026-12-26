import type { CustomerTelegramDelivery } from "@/lib/notifications/customer-telegram-types";
import type { ServiceKind } from "@/lib/service-fees";
import type { MatchSide } from "./matching";

export type RequestLocale = "en" | "fa";
export type ServiceTier = "standard" | "priority";
export type RequestStatus = "submitted" | "under_review" | "action_required" | "awaiting_funds" | "ready" | "processing" | "reconciliation" | "completed" | "cancelled" | "rejected" | "expired";
export type RequestCommand = "review" | "reopen" | "undo_approval" | "request_info" | "respond" | "await_funds" | "confirm_funds" | "correct_funds" | "finalize_funds" | "resume_funded_request" | "start_processing" | "record_uncertain_payout" | "complete" | "reconcile_complete" | "cancel" | "reject" | "confirm_refund" | "payment_evidence";
export type ActionResult<T> = { data: T; error?: never } | { error: string; data?: never; code?: "REQUEST_CONFLICT"; retryable?: false };
export type FundingBankDetails = {
  account_name?: string; bank_name?: string; bsb?: string;
  account_number?: string; iban?: string; card_number?: string;
};

/** A customer transfer route, named by the customer's request type: sell_aud = Australia to Iran, buy_aud = Iran to Australia. */
export type TransferRoute = "sell_aud" | "buy_aud";
/** Per-route switch and limits. Limits are in AUD per transfer; a minimum of 0 means none. */
export type RequestRouteSettings = { enabled: boolean; min_aud: number; max_aud: number };
export type RequestRoutes = Record<TransferRoute, RequestRouteSettings>;

export type RequestSettings = {
  enabled: boolean;
  priority_enabled: boolean;
  priority_fee_aud: number;
  priority_capacity: number;
  standard_minutes: number;
  priority_minutes: number;
  quote_minutes: number;
  funding_minutes: number;
  australian_clearance_minutes: number;
  iran_banking_notice: string;
  iran_banking_notice_fa: string;
  /** Kept for the database guard: always the larger of the two route maximums. */
  max_amount_aud: number;
  routes: RequestRoutes;
  timezone: "Australia/Sydney";
  business_days: number[];
  opening_hour: number;
  closing_hour: number;
  holidays: string[];
  payment_instructions_aud: string;
  payment_instructions_irt: string;
  payment_instructions_aud_fa: string;
  payment_instructions_irt_fa: string;
  payment_details_aud: FundingBankDetails;
  payment_details_irt: FundingBankDetails;
  priority_terms: string;
  priority_terms_fa: string;
};
export type SettingsRecord = { version: number; settings: RequestSettings };
export type PublicRequestSettings = Omit<RequestSettings, "payment_instructions_aud" | "payment_instructions_irt" | "payment_instructions_aud_fa" | "payment_instructions_irt_fa" | "payment_details_aud" | "payment_details_irt">;

export type QuoteInput = {
  rawAmount: number;
  /** Preserve which side the customer entered; legacy clients default to AUD. */
  amountCurrency?: "AUD" | "IRT";
  amountValue?: number;
  txType: "buy_aud" | "sell_aud";
  sourceOfFunds: string;
  reasonForTransfer: string;
  recipientId: string;
  promoCode?: string | null;
  paymentLink?: string | null;
  institutionName?: string;
  institutionId?: string;
  invoiceReference?: string;
  /** A hotel or flight payment, or money an institution returns for a payment we made. */
  serviceKind?: ServiceKind;
  refundFrom?: string;
  /** Code of the earlier Zarman transaction this refund belongs to, if the customer has it. */
  refundReference?: string;
  serviceTier: ServiceTier;
  locale: RequestLocale;
};
/** An institution payment Zarman already completed for this customer, so a refund can name it. */
export type InstitutionPayment = { id: string; reference_code: string; institution: string; amount_aud: number; paid_at: string };
export type QuoteSnapshot = {
  locale: RequestLocale;
  customer_request_type: "buy_aud" | "sell_aud";
  company_trade_type: "buy_aud" | "sell_aud";
  raw_amount_aud: number;
  equivalent_toman: number;
  applied_rate: number;
  base_fee_aud: number;
  priority_fee_aud: number;
  priority_fee_amount: number;
  funding_currency: "AUD" | "IRT";
  funding_total: number;
  recipient_amount: number;
  recipient_currency: "AUD" | "IRT";
  service_tier: ServiceTier;
  source_of_funds: string;
  reason_for_transfer: string;
  recipient_id: string | null;
  recipient_snapshot: Record<string, unknown>;
  sender_snapshot: { name: string; email: string };
  payment_link: string | null;
  institution_name: string | null;
  invoice_reference: string | null;
  promo_code: string | null;
  promo_snapshot: Record<string, unknown> | null;
  discount_amount: number;
  loyalty_discount: number;
  policy_version: number;
  policy_snapshot: PublicRequestSettings;
  rate_id: string;
  locked_amount_currency?: "AUD" | "IRT";
  locked_amount_value?: number;
  rounding_adjustment_toman?: number;
  base_rate?: number;
  loyalty_rate_discount?: number;
  promo_rate_discount?: number;
  admin_adjusted?: boolean;
  service_kind?: ServiceKind | null;
  refund_from?: string | null;
  refund_reference?: string | null;
};
export type RequestQuote = { id: string; user_id: string; snapshot: QuoteSnapshot; expires_at: string; created_at: string };
export type ExchangeRequest = {
  id: string;
  transaction_id: string;
  user_id: string;
  reference_code: string;
  status: RequestStatus;
  version: number;
  quote: QuoteSnapshot;
  accounting_overrides?: { applied_rate: number; base_fee_aud: number } | null;
  service_tier: ServiceTier;
  priority_fee_status: "not_applicable" | "unpaid" | "paid" | "refund_pending" | "refunded";
  funding_status: "unpaid" | "partial" | "confirmed" | "refund_pending" | "refunded";
  funding_received: number;
  payment_instructions: string | null;
  payment_instructions_fa: string | null;
  payment_details: FundingBankDetails | null;
  payment_approved_at: string | null;
  action_required: string | null;
  customer_action_required: string | null;
  owner_id: string | null;
  handling_due_at: string | null;
  handling_started_at: string | null;
  funding_due_at: string | null;
  ready_at: string | null;
  funds_confirmed_at: string | null;
  evidence_submitted_at: string | null;
  clearance_due_at: string | null;
  created_at: string;
  updated_at: string;
  pricing_pending_acceptance?: boolean;
  original_quote?: QuoteSnapshot | null;
};
export type RequestEvent = { id: string; request_id: string; sequence: number; event_type: string; status: RequestStatus; public_message: string | null; internal_message?: string | null; actor_id: string | null; created_at: string; send_email?: boolean };
export type RequestMessage = {
  id: string; request_id: string; event_id: string; event_sequence: number; sender_id: string;
  sender_role: "admin" | "customer"; body: string; send_email: boolean; created_at: string;
};
export type RequestMessageInput = { requestId: string; expectedVersion: number; commandKey: string; message: string; sendEmail?: boolean };
export type RequestMessageResult = { message: RequestMessage; request_version: number };
export type CompletionEmailState = { state: "sent" | "sending" | "not_sent" | "failed" | "interrupted"; deliveryId: string | null };
export type RequestDelivery = {
  id: string; event_id: string; request_id: string;
  // Legacy management rows remain in the immutable audit history only.
  audience: "customer" | "management"; recipient_email: string; locale: RequestLocale;
  status: string; attempts: number; last_error: string | null; created_at: string;
  first_attempt_at?: string | null; lease_expires_at?: string | null; provider_id?: string | null;
};
export type RequestReceipt = {
  id: string; request_id: string; original_name: string; content_type: string;
  size_bytes: number; sha256: string; uploaded_by: string; created_at: string; request_version?: number;
};
export type RequestFundingPayment = {
  id: string; request_id: string; payment_reference: string; amount: number | string;
  currency: "AUD" | "IRT"; account_id: string; created_at: string;
  original_amount?: number | string; corrected_at?: string | null; excluded?: boolean;
};
export type RequestDetail = { request: ExchangeRequest; events: RequestEvent[]; receipts: RequestReceipt[]; messages: RequestMessage[]; deliveries?: RequestDelivery[]; payments?: RequestFundingPayment[]; telegramDeliveries?: CustomerTelegramDelivery[]; telegramUnavailable?: boolean;
  /** Direct settlement: the transfers this customer makes instead of one payment to our account. */
  paymentLegs?: CustomerPaymentLeg[];
  /** Admin only: the mobile number in the customer's profile, as saved. */
  customerPhone?: string | null;
  /** A matched request cannot be cancelled online while another customer may be paying. */
  cancelLocked?: boolean };
/** One transfer the customer makes: to another customer's recipient (direct) or to our account. */
export type CustomerPaymentLeg = { id: string; currency: "AUD" | "IRT"; amount: number; account: FundingBankDetails; direct: boolean;
  /** Receipts the customer sent for this transfer. */
  receiptIds: string[] };
export type RequestMatchParty = {
  requestId: string; reference: string; name: string; recipientName: string; role: "anchor" | "counterpart";
  status: RequestStatus; approved: boolean; fundedAt: string | null;
  /** Their money had arrived before the match: they make no further transfer. */
  prefunded: boolean;
  fundingTotal: number; fundingCurrency: "AUD" | "IRT"; recipientAmount: number; recipientCurrency: "AUD" | "IRT";
};
export type RequestMatchLeg = {
  id?: string; payerRequestId: string; payeeRequestId: string | null; currency: "AUD" | "IRT"; amount: number;
  account: FundingBankDetails; verifiedAt?: string | null; receivedAccountId?: string | null; receiptIds?: string[];
  /** Every request this transfer pays, when several share one recipient account. */
  payeeRequestIds?: string[];
  /** What was agreed, once an admin recorded a different amount. */
  agreedAmount?: number | null;
  /** The recorded transfers behind one merged transfer. */
  parts?: Array<{ id: string; amount: number; payeeRequestId: string | null }>;
};
export type RequestMatchView = {
  id: string; status: "active" | "settled" | "released"; anchorRequestId: string; releaseReason: string | null;
  parties: RequestMatchParty[]; legs: RequestMatchLeg[];
};
export type RequestMatchOption = {
  counterpartIds: string[]; parties: RequestMatchParty[]; legs: RequestMatchLeg[];
  transfersByRequest: Record<string, number>; shortfallByRequest: Record<string, number>; transfers: number;
  /** What each request brings, the payer first: the page recalculates the transfers when an amount is edited. */
  sides: MatchSide[];
};
export type RequestMatchContext = {
  /** False until the direct settlement migration is installed. */
  available: boolean;
  match: RequestMatchView | null;
  /** A second match: another customer pays this request's recipient after its own payment was used in `match`. */
  also: RequestMatchView | null;
  options: RequestMatchOption[];
  /** Why this request cannot start a match, if it cannot. */
  ineligible: string | null;
  waitMinutesLeft: number;
  /** Opposite requests left out because they were already used in a match. */
  lockedCount: number;
  /** Customers waiting for approval who could pay this request's recipient (approve from their page). */
  possibleAnchors: Array<{ requestId: string; reference: string; name: string }>;
  /** Approved customers who have not paid yet: their recipient can be matched once their payment is confirmed. */
  toConfirm: Array<{ requestId: string; reference: string; name: string; amount: number; currency: "AUD" | "IRT"; receiptSent: boolean }>;
  directSettlementAccounts: { AUD: string | null; IRT: string | null };
  /** False until migration 20261226_81 is installed: the amounts are then fixed, as agreed. */
  amountsEditable: boolean;
};
export type RequestMutationInput = {
  requestId: string;
  expectedVersion: number;
  commandKey: string;
  action: RequestCommand;
  sendEmail?: boolean;
  payload?: {
    message?: string;
    payment_reference?: string;
    received_amount?: number;
    received_currency?: "AUD" | "IRT";
    settlement_reference?: string;
    payer_account_id?: string;
    receiver_account_id?: string;
    transfer_method?: string;
    refund_reference?: string;
    refund_kind?: "priority" | "principal";
    honour_quote?: boolean;
    /** Administrator-confirmed replacements, not incremental deposits. */
    final_funding_total?: number;
    final_recipient_amount?: number;
    /** Correct existing records; amount zero excludes a mistaken/duplicate entry. */
    payment_corrections?: Array<{ payment_id: string; amount: number }>;
    /** Admin-only accounting terms recorded with confirm_funds; customer amounts stay unchanged. */
    accounting_rate?: number;
    accounting_fee_aud?: number;
    /** Direct settlement forms: accounts come from the match, not from the admin's picks. */
    direct_settlement?: boolean;
    /** Admin's two checks on a direct payment, which never shows in our own bank: who paid, and that it arrived. */
    payer_name_checked?: boolean;
    arrival_confirmed?: boolean;
    /** Direct settlement: what really arrived in each account of this customer; 0 when a transfer was not made. */
    leg_amounts?: Array<{ id: string; amount: number }>;
    /** Our account that received the customer's transfer to us, in a direct settlement. */
    own_account_id?: string;
    /** Our account that paid the part of the payout the other customers did not cover. */
    shortfall_account_id?: string;
  };
};
