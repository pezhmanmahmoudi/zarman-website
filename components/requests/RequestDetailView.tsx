"use client";

import { calcEquivalentTomanForRequestType, toCompanyTradeType } from "@/lib/pricing";
import { SERVICE_FEES, serviceFeeAud } from "@/lib/service-fees";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Clock3, Download, ExternalLink, Mail, RefreshCw, Trash2 } from "lucide-react";
import { approveRequestWithMatch, deleteAdminRequest, getAdminRequest, getMyRequest, getRequestBankAccounts, mutateAdminRequest, mutateMyRequest, retryAdminRequestEmail } from "@/app/actions/request.actions";
import { activeMatchFor, matchApprovalBlocked, MatchApprovalNotice, MatchCard, MatchChooser, MatchFundingRows, MatchRecipientAmount, MatchLoadNotice, MatchPayout, matchPaymentChecks, matchPayoutAmount, MatchPayoutBadge, matchPayoutBlocked, receiptAccounts, useRequestMatch, editedMatchOption, matchFundingEdit, matchRestEdit, type MatchAmounts } from "./RequestMatchPanels";
import type { ExchangeRequest, RequestCommand, RequestDetail, RequestMutationInput } from "@/lib/requests/types";
import { isRequestConflict, REQUEST_CONFLICT_MESSAGE } from "@/lib/requests/conflicts";
import { feeLabel, requestDate, requestLabel, requestMoney, requestError, isRequestTerminal, type RequestLocale } from "./request-labels";
import { customerPhone } from "@/lib/requests/customer-phone";
import { canRetryRequestEmail, getRequestJourney, requestActivityLabel, requestEmailStatus, requestEventSteps, requestMilestones, requestStageLabel, REQUEST_STEP_BY_MILESTONE } from "@/lib/requests/journey";
import { isExchangeRate, isMoney } from "@/lib/requests/validation";
import { localiseAmountDraft, normaliseAmountDigits } from "@/lib/numbers";
import { RequestPricingSummary } from "./RequestPricingSummary";
import { CompletedTransactionEditor } from "@/components/admin/transactions/CompletedTransactionEditor";
import { RequestPaymentAccount } from "./RequestPaymentAccount";
import { AdminCopyButton, AdminCopyRow } from "./AdminCopyField";
import { SelectBox } from "@/components/ui/SelectBox/SelectBox";
import { sortBankAccountsByPriority } from "@/lib/bank-account-ordering";
import { ComplianceBadge, RequestComplianceDetails, complianceNeedsAction, useRequestCompliance } from "@/components/admin/compliance/RequestCompliancePanel";
import { RequestReceiptUpload } from "./RequestReceiptUpload";
import { RequestAdminMessageBanner, RequestConversation } from "./RequestConversation";
import { supabase } from "@/lib/supabase";
import { DashboardButton } from "@/components/dashboard/dashboard-ui";
import { DASHBOARD_AUTO_REFRESH_MS, dashboardRefreshDue } from "@/lib/dashboard/refresh-policy";
import { TelegramEventLine, TelegramUnavailableNote } from "./TelegramDeliveryActivity";
import styles from "@/styles/requests/Requests.module.css";
import workspace from "@/styles/requests/RequestWorkspace.module.css";
import customer from "@/styles/requests/RequestCustomerDetail.module.css";

// Customer-only views (progress, payment instructions, Telegram settings) carry the dashboard's
// animation libraries. Loading them on demand keeps those libraries out of the admin page; the
// customer page starts fetching them on mount, well before the request details arrive.
const customerViews = {
  progress: () => import("./RequestProgress").then(module => module.RequestProgress),
  payment: () => import("./RequestPaymentInstructions").then(module => module.RequestPaymentInstructions),
  summary: () => import("./RequestTransactionSummary").then(module => module.RequestTransactionSummary),
  telegram: () => import("@/components/dashboard/TelegramNotifications").then(module => module.TelegramNotifications),
  lottie: () => import("@/components/dashboard/DashboardLottieScene").then(module => module.DashboardLottieScene),
};
const RequestProgress = dynamic(customerViews.progress);
const RequestPaymentInstructions = dynamic(customerViews.payment);
const RequestTransactionSummary = dynamic(customerViews.summary);
const TelegramNotifications = dynamic(customerViews.telegram);
const DashboardLottieScene = dynamic(customerViews.lottie);

// Active bank accounts rarely change: read them once per tab (5 min) instead of on every transaction.
// Each server action also queues navigation behind it, so skipping repeat reads keeps Back responsive.
const BANK_ACCOUNTS_TTL_MS = 5 * 60_000;
let bankAccountsCache: { at: number; result: ReturnType<typeof getRequestBankAccounts> } | null = null;
function loadBankAccounts() {
  if (!bankAccountsCache || Date.now() - bankAccountsCache.at > BANK_ACCOUNTS_TTL_MS) {
    const entry = { at: Date.now(), result: getRequestBankAccounts() };
    bankAccountsCache = entry;
    entry.result.then(result => { if (result.error && bankAccountsCache === entry) bankAccountsCache = null; }, () => { if (bankAccountsCache === entry) bankAccountsCache = null; });
  }
  return bankAccountsCache.result;
}

const commandLabels: Record<RequestCommand, [string, string]> = {
  reopen: ["Reopen request", "بازگشایی درخواست"], undo_approval: ["Undo approval", "برگرداندن به قبل از تأیید"],
  review: ["Start review", "شروع بررسی"], request_info: ["Request information", "درخواست اطلاعات"], respond: ["Send response", "ارسال پاسخ"],
  await_funds: ["Approve request", "تأیید درخواست"], confirm_funds: ["Confirm funds received", "تأیید دریافت وجه"],
  correct_funds: ["Save correction & continue", "ثبت اصلاح و ادامه"],
  finalize_funds: ["Confirm funds received", "تأیید دریافت وجه"],
  resume_funded_request: ["Approve funded request", "تأیید درخواست تأمین‌شده"],
  start_processing: ["Approve & start processing", "تأیید و شروع پردازش"], record_uncertain_payout: ["Reconcile payout", "بررسی نتیجه پرداخت"],
  complete: ["Reconcile & complete", "تطبیق و تکمیل حواله"], reconcile_complete: ["Reconcile & complete", "تطبیق و تکمیل حواله"], cancel: ["Cancel request", "لغو درخواست"], reject: ["Reject request", "رد درخواست"],
  confirm_refund: ["Approve returned refund", "تأیید بازپرداخت"], payment_evidence: ["Add payment reference", "ثبت شماره پیگیری واریز"],
};

function allowedCommands(request: ExchangeRequest, admin: boolean, hasPayments = false): RequestCommand[] {
  const commands: RequestCommand[] = [];
  const hasPrincipalRefund = ["refund_pending", "refunded"].includes(request.funding_status);
  const hasRefund = hasPrincipalRefund || ["refund_pending", "refunded"].includes(request.priority_fee_status);
  if (admin) {
    if (request.status === "rejected" && !hasPayments && request.funding_status === "unpaid"
      && Number(request.funding_received) === 0 && !request.funds_confirmed_at && !request.ready_at && !request.handling_started_at
      && ["unpaid", "not_applicable"].includes(request.priority_fee_status)) commands.push("reopen");
    if (["submitted", "under_review", "awaiting_funds", "action_required", "ready"].includes(request.status)) commands.push("request_info");
    if (!request.pricing_pending_acceptance && !hasRefund && !hasPayments && request.funding_status === "unpaid" && Number(request.funding_received) === 0 && ["submitted", "under_review", "action_required"].includes(request.status)) commands.push("await_funds");
    if ((request.payment_approved_at || request.pricing_pending_acceptance) && !hasRefund
      && ["unpaid", "partial", "confirmed"].includes(request.funding_status)
      && ["unpaid", "not_applicable"].includes(request.priority_fee_status)
      && ["submitted", "under_review", "awaiting_funds", "action_required", "ready", "expired"].includes(request.status)) commands.push("finalize_funds");
    if (!commands.includes("finalize_funds") && !hasPrincipalRefund && request.funding_status === "confirmed" && ["under_review", "action_required"].includes(request.status)) commands.push("resume_funded_request");
    if (getRequestJourney(request).readyForSettlement) commands.push("reconcile_complete");
    if (request.status === "processing") commands.push("record_uncertain_payout");
    if (["processing", "reconciliation"].includes(request.status)) commands.push("complete");
    // Back to Request approval while the customer has neither paid nor sent a receipt.
    if (request.payment_approved_at && !request.pricing_pending_acceptance && !request.evidence_submitted_at && !hasRefund && !hasPayments
      && request.funding_status === "unpaid" && Number(request.funding_received) === 0 && !request.funds_confirmed_at && !request.ready_at && !request.handling_started_at
      && ["unpaid", "not_applicable"].includes(request.priority_fee_status)
      && ["submitted", "under_review", "action_required", "awaiting_funds"].includes(request.status)) commands.push("undo_approval");
    if (!isRequestTerminal(request.status) && !["processing", "reconciliation"].includes(request.status)) commands.push("reject");
    if (request.priority_fee_status === "refund_pending" || request.funding_status === "refund_pending") commands.push("confirm_refund");
  } else {
    if (!getRequestJourney(request).fundsReceived && ["submitted", "under_review", "action_required", "awaiting_funds", "ready"].includes(request.status)) commands.push("cancel");
  }
  return commands;
}

function recommendedCommand(request: ExchangeRequest, commands: RequestCommand[]): RequestCommand | undefined {
  if (commands.includes("reopen")) return "reopen";
  if (commands.includes("confirm_refund")) return "confirm_refund";
  if (commands.includes("finalize_funds") && request.status !== "ready") return "finalize_funds";
  if (getRequestJourney(request).customerActionRequired) return undefined;
  const order: RequestCommand[] = ["resume_funded_request", "reconcile_complete", "complete", ...(request.payment_approved_at && request.evidence_submitted_at ? ["confirm_funds" as const] : []), "await_funds"];
  return order.find(command => commands.includes(command));
}

