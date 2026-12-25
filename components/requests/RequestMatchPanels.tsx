"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Clock3, Download, FileText } from "lucide-react";
import { getRequestMatchContext, getRequestReceiptUrl, releaseRequestMatch } from "@/app/actions/request.actions";
import type { ExchangeRequest, FundingBankDetails, RequestMatchContext, RequestMatchLeg, RequestMatchOption, RequestMatchParty, RequestMatchView, RequestReceipt } from "@/lib/requests/types";
import { requestDate, requestMoney } from "./request-labels";
import { editMatch, exactAmount, isInternational, mergedLeg, sameAccountGroups, splitReceived, transferKey, type EditedMatch, type MatchLimit } from "@/lib/requests/matching";
import { localiseAmountDraft, normaliseAmountDigits } from "@/lib/numbers";
import { SelectBox } from "@/components/ui/SelectBox/SelectBox";
import styles from "@/styles/requests/RequestMatch.module.css";

/**
 * Direct settlement in the admin request page (Pezhman, 22 Dec 2026): the match is
 * chosen in Request approval, and Steps 2 and 3 record it without picking accounts.
 */

type Account = { id: string; account_name: string; currency: string };
const money = (amount: number, currency: "AUD" | "IRT") => requestMoney(amount, currency, "en");
const firstName = (party?: RequestMatchParty) => party?.name.split(/\s+/)[0] || party?.reference || "";
const plural = (count: number) => `${count} transfer${count === 1 ? "" : "s"}`;

const unique = (values: string[]) => [...new Set(values)];

/** The transfers one customer makes. Requests that share a recipient account are one transfer. */
function transfersOf(legs: RequestMatchLeg[], payerId: string): RequestMatchLeg[] {
  return sameAccountGroups(legs.filter(leg => leg.payerRequestId === payerId), leg => !!leg.payeeRequestId)
    .map(group => ({ ...mergedLeg(group), payeeRequestIds: group.flatMap(leg => leg.payeeRequestId ?? []),
      parts: group.flatMap(leg => leg.id ? [{ id: leg.id, amount: leg.amount, payeeRequestId: leg.payeeRequestId }] : []) }));
}
const legKey = (leg: RequestMatchLeg) => transferKey(leg.payerRequestId, leg.payeeRequestIds ?? []);
const amountRule = (currency: "AUD" | "IRT") => currency === "IRT" ? "Enter the amount in whole Toman." : "Enter the amount in AUD, with up to two decimals.";
/** The admin's own amounts, by transfer. An account without one keeps its default. */
export type MatchAmounts = Record<string, string>;

/** An amount the admin may change, with its currency beside it. */
function AmountInput({ label, value, currency, onChange, disabled, invalid, describedBy }: {
  label: string; value: string; currency: "AUD" | "IRT"; onChange: (value: string) => void; disabled?: boolean; invalid?: boolean; describedBy?: string;
}) {
  return <span className={styles.amountInput} data-invalid={invalid || undefined}>
    <input type="text" inputMode={currency === "IRT" ? "numeric" : "decimal"} dir="ltr" autoComplete="off" aria-label={label} aria-invalid={invalid || undefined} aria-describedby={describedBy}
      value={localiseAmountDraft(value, "en")} onChange={event => onChange(normaliseAmountDigits(event.target.value))} disabled={disabled} />
    <small>{currency === "IRT" ? "Toman" : "AUD"}</small>
  </span>;
}
const payeesOf = (leg: RequestMatchLeg, byId: Map<string, RequestMatchParty>) => (leg.payeeRequestIds ?? []).map(id => byId.get(id)).filter(Boolean) as RequestMatchParty[];
const recipientOf = (payees: RequestMatchParty[]) => `${unique(payees.map(firstName)).join(" and ")}'s recipient`;
const references = (parties: RequestMatchParty[]) => parties.map(party => party.reference).join(" + ");

export function useRequestMatch(requestId: string | undefined, version: number | undefined, enabled: boolean) {
  const [context, setContext] = useState<RequestMatchContext | null>(null);
  const [error, setError] = useState("");
  const load = useCallback((active: () => boolean) => {
    if (!enabled || !requestId) return Promise.resolve();
    return getRequestMatchContext(requestId).then(result => {
      if (!active()) return;
      if (result?.data) { setContext(result.data); setError(""); }
      else if (result?.error) setError(result.error);
    }).catch(() => { if (active()) setError("If you approve now, the customer pays our account."); });
  }, [enabled, requestId]);
  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => { current = false; };
  }, [load, version]);
  const reload = useCallback(() => load(() => true), [load]);
  return { context, error, reload };
}

/**
 * The active match this request is in, with its parts already worked out. A request can be
 * in two: `match` holds what its customer pays, `also` who pays its recipient. Their
 * transfers are read together, so the payout never leaves one of them out.
 */
export function activeMatchFor(context: RequestMatchContext | null, requestId: string) {
  const views = [context?.match, context?.also].filter(view => !!view && view.status !== "released" && view.parties.some(party => party.requestId === requestId)) as RequestMatchView[];
  if (!views.length) return null;
  const mine = views.map(view => view.parties.find(party => party.requestId === requestId)!);
  const me = mine[0];
  const anchor = views[0].parties.find(party => party.role === "anchor");
  const parties = new Map(views.flatMap(view => view.parties).map(party => [party.requestId, party]));
  const match = { ...views[0], parties: [...parties.values()], legs: views.flatMap(view => view.legs) };
  const outgoing = transfersOf(match.legs, requestId);
  const incoming = match.legs.filter(leg => leg.payeeRequestId === requestId);
  const direct = incoming.reduce((sum, leg) => sum + leg.amount, 0);
  const shortfall = Math.max(0, Math.round((me.recipientAmount - direct) * 100) / 100);
  return { match, me, anchor, outgoing, incoming, shortfall, ownLeg: outgoing.find(leg => !leg.payeeRequestId) ?? null,
    anchorFunded: !!anchor?.fundedAt, active: views.some(view => view.status === "active"),
    /** Another customer was chosen to pay this recipient after this customer's own payment. */
    recipientMatched: mine.some((party, index) => party.prefunded && views[index].status === "active") };
}

