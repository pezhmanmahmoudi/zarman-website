/**
 * Notice about the internet outage in Iran (January 2027).
 *
 * While IRAN_INTERNET_OUTAGE is on, the message strip on the home page shows only
 * this notice, in two lines, and stops rotating, so nobody misses it. Turning the
 * switch off brings the regular messages back. Once the internet is back in Iran,
 * delete this file and its use in components/sections/MessageStrip/messages.ts.
 */

export const IRAN_INTERNET_OUTAGE = true;

export type IranInternetNoticeText = { text: string; sub: string };

export const IRAN_INTERNET_NOTICE: Record<"fa" | "en", IranInternetNoticeText> = {
  fa: {
    text: "قطعی اینترنت در ایران، انجام تراکنش‌ها را در حال حاضر دشوار کرده است؛ از صبر و همراهی شما سپاسگزاریم.",
    sub: "برای عزیزانتان در ایران آرزوی سلامتی داریم و برای ایران عزیز، آرزوی آزادی.",
  },
  en: {
    text: "The internet outage in Iran is making transactions difficult right now. Thank you for your patience and support.",
    sub: "We wish your loved ones in Iran good health, and freedom for our dear Iran.",
  },
};
