import { Star } from "lucide-react";
import Frame from "@/components/ui/Frame/Frame";
import shared from "@/components/ui/Section/Section.module.css";
import { formatLocalizedNumber } from "@/lib/numbers";
import styles from "./TestimonialSection.module.css";

export interface Review {
  name: string;
  text: string;
  rating: number;
}

const Stars = ({ value, size }: { value: number; size: number }) => (
  <span className={styles.stars}>
    {[1, 2, 3, 4, 5].map((star) => (
      <Star key={star} size={size} strokeWidth={1.5} fill={star <= value ? "currentColor" : "none"} aria-hidden="true" />
    ))}
  </span>
);

const COLUMNS = 3;

/** Shares the reviews out so the columns end at about the same height, newest first in each. */
function toColumns(reviews: Review[]) {
  const items = reviews.map((review, order) => ({ review, order, height: 5 + Math.ceil(review.text.length / 38) }));
  const columns = Array.from({ length: Math.min(COLUMNS, items.length) }, () => ({ height: 0, items: [] as typeof items }));
  for (const item of [...items].sort((a, b) => b.height - a.height)) {
    const shortest = columns.reduce((min, column) => (column.height < min.height ? column : min));
    shortest.items.push(item);
    shortest.height += item.height;
  }
  for (const column of columns) column.items.sort((a, b) => a.order - b.order);
  return columns.map((column) => column.items).sort((a, b) => a[0].order - b[0].order);
}

/** Every approved review, once: columns side by side, which phones swipe through. */
export default function TestimonialCarousel({ locale, reviews }: { locale: string; reviews: Review[] }) {
  const isEn = locale === "en";
  const total = reviews.length;
  const avg = total ? Number((reviews.reduce((sum, review) => sum + review.rating, 0) / total).toFixed(1)) : 0;

  return (
    <section className={shared.section} aria-labelledby="test-title">
      <Frame />
      <div className={shared.container}>
        <div className={shared.head}>
          <h2 id="test-title" className={shared.title}>{isEn ? "Trust We've Built" : "اعتمادی که ساخته‌ایم"}</h2>
          <div className={styles.score}>
            <Stars value={Math.round(avg)} size={22} />
            <span>
              {isEn
                ? <><strong>{avg.toLocaleString("en-AU")} out of 5</strong> (based on {total.toLocaleString("en-AU")} reviews)</>
                : <><strong>{formatLocalizedNumber(avg, "fa")} از ۵</strong> (بر اساس {formatLocalizedNumber(total, "fa")} نظر ثبت شده)</>}
            </span>
          </div>
        </div>

        <div className={styles.reviews} data-count={Math.min(total, COLUMNS)}>
          {toColumns(reviews).map((column) => (
            <div key={column[0].order} className={styles.column}>
              {column.map(({ review, order }) => (
                <figure key={order} className={styles.review}>
                  <Stars value={review.rating} size={16} />
                  <blockquote className={styles.quote}><p dir="auto">{review.text}</p></blockquote>
                  <figcaption className={styles.author}>
                    <span className={styles.initial} aria-hidden="true">{review.name.charAt(0).toUpperCase()}</span>
                    <h4 className={styles.name} dir="auto">{review.name}</h4>
                  </figcaption>
                </figure>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