function accountLine(account: FundingBankDetails) {
  return [account.bank_name, account.bsb ? `BSB ${account.bsb}` : "", account.account_number ? `Account ${account.account_number}` : "", account.iban, account.card_number]
    .filter(Boolean).join(" · ");
}

/** Money that touches our own accounts stands out from what customers pay each other. */
function OwnAccount() { return <em className={styles.own}>Our account</em>; }

type LegEditing = { amounts: MatchAmounts; edited: EditedMatch; onChange: (amounts: MatchAmounts) => void; disabled?: boolean };

/** What one account gets: at most what is still missing there, and less when the admin says so. */
function EditableLegAmount({ leg, name, editing }: { leg: RequestMatchLeg; name: string; editing: LegEditing }) {
  const key = legKey(leg), entered = editing.amounts[key], maximum = editing.edited.maximum[key] ?? leg.amount, issue = editing.edited.issues[key];
  const id = `match-amount-${key.replace(/[^a-z0-9]/gi, "-")}`;
  const others = Object.fromEntries(Object.entries(editing.amounts).filter(([other]) => other !== key));
  return <div className={styles.legEdit}>
    <AmountInput label={`Amount for ${name}`} value={entered ?? String(maximum)} currency={leg.currency} disabled={editing.disabled} invalid={!!issue} describedBy={id}
      onChange={value => editing.onChange({ ...others, [key]: value })} />
    <span id={id} data-issue={issue ? "" : undefined} role={issue ? "alert" : undefined}>{issue === "invalid" ? amountRule(leg.currency)
      : issue === "leaves_one_out" ? "Too low: one of these requests would get nothing. Enter more, or choose an option without it."
      : <>Up to <bdi>{money(maximum, leg.currency)}</bdi></>}
      {entered !== undefined && entered !== String(maximum) && <button type="button" className={styles.retry} disabled={editing.disabled} onClick={event => { event.preventDefault(); editing.onChange(others); }}>Use the maximum</button>}</span>
  </div>;
}

function LegList({ legs, parties, payerId, editing }: { legs: RequestMatchLeg[]; parties: RequestMatchParty[]; payerId: string; editing?: LegEditing }) {
  const byId = new Map(parties.map(party => [party.requestId, party]));
  return <ol className={styles.legs}>{transfersOf(legs, payerId).map((leg, index) => {
    const payees = payeesOf(leg, byId);
    return <li key={`${leg.payeeRequestId ?? "own"}-${index}`} data-own={!payees.length || undefined}>
      <span className={styles.legNumber}>{index + 1}</span>
      <div className={styles.legBody}>
        <strong dir="auto">{leg.account.account_name || "—"}</strong>
        <span><bdi dir="ltr">{accountLine(leg.account)}</bdi>{payees.length > 0 && ` · ${recipientOf(payees)}`}{payees.length > 1 && ` · ${references(payees)} together`}</span>
        {!payees.length && <OwnAccount />}
      </div>
      {editing && payees.length > 0 ? <EditableLegAmount leg={leg} name={leg.account.account_name || references(payees)} editing={editing} />
        : <bdi className={styles.legAmount}>{money(leg.amount, leg.currency)}</bdi>}
    </li>;
  })}</ol>;
}

function Shortfalls({ parties, shortfallByRequest }: { parties: RequestMatchParty[]; shortfallByRequest: Record<string, number> }) {
  const rows = parties.filter(party => (shortfallByRequest[party.requestId] ?? 0) > 0);
  if (!rows.length) return null;
  return <ul className={styles.shortfalls}>{rows.map(party => <li key={party.requestId}>
    We pay {party.recipientName || "the recipient"}{shortfallByRequest[party.requestId] < party.recipientAmount ? " the rest" : ""} from our account: <bdi>{money(shortfallByRequest[party.requestId], party.recipientCurrency)}</bdi>
  </li>)}</ul>;
}

/** What an option is for: how much money skips our own account, and how much still comes in. */
function paymentSplit(option: RequestMatchOption, payerId: string) {
  const legs = option.legs.filter(leg => leg.payerRequestId === payerId);
  const sum = (own: boolean) => legs.filter(leg => !leg.payeeRequestId === own).reduce((total, leg) => total + leg.amount, 0);
  return { direct: sum(false), ours: sum(true) };
}

