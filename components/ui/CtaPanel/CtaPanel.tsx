import type { ReactNode } from "react";
import Image from "next/image";
import styles from "./CtaPanel.module.css";

type Props = { title: string; text?: string; label?: string; children: ReactNode };

/** The way an inner page ends: a white card on the silk with the next step on it. */
export default function CtaPanel({ title, text, label, children }: Props) {
  return (
    <aside className={styles.panel} aria-label={label}>
      <Image src="/images/silk/rates.webp" alt="" fill sizes="(max-width: 768px) 100vw, 1200px" className={styles.silk} />
      <div className={styles.card}>
        <p className={styles.title}>{title}</p>
        {text && <p className={styles.text}>{text}</p>}
        <div className={styles.actions}>{children}</div>
      </div>
    </aside>
  );
}
