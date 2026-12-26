import Link from "next/link";
import { ArrowDown } from "lucide-react";
import HoverArrow from "@/components/ui/HoverArrow/HoverArrow";
import type { TransferEstimate } from "@/lib/assistant/events";
import { formatLocalizedNumber } from "@/lib/numbers";
import { assistantCopy } from "./copy";
import styles from "./Assistant.module.css";

/** A worked-out transfer in the calculator's own words, with the exact numbers from the server. */
export default function EstimateCard({ estimate, locale, onLeave }: { estimate: TransferEstimate; locale: "fa" | "en"; onLeave: () => void }) {
  const copy = assistantCopy(locale).estimate;
  const fromAustralia = estimate.direction === "australia_to_iran";
  const number = (value: number, digits = 2) => formatLocalizedNumber(value, locale, { maximumFractionDigits: digits });
  const amount = (value: number, inAud: boolean) => <b>{number(value, inAud ? 2 : 0)} <small>{inAud ? copy.aud : copy.toman}</small></b>;
  // The dashboard opens its request form with this amount and direction, as from the calculator.
  const query = new URLSearchParams({ requestAmountAud: estimate.amountAud.toFixed(2), requestDirection: fromAustralia ? "sell_aud" : "buy_aud" });

  return (
    <div className={styles.estimate}>
      <div className={styles.estimateSide}><span>{copy.pays}</span>{amount(estimate.pays, fromAustralia)}</div>
      <i className={styles.estimateMark} aria-hidden="true"><ArrowDown size={16} strokeWidth={2.2} /></i>
      <div className={styles.estimateSide}><span>{copy.gets}</span>{amount(estimate.gets, !fromAustralia)}</div>
      <dl>
        <div><dt>{copy.rate}</dt><dd>{number(1)} {copy.audShort} = {number(estimate.rate)} {copy.toman}</dd></div>
        <div><dt>{copy.fee}</dt><dd>{estimate.feeAud > 0 ? `${number(estimate.feeAud)} ${copy.audShort}` : copy.noFee}</dd></div>
      </dl>
      {estimate.requestable && (
        <Link href={`/${locale}/dashboard?${query}`} prefetch={false} className={styles.estimateAction} onClick={onLeave} data-arrow-host="">
          {copy.action} <HoverArrow />
        </Link>
      )}
      <p>{copy.note}</p>
    </div>
  );
}