/** The option with the admin's own amounts, and why it cannot be approved yet. */
export function editedMatchOption(context: RequestMatchContext | null, option: RequestMatchOption | null, amounts: MatchAmounts): { option: RequestMatchOption; edited: EditedMatch | null; limits: MatchLimit[]; issue: string | null } | null {
  if (!option) return null;
  if (!context?.amountsEditable || !option.sides?.length) return { option, edited: null, limits: [], issue: null };
  const edited = editMatch(option.sides, amounts);
  const sides = new Map(option.sides.map(side => [side.id, side]));
  const legs = edited.plan.legs.map(leg => ({ ...leg, account: (leg.payeeRequestId ? sides.get(leg.payeeRequestId)?.account : sides.get(leg.payerRequestId)?.ourAccount) ?? {} }));
  const payer = option.parties.find(party => party.role === "anchor");
  const issue = Object.keys(edited.issues).length ? "Check the amount of each account in the match."
    : edited.tooManyAccounts ? `With these amounts ${firstName(payer)} would see more than three accounts. Put one amount back to its maximum.`
    : edited.plan.valid ? null : "These amounts do not work for this match. Put one back to its maximum.";
  return { option: { ...option, legs, transfersByRequest: edited.plan.transfersByRequest, shortfallByRequest: edited.plan.shortfallByRequest, transfers: edited.plan.transfers }, edited, limits: edited.limits, issue };
}

const currencyName = (currency: "AUD" | "IRT") => currency === "AUD" ? "AUD" : "Toman";

/** Request approval: how will the customer pay? */
export function MatchChooser({ context, request, value, onChange, amounts = {}, onAmounts = () => {}, disabled }: {
  context: RequestMatchContext | null; request: ExchangeRequest; value: number | null; onChange: (value: number | null) => void; amounts?: MatchAmounts; onAmounts?: (amounts: MatchAmounts) => void; disabled?: boolean;
}) {
  if (!context?.available || context.match) return null;
  const name = request.quote.sender_snapshot?.name || "The customer";
  const short = name.split(/\s+/)[0];
  if (context.ineligible) return null;
  const currency = request.quote.funding_currency, aud = currency === "AUD";
  // An AUD payer with a Toman payer waiting: the notice below says where to choose the match.
  if (aud && !context.options.length && !context.toConfirm.length && context.possibleAnchors.length) return null;
  // Options arrive with the least money to our account first; one that needs fewer transfers is marked too.
  const extra = context.options.map(option => Object.values(option.transfersByRequest).reduce((sum, count) => sum + Math.max(0, count - 1), 0));
  const fewest = extra.indexOf(Math.min(...extra));
  return <fieldset className={styles.chooser} disabled={disabled}>
    <legend>How will {name} pay?</legend>
    {context.options.length === 0 && context.toConfirm.length > 0 && <ToConfirm context={context} />}
    {context.options.length === 0 && !context.toConfirm.length && <div className={styles.empty}>
      <Clock3 size={16} aria-hidden="true" />
      <span>No match available.{aud ? ` No Toman payer's recipient is waiting for AUD now, so ${short} pays our account. If a Toman payer comes before you pay ${short}'s recipient, you can still match them.` : ""}{context.waitMinutesLeft > 0 ? ` A match can still appear: you can wait up to ${context.waitMinutesLeft} more minute${context.waitMinutesLeft === 1 ? "" : "s"} before approving without one.` : ""}</span>
    </div>}
    {context.options.map((suggested, index) => {
      const change = value === index ? editedMatchOption(context, suggested, amounts) : null;
      const option = change?.option ?? suggested;
      const editing = change?.edited ? { amounts, edited: change.edited, onChange: onAmounts, disabled } : undefined;
      const counterparts = option.parties.filter(party => party.role === "counterpart");
      const selected = value === index;
      const others = unique(counterparts.map(party => party.prefunded ? `${firstName(party)}'s ${currencyName(party.fundingCurrency)} has arrived.` : `${firstName(party)} makes ${plural(option.transfersByRequest[party.requestId] ?? 0)}.`)).join(" ");
      const recipients = transfersOf(option.legs, request.id).filter(leg => leg.payeeRequestId).length;
      const split = paymentSplit(option, request.id);
      const payees = `${unique(counterparts.map(firstName)).join(" and ")}'s ${recipients === 1 ? "recipient" : "recipients"}`;
      return <label key={option.counterpartIds.join(",")} className={styles.option} data-selected={selected || undefined}>
        <input type="radio" name="request-match" checked={selected} onChange={() => onChange(index)} />
        <div className={styles.optionBody}>
          <div className={styles.optionHead}>
            <strong>Match with {counterparts.map(party => party.reference).join(" and ")} · {unique(counterparts.map(party => party.name)).join(", ")}</strong>
            {index === 0 ? <span className={styles.best}>Least {currencyName(currency)} to our account</span> : index === fewest && <span className={styles.best}>Fewest transfers</span>}
          </div>
          <p className={styles.optionLine}><bdi>{money(split.direct, currency)}</bdi> goes straight to {recipients === 1 ? "their recipient" : "their recipients"}. {split.ours > 0 ? <><bdi>{money(split.ours, currency)}</bdi> comes to our account.</> : "Nothing comes to our account."}</p>
          <p className={styles.optionLine}>{short} makes {plural(option.transfersByRequest[request.id] ?? 0)}. {others}</p>
          {selected && <div className={styles.optionDetail}>
            <h4>Accounts {short} will see</h4>
            <LegList legs={option.legs} parties={option.parties} payerId={request.id} editing={editing} />
            {editing && <p className={styles.muted}>Each account starts at the most it can get. If you lower one, the difference goes to the next account, and then to our own.</p>}
            {change?.edited?.tooManyAccounts && <p className={styles.error} role="alert">{change.issue}</p>}
            <p className={styles.adds}><Check size={14} aria-hidden="true" />Adds up to {short}&apos;s <bdi>{money(request.quote.funding_total, currency)}</bdi></p>
            {counterparts.filter(party => !party.prefunded).map(party => <div key={party.requestId}>
              <h4>Account{option.legs.filter(leg => leg.payerRequestId === party.requestId).length > 1 ? "s" : ""} {firstName(party)} will see, after {short}&apos;s payment is verified</h4>
              <LegList legs={option.legs} parties={option.parties} payerId={party.requestId} editing={editing} />
            </div>)}
            <Shortfalls parties={option.parties} shortfallByRequest={option.shortfallByRequest} />
            {aud && <div className={styles.notice} data-tone="wait"><strong>Only if you have not paid {payees} yet</strong><p>After you approve, do not send them this part yourself. They wait for {short}&apos;s payment.</p></div>}
          </div>}
        </div>
      </label>;
    })}
    {context.options.length > 0 && <span className={styles.or}>or</span>}
    <label className={styles.option} data-selected={value === null || undefined}>
      <input type="radio" name="request-match" checked={value === null} onChange={() => onChange(null)} />
      <div className={styles.optionBody}><div className={styles.optionHead}><strong>No match</strong></div><p className={styles.optionLine}>{short} pays our {currencyName(currency)} account.{!aud && context.options.length + context.toConfirm.length > 0 && " It cannot be matched later."}</p></div>
    </label>
    {context.options.length > 0 && context.toConfirm.length > 0 && <ToConfirm context={context} />}
    <p className={styles.muted}>{context.lockedCount > 0 ? `Not shown: ${context.lockedCount} request${context.lockedCount === 1 ? "" : "s"} already used in another match. ` : ""}{!isInternational(request) ? `Never matched: express requests${aud ? " and recipients of international payments" : ""}.` : "International payment: we always pay the institution ourselves. Only customers whose AUD has arrived can be matched."}</p>
  </fieldset>;
}

