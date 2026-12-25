import styles from "./Guides.module.css";

/**
 * The page's column lines: solid at the two edges of the content, dashed at the
 * quarters between them. Put it first inside a positioned section; at the same
 * container width in every section, the lines run on down the whole page.
 * On a reading page pass `intro`: they fade out before the long text begins.
 */
export default function Guides({ intro = false }: { intro?: boolean }) {
  return (
    <div className={`${styles.guides} ${intro ? styles.intro : ""}`} aria-hidden="true">
      <div className={styles.lines} />
    </div>
  );
}
