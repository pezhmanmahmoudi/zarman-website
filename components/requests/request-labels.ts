import { formatLocalizedNumber } from "@/lib/numbers";
import type { ServiceKind } from "@/lib/service-fees";
export type RequestLocale = "en" | "fa";

const statuses: Record<string, [string, string]> = {
  submitted: ["Awaiting approval", "در انتظار تأیید"],
  under_review: ["Under review", "در حال بررسی"],
  action_required: ["Action required", "نیازمند اقدام شما"],
  awaiting_funds: ["Awaiting payment", "در انتظار واریز"],
  ready: ["Ready for processing", "آماده پردازش"],
  processing: ["Processing", "در حال انجام"],
  reconciliation: ["Bank settlement under review", "در حال تطبیق تسویه بانکی"],
  completed: ["Completed", "تکمیل شده"],
  cancelled: ["Cancelled", "لغو شده"],
  rejected: ["Rejected", "رد شده"],
  expired: ["Expired", "منقضی شده"],
  unpaid: ["Not confirmed", "تأیید نشده"],
  pending: ["Pending", "در انتظار"],
  partial: ["Part payment received", "بخشی از وجه دریافت شده"],
  cleared: ["Funds confirmed", "وجه تأیید شده"],
  confirmed: ["Confirmed", "تأیید شده"],
  evidence_received: ["Payment evidence received", "اطلاعات واریز دریافت شده"],
  receipt_uploaded: ["Bank receipt uploaded", "رسید بانکی آپلود شد"],
  not_applicable: ["Not applicable", "نیاز نیست"],
  paid: ["Paid", "پرداخت شده"],
  not_required: ["Not applicable", "نیاز نیست"],
  quoted: ["Quoted; not yet collected", "در پیش‌فاکتور؛ هنوز دریافت نشده"],
  collected: ["Collected", "دریافت شده"],
  refund_pending: ["Refund pending", "در انتظار بازپرداخت"],
  refunded: ["Refund returned", "بازپرداخت انجام شده"],
  earned: ["Service delivered", "خدمت ارائه شده"],
  open: ["Open", "باز"],
  responded: ["Response submitted", "پاسخ ثبت شده"],
  resolved: ["Resolved", "حل شده"],
  closed: ["Closed", "بسته شده"],
  await_funds: ["Request approved", "درخواست تأیید شد"],
  review: ["In review", "در حال بررسی"],
  request_info: ["Information requested", "اطلاعات بیشتر لازم است"],
  respond: ["Customer reply", "پاسخ شما"],
  admin_message: ["Team message", "پیام زرمان"],
  customer_message: ["Customer message", "پیام شما"],
  funds_recorded: ["Payment reviewed", "واریز بررسی شد"],
  start_processing: ["Processing started", "پردازش آغاز شد"],
  complete: ["Completed", "تکمیل شد"],
  cancel: ["Cancelled", "لغو شد"],
  reject: ["Rejected", "رد شد"],
  reopened: ["Reopened for review", "بازگشایی برای بررسی"],
  approval_undone: ["Approval withdrawn", "لغو تأیید"],
  amounts_corrected: ["Transfer amounts corrected", "مبالغ تراکنش اصلاح شد"],
  resume_funded_request: ["Request resumed", "درخواست از سر گرفته شد"],
  record_uncertain_payout: ["Settlement review", "بررسی تسویه"],
  refund_returned: ["Refund completed", "بازپرداخت شد"],
  skipped: ["Email not sent", "ایمیل ارسال نشد"],
  provider_accepted: ["Email sent", "ایمیل ارسال شد"],
  delivered: ["Delivered", "تحویل شد"],
  leased: ["Sending", "در حال ارسال"],
  failed: ["Not delivered", "تحویل نشد"],
  suppressed: ["Email blocked", "ایمیل مسدود شد"],
  reconciliation_required: ["Check delivery", "نیازمند بررسی ارسال"],
};

export function requestLabel(status: string, locale: RequestLocale) {
  return statuses[status]?.[locale === "fa" ? 1 : 0] ?? (locale === "fa" ? "به‌روزرسانی" : status.replaceAll("_", " "));
}

