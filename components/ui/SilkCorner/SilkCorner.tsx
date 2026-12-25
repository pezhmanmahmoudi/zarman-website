import styles from "./SilkCorner.module.css";

/**
 * The home page's silk wave, still, hanging from the top corner of an inner page
 * on the side the text leaves free. Put it first inside a positioned,
 * overflow-hidden page wrapper.
 */
export default function SilkCorner({ size = "large" }: { size?: "large" | "small" }) {
  return <div className={`${styles.corner} ${size === "small" ? styles.small : ""}`} aria-hidden="true" />;
}