/** Why a customer the admin expects is not offered yet, and what to do about it. */
function ToConfirm({ context }: { context: RequestMatchContext }) {
  return <div className={styles.notice} data-tone="wait">
    <strong>{context.options.length ? "More can be matched" : "A match is possible"} after you confirm the {currencyName(context.toConfirm[0].currency)} payment</strong>
    <ul className={styles.toConfirm}>{context.toConfirm.map(item => <li key={item.requestId}>
      <span>{item.reference} · {item.name} · <bdi>{money(item.amount, item.currency)}</bdi> · {item.receiptSent ? "receipt sent" : "no receipt yet"}</span>
      <Link href={`/admin/transactions/requests/${item.requestId}`}>Open {item.reference}</Link>
    </li>)}</ul>
    <p>Confirm only when the money is in our account. Then come back here and choose the match.</p>
  </div>;
}

/** Request approval of a matched AUD payer, or a request whose recipient another customer could pay. */
export function MatchApprovalNotice({ context, request }: { context: RequestMatchContext | null; request: ExchangeRequest }) {
  const active = context ? activeMatchFor(context, request.id) : null;
  if (active && active.me.role === "counterpart" && !active.me.prefunded) {
    const anchor = active.anchor;
    return <div className={styles.notice} data-tone={active.anchorFunded ? "ready" : "wait"}>
      <strong>Direct settlement with {anchor?.reference} · {anchor?.name}</strong>
      <h4>Account{active.outgoing.length > 1 ? "s" : ""} {firstName(active.me)} will see</h4>
      <LegList legs={active.match.legs} parties={active.match.parties} payerId={request.id} />
      <p>{active.anchorFunded ? `${firstName(anchor)}'s payment is verified. Approve to show ${firstName(active.me)} this account.` : `Approve after ${firstName(anchor)}'s Toman payment is verified.`}</p>
    </div>;
  }
  if (context?.possibleAnchors.length && (!active || !active.recipientMatched)) {
    const currency = request.quote.recipient_currency;
    return <div className={styles.notice} data-tone="hint">
      <strong>{request.status === "ready" ? `Before you pay from our ${currencyName(currency)} account: this recipient can be paid by` : "Can be matched with"} {context.possibleAnchors.map(anchor => `${anchor.reference} · ${anchor.name}`).join(", ")}</strong>
      <p>Choose this request in the {currencyName(currency)} payer&apos;s Request approval: {context.possibleAnchors.map((anchor, index) => <span key={anchor.requestId}>{index > 0 && ", "}<Link href={`/admin/transactions/requests/${anchor.requestId}`}>open {anchor.reference}</Link></span>)}.</p>
    </div>;
  }
  return null;
}

/** Loading and failure states, so a request is never approved while a match is still unknown. */
export function MatchLoadNotice({ loading, error, payout, onRetry }: { loading: boolean; error: string; payout?: boolean; onRetry: () => void }) {
  if (error) return <div className={styles.notice} data-tone="wait" role="alert">
    <strong>Direct settlement could not be checked</strong>
    <p>{payout ? "Do not pay the recipient until this check works." : error} <button type="button" className={styles.retry} onClick={onRetry}>Try again</button></p>
  </div>;
  return loading ? <p className={styles.loading} role="status">{payout ? "Checking for a direct settlement…" : "Looking for a match…"}</p> : null;
}

/** Step 3 waits until every customer who pays this recipient has done so. */
export function matchPayoutBlocked(context: RequestMatchContext | null, requestId: string) {
  const active = activeMatchFor(context, requestId);
  return !!active && active.active && active.incoming.some(leg => !leg.verifiedAt);
}

export function matchApprovalBlocked(context: RequestMatchContext | null, requestId: string) {
  const active = activeMatchFor(context, requestId);
  return !!active && active.active && active.me.role === "counterpart" && !active.me.prefunded && !active.anchorFunded;
}

