import type { ExchangeRequest, FundingBankDetails } from "./types";

/**
 * Direct settlement between customers in opposite directions (Pezhman, 22 Dec 2026).
 *
 * A Toman payer (the anchor) pays the Iranian recipients of one or more AUD payers,
 * and those AUD payers pay the anchor's Australian recipient. Whatever the customers
 * do not cover goes through our own accounts as usual. A counterpart whose AUD is
 * already in our account ("prefunded") makes no further transfer: the anchor pays
 * their recipient and we pay the anchor's recipient ourselves. The other way round, an
 * AUD payer can be the anchor and pay the Australian recipient of Toman payers whose
 * Toman has already arrived (Pezhman, 23 Dec 2026). The two sides of a request, what its
 * customer pays and what its recipient gets, are each used once. An international payment
 * is always paid out by us, but its Toman may go to recipients of AUD payers whose money
 * has arrived (Pezhman, 23 Dec 2026). The database function
 * approve_exchange_request_with_match computes the same legs and refuses a match
 * whose legs differ from what the admin saw.
 */

/** A Toman payer waits at most this long for a match before ordinary approval (Pezhman, 22 Dec 2026). */
export const MATCH_WAIT_MINUTES = 60;
export const MAX_MATCH_COUNTERPARTS = 3;
/** A customer is shown at most this many accounts; ours, when needed, is the last (Pezhman, 22 Dec 2026). */
export const MAX_ACCOUNTS_PER_PAYER = 3;
const MAX_CANDIDATES = 25;
const MAX_OPTIONS = 3;

type MatchSource = Pick<ExchangeRequest, "id" | "user_id" | "reference_code" | "quote"> & Partial<Pick<ExchangeRequest,
  "status" | "funding_status" | "funding_received" | "payment_approved_at" | "service_tier" | "payment_details" | "pricing_pending_acceptance" | "created_at">> & {
  /** What other customers already pay straight to this request's recipient. */
  directPaid?: number;
};

export type MatchLeg = { payerRequestId: string; payeeRequestId: string | null; currency: "AUD" | "IRT"; amount: number };
export type MatchPlan = {
  legs: MatchLeg[];
  /** Transfers each customer makes, by request id. */
  transfersByRequest: Record<string, number>;
  transfers: number;
  /** Transfers beyond the single one each paying customer would make without a match. */
  extraTransfers: number;
  /** Amounts that still go into (ownIn) or out of (shortfall) our own accounts. */
  ownIn: { AUD: number; IRT: number };
  shortfall: { AUD: number; IRT: number };
  shortfallByRequest: Record<string, number>;
  /** All money through our accounts, valued in Toman at the anchor's rate. */
  ourMoneyToman: number;
};
export type MatchOption = MatchPlan & { counterparts: MatchSource[] };

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const aud = (value: number) => Math.round(value * 100) / 100;
/** Whole Toman, or AUD to the cent. */
export const exactAmount = (value: number, currency: "AUD" | "IRT") => currency === "IRT" ? Math.round(value) : aud(value);

/** The account another customer is shown: holder name, bank and numbers only. */
export function recipientAccountForMatch(request: Pick<ExchangeRequest, "quote">): FundingBankDetails {
  const s = (request.quote.recipient_snapshot ?? {}) as Record<string, unknown>;
  const name = text(s.account_name) || text(s.full_name) || text(s.label);
  const iran = request.quote.recipient_currency === "IRT";
  const details: FundingBankDetails = {
    account_name: name || undefined,
    bank_name: text(s.bank_name) || undefined,
    bsb: !iran ? text(s.bsb) || undefined : undefined,
    account_number: text(s.account_number) || text(s.irt_account_number) || undefined,
    iban: iran ? (text(s.shaba_number) || text(s.iban)).replace(/\s/g, "").toUpperCase() || undefined : undefined,
    card_number: iran ? text(s.card_number) || undefined : undefined,
  };
  return Object.fromEntries(Object.entries(details).filter(([, value]) => value)) as FundingBankDetails;
}

