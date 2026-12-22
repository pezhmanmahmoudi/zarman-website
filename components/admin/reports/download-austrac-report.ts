import type { AustracReportType } from "@/lib/reporting/austrac-compliance";

const EXPORT_ENDPOINT: Record<AustracReportType, string> = {
  outgoing: "/api/admin/reports/ifti-dra-outgoing",
  incoming: "/api/admin/reports/ifti-dra-incoming",
};

function parseFileName(contentDisposition: string | null): string {
  if (!contentDisposition) return "AML.Report.AustracIFTI.xlsx";
  const utfMatch = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch?.[1]) return decodeURIComponent(utfMatch[1]);
  const plainMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
  return plainMatch?.[1] ?? "AML.Report.AustracIFTI.xlsx";
}

/** Saves the workbook. Returns the reason when the server refuses, null when it downloads. */
export async function downloadAustracReport(
  reportType: AustracReportType,
  body: { transactionIds: string[]; dataEntry?: boolean },
): Promise<string | null> {
  const response = await fetch(EXPORT_ENDPOINT[reportType], {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    try {
      const json = (await response.json()) as { message?: string };
      if (json.message) return json.message;
    } catch { /* keep the general message */ }
    return "Failed to generate the AUSTRAC report.";
  }

  const objectUrl = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = parseFileName(response.headers.get("content-disposition"));
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
  return null;
}
