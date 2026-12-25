import Link from "next/link";
import { Building2, GraduationCap, Landmark, Plane, Stethoscope, Undo2, type LucideIcon } from "lucide-react";
import HoverArrow from "@/components/ui/HoverArrow/HoverArrow";
import LiveCard from "@/components/ui/Live/LiveCard";
import styles from "./ServiceTile.module.css";

/** Each service's icon and colour, the same on every page (hues as in the home page's services). */
export const SERVICE_LOOK: Record<string, { Icon: LucideIcon; hue: string }> = {
  "student-remittance": { Icon: GraduationCap, hue: "14, 165, 233" },
  "healthcare-professional-payments": { Icon: Stethoscope, hue: "79, 70, 229" },
  "capital-and-asset-transfer": { Icon: Landmark, hue: "192, 38, 211" },
  "business-payment-infrastructure": { Icon: Building2, hue: "244, 84, 120" },
  "hotel-and-flight-booking": { Icon: Plane, hue: "6, 148, 178" },
  "payment-refund": { Icon: Undo2, hue: "147, 51, 234" },
};

type Props = {
  service: { slug: string; title: string; description: string };
  locale: string;
  heading?: "h2" | "h3";
};

export default function ServiceTile({ service, locale, heading: Heading = "h2" }: Props) {
  const { Icon, hue } = SERVICE_LOOK[service.slug] ?? SERVICE_LOOK["business-payment-infrastructure"];
  return (
    <LiveCard hue={hue} className={styles.tile}>
      <Icon className={styles.art} strokeWidth={0.7} aria-hidden="true" />
      <span className={styles.icon} aria-hidden="true"><Icon size={24} strokeWidth={1.8} /></span>
      <Heading className={styles.title}>
        <Link href={`/${locale}/services/${service.slug}`} className={styles.link}>{service.title}</Link>
      </Heading>
      <p className={styles.text}>{service.description}</p>
      <span className={styles.more}>
        {locale === "en" ? "Explore service" : "مشاهده جزئیات"}
        <HoverArrow />
      </span>
    </LiveCard>
  );
}
