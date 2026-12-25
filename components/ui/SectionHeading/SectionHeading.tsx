import styles from "./SectionHeading.module.css";

/** A section's heading and its explanation, set as one paragraph in two tones. */
export default function SectionHeading({ id, title, children, className }: {
  id?: string;
  title: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`${styles.heading} ${className ?? ""}`}>
      <h2 id={id} className={styles.title}>{title}</h2>{" "}
      {children && <p className={styles.lead}>{children}</p>}
    </div>
  );
}
