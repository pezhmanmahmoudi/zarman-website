import { EFFECTIVE_AT, SHOW_UNTIL, getFeeChangeNotice } from "@/lib/fee-change-notice";
import { IRAN_INTERNET_NOTICE, IRAN_INTERNET_OUTAGE } from "@/lib/iran-internet-notice";
import {
  NEW_YEAR_MIDNIGHT,
  SUMMER_NEW_YEAR_ENDS,
  SUMMER_NEW_YEAR_STARTS,
} from "@/lib/seasonal/summer-new-year";

/**
 * MessageStrip — configurable message list
 *
 * HOW TO EDIT:
 *  • Add / remove objects from the array below.
 *  • `fa`   Persian text shown when locale === "fa"
 *  • `en`   English text shown when locale === "en"
 *  • `icon` Visual icon: "shield" | "zap" | "star" | "percent" | "lock" | "users" | "check" | "calendar"
 *    ("calendar" is for dated announcements, such as a fee change;
 *    "pause" is the live route notice the strip adds while a transfer route is closed;
 *    "sun" is the summer New Year greeting;
 *    "wifiOff" is the notice about the internet outage in Iran)
 *  • `faSub` / `enSub` (optional) a second, quieter line under the text
 *
 * The card grows to fit the longest message, so nothing is truncated; keeping
 * each string under ~90 characters keeps it to one line on desktop.
 * Messages are displayed in array order, cycling continuously.
 */

export type StripIconType =
  | "shield"
  | "zap"
  | "star"
  | "percent"
  | "lock"
  | "users"
  | "check"
  | "calendar"
  | "pause"
  | "sun"
  | "wifiOff";

export interface StripMessage {
  id: number;
  fa: string;
  en: string;
  icon: StripIconType;
  faSub?: string;
  enSub?: string;
}

const REGULAR_MESSAGES: StripMessage[] = [
  {
    id: 1,
    fa: "زرمان یک Remittance Dealer ثبت‌شده در AUSTRAC با ABN معتبر است.",
    en: "Zarman is an AUSTRAC-registered Remittance Dealer with a valid ABN & ACN.",
    icon: "shield",
  },
  {
    id: 2,
    fa: "پیش از تأیید حواله، نرخ، کارمزد و مبلغ نهایی را بررسی کنید.",
    en: "Check your quoted rate, fee and final amount before confirming a transfer.",
    icon: "check",
  },
  {
    id: 3,
    fa: "درباره هزینه و شرایط پرداخت‌های دانشجویی و کادر درمان از پشتیبانی بپرسید.",
    en: "Ask our team about fees and availability for student and healthcare payments.",
    icon: "percent",
  },
  {
    id: 4,
    fa: "شرایط فعلی نرخ وفاداری و تخفیف احتمالی را در پنل خود بررسی کنید.",
    en: "Check your dashboard for current loyalty pricing and any available discount.",
    icon: "star",
  },
  {
    id: 5,
    fa: "برای شروع حواله، اطلاعات و مدارک درخواستی احراز هویت را تکمیل کنید.",
    en: "Complete the requested identity details and documents before making a transfer.",
    icon: "lock",
  },
  {
    id: 6,
    fa: "پرداخت هزینه‌های AMC، AHPRA، ADC، OET، NCLEX، دانشگاه‌ها و ویزا.",
    en: "Pay AMC, AHPRA, ADC, OET, NCLEX, tuition and visa fees with ease.",
    icon: "zap",
  },
  {
    id: 7,
    fa: "پیش از واریز وجه، جزئیات حساب و شرایط تسویه درخواست خود را تأیید کنید.",
    en: "Confirm the payment details and settlement arrangements before sending funds.",
    icon: "users",
  },
  {
    id: 8,
    fa: "اعتبار زرمان را در سامانهٔ رسمی AUSTRAC استرالیا بررسی کنید.",
    en: "Verify Zarman on the official AUSTRAC Register before every transfer.",
    icon: "shield",
  },
];

// Fee-change announcement (December 2026 to January 2027): shown while it is current,
// then it drops out by itself (see lib/fee-change-notice.ts).
function feeChangeMessage(now: number): StripMessage | null {
  const fa = getFeeChangeNotice("fa", now);
  const en = getFeeChangeNotice("en", now);
  return fa && en ? { id: 100, fa: fa.short, en: en.short, icon: "calendar" } : null;
}

// New Year greeting for the summer New Year week (lib/seasonal/summer-new-year.ts):
// "in advance" until midnight in Sydney, then for the new year. It leads the strip
// and drops out by itself on 8 January.
function newYearMessage(now: number): StripMessage | null {
  if (now < SUMMER_NEW_YEAR_STARTS || now >= SUMMER_NEW_YEAR_ENDS) return null;
  return now < NEW_YEAR_MIDNIGHT.syd
    ? {
        id: 300,
        fa: "پیشاپیش سال نو میلادی مبارک؛ سپاس از اعتمادی که در سال ۲۰۲۶ به زرمان داشتید.",
        en: "Happy New Year in advance! Thank you for trusting Zarman in 2026.",
        icon: "sun",
      }
    : {
        id: 300,
        fa: "سال ۲۰۲۷ مبارک؛ سپاس از اعتمادی که در سال گذشته به زرمان داشتید.",
        en: "Happy 2027! Thank you for trusting Zarman over the past year.",
        icon: "sun",
      };
}

// While the internet is cut off in Iran (lib/iran-internet-notice.ts), the strip shows
// only this notice, in two lines, and does not rotate.
export const PINNED_MESSAGE: StripMessage | null = IRAN_INTERNET_OUTAGE
  ? {
      id: 400,
      fa: IRAN_INTERNET_NOTICE.fa.text,
      faSub: IRAN_INTERNET_NOTICE.fa.sub,
      en: IRAN_INTERNET_NOTICE.en.text,
      enSub: IRAN_INTERNET_NOTICE.en.sub,
      icon: "wifiOff",
    }
  : null;

/** The strip's messages at a given moment, dated ones first. */
export function stripMessagesAt(now: number): StripMessage[] {
  return [newYearMessage(now), feeChangeMessage(now), ...REGULAR_MESSAGES].filter(
    (m): m is StripMessage => m !== null,
  );
}

const CHANGES = [EFFECTIVE_AT, SHOW_UNTIL, SUMMER_NEW_YEAR_STARTS, NEW_YEAR_MIDNIGHT.syd, SUMMER_NEW_YEAR_ENDS];

/** When the list last changed before `now` (0 if never): the same number until the next change. */
export function stripListSince(now: number): number {
  return Math.max(0, ...CHANGES.filter((t) => t <= now));
}
