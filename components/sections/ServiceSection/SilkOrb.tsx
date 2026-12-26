import Image from "next/image";
import SilkOrbCanvas from "@/components/ui/SilkOrb/SilkOrbCanvas";
import type { Rgb } from "@/components/ui/SilkOrb/silk-orb-shader";
import styles from "./SilkOrb.module.css";

/** The services' glass ball: the still picture, with the live one over it. `tone` is the colour of the service being looked at. */
export default function SilkOrb({ tone }: { tone: Rgb | null }) {
  return (
    <div className={styles.orb} aria-hidden="true">
      <Image src="/images/silk/orb.webp" alt="" width={640} height={640} sizes="300px" className={styles.still} />
      <SilkOrbCanvas tone={tone} />
    </div>
  );
}