function AccountSelect({ id, label, value, onChange, accounts, currency, disabled, invalid }: {
  id: string; label: string; value: string; onChange: (value: string) => void; accounts: Account[]; currency: "AUD" | "IRT"; disabled?: boolean; invalid?: boolean;
}) {
  return <div className={styles.select} data-invalid={invalid || undefined}><span>{label} *</span><SelectBox id={id} ariaLabel={label} dir="ltr" placeholder="Select account" value={value} onChange={onChange} disabled={disabled}
    labeledOptions={accounts.filter(account => account.currency.toUpperCase() === currency || (currency === "IRT" && account.currency.toLowerCase() === "toman")).map(account => ({ value: account.id, label: `${account.account_name} (${currency})` }))} /></div>;
}

/** The receipts sent for one account, right under it. */
function LegReceipts({ receipts, missing = true }: { receipts: RequestReceipt[]; missing?: boolean }) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  async function open(id: string) {
    setOpening(true); setError("");
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    try {
      const result = await getRequestReceiptUrl(id);
      if (result.data) { if (tab) tab.location.href = result.data.url; else window.location.assign(result.data.url); }
      else { tab?.close(); setError(result.error || "Could not open the receipt."); }
    } catch { tab?.close(); setError("Could not open the receipt."); }
    finally { setOpening(false); }
  }
  if (!receipts.length) return missing ? <p className={styles.noReceipt}>No receipt yet</p> : null;
  return <ul className={styles.receipts}>{receipts.map(receipt => <li key={receipt.id}>
      <FileText size={16} aria-hidden="true" />
      <div><strong dir="auto">{receipt.original_name}</strong><small><bdi dir="ltr">{requestDate(receipt.created_at, "en")}</bdi> · {Math.ceil(receipt.size_bytes / 1024)} KB</small></div>
      <button type="button" className={styles.receipt} disabled={opening} aria-label={`View receipt: ${receipt.original_name}`} onClick={() => void open(receipt.id)}><Download size={14} aria-hidden="true" />View receipt</button>
    </li>)}
    {error && <li className={styles.noReceipt} role="alert">{error}</li>}</ul>;
}

/** Which account each receipt was sent for, once the rows below are no longer on screen. */
export function receiptAccounts(context: RequestMatchContext | null, requestId: string): Record<string, string> {
  const legs = activeMatchFor(context, requestId)?.outgoing ?? [];
  if (legs.length < 2) return {};
  return Object.fromEntries(legs.flatMap((leg, index) => (leg.receiptIds ?? []).map(id => [id, `Account ${index + 1} of ${legs.length} · ${leg.account.account_name || "—"}`])));
}

/**
 * Step 2 with the amounts that really arrived (Pezhman, 26 Dec 2026). Everything starts at
 * the agreed amount. The result says what the database will do with a different one.
 */
export function matchFundingEdit(context: RequestMatchContext | null, request: ExchangeRequest, amounts: MatchAmounts, finalRecipient: string | null) {
  const active = activeMatchFor(context, request.id);
  if (!active) return null;
  const byId = new Map(active.match.parties.map(party => [party.requestId, party]));
  const currency = request.quote.funding_currency, recipientCurrency = request.quote.recipient_currency;
  const usable = (value: string, unit: "AUD" | "IRT") => value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= Number.MAX_SAFE_INTEGER / 100 && exactAmount(Number(value), unit) === Number(value);
  const transfers = active.outgoing.map(leg => {
    const key = legKey(leg), value = amounts[key] ?? String(leg.amount), valid = usable(value, leg.currency);
    // A completed request has its final receipt: what its recipient got can no longer change.
    return { leg, key, value, valid, received: valid ? Number(value) : leg.amount, locked: payeesOf(leg, byId).some(party => party.status === "completed") };
  });
  const parts = transfers.flatMap(transfer => splitReceived(transfer.leg.parts ?? [], transfer.received, transfer.leg.currency));
  const received = new Map(parts.map(part => [part.id, part.amount]));
  const sum = (legs: RequestMatchLeg[], unit: "AUD" | "IRT") => exactAmount(legs.reduce((total, leg) => total + (received.get(leg.id ?? "") ?? leg.amount), 0), unit);
  const total = exactAmount(transfers.reduce((amount, transfer) => amount + transfer.received, 0), currency);
  const changed = transfers.some(transfer => transfer.received !== transfer.leg.amount);
  /** What a different amount means for each recipient this customer pays. */
  const effects = [...new Set(transfers.flatMap(transfer => transfer.leg.payeeRequestIds ?? []))].flatMap(id => {
    const party = byId.get(id), legs = active.match.legs.filter(leg => leg.payeeRequestId === id);
    const before = exactAmount(legs.reduce((amount, leg) => amount + leg.amount, 0), currency), now = sum(legs, currency);
    if (!party || before === now) return [];
    const difference = exactAmount(now - party.recipientAmount, currency);
    return [{ party, rest: difference < 0 ? -difference : 0, extra: difference > 0 ? difference : 0 }];
  });
  // Customers who were already shown their amount keep it; the others can still pay us instead.
  const incoming = active.incoming, promised = exactAmount(incoming.filter(leg => leg.verifiedAt || byId.get(leg.payerRequestId)?.approved).reduce((amount, leg) => amount + leg.amount, 0), recipientCurrency);
  const direct = exactAmount(incoming.reduce((amount, leg) => amount + leg.amount, 0), recipientCurrency);
  const recipientDefault = Math.max(Number(request.quote.recipient_amount), direct);
  const recipientValue = finalRecipient ?? String(recipientDefault);
  const recipientValid = usable(recipientValue, recipientCurrency) && Number(recipientValue) > 0;
  const recipient = recipientValid ? Number(recipientValue) : recipientDefault;
  const recipientIssue = !recipientValid ? amountRule(recipientCurrency) : recipient < promised ? `Other customers already pay this recipient ${money(promised, recipientCurrency)}. Enter at least this amount.` : null;
  const redirected = !recipientIssue && recipient < direct ? incoming.filter(leg => !leg.verifiedAt && !byId.get(leg.payerRequestId)?.approved).map(leg => firstName(byId.get(leg.payerRequestId))) : [];
  const issue = transfers.some(transfer => !transfer.valid) ? amountRule(currency) : total <= 0 ? "Enter the amount this customer paid." : null;
  return { transfers, total, expected: exactAmount(active.outgoing.reduce((amount, leg) => amount + leg.amount, 0), currency), changed, legAmounts: parts, effects, issue,
    ownReceived: transfers.some(transfer => !transfer.leg.payeeRequestIds?.length && transfer.received > 0),
    recipientValue, recipient, recipientChanged: recipient !== recipientDefault, recipientIssue, redirected: unique(redirected), direct };
}
export type MatchFundingEdit = NonNullable<ReturnType<typeof matchFundingEdit>>;

