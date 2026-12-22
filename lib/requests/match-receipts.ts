import type { CustomerPaymentLeg, ExchangeRequest, FundingBankDetails } from "./types";
import { sameAccountGroups } from "./matching";

/**
 * A matched customer may pay several accounts, each with its own receipt. The database
 * keeps the first receipt as payment evidence (so nothing expires or is cancelled while
 * money is moving), but the customer still has to act until every account has one.
 */
type Row = Record<string, unknown>;
type Query = PromiseLike<{ data: unknown[] | null; error: { code?: string } | null }>;
type Db = { from: (table: string) => { select: (columns: string) => { in: (column: string, values: string[]) => Query } } };

export const receiptsMissing = (legs?: Pick<CustomerPaymentLeg, "receiptIds">[] | null) => !!legs && legs.length > 1 && legs.some(leg => !leg.receiptIds.length);
const maybeWaiting = (request: ExchangeRequest) => !!request.evidence_submitted_at && !!request.payment_approved_at && ["unpaid", "partial"].includes(request.funding_status);
export const stillPaying = (request: ExchangeRequest): ExchangeRequest => maybeWaiting(request) ? { ...request, evidence_submitted_at: null } : request;

/** Customer lists: requests with an account still waiting for its receipt stay "action required". */
export async function withMissingReceipts(source: unknown, requests: ExchangeRequest[]): Promise<ExchangeRequest[]> {
  const db = source as Db;
  const ids = requests.filter(maybeWaiting).map(request => request.id);
  if (!ids.length) return requests;
  const read = async (table: string, columns: string, column: string, values: string[]) => {
    if (!values.length) return [];
    const { data, error } = await db.from(table).select(columns).in(column, values);
    // The direct settlement migration may not be installed yet.
    if (error) { if (["42P01", "PGRST205"].includes(error.code || "")) return []; throw error; }
    return (data || []) as Row[];
  };
  const legs = await read("exchange_request_match_legs", "id,match_id,payer_request_id,payee_request_id,account_snapshot", "payer_request_id", ids);
  const [matches, receipts] = await Promise.all([
    read("exchange_request_matches", "id,status", "id", [...new Set(legs.map(leg => String(leg.match_id)))]),
    read("exchange_request_match_leg_receipts", "leg_id", "leg_id", legs.map(leg => String(leg.id))),
  ]);
  const live = new Set(matches.filter(match => match.status !== "released").map(match => match.id));
  const received = new Set(receipts.map(receipt => receipt.leg_id));
  return requests.map(request => {
    const mine = legs.filter(leg => leg.payer_request_id === request.id && live.has(leg.match_id))
      .map(leg => ({ id: leg.id, direct: !!leg.payee_request_id, account: (leg.account_snapshot ?? {}) as FundingBankDetails }));
    return receiptsMissing(sameAccountGroups(mine, leg => leg.direct).map(group => ({ receiptIds: group.filter(leg => received.has(leg.id)).map(leg => String(leg.id)) })))
      ? stillPaying(request) : request;
  });
}
