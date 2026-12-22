/**
 * IFTI-DRA "if different" columns for direct settlement (Pezhman, 21–22 Dec 2026).
 *
 * One report row stays per customer instruction (AUSTRAC RSP IFTI guidance). When
 * another customer received the ordering customer's money, that person goes in
 * "accepting the money or property (if different)"; when another customer paid the
 * beneficiary, that customer goes in "distributing money or property (if different)".
 * Each slot holds one name: with several people, the largest transfer is reported.
 * AUSTRAC's answer to our email may change this; the ledger keeps every transfer.
 */

export type ReportParty = { name: string; address: string; city: string; state: string; postcode: string; country: string };
export type DirectSettlementReportInfo = {
  accepting: ReportParty | null;
  /** True when none of the ordering customer's money reached our own account. */
  acceptsAll: boolean;
  distributing: ReportParty | null;
  /** True when other customers paid the whole payout. */
  distributesAll: boolean;
};

type Leg = { match_id: string; payer_request_id: string; payee_request_id: string | null; amount: number | string };
type RequestRow = { id: string; transaction_id: string | null; user_id: string; quote: { recipient_id?: string | null; recipient_amount?: number | string; recipient_currency?: string } };
type Query = PromiseLike<{ data: unknown[] | null; error: { code?: string; message?: string } | null }>;
type Db = { from: (table: string) => { select: (columns: string) => { in: (column: string, values: string[]) => Query } } };

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const missing = (error: { code?: string } | null) => ["42P01", "PGRST205", "PGRST200", "42703"].includes(error?.code || "");

async function rowsIn<T>(db: Db, table: string, columns: string, column: string, values: string[]): Promise<T[] | null> {
  if (!values.length) return [];
  const { data, error } = await db.from(table).select(columns).in(column, values);
  if (error) { if (missing(error)) return null; throw new Error(error.message || "Could not load direct settlement records."); }
  return (data || []) as T[];
}

function recipientParty(recipient: Record<string, unknown> | undefined): ReportParty | null {
  if (!recipient) return null;
  const australian = recipient.direction === "aud";
  const name = text(recipient.full_name) || text(recipient.account_name) || text(recipient.label);
  if (!name) return null;
  return {
    name,
    address: text(australian ? recipient.residential_address : recipient.irt_address),
    city: text(australian ? recipient.residential_city : recipient.irt_city),
    state: text(australian ? recipient.residential_state : recipient.irt_state),
    postcode: text(australian ? recipient.residential_postcode : recipient.irt_postcode),
    country: text(australian ? recipient.residential_country : recipient.irt_country) || (australian ? "Australia" : "Iran"),
  };
}

function customerParty(profile: Record<string, unknown> | undefined): ReportParty | null {
  if (!profile) return null;
  const name = [text(profile.first_name), text(profile.last_name)].filter(Boolean).join(" ");
  if (!name) return null;
  return { name, address: text(profile.address), city: text(profile.city), state: text(profile.state), postcode: text(profile.postcode), country: text(profile.country) };
}

/** Direct settlement parties by transaction id. Empty when nothing was matched or the migration is not installed. */
export async function loadDirectSettlementParties(db: Db, transactionIds: string[]): Promise<Map<string, DirectSettlementReportInfo>> {
  const result = new Map<string, DirectSettlementReportInfo>();
  const reported = await rowsIn<RequestRow>(db, "exchange_requests", "id,transaction_id,user_id,quote", "transaction_id", transactionIds);
  if (!reported?.length) return result;
  const members = await rowsIn<{ match_id: string; request_id: string }>(db, "exchange_request_match_members", "match_id,request_id", "request_id", reported.map(row => row.id));
  if (!members?.length) return result;
  const matches = await rowsIn<{ id: string; status: string }>(db, "exchange_request_matches", "id,status", "id", [...new Set(members.map(member => member.match_id))]);
  const live = new Set((matches || []).filter(match => match.status !== "released").map(match => match.id));
  if (!live.size) return result;
  const legs = (await rowsIn<Leg>(db, "exchange_request_match_legs", "match_id,payer_request_id,payee_request_id,amount", "match_id", [...live])) || [];
  const involvedIds = [...new Set(legs.flatMap(leg => [leg.payer_request_id, leg.payee_request_id].filter((id): id is string => !!id)))];
  const involved = (await rowsIn<RequestRow>(db, "exchange_requests", "id,transaction_id,user_id,quote", "id", involvedIds)) || [];
  const requestById = new Map(involved.map(row => [row.id, row]));
  const profiles = (await rowsIn<Record<string, unknown>>(db, "profiles", "id,first_name,last_name,address,city,state,postcode,country", "id",
    [...new Set(involved.map(row => row.user_id))])) || [];
  const profileById = new Map(profiles.map(profile => [String(profile.id), profile]));
  const recipients = (await rowsIn<Record<string, unknown>>(db, "recipients",
    "id,direction,label,full_name,account_name,residential_address,residential_city,residential_state,residential_postcode,residential_country,irt_address,irt_city,irt_state,irt_postcode,irt_country",
    "id", [...new Set(involved.map(row => text(row.quote?.recipient_id)).filter(Boolean))])) || [];
  const recipientById = new Map(recipients.map(recipient => [String(recipient.id), recipient]));
  const largest = (list: Leg[]) => list.reduce<Leg | null>((best, leg) => !best || Number(leg.amount) > Number(best.amount) ? leg : best, null);

  for (const request of reported) {
    if (!request.transaction_id || !members.some(member => member.request_id === request.id && live.has(member.match_id))) continue;
    const outgoing = legs.filter(leg => leg.payer_request_id === request.id);
    const incoming = legs.filter(leg => leg.payee_request_id === request.id);
    const toCustomer = largest(outgoing.filter(leg => leg.payee_request_id));
    const fromCustomer = largest(incoming);
    const payee = toCustomer?.payee_request_id ? requestById.get(toCustomer.payee_request_id) : undefined;
    const payer = fromCustomer ? requestById.get(fromCustomer.payer_request_id) : undefined;
    const paidDirectly = incoming.reduce((sum, leg) => sum + Number(leg.amount), 0);
    result.set(request.transaction_id, {
      accepting: payee ? recipientParty(recipientById.get(text(payee.quote?.recipient_id))) : null,
      acceptsAll: outgoing.length > 0 && outgoing.every(leg => !!leg.payee_request_id),
      distributing: payer ? customerParty(profileById.get(payer.user_id)) : null,
      distributesAll: paidDirectly > 0 && paidDirectly >= Number(request.quote?.recipient_amount ?? Infinity),
    });
  }
  return result;
}
