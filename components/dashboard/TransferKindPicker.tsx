"use client";

import { Check, GraduationCap, Landmark, Plane, Undo2 } from "lucide-react";
import styles from "@/styles/dashboard/TransferKindPicker.module.css";

export type TransferKind = "account" | "institution" | "travel" | "refund";

/** What each kind pays out decides its direction. Only a bank account can be in either country. */
export const KIND_ROUTE: Record<TransferKind, "buy_aud" | "sell_aud" | null> = {
  account: null, institution: "buy_aud", travel: "buy_aud", refund: "sell_aud",
};

const kinds = [
  { id: "account", icon: Landmark, name: ["Bank account", "حساب بانکی"], hint: ["Your own or someone else's", "حساب خودتان یا دیگران"] },
  { id: "institution", icon: GraduationCap, name: ["University & institution", "دانشگاه و مؤسسه"], hint: ["Tuition, exams or an invoice", "شهریه، آزمون یا صورتحساب"] },
  { id: "travel", icon: Plane, name: ["Hotel & flight", "هتل و پرواز"], hint: ["A booking or a plane ticket", "رزرو هتل یا بلیت هواپیما"] },
  { id: "refund", icon: Undo2, name: ["Refund", "بازپرداخت (ریفاند)"], hint: ["Money an institution returns", "مبلغی که مؤسسه برمی‌گرداند"] },
] as const;

type Props = {
  value: TransferKind;
  locale: string;
  disabled?: boolean;
  /** Kinds whose only direction is closed right now. */
  closed?: TransferKind[];
  onChange: (kind: TransferKind) => void;
};

/** Asked before the amount, because the kind decides the fee and therefore the total. */
export function TransferKindPicker({ value, locale, disabled = false, closed = [], onChange }: Props) {
  const language = locale === "fa" ? 1 : 0;
  return <fieldset className={styles.picker} disabled={disabled} dir={locale === "fa" ? "rtl" : "ltr"}>
    <legend className={styles.title}>{["What is this transfer for?", "این انتقال برای چیست؟"][language]}</legend>
    <div className={styles.grid}>{kinds.map(({ id, icon: Icon, name, hint }) => {
      const unavailable = closed.includes(id);
      return <label key={id} className={styles.kind} data-kind={id} data-selected={value === id}>
        <input type="radio" name="transfer-kind" value={id} checked={value === id} disabled={unavailable} onChange={() => onChange(id)}/>
        <span className={styles.icon} aria-hidden="true"><Icon size={20}/></span>
        <span className={styles.copy}><span className={styles.name}>{name[language]}</span><span className={styles.hint}>{unavailable ? ["Not available right now", "فعلاً در دسترس نیست"][language] : hint[language]}</span></span>
        {value === id && <Check className={styles.mark} size={18} strokeWidth={2.25} aria-hidden="true"/>}
      </label>;
    })}</div>
  </fieldset>;
}
