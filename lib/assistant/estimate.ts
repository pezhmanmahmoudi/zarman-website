import { calculateQuoteMoney } from "@/lib/requests/quote-money";
import type { LiveData } from "./live-facts";

type Direction = "australia_to_iran" | "iran_to_australia";
type Currency = "AUD" | "IRT";
export type EstimateInput = { direction: Direction; amount: number; currency: Currency };

/** The one tool the assistant has: the website calculator's own maths at the live rate and fee rule. */
export const ESTIMATE_TOOL = {
  name: "estimate_transfer",
  description:
    "Estimate a transfer with the website calculator's own maths, at today's published rate and the live fee rule. Call it whenever the visitor gives an amount and wants to know what it converts to or costs; never convert amounts yourself. " +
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

/** Returns a JSON string for the tool result: the estimate, or why there is none. */
export function runEstimate(input: EstimateInput, data: LiveData): string {
  const txType = input.direction === "australia_to_iran" ? "sell_aud" : "buy_aud";
  const rate = txType === "sell_aud" ? data.rates.buyAUD : data.rates.sellAUD;
  if (!rate) return JSON.stringify({ error: "The published rate is not available right now. Do not give a number; send the visitor to the rate page or support." });
  const amount = input.currency === "IRT" ? Math.round(input.amount) : round2(input.amount);
  const config = { ...data.finance, fee_threshold: Number(data.finance.fee_threshold), applied_fee: Number(data.finance.applied_fee) };
  try {
    const quote = calculateQuoteMoney({ amount, currency: input.currency, rate, txType, config });
    const route = data.routes?.[txType];
    const notes: string[] = [
      "Estimate at the published rate. The final rate, fee and amount appear in the dashboard quote before the customer confirms; a loyalty rate can be better.",
    ];
    if (route && !route.active) notes.push("This route is paused for new requests right now.");
    if (route && quote.rawAmountAud > route.max_aud) notes.push(`Above the ${group(route.max_aud)} AUD per-transfer maximum: the visitor should contact support before submitting.`);
    if (route && route.min_aud > 0 && quote.rawAmountAud < route.min_aud) notes.push(`Below the ${group(route.min_aud)} AUD per-transfer minimum.`);
    const result = txType === "sell_aud"
      ? {
          direction: "Australia to Iran",
          customer_pays: `${group(quote.fundingTotal)} AUD`,
          transfer_fee: `${group(quote.baseFeeAud)} AUD, taken from the amount before conversion`,
          recipient_gets: `${group(quote.equivalentToman)} toman`,
        }
      : {
          direction: "Iran to Australia",
          customer_pays: `${group(quote.fundingTotal)} toman`,
          transfer_fee: `${group(quote.baseFeeAud)} AUD, included in the toman total`,
          recipient_gets: `${group(quote.recipientAmount)} AUD`,
        };
    return JSON.stringify({ ...result, rate: `1 AUD = ${group(rate)} toman`, rate_updated_utc: data.rates.lastUpdated, notes });
  } catch (error) {
    return JSON.stringify({ error: error instanceof Error ? error.message : "The amount could not be estimated." });
  }
}
