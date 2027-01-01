import "server-only";
import { after } from "next/server";
import { ratesNotice, type Notice } from "./messages";
import { rateWarning, sydneyClock } from "./rules";
import { canPostFromHere, dayRates, postSettings, syncRatesSafely } from "./store";

/** Runs right after the rates are saved, and says what the person who saved them should know. Never throws. */
export async function ratesSaved(): Promise<Notice | null> {
  try {
    const { rates_enabled: telegram, stories_enabled: stories } = await postSettings();
    if (!canPostFromHere() || (!telegram && !stories)) return null;
    const results = telegram ? await syncRatesSafely(["telegram"]) : [];
    if (!stories) return ratesNotice(results);
    after(async () => { await syncRatesSafely(["instagram", "facebook"]); });
    if (!telegram) {
      // The stories run after this answer, so say now if they are going to wait for an approval.
      const rates = await dayRates(sydneyClock(new Date()).date), warning = rates && rateWarning(rates);
      if (warning) return ratesNotice([{ place: "instagram", outcome: "held", detail: warning }]);
    }
    return ratesNotice(results, true);
  } catch (error) {
    console.error("[social posts] after saving the rates", error);
    return { tone: "warning", text: "The social posts could not be updated. Open the Social posts tab to check." };
  }
}
