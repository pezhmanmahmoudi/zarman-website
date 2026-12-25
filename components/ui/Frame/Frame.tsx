import styles from "./Frame.module.css";

type Props = {
  /** Rule across the top of the section, with a small + where it meets the guides. */
  top?: boolean;
  /** A third vertical guide, as a distance from the start edge (e.g. "50%"). */
  split?: string;
};

/**
 * The login page's faint guides for one section of a page: a solid hairline down
 * each edge of the content and a rule on top. Stacked sections join into one
 * continuous frame. Large screens only; the parent needs `position: relative`.
 */
export default function Frame({ top = true, split }: Props) {
  return (
    <div className={styles.frame} aria-hidden="true">
      {top && <span className={styles.rule} />}
      <div className={styles.cols} data-marks={top || undefined}>
        <span className={styles.start} />
        {split && <span className={styles.split} style={{ insetInlineStart: split }} />}
        <span className={styles.end} />
      </div>
    </div>
  );
}
