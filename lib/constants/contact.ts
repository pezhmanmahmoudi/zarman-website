// استفاده شده در کامپوننت‌های Hero و AboutSection
export const WHATSAPP_NUMBER = "61497851631";

// استفاده شده در کامپوننت‌های FinalCTA، MobHeader و HowItWorks
export const WHATSAPP_MESSAGE_TRANSFER_HELP =
  "سلام، من از طریق وب‌سایت زرمان پیام می‌دهم و برای انتقال وجه نیاز به راهنمایی دارم.";

export const WHATSAPP_MESSAGE_SIGNUP_HELP =
  "سلام. وقت بخیر. من برای ثبت‌نام و انجام تراکنش در صرافی زرمان نیاز به راهنمایی دارم.";

export const TELEGRAM_SUPPORT_URL = "https://t.me/zarman_ex";

// Temporary switch for the WhatsApp outage of 14 Dec 2026: while true, every contact
// button on the site opens Telegram support instead of WhatsApp. Set it back to false
// (and remove the notice in components/sections/MessageStrip/messages.ts) once WhatsApp works.
export const WHATSAPP_OUTAGE = true;

export const buildWhatsAppUrl = (message: string) => {
  if (WHATSAPP_OUTAGE) return TELEGRAM_SUPPORT_URL;
  const encodedMessage = encodeURIComponent(message);
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodedMessage}`;
};