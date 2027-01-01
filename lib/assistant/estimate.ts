import { calculateQuoteMoney } from "@/lib/requests/quote-money";
import { activeSpecials } from "@/lib/special-rate";
import type { EstimateDirection, TransferEstimate } from "./events";
import type { LiveData } from "./live-facts";

type Currency = "AUD" | "IRT";
export type EstimateInput = { direction: EstimateDirection; amount: number; currency: Currency };

/** The one tool the assistant has: the website calculator's own maths at the live rate and fee rule. */
export const ESTIMATE_TOOL = {
  name: "estimate_transfer",
  description:
    "Estimate a transfer with the website calculator's own maths, at today's published rate and the live fee rule. Call it whenever the visitor gives an amount and wants to know what it converts to or costs; never convert amounts yourself. The chat window shows the result to the visitor as a card. " +
    "It knows the ordinary transfer fee only: do not call it for a hotel or flight booking or for a refund from an institution. For those two give the fee rule and say that the transfer form shows the exact amount. " +
    "direction: australia_to_iran when the customer pays Australian dollars in Australia and the recipient gets toman in Iran; iran_to_australia when the customer pays toman in Iran and the recipient (a person or an organisation such as a university) gets Australian dollars. " +
    "currency: the currency of the amount the visitor gave, AUD or IRT (toman). In australia_to_iran an AUD amount is what the customer sends and a toman amount is what the recipient should get. In iran_to_australia an AUD amount is what the recipient should get and a toman amount is the customer's total budget. " +
    "amount: a plain number (convert Persian digits; 'two thousand' = 2000; toman, not rial: 10 rial = 1 toman).",
  input_schema: {
    type: "object" as const,
    properties: {
      direction: { type: "string", enum: ["australia_to_iran", "iran_to_australia"] },
      amount: { type: "number", description: "The amount, as a plain number." },
      currency: { type: "string", enum: ["AUD", "IRT"] },
    },
    required: ["direction", "amount", "currency"],
    additionalProperties: false,
  },
  strict: true,
  eager_input_streaming: true,
};

/** Validates the model's tool input itself: with eager input streaming the API does not. */
export function parseEstimateInput(value: unknown): EstimateInput | null {
  if (!value || typeof value !== "object") return null;
  const { direction, amount, currency } = value as Record<string, unknown>;
  if (direction !== "australia_to_iran" && direction !== "iran_to_australia") return null;
  if (currency !== "AUD" && currency !== "IRT") return null;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || amount > 1e13) return null;
  return { direction, amount, currency };
}

const round2 = (value: number) => Math.round(value * 100) / 100;
/** Groups digits (367,000,000) so the model never miscounts zeros when it rewrites the number. */
const group = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** `result` is the JSON the model reads; `estimate` is what the window's card shows, missing when there is none. */
export function runEstimate(input: EstimateInput, data: LiveData): { result: string; estimate?: TransferEstimate } {
  const txType = input.direction === "australia_to_iran" ? "sell_aud" : "buy_aud";
  const special = activeSpecials(data.rates, data.routes)[txType];
  const rate = special ?? (txType === "sell_aud" ? data.rates.buyAUD : data.rates.sellAUD);
  if (!rate) return { result: JSON.stringify({ error: "The published rate is not available right now. Do not give a number; send the visitor to the rate page or support." }) };
  const amount = input.currency === "IRT" ? Math.round(input.amount) : round2(input.amount);
  const config = { ...data.finance, fee_threshold: Number(data.finance.fee_threshold), applied_fee: Number(data.finance.applied_fee),
    fee_threshold_buy_aud: data.finance.fee_threshold_buy_aud == null ? null : Number(data.finance.fee_threshold_buy_aud) };
  try {
    const quote = calculateQuoteMoney({ amount, currency: input.currency, rate, txType, config });
    const route = data.routes?.[txType];
    const notes: string[] = [
      special !== null ? "Estimate at today's special rate. It can end at any time; the final rate, fee and amount appear in the dashboard quote before the customer confirms."
        : "Estimate at the published rate. The final rate, fee and amount appear in the dashboard quote before the customer confirms; a loyalty rate can be better.",
    ];
    const paused = Boolean(route && !route.active);
    const above = Boolean(route && quote.rawAmountAud > route.max_aud);
    const below = Boolean(route && route.min_aud > 0 && quote.rawAmountAud < route.min_aud);
    if (paused) notes.push("This route is paused for new requests right now.");
    if (route && above) notes.push(`Above the ${group(route.max_aud)} AUD per-transfer maximum: the visitor should contact support before submitting.`);
    if (route && below) notes.push(`Below the ${group(route.min_aud)} AUD per-transfer minimum.`);
    const result = txType === "sell_aud"
      ? {
          direction: "Australia to Iran",
          customer_pays: `${group(quote.fundingTotal)} AUD`,
          transfer_fee: quote.baseFeeAud > 0 ? `${group(quote.baseFeeAud)} AUD, taken from the amount before conversion` : "none for this amount",
          recipient_gets: `${group(quote.equivalentToman)} toman`,
        }
      : {
          direction: "Iran to Australia",
          customer_pays: `${group(quote.fundingTotal)} toman`,
          transfer_fee: quote.baseFeeAud > 0 ? `${group(quote.baseFeeAud)} AUD, included in the toman total` : "none for this amount",
          recipient_gets: `${group(quote.recipientAmount)} AUD`,
        };
    return {
      result: JSON.stringify({ ...result, rate: `1 AUD = ${group(rate)} toman`, notes }),
      estimate: {
        direction: input.direction,
        pays: quote.fundingTotal,
        gets: quote.recipientAmount,
        feeAud: quote.baseFeeAud,
        rate,
        amountAud: quote.rawAmountAud,
        requestable: !paused && !above && !below && data.service?.enabled !== false,
      },
    };
  } catch (error) {
    return { result: JSON.stringify({ error: error instanceof Error ? error.message : "The amount could not be estimated." }) };
  }
}
