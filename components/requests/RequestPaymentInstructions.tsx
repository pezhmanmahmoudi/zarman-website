"use client";

import { useEffect, useState } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import type { CustomerPaymentLeg, ExchangeRequest, FundingBankDetails, RequestLocale, RequestReceipt } from "@/lib/requests/types";
import { copyableAmount } from "@/lib/requests/matching";
import { depositGuide } from "@/lib/requests/deposit-guide";
import { getRequestJourney } from "@/lib/requests/journey";
import { DashboardCard, StatusBadge } from "@/components/dashboard/dashboard-ui";
import { DashboardLottieScene } from "@/components/dashboard/DashboardLottieScene";
import { requestMoney } from "./request-labels";
import { RequestBankTiming } from "./RequestBankTiming";
import { RequestReceiptUpload } from "./RequestReceiptUpload";
import styles from "@/styles/requests/Requests.module.css";
import compact from "@/styles/requests/RequestPayment.module.css";

const COUNT_WORDS = { fa: ["", "یک", "دو", "سه", "چهار"], en: ["", "one", "two", "three", "four"] };

export function RequestPaymentInstructions({ request, locale, legs: paymentLegs, receipts = [], onUploaded }: {
  request: ExchangeRequest; locale: RequestLocale; legs?: CustomerPaymentLeg[]; receipts?: RequestReceipt[]; onUploaded?: () => Promise<void>;
}) {
  const fa = locale === "fa";
  const [copied, setCopied] = useState("");
  const [copyError, setCopyError] = useState(false);
  // Direct settlement: one or more accounts, each with its own amount. One account
  // looks exactly like the ordinary card, only with that account's details.
  const legs = paymentLegs?.length ? paymentLegs : null;
  const bank = legs?.length === 1 ? legs[0].account : request.payment_details;
  const instructions = depositGuide(request, locale);
  const isAustralianFunding = request.quote.funding_currency === "AUD";
  const journey = getRequestJourney(request);
  const several = legs && legs.length > 1 ? legs : null;
  const digits = (value: number) => value.toLocaleString(fa ? "fa-IR" : "en-AU");
  const accountCount = several ? COUNT_WORDS[locale][several.length] ?? digits(several.length) : "";
  // The CommBank restriction is about our account only.
  const paysOurAccount = !legs || legs.some(leg => !leg.direct);
  const fieldsFor = (bank: FundingBankDetails | null | undefined) => [
    { key: "account_name", label: fa ? "نام صاحب حساب" : "Account name", value: bank?.account_name },
    { key: "bank_name", label: fa ? "بانک" : "Bank", value: bank?.bank_name },
    { key: "bsb", label: isAustralianFunding ? "BSB" : fa ? "کد شعبه (BSB)" : "BSB", value: bank?.bsb },
    { key: "account_number", label: isAustralianFunding ? "Account Number" : fa ? "شماره حساب" : "Account number", value: bank?.account_number },
    { key: "iban", label: fa ? "شماره شبا" : "SHABA/IBAN", value: bank?.iban },
    { key: "card_number", label: fa ? "شماره کارت" : "Card number", value: bank?.card_number },
  ].filter((field): field is { key: string; label: string; value: string } => Boolean(field.value?.trim()));
  const fields = fieldsFor(bank);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(""), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy(key: string, value: string) {
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
    } catch {
      setCopied("");
      setCopyError(true);
    }
  }

  function copyButton(key: string, label: string, value: string) {
    return <button type="button" className={compact.copy} data-copied={copied === key} onClick={() => void copy(key, value)} aria-label={fa ? `کپی ${label}` : `Copy ${label}`}>
      {copied === key ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      {copied === key ? (fa ? "کپی شد" : "Copied") : (fa ? "کپی" : "Copy")}
    </button>;
  }

  // Iranian banks take rial: the copy button adds the extra zero, so say so under the amount.
  const rialNote = !isAustralianFunding && <small className={compact.rialNote}>{fa ? "مبلغ به ریال کپی می‌شود؛ نیازی به اضافه کردن صفر نیست." : "The amount is copied in rial, so there is no zero to add."}</small>;

  const renderFields = (list: typeof fields, prefix = "") => list.map(field => { const key = prefix + field.key; return <div className={`${compact.bankField} ${["iban", "card_number"].includes(field.key) || (field.key === "account_number" && !isAustralianFunding) ? compact.full : ""}`} key={key}>
        <dt>{isAustralianFunding && ["bsb", "account_number"].includes(field.key) ? <bdi dir="ltr">{field.label}</bdi> : field.label}</dt><dd><bdi className={["bsb", "account_number", "iban", "card_number"].includes(field.key) ? compact.bankNumber : undefined} dir={["account_name", "bank_name"].includes(field.key) ? "auto" : "ltr"}>{field.value}</bdi>{(isAustralianFunding ? ["account_name", "bsb", "account_number"].includes(field.key) : !["account_name", "bank_name"].includes(field.key)) && copyButton(key, field.label, field.value)}</dd>
      </div>; });
  // Payments from Iran show no transaction code (Pezhman, 22 Dec 2026); AUD transfers keep it in the description.
  const referenceField = isAustralianFunding ? <div className={`${compact.bankField} ${compact.reference} ${compact.full}`}>
    <dt>{fa ? "کد تراکنش / شرح واریز" : "Transaction code / transfer reference"}</dt>
    <dd><bdi className={compact.bankNumber} dir="ltr">{request.reference_code}</bdi>{copyButton("reference", fa ? "کد تراکنش" : "transaction code", request.reference_code)}</dd>
  </div> : null;
  // An institution refund is paid to us by the institution; the customer is never given an account to pay.
  if (!journey.approved || journey.institutionRefund) return null;
  const archived = journey.receiptSubmitted || journey.fundsReceived || journey.closed || !journey.canPay;
  const content = <>
    {journey.closed && <div className="mb-4 flex items-center gap-3"><DashboardLottieScene name="warning" size={42}/><p className={`${styles.warning} m-0! flex-1`}>{fa ? "درخواست بسته شده؛ وجه جدید واریز نکنید." : "Request closed. Do not send further payment."}</p></div>}
    <div className="flex items-center justify-between gap-3"><dl className={`${compact.amountList} min-w-0 flex-1`}><div className={compact.amount}><dt>{fa ? "مبلغی که باید واریز کنید" : "Amount you need to transfer"}</dt><dd className={compact.amountValue}>{requestMoney(request.quote.funding_total, request.quote.funding_currency, locale)}{(!legs || legs.length === 1) && copyButton("amount", fa ? "مبلغ" : "amount", copyableAmount(request.quote.funding_total, request.quote.funding_currency))}{(!legs || legs.length === 1) && rialNote}</dd></div></dl>{journey.canPay && !journey.receiptSubmitted && <DashboardLottieScene name="mobile-payment" size={78}/>}</div>
    {!fields.length && !instructions && <div className="mb-4 flex items-center gap-3"><DashboardLottieScene name="warning" size={42}/><p className={`${styles.warning} m-0! flex-1`}>{fa ? "تا نمایش مشخصات حساب در این صفحه، واریز نکنید." : "Wait for bank details here before sending payment."}</p></div>}
    {journey.canPay && isAustralianFunding && paysOurAccount && <div className={`${compact.paymentNotice} ${compact.bankWarning}`} role="alert">
      <span className={compact.paymentNoticeIcon} aria-hidden="true"><DashboardLottieScene name="warning" size={52} /></span>
      <div className={compact.paymentNoticeCopy}>
        <span className={compact.paymentNoticeLabel}>{fa ? "هشدار مهم" : "Important warning"}</span>
        <h3 className={compact.paymentNoticeTitle}>{fa ? "از کامان‌ولث واریز نکنید" : "Do not pay from CommBank"}</h3>
        <p className={compact.paymentNoticeText}>{fa
          ? <>واریز از حساب کامان‌ولث (<bdi dir="ltr">CommBank</bdi>) به حساب ما با محدودیت بانکی روبه‌روست.</>
          : <>Transfers from Commonwealth Bank (CommBank) to our account are currently restricted.</>}</p>
        <p className={`${compact.paymentNoticeText} ${compact.paymentNoticeAction}`}>{fa
          ? "برای پرداخت، از حساب خودتان در یک بانک دیگر استفاده کنید."
          : "Use a bank account in your own name at another bank to make your payment."}</p>
      </div>
    </div>}
    {several && journey.canPay && !journey.receiptSubmitted && <p className={compact.receiptPrompt}>{fa
      ? `لطفاً واریز خود را به این ${accountCount} حساب تکمیل کنید. مبلغ هر حساب بالای آن نوشته شده است؛ رسید هر واریز را زیر همان حساب بفرستید.`
      : `Please complete your payment to these ${accountCount} accounts. The amount for each one is shown above its details; send each receipt under its own account.`}</p>}
    {several ? <div className={compact.legGroups}>{several.map((leg, index) => <section className={compact.legGroup} key={leg.id} aria-labelledby={`payment-account-${index + 1}`}>
      <h3 className={compact.legTitle} id={`payment-account-${index + 1}`}><span className={compact.legNumber} aria-hidden="true">{digits(index + 1)}</span>{fa ? `حساب ${digits(index + 1)} از ${digits(several.length)}` : `Account ${index + 1} of ${several.length}`}</h3>
      <div className={compact.legAmount}><span>{fa ? "مبلغ واریز به این حساب" : "Amount for this account"}</span><strong>{requestMoney(leg.amount, leg.currency, locale)}</strong>{copyButton(`leg-${index}-amount`, fa ? "مبلغ" : "amount", copyableAmount(leg.amount, leg.currency))}{rialNote}</div>
      <dl className={`${compact.bankGrid} ${isAustralianFunding ? compact.australianBankGrid : ""}`}>
        {renderFields(fieldsFor(leg.account), `leg-${index}-`)}
        {referenceField}
      </dl>
      {!archived && onUploaded && <RequestReceiptUpload request={request} receipts={receipts.filter(receipt => leg.receiptIds.includes(receipt.id))} locale={locale} onUploaded={onUploaded} leg={{ id: leg.id, number: digits(index + 1) }} />}
    </section>)}</div> : <dl className={`${compact.bankGrid} ${isAustralianFunding ? compact.australianBankGrid : ""}`}>
      {renderFields(fields)}
      {referenceField}
    </dl>}
    {journey.canPay && isAustralianFunding && <div className={`${compact.paymentNotice} ${compact.referenceNotice}`} role="note">
      <span className={compact.paymentNoticeIcon} aria-hidden="true"><DashboardLottieScene name="alert" size={52} /></span>
      <div className={compact.paymentNoticeCopy}>
        <span className={compact.paymentNoticeLabel}>{fa ? "توجه مهم" : "Important payment step"}</span>
        <h3 className={compact.paymentNoticeTitle}>{fa ? "ثبت کد تراکنش الزامی است" : "Your transaction code is required"}</h3>
        <p className={compact.paymentNoticeText}>{fa
          ? <>کد تراکنش بالا را در هر دو بخش <bdi className={compact.paymentNoticeField} dir="ltr">Description</bdi> و <bdi className={compact.paymentNoticeField} dir="ltr">Reference</bdi> انتقال بانکی وارد کنید.</>
          : <>Enter the transaction code shown above in both the <bdi className={compact.paymentNoticeField} dir="ltr">Description</bdi> and <bdi className={compact.paymentNoticeField} dir="ltr">Reference</bdi> fields of your bank transfer.</>}</p>
        <p className={`${compact.paymentNoticeText} ${compact.paymentNoticeAction}`}>{fa
          ? "این کد برای شناسایی و پردازش واریز شما ضروری است."
          : "We need this code to identify and process your deposit."}</p>
      </div>
    </div>}
    {!several && journey.canPay && !journey.receiptSubmitted && <p className={compact.receiptPrompt}>{fa ? "پس از واریز، لطفاً رسید بانکی را در بخش زیر ارسال بفرمایید." : "After transferring the funds, please upload your bank receipt below."}</p>}
    <div className={compact.reviewFlow}>
      {instructions && <details className={compact.reviewDisclosure}>
        <summary className={compact.reviewTitle}><span className={compact.reviewTitleContent}><DashboardLottieScene name="announcement" size={40}/>{fa ? "راهنمای واریز" : "Deposit guidelines"}</span><ChevronDown className={compact.reviewChevron} size={18} aria-hidden="true"/></summary>
        <div className={compact.reviewBody}><p className={compact.bankNote} dir="auto">{instructions}</p>{!fields.length && copyButton("instructions", fa ? "مشخصات حساب" : "bank details", instructions)}</div>
      </details>}
      {copyError && <div className="flex items-center gap-3" role="alert"><DashboardLottieScene name="warning" size={38}/><p className={`${styles.warning} m-0! flex-1`}>{fa ? "کپی خودکار انجام نشد. متن را انتخاب و کپی کنید." : "Copy unavailable. Select and copy the text."}</p></div>}
      {journey.canPay && <RequestBankTiming request={request} locale={locale} review australianClearanceMinutes={request.quote.policy_snapshot.australian_clearance_minutes} />}
    </div>
    <span className={styles.srOnly} role="status">{copied ? (fa ? "کپی شد" : "Copied") : ""}</span>
  </>;
  if (archived) return <details className={`${styles.card} ${compact.archive}`} dir={fa ? "rtl" : "ltr"}>
    <summary>{fa ? "مشخصات حساب واریز" : "Payment details"}<ChevronDown size={16} aria-hidden="true" /></summary>
    <div className={compact.archiveBody}>{content}</div>
  </details>;
  return <DashboardCard id="request-payment-details" className={compact.compactCard} dir={fa ? "rtl" : "ltr"} role="region" aria-labelledby="request-payment-title">
    <div className={compact.heading}><div><StatusBadge tone="attention">{fa ? "نیازمند اقدام شما" : "Action Required"}</StatusBadge><h2 id="request-payment-title">{fa ? "واریز وجه" : "Make your payment"}</h2></div></div>
    {content}
  </DashboardCard>;
}