/** Server errors are language-neutral; customer-facing feedback follows the page locale. */
/** Promo validation messages are authored in Persian; give English-locale customers the same information. */
function englishPromoError(error: string): string {
  if (error.includes("فقط برای فروش دلار")) return "This promo code is only valid when you send AUD (sell AUD).";
  if (error.includes("فقط برای خرید دلار")) return "This promo code is only valid when you buy AUD with Toman.";
  if (error.includes("فعال نیست")) return "This promo code is not active.";
  if (error.includes("منقضی")) return "This promo code has expired.";
  if (error.includes("حداکثر استفاده")) return "This promo code has reached its usage limit.";
  if (error.includes("یافت نشد")) return "Promo code not found.";
  const minimum = /از ([\d.,]+) دلار/.exec(error);
  if (minimum) return `This promo code needs an amount of at least ${minimum[1]} AUD.`;
  if (error.includes("قبلاً از این کد")) return "You have already used this promo code.";
  if (error.includes("سقف استفاده")) return "You have reached your usage limit for this promo code.";
  if (error.includes("تلاش‌های زیاد")) return "Too many promo code attempts. Please wait a few minutes.";
  return error;
}

export function requestError(error: string, locale: RequestLocale): string {
  if (locale !== "fa") return /[\u0600-\u06ff]/.test(error) ? englishPromoError(error) : error;
  if (/[\u0600-\u06ff]/.test(error)) return error;
  const translations: Array<[RegExp, string]> = [
    [/wait for (?:staff )?payment approval|payment.*not.*approved|PAYMENT_APPROVAL/i, "ابتدا منتظر تأیید پرداخت از سوی مدیر بمانید."],
    [/changed|stale|refresh.*before|VERSION|QUOTE_CHANGED/i, "اطلاعات این درخواست تغییر کرده است. صفحه را تازه کنید و دوباره تلاش کنید."],
    [/sign in|authenticate|session|log.?in/i, "برای ادامه وارد حساب خود شوید."],
    [/verify.*email|email.*verif/i, "ابتدا نشانی ایمیل خود را تأیید کنید."],
    [/Identity|verification must|KYC/i, "ابتدا احراز هویت خود را تکمیل کنید."],
    [/priority.*unavailable|PRIORITY_CAPACITY|capacity.*full/i, "ظرفیت سرویس اولویت‌دار تکمیل است. سرویس استاندارد را انتخاب کنید."],
    [/paused|REQUESTS_DISABLED|submissions.*not available|temporarily unavailable|market.*closed/i, "ثبت درخواست فعلاً متوقف است. بعداً دوباره تلاش کنید."],
    [/already.*recorded|duplicate|IDEMPOTENCY/i, "این عملیات قبلاً ثبت شده است. صفحه را تازه کنید."],
    [/not found|unavailable for your account|permission|not allowed/i, "این درخواست در دسترس شما نیست."],
    [/up to 4 MB|file.*large/i, "حجم رسید باید حداکثر ۴ مگابایت باشد."],
    [/PDF|JPEG|PNG|receipt.*format|file.*type|unsupported/i, "رسید را با فرمت PDF، JPG یا PNG بارگذاری کنید."],
    [/ten receipts|receipt.*limit/i, "حداکثر ۱۰ رسید مجاز است. از بخش پیام‌ها با ما تماس بگیرید."],
    [/receipts can only|receipt.*awaiting review/i, "بارگذاری رسید در این مرحله امکان‌پذیر نیست."],
    [/2,?000|message.*long|message.*empty|enter the reason|write a message/i, "پیامی بین ۱ تا ۲۰۰۰ نویسه بنویسید."],
    [/wait a minute|too many|rate.?limit/i, "کمی صبر کنید و دوباره تلاش کنید."],
    [/not (?:been )?configured/i, "این بخش هنوز روی سرور تنظیم نشده است. لطفاً با پشتیبانی تماس بگیرید."],
    [/payment account details|username and password/i, "نام کاربری و رمز عبور حساب پرداخت را کامل و درست وارد کنید."],
    [/recipient|institution|invoice|payment link/i, "اطلاعات گیرنده و مقصد پرداخت را بررسی کنید."],
    [/promotion|promo code/i, "کد تخفیف معتبر نیست یا دیگر قابل استفاده نیست."],
    [/quote.*expir|quote.*valid|quote.*unavailable/i, "پیش‌فاکتور جدید بگیرید و مبلغ را تأیید کنید."],
    [/amount|funding|currency|funds|source of funds/i, "مبلغ، ارز و اطلاعات پرداخت را بررسی کنید."],
    [/email.*managed|email update/i, "تنظیمات ارسال ایمیل توسط مدیر تعیین می‌شود."],
    [/could not|connection|network|try again|unavailable/i, "ارتباط برقرار نشد. دوباره تلاش کنید."],
  ];
  return translations.find(([pattern]) => pattern.test(error))?.[1] ?? "انجام این کار ممکن نشد. صفحه را تازه کنید و دوباره تلاش کنید.";
}

