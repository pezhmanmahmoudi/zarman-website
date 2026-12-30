import { getRequestJourney, latestRequestMilestone, REQUEST_MILESTONE_LABELS } from "./requests/journey";
import type { ExchangeRequest } from "./requests/types";

export type TransactionQueueStage = "review" | "funding" | "ready" | "waiting" | "refund" | "closed";
export type RequestLinkedTransaction = { request?: ExchangeRequest | ExchangeRequest[] | null; status: string | null };

export function transactionRequest(row: RequestLinkedTransaction): ExchangeRequest | null {
  return Array.isArray(row.request) ? row.request[0] ?? null : row.request ?? null;
}

export function transactionRequestHref(requestId: string): string {
  return `/admin/transactions/requests/${encodeURIComponent(requestId)}`;
}

/** Use request milestones rather than the accounting record's coarse pending status. */
export function transactionQueueState(row: RequestLinkedTransaction): { stage: TransactionQueueStage; label: string; next: string } {
  const request = transactionRequest(row);
  if (!request) return row.status === "pending"
    ? { stage: "review", label: "Awaiting approval", next: "Review transaction" }
    : { stage: "closed", label: row.status === "approved" ? "Approved" : row.status === "archived" ? "Archived" : "Rejected", next: "View record" };

  if (request.funding_status === "refund_pending" || request.priority_fee_status === "refund_pending") {
    return { stage: "refund", label: "Refund required", next: "Confirm refund" };
  }
  const journey = getRequestJourney(request);
  if (request.status === "completed") return { stage: "closed", label: "Completed", next: "View transfer" };
  if (journey.closed) return { stage: "closed", label: request.status === "expired" ? "Expired" : request.status === "cancelled" ? "Cancelled" : "Rejected", next: "View transfer" };
  if (journey.pricingPending) return { stage: "review", label: "Final amounts to confirm", next: "Verify incoming payment" };
  if (journey.customerActionRequired) return { stage: "waiting", label: "Waiting for customer", next: "View conversation" };
  if (journey.fundsReceived) return journey.readyForSettlement || ["processing", "reconciliation"].includes(request.status)
    ? { stage: "ready", label: request.status === "reconciliation" ? "Settlement under review" : request.status === "processing" ? "Settlement in progress" : "Funds received", next: "Reconcile & complete" }
    : { stage: "review", label: "Funds received · on hold", next: "Review funds" };
  if (request.action_required) return { stage: "review", label: "Admin review needed", next: "Review request" };
  if (!journey.approved) return { stage: "review", label: "Awaiting approval", next: "Approve request" };
  if (journey.receiptSubmitted) return { stage: "funding", label: request.funding_status === "partial" ? "Part payment received" : "Payment to verify", next: "Verify bank payment" };
  if (["submitted", "under_review"].includes(request.status)) return { stage: "review", label: "Payment paused", next: "Resume payment" };
  return { stage: "waiting", label: "Awaiting customer payment", next: "View transfer" };
}

/** The legend above the queue: the transfer page's milestones, in order, with the same numbers and names. */
export const TRANSFER_MILESTONE_STEPS = ([
  [1, "submitted"], [2, "approved"], [3, "receipt"], [4, "received"], [5, "completed"],
] as const).map(([number, key]) => ({ number, label: REQUEST_MILESTONE_LABELS[key][0] }));

export type MilestoneStep = 1 | 2 | 3 | 4 | 5;
export type TransactionMilestonePresentation = {
  /** Number and colour of the transfer page's milestone badge; "alert" matches its red "!" for refunds and closed requests. */
  step: MilestoneStep | "alert" | null;
  label: string;
  /** Why the transfer is held at this milestone, when it is not the usual next move. */
  note: string | null;
};

// Queue labels that only repeat what the milestone name already says.
const ROUTINE_QUEUE_LABELS = new Set(["Awaiting approval", "Awaiting customer payment", "Payment to verify", "Funds received", "Completed"]);
const QUEUE_NOTES: Record<string, string> = { "Waiting for customer": "Waiting for customer reply", "Funds received · on hold": "On hold for review" };

/** Where the transfer stands, named and numbered exactly as on its Transfer milestones card. */
export function transactionMilestonePresentation(row: RequestLinkedTransaction): TransactionMilestonePresentation {
  const request = transactionRequest(row);
  const state = transactionQueueState(row);
  if (!request) {
    if (row.status === "pending") return { step: 1, label: REQUEST_MILESTONE_LABELS.submitted[0], note: null };
    if (row.status === "approved") return { step: 5, label: REQUEST_MILESTONE_LABELS.completed[0], note: null };
    return { step: row.status === "archived" ? null : "alert", label: state.label, note: null };
  }
  if (state.stage === "refund") return { step: "alert", label: state.label, note: null };
  const milestone = latestRequestMilestone(request);
  if (!milestone) return { step: "alert", label: state.label, note: request.funding_status === "refunded" ? "Funds returned" : null };
  return {
    step: milestone.step as MilestoneStep, label: milestone.label[0],
    note: ROUTINE_QUEUE_LABELS.has(state.label) ? null : QUEUE_NOTES[state.label] ?? state.label,
  };
}

