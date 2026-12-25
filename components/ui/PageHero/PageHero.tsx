import type { ReactNode } from "react";
import Frame from "@/components/ui/Frame/Frame";
import shared from "@/components/ui/Section/Section.module.css";
import SilkWave from "@/components/ui/SilkWave/SilkWave";
import styles from "./PageHero.module.css";

type Props = {
  id: string;
  isEn: boolean;
  title: string;
  lead: string;
  /** Goes under the lead: a byline, buttons. */
  children?: ReactNode;
  /** Stands on the silk, beside the headline. */
  card?: ReactNode;
};

/** How every inner page opens: the home page's silk, one large headline, one card. */
export default function PageHero({ id, isEn, title, lead, children, card }: Props) {
  return (
    <header className={styles.hero} data-card={card ? "" : undefined}>
      <Frame top={false} />
      <div className={styles.wave} aria-hidden="true">
        <SilkWave mirror={!isEn} portraitStretch={0.62} />
      </div>
      <div className={`${shared.container} ${styles.layout}`}>
        <div className={styles.copy}>
          <h1 id={id} className={styles.title}>{title}</h1>
          <p className={styles.lead}>{lead}</p>
          {children}
        </div>
        {card && <div className={styles.card}>{card}</div>}
      </div>
    </header>
  );
}
