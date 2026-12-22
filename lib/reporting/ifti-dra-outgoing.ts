import ExcelJS from "exceljs";
import type { DirectSettlementReportInfo } from "./direct-settlement-parties";
import type { IranAccountHolder } from "./iran-account-holder";

export const IFTI_DRA_OUT_SHEET_NAME = "IFTI-DRA OUT";

const TEMPLATE_COLUMN_COUNT = 112;
const HEADER_GROUP_ROW = new Array<string>(TEMPLATE_COLUMN_COUNT).fill("");
const HEADER_GROUPS: Array<[number, string]> = [
  [0, "Transaction details"],
  [7, "Ordering customer"],
  [10, "Ordering customer contact details"],
  [22, "Ordering customer business details"],
  [27, "Ordering customer identification details"],
  [36, "Beneficiary customer"],
  [39, "Beneficiary customer contact details"],
  [51, "Beneficiary customer business details"],
  [54, "Beneficiary customer account details"],
  [58, "Person/organisation accepting the transfer instruction from the ordering customer"],
  [66, "Person/organisation accepting the money or property from the ordering customer (if different)"],
  [71, "Person/organisation sending the transfer instruction (if different)"],
  [87, "Person/organisation receiving the transfer instruction"],
  [95, "Person/organisation distributing money or property (if different)"],
  [101, "Retail outlet/business location where money or property is being distributed (if different)"],
  [107, "Reason"],
  [108, "Person completing this report"],
];

HEADER_GROUPS.forEach(([index, label]) => {
  HEADER_GROUP_ROW[index] = label;
});

const HEADER_ROW: string[] = [
  "Date money/property received from the ordering customer",
  "Date money/property made available to the beneficiary customer",
  "Currency code",
  "Total amount/value",
  "Type of transfer",
  "Description of property",
  "Transaction reference number",
  "Full name",
  "If known by any other name",
  "Date of birth (if an individual)",
  "Business/residential address (not a post box address)",
  "City/town/suburb",
  "State",
  "Postcode",
  "Country",
  "Postal address",
  "City/town/suburb",
  "State",
  "Postcode",
  "Country",
  "Phone",
  "Email",
  "Occupation, business or principal activity",
  "ABN, ACN or ARBN",
  "Customer number (allocated by remitter)",
  "Account number (held by remitter)",
  "Business structure (if not an individual)",
  "ID type (1)",
  "ID type (if 'Other')",
  "Number",
  "Issuer",
  "ID type (2)",
  "ID type (if 'Other')",
  "Number",
  "Issuer",
  "Electronic data source",
  "Full name",
  "Date of birth (if an individual)",
  "Any business name under which the beneficiary customer is operating",
  "Business/residential address (not a post box address)",
  "City/town/suburb",
  "State",
  "Postcode",
  "Country",
  "Postal address",
  "City/town/suburb",
  "State",
  "Postcode",
  "Country",
  "Phone",
  "Email",
  "Occupation, business or principal activity",
  "ABN, ACN or ARBN",
  "Business structure (if not an individual)",
  "Account number",
  "Name of institution (where account is held)",
  "City",
  "Country",
  "Identification number of the retail outlet/business location",
  "Full name",
  "Business/residential address (not a post box address)",
  "City/town/suburb",
  "State",
  "Postcode",
  "Is this person/organisation accepting the money or property?",
  "Is this person/organisation sending the transfer instruction?",
  "Full name",
  "Business/residential address (not a post box address)",
  "City/town/suburb",
  "State",
  "Postcode",
  "Full name",
  "If known by any other name",
  "Date of birth (if an individual)",
  "Business/residential address (not a post box address)",
  "City/town/suburb",
  "State",
  "Postcode",
  "Postal address",
  "City/town/suburb",
  "State",
  "Postcode",
  "Phone",
  "Email",
  "Occupation, business or principal activity",
  "ABN, ACN or ARBN",
  "Business structure (if not an individual)",
  "Full name",
  "Business/residential address (not a post box address)",
  "City/town/suburb",
  "State",
  "Postcode",
  "Country",
  "Is this person/organisation distributing money or property?",
  "Is there a separate retail outlet/business location at which the money or property is being distributed?",
  "Full name",
  "Business/residential address (not a post box address)",
  "City/town/suburb",
  "State",
  "Postcode",
  "Country",
  "Full name",
  "Business/residential address (not a post box address)",
  "City/town/suburb",
  "State",
  "Postcode",
  "Country",
  "Reason for the transfer",
  "Full name",
  "Job title",
  "Phone",
  "Email",
];

if (HEADER_ROW.length !== TEMPLATE_COLUMN_COUNT) {
  throw new Error(`IFTI-DRA field header schema must contain exactly ${TEMPLATE_COLUMN_COUNT} columns.`);
}

