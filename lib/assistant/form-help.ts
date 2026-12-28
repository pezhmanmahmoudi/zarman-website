import { PASSWORD_RULES } from "@/components/auth/password";
import { dashboardCopy } from "@/lib/dashboard/navigation";
import { KYC_ADDRESS_DOCUMENTS, KYC_MAX_FILE_BYTES } from "@/lib/kyc/evidence";

/**
 * What the assistant knows about the account forms, so it can tell a customer why a form refuses
 * what they typed. Each message is the form's own text, word for word (scripts/test-assistant.cjs
 * finds every one of them in the code, so a changed message can't leave this list behind); "…" stands
 * for a part the form fills in.
 *
 * Only what a customer sees on the screen is here. How identity, compliance and security checks work
 * inside is left out on purpose, and so is every admin message: the assistant must not be able to
 * explain how to get around a check.
 */
export type FormMessage = { text: string; fix: string };
type FormHelp = { form: string; rules: string[]; messages: FormMessage[] };

const nav = (key: keyof (typeof dashboardCopy)["en"]) => `"${dashboardCopy.en[key]}" («${dashboardCopy.fa[key]}»)`;
const addressAges = KYC_ADDRESS_DOCUMENTS.map((doc) => `${doc.label}: ${doc.maxAgeDays} days`).join("; ");

