import { formatLocalizedNumber } from "@/lib/numbers";
import type { PreparedChartPoint } from "./PriceChart";
import styles from "./PriceChart.module.css";

function shortDate(date: string, isEn: boolean) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(isEn ? "en-AU" : "fa-IR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/**
 * What the drawn range adds up to: where the latest rate sits between the lowest
 * and the highest, and how it compares with the start and the average. Up and
 * down are deliberately the same colour: a higher rate is good news for a
 * customer who sells dollars and bad news for one who buys them.
 */
export default function PriceChartSummary({ data, isEn }: { data: PreparedChartPoint[]; isEn: boolean }) {
  if (data.length < 2) return null;

  const first = data[0];
  const last = data[data.length - 1];
  // On a tie the most recent day is the useful one, hence <= and >=.
  const low = data.reduce((best, point) => (point.value <= best.value ? point : best));
  const high = data.reduce((best, point) => (point.value >= best.value ? point : best));
  const average = data.reduce((sum, point) => sum + point.value, 0) / data.length;
  const position = high.value === low.value ? null : (last.value - low.value) / (high.value - low.value);

  const num = (value: number, digits = 0) =>
    formatLocalizedNumber(value, isEn ? "en" : "fa", { maximumFractionDigits: digits });
  const toman = isEn ? "toman" : "تومان";

  const compare = (base: number) => {
    const delta = Math.round(last.value - base);
    if (delta === 0) return { text: isEn ? "No difference" : "بدون تفاوت", percent: null };
    const direction = delta > 0 ? (isEn ? "higher" : "بالاتر") : (isEn ? "lower" : "پایین‌تر");
    return {
      text: `${num(Math.abs(delta))} ${toman} ${direction}`,
      percent: `${num((Math.abs(delta) / base) * 100, 2)}${isEn ? "%" : "٪"}`,
    };
  };

  const place = position === null
    ? (isEn ? "The rate has not moved in this period." : "نرخ در این بازه تغییری نکرده است.")
    : position < 1 / 3
      ? (isEn ? "The latest rate is near the lowest of this period." : "آخرین نرخ نزدیک به کمترین نرخ این بازه است.")
      : position > 2 / 3
        ? (isEn ? "The latest rate is near the highest of this period." : "آخرین نرخ نزدیک به بیشترین نرخ این بازه است.")
        : (isEn ? "The latest rate is around the middle of this period." : "آخرین نرخ در میانهٔ این بازه است.");

  const stats = [
    { label: isEn ? "Compared with the start" : "نسبت به ابتدای بازه", ...compare(first.value) },
    { label: isEn ? "Compared with the average" : "نسبت به میانگین بازه", ...compare(average) },
    { label: isEn ? "Average of this period" : "میانگین این بازه", text: `${num(average)} ${toman}`, percent: null },
  ];

  return (
    <div className={styles.summary}>
      <p className={styles.place}>{place}</p>

      {position !== null && (
        <>
          <div className={styles.rangeTrack} aria-hidden="true">
            <span className={styles.rangeMark} style={{ insetInlineStart: `${(position * 100).toFixed(1)}%` }} />
          </div>
          <dl className={styles.rangeEnds}>
            {[
              { label: isEn ? "Lowest" : "کمترین", point: low },
              { label: isEn ? "Highest" : "بیشترین", point: high },
            ].map(({ label, point }) => (
              <div key={label} className={styles.rangeEnd}>
                <dt>{label}</dt>
                <dd>
                  <strong>{num(point.value)}</strong>
                  <time dateTime={point.date}>{shortDate(point.date, isEn)}</time>
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}

      <dl className={styles.stats}>
        {stats.map(({ label, text, percent }) => (
          <div key={label} className={styles.stat}>
            <dt>{label}</dt>
            <dd>
              {text}
              {percent && <span className={styles.statPercent}>{percent}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