export type IftiSourceRecord = {
  id: string;
  user_id?: string | null;
  type: "buy_aud" | "sell_aud" | string;
  amount_aud: number | string | null;
  status: string | null;
  created_at: string;
  approved_at?: string | null;
  reference_code?: string | null;
  reason_for_transfer?: string | null;
  source_of_funds?: string | null;
  profiles?: {
    first_name?: string | null;
    last_name?: string | null;
    email?: string | null;
    customer_code?: string | null;
    mobile_number?: string | null;
    dob?: string | null;
    country?: string | null;
    address?: string | null;
    city?: string | null;
    state?: string | null;
    postcode?: string | null;
    document_type?: string | null;
    license_number?: string | null;
    card_number?: string | null;
    state_of_issue?: string | null;
    passport_number?: string | null;
    compliance_dvs_method?: string | null;
    compliance_dvs_alt_id_type?: string | null;
    compliance_dvs_alt_id_type_other?: string | null;
    compliance_dvs_alt_id_number?: string | null;
    compliance_dvs_alt_id_issuer?: string | null;
    compliance_dvs_alt_address_type?: string | null;
    compliance_dvs_alt_address_type_other?: string | null;
    compliance_dvs_alt_address_reference?: string | null;
    compliance_dvs_alt_address_issuer?: string | null;
  } | null;
  recipients?: {
    direction?: string | null;
    label?: string | null;
    full_name?: string | null;
    account_name?: string | null;
    residential_address?: string | null;
    residential_city?: string | null;
    residential_state?: string | null;
    residential_postcode?: string | null;
    residential_country?: string | null;
    irt_address?: string | null;
    irt_city?: string | null;
    irt_state?: string | null;
    irt_postcode?: string | null;
    irt_country?: string | null;
    recipient_phone?: string | null;
    recipient_email?: string | null;
    irt_phone?: string | null;
    account_number?: string | null;
    card_number?: string | null;
    shaba_number?: string | null;
    irt_account_number?: string | null;
    bank_name?: string | null;
    bank_city?: string | null;
  } | null;
  /**
   * Customer's latest KYC submission (customer_kyc_submissions.details). Used only
   * when the reviewer has not recorded the document in the verified profile fields.
   */
  kyc_submission?: { document_type?: string | null; details?: Record<string, unknown> | null } | null;
  /** Another customer received the money or paid the beneficiary (direct settlement). */
  direct_settlement?: DirectSettlementReportInfo | null;
  /** Who holds the Iranian account this transaction went through. */
  iran_account_holder?: IranAccountHolder | null;
};

type IdDocument = { type: string; other: string; number: string; issuer: string };

// Labels for customer document types whose AUSTRAC code is "Other (provide description)".
const SUBMISSION_ID_LABELS: Record<string, string> = {
  citizenship_certificate: "Citizenship certificate",
  certified_copy: "Certified copies",
  utility_bill: "Utility bill",
  council_rates: "Council rates notice",
  government_notice: "Government-issued address notice",
};
const OTHER_ID_TYPE = "Other (provide description)";

function primaryIdDocument(record: IftiSourceRecord): IdDocument {
  const profile = record.profiles ?? null;
  if (profile?.document_type === "driver_license") {
    return { type: "Driver's licence", other: "", number: asString(profile.license_number), issuer: asString(profile.state_of_issue) };
  }
  if (profile?.document_type === "passport") {
    // profiles.document_type "passport" is only ever the Australian passport.
    return { type: "Passport", other: "", number: asString(profile.passport_number), issuer: "Australia" };
  }
  // Reviewer-verified alternative document takes precedence over the customer's declaration.
  if (asString(profile?.compliance_dvs_alt_id_type)) {
    return {
      type: asString(profile?.compliance_dvs_alt_id_type),
      other: asString(profile?.compliance_dvs_alt_id_type_other),
      number: asString(profile?.compliance_dvs_alt_id_number),
      issuer: asString(profile?.compliance_dvs_alt_id_issuer),
    };
  }
  const details = record.kyc_submission?.details ?? null;
  const type = asString(details?.report_type);
  if (!details || !type) return { type: "", other: "", number: "", issuer: "" };
  const docType = asString(details.document_type) || asString(record.kyc_submission?.document_type);
  return {
    type,
    other: type === OTHER_ID_TYPE ? SUBMISSION_ID_LABELS[docType] ?? docType : "",
    number: asString(details.document_number),
    issuer: asString(details.document_issuer),
  };
}

