import ExcelJS from "exceljs";
import type { DirectSettlementReportInfo, ReportPartyShare } from "./direct-settlement-parties";

/**
 * Reports that don't fit AUSTRAC's spreadsheet (AUSTRAC's answer, 22 Dec 2026): when more
 * than one person received the customer's money or paid the beneficiary, the transaction is
 * typed into AUSTRAC Online. This prints the same report as a list, with everyone in it.
 */

export type IftiForm = { sections: string[]; fields: string[]; values: Array<string | number> };
export type IftiFormLine = { section: string; field: string; value: string | number };

const ACCEPTING_SECTION = "Person/organisation accepting the money or property";
const DISTRIBUTING_SECTION = "Person/organisation distributing money or property";

function partyValue(party: ReportPartyShare, field: string): string {
  if (field === "Full name") return party.name || "Name missing in our records";
  if (field.startsWith("Business/residential address")) return party.address;
  if (field.startsWith("City")) return party.city;
  if (field === "State") return party.state;
  if (field === "Postcode") return party.postcode;
  return field === "Country" ? party.country : "";
}

/** Only the fields we have a value for, in the order of the form. */
export function dataEntryLines(form: IftiForm, direct?: DirectSettlementReportInfo | null): IftiFormLine[] {
  const starts = form.sections.map((section, index) => ({ section, index })).filter(entry => entry.section);
  return starts.flatMap(({ section, index }, position) => {
    const end = starts[position + 1]?.index ?? form.fields.length;
    const fields = form.fields.slice(index, end);
    const people = section.startsWith(ACCEPTING_SECTION) ? direct?.acceptingAll
      : section.startsWith(DISTRIBUTING_SECTION) ? direct?.distributingAll : undefined;
    const lines = people?.length
      ? people.flatMap((party, person) => [
        ...fields.map(field => ({ section: people.length > 1 ? `${section} – person ${person + 1} of ${people.length}` : section, field, value: partyValue(party, field) })),
        { section: people.length > 1 ? `${section} – person ${person + 1} of ${people.length}` : section, field: "Amount (our record, not a field on the form)", value: `${party.amount.toLocaleString("en-AU")} ${party.currency === "IRT" ? "Toman" : party.currency}`.trim() },
      ])
      : fields.map((field, offset) => ({ section, field, value: form.values[index + offset] ?? "" }));
    return lines.filter(line => line.value !== "");
  });
}

/** Why these rows can't go in the spreadsheet, or null when they all fit. */
export function spreadsheetRefusal(rows: Array<{ id: string; reference_code?: string | null; direct_settlement?: DirectSettlementReportInfo | null }>): string | null {
  const refused = rows.filter(row => row.direct_settlement?.needsDataEntry).map(row => row.reference_code || row.id);
  if (!refused.length) return null;
  return `${refused.join(", ")}: more than one person received or paid this money, and AUSTRAC's spreadsheet has room for one. Leave ${refused.length === 1 ? "it" : "them"} out of this export and enter ${refused.length === 1 ? "it" : "them"} by hand. The details are in Reports, under AUSTRAC.`;
}

export async function generateDataEntryWorkbook(form: IftiForm, direct?: DirectSettlementReportInfo | null): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Zarman Admin";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Data entry", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = [{ width: 58 }, { width: 58 }, { width: 48 }];
  sheet.addRow(["Section in AUSTRAC Online", "Field", "What to type"]).font = { bold: true };
  let previous = "";
  for (const { section, field, value } of dataEntryLines(form, direct)) {
    const row = sheet.addRow([section === previous ? "" : section, field, value]);
    row.alignment = { vertical: "top", wrapText: true };
    row.getCell(1).font = { bold: true };
    row.getCell(3).alignment = { horizontal: "left", vertical: "top", wrapText: true };
    previous = section;
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
