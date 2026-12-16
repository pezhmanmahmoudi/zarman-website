/**
 * Announcement of the 2027 transfer-fee change (decided December 2026).
 *
 * From 1 January 2027 (Sydney time) transfers under AUD 1,000 pay AUD 15;
 * AUD 1,000 and more stay fee-free. Until then the live rule (admin panel:
 * Settings > Rates, fees & rewards) is AUD 10 under AUD 500.
 *
 * The live numbers on the site always come from the admin panel. This notice
 * only announces the change, and disappears by itself after SHOW_UNTIL.
 * Delete this file and its uses once the notice has expired.
 */

const EFFECTIVE_AT = Date.parse("2027-01-01T00:00:00+11:00"); // 1 Jan 2027, 00:00 Sydney (AEDT)
const SHOW_UNTIL = Date.parse("2027-02-01T00:00:00+11:00"); // shown through January

export type FeeChangeNoticeText = { title: string; body: string };

export function getFeeChangeNotice(locale: string, now: number = Date.now()): FeeChangeNoticeText | null {
  if (now >= SHOW_UNTIL) return null;
  const en = locale === "en";
  if (now < EFFECTIVE_AT) {
    return en
      ? {
          title: "New fees from 1 January 2027",
          body: "Transfers under AUD 1,000 will have a flat AUD 15 fee; AUD 1,000 or more stays free. Requests submitted before 1 January keep the current fee (AUD 10, only under AUD 500).",
        }
      : {
          title: "تعرفهٔ تازه از ۱۱ دی ۱۴۰۵ (۱ ژانویهٔ ۲۰۲۷)",
          body: "از این تاریخ، هزینهٔ پرداخت برای تراکنش‌های کمتر از ۱٬۰۰۰ دلار استرالیا ۱۵ دلار است و تراکنش‌های ۱٬۰۰۰ دلار و بیشتر همچنان بدون کارمزد انجام می‌شوند. درخواست‌هایی که پیش از این تاریخ ثبت شوند، با تعرفهٔ فعلی انجام می‌شوند؛ یعنی ۱۰ دلار فقط برای مبلغ‌های کمتر از ۵۰۰ دلار.",
        };
  }
  return en
    ? {
        title: "New fees since 1 January 2027",
        body: "Transfers under AUD 1,000 have a flat AUD 15 fee. Transfers of AUD 1,000 or more have no fee.",
      }
    : {
        title: "تعرفهٔ تازه از ۱۱ دی ۱۴۰۵ (۱ ژانویهٔ ۲۰۲۷)",
        body: "هزینهٔ پرداخت برای تراکنش‌های کمتر از ۱٬۰۰۰ دلار استرالیا ۱۵ دلار است و تراکنش‌های ۱٬۰۰۰ دلار و بیشتر بدون کارمزد انجام می‌شوند.",
      };
}
