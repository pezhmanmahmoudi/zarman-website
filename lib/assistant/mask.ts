/**
 * Takes bank card numbers, IBANs (شبا) and phone numbers out of a question before it leaves the
 * browser, and again on the server. The window asks visitors not to write them; this covers those
 * who do, for instance while asking why a form refuses the number they are typing.
 */
import { normaliseAmountDigits } from "@/lib/numbers";
import type { AssistantLocale } from "./config";

const LONG_NUMBER = /(?:IR[\s-]?)?[0-9۰-۹٠-٩](?:[\s-]?[0-9۰-۹٠-٩]){14,29}/gi;

/** Starts with +, 00 or 0 and has 9 to 15 digits. The digit or start of text before it is kept in the first group, so
 * no number is cut out of a longer one (a lookbehind would be simpler, but older Safari can't read one). */
const PHONE = /(^|[^0-9۰-۹٠-٩])((?:\+|00|0|۰۰|۰|٠٠|٠)[0-9۰-۹٠-٩](?:[\s().-]{0,2}[0-9۰-۹٠-٩]){7,13})/g;
/** Zarman's own support number, which visitors may well quote. */
const SUPPORT_PHONE = "61497851631";

const NOTE = {
  card: { fa: "[شمارهٔ کارت حذف شد]", en: "[card number removed]" },
  iban: { fa: "[شمارهٔ شبا حذف شد]", en: "[account number removed]" },
  phone: { fa: "[شمارهٔ تلفن حذف شد]", en: "[phone number removed]" },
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
  }).replace(PHONE, (match, before: string, phone: string) => {
    const digits = normaliseAmountDigits(phone).replace(/[^0-9]/g, "");
    const national = digits.replace(/^00/, "").replace(/^0/, "61");
    return national === SUPPORT_PHONE ? match : `${before}${NOTE.phone[locale]}`;
  });
}
