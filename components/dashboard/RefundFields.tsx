"use client";

import { Check } from "lucide-react";
import styles from "@/styles/dashboard/RefundFields.module.css";

type Props = {
  checked: boolean;
  institution: string;
  reference: string;
  locale: string;
  disabled: boolean;
  error?: string;
  onCheckedChange: (checked: boolean) => void;
  onInstitutionChange: (value: string) => void;
  onReferenceChange: (value: string) => void;
};

/** Money an institution returns for a payment Zarman made: who returns it, and for which transaction. */
export function RefundFields({ checked, institution, reference, locale, disabled, error, onCheckedChange, onInstitutionChange, onReferenceChange }: Props) {
  const text = (en: string, fa: string) => locale === "fa" ? fa : en;
  return <div className={styles.refund} data-selected={checked}>
    <label className={styles.choice}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={event => onCheckedChange(event.target.checked)}/>
      <span className={styles.mark} aria-hidden="true">{checked && <Check size={14} strokeWidth={3}/>}</span>
      <span><strong>{text("This is a refund from an institution", "این مبلغ بازپرداخت یک مؤسسه است")}</strong>
        <small>{text("Choose this if a university, dormitory, insurer or other institution is returning money you paid through Zarman.",
          "اگر دانشگاه، خوابگاه، بیمه یا مؤسسهٔ دیگری مبلغی را که از طریق زرمان پرداخت کرده‌اید برمی‌گرداند، این گزینه را انتخاب کنید.")}</small></span>
    </label>
    {checked && <div className={styles.fields}>
      <div>
        <label htmlFor="request-refund-institution">{text("Institution returning the money", "نام مؤسسه‌ای که مبلغ را برمی‌گرداند")}</label>
        <input id="request-refund-institution" type="text" dir="auto" value={institution} disabled={disabled} maxLength={200} autoComplete="off" required
          onChange={event => onInstitutionChange(event.target.value)} aria-invalid={!!error} aria-describedby={error ? "request-refund-error" : undefined}/>
        {error && <p id="request-refund-error" role="alert">{error}</p>}
      </div>
      <div>
        <label htmlFor="request-refund-reference">{text("Code of your earlier Zarman transaction (optional)", "کد تراکنش قبلی شما در زرمان (اختیاری)")}</label>
        <input id="request-refund-reference" type="text" dir="ltr" value={reference} disabled={disabled} maxLength={80} autoComplete="off" autoCapitalize="characters" spellCheck={false}
          onChange={event => onReferenceChange(event.target.value)}/>
      </div>
    </div>}
  </div>;
}
