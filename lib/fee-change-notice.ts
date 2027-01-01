/**
 * Announcement of the 2027 transfer-fee change (decided December 2026,
 * corrected 1 January 2027).
 *
 * From 1 January 2027 (Sydney time):
 *  - Australia to Iran: under AUD 1,000 pays a flat AUD 10; AUD 1,000 or more is free.
 *  - Iran to Australia: unchanged, under AUD 500 pays AUD 10; AUD 500 or more is free.
 *
 * The live numbers on the site come from the admin panel and the pricing code.
 * This notice only announces the change, and disappears by itself after SHOW_UNTIL.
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
          body: "From 1 January, transfers from Australia to Iran under AUD 1,000 will have a flat AUD 10 fee (today only under AUD 500); AUD 1,000 or more stays free. Payments from Iran to Australia are unchanged: AUD 10 only under AUD 500. Requests submitted before 1 January keep the current rule.",
          short: "From 1 January 2027: AUD 10 fee for Australia to Iran under AUD 1,000, and Iran to Australia under AUD 500.",
        }
      : {
          title: "تعرفهٔ تازه از ۱۱ دی ۱۴۰۵ (۱ ژانویهٔ ۲۰۲۷)",
          body: "از این تاریخ، اگر از استرالیا به ایران حواله می‌فرستید، برای مبلغ‌های کمتر از ۱٬۰۰۰ دلار استرالیا کارمزد ثابت ۱۰ دلار پرداخت می‌کنید؛ تا امروز این کارمزد فقط برای مبلغ‌های کمتر از ۵۰۰ دلار بود. برای پرداخت از ایران به استرالیا تعرفه تغییری نمی‌کند و فقط مبلغ‌های کمتر از ۵۰۰ دلار ۱۰ دلار کارمزد دارند. درخواست‌هایی که پیش از این تاریخ ثبت شوند، با تعرفهٔ فعلی انجام می‌شوند.",
          short: "از ۱۱ دی، کارمزد ۱۰ دلار برای حواله‌های کمتر از ۱٬۰۰۰ دلار به ایران و کمتر از ۵۰۰ دلار به استرالیا.",
        };
  }
  return en
    ? {
        title: "New fee rule since 1 January 2027",
        body: "Australia to Iran: transfers under AUD 1,000 have a flat AUD 10 fee, and AUD 1,000 or more is free. Iran to Australia is unchanged: AUD 10 only under AUD 500, and AUD 500 or more is free.",
        short: "AUD 10 fee: Australia to Iran under AUD 1,000, Iran to Australia under AUD 500.",
      }
    : {
        title: "تعرفهٔ تازه از ۱۱ دی ۱۴۰۵ (۱ ژانویهٔ ۲۰۲۷)",
        body: "اگر از استرالیا به ایران حواله می‌فرستید، برای مبلغ‌های کمتر از ۱٬۰۰۰ دلار استرالیا کارمزد ثابت ۱۰ دلار پرداخت می‌کنید و مبلغ‌های ۱٬۰۰۰ دلار و بیشتر بدون کارمزد است. برای پرداخت از ایران به استرالیا تعرفه تغییری نکرده است و فقط مبلغ‌های کمتر از ۵۰۰ دلار ۱۰ دلار کارمزد دارند.",
        short: "کارمزد ۱۰ دلار برای حواله‌های کمتر از ۱٬۰۰۰ دلار به ایران و کمتر از ۵۰۰ دلار به استرالیا.",
      };
}
