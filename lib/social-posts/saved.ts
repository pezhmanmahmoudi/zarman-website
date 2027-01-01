import "server-only";
import { after } from "next/server";
import { ratesNotice, type Notice } from "./messages";
import { rateWarning, sydneyClock } from "./rules";
import type { Place } from "./run";
import { canPostFromHere, dayRates, findPost, postSettings, syncRatesSafely } from "./store";

const STORIES: Place[] = ["instagram", "facebook"];

/** Runs right after the rates are saved, and says what the person who saved them should know. Never throws. */
export async function ratesSaved(): Promise<Notice | null> {
  try {
    const { rates_enabled: telegram, stories_enabled: stories } = await postSettings();
    if (!canPostFromHere() || (!telegram && !stories)) return null;
    const results = telegram ? await syncRatesSafely(["telegram"]) : [];
    const { date } = sydneyClock(new Date());
    const due = stories && (await Promise.all(STORIES.map((place) => findPost(place, date, "rate")))).some((post) => post?.status !== "sent");
    if (!due) return ratesNotice(results);
    after(async () => { await syncRatesSafely(STORIES); });
    // The stories run after this answer, so say now if they are going to wait for an approval.
    const rates = await dayRates(date), warning = rates && rateWarning(rates);
    if (warning && !telegram) results.push({ place: "instagram", outcome: "held", detail: warning });
    return ratesNotice(results, !warning);
  } catch (error) {
    console.error("[social posts] after saving the rates", error);
    return { tone: "warning", text: "The social posts could not be updated. Open the Social posts tab to check." };
  }
}
