"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/context/LocaleContext";
import { useFinanceConfig } from "@/context/FinanceConfigContext";
import { Check } from "lucide-react";
import { loyaltyJourney } from "@/lib/dashboard/loyalty";
import { supabase } from "@/lib/supabase";
import { dashboardNumber } from "@/lib/dashboard/numbers";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DashboardButton } from "./dashboard-ui";
import { DashboardLottieScene } from "./DashboardLottieScene";
import styles from "@/styles/dashboard/Loyalty.module.css";

const ACCOUNT_KEY = "loyalty_tier_seen";
const localKey = (userId: string) => `zarman:loyalty-tier-seen:v1:${userId}`;

function readLocalSeen(userId: string) {
  try { return Number(window.localStorage.getItem(localKey(userId))) || 0; } catch { return 0; }
}

function writeLocalSeen(userId: string, tier: number) {
  try { window.localStorage.setItem(localKey(userId), String(tier)); } catch { /* Optional browser storage. */ }
}

/**
 * The highest level this customer has already celebrated, kept in their own
 * account metadata. A fresh read is needed only when this device has not seen
 * the level; otherwise the signed-in session is enough. null = unknown (offline).
 */
async function readAccountSeen(userId: string, cachedIsEnough: boolean): Promise<number | null> {
  try {
    const user = cachedIsEnough
      ? (await supabase.auth.getSession()).data.session?.user
      : (await supabase.auth.getUser()).data.user;
    if (!user || user.id !== userId) return null;
    return Number(user.user_metadata?.[ACCOUNT_KEY]) || 0;
  } catch { return null; }
}

export function LoyaltyMilestoneCelebration({ userId, volume, motionEnabled = true }: { userId?: string; volume: number; motionEnabled?: boolean }) {
  const locale = useLocale(), fa = locale === "fa", config = useFinanceConfig();
  const [open, setOpen] = useState(false);
  const { level: tier, maxed } = loyaltyJourney(volume, config);
  const tierLabel = dashboardNumber(tier, locale);
  const firstLevel = tier === 1;

  useEffect(() => {
    if (!userId || tier < 1) return;
    let cancelled = false;
    void (async () => {
      const localSeen = readLocalSeen(userId);
      // The account remembers the level too, so the celebration shows once per
      // customer, not once per browser, phone or installed app.
      const accountSeen = await readAccountSeen(userId, localSeen >= tier);
      if (cancelled) return;
      const seen = Math.max(localSeen, accountSeen ?? 0);
      const remembered = Math.max(seen, tier);
      writeLocalSeen(userId, remembered);
      if (seen < tier) setOpen(true);
      if (accountSeen !== null && accountSeen < remembered) {
        void supabase.auth.updateUser({ data: { [ACCOUNT_KEY]: remembered } }).catch(() => { /* A later visit saves it again. */ });
      }
    })();
    return () => { cancelled = true; };
  }, [tier, userId]);

  if (tier < 1) return null;
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogContent dir={fa ? "rtl" : "ltr"} className={`${styles.celebration} ${motionEnabled ? "" : "animate-none! transition-none!"}`} data-cap={maxed} overlayClassName="bg-[#142f27]/30 backdrop-blur-sm">
      <div className={styles.celebrationBody}>
        <div className={styles.medallion} aria-hidden="true">
          <DashboardLottieScene name="loyalty-milestone" size={128} motionEnabled={motionEnabled} />
        </div>
        <span className={styles.celebrationSuccess}><Check size={16} className="shrink-0" aria-hidden="true" />{fa ? `مرحله ${tierLabel} وفاداری: موفقیت آمیز!` : `Loyalty level ${tierLabel}: unlocked!`}</span>
        <DialogTitle className={styles.celebrationTitle}>{firstLevel ? fa ? "شما حالا یک مشتری ویژه هستید!" : "You’re now a valued club member!" : fa ? "قدردانی از همراهی شما" : "Thank you for being with us"}</DialogTitle>
        <DialogDescription className={styles.celebrationDescription}>{firstLevel
          ? fa ? `با عبور از ${tierLabel} سطح وفاداری باشگاه مشتریان زرمان، حالا از نرخ‌های بهتر در خرید و فروش‌های خود بهره‌مند می‌شوید.` : `With your first Zarman Loyalty Club level unlocked, you now enjoy better rates when buying and selling.`
          : fa ? `شما ${tierLabel} سطح وفاداری را با موفقیت طی کردید! به پاس همراهی شما، از این پس معاملات شما با نرخ‌های مطلوب‌تر انجام خواهد شد.` : `You’ve successfully reached ${tierLabel} loyalty levels! To thank you for staying with us, your exchanges now benefit from more favourable rates.`}</DialogDescription>
        <DashboardButton className={styles.celebrationButton} onClick={() => setOpen(false)}>{fa ? "عالیه!" : "Wonderful!"}</DashboardButton>
      </div>
    </DialogContent>
  </Dialog>;
}
