import type { ExchangeRequest, RequestLocale } from "./types";

const ASKS_FOR_CODE = /کد\s*تراکنش|transaction\s+(?:code|id)|reference\s+code/i;

/**
 * Payments from Iran are made without a transaction code (Pezhman, 22 Dec 2026), but the
 * saved Toman note, and the copy kept on each request, may still ask for one. Those
 * sentences are left out; everything else in the note stays as written.
 */
export function withoutTransactionCode(note: string | null | undefined): string {
  return (note || "").split("\n")
    .map(line => ASKS_FOR_CODE.test(line) ? line.split(/(?<=[.!؟?])\s+/).filter(sentence => !ASKS_FOR_CODE.test(sentence)).join(" ") : line)
    .join("\n").trim();
}

/** The deposit guideline the customer sees, or an empty string when there is nothing to say. */
export function depositGuide(request: Pick<ExchangeRequest, "payment_instructions" | "payment_instructions_fa" | "quote">, locale: RequestLocale): string {
  const note = (locale === "fa" ? request.payment_instructions_fa || request.payment_instructions : request.payment_instructions) || "";
  return request.quote.funding_currency === "IRT" ? withoutTransactionCode(note) : note;
}
