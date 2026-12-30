"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CornerDownRight, Download, ExternalLink, MoreHorizontal, X } from "lucide-react";
import { AdminRecordDrawer } from "@/components/admin/ui/AdminRecordDrawer";
import { AdminDataTable, AdminTableRow, AdminTableCell, AdminTableIdentity, AdminTableDate } from "@/components/admin/ui/AdminDataTable";
import { TransactionApproveButton } from "@/components/admin/TransactionApproveButton";
import { RejectApprovedButton } from "@/components/admin/RejectApprovedButton";
import { EditableReferenceCode } from "@/components/admin/EditableReferenceCode";
import { EditableAmount } from "@/components/admin/EditableAmount";
import { CompletedTransactionEditor } from "./CompletedTransactionEditor";
import { CompletionEmailAction } from "./CompletionEmailAction";
import { isRequestTerminal, requestDate, requestMoney, requestRate } from "@/components/requests/request-labels";
import { calcExecutionRateFromSettlement } from "@/lib/pricing";
import { transactionActionPresentation, transactionMilestonePresentation, transactionPaymentLink, transactionRecipientName, transactionRequest, transactionRequestHref, type TransactionActionPresentation } from "@/lib/admin-transaction-workspace";
import type { BankAccountOption, TransactionRow } from "./TransactionsManager";
import styles from "@/styles/admin/AdminWorkspace.module.css";

type SelectionAction = "export" | "delete";
type Props = {
  rows: TransactionRow[];
  isPending: boolean;
  bankAccounts: BankAccountOption[];
  selectedIds?: Set<string>;
  onToggleRow?: (id: string, checked: boolean) => void;
  onToggleAll?: (ids: string[], checked: boolean) => void;
  selectionAction?: SelectionAction | null;
  defaultSelectionAction?: SelectionAction;
  selectedExportType?: string | null;
};

function rowAction(row: TransactionRow): SelectionAction | null {
  return row.status === "approved" ? "export" : ["rejected", "archived"].includes(row.status ?? "") ? "delete" : null;
}

function recordPresentation(row: TransactionRow) {
  const request = transactionRequest(row);
  // Customer identity follows profile corrections; the quote retains its original snapshot.
  const customerName = [row.profiles?.first_name, row.profiles?.last_name]
    .map(part => part?.trim()).filter(Boolean).join(" ");
  return {
    request,
    reference: request?.reference_code || row.reference_code || row.id,
    name: customerName || request?.quote.sender_snapshot?.name || "Unknown customer",
    recipient: transactionRecipientName(row),
    paymentLink: transactionPaymentLink(row),
    requestHref: request ? transactionRequestHref(request.id) : null,
    fundingCurrency: request?.quote.funding_currency || (row.type === "buy_aud" ? "AUD" : "IRT"),
    recipientCurrency: request?.quote.recipient_currency || (row.type === "buy_aud" ? "IRT" : "AUD"),
    rate: Number(request?.quote.applied_rate ?? row.applied_rate) || calcExecutionRateFromSettlement(Number(row.amount_aud), Number(row.equivalent_toman), Number(row.ledger_fee_aud ?? 0), row.type === "buy_aud" ? "buy_aud" : "sell_aud"),
    funding: request?.quote.funding_total ?? Number(row.type === "buy_aud" ? row.amount_aud : row.equivalent_toman),
    recipientAmount: request?.quote.recipient_amount ?? Number(row.type === "buy_aud" ? row.equivalent_toman : row.amount_aud),
  };
}

/** The milestone badge and name from the transfer page, with the reason when the transfer is held there. */
function MilestoneStatus({ row }: { row: TransactionRow }) {
  const { request, fundingCurrency } = recordPresentation(row);
  const milestone = transactionMilestonePresentation(row);
  const note = request?.funding_status === "partial"
    ? `Part payment: ${requestMoney(request.funding_received, fundingCurrency, "en")} received` : milestone.note;
  return <span className={styles.milestone} data-step={milestone.step ?? undefined}>
    <span className={styles.milestoneBadge} aria-hidden="true">{milestone.step === "alert" ? "!" : milestone.step ?? "–"}</span>
    <span className={styles.milestoneText}>
      <strong>{typeof milestone.step === "number" && <span className={styles.srOnly}>Milestone {milestone.step}: </span>}{milestone.label}</strong>
      {note && <small>{note}</small>}
    </span>
  </span>;
}

