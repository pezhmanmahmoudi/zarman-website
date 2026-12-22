import s from "@/styles/admin/AustracCompliance.module.css";

export function formatAustracDate(value: string | null): string {
  if (!value) return "-";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-AU", { year: "numeric", month: "short", day: "numeric" });
}

export function urgencyLabel(daysRemaining: number): string {
  if (daysRemaining < 0) return `${Math.abs(daysRemaining)} business day${Math.abs(daysRemaining) === 1 ? "" : "s"} overdue`;
  if (daysRemaining === 0) return "Due today";
  return `${daysRemaining} business day${daysRemaining === 1 ? "" : "s"} left`;
}

export function urgencyClass(urgency: string): string {
  if (urgency === "overdue") return s.urgencyOverdue;
  if (urgency === "urgent") return s.urgencyUrgent;
  if (urgency === "soon") return s.urgencySoon;
  return s.urgencyOk;
}