function accountKey(account: FundingBankDetails): string | null {
  const plain = (value?: string) => (value ?? "").replace(/[\s-]/g, "").toUpperCase();
  if (account.iban) return `iban:${plain(account.iban)}`;
  if (account.bsb && account.account_number) return `bsb:${plain(account.bsb)}:${plain(account.account_number)}`;
  if (account.card_number) return `card:${plain(account.card_number)}`;
  return account.account_number ? `account:${plain(account.bank_name)}:${plain(account.account_number)}` : null;
}

/**
 * One customer's transfers, with those that go to the same bank account together: two
 * requests with one recipient are paid in one transfer, with one receipt (Pezhman, 23 Dec
 * 2026). The database keeps a leg for each request; our own account always stands alone.
 */
export function sameAccountGroups<T extends { account: FundingBankDetails }>(legs: T[], isDirect: (leg: T) => boolean): T[][] {
  const groups = new Map<string, T[]>();
  legs.forEach((leg, index) => {
    const key = (isDirect(leg) && accountKey(leg.account)) || `leg:${index}`;
    groups.set(key, [...(groups.get(key) ?? []), leg]);
  });
  return [...groups.values()];
}

/** The single transfer a customer sees for a group. A receipt sent for any part covers the whole transfer. */
export function mergedLeg<T extends { amount: number; receiptIds?: string[]; verifiedAt?: string | null }>(group: T[]): T {
  if (group.length === 1) return group[0];
  return { ...group[0], amount: aud(group.reduce((sum, leg) => sum + Number(leg.amount), 0)),
    ...(group.some(leg => leg.receiptIds) ? { receiptIds: [...new Set(group.flatMap(leg => leg.receiptIds ?? []))] } : {}),
    ...(group.some(leg => !leg.verifiedAt) ? { verifiedAt: null } : {}) };
}

/** A customer whose money has already arrived and whose recipient is still waiting. */
export function isPrefunded(request: MatchSource) {
  return request.status === "ready" && request.funding_status === "confirmed";
}

/** An international payment: we pay the institution ourselves, never another customer. */
export function isInternational(request: Pick<MatchSource, "quote">) {
  return !!(text(request.quote.institution_name) || text(request.quote.payment_link));
}

/** What the recipient still has to get, after transfers from other customers. */
export function recipientRemaining(request: MatchSource) {
  return Math.max(0, exactAmount(Number(request.quote.recipient_amount) - Number(request.directPaid || 0), request.quote.recipient_currency));
}

/** Why a request cannot be matched, or null. Membership of an earlier match is checked by the caller. */
export function matchIneligibility(request: MatchSource, role: "anchor" | "counterpart"): string | null {
  const q = request.quote;
  const international = isInternational(request);
  if (international && (role === "counterpart" || q.funding_currency !== "IRT")) return "International payments are paid out by us only.";
  if ((request.service_tier ?? q.service_tier) !== "standard" || Number(q.priority_fee_aud || 0) > 0) return "Express requests are not matched.";
  const received = role === "counterpart" && isPrefunded(request);
  if (!received && q.service_kind === "refund") return "The institution pays this refund to us, so it cannot pay another customer's recipient.";
  if (received && recipientRemaining(request) <= 0) return "Other customers already pay this recipient.";
  if (!received) {
    if (request.status && !["submitted", "under_review", "action_required"].includes(request.status)) return "Only requests waiting for approval can be matched.";
    if (request.payment_approved_at || (request.funding_status && request.funding_status !== "unpaid") || Number(request.funding_received || 0) !== 0 || request.pricing_pending_acceptance) {
      return "Only requests waiting for approval can be matched.";
    }
  }
  const account = recipientAccountForMatch(request);
  if (q.funding_currency === "IRT" && q.recipient_currency === "AUD") {
    if (role === "counterpart" && !received) return "The customer must pay in AUD.";
    if (!international && (!account.bsb || !account.account_number || !account.account_name)) return "The recipient's Australian account details are incomplete.";
  } else {
    if (q.funding_currency !== "AUD" || q.recipient_currency !== "IRT") return "The currencies do not fit.";
    // When an AUD payer pays first, nobody is shown their Iranian recipient.
    if (role === "counterpart" && (!account.account_name || !(account.iban || account.card_number || account.account_number))) return "The recipient's Iranian account details are incomplete.";
  }
  return null;
}

