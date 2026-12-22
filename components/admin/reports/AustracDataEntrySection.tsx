"use client";

import { useState } from "react";
import { Check, Download } from "lucide-react";
import { markAustracDataEntry } from "@/app/actions/report.actions";
import type { AustracPendingTransaction, AustracReportType } from "@/lib/reporting/austrac-compliance";
import type { ReportPartyShare } from "@/lib/reporting/direct-settlement-parties";
import { AdminConfirmDialog } from "@/components/admin/ui/AdminConfirmDialog";
import { AdminToast } from "@/components/admin/ui/AdminToast";
import { useAdminFeedback } from "@/components/admin/ui/useAdminFeedback";
import { useAdminRefresh } from "@/components/admin/ui/useAdminRefresh";
import { formatAustracDate, urgencyClass, urgencyLabel } from "@/components/admin/reports/austrac-format";
import { downloadAustracReport } from "@/components/admin/reports/download-austrac-report";
import s from "@/styles/admin/AustracCompliance.module.css";

function People({ title, people, zarmanToo }: { title: string; people: ReportPartyShare[]; zarmanToo: boolean }) {
  return (
    <div>
      <h4>{title}</h4>
      <ul>
        {people.map((person, index) => (
          <li key={`${person.name}-${index}`}>
            <div className={s.dataEntryPerson}>
              <strong>{person.name || "Name missing in our records"}</strong>
              <span>{person.amount.toLocaleString("en-AU")} {person.currency === "IRT" ? "Toman" : person.currency}</span>
            </div>
            <p className={s.dataEntryAddress}>{[person.address, person.city, person.state, person.postcode, person.country].filter(Boolean).join(", ") || "Address missing in our records"}</p>
          </li>
        ))}
        {zarmanToo && <li><strong>Zarman</strong></li>}
      </ul>
    </div>
  );
}

/** Reports AUSTRAC's spreadsheet can't hold: the admin types them in and marks them here. */
export function AustracDataEntrySection({ reportType, rows }: { reportType: AustracReportType; rows: AustracPendingTransaction[] }) {
  const refreshAdmin = useAdminRefresh();
  const { confirm, showToast, dialogProps, toastProps } = useAdminFeedback();
  const [busyId, setBusyId] = useState<string | null>(null);

  async function download(row: AustracPendingTransaction) {
    setBusyId(row.id);
    try {
      const error = await downloadAustracReport(reportType, { transactionIds: [row.id], dataEntry: true });
      if (error) showToast({ type: "error", message: error });
    } catch {
      showToast({ type: "error", message: "Could not download the details. Try again." });
    } finally {
      setBusyId(null);
    }
  }

  function markEntered(row: AustracPendingTransaction) {
    confirm({
      title: "Mark as entered in AUSTRAC Online",
      message: `Only confirm after ${row.referenceCode ?? "this transaction"} is submitted in AUSTRAC Online. It then leaves this list.`,
      confirmLabel: "Mark as entered",
      variant: "approve",
      onConfirm: async () => {
        setBusyId(row.id);
        try {
          const result = await markAustracDataEntry(row.id);
          if ("error" in result) showToast({ type: "error", message: result.error });
          else { showToast({ type: "success", message: "Marked as reported." }); refreshAdmin(); }
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  return (
    <div className={s.dataEntry}>
      <AdminConfirmDialog {...dialogProps} />
      <AdminToast {...toastProps} />
      <h3 className={s.dataEntryTitle}>Enter by hand in AUSTRAC Online ({rows.length})</h3>
      <p className={s.dataEntryHint}>More than one person received or paid this money, and AUSTRAC&apos;s spreadsheet has room for one. Use the data entry form in AUSTRAC Online and name everyone below.</p>
      {rows.map((row) => row.dataEntry && (
        <article key={row.id} className={s.dataEntryCard}>
          <div className={s.dataEntryHead}>
            <strong>{row.referenceCode ?? row.id.slice(0, 8)}</strong>
            <span>{row.customerName}</span>
            <span>{row.amountAud.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} AUD</span>
            <span>Due {formatAustracDate(row.dueDate)}</span>
            <span className={`${s.urgencyBadge} ${urgencyClass(row.urgency)}`}>{urgencyLabel(row.daysRemaining)}</span>
          </div>
          <div className={s.dataEntryPeople}>
            <People title={`Received ${row.customerName}'s money`} people={row.dataEntry.acceptingAll} zarmanToo={!row.dataEntry.acceptsAll} />
            <People title={`Paid ${row.customerName}'s recipient`} people={row.dataEntry.distributingAll} zarmanToo={!row.dataEntry.distributesAll} />
          </div>
          <div className={s.sectionActions}>
            <button type="button" onClick={() => download(row)} disabled={busyId === row.id}><Download size={13} /> Download details</button>
            <button type="button" onClick={() => markEntered(row)} disabled={busyId === row.id}><Check size={13} /> Mark as entered</button>
          </div>
        </article>
      ))}
    </div>
  );
}