/** Step 2 of a matched payer: one card for each account the customer paid, with its receipt. */
export function MatchFundingRows({ context, request, receipts, accounts, ownAccount, onOwnAccount, edit, onAmounts = () => {}, amounts = {}, disabled, invalid }: {
  context: RequestMatchContext | null; request: ExchangeRequest; receipts: RequestReceipt[]; accounts: Account[]; ownAccount: string; onOwnAccount: (value: string) => void;
  edit?: MatchFundingEdit | null; amounts?: MatchAmounts; onAmounts?: (amounts: MatchAmounts) => void; disabled?: boolean; invalid?: boolean;
}) {
  const active = activeMatchFor(context, request.id);
  if (!active) return null;
  const byId = new Map(active.match.parties.map(party => [party.requestId, party]));
  const own = accounts.filter(account => account.id !== context?.directSettlementAccounts.AUD && account.id !== context?.directSettlementAccounts.IRT);
  const several = active.outgoing.length > 1, editable = !!context?.amountsEditable && !!edit;
  const receiptsFor = (leg: RequestMatchLeg) => several ? receipts.filter(receipt => leg.receiptIds?.includes(receipt.id)) : receipts;
  const linked = new Set(active.outgoing.flatMap(leg => receiptsFor(leg).map(receipt => receipt.id)));
  const unlinked = receipts.filter(receipt => !linked.has(receipt.id));
  return <div className={styles.rows}>
    <div className={styles.rowsHead}><h3>Payment evidence</h3>{several && <span>{active.outgoing.filter(leg => receiptsFor(leg).length).length} of {active.outgoing.length} accounts have a receipt</span>}</div>
    {active.outgoing.map((leg, index) => {
      const payees = payeesOf(leg, byId), transfer = edit?.transfers[index], hint = `match-received-${index}`;
      const different = !!transfer?.valid && transfer.received !== leg.amount;
      return <div key={index} className={styles.row} data-own={!payees.length || undefined}>
        <div className={styles.rowWho}>{several && <span>Account {index + 1} of {active.outgoing.length}</span>}<strong dir="auto">{leg.account.account_name}{leg.account.bank_name ? ` · ${leg.account.bank_name}` : ""}</strong>
          {payees.length ? <span>{`${recipientOf(payees)} (${references(payees)})`}</span> : <OwnAccount />}</div>
        {editable && transfer ? <div className={styles.rowAmount}><span>Received amount</span>
          <AmountInput label={`Received amount, ${leg.account.account_name || `account ${index + 1}`}`} value={transfer.value} currency={leg.currency} disabled={disabled || transfer.locked} invalid={!transfer.valid} describedBy={hint}
            onChange={value => onAmounts({ ...amounts, [transfer.key]: value })} />
          <span id={hint}>{transfer.locked ? `${references(payees)} is completed, so this amount can no longer change.` : !transfer.valid ? amountRule(leg.currency) : different ? <>Agreed: <bdi>{money(leg.amount, leg.currency)}</bdi></> : null}</span></div>
          : <div className={styles.rowAmount}><span>Received amount</span><bdi>{money(leg.amount, leg.currency)}</bdi></div>}
        {payees.length ? <div className={styles.rowAccount}><span>Account credited</span><strong>Direct to {references(payees)} recipient</strong></div>
          : <AccountSelect id="request-own-account" label="Account credited" value={ownAccount} onChange={onOwnAccount} accounts={own} currency={leg.currency} disabled={disabled || transfer?.received === 0} invalid={invalid} />}
        <div className={styles.rowReceipts}><LegReceipts receipts={receiptsFor(leg)} /></div>
      </div>;
    })}
    {unlinked.length > 0 && <div className={styles.unlinked}><strong>Receipts not linked to an account</strong><LegReceipts receipts={unlinked} missing={false} /></div>}
    {editable && edit.changed && !edit.issue && <div className={styles.notice} data-tone="wait" role="status">
      <strong>{firstName(active.me)} paid <bdi>{money(edit.total, request.quote.funding_currency)}</bdi> in total{edit.total !== edit.expected && <>, <bdi>{money(Math.abs(exactAmount(edit.total - edit.expected, request.quote.funding_currency)), request.quote.funding_currency)}</bdi> {edit.total < edit.expected ? "less" : "more"} than agreed</>}</strong>
      {edit.effects.map(({ party, rest, extra }) => <p key={party.requestId}>{rest > 0 ? <>We then pay {party.recipientName || recipientOf([party])} the rest from our account: <bdi>{money(rest, party.recipientCurrency)}</bdi> ({party.reference}).</>
        : extra > 0 ? <>{party.recipientName || recipientOf([party])} got <bdi>{money(extra, party.recipientCurrency)}</bdi> more than agreed. {party.reference} records the higher amount.</>
        : <>{party.recipientName || recipientOf([party])} got the full amount of {party.reference}.</>}</p>)}
    </div>}
    <p className={styles.muted}>{editable ? "Each amount starts at what was agreed. If a receipt shows a different figure, enter that one; enter 0 for a transfer that was not made. " : ""}Check every transfer in the receipts before you confirm. Direct transfers are recorded through the direct settlement account and need no bank entry.</p>
  </div>;
}

