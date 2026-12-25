"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useDashboardData } from "@/hooks/useDashboardData";
import type { DashboardInitialAccount } from "@/lib/dashboard/approved-summary";
import { useLocale } from "@/context/LocaleContext";
import { signInPath } from "@/lib/auth/sign-out";
import { dashboardCopy, dashboardTab } from "@/lib/dashboard/navigation";
import { DashboardSidebar } from "./DashboardSidebar";
import { DashboardHeader } from "./DashboardHeader";
import { DashboardMotionProvider } from "./DashboardMotion";
import { DashboardLoading } from "./DashboardLoading";
import { DashboardMessageChime, playDashboardMessageChime } from "./DashboardMessageChime";
import { DashboardSuspendedNotice } from "./DashboardSuspendedNotice";
import { isProfileSuspended } from "@/lib/kyc/status";
import FeeChangeNotice from "@/components/ui/FeeChangeNotice/FeeChangeNotice";
import { RouteNoticeBanner } from "@/components/ui/RouteStatus/RouteStatus";
import DashboardAssistantButton from "@/components/assistant/DashboardAssistantButton";
import { useAssistant } from "@/components/assistant/AssistantProvider";
export { DashboardLoading } from "./DashboardLoading";
import styles from "@/styles/dashboard/DashboardShell.module.css";

const DashboardContext = createContext<(ReturnType<typeof useDashboardData> & { motionEnabled: boolean }) | null>(null);
const SOUND_KEY = "zarman:dashboard:message-sound";
export function useDashboard() {
  const value = useContext(DashboardContext);
  if (!value) throw new Error("Dashboard provider is required");
  return value;
}
export function DashboardShell({ children, initialAccount = null }: { children: ReactNode; initialAccount?: DashboardInitialAccount | null }) {
  const data = useDashboardData(initialAccount), locale = useLocale(), pathname = usePathname(), query = useSearchParams();
  // With the assistant on, its button stays in the corner: leave room so it never covers the footer at the end of the page.
  const assistantOn = useAssistant().enabled;
  const tab = dashboardTab(pathname, query), copy = dashboardCopy[locale];
  const [privateAmounts, setPrivateAmounts] = useState(false);
  const [motion, setMotion] = useState(true);
  const [sound, setSound] = useState(true);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the saved choice only exists in the browser
  useEffect(() => { setSound(window.localStorage.getItem(SOUND_KEY) !== "off"); }, []);
  function toggleSound() {
    setSound(value => {
      const next = !value;
      try { window.localStorage.setItem(SOUND_KEY, next ? "on" : "off"); } catch {}
      if (next) void playDashboardMessageChime?.();
      return next;
    });
  }
  if (data.signedOut) return <div className="grid min-h-dvh place-items-center p-6" dir={locale === "fa" ? "rtl" : "ltr"}>
    <section className="text-center text-[#453854]" role="status">
      <p>{locale === "fa" ? "نشست شما پایان یافته است." : "Your session has ended."}</p>
      <a className="inline-flex min-h-11 items-center rounded-xl bg-[#635bff] px-5 font-semibold text-white" href={signInPath(locale)}>{locale === "fa" ? "رفتن به صفحهٔ ورود" : "Continue to sign in"}</a>
    </section>
  </div>;
  if (!data.sessionChecked && !data.error) return <DashboardMotionProvider enabled={motion}><DashboardLoading fullPage /></DashboardMotionProvider>;
  if (isProfileSuspended(data.profile)) {
    return (
      <DashboardContext.Provider value={{ ...data, motionEnabled: motion }}>
        <DashboardMotionProvider enabled={motion}>
          <div className={styles.dashboardWrapper} data-theme="light" data-motion={motion ? "on" : "off"} data-dashboard-shell dir={locale === "fa" ? "rtl" : "ltr"}>
            <DashboardSuspendedNotice profile={data.profile} />
          </div>
        </DashboardMotionProvider>
      </DashboardContext.Provider>
    );
  }
  return <DashboardContext.Provider value={{ ...data, motionEnabled: motion }}><DashboardMotionProvider enabled={motion}>
    <div className={styles.dashboardWrapper} data-theme="light" data-motion={motion ? "on" : "off"} data-private-amounts={privateAmounts} data-dashboard-shell dir={locale === "fa" ? "rtl" : "ltr"}>
      <a href="#dashboard-content" className={styles.skipLink}>{copy.skip}</a>
      <DashboardSidebar activeTab={tab} motionEnabled={motion} />
      <div className="flex min-h-dvh min-w-0 flex-col min-[900px]:ms-[220px] xl:ms-[248px]">
        <DashboardHeader activeTab={tab} profile={data.profile} privateAmounts={privateAmounts} onTogglePrivacy={() => setPrivateAmounts(value => !value)} motion={motion} onToggleMotion={() => setMotion(value => !value)} sound={sound} onToggleSound={toggleSound} />
        {data.sessionChecked && data.profile && <DashboardMessageChime locale={locale} sound={sound} />}
        <div id="dashboard-content" tabIndex={-1} className="mx-auto w-full max-w-[1256px] min-w-0 flex-1 px-5 py-7 outline-none sm:px-8 sm:py-9 lg:px-10">
          {data.error && data.sessionChecked && <div className={styles.refreshNotice} role="status"><span>{copy.refreshError}</span><button onClick={() => void data.refresh()} disabled={data.loading}>{copy.retry}</button></div>}
          {data.error && !data.sessionChecked ? <section className={styles.errorState} role="alert"><h1>{copy.loadError}</h1><button onClick={() => void data.refresh()} disabled={data.loading}><RefreshCw size={17} />{copy.retry}</button></section>
            : !data.sessionChecked ? <DashboardLoading /> : <>{tab === "overview" && <><RouteNoticeBanner locale={locale} className="mb-4" /><FeeChangeNotice locale={locale} className="mb-6" /></>}{children}</>}
        </div>
        <footer className={`mx-auto w-full max-w-[1256px] px-5 pt-3 sm:px-8 lg:px-10 ${assistantOn ? "pb-[calc(9rem+env(safe-area-inset-bottom,0px))] min-[900px]:pb-20" : "pb-[calc(7rem+env(safe-area-inset-bottom,0px))] min-[900px]:pb-7"}`}>
          <div className="flex min-w-0 flex-col items-stretch gap-4 rounded-3xl border border-white/80 bg-linear-to-br from-white/65 to-[#eaf6f5]/60 p-5 shadow-[0_8px_32px_-24px_#88749f40,inset_0_1px_0_#fff] backdrop-blur-lg sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6">
            <div className="min-w-0 sm:flex-1 sm:basis-60"><p className="m-0 text-pretty text-sm font-semibold leading-7 text-[#56436e]">{locale === "fa" ? "زرمان؛ راهکاری هوشمند برای تبادل ارز" : "Zarman; The smart way to exchange currency"}</p><p className="mb-0 mt-1.5 text-xs leading-5 text-[#84748f]">{copy.exchange}</p></div>
            <DashboardAssistantButton locale={locale} />
          </div>
        </footer>
      </div>
    </div>
  </DashboardMotionProvider></DashboardContext.Provider>;
}