/** The person or institution that receives the money, as the transfer page names them. */
export function transactionRecipientName(row: RequestLinkedTransaction & {
  recipients?: { full_name?: string | null; account_name?: string | null; label?: string | null } | null;
}): string | null {
  const request = transactionRequest(row);
  const name = (source: unknown) => {
    if (!source || typeof source !== "object") return "";
    const record = source as Record<string, unknown>;
    return ["account_name", "full_name", "label"].map(key => typeof record[key] === "string" ? (record[key] as string).trim() : "").find(Boolean) ?? "";
  };
  return request?.quote.institution_name?.trim() || name(request?.quote.recipient_snapshot) || name(row.recipients) || null;
}

/** The institution's payment page for payment requests (exam, travel, refund) and old manual records; web links only. */
export function transactionPaymentLink(row: RequestLinkedTransaction & { payment_link?: string | null; reason_for_transfer?: string | null }): string | null {
  const link = transactionRequest(row)?.quote.payment_link ?? row.payment_link ?? row.reason_for_transfer?.match(/لینک پرداخت:\s*(\S+)/)?.[1];
  return link && /^https?:\/\//i.test(link.trim()) ? link.trim() : null;
}

export type TransactionActionPresentation = {
  /** The milestone the transfer has reached, so the button shares its colour. */
  step: MilestoneStep | null;
  label: string;
  tone: "active" | "waiting" | "refund" | "closed";
};

/** Display the admin checkpoint, independently of queue filters and bank state. */
export function transactionActionPresentation(row: RequestLinkedTransaction): TransactionActionPresentation {
  const request = transactionRequest(row);
  const reached = transactionMilestonePresentation(row).step;
  const step = typeof reached === "number" ? reached : null;
  if (!request) return row.status === "pending"
    ? { step, label: "Review transfer", tone: "active" }
    : { step: null, label: "View details", tone: "closed" };

  const state = transactionQueueState(row);
  if (state.stage === "refund") return { step: null, label: "Review refund", tone: "refund" };
  if (state.stage === "closed") return { step: null, label: "View details", tone: "closed" };

  const journey = getRequestJourney(request);
  // A funded hold still belongs to payment verification, even in the Review filter.
  if (journey.pricingPending) return { step, label: "Verify payment", tone: "active" };
  if (journey.customerActionRequired) return { step, label: "View conversation", tone: "waiting" };
  if (journey.fundsReceived) return { step, label: state.stage === "ready" ? "Review settlement" : "Review funds", tone: "active" };
  if (!journey.approved) return { step, label: "Review request", tone: "active" };
  if (request.action_required) return { step, label: "Review payment", tone: "active" };
  if (journey.receiptSubmitted) return { step, label: "Verify payment", tone: "active" };
  if (["submitted", "under_review"].includes(request.status)) return { step, label: "Resume payment", tone: "active" };
  return { step, label: "View payment", tone: "waiting" };
}

export function matchesTransactionSearch(row: {
  id: string; reference_code?: string | null;
  profiles?: { first_name?: string | null; last_name?: string | null; email?: string | null; customer_code?: string | null } | null;
  recipients?: { full_name?: string | null; account_name?: string | null; label?: string | null } | null;
} & RequestLinkedTransaction, search: string): boolean {
  const request = transactionRequest(row);
  const profile = row.profiles;
  const recipient = row.recipients;
  const text = [row.id, row.reference_code, request?.reference_code, profile?.first_name, profile?.last_name,
    profile?.email, profile?.customer_code, recipient?.full_name, recipient?.account_name, recipient?.label,
    request?.quote.sender_snapshot.name, request?.quote.sender_snapshot.email].filter(Boolean).join(" ").toLocaleLowerCase("en");
  return text.includes(search.trim().toLocaleLowerCase("en"));
}

export function sortTransactionQueue<T extends { id: string; created_at: string } & RequestLinkedTransaction>(rows: T[]): T[] {
  const due = (row: T) => {
    const at = transactionRequest(row)?.handling_due_at;
    return at ? new Date(at).getTime() : Number.POSITIVE_INFINITY;
  };
  return [...rows].sort((a, b) => (due(a) - due(b) || new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || a.id.localeCompare(b.id)));
}