export function RequestDetailView({ id, admin = false, locale = "en", initialIntent }: { id: string; admin?: boolean; locale?: RequestLocale; initialIntent?: "reject" | "email" }) {
  const fa = locale === "fa";
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [action, setAction] = useState<RequestCommand | "">(admin && initialIntent === "reject" ? "reject" : "");
  const [message, setMessage] = useState("");
  const [sendEmail, setSendEmail] = useState(false);
  // null = use the prefilled default derived from the request.
  const [receivedAmount, setReceivedAmount] = useState<string | null>(null);
  const [accountingFee, setAccountingFee] = useState<string | null>(null);
  const [accountingRate, setAccountingRate] = useState<string | null>(null);
  const [receivedCurrency, setReceivedCurrency] = useState<"AUD" | "IRT" | "">("");
  const [payerAccount, setPayerAccount] = useState("");
  const [receiverAccount, setReceiverAccount] = useState("");
  const [fundingAccount, setFundingAccount] = useState("");
  const [refundAccount, setRefundAccount] = useState("");
  const [honourQuote, setHonourQuote] = useState(false);
  const [transferMethod, setTransferMethod] = useState<"free" | "pol" | "paya" | "satna">("free");
  const [refundKind, setRefundKind] = useState<"priority" | "principal">("priority");
  const [refundReference, setRefundReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [accounts, setAccounts] = useState<Array<{ id: string; account_name: string; currency: string }>>([]);
  const [validation, setValidation] = useState<{ field: string; message: string } | null>(null);
  const [differentCurrency, setDifferentCurrency] = useState(false);
  const [separateDeposit, setSeparateDeposit] = useState(false);
  const [savedDeposit, setSavedDeposit] = useState<{ requestId: string; amount: number; currency: "AUD" | "IRT"; version: number } | null>(null);
  const [retryingEmail, setRetryingEmail] = useState<string | null>(null);
  const [finalRecipient, setFinalRecipient] = useState<string | null>(null);
  // Direct settlement: undefined = the recommended (first) option; null = no match.
  const [matchChoice, setMatchChoice] = useState<number | null | undefined>(undefined);
  const [ownAccount, setOwnAccount] = useState("");
  const [shortfallAccount, setShortfallAccount] = useState("");
  // Direct settlement amounts: empty = the maximum of each account when choosing a match, and the agreed amounts later.
  const [matchAmounts, setMatchAmounts] = useState<MatchAmounts>({});
  const [receivedLegs, setReceivedLegs] = useState<MatchAmounts>({});
  const [restAmount, setRestAmount] = useState<string | null>(null);
  const [arrivalConfirmed, setArrivalConfirmed] = useState(false);
  const emailRetryPending = useRef(false);
  const pending = useRef(false);
  const attempt = useRef<{ signature: string; key: string; expectedVersion: number } | null>(null);
  const intentFocused = useRef(false);
  const lastRefresh = useRef(0), refreshPending = useRef(false);
  const refreshQueued = useRef(false);
  const conflictedVersion = useRef<{ requestId: string; version: number } | null>(null);

  // A row shortcut only opens the existing form. Allowed commands, confirmation,
  // version checks and the user's explicit submit still govern every mutation.
  useEffect(() => {
    if (!admin || loading || !detail?.request.id || !initialIntent || intentFocused.current) return;
    const target = document.getElementById(initialIntent === "email" ? "request-conversation" : "request-action-panel");
    if (!target) return;
    intentFocused.current = true;
    target.scrollIntoView({ block: "start" });
    target.querySelector<HTMLElement>("textarea")?.focus({ preventScroll: true });
  }, [admin, loading, detail?.request.id, initialIntent]);

  const refresh: () => Promise<void> = useCallback(async () => {
    if (refreshPending.current) { refreshQueued.current = true; return; }
    refreshPending.current = true; lastRefresh.current = Date.now();
    setRefreshing(true);
    try {
      const result = await (admin ? getAdminRequest(id) : getMyRequest(id));
      if (result.error) setError(result.error);
      else if (result.data) {
        const latest = result.data;
        setDetail(current => current?.request.id === latest.request.id && current.request.version > latest.request.version ? current : latest);
        setSavedDeposit(saved => saved && saved.requestId === latest.request.id && latest.request.version >= saved.version && latest.payments?.some(payment => payment.currency === saved.currency && Number(payment.amount) === saved.amount) ? null : saved);
        setError("");
      }
    } catch { setError(fa ? "دریافت وضعیت ممکن نشد. دوباره تلاش کنید." : "Could not load the latest status. Please try again."); }
    finally {
      refreshPending.current = false; setLoading(false); setRefreshing(false);
      if (refreshQueued.current) { refreshQueued.current = false; void refresh(); }
    }
  }, [id, admin, fa]);

  const autoRefresh = useCallback(() => {
    if (document.visibilityState === "visible" && !pending.current && dashboardRefreshDue(lastRefresh.current)) void refresh();
  }, [refresh]);

  useEffect(() => {
    void refresh();
    if (admin) return;
    const timer = window.setInterval(autoRefresh, DASHBOARD_AUTO_REFRESH_MS);
    const onFocusOrVisible = autoRefresh;
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", onFocusOrVisible); document.removeEventListener("visibilitychange", onFocusOrVisible); };
  }, [admin, refresh, autoRefresh]);

  useEffect(() => {
    if (admin || typeof supabase.channel !== "function") return;
    const channel = supabase
      .channel(`request-status:${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "exchange_request_realtime_signals", filter: `request_id=eq.${id}` }, () => {
        autoRefresh();
      })
      .subscribe();
    return () => { if (typeof supabase.removeChannel === "function") void supabase.removeChannel(channel); };
  }, [admin, id, autoRefresh]);

  useEffect(() => {
    if (admin) return;
    for (const load of Object.values(customerViews)) void load();
  }, [admin]);

  useEffect(() => {
    if (!admin) return;
    loadBankAccounts().then(result => {
      if (result.data) setAccounts(result.data.map(account => ({ ...account, id: String(account.id) })));
      else if (result.error) setError(result.error);
    }).catch(() => setError("Could not load bank accounts."));
  }, [admin]);

  useEffect(() => { setConfirmed(false); setArrivalConfirmed(false); }, [detail?.request.version]);
  useEffect(() => { if (validation?.field === "submission") document.getElementById("request-form-feedback")?.focus(); }, [validation]);

  async function retryEmail(deliveryId: string) {
    if (!admin || emailRetryPending.current) return;
    emailRetryPending.current = true; setRetryingEmail(deliveryId); setError("");
    try {
      const result = await retryAdminRequestEmail({ requestId: id, deliveryId });
      if (result.error) setError(result.error);
      else if (result.data) {
        const update = result.data;
        setDetail(current => current && current.request.id === id ? { ...current, deliveries: current.deliveries?.map(delivery => delivery.id === update.id ? { ...delivery, ...update } : delivery) } : current);
        setNotice(update.status === "pending"
          ? (fa ? "تلاش مجدد برای ارسال ایمیل مشتری ثبت شد. برای دیدن نتیجه روی «به‌روزرسانی» بزنید." : "Customer email retry queued. Click Refresh to check delivery.")
          : (fa ? "نتیجه ارسال قبلی باید در سرویس ایمیل بررسی شود." : "Check the previous attempt in the email service before sending again."));
      }
    } catch { setError(fa ? "تلاش مجدد ثبت نشد. وضعیت را به‌روزرسانی کنید." : "Retry was not confirmed. Refresh the delivery history."); }
    finally { emailRetryPending.current = false; setRetryingEmail(null); }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || !currentAction || pending.current) return;
    // A failed/queued refresh must not unlock the rejected version, even if an
    // old submit callback fires again before React renders the new state.
    if (conflictedVersion.current?.requestId === id && detail.request.version <= conflictedVersion.current.version) {
      setError(REQUEST_CONFLICT_MESSAGE);
      setValidation({ field: "submission", message: requestError(REQUEST_CONFLICT_MESSAGE, locale) });
      return;
    }
    const invalid = (field: string, explanation: string) => {
      setValidation({ field, message: explanation });
      event.currentTarget?.querySelector<HTMLElement>(`#request-${field}`)?.focus();
    };
    if (currentAction === "confirm_funds") {
      if (!isMoney(Number(receivedAmountValue)) || (fundingCurrency === "IRT" && !Number.isInteger(Number(receivedAmountValue)))) return invalid("received-amount", fundingCurrency === "IRT" ? (fa ? "مبلغ دریافتی را به تومان و بدون اعشار وارد کنید." : "Enter the cleared amount in whole Toman (IRT).") : (fa ? "مبلغ دریافت‌شده به دلار استرالیا را با حداکثر دو رقم اعشار وارد کنید." : "Enter the cleared amount in AUD, with up to two decimal places."));
      if (showAccountingTerms && !(accountingFeeValue.trim() !== "" && (Number(accountingFeeValue) === 0 || isMoney(Number(accountingFeeValue), 100_000)))) return invalid("accounting-fee", "Enter the fee in AUD (0 or more, up to two decimal places).");
      if (showAccountingTerms && !isMoney(Number(accountingRateValue), 100_000_000)) return invalid("accounting-rate", "Enter the exchange rate in Toman per AUD.");
      if (!fundingAccount) return invalid("funding-account", fa ? "حسابی که وجه در آن تسویه شده را انتخاب کنید." : `Select the ${currencyLabel(fundingCurrency)} account that received the cleared deposit.`);
    }
    if (currentAction === "finalize_funds" && matchedFunding) {
      if (!accountingFeeValue.trim() || !(Number(accountingFeeValue) === 0 || isMoney(Number(accountingFeeValue), 100_000))) return invalid("accounting-fee", "Enter a valid fee in AUD (0 or more).");
      if (!isExchangeRate(Number(accountingRateValue))) return invalid("accounting-rate", "Enter a valid exchange rate.");
      if (fundingEdit?.issue) return invalid("match-amounts", fundingEdit.issue);
      if (fundingEdit?.recipientIssue) return invalid("match-amounts", fundingEdit.recipientIssue);
      if ((fundingEdit ? fundingEdit.ownReceived : matched?.ownLeg) && !ownAccountValue) return invalid("own-account", "Select the account that received the transfer to our account.");
    }
    if (currentAction === "finalize_funds" && !matchedFunding) {
      if (!isMoney(Number(finalFundingValue)) || (expectedCurrency === "IRT" && !Number.isInteger(Number(finalFundingValue)))) return invalid("final-funding", fa ? "مبلغ نهایی پرداخت مشتری را وارد کنید؛ تومان بدون اعشار است." : "Enter the final customer payment; Toman must be a whole number.");
      if (!isMoney(Number(finalRecipientValue)) || (detail.request.quote.recipient_currency === "IRT" && !Number.isInteger(Number(finalRecipientValue)))) return invalid("final-recipient", fa ? "مبلغ نهایی دریافتی گیرنده را وارد کنید؛ تومان بدون اعشار است." : "Enter the final recipient amount; Toman must be a whole number.");
      if (!fundingAccountValue) return invalid("funding-account", fa ? "حساب دریافت‌کننده را انتخاب کنید." : "Select the account that received the customer payment.");
      if (!accountingFeeValue.trim() || !(Number(accountingFeeValue) === 0 || isMoney(Number(accountingFeeValue), 100_000))) return invalid("accounting-fee", "Enter a valid fee in AUD (0 or more).");
      if (!isExchangeRate(Number(accountingRateValue))) return invalid("accounting-rate", "Enter a valid exchange rate.");
    }
    if (currentAction === "resume_funded_request" && !honourQuote) return invalid("honour-quote", fa ? "پس از بررسی، نرخ پذیرفته‌شده را تأیید کنید." : "Confirm the accepted quote after completing the checks.");
    if (currentAction === "await_funds" && editedMatch?.issue) return invalid("match-amounts", editedMatch.issue);
    if (matchedPayout && restEdit?.issue) return invalid("match-amounts", restEdit.issue);
    if (matchedPayout && restToPay > 0 && !shortfallAccount) return invalid("shortfall-account", "Select the account you paid the rest from.");
    if (payoutBlocked) return invalid("confirmation", matchLoading ? "Wait until the match check finishes." : "Complete this request after the other customer's payment is verified.");
    if (approvalBlocked) return invalid("confirmation", matchLoading ? "Wait until the match check finishes." : "Approve this request after the matched Toman payment is verified.");
    if (["complete", "reconcile_complete"].includes(currentAction) && !matchedPayout) {
      if (!payerAccount) return invalid("payer-account", "Select the account used for the recipient payment.");
      if (!receiverAccount) return invalid("receiver-account", "Select the account that collected the customer funds.");
      if (payerAccount === receiverAccount) return invalid("receiver-account", "Choose the separate collection account.");
    }
    if (currentAction === "confirm_refund") {
      if (!refundReference.trim() || refundReference.trim().length > 200) return invalid("refund-reference", "Enter the bank reference for the returned funds.");
      if (!refundAccount) return invalid("refund-account", "Select the account debited for the refund.");
    }
    if (messageRequired && (message.trim().length < 3 || message.trim().length > 2000)) return invalid("action-message", fa ? "دلیل یا پیام را با حداقل سه نویسه وارد کنید." : "Enter a message or reason of at least 3 characters.");
    if (matchedFunding && !confirmed) return invalid("confirmation", "Check the amounts and the payer's name on every receipt, then tick the first box.");
    if (matchedFunding && !arrivalConfirmed) return invalid("arrival", "Ask if the money arrived, then tick the second box.");
    if (!confirmed) return invalid("confirmation", currentAction === "confirm_funds" ? (fa ? "وجه تسویه‌شده را در حساب بانکی بررسی کرده و گزینه تأیید را انتخاب کنید." : "Check the bank account, then tick the cleared-funds verification.") : (fa ? "پس از بررسی، گزینه تأیید را انتخاب کنید." : "Review the details, then tick the approval confirmation."));
    setValidation(null);
    const submittedAction = currentAction;
    const payload: NonNullable<RequestMutationInput["payload"]> = {};
    if (message.trim()) payload.message = message.trim();
    const submittedAmount = Number(receivedAmountValue);
    if (submittedAction === "confirm_funds") { payload.received_amount = submittedAmount; payload.received_currency = fundingCurrency; payload.receiver_account_id = fundingAccount; }
    if (submittedAction === "confirm_funds" && showAccountingTerms) { payload.accounting_fee_aud = Number(accountingFeeValue); payload.accounting_rate = Number(accountingRateValue); }
    if (submittedAction === "finalize_funds" && matchedFunding) {
      payload.direct_settlement = true; payload.payer_name_checked = confirmed; payload.arrival_confirmed = arrivalConfirmed;
      if (fundingEdit ? fundingEdit.ownReceived : matched?.ownLeg) payload.own_account_id = ownAccountValue;
      if (fundingEdit?.changed) payload.leg_amounts = fundingEdit.legAmounts;
      if (fundingEdit?.recipientChanged) payload.final_recipient_amount = fundingEdit.recipient;
      payload.accounting_fee_aud = Number(accountingFeeValue); payload.accounting_rate = Number(accountingRateValue);
    }
    if (submittedAction === "finalize_funds" && !matchedFunding) {
      payload.final_funding_total = Number(finalFundingValue); payload.final_recipient_amount = Number(finalRecipientValue);
      payload.receiver_account_id = fundingAccountValue;
      payload.accounting_fee_aud = Number(accountingFeeValue); payload.accounting_rate = Number(accountingRateValue);
    }
    if (submittedAction === "resume_funded_request") payload.honour_quote = honourQuote;
    if (["complete", "reconcile_complete"].includes(submittedAction) && matchedPayout) {
      payload.direct_settlement = true;
      if (restToPay > 0) payload.shortfall_account_id = shortfallAccount;
      if (restEdit?.changed) payload.final_recipient_amount = restEdit.recipient;
    }
    if (["complete", "reconcile_complete"].includes(submittedAction) && !matchedPayout) { payload.payer_account_id = payerAccount; payload.receiver_account_id = receiverAccount; payload.transfer_method = bankTransferMethod; }
    if (submittedAction === "confirm_refund") { payload.refund_kind = activeRefundKind; payload.refund_reference = refundReference.trim(); payload.payer_account_id = refundAccount; }
    const input = { requestId: id, action: submittedAction, payload, ...(admin ? { sendEmail } : {}) };
    const chosenMatch = submittedAction === "await_funds" ? editedMatch?.option ?? null : null;
    const amounts = chosenMatch ? editedMatch?.limits ?? [] : [];
    const signature = JSON.stringify({ ...input, match: chosenMatch?.counterpartIds ?? null, amounts });
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID(), expectedVersion: detail.request.version };
    pending.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const result = chosenMatch
        ? await approveRequestWithMatch({ requestId: id, expectedVersion: attempt.current.expectedVersion, commandKey: attempt.current.key, sendEmail, counterpartIds: chosenMatch.counterpartIds,
          expectedLegs: chosenMatch.legs.map(leg => ({ payerRequestId: leg.payerRequestId, payeeRequestId: leg.payeeRequestId, currency: leg.currency, amount: leg.amount })), ...(amounts.length ? { amounts } : {}) })
        : await (admin ? mutateAdminRequest : mutateMyRequest)({ ...input, commandKey: attempt.current.key, expectedVersion: attempt.current.expectedVersion });
      if (result.error) {
        if (isRequestConflict(result)) {
          conflictedVersion.current = { requestId: id, version: attempt.current.expectedVersion };
          attempt.current = null;
          setConfirmed(false);
          await refresh();
        }
        const explanation = isRequestConflict(result) ? REQUEST_CONFLICT_MESSAGE : result.error;
        setError(explanation);
        setValidation({ field: "submission", message: requestError(explanation, locale) });
        return;
      }
      else if (result.data) {
        const updated = result.data;
        setDetail(current => current && current.request.id === updated.id && current.request.version <= updated.version ? {
          ...current, request: updated,
          ...(submittedAction === "finalize_funds" ? { payments: [] } : {}),
        } : current);
        attempt.current = null; setAction(""); setMessage(""); setConfirmed(false); setArrivalConfirmed(false); setHonourQuote(false);
        setReceivedAmount(null); setAccountingFee(null); setAccountingRate(null); setPayerAccount(""); setReceiverAccount(""); setFundingAccount(""); setRefundAccount(""); setRefundReference("");
        setDifferentCurrency(false); setSeparateDeposit(false); setReceivedCurrency("");
        setFinalRecipient(null); setMatchChoice(undefined); setOwnAccount(""); setShortfallAccount("");
        setMatchAmounts({}); setReceivedLegs({}); setRestAmount(null);
        if (admin) void reloadMatch();
        if (submittedAction === "confirm_funds") {
          setSavedDeposit({ requestId: updated.id, amount: submittedAmount, currency: fundingCurrency, version: updated.version });
          const outstanding = Math.max(0, Number(updated.quote.funding_total) - Number(updated.funding_received));
          setNotice(fundingCurrency !== updated.quote.funding_currency
            ? `Deposit recorded in ${currencyLabel(fundingCurrency)}. This request expects ${currencyLabel(updated.quote.funding_currency)}; confirm the final amounts to continue.`
            : getRequestJourney(updated).readyForSettlement ? "Funds received. Ready for destination reconciliation."
            : Number(updated.funding_received) > Number(updated.quote.funding_total) ? "The recorded total exceeds the expected payment. Correct the recorded deposits if an entry is duplicated."
            : updated.funding_status === "partial" ? `Partial payment recorded. ${requestMoney(outstanding, updated.quote.funding_currency, locale)} still to collect.`
            : "Deposit recorded. The request remains on hold for review.");
        } else if (submittedAction === "finalize_funds") {
          setSavedDeposit({ requestId: updated.id, amount: Number(payload.final_funding_total ?? updated.quote.funding_total), currency: updated.quote.funding_currency, version: updated.version });
          setNotice(fa ? "مبالغ نهایی جایگزین شد. درخواست آمادهٔ تسویه است." : "Final amounts saved. Ready for destination settlement.");
        } else if (submittedAction === "reopen") {
          setNotice(fa ? "درخواست بازگشایی شد و آمادهٔ بررسی و تأیید است." : "Request reopened. Continue with review and approval.");
        } else if (submittedAction === "undo_approval") {
          setNotice(fa ? "تأیید برداشته شد و درخواست به مرحلهٔ تأیید برگشت." : "Approval undone. The request is back in Request approval.");
        } else setNotice(fa ? "تغییرات ثبت شد." : "Update saved.");
        if (admin && sendEmail) setNotice(saved => `${saved} ${fa ? "ارسال ایمیل در پس‌زمینه ادامه دارد؛ برای دیدن آخرین وضعیت در سابقه ایمیل، روی «به‌روزرسانی» بزنید." : "Email delivery continues in the background. Click Refresh to update its status in Activity & email history."}`);
        // The committed response already supplies the new version and next step.
        // Refresh supplementary records without holding the action form open.
        void refresh();
      } else {
        const unconfirmed = fa ? "ثبت تأیید نشد. دوباره تلاش کنید." : "The update was not confirmed. Please retry.";
        setError(unconfirmed); setValidation({ field: "submission", message: unconfirmed });
      }
    } catch {
      const unconfirmed = fa ? "ثبت تأیید نشد. دوباره تلاش کنید." : "The update was not confirmed. Please retry.";
      setError(unconfirmed); setValidation({ field: "submission", message: unconfirmed });
    }
    finally { pending.current = false; setBusy(false); }
  }

  const request = detail?.request;
  const phone = admin ? customerPhone(detail?.customerPhone) : null;
  const compliance = useRequestCompliance(admin ? id : undefined, request?.version, admin);
  const { context: matchContext, error: matchError, reload: reloadMatch } = useRequestMatch(admin ? id : undefined, request?.version, admin);
  const [complianceOpen, setComplianceOpen] = useState<boolean | null>(null);
  const showCompliance = complianceOpen ?? complianceNeedsAction(compliance);
  const openCompliance = () => {
    setComplianceOpen(true);
    window.setTimeout(() => document.getElementById("request-compliance")?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
  };
  const visibleSavedDeposit = savedDeposit?.requestId === request?.id ? savedDeposit : null;
  const payments = admin ? detail?.payments || [] : [];
  const hasMismatchedDeposit = payments.some(payment => !payment.excluded && payment.currency !== request?.quote.funding_currency) || !!(visibleSavedDeposit && visibleSavedDeposit.currency !== request?.quote.funding_currency);
  const matched = admin && request ? activeMatchFor(matchContext, request.id) : null;
  // Another customer pays this recipient, so the money received can be neither re-entered nor returned.
  const matchedPrefunded = !!matched?.recipientMatched;
  // Undoing an approval releases its direct settlement, which is possible only before anyone in it paid or was approved after this customer.
  const matchMoved = !!matched?.active && !matched.match.parties.every(party => party.prefunded || (!party.fundedAt && (party.requestId === request?.id || !party.approved)));
  const matchedWith = matched?.active ? matched.match.parties.filter(party => party.requestId !== request?.id).map(party => party.reference) : [];
  const commands = request ? allowedCommands(request, admin, payments.length > 0).filter(command => !(matchedPrefunded && ["finalize_funds", "reject"].includes(command)) && !(matchMoved && command === "undo_approval")).filter(command => !(hasMismatchedDeposit && ["await_funds", "resume_funded_request"].includes(command)) && !(command === "cancel" && detail?.cancelLocked)) : [];
  const recommended = admin && request ? recommendedCommand(request, commands) : undefined;
  const selectedAction = commands.includes(action as RequestCommand) ? action : recommended || "";
  const currentAction = selectedAction === "confirm_funds" && hasMismatchedDeposit && !separateDeposit ? "" : selectedAction;
  const otherCommands = commands.filter(command => command !== recommended && !(command === "confirm_funds" && hasMismatchedDeposit));
  const referenceRequired = currentAction === "confirm_funds";
  const matchedFunding = !!matched?.active && currentAction === "finalize_funds";
  const matchedPayout = !!matched?.active && ["complete", "reconcile_complete"].includes(currentAction);
  const selectedMatch = admin && currentAction === "await_funds" && request && !request.payment_approved_at && !matched && matchContext?.options.length
    ? (matchChoice === undefined ? 0 : matchChoice) : null;
  const editedMatch = selectedMatch !== null ? editedMatchOption(matchContext, matchContext?.options[selectedMatch] ?? null, matchAmounts) : null;
  // Until migration 81 is installed the agreed amounts are fixed, as before.
  const fundingEdit = matchedFunding && request && matchContext?.amountsEditable ? matchFundingEdit(matchContext, request, receivedLegs, finalRecipient) : null;
  const restEdit = matchedPayout && request && currentAction === "reconcile_complete" && matchContext?.amountsEditable ? matchRestEdit(matchContext, request, restAmount) : null;
  const restToPay = restEdit?.amount ?? matched?.shortfall ?? 0;
  const ownAccountValue = ownAccount || matched?.ownLeg?.receivedAccountId || "";
  // Pol, Paya and Satna are Iranian bank transfers: an AUD payout has no such method.
  const paysToman = request?.quote.recipient_currency === "IRT";
  const bankTransferMethod = paysToman ? transferMethod : "free";
  const directPayout = admin && request ? matchPayoutAmount(matchContext, request) : null;
  const matchLoading = admin && !matchContext && !matchError;
  const approvalBlocked = admin && currentAction === "await_funds" && (matchLoading || matchApprovalBlocked(matchContext, id));
  // A payout is never confirmed while a match may exist that we have not loaded, or its payer has not paid.
  const payoutBlocked = admin && ["complete", "reconcile_complete"].includes(currentAction) && (matchLoading || matchPayoutBlocked(matchContext, id));
  const expectedCurrency = request?.quote.funding_currency || "AUD";
  const fundingCurrency = differentCurrency ? receivedCurrency || (expectedCurrency === "AUD" ? "IRT" : "AUD") : expectedCurrency;
  const currencyLabel = (currency: "AUD" | "IRT") => currency === "AUD" ? "AUD" : "Toman (IRT)";
  const outstandingFunding = request ? Math.max(0, Number(request.quote.funding_total) - Number(request.funding_received)) : 0;
  const receivedAmountValue = receivedAmount ?? (fundingCurrency === expectedCurrency && outstandingFunding > 0 ? (expectedCurrency === "AUD" ? outstandingFunding.toFixed(2) : String(Math.round(outstandingFunding))) : "");
  const showAccountingTerms = admin && fundingCurrency === expectedCurrency;
  const accountingRateValue = accountingRate ?? String(Number(request?.accounting_overrides?.applied_rate ?? request?.quote.applied_rate ?? 0));
  const activePayments = payments.filter(payment => !payment.excluded);
  const finalFundingValue = receivedAmount ?? String(Number(activePayments.length === 1 && activePayments[0].currency === expectedCurrency ? activePayments[0].amount : request?.quote.funding_total ?? 0));
  // A refund is paid at the rate of the day it arrives: its fee follows the amount received, and the payout follows both.
  const refundReceived = request?.quote.service_kind === "refund" && currentAction === "finalize_funds" ? Number(finalFundingValue) : null;
  const accountingFeeValue = accountingFee ?? String(request?.accounting_overrides?.base_fee_aud == null && refundReceived !== null && refundReceived !== Number(request?.quote.funding_total)
    ? serviceFeeAud(refundReceived, SERVICE_FEES.refund) : Number(request?.accounting_overrides?.base_fee_aud ?? request?.quote.base_fee_aud ?? 0));
  const refundPayout = refundReceived !== null && (receivedAmount ?? accountingFee ?? accountingRate) !== null
    ? calcEquivalentTomanForRequestType(refundReceived, Number(accountingRateValue), Number(accountingFeeValue), "sell_aud") : null;
  const finalRecipientValue = finalRecipient ?? String(refundPayout ?? Number(request?.quote.recipient_amount ?? 0));
  const fundingAccountValue = fundingAccount || payments.find(payment => !payment.excluded && payment.currency === expectedCurrency)?.account_id || "";
  const activeRefundKind = refundKind === "priority" && request?.priority_fee_status !== "refund_pending" ? "principal" : refundKind;
  const journey = request ? getRequestJourney(request) : null;
  const milestones = request ? requestMilestones(request, detail?.events || []) : [];
  const eventSteps = requestEventSteps(detail?.events || []);
  const messageRequired = ["request_info", "respond", "cancel", "reject", "reopen", "undo_approval", "record_uncertain_payout"].includes(currentAction);
  const accountsFor = (currency: "AUD" | "IRT") => sortBankAccountsByPriority(accounts
    .filter(account => account.currency.toUpperCase() === currency || (currency === "IRT" && account.currency.toLowerCase() === "toman"))
    .map(account => ({ ...account, currency })));
  const messages = detail?.messages || [];
  const recipientSnapshot = request?.quote.recipient_snapshot ?? {};
  const snapshotText = (key: string) => String(recipientSnapshot[key] ?? "").trim();
  const recipientName = request?.quote.institution_name || snapshotText("account_name") || snapshotText("full_name") || snapshotText("label") || "—";
  const recipientBsb = snapshotText("bsb").replace(/\D/g, "");
  const recipientIban = snapshotText("shaba_number").replace(/\s/g, "").toUpperCase();
  const recipientAccount = snapshotText("account_number") || snapshotText("irt_account_number");
  const recipientCard = snapshotText("card_number").replace(/\D/g, "");
  const payoutAmount = !request ? "" : request.quote.recipient_currency === "AUD" ? Number(request.quote.recipient_amount).toFixed(2) : String(Math.round(Number(request.quote.recipient_amount)));
  const accountSelect = (field: string, label: string, value: string, onChange: (value: string) => void, currency: "AUD" | "IRT") => <div className={`${styles.field} ${workspace.selectField}`} data-invalid={validation?.field === field || undefined}><span>{label} *</span><SelectBox id={`request-${field}`} ariaLabel={label} dir="ltr" placeholder="Select account" value={value} onChange={onChange} disabled={busy} labeledOptions={accountsFor(currency).map(account => ({ value: account.id, label: `${account.account_name} (${account.currency})` }))} /></div>;
  const actionLabel = (command: RequestCommand) => command === "await_funds" && request?.payment_approved_at ? (fa ? "ادامه پرداخت" : "Resume payment") : commandLabels[command][fa ? 1 : 0];
  const fieldValidation = (field: string) => ({ "aria-invalid": validation?.field === field || undefined, "aria-describedby": validation?.field === field ? "request-form-feedback" : undefined });
  const chooseAction = (command: RequestCommand) => {
    if (!request) return;
    setAction(command); setConfirmed(false); setArrivalConfirmed(false); setHonourQuote(false); setNotice(""); setMessage(""); setSendEmail(false);
    setFinalRecipient(null); setMatchAmounts({}); setReceivedLegs({}); setRestAmount(null);
    setValidation(null); setDifferentCurrency(false); setSeparateDeposit(command === "confirm_funds" && hasMismatchedDeposit);
    setReceivedAmount(command === "confirm_funds" && hasMismatchedDeposit ? "" : null); setAccountingFee(null); setAccountingRate(null);
    if (command === "confirm_funds" && hasMismatchedDeposit) setFundingAccount("");
    setRefundKind(request.priority_fee_status === "refund_pending" ? "priority" : "principal"); setReceivedCurrency("");
  };

  const hardDeleteRequest = async () => {
    if (!admin || !request || pending.current) return;
    if (!window.confirm(`Permanently delete request ${request.reference_code}, its linked transaction, accounting entries, messages, receipts, and all other associated records? This cannot be undone.`)) return;

    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await deleteAdminRequest(request.id);
      if (result.error) {
        setError(result.error);
        return;
      }
      if (result.data?.warning) window.alert(result.data.warning);
      window.location.assign("/admin/transactions");
    } catch {
      setError("The request could not be permanently deleted.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const milestoneHistory = <section className={styles.card}><h2>{fa ? "مراحل انجام حواله" : "Transfer milestones"}</h2><ol className={workspace.milestoneList}>{milestones.filter(milestone => milestone.done).map(milestone => <li key={milestone.key}><span className={workspace.stepBadge} data-step={REQUEST_STEP_BY_MILESTONE[milestone.key]} data-filled aria-hidden="true">{REQUEST_STEP_BY_MILESTONE[milestone.key]}</span><div><strong>{milestone.label[fa ? 1 : 0]}</strong>{milestone.at && <time dir="ltr" dateTime={milestone.at}>{requestDate(milestone.at, locale)}</time>}</div></li>)}</ol><span className={workspace.timezone}>{fa ? "زمان‌ها به وقت سیدنی" : "Sydney time"}</span></section>;
  const actionTitle = currentAction === "finalize_funds" ? (fa ? "بررسی پرداخت دریافتی" : "Verify incoming payment") : currentAction === "await_funds" ? (request?.payment_approved_at ? "Resume customer payment" : "Request approval") : currentAction === "confirm_funds" ? "Verify incoming payment" : ["complete", "reconcile_complete"].includes(currentAction) ? "Reconcile destination payment" : currentAction === "confirm_refund" ? "Refund confirmation" : currentAction ? actionLabel(currentAction) : "";
  const actionPanel = request && commands.length > 0 && <div id="request-action-panel">
    {currentAction && <form onSubmit={submit} className={workspace.actionForm} noValidate>
      <fieldset disabled={busy} className={workspace.fieldset}>
        <div className={workspace.actionHeading}>{admin && <span className={workspace.kicker}>Next step</span>}<h2>{actionTitle}</h2></div>
        {currentAction === "reopen" && <p className={workspace.actionNote}>{fa ? "درخواست با همان مبالغ، نرخ و رسیدها به مرحلهٔ بررسی برمی‌گردد. سپس می‌توانید تأیید درخواست و بررسی پرداخت را ادامه دهید." : "Return this request to review with its existing amounts, rate and receipts. You can then continue approval and payment verification."}</p>}
        {currentAction === "await_funds" && admin && request.quote.service_kind === "refund" && <p className={workspace.actionNote}>The institution pays this refund to us, not the customer. Approve it when the money has reached our account, then verify the payment at that day&apos;s rate. The customer is not asked to pay.</p>}
        {currentAction === "undo_approval" && <p className={workspace.actionNote}>{fa
          ? `تأیید و مهلت پرداخت برداشته می‌شود و مشتری دیگر حساب واریز را نمی‌بیند. بعداً می‌توانید دوباره تأیید کنید؛ مهلت پرداخت از نو شروع می‌شود.${matchedWith.length ? ` تسویهٔ مستقیم با ${matchedWith.join("، ")} هم آزاد می‌شود. هنگام تأیید دوباره می‌توانید یک تسویهٔ مستقیم تازه انتخاب کنید یا حساب خود ما را.` : ""}`
          : `The approval and its payment window are removed, and the customer no longer sees where to pay. You can approve the request again later, with a new payment window.${matchedWith.length ? ` The direct settlement with ${matchedWith.join(", ")} is released too. When you approve again, you can choose a new match or our account.` : ""}`}</p>}
        {currentAction === "await_funds" && admin && <MatchLoadNotice loading={matchLoading} error={matchError} onRetry={() => void reloadMatch()} />}
        {currentAction === "await_funds" && admin && <MatchChooser context={matchContext} request={request} value={selectedMatch} onChange={value => { if (value !== selectedMatch) setMatchAmounts({}); setMatchChoice(value); setConfirmed(false); }}
          amounts={matchAmounts} onAmounts={value => { setMatchAmounts(value); setConfirmed(false); }} disabled={busy} />}
        {currentAction === "await_funds" && admin && <MatchApprovalNotice context={matchContext} request={request} />}
        {currentAction === "await_funds" && <div className={workspace.approvalSummary}><span>{request.quote.sender_snapshot.name}</span><strong>{requestMoney(request.quote.funding_total, request.quote.funding_currency, locale)}<ArrowRight size={16} />{requestMoney(request.quote.recipient_amount, request.quote.recipient_currency, locale)}</strong></div>}
        {matchedFunding && <>
          <div className={workspace.paymentDirection}><div><span>Incoming from customer</span><strong><bdi>{requestMoney(fundingEdit?.total ?? request.quote.funding_total, expectedCurrency, locale)}</bdi></strong></div><div><span>Outgoing to recipient</span><bdi>{requestMoney(fundingEdit?.recipient ?? request.quote.recipient_amount, request.quote.recipient_currency, locale)}</bdi></div></div>
          <MatchFundingRows edit={fundingEdit} amounts={receivedLegs} onAmounts={value => { setReceivedLegs(value); setConfirmed(false); }} context={matchContext} request={request} receipts={detail?.receipts || []} accounts={accounts} ownAccount={ownAccountValue} onOwnAccount={value => { setOwnAccount(value); setConfirmed(false); }} disabled={busy} invalid={validation?.field === "own-account"} />
          {fundingEdit && <MatchRecipientAmount edit={fundingEdit} currency={request.quote.recipient_currency} onChange={value => { setFinalRecipient(value); setConfirmed(false); }} disabled={busy} />}
          <div className={styles.fields}>
            <label className={styles.field}>{fa ? "کارمزد" : "Transfer fee"} (AUD)<input id="request-accounting-fee" type="text" inputMode="decimal" dir="ltr" value={localiseAmountDraft(accountingFeeValue, locale)} onChange={event => { setAccountingFee(normaliseAmountDigits(event.target.value)); setConfirmed(false); }} {...fieldValidation("accounting-fee")} /></label>
            <label className={styles.field}>{fa ? "نرخ تبدیل (تومان)" : "Exchange rate (Toman)"}<input id="request-accounting-rate" type="text" inputMode="decimal" dir="ltr" value={localiseAmountDraft(accountingRateValue, locale)} onChange={event => { setAccountingRate(normaliseAmountDigits(event.target.value)); setConfirmed(false); }} {...fieldValidation("accounting-rate")} /></label>
          </div>
        </>}
        {currentAction === "finalize_funds" && !matchedFunding && <>
          <div className={workspace.paymentDirection}><div><span>{request.quote.service_kind === "refund" ? "Incoming from the institution" : "Incoming from customer"}</span><strong><bdi>{requestMoney(request.quote.funding_total, expectedCurrency, locale)}</bdi></strong></div><div><span>Outgoing to recipient</span><bdi>{requestMoney(request.quote.recipient_amount, request.quote.recipient_currency, locale)}</bdi></div></div>
          {(detail?.receipts.length || 0) > 0 && <div className={workspace.evidenceReview}><RequestReceiptUpload request={request} receipts={detail?.receipts || []} admin locale={locale} onUploaded={refresh} /></div>}
          <div className={styles.fields}>
            <label className={styles.field}>{fa ? "مبلغ دریافتی" : "Received amount"} ({currencyLabel(expectedCurrency)}) *<input id="request-final-funding" type="text" inputMode={expectedCurrency === "IRT" ? "numeric" : "decimal"} dir="ltr" required value={localiseAmountDraft(finalFundingValue, locale)} onChange={event => { setReceivedAmount(normaliseAmountDigits(event.target.value)); setConfirmed(false); }} {...fieldValidation("final-funding")} /><span className={workspace.fieldHint}>{fa ? "مبلغ ثبت‌شده از قبل پر شده است. در صورت نیاز آن را اصلاح کنید." : "Prefilled with the expected amount. Edit it if the bank shows a different figure."}</span></label>
            <div className={workspace.lockedCurrency}><span>{fa ? "ارز دریافتی" : "Incoming currency"}</span><strong>{currencyLabel(expectedCurrency)}</strong></div>
          </div>
          <div className={styles.fields}>
            <label className={styles.field}>{fa ? "مبلغ پرداختی به گیرنده" : "Recipient amount"} ({currencyLabel(request.quote.recipient_currency)}) *<input id="request-final-recipient" type="text" inputMode={request.quote.recipient_currency === "IRT" ? "numeric" : "decimal"} dir="ltr" required value={localiseAmountDraft(finalRecipientValue, locale)} onChange={event => { setFinalRecipient(normaliseAmountDigits(event.target.value)); setConfirmed(false); }} {...fieldValidation("final-recipient")} /></label>
            <div className={workspace.lockedCurrency}><span>{fa ? "ارز پرداختی" : "Outgoing currency"}</span><strong>{currencyLabel(request.quote.recipient_currency)}</strong></div>
          </div>
          <div className={styles.fields}>
            <label className={styles.field}>{fa ? "کارمزد" : "Transfer fee"} (AUD)<input id="request-accounting-fee" type="text" inputMode="decimal" dir="ltr" value={localiseAmountDraft(accountingFeeValue, locale)} onChange={event => { setAccountingFee(normaliseAmountDigits(event.target.value)); setConfirmed(false); }} {...fieldValidation("accounting-fee")} /></label>
            <label className={styles.field}>{fa ? "نرخ تبدیل (تومان)" : "Exchange rate (Toman)"}<input id="request-accounting-rate" type="text" inputMode="decimal" dir="ltr" value={localiseAmountDraft(accountingRateValue, locale)} onChange={event => { setAccountingRate(normaliseAmountDigits(event.target.value)); setConfirmed(false); }} {...fieldValidation("accounting-rate")} /></label>
          </div>
          {request.quote.service_kind === "refund" ? <p className={workspace.fieldHint}>The customer saw an estimate. Enter the amount that arrived and today&apos;s rate; the fee and the recipient amount are worked out from them, and you can still change both.</p>
            : <p className={workspace.fieldHint}>{fa ? "مبالغ واردشده جایگزین اعداد قبلی می‌شوند. نرخ و کارمزد برای ثبت حسابداری استفاده می‌شوند و مبلغ دریافتی یا پرداختی را خودکار تغییر نمی‌دهند." : "Your amounts replace the previous values. Rate and fee update the accounting record without automatically changing either amount."}</p>}
          {accountSelect("funding-account", (fa ? "حساب دریافت‌کننده" : "Account credited") + " (" + currencyLabel(expectedCurrency) + ")", fundingAccountValue, value => { setFundingAccount(value); setConfirmed(false); }, expectedCurrency)}
        </>}
        {referenceRequired && <div className={workspace.paymentDirection}><div><span>Incoming from customer</span><strong><bdi>{requestMoney(request.quote.funding_total, expectedCurrency, locale)}</bdi></strong></div><div><span>Outgoing to recipient</span><bdi>{requestMoney(request.quote.recipient_amount, request.quote.recipient_currency, locale)}</bdi></div></div>}
        {admin && currentAction === "confirm_funds" && (detail?.receipts.length || 0) > 0 && <div className={workspace.evidenceReview}><RequestReceiptUpload request={request} receipts={detail?.receipts || []} admin locale={locale} onUploaded={refresh} /></div>}
        {currentAction === "confirm_funds" && <>
          <div className={styles.fields}><label className={styles.field}>Received amount ({currencyLabel(fundingCurrency)}) *<input id="request-received-amount" type="number" inputMode="decimal" required min={fundingCurrency === "AUD" ? "0.01" : "1"} step={fundingCurrency === "AUD" ? ".01" : "1"} value={receivedAmountValue} onChange={event => setReceivedAmount(event.target.value)} dir="ltr" {...fieldValidation("received-amount")} aria-describedby={`request-received-amount-hint${validation?.field === "received-amount" ? " request-form-feedback" : ""}`} /><span className={workspace.fieldHint} id="request-received-amount-hint">{Number(request.funding_received) > 0 ? <>Already confirmed <bdi>{requestMoney(request.funding_received, request.quote.funding_currency, locale)}</bdi>. Prefilled with the remaining amount.</> : "Prefilled with the expected amount. Edit it if the bank shows a different figure."}</span></label><div className={workspace.lockedCurrency}><span>Incoming currency</span><strong>{currencyLabel(fundingCurrency)}</strong></div></div>
          {showAccountingTerms && <div className={styles.fields}>
            <label className={styles.field}>Transfer fee (AUD) *<input id="request-accounting-fee" type="number" inputMode="decimal" min="0" step=".01" value={accountingFeeValue} onChange={event => setAccountingFee(event.target.value)} dir="ltr" {...fieldValidation("accounting-fee")} /></label>
            <label className={styles.field}>Exchange rate (Toman per AUD) *<input id="request-accounting-rate" type="number" inputMode="decimal" min="0.01" step="any" value={accountingRateValue} onChange={event => setAccountingRate(event.target.value)} dir="ltr" {...fieldValidation("accounting-rate")} /></label>
          </div>}
          {showAccountingTerms && <p className={workspace.fieldHint}>Fee and rate use the saved accounting terms, or the accepted quote if unchanged. Changes affect the accounting record only; the customer and recipient amounts stay the same.</p>}
          {accountSelect("funding-account", `Account credited (${currencyLabel(fundingCurrency)})`, fundingAccount, setFundingAccount, fundingCurrency)}
          <details className={workspace.depositException}><summary>Deposit arrived in another currency</summary><label className={styles.checkbox}><input type="checkbox" checked={differentCurrency} onChange={event => { setDifferentCurrency(event.target.checked); setReceivedCurrency(expectedCurrency === "AUD" ? "IRT" : "AUD"); setReceivedAmount(null); setFundingAccount(""); setConfirmed(false); setValidation(null); }} /><span>Record an actual {currencyLabel(expectedCurrency === "AUD" ? "IRT" : "AUD")} deposit for administrator review</span></label>{differentCurrency && <p className={workspace.actionNote}>This records the deposit in its actual currency. It does not confirm the expected {currencyLabel(expectedCurrency)} payment.</p>}</details>
        </>}
        {currentAction === "resume_funded_request" && <label className={styles.checkbox}><input id="request-honour-quote" type="checkbox" required checked={honourQuote} onChange={event => setHonourQuote(event.target.checked)} {...fieldValidation("honour-quote")} /><span>Checks complete. Honour the accepted quote and release the confirmed funds for processing. *</span></label>}
        {["complete", "reconcile_complete"].includes(currentAction) && admin && <MatchLoadNotice payout loading={matchLoading} error={matchError} onRetry={() => void reloadMatch()} />}
        {currentAction === "reconcile_complete" && admin && <MatchApprovalNotice context={matchContext} request={request} />}
        {matchedPayout && <MatchPayout context={matchContext} request={request} accounts={accounts} shortfallAccount={shortfallAccount} onShortfallAccount={value => { setShortfallAccount(value); setConfirmed(false); }}
          rest={restEdit} onRest={value => { setRestAmount(value); setConfirmed(false); }} disabled={busy} invalid={validation?.field === "shortfall-account"} />}
        {["complete", "reconcile_complete"].includes(currentAction) && !matchedPayout && <>
          <div className={styles.fields}>{accountSelect("payer-account", "Payout account", payerAccount, setPayerAccount, request.quote.recipient_currency)}{accountSelect("receiver-account", "Collection account", receiverAccount, setReceiverAccount, request.quote.funding_currency)}</div>
          {paysToman && <div className={`${styles.field} ${workspace.selectField}`}><span>Transfer method *</span><SelectBox ariaLabel="Transfer method" dir="ltr" value={transferMethod} onChange={value => setTransferMethod(value as typeof transferMethod)} disabled={busy} labeledOptions={[{ value: "free", label: "Free transfer" }, { value: "pol", label: "Pol" }, { value: "paya", label: "Paya" }, { value: "satna", label: "Satna" }]} /></div>}
        </>}
        {currentAction === "confirm_refund" && <>
          <div className={`${styles.field} ${workspace.selectField}`}><span>Refund</span><SelectBox ariaLabel="Refund" dir="ltr" value={activeRefundKind} onChange={value => setRefundKind(value as "priority" | "principal")} disabled={busy} labeledOptions={[...(request.priority_fee_status === "refund_pending" ? [{ value: "priority", label: "Priority fee" }] : []), ...(request.funding_status === "refund_pending" ? [{ value: "principal", label: "Principal" }] : [])]} /></div>
          <label className={styles.field}>Return reference *<input id="request-refund-reference" required value={refundReference} onChange={event => setRefundReference(event.target.value)} maxLength={200} {...fieldValidation("refund-reference")} /></label>
          {accountSelect("refund-account", "Account debited", refundAccount, setRefundAccount, request.quote.funding_currency)}
        </>}
        {messageRequired && <label className={styles.field}>{currentAction === "reopen" ? (fa ? "دلیل بازگشایی (یادداشت داخلی)" : "Reason for reopening (internal note)") : currentAction === "undo_approval" ? (fa ? "دلیل (یادداشت داخلی)" : "Reason (internal note)") : currentAction === "record_uncertain_payout" ? "Internal reconciliation note" : admin ? "Message to customer" : (fa ? "دلیل" : "Reason")} *<textarea id="request-action-message" value={message} onChange={event => setMessage(event.target.value)} required minLength={3} maxLength={2000} rows={2} dir="auto" {...fieldValidation("action-message")} /></label>}
        {admin && <label className={`${styles.checkbox} ${workspace.emailChoice}`}><input type="checkbox" checked={sendEmail} onChange={event => setSendEmail(event.target.checked)} /><Mail size={16} aria-hidden="true" /><span>{fa ? "ارسال ایمیل به مشتری" : "Send email to customer"}</span></label>}
        {matchedFunding ? <>
          <label className={`${styles.checkbox} ${workspace.confirmChoice}`}><input id="request-confirmation" type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} required {...fieldValidation("confirmation")} /><span>{matchPaymentChecks(matched).payer} *</span></label>
          <label className={`${styles.checkbox} ${workspace.confirmChoice}`}><input id="request-arrival" type="checkbox" checked={arrivalConfirmed} onChange={event => setArrivalConfirmed(event.target.checked)} required {...fieldValidation("arrival")} /><span>{matchPaymentChecks(matched).arrival} *</span></label>
        </> : <label className={`${styles.checkbox} ${workspace.confirmChoice}`}><input id="request-confirmation" type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} required {...fieldValidation("confirmation")} /><span>{currentAction === "reopen" ? (fa ? "بازگشایی این درخواست با همان مبالغ و نرخ را برای ادامهٔ بررسی تأیید می‌کنم." : "I confirm reopening this request at its existing amounts and rate for further review.") : currentAction === "undo_approval" ? (fa ? "مشتری هنوز پولی واریز نکرده است. تأیید این درخواست را برمی‌دارم." : "The customer has not paid. Undo this approval.") : currentAction === "finalize_funds" ? (fa ? "پرداخت مشتری و مبالغ نهایی را بررسی و تأیید می‌کنم." : "I verified the customer payment and approve these final amounts.") : currentAction === "cancel" ? (fa ? "لغو را تأیید می‌کنم؛ بازپرداخت جداگانه پیگیری می‌شود." : "Confirm cancellation; any refund is tracked separately.") : currentAction === "confirm_funds" ? `I verified cleared funds in the bank account: the entered amount and ${currencyLabel(fundingCurrency)} currency.` : ["complete", "reconcile_complete"].includes(currentAction) ? "I verified the destination account, amount and successful settlement." : currentAction === "confirm_refund" ? "I verified the returned funds in the original currency." : (fa ? "اطلاعات را بررسی و تأیید می‌کنم." : "I checked and approve the request details.")} *</span></label>}
        {validation && <p id="request-form-feedback" className={workspace.formFeedback} role="alert" tabIndex={-1}>{validation.message}</p>}
        <div className={styles.actions}><button className={["cancel", "reject"].includes(currentAction) ? styles.danger : styles.button} type="submit" disabled={busy || approvalBlocked || payoutBlocked}>{busy ? (fa ? "در حال ثبت…" : "Saving…") : selectedMatch !== null && currentAction === "await_funds" ? "Approve with match" : referenceRequired && fundingCurrency !== expectedCurrency ? "Record deposit for review" : actionLabel(currentAction)}</button>{(currentAction !== recommended || separateDeposit) && <button type="button" className={workspace.textButton} onClick={() => { setAction(""); setSeparateDeposit(false); setConfirmed(false); setValidation(null); }}>{fa ? "انصراف" : "Back"}</button>}</div>
      </fieldset>
    </form>}
    {otherCommands.length > 0 && (admin ? <details className={workspace.exceptionActions}><summary>{fa ? "سایر اقدامات" : "Other actions"}<ChevronDown size={14} /></summary><div className={workspace.actionChoices}>{otherCommands.map(command => <button key={command} type="button" className={workspace.actionChoice} aria-pressed={currentAction === command} disabled={busy} onClick={() => chooseAction(command)}>{actionLabel(command)}</button>)}</div></details> : <div className={customer.actionChoices}>{otherCommands.filter(command => command !== currentAction).map(command => <DashboardButton key={command} tone="secondary" type="button" className={command === "cancel" ? customer.cancelChoice : undefined} disabled={busy} onClick={() => chooseAction(command)}>{actionLabel(command)}</DashboardButton>)}</div>)}
  </div>;

  const Page = admin ? "div" : "section";
  return <Page className={`${styles.workspace} ${workspace.workspace} ${admin ? workspace.adminWorkspace : ""}`} dir={fa ? "rtl" : "ltr"}>
    {admin ? <header className={workspace.adminHeader}>
      <Link className={workspace.backLink} href="/admin/transactions"><ArrowLeft size={15} />Transactions</Link>
      <div className={workspace.adminHeaderMain}>
        <div className={workspace.adminHeaderTitle}>
          <span className={workspace.kicker}>{request ? `${(request.quote.company_trade_type ?? toCompanyTradeType(request.quote.customer_request_type)) === "buy_aud" ? "Buy AUD" : "Sell AUD"} request` : "Request"}</span>
          <div className={workspace.titleRow}><h1><bdi>{request?.reference_code || "Request"}</bdi></h1>{request && <AdminCopyButton value={request.reference_code} label="reference code" />}</div>
          {request && <ul className={workspace.headerMeta}>
            <li><span className={workspace.stageBadge}>{requestStageLabel(request, locale)}</span>{request.service_tier === "priority" && <span className={`${styles.badge} ${styles.priority}`}>Priority</span>}</li>
            <li><strong dir="auto">{request.quote.sender_snapshot.name}</strong><bdi className={workspace.headerEmail}>{request.quote.sender_snapshot.email}</bdi>{phone && <span className={workspace.headerPhone}><bdi dir="ltr">{phone.shown}</bdi><AdminCopyButton value={phone.copied} label="mobile number" /></span>}</li>
            <li><ComplianceBadge state={compliance} onOpen={openCompliance} /></li>
            <li>Submitted <time dir="ltr" dateTime={request.created_at}>{requestDate(request.created_at, locale)}</time></li>
          </ul>}
        </div>
        <div className={workspace.adminHeaderActions}>
          <button className={styles.secondary} type="button" onClick={() => void refresh()} disabled={refreshing || busy}><RefreshCw size={16} />Refresh</button>
          {request && <button className={workspace.deleteButton} type="button" onClick={() => void hardDeleteRequest()} disabled={busy}><Trash2 size={16} />Delete</button>}
        </div>
      </div>
    </header> : <nav className={customer.pageNav} aria-label={fa ? "بازگشت به درخواست‌ها" : "Back to requests"}><h1 className={styles.srOnly}>{fa ? "جزئیات تراکنش" : "Transaction details"}</h1><DashboardButton asChild tone="secondary"><Link href={`/${locale}/dashboard/requests`}>{fa ? <ArrowRight size={16} aria-hidden="true"/> : <ArrowLeft size={16} aria-hidden="true"/>}{fa ? "درخواست‌ها" : "Requests"}</Link></DashboardButton></nav>}
    {error && (!currentAction || validation?.field !== "submission") && <p className={styles.error} role="alert">{requestError(error, locale)}</p>}{notice && <p className={workspace.saved} role="status">{notice}</p>}
    {!admin && error && !detail && <DashboardButton tone="secondary" onClick={() => void refresh()} disabled={refreshing}>{fa ? "تلاش مجدد" : "Try again"}</DashboardButton>}
    {loading && <p className={styles.loading} role="status">{fa ? "در حال بارگذاری…" : "Loading…"}</p>}
    {refreshing && !loading && <p className={styles.loading} role="status">{fa ? "در حال به‌روزرسانی…" : "Refreshing the latest status…"}</p>}
    {request && detail && <>
      {!admin && <RequestAdminMessageBanner messages={messages} fallbackMessage={journey?.pricingPending ? null : journey?.customerActionMessage} replyRequired={journey?.customerActionRequired && !journey.pricingPending} locale={locale} />}
      {request.status === "reconciliation" && (admin ? <p className={styles.warning}>Verify the bank result before retrying a payout.</p> : <div className="mb-4 flex items-center gap-3 rounded-2xl border border-[#e1e5ec] bg-[#f7f8fa] px-4 py-3"><DashboardLottieScene name="compliance-review" size={44}/><p className="m-0 text-sm text-[#586270]">{fa ? "نتیجه پرداخت بانکی در حال بررسی است." : "We’re checking the bank settlement."}</p></div>)}
      {(request.priority_fee_status === "refund_pending" || request.funding_status === "refund_pending") && (admin ? <p className={styles.warning}>Refund approval required.</p> : <div className="mb-4 flex items-center gap-3 rounded-2xl border border-[#e1e5ec] bg-[#f7f8fa] px-4 py-3"><DashboardLottieScene name="waiting" size={44}/><p className="m-0 text-sm text-[#586270]">{fa ? "بازپرداخت در حال پیگیری است." : "Your refund is being arranged."}</p></div>)}
      {admin ? <>
        {((request.action_required && request.action_required !== journey?.customerActionMessage) || journey?.customerActionRequired) && <div className={workspace.adminAlerts}>
          {request.action_required && currentAction !== "finalize_funds" && request.action_required !== journey?.customerActionMessage && <section className={workspace.adminAlert}><strong>Admin review</strong><p dir="auto">{request.action_required}</p></section>}
          {journey?.customerActionRequired && currentAction !== "finalize_funds" && <section className={workspace.adminAlert}><strong>Awaiting customer</strong><p dir="auto">{journey.customerActionMessage}</p></section>}
        </div>}
        <section className={workspace.summaryCard} aria-label="Transfer summary">
          <RequestPricingSummary request={request} />
          {request.status === "completed" && <CompletedTransactionEditor transactionId={request.transaction_id} disabled={busy}
            onSaved={refresh} onBusyChange={saving => { pending.current = saving; setBusy(saving); }} />}
          <ul className={workspace.summaryMeta}>
            <li data-tone={request.funding_status === "confirmed" ? "good" : request.funding_status === "partial" ? "warn" : undefined}>{request.funding_status === "confirmed" ? <><Check size={14} aria-hidden="true" />Funds received</> : request.funding_status === "partial" ? <><Clock3 size={14} aria-hidden="true" /><bdi>{requestMoney(request.funding_received, request.quote.funding_currency, locale)}</bdi>&nbsp;of&nbsp;<bdi>{requestMoney(request.quote.funding_total, request.quote.funding_currency, locale)}</bdi>&nbsp;received</> : <><Clock3 size={14} aria-hidden="true" />{request.funding_status === "unpaid" ? "Awaiting payment" : requestLabel(request.funding_status, locale)}</>}</li>
            {request.handling_due_at && <li>Due <time dir="ltr" dateTime={request.handling_due_at}>{requestDate(request.handling_due_at, locale)}</time>&nbsp;(Sydney)</li>}
            {request.quote.service_kind === "refund" && <li>Refund from&nbsp;<bdi>{request.quote.refund_from}</bdi>{request.quote.refund_reference && <>&nbsp;· earlier code&nbsp;<bdi dir="ltr">{request.quote.refund_reference}</bdi></>}</li>}
            {request.quote.service_kind === "travel" && <li>Hotel or flight booking</li>}
            {request.service_tier === "priority" && <li>Express fee <bdi>{requestMoney(request.quote.priority_fee_amount, request.quote.funding_currency, locale)}</bdi>&nbsp;· {requestLabel(request.priority_fee_status, locale)}</li>}
          </ul>
        </section>
        <div className={workspace.adminLayout}>
        <div className={workspace.column}>
          {(payments.length > 0 || hasMismatchedDeposit || visibleSavedDeposit) && <section className={`${styles.card} ${workspace.recordedDeposits}`}><h2>Recorded deposits</h2>
            {hasMismatchedDeposit && <p className={workspace.depositWarning}>Confirm the final amounts in the expected currency: <strong>{currencyLabel(expectedCurrency)}</strong>.</p>}
            <ol className={workspace.depositList}>{payments.map(payment => <li key={payment.id}>
              <div className={workspace.depositHeading}><strong><bdi>{requestMoney(payment.excluded ? payment.original_amount ?? payment.amount : payment.amount, payment.currency, locale)}</bdi></strong>{payment.excluded ? <span className={workspace.depositMismatch}>Excluded · corrected record</span> : payment.currency !== expectedCurrency ? <span className={workspace.depositMismatch}>Currency mismatch</span> : payment.corrected_at ? <span className={workspace.fieldHint}>Corrected</span> : null}</div>
              {!payment.payment_reference.startsWith("AUTO-") && <span className={workspace.depositReference}>Bank reference: <bdi>{payment.payment_reference}</bdi></span>}
              <time dir="ltr" dateTime={payment.created_at}>{requestDate(payment.created_at, locale)}</time>
            </li>)}{visibleSavedDeposit && !payments.some(payment => payment.currency === visibleSavedDeposit.currency && Number(payment.amount) === visibleSavedDeposit.amount) && <li><div className={workspace.depositHeading}><strong><bdi>{requestMoney(visibleSavedDeposit.amount, visibleSavedDeposit.currency, locale)}</bdi></strong><span className={workspace.depositMismatch}>{visibleSavedDeposit.currency !== expectedCurrency ? "Currency mismatch" : "Saved"}</span></div><span className={workspace.fieldHint}>Saved. Refresh to load the bank record details.</span></li>}</ol>
            {hasMismatchedDeposit && commands.includes("confirm_funds") && currentAction !== "confirm_funds" && <button type="button" className={workspace.textButton} disabled={busy} onClick={() => chooseAction("confirm_funds")}>Record a separate cleared deposit</button>}
            {commands.includes("finalize_funds") && currentAction !== "finalize_funds" && <button type="button" className={workspace.textButton} disabled={busy} onClick={() => chooseAction("finalize_funds")}>{fa ? "ویرایش مبالغ نهایی" : "Edit final amounts"}</button>}
          </section>}
          {actionPanel && <section className={`${styles.card} ${workspace.approvalCard}`}>{!currentAction && <div className={workspace.waitingAdmin}><Clock3 size={24} /><h2>{isRequestTerminal(request.status) ? requestStageLabel(request, locale) : journey?.customerActionRequired ? "Waiting for customer response" : hasMismatchedDeposit ? "Review recorded deposit" : journey?.fundsReceived || request.action_required ? "Admin review required" : "Waiting for customer receipt"}</h2></div>}{actionPanel}</section>}
          {request.status === "completed" && <section className={`${styles.card} ${workspace.receiptReady}`}><div><Check size={20} /><h2>Transfer completed</h2></div><a className={styles.button} href={`/api/requests/${request.id}/receipt`} target="_blank" rel="noopener noreferrer"><Download size={17} />Final receipt</a></section>}
          {!["confirm_funds", "finalize_funds"].includes(currentAction) && detail.receipts.length > 0 && <RequestReceiptUpload request={request} receipts={detail.receipts} accountOf={receiptAccounts(matchContext, request.id)} admin locale={locale} onUploaded={refresh} />}
          <RequestConversation requestId={id} version={request.version} messages={messages} admin locale={locale} disabled={busy} onUpdated={refresh} onSendingChange={sending => { pending.current = sending; setBusy(sending); }} />
        </div>
        <div className={`${workspace.column} ${workspace.sideColumn}`}>
          <MatchCard context={matchContext} request={request} onChanged={() => { void reloadMatch(); void refresh(); }} />
          <section className={`${styles.card} ${workspace.payoutCard}`} aria-labelledby="request-payout-title">
            <div className={workspace.cardHeading}><h2 id="request-payout-title">Payout details</h2><span className={styles.badge}>{request.quote.service_kind === "travel" ? "Hotel or flight booking" : request.quote.institution_name ? "Institution payment" : request.quote.recipient_currency === "AUD" ? "AUD bank transfer" : "Toman bank transfer"}</span></div>
            <MatchPayoutBadge context={matchContext} request={request} />
            {directPayout
              ? <div className={workspace.payoutAmount}><div><span>{directPayout.toSend > 0 ? "We send only the rest" : "Nothing for us to send"}</span><strong><bdi>{requestMoney(directPayout.toSend, request.quote.recipient_currency, locale)}</bdi></strong></div>{directPayout.toSend > 0 && <AdminCopyButton value={request.quote.recipient_currency === "AUD" ? directPayout.toSend.toFixed(2) : String(Math.round(directPayout.toSend))} label="amount to send" />}</div>
              : <div className={workspace.payoutAmount}><div><span>{request.quote.service_kind === "refund" && !request.funds_confirmed_at ? "Estimate, set when the money arrives" : "Amount to send"}</span><strong><bdi>{requestMoney(request.quote.recipient_amount, request.quote.recipient_currency, locale)}</bdi></strong></div><AdminCopyButton value={payoutAmount} label="amount to send" /></div>}
            <dl className={workspace.copyList}>
              <AdminCopyRow label={request.quote.institution_name ? "Institution" : "Recipient name"} value={recipientName} />
              {snapshotText("bank_name") && <AdminCopyRow label="Bank" value={snapshotText("bank_name")} copy={false} />}
              {snapshotText("bank_city") && <AdminCopyRow label="Branch city" value={snapshotText("bank_city")} copy={false} />}
              {recipientBsb && <AdminCopyRow label="BSB" value={recipientBsb.length === 6 ? `${recipientBsb.slice(0, 3)}-${recipientBsb.slice(3)}` : recipientBsb} copyValue={recipientBsb} mono />}
              {recipientAccount && <AdminCopyRow label="Account number" value={recipientAccount} mono />}
              {recipientIban && <AdminCopyRow label="IBAN (Sheba)" value={recipientIban} mono />}
              {recipientCard && <AdminCopyRow label="Card number" value={recipientCard.replace(/(\d{4})(?=\d)/g, "$1 ")} copyValue={recipientCard} mono />}
              {request.quote.invoice_reference && <AdminCopyRow label="Invoice reference" value={request.quote.invoice_reference} mono />}
            </dl>
            {request.quote.payment_link && <div className={workspace.paymentLinkRow}><a className={styles.button} href={request.quote.payment_link} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden="true" />Open payment page</a><AdminCopyButton value={request.quote.payment_link} label="payment link" /></div>}
            {request.quote.institution_name && <RequestPaymentAccount key={request.id + request.funding_status} requestId={request.id} funded={request.funding_status === "confirmed"} />}
          </section>
          {milestoneHistory}
          <details className={`${styles.card} ${workspace.disclosure}`}><summary>Activity & notification history<ChevronDown size={16} /></summary><div className={workspace.disclosureBody}>
            <ol className={workspace.activityList}>{[...detail.events].reverse().map(event => {
              const eventMessages = messages.filter(item => item.event_id === event.id);
              const actor = eventMessages[0]?.sender_role === "customer" || event.actor_id === request.user_id ? "Customer" : event.actor_id ? "Zarman team" : "System";
              const deliveries = detail.deliveries?.filter(delivery => delivery.event_id === event.id && delivery.audience === "customer") || [];
              const telegramLines = detail.telegramDeliveries?.filter(delivery => delivery.event_id === event.id) || [];
              const privateNote = event.internal_message && event.internal_message !== event.public_message && !/^[s]*[[{]/.test(event.internal_message) ? event.internal_message : null;
              const step = eventSteps.get(event.id) ?? 1;
              return <li key={event.id} data-step={step}><span className={workspace.stepBadge} data-step={step} aria-label={step === "alert" ? "Needs attention" : `Step ${step}`}>{step === "alert" ? "!" : step}</span><div className={workspace.activityBody}><div className={workspace.activityHeading}><strong>{requestActivityLabel(event.event_type, locale)}</strong><time dir="ltr" dateTime={event.created_at}>{requestDate(event.created_at, locale)}</time></div><span className={workspace.activityActor}>{actor}</span>{privateNote && <details className={workspace.activityNotes}><summary>Internal note</summary><p dir="auto">{privateNote}</p></details>}{(deliveries.length > 0 || telegramLines.length > 0) && <ul className={workspace.emailActivity}>{deliveries.map(delivery => <li key={delivery.id} data-tone={["delivered", "provider_accepted"].includes(delivery.status) ? "good" : ["failed", "suppressed", "reconciliation_required"].includes(delivery.status) ? "bad" : undefined}><span><Mail size={13} aria-hidden="true" />{fa ? "ایمیل مشتری" : "Customer email"}</span><span>{requestEmailStatus(delivery.status, delivery.last_error, locale, delivery.lease_expires_at)}</span>{canRetryRequestEmail(delivery) && <button type="button" className={workspace.emailRetry} disabled={retryingEmail !== null} onClick={() => void retryEmail(delivery.id)}>{retryingEmail === delivery.id ? (fa ? "در حال ثبت…" : "Queuing…") : (fa ? "تلاش مجدد ارسال ایمیل" : "Retry customer email")}</button>}</li>)}
                {detail.telegramDeliveries && (telegramLines.length > 0 ? telegramLines.map(delivery => <TelegramEventLine key={delivery.id} requestId={id} delivery={delivery} onUpdated={refresh} />) : <TelegramEventLine requestId={id} delivery={null} onUpdated={refresh} />)}</ul>}</div></li>;
            })}</ol>
            {detail.telegramUnavailable && <TelegramUnavailableNote />}
          </div></details>
          <details className={`${styles.card} ${workspace.disclosure}`}><summary>Accepted quote<ChevronDown size={16} /></summary><div className={workspace.disclosureBody}><dl className={styles.facts}>
            <div className={styles.fact}><dt>{feeLabel(request.quote.service_kind, "en", "Transfer fee")}</dt><dd><bdi>{requestMoney(request.quote.base_fee_aud, "AUD", locale)}</bdi></dd></div>
            {Number(request.quote.discount_amount) > 0 && <div className={styles.fact}><dt>Promo discount{request.quote.promo_code ? ` (${request.quote.promo_code})` : ""}</dt><dd><bdi>{requestMoney(request.quote.discount_amount, "AUD", locale)}</bdi></dd></div>}
            {Number(request.quote.loyalty_discount) > 0 && <div className={styles.fact}><dt>Loyalty discount</dt><dd><bdi>{requestMoney(request.quote.loyalty_discount, "IRT", locale)}</bdi></dd></div>}
            <div className={styles.fact}><dt>Source of funds</dt><dd dir="auto">{request.quote.source_of_funds}</dd></div>
            <div className={styles.fact}><dt>Purpose</dt><dd dir="auto">{request.quote.reason_for_transfer}</dd></div>
          </dl></div></details>
          <details id="request-compliance" className={`${styles.card} ${workspace.disclosure}`} open={showCompliance} onToggle={event => setComplianceOpen(event.currentTarget.open)}><summary>Compliance screening<ChevronDown size={16} /></summary><div className={workspace.disclosureBody}>
            <RequestComplianceDetails requestId={request.id} state={compliance} />
          </div></details>
        </div>
      </div></> : <>
        <RequestProgress request={request} events={detail.events} locale={locale} refreshing={refreshing || busy} onRefresh={() => void refresh()} />
        <div className={`${workspace.customerLayout} ${customer.layout}`}>
          <div className={`${workspace.column} ${customer.column}`}>
            {journey?.canPay && !journey.receiptSubmitted && <RequestPaymentInstructions request={request} locale={locale} legs={detail.paymentLegs} receipts={detail.receipts} onUploaded={refresh} />}
            {/* With several accounts, each upload sits under its own account in the payment card. */}
            {!(journey?.canPay && !journey.receiptSubmitted && (detail.paymentLegs?.length || 0) > 1) && <RequestReceiptUpload request={request} receipts={detail.receipts || []} locale={locale} onUploaded={refresh} />}
            <RequestConversation requestId={id} version={request.version} messages={messages} locale={locale} disabled={busy} onUpdated={refresh} onSendingChange={sending => { pending.current = sending; setBusy(sending); }} />
          </div>
          <div className={`${workspace.column} ${customer.column}`}>
            <RequestTransactionSummary request={request} locale={locale}/>
            <TelegramNotifications locale={locale} compact/>
            {journey?.canPay && journey.receiptSubmitted && <RequestPaymentInstructions request={request} locale={locale} legs={detail.paymentLegs} receipts={detail.receipts} onUploaded={refresh} />}
            {actionPanel && <details className={`${customer.accordion} ${customer.exceptionPanel}`} open={Boolean(currentAction) || undefined}><summary><span>{fa ? "سایر اقدامات" : "Other actions"}</span><ChevronDown size={17} aria-hidden="true"/></summary><div className={customer.accordionBody}>{actionPanel}</div></details>}
          </div>
        </div>
      </>}
    </>}
  </Page>;
}