/** Under the sender: who receives the money, or for a payment request a link to the institution's payment page. */
function RecipientLine({ recipient, paymentLink }: { recipient: string | null; paymentLink: string | null }) {
  if (paymentLink) return <a className={`${styles.recipientLine} ${styles.recipientLink}`} href={paymentLink} target="_blank" rel="noopener noreferrer"
    title={recipient ? `Open payment page · ${recipient}` : "Open payment page"}>
    <CornerDownRight size={12} aria-hidden="true" />Payment link<ExternalLink size={11} aria-hidden="true" /><span className={styles.srOnly}> (opens in a new tab)</span>
  </a>;
  if (!recipient) return null;
  return <span className={styles.recipientLine} title={`Recipient: ${recipient}`}><CornerDownRight size={12} aria-hidden="true" /><span className={styles.srOnly}>Recipient: </span><bdi>{recipient}</bdi></span>;
}

function TransferActionContent({ action }: { action: TransactionActionPresentation }) {
  return <>
    <span className={styles.transferActionLabel}>{action.label}</span>
    <ArrowRight size={13} className={styles.transferActionArrow} aria-hidden="true" />
  </>;
}

function RecipientDetails({ row }: { row: TransactionRow }) {
  const request = transactionRequest(row);
  const recipient = request?.quote.recipient_snapshot ?? row.recipients;
  const safeLink = transactionPaymentLink(row);
  const field = (key: string) => recipient && typeof recipient === "object" && key in recipient
    ? String((recipient as Record<string, unknown>)[key] ?? "") : "";
  const details = [
    ["Recipient", field("account_name") || field("full_name") || field("label")],
    ["Bank", field("bank_name") || (field("bank_type") === "bank_melli" ? "Bank Melli" : "")],
    ["Bank city", field("bank_city")], ["BSB", field("bsb")], ["Account number", field("account_number")],
    ["Shaba / IBAN", field("shaba_number") || field("iban")], ["Card number", field("card_number")],
  ].filter(([, value]) => value);
  return <section className={styles.detailSection}>
    <h3>Destination</h3>
    <dl className={styles.facts}>{details.map(([label, value]) => <div key={label} data-wide={label === "Shaba / IBAN" || undefined}>
      <dt>{label}</dt><dd><bdi>{value}</bdi></dd>
    </div>)}</dl>
    {safeLink && <a href={safeLink} className={styles.action} target="_blank" rel="noopener noreferrer">Payment link<ExternalLink size={14} aria-hidden="true" /></a>}
    {!details.length && !safeLink && <p className={styles.description}>No destination details recorded.</p>}
  </section>;
}