// AUSTRAC "ID type (2)": the proof-of-residential-address document.
function additionalIdDocument(record: IftiSourceRecord): IdDocument {
  const profile = record.profiles ?? null;
  if (asString(profile?.compliance_dvs_alt_address_type)) {
    return {
      type: asString(profile?.compliance_dvs_alt_address_type),
      other: asString(profile?.compliance_dvs_alt_address_type_other),
      number: asString(profile?.compliance_dvs_alt_address_reference),
      issuer: asString(profile?.compliance_dvs_alt_address_issuer),
    };
  }
  const details = record.kyc_submission?.details ?? null;
  const type = asString(details?.address_report_type);
  if (!details || !type) return { type: "", other: "", number: "", issuer: "" };
  const addressType = asString(details.address_type);
  return {
    type,
    other: type === OTHER_ID_TYPE ? SUBMISSION_ID_LABELS[addressType] ?? (asString(details.address_label) || addressType) : "",
    number: asString(details.address_reference),
    issuer: asString(details.address_issuer),
  };
}

function normalizeDate(value?: string | null): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatTemplateDate(value?: string | null): string {
  const d = normalizeDate(value);
  if (!d) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(d.getDate()).padStart(2, "0")}/${months[d.getMonth()]}/${d.getFullYear()}`;
}

function formatDob(value?: string | null): string {
  if (!value) return "";
  const raw = value.trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [, m, d] = raw.split("-");
    // AUSTRAC DOB format: mm/dd/yyyy
    return `${m}/${d}/${raw.slice(0, 4)}`;
  }
  const parsed = normalizeDate(raw);
  if (!parsed) return raw;
  return `${String(parsed.getMonth() + 1).padStart(2, "0")}/${String(parsed.getDate()).padStart(2, "0")}/${parsed.getFullYear()}`;
}

function asString(value: unknown): string {
  if (value == null) return "";
  return String(value).trim();
}

function fullName(first?: string | null, last?: string | null): string {
  return [first, last].map((v) => asString(v)).filter(Boolean).join(" ");
}

function createDataRow(record: IftiSourceRecord): Array<string | number> {
  const profile = record.profiles ?? null;
  const recipient = record.recipients ?? null;
  const orderingName = fullName(profile?.first_name, profile?.last_name);
  const beneficiaryName = asString(recipient?.full_name) || asString(recipient?.account_name) || asString(recipient?.label);
  const orderingCountry = asString(profile?.country) || "Australia";
  const beneficiaryCountry = recipient?.direction === "aud" ? "Australia" : "Iran";
  const beneficiaryAddress = recipient?.direction === "aud"
    ? asString(recipient?.residential_address)
    : asString(recipient?.irt_address);
  const beneficiaryCity = recipient?.direction === "aud"
    ? asString(recipient?.residential_city)
    : asString(recipient?.irt_city);
  const beneficiaryState = recipient?.direction === "aud"
    ? asString(recipient?.residential_state)
    : asString(recipient?.irt_state);
  const beneficiaryPostcode = recipient?.direction === "aud"
    ? asString(recipient?.residential_postcode)
    : asString(recipient?.irt_postcode);
  const beneficiaryCountryValue = recipient?.direction === "aud"
    ? asString(recipient?.residential_country)
    : asString(recipient?.irt_country);

  const row: Array<string | number> = new Array(112).fill("");

  // Use approval date for AUSTRAC report; fall back to created_at only if not yet stamped
  const reportDate = record.approved_at || record.created_at;
  row[0] = formatTemplateDate(reportDate);
  row[1] = formatTemplateDate(reportDate);
  row[2] = "AUD";
  row[3] = Number(record.amount_aud ?? 0) || 0;
  row[4] = "Money";
  row[5] = "";
  row[6] = asString(record.reference_code) || asString(record.id);
  row[7] = orderingName;
  row[9] = formatDob(profile?.dob ?? null);
  row[10] = asString(profile?.address);
  row[11] = asString(profile?.city);
  row[12] = asString(profile?.state);
  row[13] = asString(profile?.postcode);
  row[14] = orderingCountry;
  row[20] = asString(profile?.mobile_number);
  row[21] = asString(profile?.email);
  row[24] = asString(profile?.customer_code);
  const primaryId = primaryIdDocument(record);
  row[27] = primaryId.type;
  row[28] = primaryId.other;
  row[29] = primaryId.number;
  row[30] = primaryId.issuer;
  // Second identification/verification document (AUSTRAC "ID type (2)") — the
  // residential-address document, from the reviewer's record or the submission.
  const additionalId = additionalIdDocument(record);
  row[31] = additionalId.type;
  row[32] = additionalId.other;
  row[33] = additionalId.number;
  row[34] = additionalId.issuer;
  row[35] = asString(profile?.compliance_dvs_method);

  row[36] = beneficiaryName;
  row[39] = beneficiaryAddress;
  row[40] = beneficiaryCity;
  row[41] = beneficiaryState;
  row[42] = beneficiaryPostcode;
  row[43] = beneficiaryCountryValue || beneficiaryCountry;
  row[49] = asString(recipient?.recipient_phone) || asString(recipient?.irt_phone);
  row[50] = asString(recipient?.recipient_email);
  row[54] = asString(recipient?.account_number) || asString(recipient?.irt_account_number) || asString(recipient?.card_number) || asString(recipient?.shaba_number);
  row[55] = asString(recipient?.bank_name);
  // Institution city is the bank branch city; legacy recipients fall back to the residential city.
  row[56] = asString(recipient?.bank_city) || beneficiaryCity;
  // Institution country is where the bank account is held, not where the beneficiary lives:
  // a toman (IRT) recipient's account is always in Iran, even if their own address is in
  // Australia (Pezhman, 2026-12-07).
  row[57] = recipient?.direction === "aud" ? (beneficiaryCountryValue || beneficiaryCountry) : "Iran";

  // Person/organisation accepting the transfer instruction from the ordering customer — Zarman Exchange
  row[59] = "ZARMAN EXCHANGE PTY LTD";
  row[60] = "Unit W2608 108 Donnison St";
  row[61] = "GOSFORD";
  row[62] = "NSW";
  row[63] = "2250";
  row[64] = "Yes"; // accepting money or property
  row[65] = "Yes"; // sending the transfer instruction

  // Person/organisation receiving the transfer instruction — the holder of the Iranian account that paid
  const holder = record.iran_account_holder;
  if (holder) [row[87], row[88], row[89], row[90], row[91], row[92]] = [holder.name, holder.address, holder.city, holder.state, holder.postcode, holder.country];
  row[93] = "Yes"; // distributing money or property
  row[94] = "No";  // no separate retail outlet

  // Direct settlement: the customer's money went to, or the beneficiary was paid by, another customer.
  const direct = record.direct_settlement;
  if (direct?.accepting) {
    if (direct.acceptsAll) row[64] = "No";
    [row[66], row[67], row[68], row[69], row[70]] = [direct.accepting.name, direct.accepting.address, direct.accepting.city, direct.accepting.state, direct.accepting.postcode];
  }
  if (direct?.distributing) {
    if (direct.distributesAll) row[93] = "No";
    [row[95], row[96], row[97], row[98], row[99], row[100]] = [direct.distributing.name, direct.distributing.address, direct.distributing.city, direct.distributing.state, direct.distributing.postcode, direct.distributing.country];
  }

  row[107] = asString(record.reason_for_transfer) || asString(record.source_of_funds);
  // Person completing this report — always Zarman's compliance officer
  row[108] = "PEZHMAN MAHMOUDI";
  row[109] = "AML/CTF Compliance Officer";
  row[110] = "0426464296";
  row[111] = "info@zarman.com.au";

  return row;
}

/** The same report as a list of form fields, for typing it into AUSTRAC Online. */
export function iftiDraOutgoingForm(record: IftiSourceRecord) {
  return { sections: HEADER_GROUP_ROW, fields: HEADER_ROW, values: createDataRow(record) };
}

export async function generateIftiDraOutgoingWorkbook(records: IftiSourceRecord[]) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Zarman Admin";
  workbook.created = new Date();

  const ws = workbook.addWorksheet(IFTI_DRA_OUT_SHEET_NAME, {
    views: [{ state: "frozen", ySplit: 2 }],
  });

  ws.addRow(HEADER_GROUP_ROW);
  ws.addRow(HEADER_ROW);

  for (const record of records) {
    ws.addRow(createDataRow(record));
  }

  HEADER_ROW.forEach((header, index) => {
    const lowerHeader = header.toLowerCase();
    const column = ws.getColumn(index + 1);
    if (index === 3) column.width = 15;
    else if (lowerHeader.includes("date")) column.width = 16;
    else if (lowerHeader.includes("email")) column.width = 28;
    else if (lowerHeader.includes("address")) column.width = 34;
    else if (lowerHeader.includes("phone")) column.width = 18;
    else if (lowerHeader.includes("name")) column.width = 24;
    else column.width = 20;
  });

  ws.getRow(1).font = { bold: true };
  ws.getRow(2).font = { bold: true };
  ws.getRow(1).alignment = { horizontal: "left", vertical: "middle", wrapText: true };
  ws.getRow(2).alignment = { horizontal: "left", vertical: "middle", wrapText: true };

  for (let rowIndex = 3; rowIndex <= ws.rowCount; rowIndex++) {
    const amountCell = ws.getCell(rowIndex, 4);
    amountCell.numFmt = "#,##0.00";
  }

  workbook.addWorksheet("Instructions");
  workbook.addWorksheet("Data Validations");

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
