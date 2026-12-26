/**
 * Takes bank card numbers and IBANs (شبا) out of a question before it leaves the browser, and
 * again on the server. The window asks visitors not to write them; this covers those who do.
 */
import { normaliseAmountDigits } from "@/lib/numbers";
import type { AssistantLocale } from "./config";

const LONG_NUMBER = /(?:IR[\s-]?)?[0-9۰-۹٠-٩](?:[\s-]?[0-9۰-۹٠-٩]){14,29}/gi;

const NOTE = {
  card: { fa: "[شمارهٔ کارت حذف شد]", en: "[card number removed]" },
  iban: { fa: "[شمارهٔ شبا حذف شد]", en: "[account number removed]" },
} as const;

/** The check digit every bank card carries; a random 16-digit number fails it nine times in ten. */
function isCardNumber(digits: string): boolean {
  if (digits.length !== 16) return false;
  let sum = 0;
  for (let index = 0; index < 16; index += 1) {
    const digit = Number(digits[index]) * (index % 2 === 0 ? 2 : 1);
    sum += digit > 9 ? digit - 9 : digit;
  }
  return sum % 10 === 0;
}

export function maskBankNumbers(text: string, locale: AssistantLocale): string {
  return text.replace(LONG_NUMBER, (match) => {
    const digits = normaliseAmountDigits(match).replace(/[^0-9]/g, "");
    if (digits.length === 24) return NOTE.iban[locale];
    return isCardNumber(digits) ? NOTE.card[locale] : match;
  });
}