/** What one request brings to a match. Sent to the admin page, so amounts can be edited there with the same rule. */
export type MatchSide = {
  id: string; userId: string; reference: string; prefunded: boolean; international: boolean; rate: number;
  funding: number; fundingCurrency: "AUD" | "IRT"; remaining: number; recipientCurrency: "AUD" | "IRT";
  /** Where the recipient is paid, and where this customer pays us. */
  account: FundingBankDetails; ourAccount: FundingBankDetails;
};
/** The most one customer pays to one recipient, when the admin entered less than possible. */
export type MatchLimit = { payerRequestId: string; payeeRequestId: string; amount: number };

export function matchSide(request: MatchSource): MatchSide {
  const q = request.quote;
  return { id: request.id, userId: request.user_id, reference: request.reference_code, prefunded: isPrefunded(request), international: isInternational(request),
    rate: Number(q.applied_rate) || 0, funding: exactAmount(Number(q.funding_total), q.funding_currency), fundingCurrency: q.funding_currency,
    remaining: recipientRemaining(request), recipientCurrency: q.recipient_currency, account: recipientAccountForMatch(request), ourAccount: request.payment_details ?? {} };
}

export function computeMatchLegs(anchor: MatchSource, counterparts: MatchSource[], limits: MatchLimit[] = []) {
  return planMatch([anchor, ...counterparts].map(matchSide), limits);
}

/**
 * Same rule as the database: counterparts in order, each covers as much as it can. An
 * amount the admin lowered moves to the next recipient, and then to our own account.
 */
export function planMatch([anchor, ...counterparts]: MatchSide[], limits: MatchLimit[] = []): MatchPlan & { valid: boolean } {
  const legs: MatchLeg[] = [];
  const paid = anchor.fundingCurrency, back = anchor.recipientCurrency;
  const limit = (payer: string, payee: string) => Math.min(...limits.filter(item => item.payerRequestId === payer && item.payeeRequestId === payee).map(item => item.amount));
  let pays = anchor.funding;
  let needs = anchor.remaining;
  let valid = counterparts.length > 0 && counterparts.length <= MAX_MATCH_COUNTERPARTS;
  const ownIn = { AUD: 0, IRT: 0 }, shortfall = { AUD: 0, IRT: 0 };
  const shortfallByRequest: Record<string, number> = {};
  const transfersByRequest: Record<string, number> = { [anchor.id]: 0 };
  const paidAccounts = new Set<string>();
  for (const counterpart of counterparts) {
    const waiting = counterpart.remaining;
    const funding = exactAmount(counterpart.funding, back);
    const prefunded = counterpart.prefunded;
    // Nobody else can pay an institution, so an unpaid AUD payer has nothing to pay here.
    if (!prefunded && anchor.international) valid = false;
    const directLeg = Math.min(pays, waiting, limit(anchor.id, counterpart.id));
    const backLeg = prefunded ? 0 : exactAmount(Math.min(needs, funding, limit(counterpart.id, anchor.id)), back);
    if (directLeg <= 0 || (backLeg <= 0 && !prefunded) || counterpart.userId === anchor.userId || counterpart.fundingCurrency === paid) valid = false;
    pays = exactAmount(pays - directLeg, paid); needs = exactAmount(needs - backLeg, back);
    transfersByRequest[counterpart.id] = 0;
    if (directLeg > 0) {
      legs.push({ payerRequestId: anchor.id, payeeRequestId: counterpart.id, currency: paid, amount: directLeg });
      const key = accountKey(counterpart.account) ?? counterpart.id;
      if (!paidAccounts.has(key)) { paidAccounts.add(key); transfersByRequest[anchor.id] += 1; }
    }
    if (backLeg > 0) { legs.push({ payerRequestId: counterpart.id, payeeRequestId: anchor.id, currency: back, amount: backLeg }); transfersByRequest[counterpart.id] += 1; }
    const rest = prefunded ? 0 : exactAmount(funding - backLeg, back);
    if (rest > 0) { legs.push({ payerRequestId: counterpart.id, payeeRequestId: null, currency: back, amount: rest }); transfersByRequest[counterpart.id] += 1; ownIn[back] = exactAmount(ownIn[back] + rest, back); }
    shortfallByRequest[counterpart.id] = exactAmount(waiting - directLeg, paid);
    shortfall[paid] = exactAmount(shortfall[paid] + shortfallByRequest[counterpart.id], paid);
  }
  if (pays > 0) { legs.push({ payerRequestId: anchor.id, payeeRequestId: null, currency: paid, amount: pays }); transfersByRequest[anchor.id] += 1; ownIn[paid] = pays; }
  // The database counts one account per request, also when two requests share a recipient.
  if (legs.filter(leg => leg.payerRequestId === anchor.id).length > MAX_ACCOUNTS_PER_PAYER) valid = false;
  shortfallByRequest[anchor.id] = needs;
  shortfall[back] = needs;
  const counts = Object.values(transfersByRequest);
  const transfers = counts.reduce((sum, count) => sum + count, 0);
  // Everyone who still has to pay makes one transfer anyway; only the rest is caused by the match.
  const extraTransfers = transfers - counts.filter(count => count > 0).length;
  return { legs, valid, transfersByRequest, transfers, extraTransfers, ownIn, shortfall, shortfallByRequest,
    ourMoneyToman: Math.round(ownIn.IRT + shortfall.IRT + (ownIn.AUD + shortfall.AUD) * anchor.rate) };
}

