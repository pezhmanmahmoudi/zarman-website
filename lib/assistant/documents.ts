import { KYC_ADDRESS_DOCUMENTS, KYC_ID_DOCUMENTS, KYC_MAX_FILE_BYTES, requiredKycUploads } from "@/lib/kyc/evidence";

/** What each document is called in Persian; the lists themselves come from the identity form. */
const PERSIAN_NAMES: Record<string, string> = {
  driver_license: "گواهینامهٔ رانندگی استرالیا",
  passport: "پاسپورت استرالیا",
  medicare: "کارت Medicare",
  foreign_passport: "پاسپورت کشور دیگر، مثل پاسپورت ایرانی",
  photo_id: "کارت شناسایی عکس‌دار ایالتی استرالیا",
  proof_of_age: "کارت تأیید سن استرالیا",
  national_id: "کارت ملی دولتی",
  birth_certificate: "گواهی تولد",
  citizenship_certificate: "گواهی شهروندی",
  concession_card: "کارت مزایای دولتی استرالیا",
  certified_copy: "کپی برابر اصل مدارک",
  bank_statement: "صورت‌حساب بانکی",
  utility_bill: "قبض برق، گاز یا آب",
  council_rates: "قبض عوارض شهرداری",
  government_notice: "نامهٔ دولتی که نشانی شما در آن آمده است",
};

const named = ({ value, label }: { value: string; label: string }) => (PERSIAN_NAMES[value] ? `${label} («${PERSIAN_NAMES[value]}»)` : label);

function identityChoice(document: (typeof KYC_ID_DOCUMENTS)[number]): string {
  if (document.textOnly) return `- ${named(document)}: type its details in the form; no photo or scan is needed.`;
  const uploads = requiredKycUploads(document.value, "Australia").map((role) => (
    role === "back" ? "its back" : role === "address" ? "a proof of address (below)" : document.value === "foreign_passport" ? "the page with the photo and personal details" : document.back ? "its front" : "a clear copy"
  ));
  return `- ${named(document)}: upload ${new Intl.ListFormat("en").format(uploads)}.`;
}

/**
 * The documents a customer is asked for, as the site's own forms, service pages and guides give them.
 * The identity lists are read from the form's rules, so the assistant never falls behind the form.
 */
export function documentFacts(): string {
  return `## Documents: exactly what is needed
Everything is entered or uploaded in the customer's own dashboard, never in this chat. Files: JPG, PNG or PDF, up to ${KYC_MAX_FILE_BYTES / 1024 / 1024} MB each.

### 1. Identity check (once, before the first request)
Everyone fills in: first and last name as on the document, date of birth, mobile number and full residential address (a PO box is not accepted).
Living in Iran: a current, unexpired Iranian passport, and nothing else. The customer enters its number and expiry date and uploads a clear copy of the page with the photo and personal details. A national card, birth certificate or driver's licence is not accepted instead.
Living in Australia: ONE of these. The first three are the simplest.
${KYC_ID_DOCUMENTS.map(identityChoice).join("\n")}
Any document with an expiry date must be current. Living in another country: one of the same list, usually the passport (the page with the photo and personal details).
Proof of address, only where the list says so: ONE of
${KYC_ADDRESS_DOCUMENTS.map((document) => `- ${named(document)}, issued in the last ${document.maxAgeDays} days`).join("\n")}
It must show the customer's full name, current residential address, the issuer and the issue date, and match the account's details.
Never upload an Australian tax file number. If a document is not in English, or none of the listed documents is available, contact support before submitting.

### 2. The request itself, by purpose
Every request asks the customer to choose where the money comes from and the reason for the transfer from a list. No file is needed for that, unless the team asks for one.
- Money to a person in Iran: no document from the recipient, only details: full name as on the bank account, bank name and branch city, Shaba number (IR and 24 digits), address, city, province and phone number.
- Money to a person's account in Australia: no document from the recipient, only details: account name, bank name and branch city, BSB, account number, residential address, phone number and email.
- University or college tuition: the invoice or offer letter that shows the amount, who is paid and the due date, and the payment link.
- OSHC health cover: the insurer's invoice or payment link.
- Rental bond or rent: the lease details, with the amount and the account of the landlord or agent.
- Visa, exam or professional registration (for example AMC, AHPRA, OET, ADC): the payment link or invoice issued by the organisation, showing the currency, the exact amount and the deadline.
- For any organisation, the form asks for the organisation's name and its payment link. With an invoice but no link, contact support.
- Business payments: company registration details, owners and controllers, the invoices and the purpose of the payments may be asked for.

### 3. Source of the money (only when the team asks, more often for large amounts)
- Sale of a property: the sale contract or title transfer, with the bank statement that shows the money arriving.
- Inheritance: the certificate of inheritance («گواهی انحصار وراثت») and a document showing the customer's share.
- Family gift: a short letter signed by the giver, with the amount and the relationship.
- Salary: pay slips.
Persian documents need an official English translation. For a large amount, contact support before selling or receiving the money so the list is settled early.

### 4. After approval
- The receipt of the customer's own deposit, uploaded in the dashboard.`;
}
