import { rowsIn, type Db } from "./direct-settlement-parties";

/**
 * Who stands on the Iranian side of an IFTI-DRA report (Pezhman, 23 Dec 2026).
 *
 * There is no separate agent in Iran. The report names the person who holds the Iranian
 * account the money went through. An account without a known holder stops the export, so
 * a report never carries another person's name.
 */

export type IranAccountHolder = { name: string; address: string; city: string; state: string; postcode: string; country: string };

const PEZHMAN: IranAccountHolder = {
  name: "Pezhman Mahmoudi",
  address: "Unit W2608 108 Donnison St",
  city: "GOSFORD",
  state: "NSW",
  postcode: "2250",
  country: "AUSTRALIA",
};

const HOLDER_BY_ACCOUNT: Record<string, IranAccountHolder> = {
  "Blu B_PM": PEZHMAN,
  "Melli B_NB": {
    name: "ZARMAN EXCHANGE PTY LTD (AGENT) - Nahid BabaeiLakeh",
    address: "Unit 4, Manzariye Street",
    city: "Rasht",
    state: "Gilan",
    postcode: "",
    country: "IRAN, ISLAMIC REPUBLICOF",
  },
};

type LedgerRow = { id: string; transaction_id: string | null; type: string; entry_type: string | null; payer_account_id: string | null; receiver_account_id: string | null };
type Account = { id: string; account_name: string; currency: string; direct_settlement?: boolean | null };

export type IranAccountHolders = {
  holders: Map<string, IranAccountHolder>;
  /** Transactions we can't name a holder for, with the account name when there is one. */
  unknown: Map<string, string>;
};

const LEDGER_COLUMNS = "id,transaction_id,type,entry_type,payer_account_id,receiver_account_id";

/** For a matched request the trade sits in a transit account; this finds the account of ours that took or paid the rest. */
async function ownAccountsInMatches(db: Db, transactionIds: string[]): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  const requests = (await rowsIn<{ id: string; transaction_id: string }>(db, "exchange_requests", "id,transaction_id", "transaction_id", transactionIds)) || [];
  if (!requests.length) return result;
  const requestIds = requests.map(request => request.id);
  const legs = (await rowsIn<{ payer_request_id: string; payee_request_id: string | null; currency: string; received_account_id: string | null }>(
    db, "exchange_request_match_legs", "payer_request_id,payee_request_id,currency,received_account_id", "payer_request_id", requestIds)) || [];
  const members = (await rowsIn<{ request_id: string; shortfall_ledger_id: string | null }>(
    db, "exchange_request_match_members", "request_id,shortfall_ledger_id", "request_id", requestIds)) || [];
  const shortfallIds = members.map(member => member.shortfall_ledger_id).filter((id): id is string => !!id);
  const shortfalls = shortfallIds.length ? (await rowsIn<LedgerRow>(db, "ledger", LEDGER_COLUMNS, "id", shortfallIds)) || [] : [];
  for (const request of requests) {
    const received = legs.filter(leg => leg.payer_request_id === request.id && !leg.payee_request_id).map(leg => leg.received_account_id);
    const paid = members.filter(member => member.request_id === request.id && member.shortfall_ledger_id)
      .map(member => shortfalls.find(row => row.id === member.shortfall_ledger_id)?.payer_account_id);
    result.set(request.transaction_id, [...received, ...paid].filter((id): id is string => !!id));
  }
  return result;
}

export async function loadIranAccountHolders(db: Db, transactionIds: string[]): Promise<IranAccountHolders> {
  const holders = new Map<string, IranAccountHolder>();
  const unknown = new Map<string, string>();
  const trades = ((await rowsIn<LedgerRow>(db, "ledger", LEDGER_COLUMNS, "transaction_id", transactionIds)) || [])
    .filter(row => (row.entry_type ?? "trade") === "trade");
  // Buying AUD pays Toman out of the Iranian account; selling AUD brings Toman into it.
  const iranAccountOf = (row: LedgerRow) => row.type === "buy_aud" ? row.payer_account_id : row.receiver_account_id;

  const accounts = new Map<string, Account>();
  const readAccounts = async (ids: Array<string | null>) => {
    const missing = [...new Set(ids)].filter((id): id is string => !!id && !accounts.has(id));
    if (!missing.length) return;
    // "*" because the direct_settlement column only exists once its migration is installed.
    for (const account of (await rowsIn<Account>(db, "bank_accounts", "*", "id", missing)) || []) accounts.set(account.id, account);
  };
  await readAccounts(trades.map(iranAccountOf));

  const matched = trades.filter(row => accounts.get(iranAccountOf(row) || "")?.direct_settlement).map(row => row.transaction_id!);
  const ownAccounts = matched.length ? await ownAccountsInMatches(db, matched) : new Map<string, string[]>();
  await readAccounts([...ownAccounts.values()].flat());

  for (const id of transactionIds) {
    const direct = matched.includes(id);
    const ids = direct ? ownAccounts.get(id) || [] : trades.filter(row => row.transaction_id === id).map(iranAccountOf);
    const names = [...new Set(ids.map(accountId => accounts.get(accountId || "")).filter(account => account?.currency === "IRT").map(account => account!.account_name.trim()))];
    // The customers settled everything between them: no Iranian account of ours was used, and the Director arranged it.
    if (direct && !names.length) { holders.set(id, PEZHMAN); continue; }
    const holder = names.length === 1 ? HOLDER_BY_ACCOUNT[names[0]] : undefined;
    if (holder) holders.set(id, holder); else unknown.set(id, names.join(" and "));
  }
  return { holders, unknown };
}

/** Why these rows can't be reported yet, or null when every Iranian account has a known holder. */
export function unknownHolderRefusal(rows: Array<{ id: string; reference_code?: string | null }>, unknown: Map<string, string>): string | null {
  const refused = rows.filter(row => unknown.has(String(row.id)));
  if (!refused.length) return null;
  const list = refused.map(row => `${row.reference_code || row.id} (${unknown.get(String(row.id)) || "no Iranian account in the ledger"})`).join(", ");
  return `${list}: the report needs the name and address of the person who holds this Iranian account, and we don't have them. Leave ${refused.length === 1 ? "it" : "them"} out of this export for now.`;
}
