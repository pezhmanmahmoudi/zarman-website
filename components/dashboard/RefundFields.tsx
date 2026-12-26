"use client";

import { Check } from "lucide-react";
import type { InstitutionPayment } from "@/lib/requests/types";
import { dashboardNumber } from "@/lib/dashboard/numbers";
import styles from "@/styles/dashboard/RefundFields.module.css";

/** The payment that is coming back was not made through an online request, or is not in the list. */
export const OTHER_PAYMENT = "other";

type Props = {
  /** The customer's earlier institution payments; null while they load. */
  payments: InstitutionPayment[] | null;
  selectedId: string;
  institution: string;
  reference: string;
  locale: string;
  disabled: boolean;
  error?: string;
  onSelect: (id: string) => void;
  onInstitutionChange: (value: string) => void;
  onReferenceChange: (value: string) => void;
};

/** Money an institution returns for a payment Zarman made: which payment is coming back. */
export function RefundFields({ payments, selectedId, institution, reference, locale, disabled, error, onSelect, onInstitutionChange, onReferenceChange }: Props) {
  const fa = locale === "fa";
  const text = (en: string, persian: string) => fa ? persian : en;
  const manual = payments?.length === 0 || selectedId === OTHER_PAYMENT;
  const date = (value: string) => new Intl.DateTimeFormat(fa ? "fa-IR" : "en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium" }).format(new Date(value));
  const row = (id: string, content: React.ReactNode) => <label key={id} className={styles.payment} data-selected={selectedId === id}>
    <input type="radio" name="refund-payment" value={id} checked={selectedId === id} onChange={() => onSelect(id)}/>
    <span className={styles.radio} aria-hidden="true">{selectedId === id && <Check size={13} strokeWidth={3}/>}</span>
    {content}
  </label>;

  return <fieldset className={styles.refund} disabled={disabled} dir={fa ? "rtl" : "ltr"} aria-describedby={error ? "request-refund-error" : undefined}>
    <legend className={styles.title}>{text("Which payment is coming back?", "کدام پرداخت برمی‌گردد؟")}</legend>
    {payments === null ? <p className={styles.loading} role="status">{text("Loading your earlier payments…", "در حال دریافت پرداخت‌های قبلی شما…")}</p>
      : payments.length > 0 && <div className={styles.payments} data-scrollable={payments.length > 4}>
        {payments.map(payment => row(payment.id, <>
          <span className={styles.details}><bdi className={styles.name}>{payment.institution}</bdi><bdi className={styles.code} dir="ltr">{payment.reference_code}</bdi></span>
          <span className={styles.amounts}><bdi className={styles.amount} dir="ltr" data-private-value>{dashboardNumber(payment.amount_aud, locale, 2)} <span lang="en">AUD</span></bdi><time dateTime={payment.paid_at}>{date(payment.paid_at)}</time></span>
        </>))}
        {row(OTHER_PAYMENT, <span className={styles.details}><span className={styles.name}>{text("Another payment", "پرداخت دیگری است")}</span></span>)}
      </div>}
    {manual && <div className={styles.fields}>
      <div>
        <label htmlFor="request-refund-institution">{text("Institution returning the money", "نام مؤسسه‌ای که مبلغ را برمی‌گرداند")}</label>
        <input id="request-refund-institution" type="text" dir="auto" value={institution} maxLength={200} autoComplete="off" required
          onChange={event => onInstitutionChange(event.target.value)} aria-invalid={!!error} aria-describedby={error ? "request-refund-error" : undefined}/>
      </div>
      <div>
        <label htmlFor="request-refund-reference">{text("Code of your earlier Zarman transaction (optional)", "کد تراکنش قبلی شما در زرمان (اختیاری)")}</label>
        <input id="request-refund-reference" type="text" dir="ltr" value={reference} maxLength={80} autoComplete="off" autoCapitalize="characters" spellCheck={false}
          onChange={event => onReferenceChange(event.target.value)}/>
      </div>
    </div>}
    {error && <p id="request-refund-error" className={styles.error} role="alert">{error}</p>}
  </fieldset>;
}
