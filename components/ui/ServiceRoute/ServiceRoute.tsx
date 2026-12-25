import {
  Building2,
  FileCheck2,
  GraduationCap,
  House,
  Landmark,
  ReceiptText,
  Stethoscope,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import styles from "./ServiceRoute.module.css";

type Stop = { icon: LucideIcon; fa: string; en: string };

/** Per service: who pays, who is paid, and the line between them in a 320 × 96 box. */
const ROUTES: Record<string, { from: Stop; to: Stop; path: string }> = {
  "student-remittance": {
    from: { icon: Wallet, fa: "خانواده", en: "Family" },
    to: { icon: GraduationCap, fa: "دانشگاه", en: "University" },
    path: "M0 48 C 70 -14, 250 -14, 320 48",
  },
  "healthcare-professional-payments": {
    from: { icon: Stethoscope, fa: "کادر درمان", en: "Clinician" },
    to: { icon: FileCheck2, fa: "آزمون و ثبت‌نام", en: "Registration" },
    path: "M0 48 C 90 116, 130 72, 160 48 S 230 -20, 320 48",
  },
  "capital-and-asset-transfer": {
    from: { icon: House, fa: "فروش ملک", en: "Property sale" },
    to: { icon: Landmark, fa: "حساب شما", en: "Your account" },
    path: "M0 48 C 90 -20, 130 24, 160 48 S 230 116, 320 48",
  },
  "business-payment-infrastructure": {
    from: { icon: Building2, fa: "خریدار", en: "Buyer" },
    to: { icon: ReceiptText, fa: "فروشنده", en: "Seller" },
    path: "M0 48 C 70 110, 250 110, 320 48",
  },
};

/** The dashed route a service's money takes. A drawing: the words next to it say the same. */
export default function ServiceRoute({ slug, locale }: { slug: string; locale: string }) {
  const route = ROUTES[slug];
  if (!route) return null;
  const lang = locale === "en" ? "en" : "fa";
  const From = route.from.icon;
  const To = route.to.icon;

  return (
    <div className={styles.route} aria-hidden="true">
      <span className={styles.stop}>
        <span className={styles.stopIcon}><From size={26} strokeWidth={1.6} /></span>
        {route.from[lang]}
      </span>
      <svg className={styles.path} viewBox="0 0 320 96" preserveAspectRatio="none" focusable="false">
        <path d={route.path} vectorEffect="non-scaling-stroke" />
      </svg>
      <span className={styles.stop}>
        <span className={`${styles.stopIcon} ${styles.stopEnd}`}><To size={26} strokeWidth={1.6} /></span>
        {route.to[lang]}
      </span>
    </div>
  );
}
