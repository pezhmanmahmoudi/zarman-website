/**
 * Announcement of the 2027 transfer-fee change (decided December 2026).
 *
 * From 1 January 2027 (Sydney time) transfers under AUD 1,000 pay a flat
 * AUD 10; AUD 1,000 and more stay fee-free. Until then the live rule (admin
 * panel: Settings > Rates, fees & rewards) is AUD 10 under AUD 500.
 *
 * The live numbers on the site always come from the admin panel. This notice
 * only announces the change, and disappears by itself after SHOW_UNTIL.
 * Delete this file and its uses once the notice has expired.
 */

export const EFFECTIVE_AT = Date.parse("2027-01-01T00:00:00+11:00"); // 1 Jan 2027, 00:00 Sydney (AEDT)
export const SHOW_UNTIL = Date.parse("2027-02-01T00:00:00+11:00"); // shown through January

export type FeeChangeNoticeText = { title: string; body: string; short: string };

export function getFeeChangeNotice(locale: string, now: number = Date.now()): FeeChangeNoticeText | null {
  if (now >= SHOW_UNTIL) return null;
  const en = locale === "en";
  if (now < EFFECTIVE_AT) {
    return en
      ? {
          title: "New fee rule from 1 January 2027",
          body: "The flat AUD 10 fee will apply to transfers under AUD 1,000 (today it applies only under AUD 500). Transfers of AUD 1,000 or more stay fee-free. Requests submitted before 1 January keep the current rule.",
          short: "From 1 January 2027: AUD 10 fee under AUD 1,000; AUD 1,000 or more stays free.",
        }
      : {
          title: "تعرفهٔ تازه از ۱۱ دی ۱۴۰۵ (۱ ژانویهٔ ۲۰۲۷)",
          body: "از این تاریخ، کارمزد ثابت ۱۰ دلار برای تراکنش‌های کمتر از ۱٬۰۰۰ دلار استرالیا گرفته می‌شود؛ تا امروز این کارمزد فقط برای مبلغ‌های کمتر از ۵۰۰ دلار بود. تراکنش‌های ۱٬۰۰۰ دلار و بیشتر همچنان بدون کارمزد انجام می‌شوند. درخواست‌هایی که پیش از این تاریخ ثبت شوند، با تعرفهٔ فعلی انجام می‌شوند.",
          short: "از ۱۱ دی، کارمزد ۱۰ دلار برای تراکنش‌های کمتر از ۱٬۰۰۰ دلار؛ ۱٬۰۰۰ دلار و بیشتر بدون کارمزد.",
        };
  }
  return en
    ? {
        title: "New fee rule since 1 January 2027",
        body: "Transfers under AUD 1,000 have a flat AUD 10 fee. Transfers of AUD 1,000 or more have no fee.",
        short: "Transfers under AUD 1,000: AUD 10 fee. AUD 1,000 or more: no fee.",
      }
    : {
        title: "تعرفهٔ تازه از ۱۱ دی ۱۴۰۵ (۱ ژانویهٔ ۲۰۲۷)",
        body: "کارمزد ثابت ۱۰ دلار برای تراکنش‌های کمتر از ۱٬۰۰۰ دلار استرالیا گرفته می‌شود و تراکنش‌های ۱٬۰۰۰ دلار و بیشتر بدون کارمزد انجام می‌شوند.",
        short: "تراکنش‌های کمتر از ۱٬۰۰۰ دلار: کارمزد ۱۰ دلار؛ ۱٬۰۰۰ دلار و بیشتر بدون کارمزد.",
      };
}