function TransactionDetails({ row, bankAccounts, onClose }: { row: TransactionRow; bankAccounts: BankAccountOption[]; onClose: () => void }) {
  const { request, name, reference, requestHref, funding, fundingCurrency, recipientAmount, recipientCurrency } = recordPresentation(row);
  const action = transactionActionPresentation(row);
  const completed = row.status === "approved" && (!request || request.status === "completed");
  const [correcting, setCorrecting] = useState(false);
  const email = request?.quote.sender_snapshot?.email || row.profiles?.email;
  return <AdminRecordDrawer title={name} subtitle={<bdi>{reference}</bdi>} eyebrow="Transaction details" onClose={onClose} busy={correcting}
    footer={!correcting && (requestHref || row.status === "pending" || row.status === "approved") && <div className={styles.transferDrawerActions}>
      {requestHref ? <Link className={`${styles.action} ${styles.transferAction}`} data-step={action.step ?? undefined} data-tone={action.tone}
        aria-label={`${action.step ? `Step ${action.step}: ` : ""}${action.label}`} href={requestHref}><TransferActionContent action={action} /></Link>
        : row.status === "approved" ? <RejectApprovedButton transactionId={row.id} />
        : <TransactionApproveButton transactionId={row.id} transactionAmountToman={Number(row.equivalent_toman)} transactionType={row.type} bankAccounts={bankAccounts} />}
      {request && requestHref && !isRequestTerminal(request.status) && !["processing", "reconciliation"].includes(request.status)
        && <Link className={`${styles.action} ${styles.rejectAction}`} href={`${requestHref}?intent=reject`}><X size={14} aria-hidden="true" />Reject request</Link>}
    </div>}>
      <div className={styles.detailStatus}><MilestoneStatus row={row} /><time dateTime={row.created_at}>{requestDate(row.created_at, "en")} · Sydney</time></div>
      <section className={styles.detailSection} aria-label="Transfer amounts">
        <dl className={styles.amountSummary}>
          <div><dt>Customer pays</dt><dd>{request || completed ? requestMoney(funding, fundingCurrency, "en") : <><EditableAmount transactionId={row.id} field={row.type === "buy_aud" ? "amount_aud" : "equivalent_toman"} currentValue={funding} /><span className={styles.currency}>{fundingCurrency === "IRT" ? "Toman" : fundingCurrency}</span></>}</dd></div>
          <div><dt>Recipient gets</dt><dd>{request || completed ? requestMoney(recipientAmount, recipientCurrency, "en") : <><EditableAmount transactionId={row.id} field={row.type === "buy_aud" ? "equivalent_toman" : "amount_aud"} currentValue={recipientAmount} /><span className={styles.currency}>{recipientCurrency === "IRT" ? "Toman" : recipientCurrency}</span></>}</dd></div>
        </dl>
        {request?.funding_status === "partial" && <p className={styles.description}>{requestMoney(request.funding_received, fundingCurrency, "en")} received so far.</p>}
        {completed && <CompletedTransactionEditor key={row.id} transactionId={row.id} onBusyChange={setCorrecting} />}
      </section>
      <RecipientDetails row={row} />
      <section className={styles.detailSection}>
        <h3>Record details</h3>
        <dl className={styles.facts}>
          <div><dt>Reference</dt><dd>{request ? <bdi>{reference}</bdi> : <EditableReferenceCode transactionId={row.id} currentCode={row.reference_code ?? null} />}</dd></div>
          <div><dt>Source</dt><dd>{request ? "Customer request" : "Manual transaction"}</dd></div>
          <div><dt>Trade</dt><dd>{row.type === "buy_aud" ? "Buy AUD" : "Sell AUD"}</dd></div>
          {row.profiles?.customer_code && <div><dt>Customer code</dt><dd><bdi>{row.profiles.customer_code}</bdi></dd></div>}
          {email && <div data-wide><dt>Email</dt><dd><bdi>{email}</bdi></dd></div>}
        </dl>
        <Link className={styles.textLink} href={`/admin/users?userId=${encodeURIComponent(row.user_id)}`}>View customer profile</Link>
      </section>
      {request?.status === "completed" && <section className={styles.detailSection}>
        <h3>Receipt</h3>
        <div className={styles.receiptActions}>
          <a className={styles.action} href={`/api/requests/${request.id}/receipt`} target="_blank" rel="noopener noreferrer"><Download size={15} aria-hidden="true" />Download receipt</a>
          <CompletionEmailAction requestId={request.id} />
        </div>
      </section>}
  </AdminRecordDrawer>;
}

