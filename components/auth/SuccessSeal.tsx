import styles from "./AuthForm.module.css";

/** Drawn ring and tick with a progress bar, shown just before the dashboard opens. */
export default function SuccessSeal({ title, sub }: { title: string; sub: string }) {
  return (
    <div className={styles.success}>
      <svg className={styles.seal} viewBox="0 0 88 88" aria-hidden="true">
        <defs>
          <linearGradient id="sealInk" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#06b6d4" />
            <stop offset="0.4" stopColor="#4f46e5" />
            <stop offset="0.75" stopColor="#c026d3" />
            <stop offset="1" stopColor="#fb7185" />
          </linearGradient>
        </defs>
        <circle className={styles.sealRing} cx="44" cy="44" r="40" />
        <path className={styles.sealTick} d="M28 45 L39 56 L61 33" />
      </svg>
      <h2 className={styles.title}>{title}</h2>
      <p className={styles.sub}>{sub}</p>
      <span className={styles.progress} aria-hidden="true" />
    </div>
  );
}
