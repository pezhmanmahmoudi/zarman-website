/**
 * IFTI-DRA "if different" columns for direct settlement (Pezhman, 21–22 Dec 2026).
 *
 * One report row stays per customer instruction (AUSTRAC RSP IFTI guidance). When
 * another customer received the ordering customer's money, that person goes in
 * "accepting the money or property (if different)"; when another customer paid the
 * beneficiary, that customer goes in "distributing money or property (if different)".
 * The spreadsheet has room for one person in each. AUSTRAC's answer (22 Dec 2026): when
 * it can't hold everyone, report that transaction with data entry in AUSTRAC Online.
 */

export type ReportParty = { name: string; address: string; city: string; state: string; postcode: string; country: string };
/** One person and how much of the customer's or the beneficiary's money they handled. */
export type ReportPartyShare = ReportParty & { amount: number; currency: string };
export type DirectSettlementReportInfo = {
  accepting: ReportParty | null;
  /** True when none of the ordering customer's money reached our own account. */
  acceptsAll: boolean;
  distributing: ReportParty | null;
  /** True when other customers paid the whole payout. */
  distributesAll: boolean;
  /** Everyone other than us, largest amount first. */
  acceptingAll: ReportPartyShare[];
  distributingAll: ReportPartyShare[];
  /** More people than the spreadsheet can hold: the report is typed into AUSTRAC Online. */
  needsDataEntry: boolean;
};

type Leg = { match_id: string; payer_request_id: string; payee_request_id: string | null; currency?: string | null; amount: number | string };
type RequestRow = { id: string; transaction_id: string | null; user_id: string; quote: { recipient_id?: string | null; recipient_amount?: number | string; recipient_currency?: string } };
type Query = PromiseLike<{ data: unknown[] | null; error: { code?: string; message?: string } | null }>;
export type Db = { from: (table: string) => { select: (columns: string) => { in: (column: string, values: string[]) => Query } } };

const UNNAMED: ReportParty = { name: "", address: "", city: "", state: "", postcode: "", country: "" };
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const missing = (error: { code?: string } | null) => ["42P01", "PGRST205", "PGRST200", "42703"].includes(error?.code || "");

// The ids travel in the URL, so a long list is read in parts.
const IDS_PER_READ = 100;

export async function rowsIn<T>(db: Db, table: string, columns: string, column: string, values: string[]): Promise<T[] | null> {
  const parts = Array.from({ length: Math.ceil(values.length / IDS_PER_READ) }, (_, part) => values.slice(part * IDS_PER_READ, (part + 1) * IDS_PER_READ));
  const results = await Promise.all(parts.map(part => db.from(table).select(columns).in(column, part)));
  const rows: T[] = [];
  for (const { data, error } of results) {
    if (error) { if (missing(error)) return null; throw new Error(error.message || "Could not load direct settlement records."); }
    rows.push(...(data || []) as T[]);
  }
  return rows;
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
  const legs = (await rowsIn<Leg>(db, "exchange_request_match_legs", "match_id,payer_request_id,payee_request_id,currency,amount", "match_id", [...live])) || [];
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
  // Without a person on file the request id stands in, so two unknown people never count as one.
  const recipientOf = (requestId: string) => text(requestById.get(requestId)?.quote?.recipient_id) || requestId;
  const customerOf = (requestId: string) => requestById.get(requestId)?.user_id || requestId;

  /** One entry per person, even when they appear in several transfers. */
  function shares(list: Leg[], personOf: (leg: Leg) => string, partyOf: (person: string) => ReportParty | null): ReportPartyShare[] {
    const totals = new Map<string, { amount: number; currency: string }>();
    for (const leg of list) {
      const person = personOf(leg);
      totals.set(person, { amount: (totals.get(person)?.amount || 0) + Number(leg.amount), currency: text(leg.currency) });
    }
    return [...totals].map(([person, total]) => ({ ...(partyOf(person) || UNNAMED), ...total })).sort((a, b) => b.amount - a.amount);
  }
  const named = (share?: ReportPartyShare): ReportParty | null => {
    if (!share?.name) return null;
    const { name, address, city, state, postcode, country } = share;
    return { name, address, city, state, postcode, country };
  };

  for (const request of reported) {
    if (!request.transaction_id || !members.some(member => member.request_id === request.id && live.has(member.match_id))) continue;
    const outgoing = legs.filter(leg => leg.payer_request_id === request.id);
    const incoming = legs.filter(leg => leg.payee_request_id === request.id);
    const acceptingAll = shares(outgoing.filter(leg => leg.payee_request_id), leg => recipientOf(leg.payee_request_id!), id => recipientParty(recipientById.get(id)));
    const distributingAll = shares(incoming, leg => customerOf(leg.payer_request_id), id => customerParty(profileById.get(id)));
    const paidDirectly = incoming.reduce((sum, leg) => sum + Number(leg.amount), 0);
    result.set(request.transaction_id, {
      accepting: named(acceptingAll[0]),
      acceptsAll: outgoing.length > 0 && outgoing.every(leg => !!leg.payee_request_id),
      distributing: named(distributingAll[0]),
      distributesAll: paidDirectly > 0 && paidDirectly >= Number(request.quote?.recipient_amount ?? Infinity),
      acceptingAll,
      distributingAll,
      needsDataEntry: acceptingAll.length > 1 || distributingAll.length > 1,
    });
  }
  return result;
}
