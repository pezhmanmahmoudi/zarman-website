/**
 * Text copied from a bank app, a contact card or a chat often carries marks no one sees: direction
 * marks around a phone number, zero-width spaces, no-break spaces between groups of digits. They are
 * formatting, not content, so the forms take them out before they check what was typed.
 */
const HIDDEN_MARKS = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
const OTHER_SPACES = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
const OTHER_DASHES = /[\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g;

export function cleanPastedText(value: string): string {
  return value.replace(HIDDEN_MARKS, "").replace(OTHER_SPACES, " ");
}

/** Persian and Arabic digits as 0–9. Identifiers stay text, so they keep their leading zeroes. */
export function latinDigits(value: string): string {
  return value.replace(/[\u06f0-\u06f9\u0660-\u0669]/g, digit =>
    String(digit.charCodeAt(0) - (digit.charCodeAt(0) >= 0x06f0 ? 0x06f0 : 0x0660)),
  );
}

/** A phone number as people paste it, in the plain characters the phone rule expects: digits, spaces, + ( ) and -. */
export function cleanPhoneNumber(value: string): string {
  return latinDigits(cleanPastedText(value)).replace(OTHER_DASHES, "-").replace(/\./g, " ").replace(/ {2,}/g, " ");
}