/** Step 2: what this customer's own recipient gets, when it is not the agreed amount. */
export function MatchRecipientAmount({ edit, currency, onChange, disabled }: { edit: MatchFundingEdit; currency: "AUD" | "IRT"; onChange: (value: string) => void; disabled?: boolean }) {
  return <div className={styles.rowAmount}><span>Recipient amount *</span>
    <AmountInput label="Recipient amount" value={edit.recipientValue} currency={currency} onChange={onChange} disabled={disabled} invalid={!!edit.recipientIssue} describedBy="match-recipient-hint" />
    <span id="match-recipient-hint" role={edit.recipientIssue ? "alert" : undefined}>{edit.recipientIssue ?? (edit.redirected.length ? `${edit.redirected.join(" and ")} then pays less to this recipient and the difference to our account.`
      : "What this customer's own recipient gets. It does not follow the received amount by itself.")}</span></div>;
}

/** The two things to check before a direct payment counts as paid. It never shows in our own bank. */
export function matchPaymentChecks(active: ReturnType<typeof activeMatchFor>): { payer: string; arrival: string } {
  const direct = active?.outgoing.filter(leg => leg.payeeRequestId) ?? [];
  const customer = active?.match.parties.find(party => party.requestId === direct[0]?.payeeRequestId);
  const recipient = direct[0]?.account.account_name || "The recipient";
  return {
    payer: `I checked ${(active?.outgoing.length ?? 0) > 1 ? "every receipt" : "the receipt"}: the amount is right and the money was sent from an account in the name of ${active?.me.name ?? "this customer"}.`,
    arrival: direct.length > 1 ? "Each recipient, or their customer, told us that the money arrived."
      : `${customer && customer.name !== recipient ? `${customer.name}, or the recipient ${recipient},` : recipient} told us that the money arrived.`,
  };
}

/** Step 3: the rest we really paid. A different amount changes what the recipient gets in total. */
export function matchRestEdit(context: RequestMatchContext | null, request: ExchangeRequest, draft: string | null) {
  const active = activeMatchFor(context, request.id);
  if (!active || active.shortfall <= 0) return null;
  const currency = request.quote.recipient_currency, value = draft ?? String(active.shortfall), amount = Number(value);
  const direct = exactAmount(active.incoming.reduce((sum, leg) => sum + leg.amount, 0), currency);
  const valid = value.trim() !== "" && Number.isFinite(amount) && amount >= 0 && exactAmount(amount, currency) === amount && (amount > 0 || direct > 0);
  return { value, amount: valid ? amount : active.shortfall, changed: valid && amount !== active.shortfall, recipient: exactAmount(direct + (valid ? amount : active.shortfall), currency), issue: valid ? null : amountRule(currency) };
}
export type MatchRest = NonNullable<ReturnType<typeof matchRestEdit>>;

/** Step 3 of a matched request: who paid the recipient, and any rest we paid. */
export function MatchPayout({ context, request, accounts, shortfallAccount, onShortfallAccount, rest, onRest, disabled, invalid }: {
  context: RequestMatchContext | null; request: ExchangeRequest; accounts: Account[]; shortfallAccount: string; onShortfallAccount: (value: string) => void;
  rest?: MatchRest | null; onRest?: (value: string) => void; disabled?: boolean; invalid?: boolean;
}) {
  const active = activeMatchFor(context, request.id);
  if (!active) return null;
  const byId = new Map(active.match.parties.map(party => [party.requestId, party]));
  const own = accounts.filter(account => account.id !== context?.directSettlementAccounts.AUD && account.id !== context?.directSettlementAccounts.IRT);
  return <div className={styles.rows}>
    {active.incoming.map((leg, index) => {
      const payer = byId.get(leg.payerRequestId);
      return <div key={index} className={styles.row}>
        <div className={styles.rowWho}><strong dir="auto">{leg.verifiedAt ? "Paid directly by" : "Will be paid directly by"} {payer?.name}</strong><span>{payer?.reference}{leg.verifiedAt ? " · verified" : " · not verified yet"}</span></div>
        <div className={styles.rowAmount}><span>Amount</span><bdi>{money(leg.amount, leg.currency)}</bdi></div>
      </div>;
    })}
    {active.incoming.some(leg => !leg.verifiedAt) && <div className={styles.notice} data-tone="wait">
      <strong>Do not pay this amount yourself</strong>
      <p>You can complete this request after {[...new Set(active.incoming.filter(leg => !leg.verifiedAt).map(leg => firstName(byId.get(leg.payerRequestId))))].join(" and ")}&apos;s payment is verified.</p>
    </div>}
    {active.shortfall > 0 && <div className={styles.row} data-own>
      <div className={styles.rowWho}><strong>{active.incoming.length ? "Rest paid by us" : "Paid by us"}</strong><span>{active.incoming.length ? "Pay this part to the recipient yourself" : "Pay the recipient yourself"}</span></div>
      {rest && onRest ? <div className={styles.rowAmount}><span>Amount</span>
        <AmountInput label="Amount we paid" value={rest.value} currency={request.quote.recipient_currency} onChange={onRest} disabled={disabled} invalid={!!rest.issue} describedBy="match-rest-hint" />
        <span id="match-rest-hint" role={rest.issue ? "alert" : undefined}>{rest.issue ?? (rest.changed ? <>Agreed: <bdi>{money(active.shortfall, request.quote.recipient_currency)}</bdi>. The recipient gets <bdi>{money(rest.recipient, request.quote.recipient_currency)}</bdi> in total.</> : "Edit it if you sent a different amount.")}</span></div>
        : <div className={styles.rowAmount}><span>Amount</span><bdi>{money(active.shortfall, request.quote.recipient_currency)}</bdi></div>}
      <AccountSelect id="request-shortfall-account" label="Paid from" value={shortfallAccount} onChange={onShortfallAccount} accounts={own} currency={request.quote.recipient_currency} disabled={disabled || rest?.amount === 0} invalid={invalid} />
    </div>}
  </div>;
}

