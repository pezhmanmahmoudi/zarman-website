"use client";

import { Check, Plane, Undo2 } from "lucide-react";
import type { ServiceKind } from "@/lib/service-fees";
import styles from "@/styles/dashboard/TransferServiceOptions.module.css";

/** Each service has one direction: a refund is paid out in Toman, a booking is paid in AUD. */
export const SERVICE_ROUTE: Record<ServiceKind, "buy_aud" | "sell_aud"> = { refund: "sell_aud", travel: "buy_aud" };

const services = [
  { id: "refund", icon: Undo2, name: ["Refund", "بازپرداخت (ریفاند)"], hint: ["Money an institution returns", "مبلغی که مؤسسه برمی‌گرداند"] },
  { id: "travel", icon: Plane, name: ["Hotel & flight", "هتل و پرواز"], hint: ["A booking or a plane ticket", "رزرو هتل یا بلیت هواپیما"] },
] as const;

type Props = {
  value: ServiceKind | null;
  locale: string;
  disabled?: boolean;
  /** Services whose only direction is closed right now. */
  closed?: ServiceKind[];
  onChange: (service: ServiceKind | null) => void;
};

/** Two services with their own fee, under the amount of an ordinary transfer. Pressing the chosen one again clears it. */
export function TransferServiceOptions({ value, locale, disabled = false, closed = [], onChange }: Props) {
  const language = locale === "fa" ? 1 : 0;
  return <div role="group" aria-labelledby="transfer-service-title" dir={locale === "fa" ? "rtl" : "ltr"}>
    <p id="transfer-service-title" className={styles.title}>{["Is this transfer for one of these?", "این انتقال برای یکی از این دو مورد است؟"][language]}</p>
    <div className={styles.grid}>{services.map(({ id, icon: Icon, name, hint }) => {
      const selected = value === id, unavailable = closed.includes(id);
      return <button key={id} type="button" className={styles.service} data-service={id} aria-pressed={selected} disabled={disabled || unavailable} onClick={() => onChange(selected ? null : id)}>
        <span className={styles.icon} aria-hidden="true"><Icon size={20}/></span>
        <span className={styles.copy}><span className={styles.name}>{name[language]}</span><span className={styles.hint}>{unavailable ? ["Not available right now", "فعلاً در دسترس نیست"][language] : hint[language]}</span></span>
        {selected && <Check className={styles.mark} size={18} strokeWidth={2.25} aria-hidden="true"/>}
      </button>;
    })}</div>
  </div>;
}