/** One table pattern for active work and history; editing stays in a focused dialog. */
export function TransactionTable({ rows, isPending, bankAccounts, selectedIds = new Set(), onToggleRow, onToggleAll,
  selectionAction = null, defaultSelectionAction = "export", selectedExportType = null }: Props) {
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const openRow = rows.find(row => String(row.id) === openRowId);
  const activeAction = selectionAction ?? defaultSelectionAction;
  const eligible = rows.filter(row => rowAction(row) === activeAction && (activeAction !== "export" || !selectedExportType || row.type === selectedExportType));
  const eligibleIds = eligible.map(row => String(row.id));
  const allChecked = eligibleIds.length > 0 && eligibleIds.every(id => selectedIds.has(id));
  const someChecked = !allChecked && eligibleIds.some(id => selectedIds.has(id));
  const selectAll = <label className={styles.checkTarget}><input type="checkbox"
    aria-label={`Select all ${activeAction === "export" ? "approved" : "rejected or archived"} rows on this page`}
    checked={allChecked} ref={element => { if (element) element.indeterminate = someChecked; }}
    disabled={!eligibleIds.length} onChange={event => onToggleAll?.(eligibleIds, event.target.checked)} /></label>;

  return <>
    <AdminDataTable className={styles.transactionsTable} label={isPending ? "Active transaction queue" : "Transaction history"} selection={!isPending ? selectAll : undefined} columns={[
      ...(!isPending ? [{ key: "select", label: "Select transfer", selection: true }] : []),
      { key: "reference", label: "Reference" }, { key: "customer", label: "Sender / recipient" }, { key: "type", label: "Trade" }, { key: "rate", label: "Rate / AUD", align: "end" }, { key: "pays", label: "Customer pays", align: "end" },
      { key: "gets", label: "Recipient gets", align: "end" }, { key: "status", label: "Status" },
      { key: "date", label: <>{isPending ? "Due / created" : "Created"}<span className={styles.timeZone}>Sydney time</span></> },
      { key: "actions", label: isPending ? "Next step" : "Actions" },
    ]}>{rows.map(row => {
          const { request, reference, name, recipient, paymentLink, requestHref, fundingCurrency, recipientCurrency, funding, recipientAmount, rate } = recordPresentation(row);
          const action = transactionActionPresentation(row);
          const actionDescription = `${action.step ? `Step ${action.step}: ` : ""}${action.label} · ${reference}`;
          const id = String(row.id);
          const selectable = !isPending && rowAction(row) !== null && (!selectionAction || rowAction(row) === selectionAction)
            && (rowAction(row) !== "export" || !selectedExportType || row.type === selectedExportType);
          const due = isPending ? request?.handling_due_at : null;
          return <AdminTableRow key={id} data-selected={selectedIds.has(id) || undefined}>
            {!isPending && <AdminTableCell kind="selection"><label className={styles.checkTarget}><input type="checkbox" aria-label={`Select transaction ${reference}`} checked={selectedIds.has(id)} disabled={!selectable} onChange={event => onToggleRow?.(id, event.target.checked)} /></label></AdminTableCell>}
            <AdminTableCell label="Reference" className={styles.referenceCell}><bdi className={styles.reference}>{reference}</bdi>{request?.service_tier === "priority" && <span className={styles.priority}>Priority</span>}</AdminTableCell>
            <AdminTableCell kind="primary"><AdminTableIdentity name={name} href={`/admin/users?userId=${encodeURIComponent(row.user_id)}`}
              detail={(recipient || paymentLink) && <RecipientLine recipient={recipient} paymentLink={paymentLink} />} /></AdminTableCell>
            <AdminTableCell label="Trade"><strong>{row.type === "buy_aud" ? "Buy AUD" : "Sell AUD"}</strong><span className={styles.detail}>{fundingCurrency === "IRT" ? "Toman → AUD" : "AUD → Toman"}</span></AdminTableCell>
            <AdminTableCell label="Rate / AUD" align="right"><bdi>{rate > 0 ? requestRate(Math.round(rate * 1_000_000) / 1_000_000, "en") : "—"}</bdi></AdminTableCell>
            <AdminTableCell label="Customer pays" align="right"><strong dir="ltr">{requestMoney(funding, fundingCurrency, "en")}</strong></AdminTableCell>
            <AdminTableCell label="Recipient gets" align="right"><span dir="ltr">{requestMoney(recipientAmount, recipientCurrency, "en")}</span></AdminTableCell>
            <AdminTableCell label="Status"><MilestoneStatus row={row} /></AdminTableCell>
            <AdminTableCell label="Sydney time"><AdminTableDate value={due || row.created_at} time prefix={due ? "Due " : ""} /></AdminTableCell>
            <AdminTableCell kind="actions">
              {requestHref && <Link className={`${styles.action} ${styles.transferAction}`} data-step={action.step ?? undefined} data-tone={action.tone}
                aria-label={actionDescription} title={actionDescription} href={requestHref}><TransferActionContent action={action} /></Link>}
              {!request && <button type="button" className={`${styles.action} ${styles.transferAction}`} data-step={action.step ?? undefined} data-tone={action.tone}
                aria-label={actionDescription} title={actionDescription} aria-haspopup="dialog" onClick={() => setOpenRowId(id)}><TransferActionContent action={action} /></button>}
              {request && <button type="button" className={styles.transferMore} aria-label={`Details and more actions for ${reference}`} title="Details & more actions"
                aria-haspopup="dialog" onClick={() => setOpenRowId(id)}><MoreHorizontal size={17} aria-hidden="true" /></button>}
            </AdminTableCell>
          </AdminTableRow>;
        })}</AdminDataTable>
    {openRow && <TransactionDetails key={openRow.id} row={openRow} bankAccounts={bankAccounts} onClose={() => setOpenRowId(null)} />}
  </>;
}
