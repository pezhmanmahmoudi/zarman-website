import type { LedgerRowInput } from "@/lib/accounting-engine";

/**
 * A matched customer whose payment went into a direct-settlement account and was
 * confirmed there. The amounts are the ones agreed on the request's transaction.
 */
export type FundedSettlementTrade = {
  transactionId: string;
  reference: string;
  /** When the payment was confirmed (ISO timestamp). */
  fundedAt: string;
  type: "buy_aud" | "sell_aud";
  amountAUD: number;
  amountToman: number;
  rate: number;
  feeAUD: number;
  /** The direct-settlement account the payment went into. */
  collectionAccountId: string;
  /** The direct-settlement account the recipient is paid through. */
  payoutAccountId: string;
  sender?: string | null;
};

type SettlementRow = LedgerRowInput & { transaction_id?: string | null; sender?: string | null };

/** The Sydney calendar day of a timestamp (YYYY-MM-DD), the day ledger rows are dated by. */
export function sydneyDay(timestamp: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date(timestamp));
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * Once a matched customer's payment is confirmed, it leaves the direct-settlement
 * account at once (to the other customer's recipient and to our own account), but
 * the customer's own trade is only booked when we pay their recipient. Until then
 * the account shows the payment as money we owe in the currency it was paid in,
 * so its value moves with the rate, although what we owe is the agreed payout.
 *
 * This books the customer's trade on the day the payment was confirmed instead:
 * the payout currency's direct-settlement account then owes the agreed payout,
 * which does not move with the rate, until our payment to the recipient (still
 * on the day it was made) clears it. A request that is not completed yet gets
 * the trade its completion will book, from its transaction's agreed amounts.
 * Nothing changes in the ledger itself; this is only how the profit is measured.
 */
export function bookSettlementTradesWhenFunded<T extends SettlementRow>(rows: T[], trades: FundedSettlementTrade[]): T[] {
  if (!trades.length) return rows;
  const byTransaction = new Map(trades.map(trade => [trade.transactionId, trade]));
  const booked = new Set<string>();
  const result = rows.map(row => {
    const trade = row.transaction_id ? byTransaction.get(row.transaction_id) : undefined;
    if (!trade || (row.entry_type ?? "trade") !== "trade") return row;
    booked.add(trade.transactionId);
    const fundedDay = sydneyDay(trade.fundedAt);
    return fundedDay < row.date_gregorian ? { ...row, date_gregorian: fundedDay, created_at: trade.fundedAt } : row;
  });
  for (const trade of trades) {
    if (booked.has(trade.transactionId)) continue;
    if (![trade.amountAUD, trade.amountToman, trade.rate].every(value => Number.isFinite(value) && value > 0)) continue;
    result.push({
      id: `settlement-${trade.transactionId}`,
      transaction_id: trade.transactionId,
      date_gregorian: sydneyDay(trade.fundedAt),
      created_at: trade.fundedAt,
      type: trade.type,
      entry_type: "trade",
      amount_aud: trade.amountAUD,
      amount_toman: trade.amountToman,
      exchange_rate: trade.rate,
      fee_aud: Math.max(0, trade.feeAUD || 0),
      payer_account_id: trade.payoutAccountId,
      receiver_account_id: trade.collectionAccountId,
      request_fee_entry_id: null,
      date_jalali: null,
      notes: `Direct settlement ${trade.reference}: recipient not paid yet`,
      sender: trade.sender ?? null,
    } as unknown as T);
  }
  return result;
}