/** One transfer to a recipient, by the requests it pays. The admin's amounts are kept under this key. */
export const transferKey = (payerRequestId: string, payeeRequestIds: string[]) => `${payerRequestId}>${payeeRequestIds.join("+")}`;
const validAmount = (value: number, currency: "AUD" | "IRT") => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER / 100 && exactAmount(value, currency) === value;

export type EditedMatch = {
  plan: MatchPlan & { valid: boolean }; limits: MatchLimit[];
  /** The most each account can get, and why an entered amount cannot be used. */
  maximum: Record<string, number>; issues: Record<string, "invalid" | "too_much" | "leaves_one_out">;
  /** The customer who pays first would be shown more accounts than allowed. */
  tooManyAccounts: boolean;
};

/**
 * The transfers of a match with the admin's own amounts (Pezhman, 26 Dec 2026). Every
 * account starts at the most it can get; the admin can only lower it.
 */
export function editMatch(sides: MatchSide[], entered: Record<string, string>): EditedMatch {
  const byId = new Map(sides.map(side => [side.id, side]));
  const limits: MatchLimit[] = [], maximum: EditedMatch["maximum"] = {}, issues: EditedMatch["issues"] = {};
  const directGroups = (plan: MatchPlan, payer: string) => sameAccountGroups(plan.legs.filter(leg => leg.payerRequestId === payer && leg.payeeRequestId)
    .map(leg => ({ ...leg, account: byId.get(leg.payeeRequestId!)!.account })), () => true);
  const base = planMatch(sides);
  for (const side of sides) for (const { payees } of directGroups(base, side.id).map(group => ({ payees: group.map(leg => leg.payeeRequestId!) }))) {
    const key = transferKey(side.id, payees);
    const now = planMatch(sides, limits).legs.filter(leg => leg.payerRequestId === side.id && !!leg.payeeRequestId && payees.includes(leg.payeeRequestId));
    const currency = side.fundingCurrency;
    maximum[key] = exactAmount(now.reduce((sum, leg) => sum + leg.amount, 0), currency);
    if (entered[key] === undefined) continue;
    const amount = Number(entered[key]);
    if (!entered[key].trim() || !validAmount(amount, currency) || amount <= 0) { issues[key] = "invalid"; continue; }
    if (amount > maximum[key]) { issues[key] = "too_much"; continue; }
    // Two requests with one recipient: the last one gets less first, and none may drop out.
    let cut = exactAmount(maximum[key] - amount, currency);
    const lowered: MatchLimit[] = [];
    for (const leg of [...now].reverse()) {
      const part = Math.min(cut, leg.amount);
      if (part > 0) lowered.push({ payerRequestId: side.id, payeeRequestId: leg.payeeRequestId!, amount: exactAmount(leg.amount - part, currency) });
      cut = exactAmount(cut - part, currency);
    }
    if (lowered.some(item => item.amount <= 0)) { issues[key] = "leaves_one_out"; continue; }
    limits.push(...lowered);
  }
  const plan = planMatch(sides, limits);
  return { plan, limits, maximum, issues, tooManyAccounts: plan.legs.filter(leg => leg.payerRequestId === sides[0]?.id).length > MAX_ACCOUNTS_PER_PAYER };
}

