import styles from "./HoverArrow.module.css";

/**
 * A small chevron that grows a shaft and becomes an arrow while the button or link
 * around it is hovered or focused. It keeps its own box, so nothing beside it moves.
 * The parent opts in with `data-arrow-host`; it points the way the page reads.
 */
export default function HoverArrow({ size = 14 }: { size?: number }) {
  return (
    <svg className={styles.arrow} width={size} height={size} viewBox="0 0 14 14" fill="none" aria-hidden="true" focusable="false">
      <path className={styles.shaft} d="M1 7h10" />
      <path className={styles.tip} d="M4 2.5 8.5 7 4 11.5" />
    </svg>
  );
}