export const FORM_HELP: FormHelp[] = [
  {
    form: "Sign-up (/fa/register or /en/register), in English",
    rules: [
      "First name, last name, email, mobile number, password twice, and both boxes for the privacy policy and the terms. Then a code arrives by email.",
      "Mobile: pick the country code in the Code box and write the rest of the number, 8 to 15 digits. A number pasted with +98, +61 or 00 moves its code to the box by itself, and Persian digits are fine.",
      `Password: ${PASSWORD_RULES.map((rule) => rule.label.toLowerCase()).join(", ")}; only English letters, numbers and @ $ ! % * ? &.`,
    ],
    messages: [
      { text: "Enter a valid mobile number (8 to 15 digits).", fix: "The number without its country code is too short or too long. Choose the code in the Code box and write only the rest." },
      { text: "This mobile number is already registered.", fix: "An account already uses this number: log in, or use “Forgot password?”. If it isn't theirs, support." },
      { text: "This email is already registered. Log in instead.", fix: "Log in with that email, or use “Forgot password?”." },
      { text: "Your password doesn't meet all the rules below.", fix: "Name the missing rule from the password rules." },
      { text: "Use only letters, numbers and @ $ ! % * ? &.", fix: "Another sign, a space or a Persian letter is in the password; use only those characters." },
      { text: "The passwords don't match.", fix: "Type the same password in both boxes." },
      { text: "Please accept the privacy policy and terms to continue.", fix: "Tick both boxes." },
      { text: "That code didn't work. Check it, or send a new one.", fix: "Use the newest code from the email (also look in spam); it works for a few minutes only, so ask for a new one if it is old." },
      { text: "Please wait a minute before asking for another code.", fix: "Wait a minute, then ask again." },
    ],
  },
  {
    form: "Log-in and password reset, in English",
    rules: ["A customer who forgot the password uses “Forgot password?” on the log-in page; a code arrives by email."],
    messages: [
      { text: "Email or password is incorrect.", fix: "Check the email and password (capital letters count), or use “Forgot password?”." },
      { text: "We couldn't find an account with this email. Please create an account first.", fix: "No account uses this email: check its spelling, or sign up." },
      { text: "Your reset code has expired. Please ask for a new one.", fix: "Ask for a new code and use it within a few minutes." },
      { text: "Choose a password you haven't used before.", fix: "Pick a new password." },
      { text: "Google sign-in is not available right now. Please continue with email.", fix: "Use email and password." },
    ],
  },
  {
    form: `Profile and identity check: dashboard → ${nav("profile")}, in English`,
    rules: [
      "Personal details, date of birth and residential address first, then one identity document, the question about politically exposed persons, and both consents.",
      "An address in Australia needs the street number (for example 12 Smith St), not only the suburb.",
      "Living in Iran: only an Iranian passport, with its number and a photo of the page with the photo and personal details.",
      "Australian driver's licence: the licence number and the card number are two different numbers on the licence; both are needed, with the state and the expiry date. Australian passport: the number and the expiry date.",
      "Medicare card: the 10-digit card number (spaces are fine), the individual reference number beside the name (1 to 9), the card colour, and the valid-to date (month and year on a green card).",
      `Files: JPG, PNG or PDF, up to ${KYC_MAX_FILE_BYTES / 1024 / 1024} MB each, a different file for each side and document.`,
      `Proof of address must be recent, by type: ${addressAges}. The form also asks who issued it and the account or reference number on it.`,
    ],
    messages: [
      { text: "Enter the full street address with the street number, e.g. 12 Smith St (not only the suburb).", fix: "Add the street number and street name." },
      { text: "Residents of Iran must provide an Iranian passport.", fix: "With a residential address in Iran, choose the Iranian passport." },
      { text: "Enter the 10-digit Medicare card number.", fix: "The number on the card has 10 digits; the single digit beside the name goes in the next box." },
      { text: "Enter the individual reference number beside your name (1–9).", fix: "The one digit printed beside their name on the card." },
      { text: "Provide a current, unexpired document and its expiry date.", fix: "The document has expired or the expiry date is missing or wrong; use a current document." },
      { text: "Use a document issued within the last … days, not a future date.", fix: "The proof of address is too old for its type, or the date is wrong; use a newer one." },
      { text: "Choose a non-empty file up to 4 MB.", fix: "The file is too large or empty: take a new photo, or save the scan smaller or as PDF." },
      { text: "Use a JPG, PNG or PDF file.", fix: "Save or export the file as JPG, PNG or PDF." },
      { text: "The file contents do not match its format. Choose a valid JPG, PNG or PDF.", fix: "The file is not really what its name says (for example a renamed file); export or photograph it again as JPG, PNG or PDF." },
      { text: "Use a different file for each side and supporting document.", fix: "The same file was used twice; upload each side and document separately." },
      { text: "Enter your identity document details instead of uploading an image.", fix: "For this document the form needs its details typed, not a photo." },
      { text: "Please accept both verification consents.", fix: "Tick both consent boxes." },
      { text: "Upload limit reached. Please contact support or try again tomorrow.", fix: "Try again tomorrow or contact support." },
      { text: "Your identity has already been approved and cannot be modified.", fix: "Changes after approval go through support." },
    ],
  },
  {
    form: `Recipients: dashboard → ${nav("recipients")}, or "Add a new recipient" in the transfer form, in English`,
    rules: [
      "Every detail in English, exactly as on the bank account.",
      "Account in Iran: account holder's full name, bank, bank branch city (where the branch is, not where the recipient lives), Shaba with IR and 24 digits, card number (optional, 16 digits), and the recipient's address, province, city and phone.",
      "Accounts at Bank Saderat, Mehr Iran, Ansar and Sepah can't be used; the form says so. Ask for an account at another bank.",
      "Account in Australia: account name, bank, branch city or suburb, BSB (6 digits), account number (5 to 12 digits), the recipient's address with street number, state, suburb, postcode (4 digits), email and phone.",
      "Numbers may be typed or pasted with spaces, dashes or Persian digits; the form takes them out. The phone number goes with its country code, for example +98 9XX XXX XXXX.",
      "The account country can't be changed after saving: add a new recipient instead.",
    ],
    messages: [
      { text: "Shaba number must start with IR followed by 24 digits.", fix: "A digit is missing or extra; copy the Shaba again from the bank's app or statement." },
      { text: "Enter a valid Iranian Shaba number.", fix: "It has 24 digits, but one is wrong (a Shaba carries a check number); copy it again from the bank's app." },
      { text: "This bank is under sanctions. Please use an account at another bank.", fix: "Say only that an account at this bank can't be used and to choose another bank." },
      { text: "Card number must contain exactly 16 digits.", fix: "Check the card number, or leave it empty: it is optional." },
      { text: "BSB must contain exactly 6 digits.", fix: "The BSB has 6 digits." },
      { text: "Account number must contain 5 to 12 digits.", fix: "Check the account number; it has no letters and no BSB in it." },
      { text: "Australian postcode must contain exactly 4 digits.", fix: "The postcode has 4 digits." },
      { text: "Enter a valid recipient phone number.", fix: "Digits with the country code, for example +98 9XX XXX XXXX. If a pasted number is still refused, type it by hand." },
      { text: "Enter a valid recipient email address.", fix: "Check the email for a missing @ or a space." },
      { text: "This field is required.", fix: "Fill the field marked under it." },
    ],
  },
  {
    form: `Transfer request: dashboard → ${nav("transfer")}, in the site's language`,
    rules: [
      "The email must be confirmed and the identity check approved before a request can be sent.",
      "Steps: direction and amount, then the recipient (a saved one, a new one, the customer's own account, or a payment to an organisation), then the source of funds and the reason, then the quote to review and submit.",
      "Payment to an organisation: choose it (or Other, with its name) and paste the payment link from the browser's address bar, starting with https://. The username and password of that payment account are optional, typed only in this form; when one is given, the other is needed.",
      "Amounts must be within the route's limits (see the live facts).",
    ],
    messages: [
      { text: "Identity verification must be approved before submitting a request.", fix: "Finish the identity check and wait for approval." },
      { text: "Verify your email address before submitting a request.", fix: "Confirm the email with the code sent to it." },
      { text: "The maximum for one … transfer is AUD …. Lower the amount or contact support.", fix: "Lower the amount, or contact support for a larger one." },
      { text: "The minimum for one … transfer is AUD ….", fix: "Raise the amount to at least the minimum." },
      { text: "… transfers are temporarily unavailable. Please check back later.", fix: "This direction is paused for now; try later." },
      { text: "Please complete all required fields (marked with *).", fix: "Fill every field marked with *." },
      { text: "Enter a valid HTTPS payment link without account credentials in the link.", fix: "Copy the whole address from the browser bar, starting with https://; a username or password goes in its own box, not in the link." },
      { text: "Please wait a minute before requesting another quote.", fix: "Wait a minute, then ask again." },
      { text: "Invalid quote. Please request a new quote.", fix: "The quote has expired; go back one step and get a new one." },
      { text: "The exchange market is paused. Please try again when service resumes.", fix: "Requests are paused for now, for example outside business hours (see the live facts); try later." },
      { text: "Priority service is currently unavailable. Choose Standard.", fix: "Choose Standard." },
      { text: "Enter a valid promotion code.", fix: "Check the code: letters, numbers, - and _ only." },
      { text: "Online requests are temporarily unavailable. Please contact support.", fix: "Contact support." },
    ],
  },
];

/** The forms' rules and their messages, as a part of the knowledge base. */
export function formHelpText(): string {
  const parts = FORM_HELP.map(({ form, rules, messages }) => [
    `### ${form}`,
    ...rules.map((rule) => `- ${rule}`),
    "Messages under a field, and what to do:",
    ...messages.map(({ text, fix }) => `- "${text}" → ${fix}`),
  ].join("\n"));
  return [
    "## Help with the website's forms",
    "Account forms other than the transfer request are in English, so visitors often quote their messages in English. You can't see what they typed or their account: explain from the rule and the message they quote. Any other message, a message that names their account, a suspension, a review or a failure to save, goes to support.",
    ...parts,
  ].join("\n\n");
}