/** Side card: the whole match at a glance, with release while no money has moved. */
export function MatchCard({ context, request, onChanged }: { context: RequestMatchContext | null; request: ExchangeRequest; onChanged: () => void }) {
  if (!context?.match) return null;
  if (!context.also) return <OneMatch match={context.match} title="Direct settlement" request={request} onChanged={onChanged} />;
  return <><OneMatch match={context.match} title="Direct settlement · customer's payment" request={request} onChanged={onChanged} />
    <OneMatch match={context.also} title="Direct settlement · recipient's payout" request={request} onChanged={onChanged} /></>;
}

function OneMatch({ match, title, request, onChanged }: { match: RequestMatchView; title: string; request: ExchangeRequest; onChanged: () => void }) {
  const [releasing, setReleasing] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canRelease = match.status === "active" && match.parties.every(party => party.prefunded || !party.fundedAt && (party.role === "anchor" || !party.approved));
  const release = async () => {
    setBusy(true); setError("");
    const result = await releaseRequestMatch({ matchId: match.id, reason }).catch(() => ({ error: "The match was not released. Please try again." }));
    setBusy(false);
    if ("error" in result && result.error) setError(result.error);
    else { setReleasing(false); setReason(""); onChanged(); }
  };
  return <section className={styles.card} aria-labelledby={`request-match-${match.id}`}>
    <div className={styles.cardHead}><h2 id={`request-match-${match.id}`}>{title}</h2><span className={styles.status} data-status={match.status}>{match.status === "active" ? "In progress" : match.status === "settled" ? "Settled" : "Released"}</span></div>
    {match.status === "released" && <p className={styles.muted}>Released{match.releaseReason ? `: ${match.releaseReason}` : ""}. This request continues with our accounts.</p>}
    <ul className={styles.parties}>{match.parties.map(party => <li key={party.requestId}>
      {party.requestId === request.id ? <strong>{party.reference} · {party.name}</strong> : <Link href={`/admin/transactions/requests/${party.requestId}`}>{party.reference} · {party.name}</Link>}
      <span>Pays <bdi>{money(party.fundingTotal, party.fundingCurrency)}</bdi> · {party.status === "completed" ? "completed" : party.prefunded ? "already paid" : party.fundedAt ? "payment verified" : party.approved ? "waiting for payment" : "waiting for approval"}</span>
    </li>)}</ul>
    {canRelease && !releasing && <button type="button" className={styles.link} onClick={() => setReleasing(true)}>Release match</button>}
    {releasing && <div className={styles.release}>
      <label>Reason (internal)<textarea value={reason} onChange={event => setReason(event.target.value)} rows={2} maxLength={500} /></label>
      <p className={styles.muted}>Each request then continues with our accounts. Only release before anyone has paid.</p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.releaseActions}><button type="button" className={styles.danger} disabled={busy || reason.trim().length < 3} onClick={() => void release()}>{busy ? "Releasing…" : "Release"}</button>
        <button type="button" className={styles.link} onClick={() => { setReleasing(false); setError(""); }}>Back</button></div>
    </div>}
  </section>;
}

/** What we still send ourselves. A matched payout must never read as "send the full amount" again. */
export function matchPayoutAmount(context: RequestMatchContext | null, request: ExchangeRequest) {
  const active = activeMatchFor(context, request.id);
  if (!active || !active.incoming.length) return null;
  return { toSend: active.shortfall, direct: active.incoming.reduce((sum, leg) => sum + leg.amount, 0), verified: active.incoming.every(leg => !!leg.verifiedAt) };
}

/** The payout card line that replaces "send from our account" for a matched request. */
export function MatchPayoutBadge({ context, request }: { context: RequestMatchContext | null; request: ExchangeRequest }) {
  const active = activeMatchFor(context, request.id);
  if (!active || !active.incoming.length) return null;
  const byId = new Map(active.match.parties.map(party => [party.requestId, party]));
  const payers = [...new Set(active.incoming.map(leg => leg.payerRequestId))].map(id => byId.get(id)).filter(Boolean) as RequestMatchParty[];
  const verified = active.incoming.every(leg => !!leg.verifiedAt);
  return <p className={styles.payoutBadge}>{verified ? "Paid directly by" : "Will be paid directly by"} {payers.map(party => `${party.name} · ${party.reference}`).join(", ")}{active.shortfall > 0 ? `; we pay the rest, ${money(active.shortfall, request.quote.recipient_currency)}` : ""}</p>;
}