export function requestMoney(amount: number | string | null | undefined, currency: string, locale: RequestLocale) {
  return `${formatLocalizedNumber(Number(amount || 0), locale, { maximumFractionDigits: currency.toUpperCase() === "AUD" ? 2 : 0 })} ${currency === "IRT" || currency.toLowerCase() === "toman" ? (locale === "fa" ? "تومان" : "Toman") : currency.toUpperCase()}`;
}

export function requestRate(rate: number, locale: RequestLocale) {
  return `${formatLocalizedNumber(rate, locale, { maximumFractionDigits: 6 })} ${locale === "fa" ? "تومان" : "Toman"}`;
}

export function requestDate(value: string | null | undefined, _locale?: RequestLocale) {
  void _locale;
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-AU-u-ca-gregory-nu-latn", { dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Sydney" }).format(date);
}

/** dd/mm/yy in Sydney time, for compact cards. */
export function requestShortDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-AU-u-ca-gregory-nu-latn", { day: "2-digit", month: "2-digit", year: "2-digit", timeZone: "Australia/Sydney" }).format(date);
}

export const isRequestTerminal = (status: string) => ["completed", "cancelled", "rejected", "expired"].includes(status);

const serviceFeeLabels = {
  travel: ["Transfer and booking fee", "کارمزد انتقال و رزرو"],
  refund: ["Refund fee", "کارمزد بازپرداخت"],
} as const;

/** The fee line of a hotel, flight or refund request; an ordinary transfer keeps its own wording. */
export function feeLabel(kind: ServiceKind | null | undefined, locale: RequestLocale, ordinary: string, included = false): string {
  if (!kind) return ordinary;
  return `${serviceFeeLabels[kind][locale === "fa" ? 1 : 0]}${included ? (locale === "fa" ? " (لحاظ‌شده)" : " (included)") : ""}`;
}

/** The customer pays nothing for a refund, so its amount is never called a payment. */
export function fundingLabel(kind: ServiceKind | null | undefined, locale: RequestLocale, ordinary: string): string {
  return kind === "refund" ? (locale === "fa" ? "مبلغ بازپرداخت مؤسسه" : "Refund from the institution") : ordinary;
}

/** Until the institution's money arrives, what a refund pays out is an estimate at the day's rate. */
export function payoutLabel(kind: ServiceKind | null | undefined, locale: RequestLocale, ordinary: string, received = false): string {
  return kind === "refund" && !received ? (locale === "fa" ? "برآورد مبلغ دریافتی" : "Estimated payout") : ordinary;
}
export const REFUND_ESTIMATE_NOTE: [string, string] = [
  "The Toman amount is an estimate at today's rate. The final amount uses the rate on the day the institution's money reaches Zarman.",
  "مبلغ تومانی با نرخ امروز برآورد شده است. مبلغ نهایی با نرخ روزی حساب می‌شود که وجه مؤسسه به زرمان می‌رسد.",
];