/** What arrived in one transfer, shared between the requests it pays: in order, and any extra goes to the last. */
export function splitReceived<T extends { id: string; amount: number }>(legs: T[], received: number, currency: "AUD" | "IRT"): Array<{ id: string; amount: number }> {
  let left = received;
  return legs.map((leg, index) => {
    const amount = index === legs.length - 1 ? left : Math.min(left, leg.amount);
    left = exactAmount(left - amount, currency);
    return { id: leg.id, amount };
  });
}

function* orderedSubsets<T>(items: T[], size: number): Generator<T[]> {
  if (size === 0) { yield []; return; }
  for (let i = 0; i < items.length; i++) {
    const rest = items.slice(0, i).concat(items.slice(i + 1));
    for (const tail of orderedSubsets(rest, size - 1)) yield [items[i], ...tail];
  }
}

/**
 * Ranked match options for an anchor. Rule (Pezhman, 22 Dec 2026): the least money paid
 * to our own account comes first; among equals, customers make the fewest transfers. The
 * best option for each other number of customers comes before near-equal alternatives, so
 * the admin can still choose fewer transfers.
 */
export function suggestMatches(anchor: MatchSource, candidates: MatchSource[], limit = MAX_OPTIONS): MatchOption[] {
  if (matchIneligibility(anchor, "anchor")) return [];
  // Closest AUD amounts first keeps the search small and the best options in it.
  const distance = (candidate: MatchSource) => Math.abs(anchor.quote.funding_currency === "IRT"
    ? Number(candidate.quote.funding_total) - Number(anchor.quote.recipient_amount)
    : recipientRemaining(candidate) - Number(anchor.quote.funding_total));
  const eligible = candidates
    .filter(candidate => candidate.id !== anchor.id && candidate.user_id !== anchor.user_id
      && candidate.quote.funding_currency !== anchor.quote.funding_currency && (isPrefunded(candidate) || !isInternational(anchor)) && !matchIneligibility(candidate, "counterpart"))
    .sort((left, right) => distance(left) - distance(right))
    .slice(0, MAX_CANDIDATES);
  const best = new Map<string, MatchOption>();
  for (let size = 1; size <= Math.min(MAX_MATCH_COUNTERPARTS, eligible.length); size++) {
    for (const counterparts of orderedSubsets(eligible, size)) {
      const plan = computeMatchLegs(anchor, counterparts);
      if (!plan.valid) continue;
      const key = counterparts.map(counterpart => counterpart.id).sort().join(",");
      const current = best.get(key);
      if (!current || compareOptions(plan, current) < 0) best.set(key, { ...plan, counterparts });
    }
  }
  const ranked = [...best.values()].sort(compareOptions);
  const leaders = ranked.filter((option, index) => ranked.findIndex(other => other.counterparts.length === option.counterparts.length) === index);
  return [...leaders, ...ranked.filter(option => !leaders.includes(option))].slice(0, limit).sort(compareOptions);
}

function compareOptions(left: MatchPlan, right: MatchPlan) {
  return left.ownIn.IRT - right.ownIn.IRT || left.ownIn.AUD - right.ownIn.AUD
    || left.extraTransfers - right.extraTransfers || left.ourMoneyToman - right.ourMoneyToman;
}

/** Minutes left of the wait for a match, or 0 once it has passed. */
export function matchWaitMinutesLeft(createdAt: string | null | undefined, now = Date.now()) {
  const created = createdAt ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(created)) return 0;
  return Math.max(0, Math.ceil((created + MATCH_WAIT_MINUTES * 60_000 - now) / 60_000));
}

/** Toman amounts are paid in rial by Iranian banks: copy them with one extra zero. */
export function copyableAmount(amount: number, currency: "AUD" | "IRT") {
  return currency === "IRT" ? String(Math.round(Number(amount)) * 10) : Number(amount).toFixed(2);
}
